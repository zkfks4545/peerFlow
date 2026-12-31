import { it,expect } from "vitest";
import { mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync,existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function fixture(){
  const home = mkdtempSync(join(tmpdir(),"pf 설치 "));
  const codex = join(home,".codex","config.toml");
  const claude = join(home,".claude.json");
  mkdirSync(join(home,".codex"));
  writeFileSync(codex,"# preserve\n[other]\nsetting = true\n");
  writeFileSync(claude,JSON.stringify({mcpServers:{other:{command:"other"}},custom:42}));
  const run = (action:string)=>execFileSync(process.execPath,["scripts/hub-install.mjs",action,"--fixture",home],{stdio:"pipe"});
  return {home,codex,claude,run,cleanup:()=>rmSync(home,{recursive:true,force:true,maxRetries:4})};
}
it("installs once, updates, preserves settings edited later and removes owned files",()=>{
  const {home,codex,claude,run,cleanup}=fixture();
  try {
    run("install"); run("install"); run("update");
    const config = readFileSync(codex,"utf8");
    expect(config.match(/\[mcp_servers.peerflow\]/g)).toHaveLength(1);
    expect(JSON.parse(readFileSync(claude,"utf8")).mcpServers.peerflow.args).toContain("claude");
    for (const p of [".codex",".claude"]) expect(existsSync(join(home,p,"skills/peerflow/SKILL.md"))).toBe(true);
    const installed=readFileSync(join(home,".codex/skills/peerflow/SKILL.md"),"utf8");
    expect(installed).toContain("ONE functions.exec");
    expect(installed).not.toContain("{{DISCOVERY}}");
    expect(readFileSync(join(home,".claude/skills/peerflow/SKILL.md"),"utf8")).not.toContain("ALL_TOOLS");
    writeFileSync(codex,config+"\n[extra]\nnumber = 4\n");
    run("uninstall");
    expect(readFileSync(codex,"utf8")).toContain("[extra]");
    expect(readFileSync(codex,"utf8")).not.toContain("peerflow");
    expect(JSON.parse(readFileSync(claude,"utf8"))).toEqual({mcpServers:{other:{command:"other"}},custom:42});
    expect(existsSync(join(home,".claude/skills/peerflow/SKILL.md"))).toBe(false);
  } finally {cleanup();}
},30000);
it("refuses a preexisting name without changing either config",()=>{
  const {codex,claude,run,cleanup}=fixture();
  try {
    const original=readFileSync(codex,"utf8");
    writeFileSync(claude,'{"mcpServers":{"peerflow":{"command":"other"}}}');
    expect(()=>run("install")).toThrow();
    expect(readFileSync(codex,"utf8")).toBe(original);
  } finally {cleanup();}
});
it("protects an inline TOML registration",()=>{
  const {codex,run,cleanup}=fixture();
  try {
    const inline='mcp_servers = { peerflow = {command = "other"} }\n';
    writeFileSync(codex,inline);
    expect(()=>run("install")).toThrow();
    expect(readFileSync(codex,"utf8")).toBe(inline);
  } finally {cleanup();}
});
it("shares session within a folder and isolates a second folder",async()=>{
  const {home,run,claude,cleanup}=fixture();
  const clients: Client[]=[];
  try {
    run("install");
    const config=JSON.parse(readFileSync(claude,"utf8")).mcpServers.peerflow;
    async function connect(folder:string,actor:string){
      const cwd=join(home,folder);
      mkdirSync(cwd,{recursive:true});
      const client=new Client({name:"test",version:"1"});
      clients.push(client);
      await client.connect(new StdioClientTransport({...config,args:config.args.map((s:string)=>s==="claude"?actor:s),cwd,env:{...process.env,LOCALAPPDATA:home} as Record<string,string>}));
      return client;
    }
    const a=await connect("one","codex"), b=await connect("one","claude"), other=await connect("two","claude");
    const response=await a.callTool({name:"start_peerflow",arguments:{mode:"Review",goal:"goal",acceptance:"tests",constraints:"local"}});
    const {sessionId}=JSON.parse((response.content as {text:string}[])[0]!.text);
    expect(sessionId).toBeTruthy();
    const read={name:"get_context",arguments:{sessionId}};
    expect((await b.callTool(read)).isError).toBeFalsy();
    expect((await other.callTool(read)).isError).toBe(true);
    const agy=await connect("one","antigravity");
    expect((await agy.callTool(read)).isError).toBe(true);
    const build=await a.callTool({name:"start_peerflow",arguments:{
      mode:"Build",peer:"agy",goal:"shop",acceptance:"test",constraints:"local"
    }});
    const next=JSON.parse((build.content as {text:string}[])[0]!.text);
    expect(next).toMatchObject({invited:"antigravity",workflow:"Confirm",phase:"SPECIFYING"});
    const start = async (fields:object) => {
      const result = await a.callTool({name:"start_peerflow",arguments:{
        mode:"Review",goal:"shop",acceptance:"test",constraints:"local",...fields
      }});
      return JSON.parse((result.content as {text:string}[])[0]!.text);
    };
    expect(await start({risk:"routine"})).toEqual({workflow:"Solo",mode:"Review",calls:0});
    expect(await start({risk:"routine",peer:"claude"})).toMatchObject({workflow:"Confirm",invited:"claude"});
    expect(await start({risk:"high"})).toMatchObject({workflow:"Independent",phase:"ANALYZING"});
    const context={name:"get_context",arguments:{sessionId:next.sessionId}};
    expect((await agy.callTool(context)).isError).toBeFalsy();
    expect((await b.callTool(context)).isError).toBe(true);
    const send = async (client:Client,name:string,fields:object={}) => {
      const result=await client.callTool({name,arguments:{sessionId:next.sessionId,requestId:name,...fields}});
      expect(result.isError).toBeFalsy();
      return JSON.parse((result.content as {text:string}[])[0]!.text);
    };
    expect(await send(a,"revise",{baseVersion:0,specification:"atomic",rationale:"no duplicate debit",reserveCall:true}))
      .toMatchObject({reservation:{number:1,remaining:3}});
    await send(agy,"join_session");
    await send(agy,"approve",{version:1,evidence:"single transaction"});
    await send(a,"commit_spec",{version:1});
    expect(await send(a,"finalize",{version:1})).toMatchObject({
      phase:"COMPLETED",handoff:{host:"Cerium",implementation:"pending",verification:"pending"}
    });
  } finally {await Promise.allSettled(clients.map(c=>c.close()));cleanup();}
},30000);

it.each(["", JSON.stringify({mcpServers:{other:{command:"other"}},custom:42})])("manages agy across updates and preserves the profile %s",raw=>{
  const {home,run,cleanup}=fixture();
  const dir=join(home,".gemini","config");
  const file=join(dir,"mcp_config.json");
  const skill=join(dir,"skills","peerflow","SKILL.md");
  try {
    mkdirSync(dir,{recursive:true});
    writeFileSync(file,raw);
    run("install");
    run("update");
    const data=JSON.parse(readFileSync(file,"utf8"));
    expect(data.mcpServers.peerflow.args.slice(-3)).toEqual(["--auto","--actor","antigravity"]);
    expect(readFileSync(skill,"utf8")).toContain('peer="agy"');
    run("uninstall");
    expect(existsSync(skill)).toBe(false);
    expect(readFileSync(file,"utf8").trim() || "").toEqual(raw ? JSON.stringify(JSON.parse(raw),null,2) : "");
  } finally {cleanup();}
});
it("preserves a conflicting agy registration before install and after edits",()=>{
  const {home,run,cleanup,codex}=fixture();
  const dir=join(home,".gemini","config"), file=join(dir,"mcp_config.json");
  try {
    mkdirSync(dir,{recursive:true});
    const custom=JSON.stringify({mcpServers:{peerflow:{command:"custom"}}});
    writeFileSync(file,custom);
    expect(()=>run("install")).toThrow();
    expect(readFileSync(codex,"utf8")).not.toContain("peerflow");
    writeFileSync(file,"{}");
    run("install");
    writeFileSync(file,custom);
    expect(()=>run("update")).toThrow();
    expect(()=>run("uninstall")).toThrow();
    expect(readFileSync(file,"utf8")).toBe(custom);
  } finally {cleanup();}
});

it("upgrades an old two-provider manifest and removes only the managed agy entries",()=>{
  const {home,run,cleanup}=fixture();
  const file=join(home,".gemini","config","mcp_config.json");
  const skill=join(home,".gemini","config","skills","peerflow","SKILL.md");
  const manifest=join(home,"PeerFlow","hub-install.json");
  try {
    run("install");
    const old=JSON.parse(readFileSync(manifest,"utf8"));
    delete old.agy;
    delete old.skills[skill];
    writeFileSync(manifest,JSON.stringify(old));
    rmSync(skill);
    rmSync(file);
    run("update");
    const profile=JSON.parse(readFileSync(file,"utf8"));
    expect(profile.mcpServers.peerflow.args.at(-1)).toBe("antigravity");
    profile.mcpServers.extra={command:"keep"};
    writeFileSync(file,JSON.stringify(profile));
    run("uninstall");
    expect(JSON.parse(readFileSync(file,"utf8"))).toEqual({mcpServers:{extra:{command:"keep"}}});
    expect(existsSync(skill)).toBe(false);
  } finally {cleanup();}
});

it("migrates only an exact Claude mirror by opt-in and restores it on uninstall",()=>{
  const {home,run,cleanup}=fixture();
  const dir=join(home,".gemini","config");
  const file=join(dir,"mcp_config.json");
  const skill=join(dir,"skills","peerflow","SKILL.md");
  const manifest=join(home,"PeerFlow","hub-install.json");
  const migrate=()=>execFileSync(process.execPath,["scripts/hub-install.mjs","update","--fixture",home,"--migrate-claude-mirror"],{stdio:"pipe"});
  try {
    run("install");
    const old=JSON.parse(readFileSync(manifest,"utf8"));
    const mirror={command:old.entry.command,args:old.entry.args,env:{}};
    delete old.agy;
    delete old.skills[skill];
    writeFileSync(manifest,JSON.stringify(old));
    rmSync(skill);
    writeFileSync(file,JSON.stringify({mcpServers:{peerflow:{...mirror,env:{custom:"keep"}}}}));
    expect(migrate).toThrow();
    const profile={mcpServers:{peerflow:mirror,other:{command:"keep"}}};
    writeFileSync(file,JSON.stringify(profile));
    expect(()=>run("update")).toThrow();
    migrate();
    run("update");
    expect(JSON.parse(readFileSync(file,"utf8")).mcpServers.peerflow.args.at(-1)).toBe("antigravity");
    run("uninstall");
    expect(JSON.parse(readFileSync(file,"utf8"))).toEqual(profile);
  } finally {cleanup();}
});

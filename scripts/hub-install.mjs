import { discoveryPrompt } from "./discovery.mjs";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync, lstatSync, rmdirSync } from "node:fs";
import { join,resolve,dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const [action,flag,target] = process.argv.slice(2);
assert(["install","update","uninstall"].includes(action));
const fixture = flag === "--fixture";
const removing = action === "uninstall";
const home = fixture ? resolve(target) : homedir();
const app = fixture ? home : process.env.LOCALAPPDATA;
const base = join(app,"PeerFlow");
const root = fileURLToPath(new URL("../",import.meta.url));
const codex = !fixture && process.env.CODEX_HOME || join(home,".codex");
const claude = !fixture && process.env.CLAUDE_CONFIG_DIR || join(home,".claude");
const config = join(codex,"config.toml");
const json = join(!fixture && process.env.CLAUDE_CONFIG_DIR || home,".claude.json");
const agy = join(home,".gemini","config");
const agyFile = join(agy,"mcp_config.json");
const manifest = join(base,"hub-install.json");
const server = join(root,"dist","mcp","server.js");
const sha = value => createHash("sha256").update(value).digest("hex");
const read = file => {
  if (!existsSync(file)) return null;
  assert(lstatSync(file).isFile(),"Expected an ordinary file");
  return readFileSync(file,"utf8");
};
function parse(raw) {
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/,""));
    assert(data && typeof data==="object" && !Array.isArray(data));
    return data;
  } catch { throw Error("Invalid JSON configuration. Repair the profile and retry."); }
}
function preflight(){
  const exe=process.env.PEERFLOW_CERIUM_EXE || join(app,"Programs","Cerium","Cerium.exe");
  assert(existsSync(exe),"Install Cerium or specify PEERFLOW_CERIUM_EXE, then retry.");
  const versionFile=join(dirname(exe),"resources","app","package.json");
  const version=existsSync(versionFile)?parse(read(versionFile)).version:"unknown";
  console.log("Cerium",version,version==="0.25.0"?"":"(compatibility unverified)");
  for(const cli of ["codex","claude"]) {
    const result=spawnSync(cli,["--version"],{windowsHide:true,encoding:"utf8",timeout:15000});
    assert(result.status===0,"Install "+cli+" CLI and reopen your terminal.");
    console.log(cli,result.stdout.trim().split("\n")[0]);
  }
  const result=spawnSync(process.execPath,[join(root,"scripts","setup.mjs")],{stdio:"inherit",windowsHide:true});
  assert(result.status===0,"Setup failed. No registration performed.");
}
function atomic(file,from,to){
  mkdirSync(dirname(file),{recursive:true});
  assert(read(file)===from,"Concurrent edit detected. Retry after closing the editor.");
  if(to===null) return unlinkSync(file);
  const tmp=file+"."+randomUUID()+".tmp";
  try {
    writeFileSync(tmp,to,{flag:"wx",mode:0o600});
    assert(read(file)===from,"Concurrent edit detected.");
    renameSync(tmp,file);
  } finally {if(existsSync(tmp)) unlinkSync(tmp);}
}
const begin="# BEGIN PeerFlow managed";
const end="# END PeerFlow managed";
async function run(){
  if(!fixture && !removing) preflight();
  const old=read(manifest);
  if(removing && !old) return console.log("No managed installation.");
  const prior=old && parse(old);
  const changes=[];
  const stage=(file,before,after)=>{
    if(before!==after) changes.push({file,before,after});
  };
  const cfg=read(config);
  const raw=read(json);
  const obj=parse(raw??"{}");
  const servers=obj.mcpServers??{};
  assert(typeof servers==="object" && !Array.isArray(servers),"Invalid Claude profile");
  const cmd=actor=>({command:process.execPath,args:[server,"--auto","--actor",actor]});
  const entry={type:"stdio",...cmd("claude")};
  const block=[begin,"[mcp_servers.peerflow]","command = "+JSON.stringify(process.execPath),
    "args = "+JSON.stringify(cmd("codex").args),end,""].join("\n");
  let toml=cfg??"";
  if(prior){
    assert(prior.config===config && prior.json===json,"Profile paths changed. Use the original profile.");
    assert(toml.includes(prior.block),"Managed Codex entry was edited. Back up changes before reinstalling.");
    toml=toml.replace(prior.block,"");
    if(prior.separator && toml.endsWith("\n") && sha(toml.slice(0,-1))===prior.originalHash) toml=toml.slice(0,-1);
    try {assert.deepEqual(servers.peerflow,prior.entry);} catch {throw Error("Managed Claude entry changed. Reconcile before updating.");}
    delete servers.peerflow;
  }
  assert(!/^\s*["']?mcp_servers["']?\s*(=|\.\s*["']?peerflow["']?\s*[.=])/mi.test(toml),"Existing inline MCP settings require reconciliation.");
  assert(!toml.includes(begin) && !toml.includes(end) && !/^\s*\[\s*["']?mcp_servers["']?\s*\.\s*["']?peerflow["']?\s*[.\]]/mi.test(toml),"Existing Codex peerflow registration");
  assert(!Object.hasOwn(servers,"peerflow"),"Existing Claude peerflow registration");
  const separator=!!toml && !toml.endsWith("\n");
  const state={config,json,entry,block,separator,originalHash:sha(toml),
    hadServers:prior?.hadServers??Object.hasOwn(obj,"mcpServers"),
    hadJson:prior?.hadJson??raw!==null,hadConfig:prior?.hadConfig??cfg!==null,skills:{}};
  if(!removing) servers.peerflow=entry;
  if(state.hadServers || Object.keys(servers).length) obj.mcpServers=servers;
  else delete obj.mcpServers;
  stage(config,cfg,removing ? (toml || state.hadConfig ? toml : null) : toml+(separator?"\n":"")+block);
  const newJson=JSON.stringify(obj,null,2)+"\n";
  stage(json,raw,removing && !state.hadJson && !Object.keys(obj).length ? null :
    JSON.stringify(parse(raw??"{}"))===JSON.stringify(obj) ? raw : newJson);
  // Upgrade two-provider manifests without claiming existing user entries.
  const original=read(agyFile);
  const profile=parse(original?.trim() || "{}");
  const mcp=profile.mcpServers ?? {};
  assert(mcp && typeof mcp==="object" && !Array.isArray(mcp),"Invalid agy MCP settings");
  // Opt-in migration of an exact local Claude mirror from a two-provider installation.
  // Preserve the unowned registration so uninstall can restore it.
  let previous = prior?.agy?.previous;
  if (action === "update" && prior && !prior.agy && process.argv.slice(3).includes("--migrate-claude-mirror")) {
    const mirror = cmd("claude");
    assert(isDeepStrictEqual(mcp.peerflow,mirror) || isDeepStrictEqual(mcp.peerflow,{...mirror,env:{}}),
      "Expected the same PeerFlow server with an unmodified Claude identity");
    previous = mcp.peerflow;
    delete mcp.peerflow;
  }
  if(prior?.agy){
    assert(prior.agy.file===agyFile,"Antigravity profile changed");
    assert.deepEqual(mcp.peerflow,prior.agy.entry,"Managed Antigravity entry changed");
    delete mcp.peerflow;
  }
  if(!removing || prior?.agy){
    assert(!Object.hasOwn(mcp,"peerflow"),"Existing Antigravity peerflow registration");
    const agyEntry=cmd("antigravity");
    state.agy={file:agyFile,entry:agyEntry,previous,hadServers:prior?.agy?.hadServers??Object.hasOwn(profile,"mcpServers"),
      empty:prior?.agy ? prior.agy.empty : original?.trim() ? "{}\n" : original};
    if(!removing) mcp.peerflow=agyEntry;
    else if(previous) mcp.peerflow=previous;
    if(state.agy.hadServers || Object.keys(mcp).length) profile.mcpServers=mcp;
    else delete profile.mcpServers;
    const next=removing && !Object.keys(profile).length ? state.agy.empty : JSON.stringify(profile,null,2)+"\n";
    stage(agyFile,original,next);
  }
  for(const folder of [codex,claude,...(removing && !prior?.agy ? [] : [agy])]){
    const file=join(folder,"skills","peerflow","SKILL.md");
    const before=read(file);
    assert(before===null || prior?.skills[file]===sha(before),"Existing or edited peerflow skill");
    const discovery = folder===codex ? discoveryPrompt("installed") : "";
    const skill=read(join(root,"skills","peerflow","SKILL.md")).replace("{{DISCOVERY}}",()=>discovery).replaceAll("{{BRIDGE}}",join(root,"scripts","peer-tool.mjs").replaceAll("\\","/"));
    state.skills[file]=sha(skill);
    stage(file,before,removing?null:skill);
  }
  stage(manifest,old,removing?null:JSON.stringify(state,null,2));
  const backup=join(base,"backups",Date.now()+"-"+randomUUID());
  const applied=[];
  if(changes.length) {
    mkdirSync(backup,{recursive:true});
    for(const [index,c] of changes.entries()) if(c.before!==null)
      writeFileSync(join(backup,index+".bak"),c.before,{mode:0o600});
    writeFileSync(join(backup,"files.json"),JSON.stringify(changes.map(c=>c.file)));
    console.log("Local profile backup:",backup);
  }
  try {
    for(const c of changes){atomic(c.file,c.before,c.after);applied.push(c);}
    if(!removing && !fixture) {
      const { verify }=await import("./hub-check.mjs");
      const probe=spawnSync("codex",["mcp","get","peerflow","--json"],{encoding:"utf8",timeout:15000,windowsHide:true});
      assert(probe.status===0,"Codex could not read PeerFlow. Check config.toml.");
      const data=parse(probe.stdout);
      const installed=parse(read(json)).mcpServers?.peerflow;
      const registered={codex:data.transport,claude:installed,antigravity:parse(read(agyFile)).mcpServers.peerflow};
      for(const [actor,actual] of Object.entries(registered)){
        const expected=cmd(actor);
        assert(actual?.command===expected.command && JSON.stringify(actual.args)===JSON.stringify(expected.args),"MCP registration mismatch");
      }
      await verify(actor=>registered[actor],base);
    }
  } catch (e) {
    for(const c of applied.reverse()){
      try {atomic(c.file,c.after,c.before);} catch {console.error("Concurrent edit preserved. Check local backup.");}
    }
    throw e;
  }
  if(removing) for(const file of Object.keys(state.skills)) {
    try { rmdirSync(dirname(file)); } catch {}
  }
  console.log(removing?"Removed PeerFlow registration. Retained databases and backups.":"PeerFlow ready. Open a new Cerium Work thread.");
}
try {await run();} catch(e){console.error("PeerFlow:",e.message.slice(0,200));process.exitCode=1;}

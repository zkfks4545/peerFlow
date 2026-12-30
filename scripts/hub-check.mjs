import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
export async function verify(cmd,base){
  const temp=mkdtempSync(join(base,"check-"));
  const clients=[];
  try {
    for(const actor of ["codex","claude","antigravity"]){
      const client=new Client({name:"peerflow-install",version:"1"});
      clients.push(client);
      await client.connect(new StdioClientTransport({...cmd(actor),cwd:temp,env:{LOCALAPPDATA:temp}}));
      assert((await client.listTools()).tools.some(t=>t.name==="start_peerflow"));
    }
    const response=await clients[0].callTool({name:"start_peerflow",arguments:{mode:"Review",goal:"test",constraints:"local",acceptance:"connect"}});
    const {sessionId}=JSON.parse(response.content[0].text);
    assert(sessionId);
    const peer=await clients[1].callTool({name:"get_context",arguments:{sessionId}});
    assert.equal(JSON.parse(peer.content[0].text).actor,"claude");
    const build=await clients[0].callTool({name:"start_peerflow",arguments:{peer:"agy",mode:"Review",goal:"test",constraints:"local",acceptance:"connect"}});
    const id=JSON.parse(build.content[0].text).sessionId;
    assert(id);
    const agy=await clients[2].callTool({name:"get_context",arguments:{sessionId:id}});
    assert.equal(JSON.parse(agy.content[0].text).actor,"antigravity");
    console.log("PeerFlow MCP: codex + claude + antigravity connected.");
  } finally {
    await Promise.allSettled(clients.map(c=>c.close()));
    rmSync(temp,{recursive:true,force:true,maxRetries:4});
  }
  for(const [cli,args] of [["codex",["login","status"]],["claude",["auth","status"]]]){
    const result=spawnSync(cli,args,{windowsHide:true,stdio:"ignore",timeout:12000});
    if(result.status!==0) console.warn("Check login: "+cli+(cli==="codex"?" login":" auth login")+" then reopen Cerium.");
  }
}

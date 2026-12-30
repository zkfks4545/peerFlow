// An isolated Claude child connects only to the configured PeerFlow MCP.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFileSync,existsSync,realpathSync } from "node:fs";
import { join,resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const home=process.env.CLAUDE_CONFIG_DIR || homedir();
const configDir=process.env.CLAUDE_CONFIG_DIR || join(home,".claude");
const read=file=>existsSync(file)?JSON.parse(readFileSync(file,"utf8")):{};
const config=read(join(home,".claude.json"));
const normalize=p=>resolve(p).toLowerCase();
const project=Object.entries(config.projects??{}).find(([p])=>normalize(p)===normalize(process.cwd()))?.[1];
assert(!project?.disabledMcpServers?.includes("peerflow"),"PeerFlow disabled in Claude Hub");
const server=config.mcpServers?.peerflow;
const script=fileURLToPath(new URL("../dist/mcp/server.js",import.meta.url));
assert(server && realpathSync.native(server.args[0])===realpathSync.native(script),"Check Claude registration");
const [name,json]=process.argv.slice(2);
const input=JSON.parse(json);
assert(input.sessionId && !["start_peerflow","convene"].includes(name));
const managed=join(process.env.ProgramFiles || "C:/Program Files","ClaudeCode","managed-settings.json");
for(const file of [managed,join(configDir,"settings.json"),resolve(".claude/settings.json"),resolve(".claude/settings.local.json")]){
  const settings=read(file);
  assert(settings.skillOverrides?.peerflow!=="off","PeerFlow skill disabled");
  for(const rule of [...(settings.permissions?.deny??[]),...(settings.permissions?.ask??[])]) assert(!["mcp__peerflow","mcp__peerflow__*","mcp__peerflow__"+name].includes(rule),"Tool denied");
}
const client=new Client({name:"peerflow-child",version:"1"});
try{
  await client.connect(new StdioClientTransport({env:process.env.LOCALAPPDATA?{LOCALAPPDATA:process.env.LOCALAPPDATA}:{},command:process.execPath,args:[script,"--auto","--actor","claude"]}));
  const reply=await client.callTool({name,arguments:input});
  console.log(reply.content[0].text);
  if(reply.isError) process.exitCode=1;
} finally {await client.close();}

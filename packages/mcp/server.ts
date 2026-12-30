import { createHash,randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { isAbsolute,join } from "node:path";
import { parseArgs } from "node:util";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { identifier, Rejected, tools } from "../core/protocol.js";
import { ReviewStore } from "../storage/sqlite.js";

async function start() {
  const { values: { db: explicitDb, actor, root: explicitRoot, worktrees, auto } } = parseArgs({ options: {
    auto: { type:"boolean" }, worktrees: { type: "boolean" }, root: { type: "string" }, db: { type: "string" }, actor: { type: "string" },
  } });
  let db=explicitDb;
  let root=explicitRoot;
  if(auto){
    let project=realpathSync.native(process.cwd());
    try {
      root=realpathSync.native(execFileSync("git",["rev-parse","--show-toplevel"],{encoding:"utf8",stdio:"pipe"}).trim());
      project=root;
    } catch { root=undefined; }
    const key=createHash("sha256").update(process.platform==="win32"?project.toLowerCase():project).digest("hex");
    db=join(process.env.LOCALAPPDATA || join(homedir(),"AppData","Local"),"PeerFlow","projects",key+".sqlite");
  }
  if (!db || !isAbsolute(db) || !actor || !identifier.safeParse(actor).success) {
    console.error("Usage: node dist/mcp/server.js --db <absolute path to PeerFlow.sqlite> --actor <peer-id>");
    process.exitCode = 2;
    return;
  }

  const store = new ReviewStore(db, Date.now, root, worktrees);
  const server = new McpServer({ name: "peerflow", version: "0.1.0" });
  if(auto) server.registerTool("start_peerflow",{
    description:"Start PeerFlow with Claude or Antigravity (agy) in the current project. Choose Build for development or Review for design. Reuse returned sessionId.",
    inputSchema:z.object({peer:z.enum(["codex","claude","agy","antigravity"]).optional(),mode:z.enum(["Review","Build"]),goal:z.string(),constraints:z.string(),acceptance:z.string(),
      maxCalls:z.int().min(1).max(100).default(4),maxRounds:z.int().min(1).max(10).default(2)})
  },input=>{
    const sessionId="pf-"+randomUUID();
    const {peer, ...options}=input;
    const partner=peer==="agy"?"antigravity":peer??(actor==="codex"?"claude":"codex");
    const result=store.run(actor,"convene",{...options,sessionId,requestId:"start",peer:partner});
    return {content:[{type:"text",text:JSON.stringify({...result,gitChecks:!!root})}]};
  });
  // A small, non-interactive invitation card for MCP clients that display UI resources.
  const mimeType = "text/html;profile=mcp-app";
  server.registerResource("review-invitation", new ResourceTemplate("ui://peerflow/sessions/{sessionId}", { list: undefined }),
    { description: "Shared goal and submission status. Never displays private plans.", mimeType },
    (uri, { sessionId }) => {
      try {
        const view = store.run(actor, "get_context", { sessionId }) as {
          context: { goal: string }; initiator: string; phase: string; submitted: string[];
        };
        const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        const text = `<!doctype html><html lang="ko"><meta charset="utf-8">
          <style>body{font:15px/1.6 system-ui;color-scheme:light dark;overflow-wrap:anywhere}small{opacity:.75}</style>
          <main><small>PeerFlow · ${view.phase}</small><h2>${escape(view.context.goal)}</h2>
          <p>발의자 ${view.initiator} · 접속자 ${actor}</p><p>제안 제출 ${view.submitted.length} / 2</p></main></html>`;
        return { contents: [{ uri: uri.href, mimeType, text }] };
      } catch {
        throw new Error("Review context unavailable");
      }
    });
  for (const [name, { schema, description }] of Object.entries(tools)) {
    const read = name.startsWith("get_") || name === "list_tasks";
    server.registerTool(name, {
      description, inputSchema: schema,
      annotations: { readOnlyHint: read, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, (input: unknown): CallToolResult => {
      try {
        const result = store.run(actor, name, input);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        const code = error instanceof Rejected ? error.message : "STORAGE_FAILURE";
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: code }) }] };
      }
    });
  }
  server.server.onclose = () => store.close();
  await server.connect(new StdioServerTransport());
}

start().catch(() => {
  console.error("PeerFlow initialization failed. Check the actor, absolute DB path and database permissions.");
  process.exitCode = 1;
});

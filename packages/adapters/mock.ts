import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";
import type { ToolName } from "../core/protocol.js";

// Scripted peer: each connection has a distinct working directory and a real stdio server.
export async function connectMock(actor: string, db: string, cwd: string, worktrees = false) {
  const client = new Client({ name: "peerflow-fixture-" + actor, version: "0.1.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve("dist/mcp/server.js"), "--db", db, "--actor", actor, ...(worktrees ? ["--root",cwd,"--worktrees"] : [])],
    cwd, stderr: "inherit",
  });
  await client.connect(transport);
  return {
    pid: transport.pid,
    list: async () => (await client.listTools()).tools.map(t => t.name),
    invitation: async (sessionId: string) => client.readResource({ uri: "ui://peerflow/sessions/" + sessionId }),
    async call(name: ToolName, input: Record<string, unknown>) {
      const result = await client.callTool({ name, arguments: input });
      if (!Array.isArray(result.content) || result.content[0]?.type !== "text") throw new Error("Invalid tool response");
      const text = String(result.content[0].text);
      if (result.isError) {
        if (text.startsWith("{")) throw new Error(JSON.parse(text).error);
        throw new Error("INVALID_INPUT");
      }
      return JSON.parse(text) as Record<string, unknown>;
    },
    close: () => client.close(),
  };
}

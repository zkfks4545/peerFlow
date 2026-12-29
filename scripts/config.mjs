// Print provider-specific registration snippets. Never change the user's settings.
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const server = resolve("dist/mcp/server.js");
if (!existsSync(server)) throw new Error("Build first with pnpm run build");
const generate = process.argv[2] === "--generate";
const project = process.argv[generate ? 3 : 2] ?? "review-lab";
if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(project)) throw new Error("Use a short lowercase project id.");
const db = join(process.env.LOCALAPPDATA || join(homedir(), ".local", "share"), "PeerFlow", "review-" + project + ".sqlite");
const args = peer => [server, "--db", db, "--actor", peer];
const codex = "[mcp_servers.peerflow]\ncommand = " + JSON.stringify(process.execPath) + "\nargs = " + JSON.stringify(args("codex"));
const claude = JSON.stringify({ mcpServers: {
  peerflow: { type: "stdio", command: process.execPath, args: args("claude") }
} }, null, 2);

if (generate) {
  const out = resolve(".peerflow/generated");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "codex.toml"), codex + "\n");
  writeFileSync(join(out, "claude.json"), claude + "\n");
  console.log("MCP registration examples:", out);
} else {
  console.log("# Codex (config.toml)\n" + codex + "\n\n# Claude Code (JSON)\n" + claude);
}

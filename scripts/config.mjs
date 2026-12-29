// Print provider-specific registration snippets. Never change the user's settings.
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { existsSync } from "node:fs";

const server = resolve("dist/mcp/server.js");
if (!existsSync(server)) throw new Error("Build first with pnpm run build");
const project = process.argv[2] ?? "review-lab";
if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(project)) throw new Error("Use a short lowercase project id.");
const db = join(process.env.LOCALAPPDATA || join(homedir(), ".local", "share"), "PeerFlow", "review-" + project + ".sqlite");
const args = peer => [server, "--db", db, "--actor", peer];
console.log("# Codex (config.toml)");
console.log("[mcp_servers.peerflow]\ncommand = " + JSON.stringify(process.execPath) + "\nargs = " + JSON.stringify(args("codex")));
console.log("\n# Claude Code (JSON)");
console.log(JSON.stringify({ mcpServers: {
  peerflow: { type: "stdio", command: process.execPath, args: args("claude") }
} }, null, 2));

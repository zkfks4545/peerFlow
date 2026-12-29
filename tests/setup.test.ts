import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("regenerates local MCP paths after a move without changing user data or settings", () => {
  const root = mkdtempSync(join(tmpdir(), "peerflow setup-"));
  const config = resolve("scripts/config.mjs");
  try {
    const home = join(root, "user");
    const db = join(home, "PeerFlow", "review-inventory.sqlite");
    mkdirSync(join(home, "PeerFlow"), { recursive: true });
    writeFileSync(db, "existing review state");
    const original = join(home, ".claude.json");
    writeFileSync(original, "keep account settings");
    for (const folder of ["clone", "다른 위치"]) {
      const cwd = join(root, folder);
      const server = join(cwd, "dist", "mcp", "server.js");
      mkdirSync(join(cwd, "dist", "mcp"), { recursive: true });
      writeFileSync(server, "");
      const env = { ...process.env, LOCALAPPDATA: home, HOME: home, USERPROFILE: home };
      execFileSync(process.execPath, [config, "--generate", "inventory"], { cwd, env });
      const read = (file: string) => readFileSync(join(cwd, ".peerflow", "generated", file), "utf8");
      const args = [server, "--db", db, "--actor"];
      expect(JSON.parse(read("claude.json")).mcpServers.peerflow.args).toEqual([...args, "claude"]);
      expect(read("codex.toml")).toContain(JSON.stringify([...args, "codex"]));
    }
    expect(readFileSync(original, "utf8")).toBe("keep account settings");
    expect(readFileSync(db, "utf8")).toBe("existing review state");
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { inspect, delta } from "../packages/storage/workspace.js";
import { createRun } from "../packages/storage/run.js";

it("isolates changing run logs and still detects unexpected project files", () => {
  const base = mkdtempSync(join(tmpdir(), "PeerFlow 긴 경로 "));
  try {
    const run = createRun(base, "build");
    execFileSync("git", ["init", "-q", run.project]);
    const root = realpathSync.native(run.project);
    const before = inspect(root);
    if (process.platform === "win32") {
      // Volumes without 8.3 names return the original path here.
      const alias = execFileSync("cmd.exe", ["/d", "/c", 'for %I in (.) do @echo %~sI'], {
        cwd: root, encoding: "utf8",
      }).trim();
      if (/^[\x20-\x7e]+$/.test(alias) && alias.includes("~")) {
        expect(inspect(alias)).toEqual(before);
      }
    }
    writeFileSync(run.events, "[]");
    writeFileSync(join(root, "inventory.mjs"), "export const n = 1;");
    writeFileSync(run.events, "[1]");
    writeFileSync(run.database, "fixture");
    writeFileSync(run.summaryFile, "{}");
    expect(delta(before, inspect(run.project))).toEqual(["inventory.mjs"]);
    writeFileSync(join(root, "events.json"), "unexpected");
    expect(delta(before, inspect(root))).toEqual(["events.json", "inventory.mjs"]);
    const nested = join(root, "nested");
    mkdirSync(nested);
    expect(() => inspect(nested)).toThrow("REPOSITORY_ROOT_REQUIRED");
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  }
});

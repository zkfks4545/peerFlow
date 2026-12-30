import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";

export function createRun(runs: string, strategy: string) {
  mkdirSync(runs, { recursive: true });
  const runDir = mkdtempSync(join(runs, strategy + "-"));
  // Keep mutable host files outside the checkout inspected by submit_result.
  const project = join(runDir, "project");
  mkdirSync(project);
  return {
    runDir, project,
    database: join(runDir, "review.sqlite"),
    events: join(runDir, "events.json"),
    summaryFile: join(runDir, "summary.json"),
  };
}

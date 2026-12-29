// Runs the public Cerium 0.25.0 orchestration code with its scripted harnesses.
// No provider API, auth store or desktop settings. Use a trusted, clean source checkout.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { ReviewStore } from "../dist/storage/sqlite.js";

const dir = resolve(process.argv[2] ?? "../cerium-0.25.0");
const revision = "1d86e2fd89436819fc0038fae7514350da2af9a7";
const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), revision, "Expected Cerium v0.25.0");
assert.equal(git("status", "--porcelain", "--untracked-files=no"), "", "Use a clean Cerium checkout");
const app = process.argv[3] ?? join(process.env.LOCALAPPDATA ?? "", "Programs", "Cerium", "resources", "app");
const deps = existsSync(join(dir, "node_modules", "effect")) ? dir : app;
const base = pathToFileURL(join(deps, "package.json")).href;
const source = path => pathToFileURL(join(dir, "packages", path)).href;

// Load workspace TypeScript files directly. External libraries come from the checkout or the matching desktop app.
registerHooks({
  resolve(specifier, context, next) {
    // The desktop app omits the optional Redis driver. The upstream test fixture only needs NodeServices.
    if (specifier === "@effect/platform-node" && context.parentURL === source("orchestrator/test/fakes.ts")) {
      const service = next("@effect/platform-node/NodeServices", { ...context, parentURL: base }).url;
      const code = "export * as NodeServices from " + JSON.stringify(service);
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(code) };
    }
    if (specifier.startsWith("@cerium/")) {
      const [, pkg, file = "index"] = specifier.split("/");
      return { shortCircuit: true, url: source(pkg + "/src/" + file + ".ts") };
    }
    if (!/^(?:[a-z]+:|\.|\/)/i.test(specifier) &&
        (context.parentURL === import.meta.url || context.parentURL?.startsWith(source("")))) {
      return next(specifier, { ...context, parentURL: base });
    }
    return next(specifier, context);
  },
});
const { Effect, Layer } = await import("effect");
const { Orchestrator, Checkpoints } = await import("@cerium/orchestrator");
const { threadConfig } = await import(source("adapters/codex/src/config.ts"));
const { toSdkOptions } = await import(source("adapters/claude/src/session.ts"));
const { makeFakeAdapter } = await import("@cerium/harness/testing");
const { recordEvents, testLayer } = await import(source("orchestrator/test/fakes.ts"));
const scratch = mkdtempSync(join(tmpdir(), "peerflow-cerium-"));
const store = new ReviewStore(join(scratch, "probe.sqlite"));
const sessionId = "host-probe";
const call = (actor, name, input = {}) => store.run(actor, name, { sessionId, ...input });
const fixture = { goal: "Handle repeated inventory requests", constraints: "No network", acceptance: "Deduct once per id" };
const codex = makeFakeAdapter("codex", { reply: () => "ready", complete: () => "Review" });
const claude = makeFakeAdapter("claude", { reply: (prompt, options) => {
  if (!options.includeUserMcpServers) return "no external tools";
  if (prompt.includes("validate-v1")) {
    call("claude", "resolve_challenge", { requestId: "resolve", version: 1, challengeId: 1, evidence: "Deduplicates before applying the change." });
    call("claude", "approve", { requestId: "approve", version: 1, evidence: "The same id returns the saved result." });
    return "reviewed-v1";
  }
  call("claude", "join_session", { requestId: "join" });
  assert.deepEqual(call("claude", "get_context").context, fixture);
  assert.ok(!call("claude", "get_context").proposals);
  call("claude", "propose", { requestId: "second", plan: "private-B", verification: "Repeat id" });
  assert.equal(call("claude", "get_context").proposals.length, 2);
  call("claude", "challenge", { requestId: "issue", version: 0, issue: "Missing retry handling", severity: "Major", evidence: "Double decrement" });
  return "receipt-only";
} });

const program = Effect.gen(function* () {
  const host = yield* Orchestrator;
  const { waitFor, seen } = yield* recordEvents;
  const { lead } = yield* host.createThread({ title: "PeerFlow fixture", mode: "work", cwd: scratch,
    lead: { provider: "codex", model: "fake-model", access: "ask" } });
  yield* host.sendUserMessage(lead.id, "common goal");
  yield* waitFor(() => codex.sessions[0]?.sent[0]);
  assert.equal(codex.sessions[0].options.includeUserMcpServers, true);
  call("codex", "convene", { ...fixture, requestId: "init", peer: "claude" });
  call("codex", "propose", { requestId: "first", plan: "private-A", verification: "First deduction" });
  const baseline = yield* host.spawn(lead.id, { role: "baseline", model: "reviewer", prompt: "tool check" });
  assert.equal(baseline._tag, "Spawned");
  // Wait for delivery before stopping, otherwise the fixture can interrupt its own first turn.
  yield* waitFor(() => codex.sessions[0].sent.find(s => s.includes("no external tools")));
  assert.equal(claude.sessions[0].options.includeUserMcpServers, false);
  yield* host.stopAgent(baseline.agentId);
  console.log("Cerium: lead MCP on, child default off, stop passed");

  const invitation = yield* host.spawn(lead.id, { role: "peer", model: "trial", provider: "claude", prompt: "host-probe", includeUserMcpServers: true });
  assert.equal(invitation._tag, "PendingApproval");
  assert.equal(claude.sessions.length, 1);
  yield* host.resolveSpawnApproval(invitation.requestId, { decision: "allow" });
  const spawned = yield* waitFor(events => events.find(e => e.payload._tag === "AgentSpawned" && e.payload.role === "peer"));
  const child = spawned.payload.childId;
  yield* waitFor(() => codex.sessions[0].sent.find(s => s.includes("receipt-only")));
  assert.equal(claude.sessions[1].options.includeUserMcpServers, true);
  assert.ok(!JSON.stringify(seen).includes("private-"));
  assert.equal(call("codex", "get_context").challenges.length, 1);
  console.log("Cerium: opt-in after approval, independent submissions, receipt-only handoff passed");
  call("codex", "revise", { requestId: "revision", baseVersion: 0, specification: "Save the result by request ID atomically.", rationale: "Handle retries" });
  yield* host.continueChild(lead.id, child, "validate-v1");
  yield* waitFor(() => codex.sessions[0].sent.find(s => s.includes("reviewed-v1")));
  yield* waitFor(events => {
    const finished = events.filter(e => e.agentId === lead.id && e.payload._tag === "TurnCompleted");
    return finished.length >= codex.sessions[0].sent.length ? true : undefined;
  });
  call("codex", "commit_spec", { requestId: "commit", version: 1 });
  assert.equal(call("codex", "finalize", { requestId: "report", version: 1 }).phase, "COMPLETED");
  yield* host.stopAgent(child);
  console.log("Cerium: follow-up, approved revision and Review close passed (scripted providers)");
});
const catalog = [{ alias: "reviewer", provider: "claude", model: "fake-model", description: "Review" }];
const checkpoints = Layer.succeed(Checkpoints, {
  save: () => Effect.succeed("empty-test-snapshot"),
  changes: () => Effect.succeed([]),
  lines: () => Effect.succeed([]),
});
try {
  const tempName = process.platform === "win32" ? "TEMP" : "TMPDIR";
  const tempBefore = process.env[tempName];
  let layer;
  try {
    process.env[tempName] = scratch;
    layer = testLayer([codex.adapter, claude.adapter], { catalog, checkpoints });
  } finally {
    if (tempBefore === undefined) delete process.env[tempName];
    else process.env[tempName] = tempBefore;
  }
  await Effect.runPromise(program.pipe(Effect.provide(layer), Effect.scoped));
  // Replay only the host's MCP inclusion policy on isolated real CLIs. Never pass the fake bus URL.
  const codexConfig = threadConfig({ ...codex.sessions[0].options, mcpServers: {} }, { mcpServers: ["peerflow"] });
  const strict = claude.sessions.map(s => toSdkOptions("claude", s.options, async () => ({ behavior: "deny" })).strictMcpConfig);
  assert.deepEqual(strict, [true, false]);
  const { runProbes } = await import("./probe-clients.mjs");
  await runProbes(codexConfig, strict[0], strict[1]);
} finally {
  store.close();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 4 });
}

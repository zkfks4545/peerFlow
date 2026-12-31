import { summarize } from "../dist/adapters/metrics.js";
// Headless Cerium trial. Explicit run modes consume provider usage.
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { loadCerium } from "./cerium-source.mjs";

import { consumeCall } from "../dist/adapters/cerium.js";
const build = process.argv[2] === "--build";
assert.ok(["--build","--models","--preflight",undefined].includes(process.argv[2]));

const strategy = process.argv[2]?.slice(2) ?? "preflight";
const mode = build ? "--run" : process.argv[2] ?? "--preflight";
assert.ok(["--preflight", "--models", "--run"].includes(mode), "Expected --preflight, --models or --run");
const { dir, source } = loadCerium(import.meta.url, process.argv[3], process.argv[4]);
const pf = resolve(".");
function checkProfile() {
  const profile = JSON.parse(readFileSync(join(process.env.USERPROFILE, ".gemini", "config", "mcp_config.json"),"utf8").replace(/^\uFEFF/,""));
  assert.deepEqual(Object.keys(profile.mcpServers), ["peerflow"], "Use an agy profile with only PeerFlow");
  assert.deepEqual(profile.mcpServers.peerflow, {
    command:process.execPath, args:[serverPath,"--auto","--actor","antigravity"]
  });
}
const { Effect, Layer, Stream, Duration } = await import("effect");
const NodeServices = await import("@effect/platform-node/NodeServices");
const { CodexAdapter } = await import(source("adapters/codex/src/index.ts"));
const { AntigravityAdapter } = await import(source("adapters/antigravity/src/index.ts"));
const {
  Orchestrator,
  Checkpoints,
  UserSettings,
  Catalog,
  Adapters,
  Worktrees,
  ProjectScripts,
  OrchestratorConfig,
} = await import("@cerium/orchestrator");
const { Store } = await import("@cerium/store");
const { BrowserHost, BusHttpServer, BusRegistryLive, BusServer, PushHost } = await import("@cerium/bus");
const { Computer } = await import("@cerium/computer");
const serverPath = join(pf, "dist", "mcp", "server.js");
assert.ok(existsSync(serverPath));

const platform = Layer.merge(CodexAdapter.layer, AntigravityAdapter.layer).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const run = (program) => Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(platform)));
if (mode === "--models") {
  await run(
    Effect.gen(function* () {
      for (const a of [yield* CodexAdapter, yield* AntigravityAdapter]) {
        const status = yield* a.probe;
        console.log(a.provider, status._tag, status.version, status.auth?._tag);
        const models = yield* a.listModels;
        console.log(models.map((m) => ({ id: m.id, default: m.isDefault, efforts: m.efforts })).slice(0, 14));
      }
    }),
  );
}

if (mode === "--run" || mode === "--preflight") {
  if (build) checkProfile();
  const runs = resolve(".peerflow/runs");
  mkdirSync(runs, { recursive: true });
  const {runDir:logDir,project:runDir,events,summaryFile}=(await import("../dist/storage/run.js")).createRun(runs,strategy);
  (await import("node:child_process")).execFileSync("git",["init","-q"],{cwd:runDir});
  const key=(await import("node:crypto")).createHash("sha256").update((await import("node:fs")).realpathSync(runDir).toLowerCase()).digest("hex");
  const database=join(process.env.LOCALAPPDATA,"PeerFlow","projects",key+".sqlite");
  let session;
  const A = process.env.PEERFLOW_CODEX_MODEL || "gpt-6.3-astra";
  const B = process.env.PEERFLOW_AGY_MODEL || "gemini-4-neon";
  const goal = "동시 요청과 재시도에 안전한 단일 상품 재고 차감 API 명세";
  const limits =
    "한 요청은 1개 차감. 관계형 DB 한 개. 별도 캐시나 외부 락 금지. 트랜잭션 경계와 재시작을 명시.";
  const criteria =
    "초기 재고 1개. 동일 ID 재전송은 최초 결과를 그대로 반환하고 중복 차감 금지. 서로 다른 ID가 동시에 오면 한 건만 성공. 프로세스가 어느 시점에 중단돼도 재시도 결과는 일관되고 재고 음수 금지.";
  const assignment = `${goal}. ${criteria} Node 24 node:sqlite, inventory.mjs 단일 모듈 export function deduct(db,id), db는 DatabaseSync, 초기 테이블 stock(n INTEGER) 한 행 및 results(id TEXT PRIMARY KEY, status INTEGER). 반환값 200 또는 409. db 연결은 호출자가 관리. 외부 의존성 금지.`;
  let peerCalls = 0;

  const startText = "PeerFlow Build with Antigravity. "+assignment+" Use the installed Codex discovery snippet with role managedHub once and reuse the result. Call start_peerflow first with peer=agy and workflow=Legacy for this managed benchmark. Stop if absent. Use peerflow skill with partner antigravity instead of claude. Reviewer pf-antigravity worktree false access ask (readOnly disables Bash). Max 3 calls, maxCalls 3. Do not send permission prompts or extra messages. Three stages: proposals, spec approval, implementation review. Only edit inventory.mjs in cwd. No external network. Use apply_patch. Reviewer MUST use peerflow MCP directly, no shell, use MCP list_tasks to read source. Include actor antigravity and remind reviewer to join_session and propose independently. Lead test via node --check inventory.mjs. Use task id inventory. Confirm submit_result succeeded BEFORE requesting review. Reviewer must submit_evidence and review_result on exact revision. Then finalize. Recheck pending blockers only.";
  const since = Date.now();
  const log = [];
  const roleById = new Map();
  const output = (who, type, data = {}) => {
    const rec = { ms: Date.now() - since, who, type, ...data };
    log.push(rec);
    writeFileSync(events, JSON.stringify(log, null, 2));
    console.log(Math.floor(rec.ms / 1000), who, type, data.tool || data.model || data.reason || "");
  };
  console.log("Run directory:", runDir);
  const bind = (adapter) => ({
    ...adapter,
    startSession: (opts) => {
      const provider = adapter.provider;
      if (provider === "antigravity") {
        checkProfile();
        assert.ok(opts.includeUserMcpServers);
        assert.equal(opts.access, "ask");
      }
      assert.ok(!opts.mcpServers?.peerflow, "The Work thread must discover PeerFlow from the installed profile");
      const started=adapter.startSession(opts);
      if (provider !== "antigravity") return started;
      return started.pipe(Effect.map(client => ({
        ...client,
        send: (text, extras) => Effect.suspend(() => {
          if (peerCalls >= 3) return Effect.die(new Error("CALL_LIMIT"));
          snapshot(); consumeCall(database, session, extras?.turnId, 3);
          peerCalls++;
          return client.send(text, extras);
        }),
      })));
    },
  });
  function snapshot() {
    if (!existsSync(database)) return null;
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout=2000;");
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'").get()) return null;
      session ??= db.prepare("SELECT id FROM sessions").get()?.id; if (!session) return null; const row = db.prepare("SELECT snapshot FROM sessions WHERE id=?").get(session);
      return row ? JSON.parse(row.snapshot) : null;
    } finally {
      db.close();
    }
  }
  const test = Effect.gen(function* () {
    const host = yield* Orchestrator;
    const settings = yield* UserSettings;
    yield* settings.update({ titles: { enabled: false } });
    if (mode === "--preflight") {
      console.log("Cerium live stack ready; no model turns.");
      return;
    }
    let stop = "",
      startedTurns = 0,
      latest = Date.now(),
      children = 0,
      ended = 0;
    const running = new Set();
    const tools = new Map();
    yield* host.events.pipe(
      Stream.runForEach(({ agentId: id, payload: p, raw }) =>
        Effect.gen(function* () {
          const who = roleById.get(id) ?? p.provider ?? "host";
          const mark = (data) => output(who, p._tag, data);
          latest = Date.now();
          switch (p._tag) {
            case "SessionStarted":
              roleById.set(id, p.provider);
              mark({ model: p.model });
              break;
            case "AgentSpawned":
              roleById.set(p.childId, p.provider);
              mark({ provider: p.provider, model: p.model });
              if (++children > 1) stop = "participant cap";
              break;
            case "TurnInput":
              running.add(id);
              mark();
              if (++startedTurns > 20) stop = "turn cap";
              break;
            case "ContextReported":
              if (who==="codex") mark({cumulative:raw?.params?.tokenUsage?.total?.totalTokens});
              break;
            case "ToolCallStarted": {
              tools.set(p.callId, p.toolName);
              const bytes = Buffer.byteLength(JSON.stringify(p.input ?? {}));
              if (p.toolName.endsWith("spawn_agent") || p.toolName.endsWith("continue_agent")) {
                mark({ tool: p.toolName, bytes, brief: String(p.input?.prompt || "").slice(0, 1500) });
              } else mark({ tool: p.toolName, bytes });
              break;
            }
            case "ToolCallCompleted": {
              const tool = tools.get(p.callId) || "unknown";
              const serialized = JSON.stringify(p.output ?? "");
              mark({tool, bytes: Buffer.byteLength(serialized), error: p.isError || undefined,
                ...(tool.endsWith("get_context") && {
                  containsPlans: serialized.includes("proposals"),
                  analyzing: serialized.includes("ANALYZING"),
                  duplicateReceipt: serialized.includes("alreadyProvidedBy")
                })});
              break;
            }
            case "MessageCompleted":
              mark({ text: p.text.slice(0, 2500) });
              break;
            case "PermissionRequested":
              mark({ tool: p.toolName, detail:p.summary?.slice(0,120) });
              yield* host
                .respondToPermission(id, p.requestId, { decision: (p.toolName.startsWith("mcp__peerflow__") || p.toolName.startsWith("peerflow_")) || p.toolName.startsWith("mcp__cerium__") || p.toolName.startsWith("mcp_peerflow_") ? "allow":"deny", scope: "once" })
                .pipe(Effect.ignore);
              break;
            case "SpawnApprovalRequested":
              mark({ model: p.model });
              stop = "unexpected spawn request";
              break;
            case "QuestionAsked":
              mark();
              stop = "question";
              break;
            case "AgentError":
            case "LimitReached":
            case "AuthRequired":
              mark({ reason: p.kind ?? p._tag });
              stop = p._tag;
              break;
            case "UsageReported":
              mark({
                turnId:p.turnId, input: p.inputTokens,
                output: p.outputTokens,
                cache: p.cachedInputTokens ?? 0,
                usd: p.costUsd,
                unreported: p.unreported,
                model: p.model,
              });
              break;
            case "TurnCompleted":
              running.delete(id);
              ended++;
              mark({ reason: p.stopReason });
              break;
          }
        }),
      ),
      Effect.forkScoped,
    );
    yield* Effect.sleep("20 millis");
    const { lead } = yield* host.createThread({
      title: "PeerFlow inventory",
      mode: "work", cwd:runDir,
      lead: { provider: "codex", model: A, access: "acceptEdits", effort: "medium", speed: "standard" },
    });
    roleById.set(lead.id, "codex");
    yield* host.sendUserMessage(lead.id, startText);
    while (!stop) {
      yield* Effect.sleep("500 millis");
      const state = snapshot();
      if (
        state &&
        ["COMPLETED", "BLOCKED"].includes(state.phase) &&
        running.size === 0 &&
        Date.now() - latest > 1000
      )
        break;
      if (Date.now() - since > 420000) {
        stop = "timeout";
        break;
      }
      if (ended && running.size === 0 && Date.now() - latest > 18000) {
        stop = "no pending work";
        break;
      }
      if (Date.now() - latest > 130000) {
        stop = "activity timeout";
        break;
      }
    }
    const state = snapshot();
    output("probe", "end", { reason: stop || state?.phase });
    if (state) {
      const summary = {
        session,
        phase: state.phase,
        elapsed: Date.now()-since, strategy, peerCalls,
        mode: state.mode ?? "Review",
        dispatched: state.spent?.length ?? 0,
        tasks: state.build?.tasks.map(t => ({id:t.id,state:t.state,reviewer:t.review?.by})),
        versions: state.specs.length,
        calls: state.calls,
        initiator: state.initiator,
        authors: state.plans.map((p) => p.author),
        reviewer: state.specs.at(-1)?.approval?.reviewer,
        pending: state.challenges
          .filter((c) => ["Critical","Major"].includes(c.severity) && (!c.resolution || c.invalidated))
          .map((c) => c.id),
        usage: log.filter((row) => row.type === "UsageReported"),
      };
      if (build) {
        const task = state.build?.tasks.find(t => t.id === "inventory");
        if (state.phase === "COMPLETED" && task?.state === "verified" && existsSync(join(runDir,"inventory.mjs")))
          console.log("verified file");
        else process.exitCode = 2;
      }
      writeFileSync(summaryFile, JSON.stringify(summary, null, 2));
      console.log("Review summary:", JSON.stringify(summary));
    }
    if (
      stop ||
      state?.phase !== "COMPLETED" ||
      state?.plans.length !== 2 ||
      children !== 1 ||
      state?.specs.at(-1)?.approval?.reviewer !== "antigravity"
    )
      process.exitCode = 2;
    yield* host.stopAgent(lead.id).pipe(Effect.ignore);
  });
  const main = Effect.gen(function* () {
    const codex = yield* CodexAdapter,
      antigravity = yield* AntigravityAdapter;
    const stack = BusServer.pipe(
      Layer.provideMerge(Orchestrator.layer),
      Layer.provideMerge(BusRegistryLive),
      Layer.provideMerge(BrowserHost.layer),
      Layer.provideMerge(PushHost.unavailable),
      Layer.provideMerge(Computer.unavailable),
      Layer.provideMerge(UserSettings.layer),
      Layer.provide(
        Layer.mergeAll(
          Store.layer({
            filename: ":memory:",
            migrationsFolder: join(dir, "packages", "store", "migrations"),
          }),
          Adapters.fromList([bind(codex), bind(antigravity)]),
          Worktrees.unavailable,
          Checkpoints.unavailable,
          ProjectScripts.unavailable,
          Catalog.fromEntries([
            {
              alias: "pf-antigravity",
              model: B,
              provider: "antigravity",
              effort: "medium",
              description: "Independent PeerFlow reviewer",
              approved: true,
            },
          ]),
          OrchestratorConfig.layer({
            chatDirectory: runDir,
            batchWindow: Duration.millis(250),
            automaticWakeLimit: 12,
            stopChildrenWithLead: true,
            threadBudget: { limit: 0, window: Duration.minutes(20) },
            messageBudget: { limit: 4, window: Duration.minutes(20) },
          }),
        ),
      ),
      Layer.provideMerge(BusHttpServer),
    );
    yield* test.pipe(Effect.provide(stack), Effect.scoped);
  });
  try {
    await run(main);
  } catch (e) {
    console.error(
      String(e)
        .replace(/Bearer [^\s]+/gi, "[redacted]")
        .slice(0, 600),
    );
    process.exitCode = 1;
  } finally {
    if (log.length) writeFileSync(join(logDir,"metrics.json"),JSON.stringify(summarize(log),null,2));
  }
}

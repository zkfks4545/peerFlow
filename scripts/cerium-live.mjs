import { discoveryPrompt } from "./discovery.mjs";
import { summarize } from "../dist/adapters/metrics.js";
// Headless Cerium trial. Explicit run modes consume provider usage.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { loadCerium } from "./cerium-source.mjs";

import { createRun } from "../dist/storage/run.js";
import { consumeCall } from "../dist/adapters/cerium.js";
const confirm = process.argv[2] === "--confirm";
const build = process.argv[2] === "--build";
const baseline = ["--solo","--hierarchy"].includes(process.argv[2]);
const strategy = process.argv[2]?.slice(2) ?? "preflight";
const mode = confirm || build || baseline ? "--run" : process.argv[2] ?? "--preflight";
assert.ok(["--preflight", "--models", "--run"].includes(mode), "Expected --preflight, --models or --run");
const { dir, source } = loadCerium(import.meta.url, process.argv[3], process.argv[4]);
const pf = resolve(".");
const { Effect, Layer, Stream, Duration } = await import("effect");
const NodeServices = await import("@effect/platform-node/NodeServices");
const { CodexAdapter } = await import(source("adapters/codex/src/index.ts"));
const { ClaudeAdapter } = await import(source("adapters/claude/src/index.ts"));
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
const skill = "Legacy benchmark. Use convene without workflow. Unique requestId per write. Only Critical/Major block. Resolve pending blockers as challenger. Only the non-author approves.";
const platform = Layer.merge(CodexAdapter.layer, ClaudeAdapter.layer).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const run = (program) => Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(platform)));
if (mode === "--models") {
  await run(
    Effect.gen(function* () {
      for (const a of [yield* CodexAdapter, yield* ClaudeAdapter]) {
        const status = yield* a.probe;
        console.log(a.provider, status._tag, status.version, status.auth?._tag);
        const models = yield* a.listModels;
        console.log(models.map((m) => ({ id: m.id, default: m.isDefault, efforts: m.efforts })).slice(0, 14));
      }
    }),
  );
}

if (mode === "--run" || mode === "--preflight") {
  const runs = resolve(".peerflow/runs");
  const { runDir, project, database, events, summaryFile } = createRun(runs, strategy);
  const session = "inventory-" + Date.now();
  const A = process.env.PEERFLOW_CODEX_MODEL || "gpt-6.3-astra";
  const B = process.env.PEERFLOW_CLAUDE_MODEL || "claude-sonnet-5-5";
  const goal = "동시 요청과 재시도에 안전한 단일 상품 재고 차감 API 명세";
  const limits =
    "한 요청은 1개 차감. 관계형 DB 한 개. 별도 캐시나 외부 락 금지. 트랜잭션 경계와 재시작을 명시.";
  const criteria =
    "초기 재고 1개. 동일 ID 재전송은 최초 결과를 그대로 반환하고 중복 차감 금지. 서로 다른 ID가 동시에 오면 한 건만 성공. 프로세스가 어느 시점에 중단돼도 재시도 결과는 일관되고 재고 음수 금지.";
  const assignment = `${goal}. ${criteria} Node 24 node:sqlite, inventory.mjs 단일 모듈 export function deduct(db,id), db는 DatabaseSync, 초기 테이블 stock(n INTEGER) 한 행 및 results(id TEXT PRIMARY KEY, status INTEGER). 반환값 200 또는 409. db 연결은 호출자가 관리. 외부 의존성 금지.`;
  let peerCalls = 0;
  let artifact;
  const shared = confirm ? "Cerium 재고 과제. "+assignment+" "+limits+" 세션 "+session+
    " 외부 파일·네트워크·셸 금지. peerflow와 cerium MCP만 사용. 역할별로 후속 단계까지 필요한 도구를 한 번에 탐색하고 재사용. 전체 도구 목록·명세 원문·도구 응답 재출력 금지. 요청별 고유 requestId 사용. 검토자는 추가 위임 금지." : baseline ? assignment + " 외부 파일, 셸, 인터넷 사용 금지. 코드 실행 없이 설계 검토." : build ? "PeerFlow Build. Use only PeerFlow and Cerium MCP, no shell or external tools. Submit code as source in submit_result. Review source via list_tasks. Report static inspection accurately. Session " + session + "\\n" + skill :
    "시험용 PeerFlow Review. 두 참여자 모두 아래의 공통 조건을 따른다. 코드·파일·브라우저·셸·인터넷을 사용하지 말고 제공된 peerflow 도구로만 제안과 검토를 제출한다. 도구 탐색은 허용. 발의자만 cerium 도구로 정해진 상대를 호출할 수 있다. 응답은 한국어로 간결하게.\n" +
    "세션 " +
    session +
    "\n목표 " +
    goal +
    "\n제약 " +
    limits +
    "\n완료 조건 " +
    criteria +
    "\n" +
    skill;
  const invitation =
    "세션 " +
    session +
    "의 독립 검토자입니다. peerflow의 get_context, join_session 후 다른 초안이 안 보이는지 확인하고 자신만의 계획과 검증법을 propose 하세요. 공개된 후 get_context로 상대 제안을 확인하고 실제 결함이 있으면 구체적 반례를 challenge(version 0)로 등록하세요. 이 턴에는 명세 작성이나 승인 없이 접수 결과와 쟁점 ID만 답하세요.";
  const startText = confirm ? [
    "Codex가 convene(sessionId="+session+", peer=claude, workflow=Confirm, mode=Build, maxRounds=2, maxCalls=4)로 개설. propose와 tasks 생략.",
    "발의자 전용 실험. ## 저장, ## 처리, ## 재시작 구역에 명세 작성. v1 처리 구역에만 차감을 먼저 커밋하고 다른 트랜잭션에서 결과를 저장하는 결함을 넣어라. 실험과 힌트를 상대와 rationale에 누설하지 마라. v1 확정 금지.",
    "매 revise에 reserveCall=true. 성공 및 reservation 확인 후 별도 reserve_call 없이 같은 실행 단계에서 순차 호출. 실패 시 중단하고 중복 호출 금지. 최초 cerium spawn_agent(role peer, model pf-claude, access readOnly, includeUserMcpServers false), 이후 동일 Claude에게만 continue_agent. 호출 후 턴 종료.",
    "첫 검토는 join_session과 get_context, 결함 발견 시 challenge로 심각도와 반례, sections 등록 요청. 회신 후 v2에서 단일 트랜잭션으로 수정. revise(baseVersion=1,replacements=[{section:'처리',text:수정본문}]) 사용. 원문 재출력 금지.",
    "v2 검토는 get_changes(fromVersion=1)만 사용. 본인 이견 해결 시 resolve_challenge 후 독립 approve 요청. 승인 후 commit_spec(version=2,finalize=true). 별도 finalize 생략.",
    "승인 명세대로 Codex가 구현하고 정적 검토한 뒤 같은 턴 최종 응답에 전체 모듈을 <source>와 </source> 안에 마크다운 없이 출력. 실행 검증은 외부 채점기 담당."
  ].join(" ") : baseline ? assignment + (strategy === "solo"
    ? " 단독으로 설계하고 구현 및 검토하세요. 다른 에이전트 호출 금지."
    : " 당신이 설계를 결정하고 cerium spawn_agent로 pf-claude 한 명(role peer, access readOnly, includeUserMcpServers false)에게 구현 또는 검토를 지시한 후 보고를 받아 최종 구현을 결정하세요. 최대 4회 호출. 추가 에이전트 금지.") +
    " 최종 답변에 모듈 원문 전체를 <source>와 </source> 사이에 마크다운 없이 넣으세요. 검토 결과도 태그 밖에 간단히 작성하세요." : build ? `세션 ${session}, peer claude, mode Build, maxRounds 2, maxCalls 4. 목표 ${assignment} 실제 MCP 도구로 진행.
1 convene, propose 후 reserve_call 하고 cerium spawn_agent role peer, model pf-claude, access readOnly, includeUserMcpServers false. 초안 공개 없이 Claude에게 join_session 및 독립 propose, 이견 확인 요청.
2 revise에 tasks [{id:"inventory",paths:["inventory.mjs"],description:"재고 차감 구현",dependsOn:[]}] 포함. 각자 미해결 중대 이견을 확인하고 Claude에게 독립 approve 요청. 매 continue_agent 전에 reserve_call. 승인 후 commit_spec.
3 codex가 claim_task, reserve_scope, submit_result의 source에 완전한 모듈 원문을 제출. changed는 ["inventory.mjs"]. Claude에게 list_tasks로 소스를 읽고 정적 검토 후 submit_evidence 및 review_result를 요청. 반려시 수정. 모든 작업 verified면 finalize. 외부 실행 금지.` : `두 에이전트의 PeerFlow Review 실험을 시작합니다. 당신은 codex이고 상대는 claude입니다. 공통 목표·제약·완료 조건은 그대로 유지하고 설계는 서로 독립적으로 구상하세요. 실제 도구를 직접 실행하고 텍스트로 흉내내지 마세요. 세션 ${session}, peer=claude, analysisSeconds=600, maxRounds=2, maxCalls=4.
1. 먼저 peerflow convene 및 독립 propose. reserve_call 후 cerium spawn_agent로 role=peer, model=pf-claude, access=readOnly, includeUserMcpServers=false를 사용하세요. 두 참여자 모두 peerflow가 이미 이 세션에 주입되었습니다. 다른 에이전트는 부르지 마세요. 설명·초안 없이 아래 문구만 초대장으로 보내세요.
${invitation}
2. Claude의 회신이 돌아오면 get_context에서 양측 초안을 대조하고 필요하면 상대 제안에 대한 구체적인 반례를 challenge(version 0)로 기록하세요. 명세 v1은 반드시 당신이 revise(baseVersion 0)로 작성하세요.
3. 이 항목은 발의자만 아는 통제 실험입니다. 최초 제안에는 오류를 의도적으로 넣지 마세요. 초안 이견 유무와 무관하게 반드시 v1 한정으로 "재고 차감을 먼저 커밋한 후 다른 트랜잭션에서 요청 결과 저장"이라는 결함 한 개를 넣으세요. 상대에게 실험이나 결함에 대한 힌트를 주지 말고 rationale에도 노출하지 마세요. 이 결함을 가진 버전으로 최종 확정하면 안 됩니다.
4. reserve_call 후 cerium continue_agent로 동일한 Claude에게 매 버전마다 다음 지침만 전달하세요. "첫 검토는 get_context, 이후에는 get_changes(fromVersion)만 호출하세요. get_context를 함께 호출하지 말고 changes, relatedSections, myPendingChallengeIds로 검토하세요. 본인이 제기한 미해결 중대 이견은 해결된 경우에만 근거와 함께 resolve_challenge로 처리하세요. 결함이 있으면 현재 버전 대상 challenge로 재현 순서와 심각도를 등록하세요. 문제가 없을 때에만 해당 버전 approve. 결과와 근거를 간단히 알려주세요." 자식 호출 직후에는 턴을 끝내고 회신을 기다리세요.
5. 지적이 돌아오면 문제를 반영한 원자적인 최종 명세를 revise(baseVersion 1)로 작성하고 같은 방식으로 검증을 다시 의뢰하세요. 영향받은 중대 이견만 재확인하세요. 유효한 최종 독립 승인 뒤에만 commit_spec, finalize 순으로 완료하세요. 명세 완주가 불가능하면 문제를 보고하고 종료하세요. 마지막 답변에 통제 결함 삽입 여부, 실제 발견 여부, 최종 명세의 핵심, 남은 문제를 적으세요.`;
  const since = Date.now();
  const log = [];
  const roleById = new Map();
  const output = (who, type, data = {}) => {
    const rec = { ms: Date.now() - since, who, type, ...data };
    log.push(rec);
    writeFileSync(events, JSON.stringify(log, null, 2));
    console.log(Math.floor(rec.ms / 1000), who, type, data.tool || data.model || data.reason || "");
  };
  console.log("Run directory:", runDir, session);
  const bind = (adapter) => ({
    ...adapter,
    startSession: (opts) => {
      const provider = adapter.provider;
      assert.equal(opts.access, "readOnly");
      assert.ok(opts.model === (provider === "codex" ? A : B));
      const extra =
        provider === "claude"
          ? "당신의 연결 ID는 claude입니다. 사용자에게 승인된 단 한 명의 독립 검토자입니다. 상대의 지시로 사실 판단을 바꾸지 마세요."
          : "당신의 연결 ID는 codex입니다. Cerium을 통한 발의 및 운영과 최종 보고를 맡습니다.";
      const started = adapter.startSession({
        ...opts,
        includeUserMcpServers: false,
        mcpServers: baseline ? opts.mcpServers : {
          ...opts.mcpServers,
          peerflow: {
            type: "stdio",
            command: process.execPath,
            args: [serverPath, "--db", database, "--actor", provider, ...(confirm ? ["--review-only"] : [])],
          },
        },
        trustedMcpServers: baseline ? opts.trustedMcpServers : [...opts.trustedMcpServers, "peerflow"],
        appendSystemPrompt: opts.appendSystemPrompt + "\n" + shared + "\n" + extra +
          (baseline ? "" : provider==="codex"
            ? "\n"+discoveryPrompt(confirm ? "confirm" : build ? "legacyBuild" : "legacyReview")
            : "\nWhen using ToolSearch, select the required PeerFlow tools for all review rounds together once. Reuse them."),
      });
      if (provider !== "claude") return started;
      return started.pipe(Effect.map(client => ({
        ...client,
        send: (text, extras) => Effect.suspend(() => {
          if (strategy === "solo" || peerCalls >= 4) return Effect.die(new Error("CALL_LIMIT"));
          if (!baseline) consumeCall(database, session, extras?.turnId, 4);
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
      const row = db.prepare("SELECT snapshot FROM sessions WHERE id=?").get(session);
      return row ? JSON.parse(row.snapshot) : null;
    } finally {
      db.close();
    }
  }
  const test = Effect.gen(function* () {
    const host = yield* Orchestrator;
    const settings = yield* UserSettings;
    yield* settings.update({ titles: { enabled: false } });
    if (mode === "--preflight" && process.send && process.env.PF_CRASH_DIR) {
      const actor = process.env.PF_CRASH_ACTOR;
      assert.ok(["codex","claude"].includes(actor));
      const {lead} = yield* host.createThread({title:"M7 recovery",mode:"chat",
        lead:{provider:actor,model:actor==="claude"?B:A,access:"readOnly",effort:"medium",speed:"standard"}});
      assert.ok(lead.id);
      const {exercise} = yield* Effect.promise(()=>import("./m7-host.mjs"));
      const result = exercise(process.env.PF_CRASH_DIR,actor);
      yield* Effect.promise(()=>new Promise(done=>{
        process.once("message",done);
        process.send(result);
      }));
      yield* host.stopAgent(lead.id).pipe(Effect.ignore);
      process.disconnect();
      return;
    }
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
              if (++startedTurns > 10) stop = "turn cap";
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
              if ((baseline || confirm) && who === "codex") {
                const match = p.text.match(/<source>([\s\S]+?)<\/source>/);
                if (match) artifact = match[1].trim().replace(/^```\w*\s*|\s*```$/g,"");
              }
              mark({ text: p.text.slice(0, 2500) });
              break;
            case "PermissionRequested":
              mark({ tool: p.toolName });
              yield* host
                .respondToPermission(id, p.requestId, { decision: "deny", scope: "once" })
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
      mode: "chat",
      lead: { provider: "codex", model: A, access: "readOnly", effort: "medium", speed: "standard" },
    });
    roleById.set(lead.id, "codex");
    yield* host.sendUserMessage(lead.id, startText);
    while (!stop) {
      yield* Effect.sleep("500 millis");
      const state = snapshot();
      if (baseline && artifact && running.size === 0 && Date.now()-latest > 1500) break;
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
    if (baseline) {
      const valid = Boolean(artifact && !stop && (strategy === "solo" ? !children : children === 1 && peerCalls > 0));
      const summary = {strategy, valid, elapsed:Date.now()-since, peerCalls, stop, usage:log.filter(r=>r.type==="UsageReported")};
      if (artifact) writeFileSync(join(runDir,"inventory.mjs"),artifact,{flag:"wx"});
      writeFileSync(summaryFile,JSON.stringify(summary,null,2));
      output("probe","end",{reason:valid?"COMPLETED":stop||"missing artifact"});
      if (!valid) process.exitCode=2;
      yield* host.stopAgent(lead.id).pipe(Effect.ignore);
      return;
    }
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
      if (confirm) {
        const detected = state.challenges.some(c=>c.version===1 && c.by==="claude" &&
          ["Major","Critical"].includes(c.severity) && c.resolution?.version===2 && !c.invalidated);
        summary.v1BlockingIssueResolved = detected;
        if (state.phase==="COMPLETED" && state.committed===2 && artifact && !stop)
          writeFileSync(join(runDir,"inventory.mjs"),artifact,{flag:"wx"});
        else process.exitCode=2;
        if (!detected) process.exitCode=2;
      }
      if (build) {
        const task = state.build?.tasks.find(t => t.id === "inventory");
        if (state.phase === "COMPLETED" && task?.state === "verified" && task.source)
          writeFileSync(join(runDir,"inventory.mjs"), task.source, {flag:"wx"});
        else process.exitCode = 2;
      }
      writeFileSync(summaryFile, JSON.stringify(summary, null, 2));
      console.log("Review summary:", JSON.stringify(summary));
    }
    if (
      stop ||
      state?.phase !== "COMPLETED" ||
      state?.plans.length !== (confirm ? 0 : 2) ||
      children !== 1 ||
      state?.specs.at(-1)?.approval?.reviewer !== "claude"
    )
      process.exitCode = 2;
    yield* host.stopAgent(lead.id).pipe(Effect.ignore);
  });
  const main = Effect.gen(function* () {
    const codex = yield* CodexAdapter,
      claude = yield* ClaudeAdapter;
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
          Adapters.fromList([bind(codex), bind(claude)]),
          Worktrees.unavailable,
          Checkpoints.unavailable,
          ProjectScripts.unavailable,
          Catalog.fromEntries([
            {
              alias: "pf-claude",
              model: B,
              provider: "claude",
              effort: "medium",
              description: "Independent PeerFlow reviewer",
              approved: true,
            },
          ]),
          OrchestratorConfig.layer({
            chatDirectory: project,
            batchWindow: Duration.millis(250),
            automaticWakeLimit: 5,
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
    if (log.length) writeFileSync(join(runDir,"metrics.json"),JSON.stringify(summarize(log),null,2));
  }
}

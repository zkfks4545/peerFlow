import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectMock } from "../dist/adapters/mock.js";

const temp = mkdtempSync(join(tmpdir(), "peerflow-demo-"));
const git = (...args) => execFileSync("git", args, { cwd: temp, stdio: "pipe" });
const db = join(temp, "shared.sqlite");
const sessionId = "inventory";
const read = { sessionId };
const req = (requestId, fields = {}) => ({ sessionId, requestId, ...fields });
let a, b;
try {
  git("init", "-q", "main");
  git("-C", "main", "-c", "user.name=PeerFlow fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-qm", "empty fixture", "--allow-empty");
  git("-C", "main", "worktree", "add", "--detach", "-q", "../other", "HEAD");
  a = await connectMock("A", db, join(temp, "main"));
  b = await connectMock("B", db, join(temp, "other"));
  assert.notEqual(a.pid, b.pid);
  console.log("1. 서로 다른 Git Worktree의 MCP 서버 2개에 연결했습니다.");
  await a.call("convene", req("start", { peer: "B", goal: "재고 차감 요청", constraints: "재고 음수 금지",
    acceptance: "초기 재고 1개, 같은 ID 재시도는 최초 성공을 반환하고 다른 ID는 재고 부족으로 실패" }));
  await a.call("reserve_call", req("invite"));
  await b.call("join_session", req("join"));
  await a.call("propose", req("plan", { plan: "재고가 남아 있으면 하나 차감한다.", verification: "음수 방지 검증" }));
  assert.ok(!(await b.call("get_context", read)).proposals);
  console.log("2. B에게 공통 목표만 보이고 A의 초안은 아직 보이지 않습니다.");
  await b.call("propose", req("plan", { plan: "요청 ID로 결과를 보관한다.", verification: "같은 ID를 두 번 전송한다." }));
  assert.equal((await a.call("get_context", read)).proposals.length, 2);
  await b.call("challenge", req("issue", { version: 0, severity: "Major", issue: "동일 ID 재시도가 실패할 수 있음",
    evidence: "최초 차감 후 재고가 0이므로 재시도가 실패한다." }));
  await a.call("revise", req("v1", { baseVersion: 0, specification: "요청 ID 조회, 재고 차감과 결과 저장을 원자적으로 처리한다. 같은 ID는 저장된 결과를 반환한다.",
    rationale: "B가 제시한 재시도 반례를 반영한다." }));
  await assert.rejects(a.call("commit_spec", req("too-early", { version: 1 })), /BLOCKING_CHALLENGE/);
  console.log("3. B가 재시도 오류를 지적했습니다. 해결 확인 전의 명세 확정을 차단했습니다.");
  await b.close();
  b = await connectMock("B", db, join(temp, "other"));
  await a.call("reserve_call", req("verify"));
  await b.call("resolve_challenge", req("resolve", { challengeId: 1, version: 1, evidence: "저장된 결과를 우선 반환하는 조건 확인" }));
  await assert.rejects(a.call("approve", req("self", { version: 1, evidence: "자체 확인" })), /INDEPENDENT_REVIEW_REQUIRED/);
  await b.call("approve", req("review", { version: 1, evidence: "명세상 같은 ID는 동일한 응답, 다른 ID는 재고 부족" }));
  await a.call("commit_spec", req("commit", { version: 1 }));
  const report = await a.call("finalize", req("finish", { version: 1 }));
  assert.equal(report.phase, "COMPLETED");
  console.log("4. 재접속 후 B가 검토했습니다. 명세 v1 확정, 미해결 쟁점 %d개.", report.unresolved.length);
  console.log("Review 완료 · 자동화된 예시이며 실제 모델 추론과 재고 기능 구현은 수행하지 않았습니다.");
} finally {
  await Promise.allSettled([a?.close(), b?.close()]);
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}

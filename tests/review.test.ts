import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ReviewStore } from "../packages/storage/sqlite.js";
import type { ToolName } from "../packages/core/protocol.js";

const sessionId = "inventory-1";
const context = { goal: "Stock", constraints: "No negative stock", acceptance: "Exactly once" };
const init = { requestId: "start", peer: "B", ...context, maxCalls: 1, analysisSeconds: 10 };
const version1 = { version: 1, evidence: "checked repeat" };
let now: number;
let store: ReviewStore;
const call = (actor: string, name: ToolName, fields: object = {}) => store.run(actor, name, { sessionId, ...fields });
const write = (actor: string, name: ToolName, fields: object = {}) => call(actor, name, { requestId: name, ...fields });
const plan = (actor: string) => write(actor, "propose", { plan: actor + "-private", verification: actor + "-test" });
const pair = () => { call("A", "convene", init); write("B", "join_session"); };
const discuss = () => { pair(); plan("A"); plan("B"); };
const revise = (baseVersion = 0) => write("A", "revise", { requestId: "v" + baseVersion, baseVersion,
  specification: "version " + (baseVersion + 1), rationale: "cover retries" });
const challenge = (version = 0, severity = "Major") => write("B", "challenge", {
  version, severity, issue: "duplicate", evidence: "two requests" });

beforeEach(() => { now = 100; store = new ReviewStore(":memory:", () => now); });
afterEach(() => store.close());

describe("Review protocol", () => {
  it("binds the initiator to the first caller, independent of the provider name", () => {
    expect(call("B", "convene", { ...init, peer: "A" })).toMatchObject({ initiator: "B" });
    expect(write("A", "join_session")).toMatchObject({ initiator: "B", actor: "A" });
    expect(call("A", "get_context")).toMatchObject({ context });
    expect(() => write("A", "reserve_call")).toThrow("INITIATOR_ONLY");
  });

  it("requires two unique identities and does not accept arbitrary actor input", () => {
    expect(() => call("B", "convene", init)).toThrow("DISTINCT_PEER_REQUIRED");
    call("A", "convene", init);
    expect(() => call("C", "get_context")).toThrow("NOT_A_MEMBER");
    expect(() => write("C", "join_session")).toThrow("NOT_A_MEMBER");
    expect(() => write("B", "join_session", { actor: "A" })).toThrow("INVALID_INPUT");
    expect(() => call("B", "get_changes")).toThrow("NOT_A_MEMBER");
  });

  it("seals both plan and verification until two separate submissions", () => {
    pair();
    const receipt = plan("B");
    const views = [receipt, ...(["get_context", "get_session", "get_changes", "get_budget"] as const).map(t => call("A", t))];
    expect(JSON.stringify(views)).not.toMatch(/B-private|B-test/);
    expect(() => write("B", "propose", { requestId: "overwrite", plan: "other", verification: "other" })).toThrow("ALREADY_SUBMITTED");
    expect(() => revise()).toThrow("NOT_REVIEWABLE");
    plan("A");
    expect(call("A", "get_context")).toMatchObject({ phase: "DELIBERATING", proposals: [{ author: "B" }, { author: "A" }] });
    expect(call("B", "get_context")).toMatchObject({ proposals: [{ plan: "B-private" }, { plan: "A-private" }] });
  });

  it("releases once at the deadline without inventing an approval", () => {
    pair(); plan("A");
    now = 10099;
    expect(call("B", "get_context")).not.toHaveProperty("proposals");
    now++;
    expect(call("B", "get_context")).toMatchObject({ phase: "DELIBERATING", proposals: [{ author: "A" }] });
    expect(() => plan("B")).toThrow("ANALYSIS_CLOSED");
    revise();
    expect(() => write("A", "commit_spec", { version: 1 })).toThrow("APPROVAL_REQUIRED");
    expect(JSON.stringify(call("A", "get_changes")).split("deadline_reached")).toHaveLength(2);
  });

  it("blocks when no one submits by the deadline", () => {
    pair(); now += 10000;
    expect(call("A", "get_session")).toMatchObject({ phase: "BLOCKED" });
    expect(() => revise()).toThrow("SESSION_CLOSED");
  });

  it("deduplicates a retry and detects conflicting reuse of its id", () => {
    pair();
    const first = write("A", "reserve_call");
    expect(write("A", "reserve_call")).toEqual(first);
    expect(() => write("A", "report_blocker", { requestId: "reserve_call", reason: "wrong" })).toThrow("REQUEST_ID_CONFLICT");
    expect(() => write("A", "reserve_call", { requestId: "extra" })).toThrow("CALL_LIMIT");
    expect(call("A", "get_budget")).toMatchObject({ callsReserved: 1 });
    expect(call("A", "get_session")).toMatchObject({ sequence: 3 });
  });

  it.each(["Major", "Critical"])("blocks %s until the challenger confirms the fix", severity => {
    discuss(); challenge(0, severity); revise();
    expect(() => write("A", "commit_spec", { version: 1 })).toThrow("BLOCKING_CHALLENGE");
    expect(() => write("B", "approve", version1)).toThrow("BLOCKING_CHALLENGE");
    expect(() => write("A", "resolve_challenge", { challengeId: 1, ...version1 })).toThrow("CHALLENGER_ONLY");
    write("B", "resolve_challenge", { challengeId: 1, ...version1 });
    expect(() => write("A", "approve", version1)).toThrow("INDEPENDENT_REVIEW_REQUIRED");
    write("B", "approve", version1);
    expect(() => write("A", "finalize", { version: 1 })).toThrow("SPEC_NOT_COMMITTED");
    write("B", "commit_spec", { version: 1 });
    expect(() => write("B", "finalize", { version: 1 })).toThrow("INITIATOR_ONLY");
    const result = write("A", "finalize", { version: 1 });
    expect(result).toMatchObject({ mode: "Review", phase: "COMPLETED", unresolved: [], specification: { approval: { reviewer: "B" } } });
    expect(write("A", "finalize", { version: 1 })).toEqual(result);
    expect(() => revise(1)).toThrow("SESSION_CLOSED");
  });

  it("requires fresh checks of all prior notes before approval and commit", () => {
    discuss(); challenge(0, "Minor"); revise();
    write("B", "resolve_challenge", { challengeId: 1, ...version1 });
    revise(1);
    const v2 = { version: 2, evidence: "verified again", requestId: "approve2" };
    expect(() => write("B", "approve", v2)).toThrow("RECHECK_REQUIRED");
    expect(() => write("A", "commit_spec", { version: 2 })).toThrow("RECHECK_REQUIRED");
    write("B", "resolve_challenge", { ...v2, requestId: "check2", challengeId: 1 });
    write("B", "approve", v2);
    write("A", "commit_spec", { version: 2 });
    expect(write("A", "finalize", { version: 2 })).toMatchObject({ unresolved: [] });
  });

  it("preserves history, invalidates old approvals and caps rounds", () => {
    discuss(); revise(); write("B", "approve", version1); revise(1);
    expect(call("B", "get_context", { specVersion: 1 })).toMatchObject({ specification: { version: 1, approval: { reviewer: "B" } } });
    expect(() => write("A", "commit_spec", { version: 1 })).toThrow("STALE_VERSION");
    expect(() => write("A", "commit_spec", { version: 2 })).toThrow("APPROVAL_REQUIRED");
    expect(() => revise(2)).toThrow("ROUND_LIMIT");
    expect(call("A", "get_changes", { after: 7 })).toMatchObject({ events: [{ type: "revise", version: 2 }] });
  });

  it("a new challenge invalidates the existing approval even on the same version", () => {
    discuss(); revise(); write("B", "approve", version1); challenge(1);
    write("B", "resolve_challenge", { challengeId: 1, ...version1 });
    expect(() => write("A", "commit_spec", { version: 1 })).toThrow("APPROVAL_REQUIRED");
  });

  it("requires a previous resolution to be checked again on a revised specification", () => {
    discuss(); challenge(); revise();
    write("B", "resolve_challenge", { challengeId: 1, ...version1 });
    write("B", "approve", version1);
    revise(1);
    const v2 = { requestId: "approve2", version: 2, evidence: "fix still present" };
    expect(() => write("B", "approve", v2)).toThrow("BLOCKING_CHALLENGE");
    write("B", "resolve_challenge", { ...v2, requestId: "check2", challengeId: 1 });
    write("B", "approve", v2);
    write("A", "commit_spec", { version: 2 });
    expect(write("A", "finalize", { version: 2 })).toMatchObject({ unresolved: [] });
  });

  it("does not put secret-looking text or pre-release blocker details into receipts", () => {
    pair();
    expect(() => write("A", "propose", { plan: "Bearer FAKE_EXAMPLE_CREDENTIAL", verification: "verify" })).toThrow("POSSIBLE_SECRET");
    const r = write("A", "report_blocker", { reason: "private diagnostic" });
    expect(JSON.stringify([r, call("B", "get_context"), call("B", "get_changes")])).not.toContain("private diagnostic");
    expect(() => plan("B")).toThrow("SESSION_CLOSED");
  });

  it("keeps workspaces independent and does not touch an unrelated DB", () => {
    pair(); plan("A");
    expect(() => call("A", "get_session", { sessionId: "different" })).toThrow("SESSION_NOT_FOUND");
    const folder = mkdtempSync(join(tmpdir(), "peerflow-db-"));
    try {
      const path = join(folder, "other.sqlite");
      const db = new DatabaseSync(path);
      db.exec("CREATE TABLE external(id INTEGER)"); db.close();
      expect(() => new ReviewStore(path)).toThrow("NOT_PEERFLOW_DATABASE");
      expect(readdirSync(folder)).toEqual(["other.sqlite"]);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
});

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

  it("reserves with a draft once and rolls back a failed combined revision", () => {
    call("A","convene",{...init,workflow:"Confirm"});
    const first={baseVersion:0,specification:"## Keep\nunchanged\n## Edit\nold",rationale:"draft",reserveCall:true};
    const receipt=write("A","revise",first);
    expect(receipt).toMatchObject({version:1,reservation:{number:1,remaining:0}});
    expect(receipt).not.toHaveProperty("joined");
    expect(write("A","revise",first)).toEqual(receipt);
    write("B","join_session");
    const next={requestId:"v2",baseVersion:1,replacements:[{section:"Edit",text:"new"}],rationale:"fix"};
    expect(()=>write("B","revise",{...next,reserveCall:true})).toThrow("INITIATOR_ONLY");
    expect(()=>write("A","revise",{...next,reserveCall:true})).toThrow("CALL_LIMIT");
    expect(call("A","get_budget")).toMatchObject({roundsUsed:1,callsReserved:1});
    expect(()=>write("A","revise",{...next,replacements:[{section:"X",text:"bad"}]})).toThrow("UNKNOWN_SECTION");
    expect(()=>write("A","revise",{...next,replacements:[{section:"Edit",text:"bad\n## New"}]})).toThrow("INVALID_REPLACEMENT");
    write("A","revise",next);
    expect(call("B","get_context")).toMatchObject({specification:{specification:"## Keep\nunchanged\n## Edit\nnew"}});
    expect(()=>write("A","revise",{...next,requestId:"stale"})).toThrow("STALE_VERSION");
  });

  it("finishes only a peer-approved spec as lead and preserves both events on retry", () => {
    call("A","convene",{...init,workflow:"Confirm",mode:"Build"});
    revise();
    write("B","join_session");
    const close={version:1,finalize:true};
    expect(()=>write("A","commit_spec",close)).toThrow("APPROVAL_REQUIRED");
    challenge(1);
    expect(()=>write("A","commit_spec",close)).toThrow("BLOCKING_CHALLENGE");
    write("B","resolve_challenge",{challengeId:1,...version1});
    write("B","approve",version1);
    expect(()=>write("B","commit_spec",close)).toThrow("INITIATOR_ONLY");
    const result=write("A","commit_spec",close);
    expect(result).toMatchObject({phase:"COMPLETED",version:1,approval:{reviewer:"B"},handoff:{verification:"pending"}});
    expect(result).not.toHaveProperty("specification");
    expect(write("A","commit_spec",close)).toEqual(result);
    expect(call("A","get_changes",{after:6})).toMatchObject({events:[{type:"commit_spec"},{type:"finalize"}]});
  });

  it("hands off a single draft with advisory notes",()=>{
    call("A","convene",{...init,workflow:"Confirm",mode:"Build"});
    revise();
    write("B","join_session");
    expect(call("B","get_context")).toMatchObject({specification:{version:1}});
    expect(call("B","get_context")).not.toHaveProperty("proposals");
    write("B","approve",version1);
    challenge(1,"Preference");
    write("A","commit_spec",{version:1});
    expect(()=>write("A","reserve_call")).toThrow("SPEC_CLOSED");
    expect(write("A","finalize",{version:1})).toMatchObject({handoff:{host:"Cerium",verification:"pending"},unresolved:[{severity:"Preference"}]});
  });

  it("retains unaffected decisions and returns a compact version diff",()=>{
    discuss();
    const stable="## A\n"+"stable ".repeat(100);
    const draft=(baseVersion:number,body:string)=>write("A","revise",{requestId:"s"+baseVersion,baseVersion,specification:stable+"\n## B\n"+body,rationale:"update"});
    draft(0,"old");
    write("B","challenge",{version:1,severity:"Major",issue:"A",evidence:"check",sections:["A"]});
    write("B","resolve_challenge",{challengeId:1,...version1});
    draft(1,"new");
    const changes=call("B","get_changes",{fromVersion:1});
    expect(JSON.stringify(changes)).not.toContain("stable");
    expect(JSON.stringify(changes).length).toBeLessThan(JSON.stringify(call("B","get_context")).length / 2);
    expect(call("B","get_context",{sections:["B"]})).toEqual({version:2,sections:[{section:"B",text:"new"}]});
    expect(call("B","get_context")).not.toHaveProperty("proposals");
    expect(call("B","get_context",{history:true})).toHaveProperty("proposals");
    expect(changes).toMatchObject({version:2,changes:[{section:"B",before:"old",after:"new"}],pendingChallengeIds:[]});
    expect(()=>write("A","commit_spec",{version:2})).toThrow("APPROVAL_REQUIRED");
    write("B","approve",{version:2,evidence:"checked B"});
  });

  it("reopens only dependent blockers, retaining evidence and requiring independent approval", () => {
    call("A","convene",{...init,workflow:"Confirm",mode:"Build"});
    write("B","join_session");
    const draft = (baseVersion:number) => write("A","revise",{
      baseVersion, requestId:"spec"+baseVersion, rationale:"inventory",
      specification:"## Storage\n"+baseVersion+"\n## Commit\natomic\n## Retry\nreturn saved response",
      dependencies:[{section:"Retry",dependsOn:["Commit"]},{section:"Commit",dependsOn:["Storage"]}]
    });
    draft(0);
    expect(()=>write("B","challenge",{...version1,severity:"Major",issue:"unknown",sections:["typo"]})).toThrow("UNKNOWN_SECTION");
    write("B","challenge",{...version1,severity:"Critical",issue:"double debit",sections:["Retry"]});
    write("B","resolve_challenge",{challengeId:1,...version1});
    write("B","approve",version1);
    draft(1);
    expect(call("B","get_changes",{fromVersion:1})).toMatchObject({
      affected:["Storage","Commit","Retry"],pendingChallengeIds:[1],
      challenges:[{invalidated:true,resolution:{version:1}}]
    });
    expect(()=>write("B","approve",{requestId:"second",version:2,evidence:"ok"})).toThrow("BLOCKING_CHALLENGE");
    write("B","resolve_challenge",{requestId:"fixed",challengeId:1,version:2,evidence:"same transaction"});
    write("B","approve",{requestId:"second",version:2,evidence:"verified storage"});
    write("A","commit_spec",{version:2});
    expect(write("A","finalize",{version:2})).toMatchObject({phase:"COMPLETED",unresolved:[]});
  });

  it("invalidates deleted anchors and refuses to inherit dangling dependencies", () => {
    call("A","convene",{...init,workflow:"Confirm",maxRounds:3});
    write("B","join_session");
    const draft = (baseVersion:number,specification:string,dependencies?:object[]) =>
      write("A","revise",{requestId:"draft"+baseVersion,baseVersion,specification,dependencies,rationale:"rename"});
    draft(0,"## A\nold\n## B\ntext",[{section:"B",dependsOn:["A"]}]);
    write("B","challenge",{...version1,severity:"Major",issue:"atomicity",sections:["A"]});
    write("B","resolve_challenge",{...version1,challengeId:1});
    expect(()=>draft(1,"## B\ntext")).toThrow("INVALID_DEPENDENCY");
    draft(1,"## B\ntext",[]);
    expect(call("B","get_changes",{fromVersion:1})).toMatchObject({
      changes:[{section:"A",after:null},{section:"B",dependsOn:[]}],pendingChallengeIds:[1]
    });
    write("B","resolve_challenge",{requestId:"check2",version:2,challengeId:1,evidence:"removed"});
    draft(2,"## B\nchanged");
    expect(call("B","get_context")).toMatchObject({pendingChallengeIds:[1]});
  });

  it("permits advisory feedback without mandatory reapproval", () => {
    discuss(); challenge(0, "Minor"); revise();
    write("B", "resolve_challenge", { challengeId: 1, ...version1 });
    revise(1);
    const v2 = { version: 2, evidence: "verified again", requestId: "approve2" };
    expect(call("B","get_context")).toMatchObject({pendingChallengeIds:[]});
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

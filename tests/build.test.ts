import { expect, it } from "vitest";
import { ReviewStore } from "../packages/storage/sqlite.js";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { exportSpec } from "../packages/storage/export.js";

it("restores a checkpoint after restart, fences the old lead and recovers a reservation",()=>{
  const dir = mkdtempSync(join(tmpdir(),"pf-restart-"));
  const file = join(dir,"state.sqlite");
  let now = 0;
  const root = join(dir,"checkout");
  mkdirSync(root);
  execFileSync("git",["init","-q",root]);
  let store = new ReviewStore(file,()=>now,root);
  try {
    const call = fixture(store,{successor:"b",leaseSeconds:1});
    call("a","revise",{baseVersion:0,specification:"spec",rationale:"ok",tasks:[{id:"t",description:"task",paths:["src"]}]});
    call("b","approve",{version:1,evidence:"checked"});
    call("a","commit_spec",{version:1});
    call("a","claim_task",{version:1,taskId:"t"});
    call("a","reserve_scope",{version:1,taskId:"t",paths:["src"]});
    writeFileSync(join(root,"src"),"half done");
    call("a","checkpoint",{note:"half done"});
    store.close();
    now = 1001;
    store = new ReviewStore(file,()=>now,root);
    const action = (actor:string,name:string,args:object={})=>store.run(actor,name,{sessionId:"s",requestId:name+actor,...args});
    const handover = {epoch:1,evidence:"host stopped",hostStopped:true};
    expect(action("b","transfer_lead",handover)).toMatchObject({lead:"b",epoch:2});
    action("b","recover_task",{...handover,epoch:2,previous:"a",taskId:"t",version:1});
    expect(readFileSync(join(root,"src"),"utf8")).toBe("half done");
    expect(()=>action("b","recover_task",{...handover,requestId:"second",epoch:2,previous:"a",taskId:"t",version:1})).toThrow("INVALID_CLAIM");
    action("a","heartbeat");
    expect(()=>action("a","release_task",{taskId:"t",version:1})).toThrow("NOT_TASK_OWNER");
    expect(()=>action("a","reserve_call")).toThrow("INITIATOR_ONLY");
    expect(store.run("b","list_tasks",{sessionId:"s"})).toMatchObject({tasks:[{owner:"b",reserved:["src"]}]});
    expect(store.run("b","get_context",{sessionId:"s"})).toMatchObject({runtime:{members:[{note:"half done"},{}]}});
    writeFileSync(join(root,"src"),"half done + finished");
    const task = {taskId:"t",version:1};
    action("b","submit_result",{...task,changed:["src"],result:"finished"});
    action("a","submit_evidence",{...task,revision:1,passed:true,evidence:"checked recovered file"});
    action("a","review_result",{...task,revision:1,accept:true,reason:"verified"});
    expect(action("b","finalize",{version:1})).toMatchObject({phase:"COMPLETED"});
  } finally {store.close();rmSync(dir,{recursive:true,force:true});}
});

it("pauses on uncertain host state",()=>{
  let now = 0;
  const store = new ReviewStore(":memory:",()=>now);
  try {
    const call = fixture(store,{leaseSeconds:1});
    now = 1001;
    expect(call("b","transfer_lead",{epoch:1,hostStopped:false,evidence:"unknown"})).toMatchObject({phase:"PAUSED"});
    expect(()=>call("b","reserve_call")).toThrow("SESSION_PAUSED");
    call("a","heartbeat");
    expect(call("a","resume_session",{epoch:1,evidence:"checked"})).toMatchObject({phase:"DELIBERATING"});
  } finally {store.close();}
});

it("expires a session without consuming another call and reports a blocker",()=>{
  let now = 0;
  const store = new ReviewStore(":memory:",()=>now);
  try {
    const call = fixture(store,{timeLimitSeconds:2});
    now = 2001;
    expect(()=>call("a","reserve_call")).toThrow("TIME_LIMIT");
    expect(call("a","report_blocker",{reason:"time"})).toMatchObject({phase:"BLOCKED",blocker:{reason:"time"},budget:{callsReserved:0}});
  } finally {store.close();}
});

it("invalidates downstream results and completes only with fresh proof",()=>{
  const store = new ReviewStore(":memory:");
  try {
    const call = fixture(store);
    const tasks = ["x","y"].map(id=>({id,description:id,paths:[id],dependsOn:id==="y"?["x"]:[]}));
    for (const version of [1,2]) {
      call("a","revise",{baseVersion:version-1,specification:"spec"+version,rationale:"change",tasks});
      call("b","approve",{version,evidence:"verified"});
      call("a","commit_spec",{version});
      expect(()=>call("b","claim_task",{taskId:"y",version})).toThrow("TASK_UNAVAILABLE");
      for (const taskId of ["x","y"]) {
        const args = {taskId,version};
        call("a","claim_task",args);
        call("a","reserve_scope",{...args,paths:[taskId]});
        call("a","submit_result",{...args,changed:[taskId],result:"updated"});
        if (version===2) expect(()=>call("b","submit_evidence",{...args,revision:1,passed:true,evidence:"old"})).toThrow("STALE_RESULT");
        call("b","submit_evidence",{...args,revision:version,passed:true,evidence:"new"});
        call("b","review_result",{...args,revision:version,accept:true,reason:"ok"});
      }
      if (version===1) call("b","request_reopen",{version,affected:["x"],reason:"dependency change"});
    }
    expect(call("a","finalize",{version:2})).toMatchObject({phase:"COMPLETED",build:{changes:[{affected:["x","y"]}]}});
  } finally {store.close();}
});

it("keeps the rejected revision and enforces the resubmission limit",()=>{
  const store = new ReviewStore(":memory:");
  try {
    const call = fixture(store,{maxRetries:1});
    call("a","revise",{baseVersion:0,specification:"spec",rationale:"why",tasks:[{id:"x",description:"impl",paths:["x"]}]});
    call("b","approve",{version:1,evidence:"checked"});
    call("a","commit_spec",{version:1});
    const task = {version:1,taskId:"x"};
    call("a","claim_task",task);
    call("a","reserve_scope",{...task,paths:["x"]});
    const submit = ()=>call("a","submit_result",{...task,result:"impl",changed:["x"]});
    for (const revision of [1,2]) {
      submit();
      call("b","review_result",{...task,revision,accept:false,reason:"failed"});
    }
    expect(submit).toThrow("RETRY_LIMIT");
    expect(call("a","list_tasks")).toMatchObject({tasks:[{attempts:[{revision:1},{revision:2}]}]});
  } finally {store.close();}
});

export function fixture(store: ReviewStore, extra = {}) {
  let n = 0;
  const call = (actor:string, name:string, args:object = {}) =>
    store.run(actor,name,{sessionId:"s",...(!name.startsWith("get_") && name !== "list_tasks" ? {requestId:"r"+(++n)} : {}),...args});
  call("a","convene",{mode:"Build",peer:"b",goal:"goal",constraints:"limits",acceptance:"tests",...extra});
  call("b","join_session");
  for (const actor of ["a","b"]) call(actor,"propose",{plan:"plan",verification:"check"});
  return call;
}

it("cannot skip managed implementation with combined finalization",()=>{
  const store=new ReviewStore(":memory:");
  try {
    const call=fixture(store);
    call("a","revise",{baseVersion:0,specification:"spec",rationale:"plan",tasks:[{id:"t",description:"task",paths:["file"]}]});
    call("b","approve",{version:1,evidence:"ok"});
    expect(()=>call("a","commit_spec",{version:1,finalize:true})).toThrow("MANAGED_BUILD_REQUIRED");
    expect(call("a","commit_spec",{version:1})).toMatchObject({phase:"IMPLEMENTING"});
  } finally { store.close(); }
});

it("checks actual changes, independent proof, claims, reopening and export", () => {
  const root = mkdtempSync(join(tmpdir(),"pf-"));
  execFileSync("git",["init","-q",root]);
  const store = new ReviewStore(":memory:",Date.now,root);
  try {
    const call = fixture(store);
    const tasks = ["one","two"].map(id => ({id,description:id,paths:["file"]}));
    const spec = (version:number) => {
      call("a","revise",{baseVersion:version-1,specification:"version "+version,rationale:"why",tasks});
      call("b","approve",{version,evidence:"checked"});
      call("a","commit_spec",{version});
    };
    spec(1);
    const task = {taskId:"one",version:1};
    const other = {...task,taskId:"two"};
    call("a","claim_task",task);
    call("b","claim_task",other);
    call("a","reserve_scope",{...task,paths:["file"]});
    expect(()=>call("b","reserve_scope",{...other,paths:["file"]})).toThrow("SCOPE_CONFLICT");
    const submit = () => call("a","submit_result",{...task,result:"done",changed:["file"]});
    writeFileSync(join(root,"file"),"ok");
    writeFileSync(join(root,"outside"),"unexpected");
    expect(submit).toThrow("WORKSPACE_MISMATCH");
    rmSync(join(root,"outside"));
    submit();
    const proof = {...task,revision:1};
    const review = {...proof,accept:true,reason:"ok"};
    expect(()=>call("a","review_result",review)).toThrow("INDEPENDENT");
    expect(()=>call("b","review_result",review)).toThrow("VERIFICATION");
    call("b","submit_evidence",{...proof,passed:true,evidence:"tests passed"});
    call("b","review_result",review);
    call("b","request_reopen",{version:1,affected:["two"],reason:"new requirement"});
    spec(2);
    expect(call("a","list_tasks")).toMatchObject({tasks:[{state:"verified"},{state:"ready"}]});
    call("b","claim_task",{...other,version:2});
    call("b","reserve_scope",{...other,version:2,paths:["file"]});
    writeFileSync(join(root,"file"),"new");
    call("b","submit_result",{...other,version:2,result:"new",changed:["file"]});
    const verify = {...other,version:2,revision:1};
    call("a","submit_evidence",{...verify,passed:true,evidence:"ok"});
    call("a","review_result",{...verify,accept:true,reason:"ok"});
    writeFileSync(join(root,"file"),"unreviewed");
    expect(()=>call("a","finalize",{version:2})).toThrow("STALE_WORKSPACE");
    writeFileSync(join(root,"file"),"new");
    expect(call("a","finalize",{version:2})).toMatchObject({phase:"COMPLETED"});
    const file = join(root,"spec.md");
    const {markdown} = call("a","get_committed_spec",{version:2}) as {markdown:string};
    exportSpec(file,markdown);
    exportSpec(file,markdown);
    writeFileSync(file,"manual");
    expect(()=>exportSpec(file,markdown)).toThrow("SPEC_FILE_CHANGED");
  } finally { store.close(); rmSync(root,{recursive:true,force:true}); }
});

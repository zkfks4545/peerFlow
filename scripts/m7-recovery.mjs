import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync,mkdtempSync,writeFileSync } from "node:fs";
import { join,resolve } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ReviewStore } from "../dist/storage/sqlite.js";

const root = resolve(".peerflow/runs");
mkdirSync(root,{recursive:true});
const dir = mkdtempSync(join(root,"failover-"));
const db = join(dir,"review.sqlite");
const records = [];
async function host(actor) {
  const proc = fork("scripts/cerium-live.mjs",["--preflight"],{
    env:{...process.env,PF_CRASH_DIR:dir,PF_CRASH_ACTOR:actor},windowsHide:true
  });
  try {
    const outcome = await Promise.race([
      once(proc,"message").then(([data])=>data),
      once(proc,"exit").then(([code])=>{throw Error("host exited "+code);}),
      delay(30000,null,{ref:false}).then(()=>{throw Error("host timeout");})
    ]);
    assert.equal(outcome.actor,actor);
    records.push({pid:proc.pid,...outcome});
    const exit = once(proc,"exit");
    if (actor==="codex") assert.ok(proc.kill("SIGKILL"));
    else proc.send("shutdown");
    const [code,signal] = await exit;
    if (actor==="codex") assert.ok(signal==="SIGKILL" || code!==0);
    else assert.equal(code,0);
    records.at(-1).exit = signal ?? code;
  } finally {
    if (proc.exitCode===null && !proc.signalCode) proc.kill();
  }
}
await host("codex");
await delay(2200);
await host("claude");
const store = new ReviewStore(db);
try {
  const base = {sessionId:"failover"};
  const view = store.run("claude","get_context",base);
  assert.equal(view.phase,"COMPLETED");
  assert.equal(view.initiator,"codex");
  assert.equal(view.lead,"claude");
  assert.equal(view.epoch,2);
  assert.equal(view.runtime.members[0].note,"verified v1");
  assert.equal(view.budget.callsReserved,1);
  const events = store.run("claude","get_changes",base).events.map(e=>e.type);
  for (const type of ["transfer_lead","commit_spec","finalize"]) assert.equal(events.filter(t=>t===type).length,1);
  const report = {records,phase:view.phase,events,epoch:view.epoch};
  writeFileSync(join(dir,"result.json"),JSON.stringify(report,null,2));
  console.log(dir,report);
} finally {store.close();}

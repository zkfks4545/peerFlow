import assert from "node:assert/strict";
import { join } from "node:path";
import { ReviewStore } from "../dist/storage/sqlite.js";
export function exercise(dir,actor) {
  const store = new ReviewStore(join(dir,"review.sqlite"));
  let n=0;
  const call = (who,name,args={})=>store.run(who,name,{sessionId:"failover",requestId:actor+"-"+(++n),...args});
  try {
    if (actor==="codex") {
      call(actor,"convene",{peer:"claude",successor:"claude",leaseSeconds:2,goal:"retry",constraints:"one",acceptance:"once"});
      call(actor,"reserve_call");
      call("claude","join_session");
      for (const id of ["codex","claude"]) call(id,"propose",{plan:id,verification:"retry"});
      call(actor,"revise",{baseVersion:0,specification:"atomic",rationale:"retry"});
      call("claude","approve",{version:1,evidence:"checked"});
      call(actor,"commit_spec",{version:1});
      call(actor,"checkpoint",{note:"verified v1"});
      assert.throws(()=>call("claude","transfer_lead",{epoch:1,hostStopped:true,evidence:"early"}),/LEASE_ACTIVE/);
      return {actor,phase:"FINALIZING",earlyTransfer:"denied"};
    }
    const transfer = {epoch:1,hostStopped:true,evidence:"parent observed host process exit and lease expiration"};
    const result = call(actor,"transfer_lead",transfer);
    assert.equal(result.epoch,2);
    assert.throws(()=>call(actor,"transfer_lead",transfer),/STALE_EPOCH/);
    call("codex","heartbeat");
    assert.throws(()=>call("codex","finalize",{version:1}),/INITIATOR_ONLY/);
    assert.equal(call(actor,"finalize",{version:1}).phase,"COMPLETED");
    return {actor,phase:"COMPLETED",oldLead:"denied",duplicateTransfer:"denied"};
  } finally {store.close();}
}

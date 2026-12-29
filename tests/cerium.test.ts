import { it, expect } from "vitest";
import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReviewStore } from "../packages/storage/sqlite.js";
import { consumeCall } from "../packages/adapters/cerium.js";

it("charges each Cerium peer turn once across restarts",()=>{
  const root = mkdtempSync(join(tmpdir(),"pf-call-"));
  const file = join(root,"state.db");
  const store = new ReviewStore(file);
  try {
    store.run("a","convene",{sessionId:"s",requestId:"start",peer:"b",goal:"g",constraints:"c",acceptance:"a"});
    expect(()=>consumeCall(file,"s","t1",1)).toThrow("MISSING_RESERVATION");
    store.run("a","reserve_call",{sessionId:"s",requestId:"r"});
    consumeCall(file,"s","t1",1);
    expect(()=>consumeCall(file,"s","t1",1)).toThrow("DUPLICATE_TURN");
    store.run("a","reserve_call",{sessionId:"s",requestId:"r2"});
    expect(()=>consumeCall(file,"s","t2",1)).toThrow("MISSING_RESERVATION");
  } finally {store.close();rmSync(root,{recursive:true,force:true});}
});

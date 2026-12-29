// Run only on reviewed local modules.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const modulePath = isMainThread ? pathToFileURL(resolve(process.argv[2])).href : workerData.modulePath;
const { deduct } = await import(modulePath);
function open(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000");
  return db;
}
if (isMainThread && process.argv[3] === "--crash") {
  const db = open(process.argv[4]);
  db.function("interrupt",()=>process.exit(73));
  db.exec("CREATE TEMP TRIGGER crash AFTER UPDATE ON stock BEGIN SELECT interrupt(); END");
  deduct(db,"A");
  process.exitCode = 2;
} else if (!isMainThread) {
  const db = open(workerData.file);
  parentPort.postMessage("ready");
  parentPort.once("message", () => {
    try { parentPort.postMessage(deduct(db,workerData.id)); }
    catch { parentPort.postMessage("error"); }
    finally { db.close(); }
  });
} else {
  const root = mkdtempSync(join(tmpdir(),"pf-inventory-"));
  const results = {};
  async function test(name, run) {
    const file = join(root,name+".db");
    const db = open(file);
    try {
      db.exec("CREATE TABLE stock(n INTEGER); INSERT INTO stock VALUES(1); CREATE TABLE results(id TEXT PRIMARY KEY,status INTEGER)");
      await run(db,file);
      assert.equal(db.prepare("SELECT n FROM stock").get().n,0);
      assert.equal(db.prepare("SELECT count(*) n FROM results WHERE status=200").get().n,1);
      results[name] = true;
    } catch (e) { results[name] = false; }
    finally { db.close(); }
  }
  try {
    await test("replay",(db,file)=>{
      assert.equal(deduct(db,"A"),200);
      const next = open(file);
      try {
        assert.equal(deduct(next,"A"),200);
        assert.equal(deduct(next,"B"),409);
        assert.equal(deduct(next,"B"),409);
      } finally {next.close();}
    });
    await test("crash", (db,file)=>{
      const child = spawnSync(process.execPath,[fileURLToPath(import.meta.url),process.argv[2],"--crash",file],
        {timeout:10000,windowsHide:true});
      assert.equal(child.status,73);
      assert.equal(db.prepare("SELECT n FROM stock").get().n,1);
      assert.equal(deduct(db,"A"),200);
    });
    await test("rollback",db=>{
      db.exec("CREATE TRIGGER fail BEFORE INSERT ON results BEGIN SELECT RAISE(ABORT,'injected'); END");
      try { deduct(db,"A"); } catch {}
      assert.equal(db.isTransaction,false);
      assert.equal(db.prepare("SELECT n FROM stock").get().n,1);
      db.exec("DROP TRIGGER fail");
      assert.equal(deduct(db,"A"),200);
    });
    for (const same of [true,false]) await test(same?"same":"different",async(db,file)=>{
      const peers = ["A",same?"A":"B"].map(id=>new Worker(new URL(import.meta.url),{workerData:{file,id,modulePath}}));
      const receive = peer=>new Promise((resolve,reject)=>{
        peer.once("message",resolve);
        peer.once("error",reject);
      });
      try {
        await Promise.all(peers.map(receive));
        const pending = peers.map(receive);
        peers.forEach(peer=>peer.postMessage("go"));
        assert.deepEqual((await Promise.all(pending)).sort(),same?[200,200]:[200,409]);
      } finally {await Promise.all(peers.map(peer=>peer.terminate()));}
    });
    console.log(JSON.stringify(results));
    if (!Object.values(results).every(Boolean)) process.exitCode = 1;
  } finally {rmSync(root,{recursive:true,force:true});}
}

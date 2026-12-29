import { execFileSync,execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { join,resolve } from "node:path";
import assert from "node:assert/strict";
import { connectMock } from "../dist/adapters/mock.js";
const runs = resolve(".peerflow/runs");
mkdirSync(runs,{recursive:true});
const dir = mkdtempSync(join(runs,"worktrees-"));
const base = join(dir,"main");
const db = join(dir,"review.sqlite");
const git = (cwd,...args)=>execFileSync("git",["-C",cwd,"-c","user.name=PeerFlow","-c","user.email=test@example.invalid","-c","commit.gpgSign=false","-c","core.autocrlf=false",...args],{encoding:"utf8",stdio:"pipe"}).trim();
mkdirSync(base);
git(base,"init","-b","main");
writeFileSync(join(base,"README.md"),"test\n");
git(base,"add",".");
git(base,"commit","-m","seed");
const clients = [];
async function client(actor,root) {
  const c = await connectMock(actor,db,root,true);
  clients.push(c);
  return c;
}
const writes = promisify(execFile);
let n=0;
const send = (c,name,args={})=>c.call(name,{sessionId:"build",requestId:"request"+(++n),...args});
const tasks = ["add","multiply"].map(id=>({id,paths:[id+".mjs"],description:id}));
const roots = tasks.map(({id})=>join(dir,id));
const actors = ["alice","bob"];
const log = [];
try {
  for(const [i,t] of tasks.entries()) git(base,"worktree","add","-b",t.id,roots[i]);
  const lead = await client("alice",base);
  const workers = await Promise.all(roots.map((root,i)=>client(actors[i],root)));
  const [a,b] = workers;
  await send(lead,"convene",{mode:"Build",goal:"arithmetic",constraints:"ESM",acceptance:"run tests",peer:"bob"});
  await send(b,"join_session");
  await Promise.all(workers.map((c,i)=>send(c,"propose",{plan:tasks[i].id,verification:"calculate"})));
  await send(a,"revise",{baseVersion:0,specification:"add and multiply",rationale:"separate modules",tasks});
  await send(b,"approve",{version:1,evidence:"independent files"});
  await send(lead,"commit_spec",{version:1});
  const args = i=>({version:1,taskId:tasks[i].id});
  await Promise.all(workers.map(async(c,i)=>{
    await send(c,"claim_task",args(i));
    await send(c,"reserve_scope",{...args(i),paths:tasks[i].paths});
  }));
  await Promise.all(roots.map((cwd,i)=>writes(process.execPath,["-e",
    "require('node:fs').writeFileSync(process.argv[1],process.argv[2])",tasks[i].paths[0],
    "export const "+tasks[i].id+" = (a,b) => a "+(i?"*":"+")+" b;\n"],{cwd,windowsHide:true})));
  await Promise.all(workers.map((c,i)=>send(c,"submit_result",{...args(i),result:tasks[i].id,changed:tasks[i].paths})));
  for(const [i,t] of tasks.entries()) {
    const reviewer = await client(actors[1-i],roots[i]);
    const expr = "import {"+t.id+"} from './"+t.id+".mjs'; if("+t.id+"(3,4)!=="+(i?12:7)+") throw Error()";
    await writes(process.execPath,["--input-type=module","-e",expr],{cwd:roots[i],windowsHide:true});
    await send(reviewer,"submit_evidence",{...args(i),revision:1,passed:true,evidence:expr});
    await send(reviewer,"review_result",{...args(i),revision:1,accept:true,reason:"passed"});
    git(roots[i],"add",".");
    git(roots[i],"commit","-m",t.id);
  }
  await assert.rejects(send(lead,"finalize",{version:1}),/STALE_WORKSPACE/);
  log.push("unmerged rejected");
  const conflict = join(dir,"conflict");
  git(base,"worktree","add","-b","collision",conflict);
  writeFileSync(join(conflict,"add.mjs"),"conflicting file\n");
  git(conflict,"add",".");
  git(conflict,"commit","-m","collision");
  assert.throws(()=>git(conflict,"merge","add"));
  assert.ok(git(conflict,"ls-files","-u"));
  const {inspect} = await import("../dist/storage/workspace.js");
  assert.throws(()=>inspect(conflict),/MERGE_CONFLICT/);
  log.push("real add/add conflict detected");
  git(conflict,"merge","--abort");
  for(const t of tasks) git(base,"merge","--no-ff","-m","merge "+t.id,t.id);
  await writes(process.execPath,["--input-type=module","-e","import {add} from './add.mjs';import {multiply} from './multiply.mjs';if(multiply(add(2,3),4)!==20) throw Error()"],{cwd:base,windowsHide:true});
  const path = join(base,"add.mjs");
  const saved = readFileSync(path);
  writeFileSync(path,"unreviewed");
  await assert.rejects(send(lead,"finalize",{version:1}),/STALE_WORKSPACE/);
  writeFileSync(path,saved);
  log.push("post-merge tampering rejected");
  assert.equal(git(base,"status","--porcelain"),"");
  const report = await send(lead,"finalize",{version:1});
  assert.equal(report.phase,"COMPLETED");
  const result = {log,head:git(base,"rev-parse","HEAD"),report};
  writeFileSync(join(dir,"result.json"),JSON.stringify(result,null,2));
  console.log(dir,log,report.phase);
} finally {await Promise.allSettled(clients.map(c=>c.close()));}

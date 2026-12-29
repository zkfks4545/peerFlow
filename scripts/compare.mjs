import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const [batch,round] = process.argv.slice(2);
assert.match(batch,/^[a-z0-9-]{1,40}$/);
assert.match(round,/^[123]$/);
const dir = join(".peerflow","runs",batch);
mkdirSync(dir,{recursive:true});
const file = join(dir,"round-"+round+".json");
const trials = ["solo","hierarchy","build"].map(strategy=>({strategy}));
writeFileSync(file,JSON.stringify(trials),{flag:"wx"});
await Promise.all(trials.map(async trial=>{
  const child = spawn(process.execPath,["scripts/cerium-live.mjs","--"+trial.strategy],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data",chunk=>{
    output += chunk;
    const match = output.match(/Run directory: .*[/\\]([\w-]+) inventory-/);
    if (match && !trial.run) {
      trial.run = match[1];
      console.log(trial.strategy,trial.run);
      writeFileSync(file,JSON.stringify(trials));
    }
    for(const line of chunk.split("\n")) if (/TurnCompleted|probe end|AgentError/.test(line)) console.log(trial.strategy,line);
  });
  child.stderr.on("data",chunk=>console.error(trial.strategy,String(chunk).slice(0,200)));
  trial.exit = await new Promise(resolve=>child.once("exit",resolve));
  writeFileSync(file,JSON.stringify(trials));
  if (trial.exit !== 0) process.exitCode=1;
}));

import { check, type Command, type TaskPlan } from "./protocol.js";
import type { Session } from "./review.js";

interface Evidence { by: string; evidence: string; passed: boolean; revision: number }
export interface Task extends TaskPlan {
  state: "ready" | "claimed" | "submitted" | "verified";
  baseline?: Record<string,string>;
  submittedAt?: number;
  submittedFiles?: Record<string,string>;
  owner?: string;
  reserved: string[];
  revision: number;
  attempts?: { revision:number; result:string; changed:string[]; source?:string; reason:string }[];
  result?: string;
  changed?: string[];
  source?: string;
  evidence: Evidence[];
  review?: { by: string; reason: string; accept: boolean };
}
export interface Build {
  tasks: Task[];
  history: { version: number; tasks: Task[]; reason: string; affected: string[] }[];
}
const key = (path: string) => path.normalize("NFC").toLowerCase();
const overlaps = (a: string, b: string) => key(a) === key(b) || key(a).startsWith(key(b)+"/") || key(b).startsWith(key(a)+"/");

export function validatePlan(plan: TaskPlan[]) {
  const done = new Set<string>();
  for (const t of plan) {
    check(!done.has(t.id) && t.dependsOn.every(id => done.has(id)), "INVALID_DEPENDENCY_ORDER");
    check(new Set(t.paths.map(key)).size === t.paths.length, "DUPLICATE_PATH");
    done.add(t.id);
  }
}

function affectedTasks(plan: TaskPlan[], ids: string[]) {
  const changed = new Set(ids);
  for (const t of plan) if (t.dependsOn.some(id => changed.has(id))) changed.add(t.id);
  return changed;
}

export function startBuild(s: Session, plan: TaskPlan[]) {
  const build = s.build ??= { tasks: [], history: [] };
  const affected = affectedTasks(plan, plan.filter(p => {
    const old = build.tasks.find(t => t.id === p.id);
    return !old || old.state !== "verified" || old.description !== p.description ||
      JSON.stringify(old.paths) !== JSON.stringify(p.paths) ||
      JSON.stringify(old.dependsOn) !== JSON.stringify(p.dependsOn);
  }).map(p => p.id));
  build.tasks = plan.map(p => {
    const old = build.tasks.find(t => t.id === p.id);
    if (old && !affected.has(p.id)) return old;
    return { ...p, state: "ready", reserved: [], revision: old?.revision ?? 0, evidence: [] };
  });
  s.phase = "IMPLEMENTING";
}

export function updateBuild(s: Session, actor: string, cmd: Extract<Command,{input:{version:number}}> ) {
  const b = s.build;
  check(b && ["IMPLEMENTING","VERIFYING","FINALIZING"].includes(s.phase), "BUILD_NOT_ACTIVE");
  check(cmd.input.version === s.committed, "STALE_VERSION");
  if (cmd.name === "request_reopen") {
    check(s.specs.length < s.maxRounds, "ROUND_LIMIT");
    const { affected, reason, version } = cmd.input;
    check(affected.every(id => b.tasks.some(t => t.id === id)), "UNKNOWN_TASK");
    const ids = affectedTasks(b.tasks, affected);
    b.history.push({ version, reason, affected: [...ids], tasks: structuredClone(b.tasks) });
    for (const t of b.tasks) if (ids.has(t.id)) t.state = "ready";
    s.phase = "DELIBERATING";
    return;
  }
  const input = cmd.input;
  check("taskId" in input, "UNKNOWN_TASK");
  const t = b.tasks.find(item => item.id === input.taskId);
  check(t, "UNKNOWN_TASK");
  if (cmd.name === "claim_task") {
    check(t.state === "ready" && t.dependsOn.every(id => b.tasks.some(d => d.id === id && d.state === "verified")), "TASK_UNAVAILABLE");
    t.owner = actor;
    t.state = "claimed";
  } else if (cmd.name === "review_result" || cmd.name === "submit_evidence") {
    check(t.state === "submitted" && t.revision === cmd.input.revision, "STALE_RESULT");
    if (cmd.name === "submit_evidence") {
      const { evidence, passed, revision } = cmd.input;
      t.evidence.push({ by: actor, evidence, passed, revision });
    } else {
      check(actor !== t.owner, "INDEPENDENT_REVIEW_REQUIRED");
      const { accept, reason } = cmd.input;
      const proof = t.evidence.filter(e => e.by === actor && e.revision === t.revision).at(-1);
      check(!accept || proof?.passed, "VERIFICATION_REQUIRED");
      t.review = { by: actor, accept, reason };
      t.state = accept ? "verified" : "claimed";
      if (accept) t.reserved = [];
      else {
        (t.attempts ??= []).push({revision:t.revision,result:t.result!,source:t.source,changed:t.changed!,reason});
      }
    }
  } else {
    check(t.owner === actor && t.state === "claimed", "NOT_TASK_OWNER");
    if (cmd.name === "reserve_scope") {
      const paths = cmd.input.paths;
      check(paths.length === t.paths.length && t.paths.every(p => paths.includes(p)), "INVALID_SCOPE");
      check(!b.tasks.some(other => other !== t && other.reserved.some(a => paths.some(p => overlaps(a,p)))), "SCOPE_CONFLICT");
      t.reserved = paths;
    } else if (cmd.name === "release_task") {
      delete t.owner;
      delete t.baseline;
      t.reserved = [];
      t.state = "ready";
    } else if (cmd.name === "submit_result") {
      const { result, changed } = cmd.input;
      check(changed.every(p => t.reserved.includes(p)), "OUT_OF_SCOPE");
      check((t.attempts?.length ?? 0) <= (s.maxRetries ?? 3), "RETRY_LIMIT");
      t.source = cmd.input.source;
      t.result = result;
      t.changed = changed;
      t.revision++;
      delete t.review;
      t.state = "submitted";
    }
  }
  s.phase = b.tasks.every(t => t.state === "verified") ? "FINALIZING" :
    b.tasks.some(t => t.state === "submitted") ? "VERIFYING" : "IMPLEMENTING";
}

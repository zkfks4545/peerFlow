import { runtime, recover, type Runtime } from "../runtime/recovery.js";
import { startBuild, validatePlan, updateBuild, type Build } from "./build.js";
import type { TaskPlan } from "./protocol.js";
import { type Command, check, Rejected } from "./protocol.js";

import { diff, replaceSections, split, validateDependencies, type Dependency } from "./changes.js";

interface Plan { author: string; plan: string; verification: string }
interface Spec {
  dependencies?: Dependency[];
  tasks?: TaskPlan[];
  version: number; author: string; specification: string; rationale: string;
  approval?: { reviewer: string; evidence: string };
}
interface Challenge {
  id: number; by: string; version: number; severity: string; issue: string; evidence: string;
  sections?: string[];
  invalidated?: boolean;
  resolution?: { version: number; evidence: string };
}
type Phase = "CANCELLED" | "PAUSED" | "IMPLEMENTING" | "VERIFYING" | "ANALYZING" | "DELIBERATING" | "SPECIFYING" | "FINALIZING" | "COMPLETED" | "BLOCKED";
export interface Session {
  workflow?: "Confirm" | "Independent";
  runtime?: Runtime;
  mode?: "Review" | "Build";
  build?: Build;
  workspaceId?: string;
  integration?: { rootId: string; initial: Record<string,string> };
  expiresAt?: number;
  maxRetries?: number;
  committed?: number;
  sessionId: string;
  initiator: string;
  invited: string;
  joined: string[];
  context: { goal: string; constraints: string; acceptance: string };
  phase: Phase;
  deadline: number;
  plans: Plan[];
  releasedAt?: number;
  specs: Spec[];
  challenges: Challenge[];
  blocker?: { by: string; reason: string };
  maxRounds: number;
  maxCalls: number;
  calls: number;
  spent?: string[];
  events: { sequence: number; at: number; actor: string | null; type: string; version: number }[];
}

function event(s: Session, now: number, actor: string | null, type: string) {
  s.events.push({ sequence: s.events.length + 1, at: now, actor, type, version: s.specs.length });
}

export function openReview(actor: string, cmd: Command, now: number): Session {
  check(cmd.name === "convene", "SESSION_NOT_FOUND");
  const { sessionId, peer, goal, constraints, acceptance, analysisSeconds, maxRounds, maxCalls } = cmd.input;
  check(actor !== peer, "DISTINCT_PEER_REQUIRED");
  const s: Session = { sessionId, mode: cmd.input.mode, initiator: actor, invited: peer, joined: [actor], context: { goal, constraints, acceptance },
    phase: "ANALYZING", deadline: now + analysisSeconds * 1000, plans: [], specs: [], challenges: [],
    maxRounds, maxCalls, calls: 0, events: [] };
  s.workflow = cmd.input.workflow;
  if (s.workflow === "Confirm") {
    s.phase = "SPECIFYING";
    s.releasedAt = now;
  }
  if (cmd.input.timeLimitSeconds) s.expiresAt = now + cmd.input.timeLimitSeconds * 1000;
  s.maxRetries = cmd.input.maxRetries ?? 3;
  const r = runtime(s,now);
  check(!cmd.input.successor || cmd.input.successor===peer,"INVALID_SUCCESSOR");
  r.successor = cmd.input.successor;
  r.leaseMs = (cmd.input.leaseSeconds ?? 300)*1000;
  r.members[0]!.until = now+r.leaseMs;
  event(s, now, actor, "convene");
  return s;
}

// Evaluated under the storage transaction, including on the first read after a restart.
function releaseIfReady(s: Session, now: number) {
  if (s.phase !== "ANALYZING" || (s.plans.length < 2 && now < s.deadline)) return;
  s.releasedAt = now;
  s.phase = s.plans.length === 0 ? "BLOCKED" : "DELIBERATING";
  if (!s.plans.length) s.blocker = { by: "runtime", reason: "NO_PROPOSALS" };
  event(s, now, null, s.plans.length === 2 ? "all_submitted" : "deadline_reached");
}

function reserve(s: Session, lead: boolean) {
  check(lead, "INITIATOR_ONLY");
  check(s.phase !== "FINALIZING", "SPEC_CLOSED");
  check(s.calls < s.maxCalls, "CALL_LIMIT");
  s.calls++;
}

function budget(s: Session) {
  return { expiresAt: s.expiresAt, maxRetries: s.maxRetries, roundsUsed: s.specs.length, maxRounds: s.maxRounds, callsReserved: s.calls, callsDispatched: s.spent?.length ?? 0, maxCalls: s.maxCalls };
}

function status(s: Session, actor: string) {
  return { sessionId: s.sessionId, mode: s.mode ?? "Review", workflow: s.workflow ?? "Legacy", actor, initiator: s.initiator, invited: s.invited,
    joined: s.joined, phase: s.phase, deadline: s.deadline, submitted: s.plans.map(p => p.author),
    releasedAt: s.releasedAt, version: s.specs.length, sequence: s.events.length,
    lead: s.runtime?.lead ?? s.initiator, epoch: s.runtime?.epoch ?? 1, blockedBy: s.blocker?.by };
}

function blocking(c: Challenge) {
  return c.severity === "Critical" || c.severity === "Major";
}

function openIssues(s: Session) {
  return s.challenges.filter(c => !c.resolution || c.invalidated ||
    (blocking(c) && !c.sections && c.resolution.version !== s.specs.length && c.invalidated === undefined));
}

function verifiedVersion(s: Session, version: number) {
  const spec = s.specs.at(-1);
  check(spec?.version === version, "STALE_VERSION");
  check(!openIssues(s).some(blocking), "BLOCKING_CHALLENGE");
  return spec;
}

function publicTasks(s: Session) {
  return s.build?.tasks.map(({baseline,submittedFiles,...task})=>task) ?? [];
}

function report(s: Session) {
  return { mode: s.mode ?? "Review", sessionId: s.sessionId, phase: s.phase, context: s.context, specification: s.specs.at(-1),
    ...(s.workflow && s.mode === "Build" && s.phase === "COMPLETED" &&
      {handoff: {host: "Cerium", version: s.committed, implementation: "pending", verification: "pending"}}),
    build: s.build && { tasks: publicTasks(s), changes: s.build.history.map(({version,reason,affected})=>({version,reason,affected})) }, blocker: s.blocker, unresolved: openIssues(s), budget: budget(s) };
}

export function apply(s: Session, actor: string, cmd: Command, now: number): object {
  const joined = s.joined.includes(actor);
  const invited = actor === s.invited;
  check(joined || (invited && (cmd.name === "join_session" || cmd.name === "get_context")), "NOT_A_MEMBER");
  releaseIfReady(s, now);

  switch (cmd.name) {
    case "list_tasks": return { version: s.committed, tasks: publicTasks(s), phase: s.phase };
    case "get_session": return status(s, actor);
    case "get_budget": return budget(s);
    case "get_committed_spec": {
      const version = s.committed ?? (["COMPLETED","FINALIZING"].includes(s.phase) ? s.specs.length : 0);
      check(version > 0 && version === cmd.input.version, "NOT_COMMITTED_VERSION");
      const spec = s.specs[version - 1]!;
      const plan = spec.tasks?.map(t => "- " + t.id + " · " + t.description + " (" + t.paths.join(", ") + ")").join("\n");
      return { version, markdown: "# " + s.context.goal + " · v" + version + "\n\n" + spec.specification + "\n" + (plan ? "\n## Tasks\n\n" + plan + "\n" : "") };
    }
    case "get_changes": {
      const { after, fromVersion } = cmd.input;
      if (fromVersion !== undefined) {
        const latest = s.specs.at(-1);
        check(latest && fromVersion <= latest.version, "UNKNOWN_VERSION");
        check(!s.build && !latest.tasks, "USE_MANAGED_CONTEXT");
        const pending = openIssues(s);
        const blockers = pending.filter(blocking);
        const delta = diff(s.specs[fromVersion - 1], latest);
        const changed = new Set(delta.changes.map(c => c.section));
        const parts = split(latest.specification);
        const relatedSections = delta.affected
          .filter(section => !changed.has(section) && parts.has(section))
          .map(section => ({ section, text: parts.get(section) }));
        return {
          sessionId: s.sessionId, sequence: s.events.length, phase: s.phase,
          fromVersion, version: latest.version, author: latest.author,
          rationale: latest.rationale, approval: latest.approval,
          ...delta, relatedSections,
          pendingChallengeIds: blockers.map(c => c.id),
          myPendingChallengeIds: blockers.filter(c => c.by === actor).map(c => c.id),
          challenges: pending,
        };
      }
      const events = s.events.filter(e => e.sequence > after).slice(0, 100);
      return { events, lastSequence: s.events.length };
    }
    case "get_context": {
      const common = { ...status(s, actor), context: s.context };
      // No raw session serialization. A participant never receives the other draft early.
      if (!joined || s.releasedAt === undefined) return common;
      const requested = cmd.input.specVersion;
      const specification = requested === undefined ? s.specs.at(-1) : s.specs[requested - 1];
      check(requested === undefined || specification, "UNKNOWN_VERSION");
      const pending = openIssues(s).filter(blocking);
      if (cmd.input.sections) {
        check(specification, "UNKNOWN_VERSION");
        const parts = split(specification.specification);
        const selected = cmd.input.sections.map(section => {
          check(parts.has(section), "UNKNOWN_SECTION");
          return {section, text: parts.get(section)};
        });
        return {version: specification.version, sections: selected};
      }
      return { ...common,
        runtime: s.runtime, budget: budget(s),
        pendingChallengeIds: pending.map(c => c.id),
        myPendingChallengeIds: pending.filter(c => c.by === actor).map(c => c.id),
        ...(s.plans.length && (!specification || cmd.input.history) ? { proposals: s.plans } : {}),
        challenges: cmd.input.history ? s.challenges : openIssues(s), specification,
        blocker: s.blocker, ...(cmd.input.history && ["BLOCKED","COMPLETED"].includes(s.phase) && { report: report(s) }) };
    }
    case "convene": throw new Rejected("SESSION_EXISTS");
  }

  check(!["COMPLETED","BLOCKED","CANCELLED"].includes(s.phase), "SESSION_CLOSED");
  const r = runtime(s,now);
  const lead = actor === r.lead;
  if (["heartbeat","checkpoint","pause_session","resume_session","cancel_session","transfer_lead","recover_task"].includes(cmd.name)) {
    recover(s,actor,cmd,now);
    event(s,now,actor,cmd.name);
    return status(s,actor);
  }
  check(s.phase !== "PAUSED","SESSION_PAUSED");
  if (s.expiresAt && now >= s.expiresAt) {
    check(["report_blocker","finalize"].includes(cmd.name), "TIME_LIMIT");
  }
  const member = r.members.find(m=>m.actor===actor);
  if (member) {
    check(member.until > now,"HEARTBEAT_REQUIRED");
    member.until = now+r.leaseMs;
  }
  const current = s.specs.at(-1);
  switch (cmd.name) {
    case "claim_task": case "reserve_scope": case "release_task": case "submit_result":
    case "submit_evidence": case "review_result": case "request_reopen":
      updateBuild(s, actor, cmd);
      break;
    case "join_session":
      check(!joined && actor === s.invited, "ALREADY_JOINED");
      s.joined.push(actor);
      r.members.push({actor,until:now+r.leaseMs});
      break;
    case "reserve_call":
      reserve(s, lead);
      break;
    case "propose": {
      check(s.phase === "ANALYZING", "ANALYSIS_CLOSED");
      check(!s.plans.some(p => p.author === actor), "ALREADY_SUBMITTED");
      const { plan, verification } = cmd.input;
      s.plans.push({ author: actor, plan, verification });
      break;
    }
    case "challenge": {
      check(s.phase === "DELIBERATING" || s.phase === "SPECIFYING", "NOT_REVIEWABLE");
      const { version, severity, issue, evidence } = cmd.input;
      check(version === s.specs.length, "STALE_VERSION");
      check(current ? current.author !== actor : s.plans.some(p => p.author !== actor), "OTHER_AUTHOR_REQUIRED");
      const { sections } = cmd.input;
      if (sections) {
        check(current, "UNKNOWN_SECTION");
        const keys = split(current.specification);
        check(sections.every(k => keys.has(k)), "UNKNOWN_SECTION");
      }
      const item = { id: s.challenges.length + 1, by: actor, version, severity, issue, evidence, sections };
      s.challenges.push(item);
      if (current && blocking(item)) delete current.approval;
      break;
    }
    case "revise": {
      check(s.phase === "DELIBERATING" || s.phase === "SPECIFYING", "NOT_REVIEWABLE");
      const { baseVersion, replacements, rationale } = cmd.input;
      check(baseVersion === s.specs.length, "STALE_VERSION");
      check(s.specs.length < s.maxRounds, "ROUND_LIMIT");
      check(Boolean(cmd.input.specification) !== Boolean(replacements), "INVALID_INPUT");
      let specification = cmd.input.specification;
      if (replacements) {
        check(current, "UNKNOWN_VERSION");
        specification = replaceSections(current.specification, replacements);
      }
      check(specification, "INVALID_INPUT");
      const { tasks } = cmd.input;
      check(Boolean(tasks) === (s.mode === "Build" && !s.workflow), "BUILD_PLAN_REQUIRED");
      if (tasks) validatePlan(tasks);
      const next = { tasks, version: baseVersion + 1, author: actor, specification, rationale,
        dependencies: cmd.input.dependencies ?? current?.dependencies };
      validateDependencies(next);
      if (cmd.input.reserveCall) reserve(s, lead);
      if (current) {
        const { affected } = diff(current, next);
        const tasksChanged = JSON.stringify(current.tasks) !== JSON.stringify(tasks);
        for (const issue of s.challenges) {
          if (!blocking(issue) || !issue.resolution) continue;
          if (tasksChanged || (affected.length && (!issue.sections || issue.sections.some(k => affected.includes(k))))) {
            issue.invalidated = true;
          }
        }
      }
      s.specs.push(next);
      s.phase = "SPECIFYING";
      break;
    }
    case "resolve_challenge": {
      check(s.phase === "SPECIFYING", "NOT_REVIEWABLE");
      const { challengeId, version, evidence, sections } = cmd.input;
      const item = s.challenges[challengeId - 1];
      check(item?.by === actor, "CHALLENGER_ONLY");
      check(current?.version === version, "STALE_VERSION");
      check(item.resolution?.version !== version, "ALREADY_RESOLVED");
      if (sections) {
        const keys = split(current.specification);
        check(sections.every(k => keys.has(k)), "UNKNOWN_SECTION");
        item.sections = sections;
      }
      // After a deletion, a stale anchor cannot protect against future regressions.
      if (item.sections?.some(k => !split(current.specification).has(k))) delete item.sections;
      item.resolution = { version, evidence };
      item.invalidated = false;
      break;
    }
    case "approve": {
      check(s.phase === "SPECIFYING", "NOT_REVIEWABLE");
      const spec = verifiedVersion(s, cmd.input.version);
      check(spec.author !== actor, "INDEPENDENT_REVIEW_REQUIRED");
      check(!spec.approval, "ALREADY_APPROVED");
      spec.approval = { reviewer: actor, evidence: cmd.input.evidence };
      break;
    }
    case "commit_spec": {
      check(s.phase === "SPECIFYING", "NOT_REVIEWABLE");
      check(r.epoch === 1 || lead,"STALE_LEAD");
      const spec = verifiedVersion(s, cmd.input.version);
      check(spec.approval && spec.approval.reviewer !== spec.author, "APPROVAL_REQUIRED");
      if (cmd.input.finalize) {
        check(lead, "INITIATOR_ONLY");
        check(!spec.tasks, "MANAGED_BUILD_REQUIRED");
      }
      s.committed = spec.version;
      if (spec.tasks) startBuild(s, spec.tasks);
      else s.phase = "FINALIZING";
      break;
    }
    case "report_blocker":
      s.blocker = { by: actor, reason: cmd.input.reason };
      s.phase = "BLOCKED";
      break;
    case "finalize":
      check(lead, "INITIATOR_ONLY");
      check(s.phase === "FINALIZING", "SPEC_NOT_COMMITTED");
      verifiedVersion(s, cmd.input.version);
      s.phase = "COMPLETED";
      break;
  }

  event(s, now, actor, cmd.name);
  if (cmd.name === "commit_spec" && cmd.input.finalize) {
    s.phase = "COMPLETED";
    event(s, now, actor, "finalize");
    const {sessionId, mode, phase, handoff, unresolved, budget} = report(s);
    return {sessionId, mode, phase, version:s.committed, approval:current?.approval,
      handoff, unresolved, budget};
  }
  const reserved = cmd.name === "revise" && cmd.input.reserveCall;
  if (reserved) event(s, now, actor, "reserve_call");
  releaseIfReady(s, now);
  if (cmd.name === "finalize" || (cmd.name === "report_blocker" && s.releasedAt !== undefined)) return report(s);
  if (reserved || (s.workflow && ["revise","reserve_call","approve","challenge","resolve_challenge"].includes(cmd.name))) {
    return {sessionId:s.sessionId, version:s.specs.length, phase:s.phase,
      ...(cmd.name === "challenge" && {challengeId:s.challenges.length}),
      ...((reserved || cmd.name === "reserve_call") &&
        {reservation:{number:s.calls, remaining:s.maxCalls-s.calls}})};
  }
  return { ...status(s, actor), ...(cmd.name === "challenge" && { challengeId: s.challenges.length }),
    ...(cmd.name === "reserve_call" && { budget: budget(s) }) };
}

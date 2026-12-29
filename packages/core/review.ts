import { type Command, check, Rejected } from "./protocol.js";

interface Plan { author: string; plan: string; verification: string }
interface Spec {
  version: number; author: string; specification: string; rationale: string;
  approval?: { reviewer: string; evidence: string };
}
interface Challenge {
  id: number; by: string; version: number; severity: string; issue: string; evidence: string;
  resolution?: { version: number; evidence: string };
}
type Phase = "ANALYZING" | "DELIBERATING" | "SPECIFYING" | "FINALIZING" | "COMPLETED" | "BLOCKED";
export interface Session {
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
  events: { sequence: number; at: number; actor: string | null; type: string; version: number }[];
}

function event(s: Session, now: number, actor: string | null, type: string) {
  s.events.push({ sequence: s.events.length + 1, at: now, actor, type, version: s.specs.length });
}

export function openReview(actor: string, cmd: Command, now: number): Session {
  check(cmd.name === "convene", "SESSION_NOT_FOUND");
  const { sessionId, peer, goal, constraints, acceptance, analysisSeconds, maxRounds, maxCalls } = cmd.input;
  check(actor !== peer, "DISTINCT_PEER_REQUIRED");
  const s: Session = { sessionId, initiator: actor, invited: peer, joined: [actor], context: { goal, constraints, acceptance },
    phase: "ANALYZING", deadline: now + analysisSeconds * 1000, plans: [], specs: [], challenges: [],
    maxRounds, maxCalls, calls: 0, events: [] };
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

function budget(s: Session) {
  return { roundsUsed: s.specs.length, maxRounds: s.maxRounds, callsReserved: s.calls, maxCalls: s.maxCalls };
}

function status(s: Session, actor: string) {
  return { sessionId: s.sessionId, mode: "Review", actor, initiator: s.initiator, invited: s.invited,
    joined: s.joined, phase: s.phase, deadline: s.deadline, submitted: s.plans.map(p => p.author),
    releasedAt: s.releasedAt, version: s.specs.length, sequence: s.events.length,
    blockedBy: s.blocker?.by };
}

function openIssues(s: Session) {
  return s.challenges.filter(c => c.resolution?.version !== s.specs.length);
}

function verifiedVersion(s: Session, version: number) {
  const spec = s.specs.at(-1);
  check(spec?.version === version, "STALE_VERSION");
  check(!openIssues(s).some(c => ["Critical", "Major"].includes(c.severity)), "BLOCKING_CHALLENGE");
  return spec;
}

function report(s: Session) {
  return { mode: "Review", sessionId: s.sessionId, phase: s.phase, context: s.context, specification: s.specs.at(-1),
    unresolved: openIssues(s), budget: budget(s) };
}

export function apply(s: Session, actor: string, cmd: Command, now: number): object {
  const joined = s.joined.includes(actor);
  const invited = actor === s.invited;
  check(joined || (invited && (cmd.name === "join_session" || cmd.name === "get_context")), "NOT_A_MEMBER");
  releaseIfReady(s, now);

  switch (cmd.name) {
    case "get_session": return status(s, actor);
    case "get_budget": return budget(s);
    case "get_changes": {
      const { after } = cmd.input;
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
      return { ...common, proposals: s.plans, challenges: s.challenges, specification,
        blocker: s.blocker, ...(s.phase === "COMPLETED" && { report: report(s) }) };
    }
    case "convene": throw new Rejected("SESSION_EXISTS");
  }

  check(s.phase !== "COMPLETED" && s.phase !== "BLOCKED", "SESSION_CLOSED");
  const lead = actor === s.initiator;
  const current = s.specs.at(-1);
  switch (cmd.name) {
    case "join_session":
      check(!joined && actor === s.invited, "ALREADY_JOINED");
      s.joined.push(actor);
      break;
    case "reserve_call":
      check(lead, "INITIATOR_ONLY");
      check(s.calls < s.maxCalls, "CALL_LIMIT");
      s.calls++;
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
      s.challenges.push({ id: s.challenges.length + 1, by: actor, version, severity, issue, evidence });
      if (current) delete current.approval;
      break;
    }
    case "revise": {
      check(s.phase === "DELIBERATING" || s.phase === "SPECIFYING", "NOT_REVIEWABLE");
      const { baseVersion, specification, rationale } = cmd.input;
      check(baseVersion === s.specs.length, "STALE_VERSION");
      check(s.specs.length < s.maxRounds, "ROUND_LIMIT");
      s.specs.push({ version: baseVersion + 1, author: actor, specification, rationale });
      s.phase = "SPECIFYING";
      break;
    }
    case "resolve_challenge": {
      check(s.phase === "SPECIFYING", "NOT_REVIEWABLE");
      const { challengeId, version, evidence } = cmd.input;
      const item = s.challenges[challengeId - 1];
      check(item?.by === actor, "CHALLENGER_ONLY");
      check(current?.version === version, "STALE_VERSION");
      check(item.resolution?.version !== version, "ALREADY_RESOLVED");
      item.resolution = { version, evidence };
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
      const spec = verifiedVersion(s, cmd.input.version);
      check(spec.approval && spec.approval.reviewer !== spec.author, "APPROVAL_REQUIRED");
      s.phase = "FINALIZING";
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
  releaseIfReady(s, now);
  if (cmd.name === "finalize") return report(s);
  return { ...status(s, actor), ...(cmd.name === "challenge" && { challengeId: s.challenges.length }),
    ...(cmd.name === "reserve_call" && { budget: budget(s) }) };
}

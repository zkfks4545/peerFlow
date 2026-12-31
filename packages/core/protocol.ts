import { z } from "zod";

export const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const text = z.string().trim().min(1).max(4000);
const index = z.int().min(0);
const read = { sessionId: identifier };
const write = { ...read, requestId: identifier.describe("Unique per actor and session. Reuse only for an identical retry.") };
const version = z.int().positive();

export const workflow = z.enum(["Confirm","Independent"]);
const sections = z.array(z.string().trim().min(1).max(4000)).min(1).max(100);
const task = { ...write, version, taskId: identifier };
const path = z.string().min(1).max(512).refine(p => !/[\\:*?"<>|\x00-\x1f]/.test(p) &&
  p.split("/").every(part => part && !/[. ]$/.test(part) && part.toLowerCase() !== ".git"));
const paths = z.array(path).min(1).max(100);
const taskPlan = z.strictObject({ id: identifier, description: text, paths, dependsOn: z.array(identifier).default([]) });
export type TaskPlan = z.output<typeof taskPlan>;
export const tools = {
  heartbeat: {
    description: "Renew a participant lease.",
    schema: z.strictObject({ ...write }),
  },
  checkpoint: {
    description: "Save progress without draft content.",
    schema: z.strictObject({ ...write, note: text }),
  },
  pause_session: {
    description: "Pause for recovery.",
    schema: z.strictObject({ ...write, reason: text }),
  },
  resume_session: {
    description: "Resume after verifying host and workspace.",
    schema: z.strictObject({ ...write, epoch: version, evidence: text }),
  },
  transfer_lead: {
    description: "Request preauthorized succession after host verification.",
    schema: z.strictObject({ ...write, epoch: version, hostStopped: z.boolean(), evidence: text }),
  },
  recover_task: {
    description: "Recover one abandoned claim after checking workspace and host.",
    schema: z.strictObject({ ...task, epoch: version, previous: identifier, hostStopped: z.boolean(), evidence: text }),
  },
  cancel_session: {
    description: "Cancel this session.",
    schema: z.strictObject({ ...write, reason: text }),
  },

  list_tasks: {
    description: "List tasks and dependencies.",
    schema: z.strictObject({ ...read }),
  },
  claim_task: {
    description: "Claim a ready task.",
    schema: z.strictObject({ ...task }),
  },
  reserve_scope: {
    description: "Reserve all declared files before editing.",
    schema: z.strictObject({ ...task, paths: paths }),
  },
  release_task: {
    description: "Release a claim.",
    schema: z.strictObject({ ...task }),
  },
  submit_result: {
    description: "Submit changed files and result.",
    schema: z.strictObject({ ...task, result: text, changed: paths, source: z.string().min(1).max(12000).optional() }),
  },
  submit_evidence: {
    description: "Record test evidence against a submitted revision.",
    schema: z.strictObject({ ...task, revision: version, evidence: text, passed: z.boolean() }),
  },
  review_result: {
    description: "Independently accept or return a result.",
    schema: z.strictObject({ ...task, revision: version, accept: z.boolean(), reason: text }),
  },
  request_reopen: {
    description: "Reopen the specification and invalidate affected work.",
    schema: z.strictObject({ ...write, version, affected: z.array(identifier).min(1), reason: text }),
  },

  convene: {
    description: "Start Confirm for one draft or Independent for two blind proposals. Omit workflow only for legacy managed sessions.",
    schema: z.strictObject({ ...write, peer: identifier, workflow: workflow.optional(),
      timeLimitSeconds: z.int().min(1).max(604800).optional(),
      maxRetries: z.int().min(0).max(100).optional(),
      successor: identifier.optional(), leaseSeconds: z.int().min(1).max(86400).optional(), mode: z.enum(["Review","Build"]).optional(), goal: text, constraints: text, acceptance: text,
      analysisSeconds: z.int().min(1).max(86400).default(600),
      maxRounds: z.int().min(1).max(10).default(2),
      maxCalls: z.int().min(1).max(100).default(8) }),
  },
  join_session: {
    description: "Join the invited session using this connection's configured identity.",
    schema: z.strictObject(write),
  },
  get_session: {
    description: "Get status, connection identity, initiator, participants and deadlines. Never returns draft text.",
    schema: z.strictObject(read),
  },
  get_context: {
    description: "First review or recovery only. Never pair with get_changes. After a delta, request sections or explicit specVersion to recover text. Use history for proposals and resolved issues.",
    schema: z.strictObject({ ...read, specVersion: version.optional(), sections: sections.optional(), history: z.boolean().optional() }),
  },
  propose: {
    description: "Submit one independent plan and a verification method. The receipt contains no plan text.",
    schema: z.strictObject({ ...write, plan: text, verification: text }),
  },
  challenge: {
    description: "Challenge the other participant's proposal (version 0) or current spec with evidence.",
    schema: z.strictObject({ ...write, version: index, severity: z.enum(["Critical","Major","Minor","Preference"]),
      issue: text, evidence: text, sections: sections.optional() }),
  },
  revise: {
    description: "Send specification or replace existing ## bodies via replacements. Lead may reserveCall for the next dispatch. Legacy Build requires tasks.",
    schema: z.strictObject({ ...write, baseVersion: index, specification: text.optional(),
      replacements: z.array(z.strictObject({section: text, text})).min(1).max(100).optional(),
      reserveCall: z.boolean().optional(), rationale: text, dependencies: z.array(z.strictObject({ section: text, dependsOn: sections })).max(100).optional(), tasks: z.array(taskPlan).min(1).max(100).optional() }),
  },
  resolve_challenge: {
    description: "As the original challenger, confirm that the current spec addresses the issue.",
    schema: z.strictObject({ ...write, challengeId: version, version, evidence: text, sections: sections.optional() }),
  },
  approve: {
    description: "Independently verify and approve the exact current version. The author cannot self-approve.",
    schema: z.strictObject({ ...write, version, evidence: text }),
  },
  commit_spec: {
    description: "Freeze approved version. Lead sets finalize=true to close in one call except managed Build.",
    schema: z.strictObject({ ...write, version, finalize: z.boolean().optional() }),
  },
  get_committed_spec: {
    description: "Read one frozen specification for export.",
    schema: z.strictObject({ ...read, version }),
  },
  get_changes: {
    description: "For a revision call only get_changes(fromVersion). Includes changed text, affected sections and your blockers. Do not also call get_context. Use after for event history. Legacy Build uses get_context instead.",
    schema: z.strictObject({ ...read, after: index.default(0), fromVersion: index.optional() }),
  },
  get_budget: {
    description: "Read revision count and reserved PeerFlow agent calls. These are not provider token usage.",
    schema: z.strictObject(read),
  },
  reserve_call: {
    description: "As initiator, reserve one agent invocation before using the host to delegate or continue. Does not start a process.",
    schema: z.strictObject(write),
  },
  report_blocker: {
    description: "Record a blocker and pause a session. During analysis send no draft or private content.",
    schema: z.strictObject({ ...write, reason: text }),
  },
  finalize: {
    description: "Close spec review. Cerium Build returns a pending handoff. Legacy managed Build requires verified tasks.",
    schema: z.strictObject({ ...write, version }),
  },
};

export type ToolName = keyof typeof tools;
type Input<K extends ToolName> = z.output<(typeof tools)[K]["schema"]>;
export type Command = { [K in ToolName]: { name: K; input: Input<K> } }[ToolName];

export class Rejected extends Error {}
export function check(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Rejected(code);
}

export function decode(name: string, raw: unknown): Command {
  check(Object.hasOwn(tools, name), "UNKNOWN_TOOL");
  const parsed = tools[name as ToolName].schema.safeParse(raw);
  check(parsed.success, "INVALID_INPUT");
  // A last check for obvious credentials, not a general-purpose secret detector.
  const fields: unknown[] = Object.values(parsed.data);
  for (const field of fields) {
    if (field && typeof field === "object") fields.push(...Object.values(field));
    if (typeof field === "string") {
      check(!/(?:\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[A-Za-z0-9_-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S{8,}|(?:api[_-]?key|password|access[_-]?token)\s*[=:]\s*\S+)/i.test(field), "POSSIBLE_SECRET");
    }
  }
  return { name, input: parsed.data } as Command;
}

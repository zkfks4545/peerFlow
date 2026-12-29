import { z } from "zod";

export const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const text = z.string().trim().min(1).max(4000);
const index = z.int().min(0);
const read = { sessionId: identifier };
const write = { ...read, requestId: identifier.describe("Unique per actor and session. Reuse only for an identical retry.") };
const version = z.int().positive();

export const tools = {
  convene: {
    description: "Start a two-person Review as the requesting agent. Share only the user's original goal, limits and acceptance criteria.",
    schema: z.strictObject({ ...write, peer: identifier, goal: text, constraints: text, acceptance: text,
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
    description: "Read common requirements and, after release, proposals, issues and current specification.",
    schema: z.strictObject({ ...read, specVersion: version.optional() }),
  },
  propose: {
    description: "Submit one independent plan and a verification method. The receipt contains no plan text.",
    schema: z.strictObject({ ...write, plan: text, verification: text }),
  },
  challenge: {
    description: "Challenge the other participant's proposal (version 0) or current spec with evidence.",
    schema: z.strictObject({ ...write, version: index, severity: z.enum(["Critical","Major","Minor","Preference"]),
      issue: text, evidence: text }),
  },
  revise: {
    description: "Draft the next spec from both perspectives. Supply the current version, starting at 0. A new version needs new approval.",
    schema: z.strictObject({ ...write, baseVersion: index, specification: text, rationale: text }),
  },
  resolve_challenge: {
    description: "As the original challenger, confirm that the current spec addresses the issue.",
    schema: z.strictObject({ ...write, challengeId: version, version, evidence: text }),
  },
  approve: {
    description: "Independently verify and approve the exact current version. The author cannot self-approve.",
    schema: z.strictObject({ ...write, version, evidence: text }),
  },
  commit_spec: {
    description: "Freeze an independently approved version after all Critical/Major issues have been resolved.",
    schema: z.strictObject({ ...write, version }),
  },
  get_changes: {
    description: "Read the content-free event log after a sequence number. Obtain released text through get_context.",
    schema: z.strictObject({ ...read, after: index.default(0) }),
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
    description: "As initiator, close the Review and get its report. This is not a Build or a code verification.",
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
  for (const field of Object.values(parsed.data)) {
    if (typeof field === "string") {
      check(!/(?:\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[A-Za-z0-9_-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S{8,}|(?:api[_-]?key|password|access[_-]?token)\s*[=:]\s*\S+)/i.test(field), "POSSIBLE_SECRET");
    }
  }
  return { name, input: parsed.data } as Command;
}

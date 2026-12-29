import { check, type Command } from "../core/protocol.js";
import type { Session } from "../core/review.js";

export interface Runtime {
  lead: string;
  epoch: number;
  leaseMs: number;
  successor?: string;
  members: { actor:string; until:number; note?:string }[];
  pausedFrom?: Session["phase"];
  reason?: string;
  log: { at:number; actor:string; action:string; evidence:string }[];
}

export function runtime(s:Session, now:number): Runtime {
  return s.runtime ??= {
    lead:s.initiator, epoch:1, leaseMs:300000,
    members:s.joined.map(actor=>({actor,until:now+300000})), log:[]
  };
}

export function pause(s:Session, reason:string) {
  const r = s.runtime!;
  if (s.phase !== "PAUSED") r.pausedFrom = s.phase;
  s.phase = "PAUSED";
  r.reason = reason;
}

export function recover(s:Session, actor:string, cmd:Command, now:number) {
  const r = runtime(s,now);
  const member = r.members.find(m=>m.actor===actor);
  check(member,"NOT_A_MEMBER");
  const lead = r.members.find(m=>m.actor===r.lead)!;
  const input = cmd.input;
  if ("epoch" in input) check(input.epoch===r.epoch,"STALE_EPOCH");
  if ("evidence" in input) r.log.push({at:now,actor,action:cmd.name,evidence:input.evidence});
  switch(cmd.name) {
    case "checkpoint":
      check(s.releasedAt !== undefined,"ANALYSIS_PRIVATE");
      member.note = cmd.input.note;
      break;
    case "heartbeat": break;
    case "pause_session":
      pause(s,cmd.input.reason);
      break;
    case "cancel_session":
      check(actor === r.lead,"INITIATOR_ONLY");
      s.phase = "CANCELLED";
      r.reason = cmd.input.reason;
      break;
    case "transfer_lead":
      check(actor !== r.lead && now >= lead.until,"LEASE_ACTIVE");
      if (!cmd.input.hostStopped || r.successor !== actor) {
        pause(s,"SUCCESSION_UNCONFIRMED");
        return;
      }
      r.lead = actor;
      r.epoch++;
      delete r.successor;
      break;
    case "recover_task": {
      check(actor === r.lead && now < lead.until,"ACTIVE_LEAD_REQUIRED");
      const { taskId, previous, hostStopped, version } = cmd.input;
      const task = s.build?.tasks.find(t=>t.id===taskId);
      check(s.committed===version && task?.owner===previous && previous!==actor && task.state==="claimed","INVALID_CLAIM");
      check(now >= r.members.find(m=>m.actor===previous)!.until,"LEASE_ACTIVE");
      if (!hostStopped) { pause(s,"HOST_UNCONFIRMED"); return; }
      task.owner = actor;
      break;
    }
    case "resume_session":
      check(s.phase==="PAUSED" && r.pausedFrom && actor===r.lead && now<lead.until,"RESUME_DENIED");
      s.phase = r.pausedFrom;
      delete r.pausedFrom;
      delete r.reason;
      break;
  }
  member.until = now+r.leaseMs;
}

import { DatabaseSync } from "node:sqlite";
import { check } from "../core/protocol.js";
import type { Session } from "../core/review.js";

// Only the host holds the connection that spends reservations.
export function consumeCall(database: string, sessionId: string, turnId: string, limit: number) {
  const db = new DatabaseSync(database);
  try {
    db.exec("PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
    const row = db.prepare("SELECT snapshot FROM sessions WHERE id=?").get(sessionId);
    check(row && turnId, "MISSING_RESERVATION");
    const s: Session = JSON.parse(String(row.snapshot));
    check(!["BLOCKED","PAUSED","CANCELLED","COMPLETED"].includes(s.phase), "SESSION_CLOSED");
    check(!s.expiresAt || Date.now() < s.expiresAt,"TIME_LIMIT");
    const spent = s.spent ??= [];
    check(!spent.includes(turnId), "DUPLICATE_TURN");
    check(spent.length < Math.min(limit,s.calls), "MISSING_RESERVATION");
    spent.push(turnId);
    s.events.push({sequence:s.events.length+1,at:Date.now(),actor:null,type:"call_dispatched",version:s.specs.length});
    db.prepare("UPDATE sessions SET snapshot=? WHERE id=?").run(JSON.stringify(s),sessionId);
    db.exec("COMMIT");
  } finally { db.close(); }
}

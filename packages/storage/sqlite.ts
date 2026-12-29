import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { apply, openReview, type Session } from "../core/review.js";
import { check, decode, identifier } from "../core/protocol.js";

// Two independently configured stdio processes share one local database.
// BEGIN IMMEDIATE covers read/validate/write, including the idempotency receipt.
export class ReviewStore {
  private readonly db: DatabaseSync;
  constructor(path: string, private readonly clock: () => number = Date.now) {
    check(isAbsolute(path) || path === ":memory:", "ABSOLUTE_DB_REQUIRED");
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
      this.db.exec("BEGIN IMMEDIATE");
      const app = this.db.prepare("PRAGMA application_id").get()?.application_id;
      const version = this.db.prepare("PRAGMA user_version").get()?.user_version;
      const empty = !this.db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get();
      check((app === 0 && version === 0 && empty) || (app === 0x50464c57 && version === 1), "NOT_PEERFLOW_DATABASE");
      check(version === 0 || version === 1, "UNSUPPORTED_DATABASE");
      if (version === 0) this.db.exec(`
        CREATE TABLE sessions(id TEXT PRIMARY KEY, snapshot TEXT NOT NULL);
        CREATE TABLE receipts(
          session TEXT REFERENCES sessions(id) NOT NULL, actor TEXT NOT NULL, request TEXT NOT NULL,
          digest TEXT NOT NULL, receipt TEXT NOT NULL,
          PRIMARY KEY(session, actor, request)
        );
        PRAGMA application_id=0x50464c57;
        PRAGMA user_version=1;
      `);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  run(actor: string, name: string, raw: unknown): object {
    check(identifier.safeParse(actor).success, "INVALID_ACTOR");
    const cmd = decode(name, raw);
    const id = cmd.input.sessionId;
    const request = "requestId" in cmd.input ? cmd.input.requestId : undefined;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const digest = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
      if (request) {
        const existing = this.db.prepare("SELECT digest, receipt FROM receipts WHERE session=? AND actor=? AND request=?")
          .get(id, actor, request);
        if (existing) {
          check(existing.digest === digest, "REQUEST_ID_CONFLICT");
          this.db.exec("COMMIT");
          return JSON.parse(String(existing.receipt));
        }
      }
      const row = this.db.prepare("SELECT snapshot FROM sessions WHERE id=?").get(id);
      const now = this.clock();
      const state: Session = row ? JSON.parse(String(row.snapshot)) : openReview(actor, cmd, now);
      const before = row ? state.events.length : -1;
      const result = apply(state, actor, row ? cmd : { name: "get_session", input: { sessionId: id } }, now);
      if (state.events.length !== before) {
        this.db.prepare("INSERT INTO sessions(id,snapshot) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot")
          .run(id, JSON.stringify(state));
      }
      if (request) {
        this.db.prepare("INSERT INTO receipts VALUES(?,?,?,?,?)").run(id, actor, request, digest, JSON.stringify(result));
      }
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close() { this.db.close(); }
}

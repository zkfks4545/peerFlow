import { inspect, delta, repository } from "./workspace.js";
import { createHash } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { apply, openReview, type Session } from "../core/review.js";
import { check, decode, identifier } from "../core/protocol.js";

// Two independently configured stdio processes share one local database.
// BEGIN IMMEDIATE covers read/validate/write, including the idempotency receipt.
export class ReviewStore {
  private readonly db: DatabaseSync;
  constructor(path: string, private readonly clock: () => number = Date.now, private readonly root?: string, private readonly worktrees = false) {
    check(!worktrees || (root && isAbsolute(root)), "WORKTREE_ROOT_REQUIRED");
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
      if (state.mode === "Build" && !state.workflow) {
        const hash = (value:string) => createHash("sha256").update(value).digest("hex");
        const rootId = this.root ? hash(realpathSync.native(this.root)) : "artifact";
        const workspaceId = this.worktrees && this.root ? "git:" + hash(repository(this.root)) : rootId;
        if (!row && this.worktrees && this.root) state.integration = { rootId, initial: inspect(this.root) };
        if (state.integration && cmd.name === "finalize") check(state.integration.rootId === rootId,"INTEGRATION_ROOT_REQUIRED");
        if (!row) state.workspaceId = workspaceId;
        if (request) check(!state.workspaceId || state.workspaceId === workspaceId,"WORKSPACE_CHANGED");
      }
      const before = row ? state.events.length : -1;
      const taskId = "taskId" in cmd.input ? cmd.input.taskId : undefined;
      const task = state.build?.tasks.find(t => t.id === taskId);
      if (task && this.root && cmd.name === "reserve_scope" && !task.baseline) {
        task.baseline = inspect(this.root);
        if (state.integration) {
          const verified = state.build!.tasks.filter(t=>t.state==="verified");
          const expected = state.integration.initial;
          for (const p of delta(expected,task.baseline)) {
            check(verified.some(t=>t.changed?.includes(p) && t.submittedFiles?.[p]===task.baseline?.[p]),"UNREVIEWED_BASE");
          }
          for (const id of task.dependsOn) {
            const dep = verified.find(t=>t.id===id);
            check(dep?.changed?.every(p=>dep.submittedFiles?.[p]===task.baseline?.[p]),"DEPENDENCY_NOT_MERGED");
          }
        }
      }
      if (task && cmd.name === "submit_result" && task.baseline) {
        check(this.root, "WORKSPACE_REQUIRED");
        const files = inspect(this.root);
        const changes = delta(task.baseline, files);
        check(JSON.stringify(changes) === JSON.stringify([...cmd.input.changed].sort()), "WORKSPACE_MISMATCH");
        task.submittedFiles = files;
        task.submittedAt = state.events.length;
      }
      if (task?.submittedFiles && (cmd.name === "submit_evidence" || (cmd.name === "review_result" && cmd.input.accept))) {
        check(this.root, "WORKSPACE_REQUIRED");
        check(!delta(task.submittedFiles, inspect(this.root)).length, "STALE_WORKSPACE");
      }
      if (cmd.name === "finalize" && state.build && this.root) {
        const files = inspect(this.root);
        const last = state.build.tasks.filter(t=>t.submittedFiles).sort((a,b)=>(b.submittedAt??0)-(a.submittedAt??0))[0];
        check(last?.submittedFiles,"WORKSPACE_REQUIRED");
        const paths = new Set(state.build.tasks.flatMap(t=>t.changed ?? []));
        check(delta(state.integration?.initial ?? last.submittedFiles,files).every(p=>paths.has(p)),"STALE_WORKSPACE");
        for (const path of paths) {
          const latest = state.build.tasks.filter(t=>t.changed?.includes(path)).sort((a,b)=>(b.submittedAt??0)-(a.submittedAt??0))[0]!;
          check(latest.submittedFiles && files[path] === latest.submittedFiles[path],"STALE_WORKSPACE");
        }
      }
      if (cmd.name === "recover_task" && task?.baseline) {
        check(this.root, "WORKSPACE_REQUIRED");
        check(delta(task.baseline,inspect(this.root)).every(p=>task.reserved.includes(p)),"WORKSPACE_MISMATCH");
      }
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

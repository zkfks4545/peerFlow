import { mkdtempSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { connectMock } from "../packages/adapters/mock.js";
import { tools } from "../packages/core/protocol.js";

it("shares two independent stdio processes, serializes races, and recovers the same review after restart", async () => {
  const temp = mkdtempSync(join(tmpdir(), "peerflow-stdio-"));
  const db = join(temp, "state.sqlite");
  const clients = new Set<Awaited<ReturnType<typeof connectMock>>>();
  const connect = async (actor: string) => {
    const cwd = join(temp, actor);
    mkdirSync(cwd, { recursive: true });
    const peer = await connectMock(actor, db, cwd);
    clients.add(peer);
    return peer;
  };
  try {
    const [a, b] = await Promise.all([connect("alice"), connect("bob")]);
    expect(a.pid).not.toEqual(b.pid);
    expect((await b.list()).sort()).toEqual(Object.keys(tools).sort());
    const read = { sessionId: "session" };
    const write = (requestId: string, fields: object = {}) => ({ ...read, requestId, ...fields });
    const start = write("start", { goal: "<b>shared</b>", peer: "bob", constraints: "local", acceptance: "one change" });
    await a.call("convene", start);
    await b.call("join_session", write("join"));
    const hidden = write("plan", { plan: "secret-first-draft", verification: "secret-verification" });
    const receipt = await a.call("propose", hidden);
    await expect(b.call("propose", { ...hidden, actor: "alice" })).rejects.toThrow("INVALID_INPUT");
    const invitation = await b.invitation(read.sessionId);
    const views = await Promise.all([b.call("get_session", read), b.call("get_context", read), b.call("get_changes", read)]);
    expect(JSON.stringify([views, invitation, receipt])).not.toMatch(/secret-/);
    expect(JSON.stringify(invitation)).toContain("&lt;b&gt;shared&lt;/b&gt;");
    expect(JSON.stringify(invitation)).not.toContain("<b>shared</b>");
    await b.call("propose", write("plan", { plan: "bob plan", verification: "test retries" }));
    expect(await b.call("get_context", read)).toMatchObject({ proposals: [{ author: "alice" }, { author: "bob" }] });
    const revision = write("revision", { baseVersion: 0, specification: "version one", rationale: "agreed" });
    const results = await Promise.allSettled([a.call("revise", revision), b.call("revise", revision)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find(r => r.status === "rejected")?.reason.message).toBe("STALE_VERSION");
    const specAuthor = results[0]?.status === "fulfilled" ? "alice" : "bob";
    const reviewer = specAuthor === "alice" ? b : a;
    await reviewer.call("approve", write("review", { version: 1, evidence: "checked" }));
    await a.call("reserve_call", write("dispatch"));
    const before = await a.call("get_context", read);
    await Promise.all([a.close(), b.close()]);
    clients.clear();
    const restored = await connect("alice");
    expect(await restored.call("get_context", read)).toEqual(before);
    expect(await restored.call("propose", hidden)).toEqual(receipt);
    await restored.call("reserve_call", write("dispatch"));
    expect(await restored.call("get_budget", read)).toMatchObject({ callsReserved: 1, roundsUsed: 1 });
    await restored.call("commit_spec", write("commit", { version: 1 }));
    expect(await restored.call("finalize", write("finish", { version: 1 }))).toMatchObject({ phase: "COMPLETED" });

    const other = await connect("bob");
    const second = { sessionId: "concurrent" };
    await restored.call("convene", { ...start, ...second });
    await other.call("join_session", { ...second, requestId: "join" });
    await Promise.all([restored.call("propose", { ...hidden, ...second }),
      other.call("propose", { ...hidden, ...second, plan: "concurrent B" })]);
    expect(await other.call("get_context", second)).toMatchObject({ phase: "DELIBERATING", sequence: 5 });
    expect(readdirSync(temp, { recursive: true }).filter(f => String(f).endsWith(".md"))).toEqual([]);
  } finally {
    await Promise.allSettled([...clients].map(client => client.close()));
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}, 30000);

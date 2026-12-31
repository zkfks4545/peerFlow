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

it("delivers one revision body per MCP connection and allows explicit recovery", async () => {
  const temp = mkdtempSync(join(tmpdir(), "peerflow-delta-"));
  const db = join(temp,"review.sqlite");
  const start = {requestId:"start",peer:"bob",goal:"inventory",constraints:"local",acceptance:"atomic"};
  const lead = await connectMock("alice",db,temp);
  const peer = await connectMock("bob",db,temp);
  try {
    const id = {sessionId:"confirm"};
    await lead.call("convene",{...start,...id,workflow:"Confirm",maxRounds:3});
    await peer.call("join_session",{...id,requestId:"join"});
    const draft = (baseVersion:number, step:string) => lead.call("revise",{
      ...id, requestId:"draft"+baseVersion, baseVersion, rationale:"prevent lost results",
      specification:"## Storage\nunchanged schema\n## Commit\n"+step+"\n## Retry\nreplay stored result",
      dependencies:[{section:"Retry",dependsOn:["Commit"]}]
    });
    await draft(0,"split");
    expect(await peer.call("get_context",id)).toHaveProperty("specification");
    await peer.call("challenge",{...id,requestId:"fault",version:1,severity:"Critical",
      sections:["Commit","Retry"],issue:"lost result",evidence:"crash between commits"});
    await draft(1,"atomic");
    const [delta, duplicate] = await Promise.all([
      peer.call("get_changes",{...id,fromVersion:1}), peer.call("get_context",id)
    ]);
    expect(delta).toMatchObject({version:2,author:"alice",myPendingChallengeIds:[1],
      changes:[{section:"Commit",before:"split",after:"atomic"}],
      relatedSections:[{section:"Retry",text:"replay stored result"}]});
    expect(JSON.stringify(delta)).not.toContain("unchanged schema");
    expect(duplicate).toMatchObject({version:2,alreadyProvidedBy:"get_changes"});
    expect(duplicate).not.toHaveProperty("specification");
    expect(await lead.call("get_context",id)).toHaveProperty("specification");
    expect(await peer.call("get_context",{...id,specVersion:2})).toHaveProperty("specification");
    expect(await peer.call("get_context",{...id,sections:["Storage"]})).toMatchObject({
      sections:[{text:"unchanged schema"}]});
    expect(await peer.call("get_context",{...id,history:true})).toHaveProperty("challenges");
    const fresh = await connectMock("bob",db,temp);
    try {
      expect(await fresh.call("get_context",id)).toHaveProperty("specification");
    } finally { await fresh.close(); }
    await peer.call("resolve_challenge",{...id,requestId:"fix",version:2,challengeId:1,evidence:"one transaction"});
    expect(await peer.call("get_context",id)).toMatchObject({specification:{version:2},pendingChallengeIds:[]});
    await peer.call("get_changes",{...id,fromVersion:1});
    await draft(2,"atomic with retry");
    expect(await peer.call("get_context",id)).toMatchObject({specification:{version:3}});
  } finally {
    await Promise.allSettled([lead.close(),peer.close()]);
    rmSync(temp,{recursive:true,force:true,maxRetries:5});
  }
}, 30000);

it("limits discovery for review-only clients and completes over stdio",async()=>{
  const {Client}=await import("@modelcontextprotocol/sdk/client/index.js");
  const {StdioClientTransport}=await import("@modelcontextprotocol/sdk/client/stdio.js");
  const temp=mkdtempSync(join(tmpdir(),"pf-review-only-"));
  const clients=["a","b"].map(name=>new Client({name,version:"1"}));
  try {
    for (const [i,c] of clients.entries()) {
      await c.connect(new StdioClientTransport({command:process.execPath,args:[
        "dist/mcp/server.js","--db",join(temp,"review.sqlite"),"--actor",i?"b":"a","--review-only"]}));
      const names=(await c.listTools()).tools.map(t=>t.name);
      expect(names).not.toContain("submit_result");
      expect(names).toContain("get_changes");
    }
    const send=async(i:number,name:string,args:object={})=>{
      const result=await clients[i]!.callTool({name,arguments:{sessionId:"s",requestId:name,...args}});
      const value=JSON.parse((result.content as {text:string}[])[0]!.text);
      if (result.isError) throw Error(value.error);
      return value;
    };
    const init={mode:"Build",peer:"b",goal:"test",constraints:"local",acceptance:"once"};
    await expect(send(0,"convene",init)).rejects.toThrow("MANAGED_BUILD_DISABLED");
    await send(0,"convene",{...init,workflow:"Confirm"});
    await send(0,"revise",{baseVersion:0,rationale:"draft",specification:"## A\nold",reserveCall:true});
    await send(1,"join_session");
    await send(0,"revise",{requestId:"two",baseVersion:1,rationale:"fix",replacements:[{section:"A",text:"new"}],reserveCall:true});
    await send(1,"approve",{version:2,evidence:"ok"});
    expect(await send(0,"commit_spec",{version:2,finalize:true})).toMatchObject({
      phase:"COMPLETED",budget:{callsReserved:2},handoff:{verification:"pending"}});
  } finally {
    await Promise.allSettled(clients.map(c=>c.close()));
    rmSync(temp,{recursive:true,force:true,maxRetries:5});
  }
},30000);

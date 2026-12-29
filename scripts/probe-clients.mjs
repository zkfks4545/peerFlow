// Exercise installed CLI transports only. No user prompt, model turn or real account settings.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "peerflow-probe-"));
const db = join(dir, "probe.sqlite");
const config = actor => ({ command: process.execPath, args: [resolve("dist/mcp/server.js"), "--db", db, "--actor", actor] });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|pathext|comspec|systemroot|windir|systemdrive|temp|tmp|lang)$/i.test(key)));
for (const name of ["codex", "claude", "appdata", "local", "workspace"]) mkdirSync(join(dir, name));
Object.assign(env, { HOME: dir, USERPROFILE: dir, APPDATA: join(dir, "appdata"), LOCALAPPDATA: join(dir, "local"),
  CODEX_HOME: join(dir, "codex"), CLAUDE_CONFIG_DIR: join(dir, "claude"), DISABLE_AUTOUPDATER: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1" });

function channel(command, args, claude = false) {
  const child = spawn(command, args, { env, cwd: join(dir, "workspace"), windowsHide: true });
  const waiting = new Map();
  let seq = 0;
  child.stderr.resume();
  child.stdin.on("error", () => {});
  const ended = reason => {
    for (const pending of waiting.values()) pending.reject(reason);
    waiting.clear();
  };
  child.on("error", ended);
  child.on("exit", code => ended(new Error(command + " exited " + code)));
  createInterface({ input: child.stdout }).on("line", line => {
    let data;
    try { data = JSON.parse(line); } catch { return; }
    const reply = claude ? data.type === "control_response" && data.response : data;
    const id = claude ? reply?.request_id : reply?.id;
    const pending = waiting.get(id);
    if (!pending) return;
    waiting.delete(id);
    if (reply.error) pending.reject(new Error(String(reply.error.message ?? reply.error).slice(0, 230)));
    else pending.resolve(claude ? reply.response : reply.result);
  });
  const send = msg => child.stdin.write(JSON.stringify(msg) + "\n");
  return {
    send,
    request(method, params = {}) {
      const id = claude ? String(++seq) : ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error(method + " timeout")); }, 16000);
        waiting.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
        send(claude ? { type: "control_request", request_id: id, request: { subtype: method, ...params } } :
          { jsonrpc: "2.0", id, method, params });
      });
    },
    async close() {
      if (child.exitCode !== null || !child.pid) return;
      const done = once(child, "close");
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 3000);
      await done;
      clearTimeout(timer);
    },
  };
}

async function codexProbe(threadConfig) {
  const channelA = channel("codex", ["app-server", "--stdio"]);
  try {
    await channelA.request("initialize", { clientInfo: { name: "peerflow_probe", version: "0.1" }, capabilities: { experimentalApi: true } });
    channelA.send({ jsonrpc: "2.0", method: "initialized" });
    const { thread } = await channelA.request("thread/start", {
      cwd: join(dir, "workspace"), ephemeral: true, sandbox: "read-only", approvalPolicy: "on-request",
      config: threadConfig,
    });
    const threadId = thread.id;
    let tools = {};
    for (let attempt = 0; attempt < 15 && !tools.convene; attempt++) {
      const status = await channelA.request("mcpServerStatus/list", { threadId, serverName: "peerflow" });
      tools = status.data.find(s => s.name === "peerflow")?.tools ?? {};
      if (!tools.convene) await delay(350);
    }
    assert.ok(tools.convene && tools.propose, "Tool discovery failed");
    console.log("Codex app-server: discovered", Object.keys(tools).length, "tools");
    const result = await channelA.request("mcpServer/tool/call", { threadId, server: "peerflow", tool: "convene",
      arguments: { sessionId: "probe", requestId: "start", peer: "claude", goal: "Read back a shared sample", constraints: "Local only", acceptance: "Two unique identities" } });
    assert.ok(!result.isError && JSON.parse(result.content[0].text).initiator === "codex", "convene failed");
    console.log("Codex app-server: convene passed");
    const submitted = await channelA.request("mcpServer/tool/call", { threadId, server: "peerflow", tool: "propose",
      arguments: { sessionId: "probe", requestId: "plan", plan: "hidden-codex-plan", verification: "hidden-codex-test" } });
    assert.ok(!submitted.isError && !JSON.stringify(submitted).includes("hidden-codex"));
    console.log("Codex app-server: sealed proposal submitted");
  } finally { await channelA.close(); }
}

async function claudeProbe(strictMcpConfig) {
  const channelB = channel("claude", ["--print", "--input-format", "stream-json", "--output-format", "stream-json",
    "--verbose", "--no-session-persistence", "--setting-sources", "user",
    ...(strictMcpConfig ? ["--strict-mcp-config"] : [])], true);
  try {
    await channelB.request("initialize");
    if (strictMcpConfig) {
      const status = await channelB.request("mcp_status");
      assert.ok(!status.mcpServers.some(s => s.name === "peerflow"));
      console.log("Claude Code: external MCP disabled, peerflow absent");
      return;
    }
    let server;
    for (let attempt = 0; attempt < 20; attempt++) {
      const status = await channelB.request("mcp_status");
      server = status.mcpServers.find(s => s.name === "peerflow");
      if (server?.status === "connected" && server?.tools?.length) break;
      await delay(400);
    }
    assert.equal(server?.status, "connected");
    assert.ok(server.tools?.some(t => t.name === "join_session"), "join_session missing");
    console.log("Claude Code: connected, discovered", server.tools.length, "tools");
    const context = await channelB.request("mcp_read_resource", { serverName: "peerflow", uri: "ui://peerflow/sessions/probe" });
    const payload = context.contents[0].text;
    assert.ok(payload.includes("접속자 claude") && payload.includes("발의자 codex"));
    assert.ok(payload.includes("Read back a shared sample") && payload.includes("1 / 2"));
    assert.ok(!JSON.stringify(context).includes("hidden-codex"));
    console.log("Claude Code: retrieved Codex's shared goal, private proposal hidden");
  } finally { await channelB.close(); }
}

export async function runProbes(threadConfig = {}, strictDefault = true, strictOptIn = false) {
  try {
    const { command, args } = config("codex");
    writeFileSync(join(env.CODEX_HOME, "config.toml"),
      "[mcp_servers.peerflow]\ncommand = " + JSON.stringify(command) + "\nargs = " + JSON.stringify(args) + "\n");
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, ".claude.json"),
      JSON.stringify({ mcpServers: { peerflow: { type: "stdio", ...config("claude") } } }));
    await codexProbe(threadConfig);
    await claudeProbe(strictDefault);
    await claudeProbe(strictOptIn);
  } finally {
    // On Windows descendants can release SQLite and CLI log handles after their parent exits.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 180 });
  }
}

if (import.meta.main) await runProbes();

import {it,expect} from "vitest";
import {runInNewContext} from "node:vm";
import {tools} from "../packages/core/protocol.js";

const path = "../scripts/discovery.mjs";
const {discoveryCode} = await import(path);
const names = ["start_peerflow", ...Object.keys(tools)].map(n=>"mcp__peerflow__"+n)
  .concat(["spawn_agent","continue_agent","list_models"].map(n=>"mcp__cerium__"+n),
    "mcp__other__revise","mcp__other__spawn_agent");

function fixture(omit="") {
  const cache=new Map<string,unknown>();
  const results:unknown[]=[];
  let scans=0;
  const catalog=names.filter(n=>n!==omit).map(name=>({
    name,description:"unused prose\ndeclare const tools: { "+name+
      "(args: {\n  // note\n  version: number /* minimum: 1 */;\n  sections?: Array<{ name: string; }>;\n}): Promise<CallToolResult>; };"
  }));
  return {
    run(code:string) {
      runInNewContext(code,{
        get ALL_TOOLS(){scans++;return catalog;},
        text:(r:unknown)=>results.push(r),store:(k:string,v:unknown)=>cache.set(k,v),
        load:(k:string)=>cache.get(k)
      });
      return results.at(-1) as {tools:Record<string,string>;missing:string[]};
    },
    scans:()=>scans
  };
}

it("loads opening, revision, continuation and closing signatures once for a Confirm lead",()=>{
  const f=fixture();
  const code=discoveryCode("confirm");
  const first=f.run(code);
  expect(Object.keys(first.tools).sort()).toEqual([
    "mcp__peerflow__convene","mcp__peerflow__revise","mcp__peerflow__commit_spec",
    "mcp__cerium__spawn_agent","mcp__cerium__continue_agent"
  ].sort());
  expect(first.tools.mcp__peerflow__revise).toContain("sections?: Array<{ name: string; }>");
  expect(JSON.stringify(first)).not.toMatch(/unused prose|minimum|note/);
  expect(f.run(code)).toEqual(first);
  expect(f.scans()).toBe(1);
});

it("isolates Hub, reviewer and independent discovery without executing any tool",()=>{
  const f=fixture();
  const hub=f.run(discoveryCode("hub"));
  expect(hub.tools).toHaveProperty("mcp__peerflow__start_peerflow");
  expect(hub.tools).toHaveProperty("mcp__cerium__list_models");
  expect(hub.tools).not.toHaveProperty("mcp__peerflow__convene");
  const peer=f.run(discoveryCode("reviewer"));
  expect(peer.tools).toHaveProperty("mcp__peerflow__get_changes");
  expect(peer.tools).toHaveProperty("mcp__peerflow__approve");
  expect(Object.keys(peer.tools).some(k=>k.includes("cerium"))).toBe(false);
  expect(f.run(discoveryCode("independent")).tools).toHaveProperty("mcp__peerflow__propose");
  expect(f.run(discoveryCode("solo")).tools).toEqual({mcp__peerflow__start_peerflow:expect.any(String)});
});

it("reports an absent exact tool without caching a broken discovery or matching another server",()=>{
  const f=fixture("mcp__peerflow__revise");
  const code=discoveryCode("confirm");
  expect(f.run(code).missing).toEqual(["mcp__peerflow__revise"]);
  expect(f.run(code).tools).not.toHaveProperty("mcp__other__revise");
  expect(f.scans()).toBe(2);
});

it.each(["hub","independent","solo","reviewer","independentReviewer","managedHub"])(
  "selects the same tools for the installed %s role as the dedicated lookup", role=>{
    const installed=discoveryCode("installed").replace('role="hub"', 'role="'+role+'"');
    const f=fixture();
    const selected=f.run(installed);
    expect(selected.missing).toEqual([]);
    expect(selected).toEqual(fixture().run(discoveryCode(role)));
    expect(f.scans()).toBe(1);
  }
);

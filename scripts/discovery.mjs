// Codex deferred tools are visible only inside its execution context. Generate
// a single metadata-only lookup for that context, without invoking any MCP.
const lead = ["revise","commit_spec"];
const peer = ["join_session","get_context","challenge","get_changes","resolve_challenge","approve"];
const dispatch = ["spawn_agent","continue_agent"];
const profiles = {
  confirm: [["convene",...lead],dispatch],
  hub: [["start_peerflow",...lead],["list_models",...dispatch]],
  independent: [["start_peerflow",...lead,"propose","reserve_call",...peer.slice(1)],["list_models",...dispatch]],
  reviewer: [peer,[]],
  independentReviewer: [[...peer,"propose"],[]],
  solo: [["start_peerflow"],[]],
  managedHub: [["start_peerflow",...lead,"propose","reserve_call","get_context","list_tasks",
    "claim_task","reserve_scope","submit_result","finalize"],["list_models",...dispatch]],
  legacyReview: [["convene",...lead,"propose","reserve_call",...peer.slice(1),"finalize"],dispatch],
  legacyBuild: [["convene",...lead,"propose","reserve_call","get_context","list_tasks",
    "claim_task","reserve_scope","submit_result","finalize"],dispatch],
};

export function discoveryCode(profile) {
  const {confirm,legacyReview,legacyBuild,...installed}=profiles;
  const choices=profile==="installed" ? installed : profiles;
  if (profile!=="installed" && !Object.hasOwn(choices,profile)) throw new Error("Unknown discovery profile");
  const selection=profile==="installed"
    ? `const role="hub";
const [pf,host]=${JSON.stringify(installed)}[role];`
    : `const [pf,host]=${JSON.stringify(choices[profile])};`;
  return String.raw`${selection}
const wanted=[...pf.map(n=>"mcp__peerflow__"+n),...host.map(n=>"mcp__cerium__"+n)];
const key = "peerflow.tools.v1:" + wanted.join(",");
let plan = load(key);
if (!plan) {
  const found = {};
  for (const {name,description} of ALL_TOOLS) {
    if (!wanted.includes(name)) continue;
    const sig = description.match(/\(args\??:\s*\{([\s\S]*?)\}\s*\)\s*:\s*Promise/);
    found[name] = sig ? sig[1].replace(/^\s*\/\/.*$/gm,"").replace(/\/\*[\s\S]*?\*\//g,"").replace(/\s+/g," ").trim() : description;
  }
  plan = {tools:found,missing:wanted.filter(n=>!(n in found))};
  if (!plan.missing.length) store(key,plan);
}
text(plan);`;
}

export function discoveryPrompt(profile) {
  return [
    "If tool signatures are visible skip discovery. Otherwise use ONE functions.exec for the workflow before starting. Never probe names or fields separately.",
    ...(profile==="installed" ? ["Set only role in the snippet: hub (Confirm lead), independent, solo, reviewer, independentReviewer or managedHub (Legacy Build lead)."] : []),
    "```js",discoveryCode(profile),"```",
    "Keep this result across replies. Use tools[exactName] with the listed arguments. Do not repeat discovery on revision, continuation or close. Stop on missing required tools. Refresh only after a connection or tool change, clearing the old key first. This is metadata only. Keep all permission, budget and sequencing checks."
  ].join("\n");
}

// One active agent per provider in PeerFlow trials. Different providers can overlap.
interface TrialEvent {
  type:string;
  who:string;
  ms:number;
  tool?:string;
  input?:number;
  output?:number;
  cache?:number;
  unreported?:boolean;
  bytes?:number;
  turnId?:string;
  cumulative?:number;
}

function newTurn(e:TrialEvent) {
  return {provider:e.who, startMs:e.ms, endMs:null as number|null,
    tools:[] as string[], requestBytes:null as number|null, responseBytes:null as number|null,
    input:null as number|null, output:null as number|null, cache:null as number|null,
    contextUpdates:0, usageSeen:false, invalid:false};
}

function stage(tools:string[]) {
  const has=(names:string[])=>tools.some(t=>names.some(n=>t.endsWith("__"+n)));
  if (has(["submit_result","claim_task","reserve_scope"])) return "implementation";
  if (has(["review_result","submit_evidence"])) return "implementation-review";
  if (has(["commit_spec","finalize"])) return "commit-and-handoff";
  if (has(["convene","start_peerflow","propose"])) return "planning";
  if (has(["revise"])) return "revision";
  if (has(["get_changes","approve","challenge","resolve_challenge","get_context"])) return "review";
  return "other";
}

export function summarize(events: TrialEvent[]) {
  const active=new Map<string,ReturnType<typeof newTurn>>();
  const turns:ReturnType<typeof newTurn>[]=[];
  const updates=new Set<number>();
  const usages=new Set<string>();
  for (const e of events) {
    if (e.type==="TurnInput") {
      const t=newTurn(e);
      active.set(e.who,t);
      turns.push(t);
      continue;
    }
    const t=active.get(e.who);
    if (!t) continue;
    switch (e.type) {
      case "ToolCallStarted":
        if (e.tool) t.tools.push(e.tool);
        if (e.bytes!==undefined) t.requestBytes=(t.requestBytes??0)+e.bytes;
        break;
      case "ToolCallCompleted":
        if (e.bytes!==undefined) t.responseBytes=(t.responseBytes??0)+e.bytes;
        break;
      case "ContextReported":
        if (e.who!=="codex") break;
        if (e.cumulative!==undefined) {
          if (updates.has(e.cumulative)) break;
          updates.add(e.cumulative);
        }
        t.contextUpdates++;
        break;
      case "UsageReported": {
        const id=e.turnId && e.who+"/"+e.turnId;
        if (id && usages.has(id)) break;
        if (id) usages.add(id);
        if (t.usageSeen || e.unreported || ![e.input,e.output,e.cache].every(n=>n!==undefined && Number.isSafeInteger(n) && n>=0)) {
          t.invalid=true;
          break;
        }
        t.usageSeen=true;
        t.input=e.input!;
        t.output=e.output!;
        t.cache=e.cache!;
        break;
      }
      case "TurnCompleted":
        t.endMs=e.ms;
        active.delete(e.who);
        break;
    }
  }
  const rows=turns.map(({invalid,usageSeen,contextUpdates,...t})=>{
    const known=usageSeen && !invalid;
    return {...t,stage:stage(t.tools),elapsedMs:t.endMs===null?null:t.endMs-t.startMs,
      input:known?t.input:null,output:known?t.output:null,cache:known?t.cache:null,
      net:known?t.input!+t.output!:null,total:known?t.input!+t.output!+t.cache!:null,
      codexRequests:contextUpdates||null};
  });
  const complete=rows.length>0 && rows.every(t=>t.net!==null && t.endMs!==null);
  const codex=rows.filter(r=>r.provider==="codex");
  const codexRequests=codex.length && codex.every(t=>t.codexRequests!==null && t.endMs!==null)
    ? codex.reduce((n,t)=>n+t.codexRequests!,0) : null;
  return {complete,codexRequests,
    net:complete?rows.reduce((n,t)=>n+t.net!,0):null,
    total:complete?rows.reduce((n,t)=>n+t.total!,0):null,
    endMs:complete?Math.max(...rows.map(r=>r.endMs!)):null,turns:rows};
}

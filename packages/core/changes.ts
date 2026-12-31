import { check } from "./protocol.js";

export interface Dependency { section: string; dependsOn: string[] }
interface Draft { specification: string; dependencies?: Dependency[] }

export function split(text: string) {
  const parts = new Map<string,string>();
  const chunks = text.replaceAll("\r\n","\n").split(/^(?=## +\S)/m);
  for (const chunk of chunks) {
    const [title,...body] = chunk.split("\n");
    const key = title!.startsWith("## ") ? title!.slice(3).trim() : "@document";
    if (!key || parts.has(key) || (key === "@document" && title!.startsWith("## ")) || /^\s*(~~~|\x60{3})/m.test(chunk))
      return new Map([["@document",text]]);
    parts.set(key,(key === "@document" ? chunk : body.join("\n")).replace(/\n$/,""));
  }
  return parts;
}

export function validateDependencies(draft: Draft) {
  const keys = split(draft.specification);
  const seen = new Set<string>();
  for (const {section, dependsOn} of draft.dependencies ?? []) {
    check(!seen.has(section) && keys.has(section) && dependsOn.every(k => keys.has(k)), "INVALID_DEPENDENCY");
    seen.add(section);
  }
}

export function diff(previous: Draft | undefined, next: Draft) {
  const old = previous ? split(previous.specification) : new Map<string,string>();
  const current = split(next.specification);
  const keys = new Set([...old.keys(), ...current.keys()]);
  const edges = (d?: Draft) => new Map(d?.dependencies?.map(e => [e.section, e.dependsOn]));
  const beforeEdges = edges(previous), afterEdges = edges(next);
  const changes = [...keys].flatMap(section => {
    const before = old.get(section) ?? null, after = current.get(section) ?? null;
    const was = beforeEdges.get(section) ?? [], now = afterEdges.get(section) ?? [];
    const rewired = JSON.stringify(was) !== JSON.stringify(now);
    return before === after && !rewired ? [] :
      [{section, before, after, ...(rewired && {previousDependencies: was, dependsOn: now})}];
  });
  const affected = new Set(changes.map(c => c.section));
  const order = [...current.keys()];
  const reordered = JSON.stringify([...old.keys()].filter(k => current.has(k))) !==
    JSON.stringify(order.filter(k => old.has(k)));
  if (reordered || affected.has("@document")) for (const key of keys) affected.add(key);
  const edgesAll = [...(previous?.dependencies ?? []), ...(next.dependencies ?? [])];
  for (const key of affected) {
    for (const edge of edgesAll) if (edge.dependsOn.includes(key)) affected.add(edge.section);
  }
  return {changes, affected: [...affected], ...((reordered || changes.some(c => c.before === null || c.after === null)) && {order})};
}

// Apply only body edits. Keep the original headings, order and surrounding text.
export function replaceSections(original: string, edits: {section:string; text:string}[]) {
  const parts = split(original);
  const pending = new Map(edits.map(e => [e.section, e.text]));
  check(pending.size === edits.length, "INVALID_REPLACEMENT");
  for (const key of pending.keys()) check(key !== "@document" && parts.has(key), "UNKNOWN_SECTION");
  const result = original.split(/^(?=## +\S)/m).map(chunk => {
    const heading = /^## +([^\r\n]+)/.exec(chunk);
    if (!heading) return chunk;
    const body = pending.get(heading[1]!.trim());
    if (!body) return chunk;
    const eol = chunk.includes("\r\n") ? "\r\n" : "\n";
    return heading[0] + eol + body + (chunk.endsWith("\n") ? eol : "");
  }).join("");
  const updated = split(result);
  check(result.length <= 4000 && updated.size === parts.size, "INVALID_REPLACEMENT");
  for (const [key, old] of parts) {
    check(updated.get(key) === (pending.get(key) ?? old).replaceAll("\r\n","\n"), "INVALID_REPLACEMENT");
  }
  return result;
}

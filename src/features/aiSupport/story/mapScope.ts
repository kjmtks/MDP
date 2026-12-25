// Which nodes of the story's map are drawn. The story's own nodes always (what the route
// and its side paths touch, the story sheet's goals and what it assumes, the deck's own
// words, an #id no graph has, every node the deck tags); of the graphs' other nodes: those one
// link from the route ('near'), those one link from a tagged node ('tagged' — the scope of the
// tag stage), those down to a level (a number — the author: levels are the trunk roads and
// the private roads, finer detail further down), or all of them ('all'). An OPENED node
// that is drawn draws every node it is linked to, and again for an opened one among them
// (≡ the portal's views: app/kgFormat.cjs visible). Kept apart from StoryMap.tsx, a lazy
// chunk, so that the panel can count without loading it.
import type { StoryView } from './storyTypes';

export type MapScope = 'near' | 'tagged' | 'all' | number;

/** A stored scope ('near' | 'tagged' | 'all' | 'level:N'). */
export function parseScope(s: string | null): MapScope | null {
  if (s === 'near' || s === 'tagged' || s === 'all') return s;
  const m = /^level:(\d+)$/.exec(s || '');
  return m && Number(m[1]) >= 1 ? Number(m[1]) : null;
}
export const scopeText = (s: MapScope) => (typeof s === 'number' ? `level:${s}` : s);

/** The deepest level of the graphs' nodes on the map (1: the graphs have no levels). */
export function maxLevel(view: StoryView): number {
  let m = 1;
  for (const n of view.map.nodes) if (!n.local && !n.missing && (n.level || 1) > m) m = n.level || 1;
  return m;
}

/** Each node's neighbours through the graphs' relations and frames (both ways: a frame and the
 *  nodes drawn in it — ≡ app/kgFormat.cjs nearOf). */
function neighbours(view: StoryView): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  const add = (a: string, b: string) => { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a)!.add(b); };
  for (const e of view.map.edges) {
    if (e.type !== 'kg' || e.source === e.target) continue;
    add(e.source, e.target);
    add(e.target, e.source);
  }
  for (const n of view.map.nodes) {
    if (!n.group || n.group === n.key) continue;
    add(n.key, n.group);
    add(n.group, n.key);
  }
  return adj;
}

const isTagged = (n: StoryView['map']['nodes'][number]) => !!(n.deckTags && n.deckTags.length);

export function shownKeys(view: StoryView, scope: MapScope, opened: readonly string[] = []): Set<string> {
  if (scope === 'all' || (scope === 'near' && !view.steps.length) || (scope === 'tagged' && !view.map.nodes.some(isTagged))) return new Set(view.map.nodes.map((n) => n.key));
  const keys = new Set<string>();
  for (const n of view.map.nodes) if (n.visits.length || n.sideOf.length || n.assumed || n.goal || n.local || n.missing || isTagged(n)) keys.add(n.key);
  const adj = neighbours(view);
  if (scope === 'near' || scope === 'tagged') {
    for (const n of view.map.nodes) {
      if (scope === 'near' ? !n.visits.length : !isTagged(n)) continue;
      for (const y of adj.get(n.key) || []) keys.add(y);
    }
  } else {
    for (const n of view.map.nodes) if (!n.local && !n.missing && (n.level || 1) <= scope) keys.add(n.key);
  }
  const open = opened.filter((k) => adj.has(k));
  for (let changed = true; changed;) {
    changed = false;
    for (const o of open) {
      if (!keys.has(o)) continue;
      for (const y of adj.get(o) || []) if (!keys.has(y)) { keys.add(y); changed = true; }
    }
  }
  return keys;
}

/** Per drawn node, how many of the nodes it is linked to are not drawn (its "+N"). */
export function hiddenCounts(view: StoryView, shown: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  const adj = neighbours(view);
  for (const k of shown) {
    let c = 0;
    for (const y of adj.get(k) || []) if (!shown.has(y)) c++;
    if (c) out.set(k, c);
  }
  return out;
}

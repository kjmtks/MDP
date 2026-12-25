'use strict';
// What a deck last saw of each knowledge graph read through a git link (spec §5.3, stage 3):
// the commit, and a fingerprint of each node its story names — the node's name, its summary's
// and its text's hashes, its level and its relations. When the graph is at a newer commit, the
// story's nodes that changed are listed (removed, a new id, a new name, a new summary or text,
// another level, relations added or taken away) until the person says 「確認した」.
//
// Why fingerprints and not the older commit's files: the older commit may have been seen on
// another computer, and the portal's git server hands out branch tips only — the changes are
// found on any computer this way. Kept in the deck's records (`ai` → story.kgSeen, keyed by the
// graph's workspace path). Pure: no I/O.

const crypto = require('crypto');
const kgLib = require('./knowledge.cjs');

const hashOf = (s) => crypto.createHash('sha1').update(String(s == null ? '' : s)).digest('hex').slice(0, 12);
const edgeKey = (e) => `${e.source}>${e.target}:${e.relation || ''}`;
function parseEdgeKey(k) {
  const gt = k.indexOf('>');
  const colon = k.indexOf(':', gt + 1);
  if (gt < 0 || colon < 0) return null;
  return { source: k.slice(0, gt), target: k.slice(gt + 1, colon), relation: k.slice(colon + 1) };
}

/** Every graph id the story names: the sheet's goals and what it assumes, the tags (@tag), each
 *  step's node and side paths (an old @beat's knowledge is read as its steps), each branch's
 *  knowledge (as written: an old id too). */
function refsOfStory(model) {
  const out = new Set();
  const add = (e) => { if (e && e.ref) out.add(e.ref); };
  if (model.sheet) { (model.sheet.goals || []).forEach(add); (model.sheet.assumed || []).forEach(add); }
  for (const d of model.tagDirs || []) for (const g of d.groups) g.entries.forEach(add);
  for (const st of model.steps || []) {
    add(st.entry);
    for (const p of st.sidePaths || []) (p.path || []).forEach(add);
  }
  for (const x of model.branches || []) (x.knowledge || []).forEach(add);
  return out;
}

/** The fingerprint of the graph's node `id` (null when it has none). */
function fingerprint(model, id) {
  const n = model.nodes.find((x) => x.id === id);
  if (!n) return null;
  const edges = model.edges.filter((e) => e.source === id || e.target === id).map(edgeKey).sort();
  return { n: n.label || '', s: hashOf(n.summary || ''), c: hashOf(n.content || ''), l: n.level || 1, e: edges };
}

/** The nodes of `model` the story names now (by id or by an id they had), and the names that
 *  find nothing in it. */
function touchedOf(model, refs) {
  const ids = new Set();
  const missing = new Set();
  for (const r of refs) {
    const id = kgLib.resolveRef(model, r);
    if (id) ids.add(id); else missing.add(r);
  }
  return { ids, missing };
}

/** What to record now: the commit and the fingerprints of the nodes the story names. */
function recordOf(model, refs, now, at = Date.now()) {
  const { ids } = touchedOf(model, refs);
  const nodes = {};
  for (const id of [...ids].sort()) { const fp = fingerprint(model, id); if (fp) nodes[id] = fp; }
  return { commit: now.commit, ...(now.short ? { short: now.short } : {}), at, nodes };
}

const validSeen = (s) => !!(s && typeof s === 'object' && typeof s.commit === 'string' && s.nodes && typeof s.nodes === 'object' && !Array.isArray(s.nodes));

/**
 * Compare what was seen of a graph with the graph now.
 *  - nothing seen yet → `record` (the first sight is the baseline; nothing to say);
 *  - the same commit → `record` only when the story names nodes not recorded yet (their state
 *    now is their baseline);
 *  - a newer commit → `changes` of the nodes the story still names; none → `record` (moved on
 *    without a word: nothing on the story changed).
 * `seen` = the record, `model` = the graph now, `refs` = refsOfStory, `now` = {commit, short};
 * `opts.found` = the names the deck's graphs resolve (a node gone from this graph but in another
 * of the deck's graphs is not reported as removed).
 */
function compare(seen, model, refs, now, opts = {}) {
  if (!now || !now.commit || !model || !model.ok) return {};
  if (!validSeen(seen)) return { record: recordOf(model, refs, now) };
  const { ids, missing } = touchedOf(model, refs);
  if (seen.commit === now.commit) {
    const fresh = [...ids].filter((id) => !seen.nodes[id]);
    if (!fresh.length) return {};
    const nodes = { ...seen.nodes };
    for (const id of fresh) { const fp = fingerprint(model, id); if (fp) nodes[id] = fp; }
    return { record: { ...seen, nodes } };
  }
  // old ids → the ids now (a renamed node keeps its old id in aliases)
  const now1 = (id) => kgLib.resolveRef(model, id) || id;
  const changes = [];
  for (const sid of Object.keys(seen.nodes).sort()) {
    const st = seen.nodes[sid];
    if (!st || typeof st !== 'object') continue;
    const cur = kgLib.resolveRef(model, sid);
    if (!cur) {
      // gone from the graph: said while the story still names it
      if (missing.has(sid) && !(opts.found && opts.found.has(sid))) changes.push({ id: sid, label: st.n || sid, what: ['removed'] });
      continue;
    }
    if (!ids.has(cur)) continue;            // the story no longer names it
    const fp = fingerprint(model, cur);
    const c = { id: cur, label: fp.n || cur, what: [] };
    if (cur !== sid) { c.what.push('id'); c.idWas = sid; }
    if (fp.n !== st.n) { c.what.push('name'); c.nameWas = st.n || ''; }
    if (fp.s !== st.s) c.what.push('summary');
    if (fp.c !== st.c) c.what.push('content');
    if ((fp.l || 1) !== (st.l || 1)) { c.what.push('level'); c.level = { from: st.l || 1, to: fp.l || 1 }; }
    const was = new Set((Array.isArray(st.e) ? st.e : []).map((k) => {
      const e = parseEdgeKey(k);
      return e ? edgeKey({ source: now1(e.source), target: now1(e.target), relation: e.relation }) : k;
    }));
    const is = new Set(fp.e);
    const added = [...is].filter((k) => !was.has(k)).map(parseEdgeKey).filter(Boolean);
    const removed = [...was].filter((k) => !is.has(k)).map(parseEdgeKey).filter(Boolean);
    if (added.length || removed.length) {
      c.what.push('relations');
      if (added.length) c.added = added;
      if (removed.length) c.removed = removed;
    }
    if (c.what.length) changes.push(c);
  }
  if (!changes.length) return { record: recordOf(model, refs, now) };
  return { changes };
}

/** One line per change, for an AI (get_story) and for a log. */
function changeLine(c) {
  const parts = [];
  for (const w of c.what) {
    if (w === 'removed') parts.push('removed from the graph (the story still names it)');
    else if (w === 'id') parts.push(`its id is #${c.id} now (was #${c.idWas}: rename it in the deck)`);
    else if (w === 'name') parts.push(`renamed from 「${c.nameWas}」`);
    else if (w === 'summary') parts.push('its summary changed');
    else if (w === 'content') parts.push('its text changed');
    else if (w === 'level') parts.push(`level ${c.level.from} → ${c.level.to}`);
    else if (w === 'relations') {
      const r = (e) => `#${e.source} → #${e.target}${e.relation ? `: ${e.relation}` : ''}`;
      if (c.added) parts.push(`relations added: ${c.added.map(r).join('; ')}`);
      if (c.removed) parts.push(`relations taken away: ${c.removed.map(r).join('; ')}`);
    }
  }
  return `#${c.id}（${c.label}）: ${parts.join(', ')}`;
}

module.exports = { refsOfStory, fingerprint, recordOf, compare, changeLine, hashOf };

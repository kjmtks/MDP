'use strict';
// KNOWLEDGE GRAPHS (2026-12-20, the author: 「知識というのは、本来はグラフ構造になるはず。
// それをどのルートで直列のシリーズにするかが構成の難しさ」, 「知識グラフは、別のファイル
// として保存して、各スライドがそれを参照できる形が良い。知識グラフを作り込むことが、
// スライドを量産することにもつながる」, 「知識グラフは .mdp ではなく、どこにでも置ける」,
// 「用途のラベルは事前に用意したものから選ぶのではなく、自然言語で書けるもの」).
//
// A knowledge graph is a file `<anything>.kg.json` anywhere in the workspace — or in a
// repository of KJPortal, read through a git link (app/gitLink.cjs). Since 2026-12-23 its FORMAT
// is the portal's (the author: one file per graph, a directed graph whose relations are free
// words, arrows chosen for their look only, levels on the nodes — 「幹線道路と私道」 —, a layout
// that diffs well): app/kgFormat.cjs reads, checks, edits and writes it, byte for byte as the
// portal's kgraph.py does (spec: docs/spec-knowledge-graph.md §2, the portal's tests/fixtures/kg/
// are the contract). This module is MDP's MODEL over it — what the Story panel, the story's
// analysis and the MCP tools work with:
//
//   nodes [{id, label, kind, level, summary, origin, tags, aliases, content (the lines joined
//          by "\n"), sources (one a line), urls (one a line: the node's pages — a Wiki page …),
//          x, y (in the view the map uses)}]
//   edges [{source, target, relation, line, head, origin, tags, note}]
//
// MDP 1.6's form (content one string, positions in the nodes, no levels) is read too; the
// first write by MDP rewrites the file in the canonical layout (one large diff, once).
// No relation means anything to MDP: 前提 is a word like any other (the author, 2026-12-23 —
// the AI's story check reads the relations' words; MDP's own prerequisite checks are gone).
//
// Pure: no I/O.

const K = require('./kgFormat.cjs');

const KG_RE = /\.kg\.json$/i;
const ID_SRC = '[\\p{L}\\p{N}_.-]+';
const ID_OK = new RegExp(`^${ID_SRC}$`, 'u');

const str = (v) => (v == null ? '' : String(v));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// An operation's value that is written as TEXT. Operations come as JSON — from an AI through
// MCP above all — and an object may arrive where text is meant: String() of it wrote
// "[object Object]" into a file (2026-12-22, the author: a story's side path given as an
// object, the very form patch_story's description showed). Text is a string or a number;
// anything else is refused, saying what was got (story.cjs takes its ops' text through this).
const shownArg = (v) => {
  let s;
  try { s = JSON.stringify(v); } catch { s = String(v); }
  const what = Array.isArray(v) ? 'a list' : v && typeof v === 'object' ? 'an object' : typeof v;
  return s ? `${what} ${s.length > 80 ? `${s.slice(0, 77)}…` : s}` : what;
};
function textArg(v, where, what) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  throw new Error(`${where}: ${what} is text — got ${shownArg(v)}`);
}

/** A slug for an id made from a label (the portal's: letters and digits of any script, `-` between). */
const slugOf = (label) => K.slug(String(label || ''));

/** The view the map opens with — the portal's choice (app.py _kg_start_view): 既定, else
 *  default, else the file's first view; '' = none (the layout is computed). */
function startView(views) {
  const names = views.map((v) => v.name);
  for (const n of [K.DEFAULT_VIEW_JA, K.DEFAULT_VIEW]) if (names.includes(n)) return n;
  return names[0] || '';
}
/** The view new positions go to when the graph has none: 既定 for a Japanese graph (the
 *  portal's setView without a name). */
const defaultViewName = (lang) => (!lang || String(lang).toLowerCase().startsWith('ja') ? K.DEFAULT_VIEW_JA : K.DEFAULT_VIEW);

function viewsOf(gm) {
  const raw = gm instanceof Map ? gm.get('views') : null;
  const out = [];
  if (!(raw instanceof Map)) return out;
  for (const [name, v] of raw) {
    if (!(v instanceof Map)) continue;
    const st = v.get('settings') instanceof Map ? v.get('settings') : new Map();
    const pos = v.get('positions') instanceof Map ? v.get('positions') : new Map();
    const lv = st.get('level');
    const positions = Object.create(null);   // keyed by node id ("__proto__" is a valid id)
    for (const [id, p] of pos) if (Array.isArray(p) && p.length === 2 && isNum(p[0]) && isNum(p[1])) positions[id] = { x: p[0], y: p[1] };
    const open = Array.isArray(st.get('open')) ? st.get('open').filter((x) => typeof x === 'string') : [];
    out.push({ name, level: Number.isInteger(lv) && lv >= 1 ? lv : null, open, positions });
  }
  return out;
}

const emptyGraph = (label = '', lang = '') => ({ label, description: '', lang, type: K.TYPE, directed: true, version: K.VERSION, metaExtra: {} });

/** The model of a loaded doc (kgFormat.load's). */
function modelOf(doc) {
  const problems = (doc.problems || []).map((p) => p.msg);
  if (!doc.root) {
    return {
      ok: false, error: problems.join('; ') || 'not a knowledge graph', doc,
      graph: emptyGraph(), nodes: [], edges: [], views: [], view: '', problems, unwritable: doc.unwritable || [], canonical: false, layout: [], notes: [], metaJson: '{}',
    };
  }
  const g = doc.root.get('graph');
  const gm = g.get('metadata') instanceof Map ? g.get('metadata') : new Map();
  const metaExtra = {};
  for (const [k, v] of gm) {
    if (K.GRAPH_META_HEAD.includes(k) || k === 'views') continue;
    Object.defineProperty(metaExtra, k, { value: K.toPlain(v), enumerable: true, writable: true, configurable: true });
  }
  const graph = {
    label: typeof g.get('label') === 'string' ? g.get('label') : '',
    description: typeof gm.get('description') === 'string' ? gm.get('description') : '',
    lang: typeof gm.get('lang') === 'string' ? gm.get('lang') : '',
    type: typeof g.get('type') === 'string' ? g.get('type') : '',
    directed: g.get('directed') !== false,
    version: gm.get('version'),
    metaExtra,
  };
  const views = viewsOf(gm);
  const view = startView(views);
  const vpos = view ? views.find((v) => v.name === view).positions : Object.create(null);
  // a node's frame (`group`): as written, and the one the map draws (a node of the graph, not
  // itself, not on a cycle of frames — groupsOf; the check reports the others)
  const frames = K.groupsOf(doc.root);
  const nodes = K.nodesOf(doc.root).map((n) => {
    const p = vpos[n.id];
    return {
      id: n.id, label: n.label, kind: n.kind, level: n.level, summary: n.summary, origin: n.origin,
      tags: n.tags, aliases: n.aliases, content: n.content.join('\n'), sources: n.sources.join('\n'), urls: n.urls.join('\n'),
      group: n.group, frame: frames.get(n.id) || '', style: n.style,
      x: p ? p.x : null, y: p ? p.y : null,
      ...(K.idProblem(n.id) ? { badId: true } : {}),
    };
  });
  const edges = K.edgesOf(doc.root).map((e) => ({
    source: e.source, target: e.target, relation: e.relation, line: e.line, head: e.head, origin: e.origin, tags: e.tags, note: e.note,
  }));
  return {
    ok: true, doc, graph, nodes, edges, views, view, problems, unwritable: doc.unwritable || [],
    canonical: !!doc.canonical, layout: doc.layout || [], notes: doc.notes || [],
    metaJson: JSON.stringify(metaExtra),
  };
}

/** The model of a graph file's text (a BOM and CRLF are read, and reported as not canonical). */
function parseKnowledge(text) {
  return modelOf(K.load(String(text == null ? '' : text)));
}

/** A new, empty graph. */
function newKnowledge({ label = '', description = '', lang = 'ja' } = {}) {
  return parseKnowledge(K.newGraph(String(label || ''), String(description || ''), String(lang || 'ja')));
}

/** The root with the graph's own metadata fields (knowledge checks …) as `extra` says. */
function withMetaExtra(root, extra) {
  const g = new Map(root.get('graph'));
  const gm0 = g.get('metadata') instanceof Map ? g.get('metadata') : new Map();
  const gm = new Map();
  for (const [k, v] of gm0) if (K.GRAPH_META_HEAD.includes(k)) gm.set(k, v);
  for (const k of Object.keys(extra || {})) {
    if (K.GRAPH_META_HEAD.includes(k) || k === 'views' || extra[k] === undefined) continue;
    gm.set(k, K.fromPlain(extra[k]));
  }
  if (gm0.has('views')) gm.set('views', gm0.get('views'));
  g.set('metadata', gm);
  const r = new Map(root);
  r.set('graph', g);
  return r;
}

function writableDoc(model) {
  if (!model || !model.ok || !model.doc || !model.doc.root) throw new Error(`This knowledge graph cannot be read (${(model && model.error) || 'no graph'}), so it is not written.`);
  if (model.doc.unwritable && model.doc.unwritable.length) throw new Error(`Writing this knowledge graph would lose something, so it is not written: ${model.doc.unwritable.join('; ')}`);
  if (JSON.stringify(model.graph.metaExtra || {}) === model.metaJson) return model.doc;
  // the graph's own fields were changed by the caller (knowledge checks): put them in, in the canonical order
  const doc = K.load(K.dump(withMetaExtra(model.doc.root, model.graph.metaExtra || {})));
  if (!doc.root) throw new Error('This knowledge graph could not be written back (its metadata).');
  return doc;
}

/** The file's text in the canonical layout (the portal's: the same bytes kgraph.py writes). */
function serializeKnowledge(model) {
  return K.dump(writableDoc(model).root);
}

// ---- edits ------------------------------------------------------------------------------

/** The plain object of an op without its undefined members (kgFormat reads a present key —
 *  even undefined — as "set": a label made '' would be removed). */
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const pick = (op, keys) => defined(Object.fromEntries(keys.map((k) => [k, op[k]])));

const NODE_KEYS = ['label', 'kind', 'summary', 'content', 'sources', 'urls', 'level', 'group', 'origin', 'tags', 'style', 'aliases', 'meta'];

/** A node's URLs (the format's `urls`) as the map shows them: {text, href?, kind, item}. Only an
 *  http(s) URL opens (in the system's browser); `wiki:` and `repo:` name a portal's pages, which MDP
 *  cannot resolve by itself (it is tied to no host — the git links' rule): they are shown as written.
 *  The form is the format's (K.urlParts / K.urlKind ≡ kgraph.py url_parts / url_kind). */
function urlLinks(urls) {
  const items = (Array.isArray(urls) ? urls : str(urls).split('\n')).map(str).filter((x) => x.trim());
  return items.map((item) => {
    const [label, target] = K.urlParts(item);
    const kind = K.urlKind(target);
    let text = label;
    if (!text) {
      try { text = kind === 'http' ? decodeURI(target) : target; } catch { text = target; }
    }
    return { text, ...(kind === 'http' ? { href: target } : {}), kind: kind || 'bad', item };
  });
}

/** A node's look as a reader gets it: only what differs from the default (a box, a solid border, no colour). */
const lookOf = (s) => {
  if (!s) return null;
  const o = {};
  if (s.color) o.color = s.color;
  if (s.shape && s.shape !== K.DEFAULT_SHAPE) o.shape = s.shape;
  if (s.border && s.border !== K.DEFAULT_BORDER) o.border = s.border;
  return Object.keys(o).length ? o : null;
};
const EDGE_KEYS = ['line', 'head', 'origin', 'tags', 'note', 'meta'];

/**
 * Apply edit operations (the Story panel's map, MCP patch_knowledge) — the portal's kg_edit
 * operations, and MDP's older names for them:
 *  - {op:'addNode', label, id?, kind?, summary?, content?, sources?, urls?, level?, group?, origin?, tags?, style?,
 *      aliases?, links?: [{from | to, relation, line?, head?}], x?, y?}  (id from the label when not given)
 *  - {op:'setNode', id, label?, kind?, summary?, content?, sources?, urls?, level?, group?, origin?, tags?, style?,
 *      aliases?, newId?}  ('' or null clears a field; newId = renameId; group = the id of the node whose
 *      frame it is drawn in; style = {color?, shape?, border?}, laid over the node's look — a field ''
 *      or null goes back to its default; urls = one a line or a list: an https:// URL, wiki:path,
 *      repo:namespace/name/path or [name](any of them) — another form refuses the op)
 *  - {op:'renameId', id, newId}  (its relations and views follow; the old id is kept in aliases,
 *      so decks that name it still find it)
 *  - {op:'removeNode', id}  (its relations go)
 *  - {op:'addLink' | 'addEdge', source, target, relation?, line?, head?, origin?, tags?, note?}
 *  - {op:'setLink' | 'setEdge', source, target, relation?, newRelation?, newSource?, newTarget?, line?, head?, …}
 *  - {op:'removeLink' | 'removeEdge', source, target, relation?}  (no relation = every one source → target)
 *  - {op:'moveNodes', positions: {id: {x, y} | [x, y] | null}}  (into the view the map uses)
 *  - {op:'setView', name?, settings?, positions?, remove?}
 *  - {op:'setGraph', label?, description?, lang?}
 * Returns { model, created: [ids], renamed: [{from, to}], warnings, notes, changed }; throws naming
 * the op that cannot apply (nothing changes then).
 */
function applyKnowledgeOps(model0, ops) {
  let doc = writableDoc(model0);
  let model = doc === model0.doc ? model0 : modelOf(doc);
  const created = [];
  const renamed = [];
  const warnings = [];
  const notes = [];
  let changed = false;
  const run = (kop, where) => {
    let res;
    try { res = K.apply(doc, [kop]); } catch (e) {
      // the format numbers the ops it was given — one at a time here: its 「操作 1（…）」 is ours `where`
      if (e instanceof K.KgError) throw Object.assign(new Error(`${where}: ${e.message.replace(/^操作 \d+（[^）]*）: /, '')}`), { code: e.code });
      throw e;
    }
    const [doc2, rep] = res;
    doc = doc2;
    model = modelOf(doc);
    created.push(...rep.created);
    renamed.push(...rep.renamed);
    warnings.push(...rep.warnings);
    notes.push(...rep.notes);
    if (rep.changed) changed = true;
    return rep;
  };
  const viewName = () => model.view || defaultViewName(model.graph.lang);
  const list = Array.isArray(ops) ? ops : [ops];
  if (!list.length) throw new Error('No operations.');
  list.forEach((op, k) => {
    const where = `op ${k + 1} (${op && op.op})`;
    if (!isObj(op)) throw new Error(`op ${k + 1}: not an object`);
    switch (op.op) {
      case 'addNode': {
        const rep = run({ op: 'addNode', ...pick(op, ['id', ...NODE_KEYS, 'links', 'link']) }, where);
        const id = rep.created[rep.created.length - 1];
        const x = Number(op.x);
        const y = Number(op.y);
        if (id && op.x != null && op.y != null && Number.isFinite(x) && Number.isFinite(y)) run({ op: 'setView', name: viewName(), positions: { [id]: [x, y] } }, where);
        break;
      }
      case 'setNode': {
        const fields = pick(op, NODE_KEYS);
        if (Object.keys(fields).length) run({ op: 'setNode', id: op.id, ...fields }, where);
        if (op.newId !== undefined && op.newId !== null && String(op.newId) !== String(op.id)) run({ op: 'renameId', id: op.id, newId: op.newId }, where);
        break;
      }
      case 'renameId':
        run({ op: 'renameId', id: op.id, newId: op.newId }, where);
        break;
      case 'removeNode':
        run({ op: 'removeNode', id: op.id }, where);
        break;
      case 'addLink':
      case 'addEdge': {
        if (op.source != null && String(op.source) === String(op.target)) throw new Error(`${where}: a relation needs two different nodes (${op.source} → ${op.target})`);
        run({ op: 'addLink', source: op.source, target: op.target, ...pick(op, ['relation', ...EDGE_KEYS]) }, where);
        break;
      }
      case 'setLink':
      case 'setEdge': {
        const to = { s: op.newSource !== undefined ? op.newSource : op.source, t: op.newTarget !== undefined ? op.newTarget : op.target };
        // only a MOVED end can make a relation to itself (one already in a file is the check's to report)
        if ((op.newSource !== undefined || op.newTarget !== undefined) && to.s != null && String(to.s) === String(to.t)) throw new Error(`${where}: a relation needs two different nodes (${to.s} → ${to.t})`);
        const sel = op.relation === undefined || op.relation === null ? {} : { relation: op.relation };
        run({ op: 'setLink', source: op.source, target: op.target, ...sel, ...pick(op, ['newRelation', 'newSource', 'newTarget', ...EDGE_KEYS]) }, where);
        break;
      }
      case 'removeLink':
      case 'removeEdge': {
        const sel = op.relation === undefined || op.relation === null ? { all: true } : { relation: op.relation, ...(op.all ? { all: true } : {}) };
        run({ op: 'removeLink', source: op.source, target: op.target, ...sel }, where);
        break;
      }
      case 'moveNodes': {
        const pos = {};
        const known = new Set(model.nodes.map((n) => n.id));
        for (const [id, p] of Object.entries(isObj(op.positions) ? op.positions : {})) {
          if (p == null) { pos[id] = null; continue; }
          if (!known.has(id)) continue;
          const xy = Array.isArray(p) ? p : [p.x, p.y];
          const x = Number(xy[0]);
          const y = Number(xy[1]);
          if (Number.isFinite(x) && Number.isFinite(y)) pos[id] = [x, y];
        }
        if (Object.keys(pos).length) run({ op: 'setView', name: viewName(), positions: pos }, where);
        break;
      }
      case 'setView':
        run({ op: 'setView', ...pick(op, ['name', 'settings', 'positions', 'remove']) }, where);
        break;
      case 'setGraph': {
        const f = pick(op, ['label', 'description', 'lang']);
        if (Object.keys(f).length) run({ op: 'setGraph', ...f }, where);
        break;
      }
      default:
        throw new Error(`${where}: unknown op — addNode, setNode, renameId, removeNode, addLink, setLink, removeLink, moveNodes, setView, setGraph (addEdge / setEdge / removeEdge = the *Link ones)`);
    }
  });
  return { model, created, renamed, warnings, notes, changed };
}

// ---- what it says -----------------------------------------------------------------------

/** The graph's check (the portal's §2.7 — the same words the portal shows): {level, code
 *  ('kg-' + the format's code), params, text, nodes}. A kind found more than three times is one
 *  finding with the count. `where` = {readOnly, inGit} of the file: the layout notice (the
 *  portal's words ask for a commit that only lays the file out) holds as it is for a graph kept in
 *  git; a local graph MDP writes is laid out by MDP at its next write (info, MDP's words), and a
 *  read-only one is laid out where it is kept (info). */
function analyzeKnowledge(model, where = {}) {
  if (!model || !model.doc || !model.doc.root) return [];
  const probs = K.check(model.doc).map((p) => {
    if (p.code !== 'layout' || where.inGit) return p;
    if (where.readOnly) return { ...p, level: 'info' };
    const details = [...new Set([...(model.notes || []), ...(model.layout || [])])].join('，');
    return { ...p, level: 'info', mdp: true, details, msg: `Not in the current layout${details ? ` (${details})` : ''}: MDP lays the file out so the next time it writes it` };
  });
  const groups = new Map();
  for (const p of probs) {
    const k = `${p.level}\u0000${p.code}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const out = [];
  for (const list of groups.values()) {
    const one = (p) => ({ level: p.level, code: `kg-${p.code}`, params: p.mdp ? { details: p.details } : { msg: p.msg, ...(p.line ? { line: p.line } : {}), ...(p.node ? { node: p.node } : {}) }, text: p.msg, nodes: p.node ? [p.node] : [] });
    if (list.length <= 3) { out.push(...list.map(one)); continue; }
    const p = list[0];
    out.push({ level: p.level, code: `kg-${p.code}`, params: { msg: p.msg, count: list.length }, text: `${p.msg}（ほか ${list.length - 1} 件）`, nodes: [...new Set(list.map((x) => x.node).filter(Boolean))] });
  }
  const rank = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => (rank[a.level] ?? 3) - (rank[b.level] ?? 3));
}

/** The relation names the graph uses, most used first, each with its usual arrow — what a new
 *  relation is offered from (the portal's suggestions, §2.4). */
const relationNames = (model) => (model && model.doc && model.doc.root ? K.relationStats(model.doc.root).names : []);

/** An id the graph has, or had (aliases): the id now, else null. */
const resolveRef = (model, ref) => (model && model.doc && model.doc.root ? K.resolve(model.doc.root, String(ref || '')) : null);

/** What a reader (the panel, an AI) gets of a graph. */
function knowledgeView(model, path = '', extra = {}) {
  const levels = model.nodes.reduce((m, n) => Math.max(m, n.level || 1), 1);
  return {
    path,
    ok: model.ok !== false,
    ...(model.error ? { error: model.error } : {}),
    ...extra,
    label: model.graph.label,
    description: model.graph.description,
    lang: model.graph.lang,
    levels,
    views: model.views.map((v) => ({ name: v.name, ...(v.level ? { level: v.level } : {}), ...(v.open.length ? { open: v.open } : {}) })),
    view: model.view,
    nodes: model.nodes.map((n) => ({
      id: n.id, label: n.label, kind: n.kind, level: n.level, summary: n.summary, content: n.content, sources: n.sources,
      ...(n.urls ? { urls: n.urls.split('\n') } : {}),
      ...(n.group ? { group: n.group } : {}),
      ...(n.origin ? { origin: n.origin } : {}), ...(n.tags.length ? { tags: n.tags } : {}), ...(n.aliases.length ? { aliases: n.aliases } : {}),
      ...(lookOf(n.style) ? { style: lookOf(n.style) } : {}),
      ...(n.x != null && n.y != null ? { x: n.x, y: n.y } : {}),
    })),
    edges: model.edges.map((e) => ({
      source: e.source, target: e.target, relation: e.relation, line: e.line, head: e.head,
      ...(e.origin ? { origin: e.origin } : {}), ...(e.tags.length ? { tags: e.tags } : {}), ...(e.note ? { note: e.note } : {}),
    })),
    relations: relationNames(model),
    problems: model.problems || [],
    ...(model.ok !== false && !model.canonical ? { layout: model.layout.length ? model.layout : ['not in the canonical layout'] } : {}),
    analysis: analyzeKnowledge(model, extra),
  };
}

module.exports = {
  K, KG_RE, ID_OK, ID_SRC, slugOf, textArg, shownArg, startView, defaultViewName, urlLinks,
  parseKnowledge, newKnowledge, serializeKnowledge, applyKnowledgeOps, analyzeKnowledge, knowledgeView,
  relationNames, resolveRef, modelOf, lookOf,
};

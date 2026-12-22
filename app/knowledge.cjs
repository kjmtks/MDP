'use strict';
// KNOWLEDGE GRAPHS (2026-12-20, the author: 「知識というのは、本来はグラフ構造になるはず。
// それをどのルートで直列のシリーズにするかが構成の難しさ」, 「知識グラフは、別のファイル
// として保存して、各スライドがそれを参照できる形が良い。知識グラフを作り込むことが、
// スライドを量産することにもつながる」, 「知識グラフは .mdp ではなく、どこにでも置ける」,
// 「用途のラベルは事前に用意したものから選ぶのではなく、自然言語で書けるもの」).
//
// A knowledge graph is a file `<anything>.kg.json` anywhere in the workspace, in the JSON
// Graph Format (JGF, v2 style):
//
//   { "graph": {
//       "label": "統計の基礎", "type": "mdp-knowledge", "directed": true,
//       "metadata": { "version": 1, "lang": "ja", "description": "…" },
//       "nodes": { "se": { "label": "標準誤差", "metadata": {
//                    "kind": "定義", "summary": "one line", "content": "Markdown + TeX",
//                    "sources": "…", "x": 120, "y": 340 } } },
//       "edges": [ { "source": "var", "target": "se", "relation": "前提" } ] } }
//
// A node is a piece of knowledge (a definition, a theorem, a method, an example, a
// misconception …: `kind` is free text). An edge's `relation` is free text too; one that
// begins with 前提 / prerequisite / requires means "source must be understood before
// target" and is what the story's analysis follows. Positions (x, y) are the graph's own
// layout, shared by every deck that uses it. Decks point at a graph with `<!-- @knowledge
// path -->` and visit its nodes with `#id` (app/story.cjs).
//
// Pure: no I/O. Unknown fields anywhere are kept as they were.

const KG_RE = /\.kg\.json$/i;
const ID_SRC = '[\\p{L}\\p{N}_.-]+';
const ID_OK = new RegExp(`^${ID_SRC}$`, 'u');
const PREREQ_RE = /^\s*(前提|prerequisite|requires?\b|needs?\b|depends on\b)/i;
const isPrereq = (relation) => PREREQ_RE.test(String(relation || '').normalize('NFKC'));

const str = (v) => (v == null ? '' : String(v));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// An operation's value that is written as TEXT. Operations come as JSON — from an AI through
// MCP above all — and an object may arrive where text is meant: String() of it wrote
// "[object Object]" into a file (2026-12-22, the author: a story's side path given as an
// object, the very form patch_story's description showed). Text is a string or a number;
// anything else is refused, saying what was got (story.cjs takes its ops' text through this too).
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
/** A node's sources from an operation: text (one source per line) or a list of texts. */
function sourcesArg(v, where) {
  if (Array.isArray(v)) return v.map((s, i) => oneLine(textArg(s, where, `sources[${i}] (one source as text)`))).filter(Boolean).join('\n');
  if (v != null && typeof v === 'object') throw new Error(`${where}: sources is text (one source per line) or a list of texts — got ${shownArg(v)}`);
  return textArg(v, where, 'sources');
}
/** A source as a graph file holds it: a text, or something another tool wrote (an object
 *  with a title and a URL…) kept as its JSON — String() would make it "[object Object]",
 *  and the next edit would write that back over it. */
const sourceText = (s) => (s != null && typeof s === 'object' ? JSON.stringify(s) : str(s));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null));
const omit = (o, keys) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k]) => !keys.includes(k)));

const NODE_META = ['kind', 'type', 'summary', 'content', 'description', 'sources', 'x', 'y', 'position'];
const GRAPH_META = ['version', 'lang', 'description'];

/** A slug for an id made from a label: letters and digits of any script, `-` between. */
const slugOf = (label) => String(label || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}_.]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 32);

/** The model of a graph file. Reads what people and other tools write: `{graph}`,
 *  `{graphs: [first]}` or the graph object itself; nodes as a map (v2) or a list (v1);
 *  a node's label / an edge's relation where JGF variants put them. `problems` = what
 *  could not be read (the file is still usable when it has nodes). */
function parseKnowledge(text) {
  const problems = [];
  let raw;
  try { raw = JSON.parse(String(text == null ? '' : text).replace(/^\uFEFF/, '') || '{}'); }
  catch (e) { return { ok: false, error: `not valid JSON: ${e.message}`, graph: emptyGraph(), nodes: [], edges: [], problems: [`not valid JSON: ${e.message}`], shape: null }; }
  let g = null;
  let shape = 'graph';
  if (isObj(raw) && isObj(raw.graph)) g = raw.graph;
  else if (isObj(raw) && Array.isArray(raw.graphs) && isObj(raw.graphs[0])) { g = raw.graphs[0]; shape = 'graphs'; if (raw.graphs.length > 1) problems.push(`${raw.graphs.length} graphs in the file — only the first is used`); }
  else if (isObj(raw) && (raw.nodes || raw.edges)) { g = raw; shape = 'bare'; }
  if (!g) return { ok: false, error: 'no "graph" in the file (expected {"graph": {"nodes": …, "edges": […]}})', graph: emptyGraph(), nodes: [], edges: [], problems: ['no "graph" in the file'], shape: null };
  const meta = isObj(g.metadata) ? g.metadata : {};
  const graph = {
    label: str(g.label || meta.label || meta.title),
    description: str(meta.description || g.description),
    lang: str(meta.lang || g.lang),
    type: str(g.type),
    directed: g.directed !== false,
    extra: omit(g, ['label', 'type', 'directed', 'metadata', 'nodes', 'edges', 'description', 'lang']),
    metaExtra: omit(meta, [...GRAPH_META, 'label', 'title']),
  };
  const nodes = [];
  const seen = new Set();
  const addNode = (id, n) => {
    const key = str(id).trim();
    if (!key) { problems.push('a node without an id was left out'); return; }
    if (seen.has(key)) { problems.push(`node "${key}" is given twice — the first is used`); return; }
    seen.add(key);
    const m = isObj(n && n.metadata) ? n.metadata : {};
    const pos = isObj(m.position) ? m.position : {};
    const src = m.sources;
    nodes.push({
      id: key,
      label: str((n && n.label) || m.label || key),
      kind: str(m.kind || m.type || (n && n.type) || ''),
      summary: str(m.summary),
      content: str(m.content != null ? m.content : m.description),
      sources: Array.isArray(src) ? src.map(sourceText).join('\n') : sourceText(src),
      x: num(m.x != null ? m.x : pos.x),
      y: num(m.y != null ? m.y : pos.y),
      extra: omit(n, ['id', 'label', 'metadata', 'type']),
      metaExtra: omit(m, [...NODE_META, 'label']),
      ...(!ID_OK.test(key) ? { badId: true } : {}),
    });
  };
  if (Array.isArray(g.nodes)) for (const n of g.nodes) addNode(isObj(n) ? n.id : n, isObj(n) ? n : {});
  else if (isObj(g.nodes)) for (const [id, n] of Object.entries(g.nodes)) addNode(id, isObj(n) ? n : {});
  else if (g.nodes != null) problems.push('"nodes" is neither a map nor a list');
  for (const n of nodes) if (n.badId) problems.push(`node id "${n.id}" has characters a deck cannot write after # (letters, digits, _ . - only)`);
  const edges = [];
  if (Array.isArray(g.edges)) {
    for (const e of g.edges) {
      if (!isObj(e)) continue;
      const m = isObj(e.metadata) ? e.metadata : {};
      edges.push({
        source: str(e.source).trim(),
        target: str(e.target).trim(),
        relation: str(e.relation != null ? e.relation : (m.relation != null ? m.relation : e.label)).trim(),
        extra: omit(e, ['source', 'target', 'relation', 'metadata', ...(e.relation == null && m.relation == null ? ['label'] : [])]),
        metaExtra: omit(m, ['relation']),
      });
    }
  } else if (g.edges != null) problems.push('"edges" is not a list');
  return { ok: true, graph, nodes, edges, problems, shape };
}

function emptyGraph(label = '', lang = '') {
  return { label, description: '', lang, type: 'mdp-knowledge', directed: true, extra: {}, metaExtra: {} };
}
/** A new, empty graph. */
function newKnowledge({ label = '', description = '', lang = 'ja' } = {}) {
  return { ok: true, graph: { ...emptyGraph(label, lang), description }, nodes: [], edges: [], problems: [], shape: 'graph' };
}

/** The file's text (JGF v2): every node an object of its own, every edge on one line —
 *  a change shows as that node or that line in a diff. The knowledge checks kept in the
 *  graph (app/knowledgeChecks.cjs, `metadata.checks`) come last in its metadata, one run
 *  per line, so they neither push the nodes down nor spread over the diff. */
function serializeKnowledge(model) {
  const g = model.graph || emptyGraph();
  const extra = { ...(g.metaExtra || {}) };
  const checks = Array.isArray(extra.checks) ? extra.checks : null;
  delete extra.checks;
  const meta = { version: 1, ...(g.lang ? { lang: g.lang } : {}), ...(g.description ? { description: g.description } : {}), ...extra };
  const nodeObj = (n) => {
    const m = {
      ...(n.kind ? { kind: n.kind } : {}),
      ...(n.summary ? { summary: n.summary } : {}),
      ...(n.content ? { content: n.content } : {}),
      ...(n.sources ? { sources: n.sources } : {}),
      ...(n.metaExtra || {}),
      ...(n.x != null && n.y != null ? { x: Math.round(n.x), y: Math.round(n.y) } : {}),
    };
    return { label: n.label || n.id, ...(n.extra || {}), ...(Object.keys(m).length ? { metadata: m } : {}) };
  };
  const edgeObj = (e) => ({ source: e.source, target: e.target, ...(e.relation ? { relation: e.relation } : {}), ...(e.extra || {}), ...(e.metaExtra && Object.keys(e.metaExtra).length ? { metadata: e.metaExtra } : {}) });
  const ind = (s, k) => s.split('\n').map((l, i) => (i ? ' '.repeat(k) + l : l)).join('\n');
  const head = {
    ...(g.label ? { label: g.label } : {}),
    type: g.type || 'mdp-knowledge',
    directed: g.directed !== false,
    ...(g.extra || {}),
    metadata: meta,
  };
  const metaText = (v) => {
    const s = JSON.stringify(v, null, 2);
    if (!checks) return s;
    const runs = checks.length ? `[\n${checks.map((r) => `    ${JSON.stringify(r)}`).join(',\n')}\n  ]` : '[]';
    return s.replace(/\n}$/, `,\n  "checks": ${runs}\n}`);
  };
  const headLines = Object.entries(head).map(([k, v]) => `    ${JSON.stringify(k)}: ${ind(k === 'metadata' ? metaText(v) : JSON.stringify(v, null, 2), 4)}`);
  const nodeLines = model.nodes.map((n) => `      ${JSON.stringify(n.id)}: ${ind(JSON.stringify(nodeObj(n), null, 2), 6)}`);
  const oneLine = (o) => `{${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')}}`;
  const edgeLines = model.edges.map((e) => `      ${oneLine(edgeObj(e))}`);
  return [
    '{',
    '  "graph": {',
    [...headLines,
      nodeLines.length ? `    "nodes": {\n${nodeLines.join(',\n')}\n    }` : '    "nodes": {}',
      edgeLines.length ? `    "edges": [\n${edgeLines.join(',\n')}\n    ]` : '    "edges": []',
    ].join(',\n'),
    '  }',
    '}',
    '',
  ].join('\n');
}

// ---- edits ------------------------------------------------------------------------------

const clone = (m) => ({ ...m, graph: { ...m.graph }, nodes: m.nodes.map((n) => ({ ...n })), edges: m.edges.map((e) => ({ ...e })) });
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();

function freshId(model, want, label) {
  const taken = new Set(model.nodes.map((n) => n.id));
  if (want) {
    if (!ID_OK.test(want)) throw new Error(`id "${want}" is not a name (letters, digits, _ . - only)`);
    if (taken.has(want)) throw new Error(`id "${want}" is taken`);
    return want;
  }
  const base = slugOf(label) || 'k';
  if (!taken.has(base) && ID_OK.test(base)) return base;
  let k = 2;
  while (taken.has(`${base}-${k}`)) k++;
  return `${base}-${k}`;
}

/** Apply edit operations (the Story panel's map, MCP patch_knowledge). Ops:
 *  - {op:'addNode', id?, label, kind?, summary?, content?, sources?, x?, y?}  (sources: text,
 *      one source per line, or a list of texts; every other value is text — an object is refused)
 *  - {op:'setNode', id, label?, kind?, summary?, content?, sources?, newId?}  ('' clears a field;
 *      newId renames it and its edges — decks that name the old id must follow: story op renameRef)
 *  - {op:'removeNode', id}  (its edges go with it)
 *  - {op:'addEdge', source, target, relation?}  (the same three again = nothing)
 *  - {op:'setEdge', source, target, relation?, newRelation?, newSource?, newTarget?}
 *  - {op:'removeEdge', source, target, relation?}  (no relation = every edge source → target)
 *  - {op:'moveNodes', positions: {id: {x, y} | null}}
 *  - {op:'setGraph', label?, description?, lang?}
 *  Returns { model, created: [ids], renamed: [{from, to}] }; throws naming the op that cannot apply. */
function applyKnowledgeOps(model0, ops) {
  let model = clone(model0);
  const created = [];
  const renamed = [];
  const list = Array.isArray(ops) ? ops : [ops];
  list.forEach((op, k) => {
    const where = `op ${k + 1} (${op && op.op})`;
    if (!isObj(op)) throw new Error(`${where}: not an object`);
    const node = (id) => { const n = model.nodes.find((x) => x.id === String(id)); if (!n) throw new Error(`${where}: no node "${id}"`); return n; };
    switch (op.op) {
      case 'addNode': {
        const label = oneLine(textArg(op.label, where, 'label'));
        if (!label) throw new Error(`${where}: a node needs a label`);
        const id = freshId(model, op.id ? textArg(op.id, where, 'id') : '', label);
        model.nodes.push({
          id, label, kind: oneLine(textArg(op.kind, where, 'kind')), summary: oneLine(textArg(op.summary, where, 'summary')),
          content: textArg(op.content, where, 'content').trim(), sources: sourcesArg(op.sources, where).trim(),
          x: num(op.x), y: num(op.y), extra: {}, metaExtra: {},
        });
        created.push(id);
        break;
      }
      case 'setNode': {
        const n = node(op.id);
        if (op.label !== undefined) { const v = oneLine(textArg(op.label, where, 'label')); if (!v) throw new Error(`${where}: a node needs a label`); n.label = v; }
        if (op.kind !== undefined) n.kind = oneLine(textArg(op.kind, where, 'kind'));
        if (op.summary !== undefined) n.summary = oneLine(textArg(op.summary, where, 'summary'));
        if (op.content !== undefined) n.content = textArg(op.content, where, 'content').trim();
        if (op.sources !== undefined) n.sources = sourcesArg(op.sources, where).trim();
        if (op.newId !== undefined && String(op.newId) !== n.id) {
          const to = String(op.newId);
          if (!ID_OK.test(to)) throw new Error(`${where}: id "${to}" is not a name (letters, digits, _ . - only)`);
          if (model.nodes.some((x) => x.id === to)) throw new Error(`${where}: id "${to}" is taken`);
          for (const e of model.edges) { if (e.source === n.id) e.source = to; if (e.target === n.id) e.target = to; }
          renamed.push({ from: n.id, to });
          n.id = to;
        }
        break;
      }
      case 'removeNode': {
        const n = node(op.id);
        model.nodes = model.nodes.filter((x) => x !== n);
        model.edges = model.edges.filter((e) => e.source !== n.id && e.target !== n.id);
        break;
      }
      case 'addEdge': {
        node(op.source); node(op.target);
        if (String(op.source) === String(op.target)) throw new Error(`${where}: an edge needs two different nodes`);
        const relation = oneLine(textArg(op.relation, where, 'relation'));
        if (!model.edges.some((e) => e.source === String(op.source) && e.target === String(op.target) && e.relation === relation)) {
          model.edges.push({ source: String(op.source), target: String(op.target), relation, extra: {}, metaExtra: {} });
        }
        break;
      }
      case 'setEdge': {
        const rel = op.relation === undefined ? null : oneLine(textArg(op.relation, where, 'relation'));
        const e = model.edges.find((x) => x.source === String(op.source) && x.target === String(op.target) && (rel == null || x.relation === rel));
        if (!e) throw new Error(`${where}: no edge ${op.source} → ${op.target}${rel != null ? ` (${rel})` : ''}`);
        if (op.newRelation !== undefined) e.relation = oneLine(textArg(op.newRelation, where, 'newRelation'));
        if (op.newSource !== undefined) { node(op.newSource); e.source = String(op.newSource); }
        if (op.newTarget !== undefined) { node(op.newTarget); e.target = String(op.newTarget); }
        if (e.source === e.target) throw new Error(`${where}: an edge needs two different nodes`);
        break;
      }
      case 'removeEdge': {
        const rel = op.relation === undefined || op.relation === null ? null : oneLine(textArg(op.relation, where, 'relation'));
        const before = model.edges.length;
        model.edges = model.edges.filter((e) => !(e.source === String(op.source) && e.target === String(op.target) && (rel == null || e.relation === rel)));
        if (model.edges.length === before) throw new Error(`${where}: no edge ${op.source} → ${op.target}${rel != null ? ` (${rel})` : ''}`);
        break;
      }
      case 'moveNodes': {
        for (const [id, p] of Object.entries(isObj(op.positions) ? op.positions : {})) {
          const n = model.nodes.find((x) => x.id === id);
          if (!n) continue;
          if (p == null) { n.x = null; n.y = null; continue; }
          const x = num(p.x);
          const y = num(p.y);
          if (x != null && y != null) { n.x = Math.round(x); n.y = Math.round(y); }
        }
        break;
      }
      case 'setGraph': {
        if (op.label !== undefined) model.graph.label = oneLine(textArg(op.label, where, 'label'));
        if (op.description !== undefined) model.graph.description = textArg(op.description, where, 'description').trim();
        if (op.lang !== undefined) model.graph.lang = oneLine(textArg(op.lang, where, 'lang'));
        break;
      }
      default:
        throw new Error(`${where}: unknown op — addNode, setNode, removeNode, addEdge, setEdge, removeEdge, moveNodes, setGraph`);
    }
  });
  return { model, created, renamed };
}

// ---- what it says -----------------------------------------------------------------------

/** The prerequisites of every node (direct): target → [sources]. */
function prereqMap(model) {
  const m = new Map(model.nodes.map((n) => [n.id, []]));
  for (const e of model.edges) if (isPrereq(e.relation) && m.has(e.target) && m.has(e.source) && !m.get(e.target).includes(e.source)) m.get(e.target).push(e.source);
  return m;
}

/** Findings about the graph itself: {level, code, params, text, nodes}. */
function analyzeKnowledge(model) {
  const out = [];
  const add = (level, code, params, text, nodes = []) => out.push({ level, code, params, text, nodes });
  const ids = new Set(model.nodes.map((n) => n.id));
  for (const e of model.edges) {
    const miss = [e.source, e.target].filter((x) => !ids.has(x));
    if (miss.length) add('error', 'kg-edge-dangling', { source: e.source, target: e.target, relation: e.relation, missing: miss.join(', ') }, `The edge ${e.source} → ${e.target}${e.relation ? ` (${e.relation})` : ''} names no node "${miss.join('", "')}"`, miss.filter((x) => ids.has(x)));
  }
  // prerequisite cycles
  const pre = prereqMap(model);
  const color = new Map();
  const cycles = [];
  const visit = (id, stack) => {
    color.set(id, 1);
    stack.push(id);
    for (const p of pre.get(id) || []) {
      if (color.get(p) === 1) cycles.push(stack.slice(stack.indexOf(p)));
      else if (!color.get(p)) visit(p, stack);
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const n of model.nodes) if (!color.get(n.id)) visit(n.id, []);
  const labelOf = (id) => (model.nodes.find((n) => n.id === id) || {}).label || id;
  for (const c of cycles.slice(0, 5)) add('error', 'kg-prereq-cycle', { nodes: c.map(labelOf).join(' ← ') }, `Prerequisites go round: ${[...c, c[0]].map(labelOf).join(' ← ')} — something must come first`, c);
  if (model.nodes.length > 1) {
    const touched = new Set(model.edges.flatMap((e) => [e.source, e.target]));
    const alone = model.nodes.filter((n) => !touched.has(n.id));
    if (alone.length) add('info', 'kg-isolated', { nodes: alone.map((n) => n.label).join(', '), count: alone.length }, `Linked to nothing: ${alone.map((n) => n.label).join(', ')}`, alone.map((n) => n.id));
  }
  const bare = model.nodes.filter((n) => !n.summary && !n.content);
  if (bare.length) add('info', 'kg-no-material', { nodes: bare.slice(0, 12).map((n) => n.label).join(', '), count: bare.length }, `No summary or content yet: ${bare.slice(0, 12).map((n) => n.label).join(', ')}${bare.length > 12 ? ` (+${bare.length - 12})` : ''}`, bare.map((n) => n.id));
  const byLabel = new Map();
  for (const n of model.nodes) { const k = n.label.normalize('NFKC').toLowerCase(); if (!byLabel.has(k)) byLabel.set(k, []); byLabel.get(k).push(n.id); }
  for (const [, list] of byLabel) if (list.length > 1) add('warn', 'kg-same-label', { label: labelOf(list[0]), ids: list.join(', ') }, `Two nodes are called "${labelOf(list[0])}": ${list.join(', ')}`, list);
  const rank = { error: 0, warn: 1, info: 2 };
  out.sort((a, b) => rank[a.level] - rank[b.level]);
  return out;
}

/** What a reader (the panel, an AI) gets of a graph. */
function knowledgeView(model, path = '') {
  return {
    path,
    ok: model.ok !== false,
    ...(model.error ? { error: model.error } : {}),
    label: model.graph.label,
    description: model.graph.description,
    lang: model.graph.lang,
    nodes: model.nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, summary: n.summary, content: n.content, sources: n.sources, ...(n.x != null && n.y != null ? { x: n.x, y: n.y } : {}) })),
    edges: model.edges.map((e) => ({ source: e.source, target: e.target, relation: e.relation, prereq: isPrereq(e.relation) })),
    problems: model.problems || [],
    analysis: analyzeKnowledge(model),
  };
}

module.exports = {
  KG_RE, ID_OK, ID_SRC, isPrereq, slugOf, textArg, shownArg,
  parseKnowledge, newKnowledge, serializeKnowledge, applyKnowledgeOps, analyzeKnowledge, knowledgeView, prereqMap,
};

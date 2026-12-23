'use strict';
// KNOWLEDGE CHECKS — is the knowledge graph right and whole? (2026-12-20; the author:
// 「先に、知識グラフとストーリーのチェックを実装しよう」 — the first of the three checks along
// the flow 知識グラフ → 道筋 → スライド: ① this one, ② the story check (does the route hold for
// its audience? app/storyChecks.cjs), ③ the slide check (do the slides carry the story?
// app/slideChecks.cjs)).
//
// An AI reads a knowledge graph whole — every node's content, the links, the format's own check
// of it (an id twice, a relation to no node, isolated nodes …) and, when the check was started from a deck,
// that deck's goals and audience — and records FINDINGS: content that is wrong or imprecise,
// knowledge that is missing, links that are missing or wrong, a node holding several ideas
// or two nodes for one, a statement without a source, notation that differs. A finding may
// carry the patch_knowledge operations that would fix it: MDP checks them when they are
// recorded, and the person applies them with one click (or dismisses the finding). MDP
// counts; there is no score.
//
// Pure: a run lives IN the graph file it checks (`graph.metadata.checks`, newest first —
// the graph is shared by the decks of its field, and so is what was found in it; no side
// file) — but never in a graph kept in git (a git link's, or one in a working tree: a check is
// not knowledge and does not go into the history — spec §4.3; storyService refuses those).
// app/storyService.cjs reads and writes it under the graph's lock; the MCP tools are
// start_knowledge_check / record_knowledge_check / get_knowledge_checks (app/storyTools.cjs).

const kgLib = require('./knowledge.cjs');
const { deckHash, lineWidth, LINE_MAX } = require('./personaChecks.cjs');

const KEEP = 4;                                  // runs kept in a graph, newest first
const MAX_FINDINGS = 40;                         // per run
const KINDS = ['content', 'missing', 'relation', 'granularity', 'duplicate', 'source', 'notation', 'other'];
const KIND_ALIAS = {
  correctness: 'content', accuracy: 'content', error: 'content', wrong: 'content', definition: 'content', statement: 'content', formula: 'content',
  gap: 'missing', lack: 'missing', lacking: 'missing', absent: 'missing', add: 'missing',
  link: 'relation', links: 'relation', edge: 'relation', edges: 'relation', prerequisite: 'relation', prereq: 'relation', relations: 'relation', order: 'relation',
  split: 'granularity', merge: 'granularity', size: 'granularity', grain: 'granularity', scope: 'granularity',
  dup: 'duplicate', duplicates: 'duplicate', twin: 'duplicate', same: 'duplicate', overlap: 'duplicate',
  sources: 'source', reference: 'source', references: 'source', citation: 'source', cite: 'source',
  symbol: 'notation', symbols: 'notation', naming: 'notation', name: 'notation', term: 'notation', terms: 'notation', terminology: 'notation',
};
const SEVERITIES = ['major', 'minor', 'nit'];
const SEVERITY_ALIAS = { high: 'major', critical: 'major', serious: 'major', important: 'major', medium: 'minor', moderate: 'minor', low: 'nit', trivial: 'nit', cosmetic: 'nit' };
const STATUSES = ['open', 'applied', 'dismissed'];
const TEXT_MAX = { detail: 3000, suggestion: 1500, note: 600 };

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
const clip = (v, n) => { const s = String(v == null ? '' : v).trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- hashes: what a check depends on (the layout — x, y — is not) ------------------------
const nodeHash = (n) => deckHash([n.label, n.kind, n.summary, n.content, n.sources].map((x) => String(x == null ? '' : x)).join('\n|\n'));
function graphHash(model) {
  const nodes = model.nodes.map((n) => `${n.id}=${nodeHash(n)}`).sort();
  const edges = model.edges.map((e) => `${e.source}>${e.target}:${e.relation || ''}`).sort();
  return deckHash(JSON.stringify([model.graph.label || '', model.graph.description || '', nodes, edges]));
}
const nodeHashesOf = (model) => Object.fromEntries(model.nodes.map((n) => [n.id, nodeHash(n)]));

// ---- the runs in a graph ---------------------------------------------------------------------
/** The knowledge checks kept in a graph model (parseKnowledge's), newest first. */
function runsOf(model) {
  const c = model && model.graph && isObj(model.graph.metaExtra) ? model.graph.metaExtra.checks : null;
  return Array.isArray(c) ? c.filter((r) => isObj(r) && r.id && r.kind === 'knowledge') : [];
}
function findRun(model, id) { return runsOf(model).find((r) => r.id === id) || null; }
/** Put a run first (replacing the one of the same id), the oldest dropped. Changes `model`. */
function putRun(model, run) {
  const meta = isObj(model.graph.metaExtra) ? model.graph.metaExtra : {};
  const others = Array.isArray(meta.checks) ? meta.checks.filter((r) => !(isObj(r) && r.id === run.id)) : [];
  model.graph.metaExtra = { ...meta, checks: [run, ...others].slice(0, KEEP) };
  return model;
}
function removeRun(model, id) {
  const meta = isObj(model.graph.metaExtra) ? model.graph.metaExtra : {};
  const before = Array.isArray(meta.checks) ? meta.checks : [];
  const next = before.filter((r) => !(isObj(r) && r.id === id));
  if (next.length) model.graph.metaExtra = { ...meta, checks: next };
  else { const rest = { ...meta }; delete rest.checks; model.graph.metaExtra = rest; }
  return next.length < before.length;
}

// ---- a new run --------------------------------------------------------------------------------
/** A run of the knowledge check of one graph, before anything is recorded. `deck` / `goals` =
 *  the deck it was started from (what is missing is judged against its goals). */
function newRun({ path, model, by, job, lang, deck, goals, now = new Date() }) {
  if (!model || model.ok === false) throw new Error(`The knowledge graph ${path || ''} cannot be read — fix it first (it was not checked).`);
  if (!model.nodes.length) throw new Error(`The knowledge graph ${path || ''} has no node yet — build it up first (patch_knowledge), then check it.`);
  const L = lang === 'en' || lang === 'ja' ? lang : (/^en/i.test(model.graph.lang || '') ? 'en' : 'ja');
  return {
    id: `kc-${stamp(now)}-${rand()}`, kind: 'knowledge', at: now.toISOString(), by: by || 'ai',
    ...(job ? { job: String(job) } : {}), lang: L,
    ...(deck ? { deck: String(deck) } : {}), ...(Array.isArray(goals) && goals.length ? { goals: goals.slice(0, 20).map(String) } : {}),
    status: 'running', graphHash: graphHash(model), nodes: model.nodes.length, edges: model.edges.length,
    nodeHashes: nodeHashesOf(model),
    findings: [], overall: null,
  };
}

// ---- recording --------------------------------------------------------------------------------
const kindOf = (v) => { const s = String(v == null ? '' : v).trim().toLowerCase(); return KINDS.includes(s) ? s : (KIND_ALIAS[s] || null); };
const severityOf = (v) => { const s = String(v == null ? '' : v).trim().toLowerCase(); if (!s) return 'minor'; return SEVERITIES.includes(s) ? s : (SEVERITY_ALIAS[s] || null); };
const idList = (v) => (v == null ? [] : (Array.isArray(v) ? v : String(v).split(/[,、，\s]+/))).map((x) => String(x == null ? '' : x).trim().replace(/^#/, '')).filter(Boolean);

/** One finding as given (an object, or a string = a line) made regular, against the graph
 *  as it is (`model`): {finding, warnings} or {error}. */
function normalizeFinding(e, model, n) {
  const warnings = [];
  const src = typeof e === 'string' ? { line: e } : e;
  if (!isObj(src)) return { error: `finding ${n}: not an object` };
  const line = oneLine(src.line || src.text || src.title);
  if (!line) return { error: `finding ${n}: give a line (one short sentence, the gist)` };
  if (lineWidth(line) > LINE_MAX * 1.5) warnings.push(`finding ${n}: the line is long (${Math.round(lineWidth(line))} wide; about ${LINE_MAX} is meant) — kept`);
  let kind = kindOf(src.kind || src.type || src.aspect);
  if (!kind) { warnings.push(`finding ${n}: kind "${src.kind || src.type || ''}" is not one of ${KINDS.join(', ')} — kept as "other"`); kind = 'other'; }
  let severity = severityOf(src.severity);
  if (!severity) { warnings.push(`finding ${n}: severity "${src.severity}" is major, minor or nit — kept as minor`); severity = 'minor'; }
  const ids = new Set(model.nodes.map((x) => x.id));
  const named = idList(src.nodes != null ? src.nodes : src.node);
  const unknown = named.filter((id) => !ids.has(id));
  if (unknown.length) warnings.push(`finding ${n}: ${unknown.map((x) => `#${x}`).join(', ')} ${unknown.length > 1 ? 'are' : 'is'} no node of this graph — left out of "nodes"${kind === 'missing' ? ' (a node to add goes in its ops: addNode)' : ''}`);
  const nodes = [...new Set(named.filter((id) => ids.has(id)))].slice(0, 12);
  let edge = null;
  if (isObj(src.edge) && (src.edge.source || src.edge.target)) {
    edge = { source: String(src.edge.source || '').replace(/^#/, ''), target: String(src.edge.target || '').replace(/^#/, ''), ...(src.edge.relation ? { relation: oneLine(src.edge.relation) } : {}) };
  }
  const out = {
    kind, severity, line,
    ...(nodes.length ? { nodes } : {}),
    ...(edge ? { edge } : {}),
    ...(src.detail ? { detail: clip(src.detail, TEXT_MAX.detail) } : {}),
    ...(src.suggestion ? { suggestion: clip(src.suggestion, TEXT_MAX.suggestion) } : {}),
  };
  // the operations that would fix it: checked on the graph as it is now
  const opsIn = src.ops != null ? (Array.isArray(src.ops) ? src.ops : [src.ops]) : [];
  if (opsIn.length) {
    try {
      kgLib.applyKnowledgeOps(model, opsIn);
      out.ops = JSON.parse(JSON.stringify(opsIn)).slice(0, 30);
    } catch (err) {
      warnings.push(`finding ${n}: its ops cannot be applied to the graph as it is (${String(err.message || err).slice(0, 160)}) — kept without them`);
    }
  }
  return { finding: out, warnings };
}

/**
 * One batch of results: `findings` = [{kind, severity, line, nodes, edge, detail, suggestion,
 * ops}] (an entry with `finding: i` replaces finding i), `decisions` = [{finding, status:
 * open | dismissed | applied, note}] (applied = the person or an AI made the change by
 * other means), `overall` {line, summary}, `done`. `model` = the graph as it is now.
 */
function record(run, input, model, now = new Date()) {
  const errors = [];
  const warnings = [];
  let recorded = 0;
  const list = Array.isArray(input.findings) ? input.findings : (input.findings ? [input.findings] : []);
  list.forEach((e) => {
    const replace = isObj(e) && (e.finding != null || e.i != null) ? Number(e.finding != null ? e.finding : e.i) : null;
    const n = replace || run.findings.length + 1;
    const r = normalizeFinding(e, model, n);
    if (r.error) { errors.push(r.error); return; }
    warnings.push(...r.warnings);
    if (replace) {
      const at = run.findings.findIndex((f) => f.i === replace);
      if (at < 0) { errors.push(`finding ${replace}: no such finding in this check (${run.findings.length} so far) — leave "finding" out to add one`); return; }
      run.findings[at] = { i: replace, ...r.finding, status: 'open' };
    } else {
      if (run.findings.length >= MAX_FINDINGS) { if (!warnings.some((w) => w.startsWith('at most'))) warnings.push(`at most ${MAX_FINDINGS} findings a check — the rest were not kept (record the weightiest first)`); return; }
      const i = run.findings.reduce((a, f) => Math.max(a, f.i || 0), 0) + 1;
      run.findings.push({ i, ...r.finding, status: 'open' });
    }
    recorded++;
  });
  let decided = 0;
  for (const d of Array.isArray(input.decisions) ? input.decisions : (input.decisions ? [input.decisions] : [])) {
    const i = Number(isObj(d) ? (d.finding != null ? d.finding : d.i) : d);
    const f = run.findings.find((x) => x.i === i);
    if (!f) { errors.push(`decision: no finding ${isObj(d) ? d.finding : d} in this check`); continue; }
    const status = String((isObj(d) && d.status) || '').toLowerCase();
    if (!STATUSES.includes(status)) { errors.push(`decision on finding ${i}: status is open, dismissed or applied — not "${status}"`); continue; }
    setStatus(f, status, isObj(d) ? d.note : null, isObj(d) ? d.by : null, now);
    decided++;
  }
  if (input.overall != null) {
    const o = typeof input.overall === 'string' ? { line: input.overall } : input.overall;
    const line = oneLine(o && o.line);
    if (line) run.overall = { line, ...(o.summary ? { summary: clip(o.summary, TEXT_MAX.detail) } : {}) };
    else warnings.push('overall without a line — not kept');
  }
  if (input.done) {
    if (!run.overall) warnings.push('done without "overall"');
    run.status = 'done';
  }
  run.updatedAt = now.toISOString();
  return { recorded, ...(decided ? { decided } : {}), ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), findings: run.findings.length, runStatus: run.status };
}

function setStatus(f, status, note, by, now = new Date()) {
  if (status === 'open') { delete f.decidedAt; delete f.note; delete f.decidedBy; f.status = 'open'; return; }
  f.status = status;
  f.decidedAt = now.toISOString();
  if (by) f.decidedBy = String(by);
  const nt = oneLine(note);
  if (nt) f.note = clip(nt, TEXT_MAX.note); else delete f.note;
}

/** Apply finding `i`'s ops to the graph and mark it applied — one change for the caller to
 *  write. When the graph had not changed since the check, the check moves along with it
 *  (the fix is its own; it does not make the check stale). Throws when the ops do not apply. */
function applyFinding(model, runId, i, by, now = new Date()) {
  const run = findRun(model, runId);
  if (!run) throw Object.assign(new Error(`No knowledge check "${runId}" in this graph.`), { status: 404 });
  const f = run.findings.find((x) => x.i === Number(i));
  if (!f) throw Object.assign(new Error(`No finding ${i} in the knowledge check ${runId}.`), { status: 404 });
  if (!f.ops || !f.ops.length) throw new Error(`Finding ${i} carries no operations to apply — make the change by hand, then mark it applied.`);
  if (f.status === 'applied') throw new Error(`Finding ${i} is applied already.`);
  const fresh = graphHash(model) === run.graphHash;
  const r = kgLib.applyKnowledgeOps(model, f.ops);
  const next = r.model;
  const nrun = JSON.parse(JSON.stringify(run));
  const nf = nrun.findings.find((x) => x.i === Number(i));
  setStatus(nf, 'applied', null, by, now);
  nf.appliedAt = now.toISOString();
  if (fresh) { nrun.graphHash = graphHash(next); nrun.nodeHashes = nodeHashesOf(next); nrun.nodes = next.nodes.length; nrun.edges = next.edges.length; }
  nrun.updatedAt = now.toISOString();
  putRun(next, nrun);
  return { model: next, created: r.created || [], renamed: r.renamed || [], run: nrun };
}

// ---- numbers and the view --------------------------------------------------------------------
function metrics(run) {
  const open = run.findings.filter((f) => (f.status || 'open') === 'open');
  const byKind = {};
  for (const f of open) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
  const sev = (s) => open.filter((f) => f.severity === s).length;
  return {
    findings: run.findings.length, open: open.length, major: sev('major'), minor: sev('minor'), nit: sev('nit'),
    applied: run.findings.filter((f) => f.status === 'applied').length,
    dismissed: run.findings.filter((f) => f.status === 'dismissed').length,
    withOps: open.filter((f) => f.ops && f.ops.length).length,
    byKind,
  };
}

/** The run against the graph as it is now: per finding `changed` (a node it names changed
 *  since the check, or is gone) and `gone` (every node it names is gone); `stale` (the graph's
 *  content changed — its layout does not count); `changedNodes`, `newNodes`. */
function view(run, model) {
  const now = nodeHashesOf(model);
  const then = run.nodeHashes || {};
  const changedNodes = Object.keys(then).filter((id) => now[id] !== then[id]);
  const newNodes = Object.keys(now).filter((id) => !(id in then));
  const findings = run.findings.map((f) => {
    const ids = [...(f.nodes || []), ...(f.edge ? [f.edge.source, f.edge.target] : [])].filter(Boolean);
    const gone = ids.length > 0 && ids.every((id) => !(id in now));
    const changed = ids.some((id) => now[id] !== then[id]);
    return { ...f, status: f.status || 'open', ...(changed ? { changed: true } : {}), ...(gone ? { gone: true } : {}) };
  });
  return {
    ...run, findings, nodeHashes: undefined,
    metrics: metrics(run),
    stale: graphHash(model) !== run.graphHash,
    changedNodes, newNodes,
  };
}

function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: 'knowledge', at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    ...(run.deck ? { deck: run.deck } : {}), status: run.status,
    metrics: { findings: m.findings, open: m.open, major: m.major, minor: m.minor, nit: m.nit, applied: m.applied, dismissed: m.dismissed },
    ...(run.overall ? { overall: run.overall.line } : {}),
  };
}

// ---- what the AI is told ------------------------------------------------------------------------
const PROCEDURE = [
  'You check a KNOWLEDGE GRAPH itself — what a field knows, shared by the decks that route through it — not a deck\'s slides. Its nodes are pieces of knowledge (a concept, definition, theorem, method, example, misconception …: kind, a level — 1 the main roads, larger = more detail —, summary, content in Markdown + TeX, sources, origin 既存 / 独自); its relations are named in free words (前提, 含む, 例 …) — what a relation means is what its words say; MDP reads no meaning into them.',
  '1. get_knowledge {path: <the graph>, content: true} — every node in full, the relations, the names relations use (`relations`) and the format\'s own check (`analysis`: an id twice, a relation to no node, isolated nodes, names that vary, a node without a summary …). Take that check into account; do not repeat it as a finding unless you have more to say.',
  '2. When the check was started from a deck (`deck` below): get_story {path: <deck>} — its goals and what its audience is assumed to know — and who the audience is (get_slide_plan, get_persona; or get_audience {deck}). Judge what is MISSING against what those goals need for that audience.',
  '3. Read the folder\'s guides that fit (bootstrap lists the slide skills and paradigms; get_paradigm): what a good graph of this field is, is theirs.',
  '4. Look for: content (a statement, definition or formula that is wrong, imprecise, or not the field\'s usage), missing (knowledge a goal or a deck needs that no node holds — a step between two nodes, a definition used but never given), relation (a relation that is missing, reversed or wrong — one thing needed before another and not linked, above all —; a relation whose words say nothing, or two names for one meaning), granularity (a node holding several ideas — split it; nodes too fine to stand alone — merge them), duplicate (two nodes for one idea), source (a statement that needs a source and has none), notation (one thing written differently across nodes; a symbol without its name).',
  `5. Record with record_knowledge_check {path: <the graph>, run, findings: [...]} as you go (the person watches them arrive): each {kind, severity: major (the audience would learn something wrong, or a goal cannot be reached) | minor | nit, line: ONE short sentence, the gist (about 40 full-width characters), nodes: [the ids it is about], edge?: {source, target, relation}, detail (Markdown; formulas as \\(…\\), never Unicode), suggestion, ops: the patch_knowledge operations that would fix it when they can be written (addNode, setNode, renameId, addLink, setLink, removeLink … — MDP checks them; the person applies them with one click)}. At most ${MAX_FINDINGS} findings, the weightiest first.`,
  '6. End with overall {line: one sentence on the graph as a whole} and done: true.',
  'Do not change the graph during the check (no patch_knowledge) — the person decides. Write in the language of the graph.',
];
function instructionsOf(run, path, model) {
  return {
    procedure: PROCEDURE.join('\n'),
    graph: { path, label: model ? model.graph.label : '', nodes: run.nodes, edges: run.edges },
    ...(run.deck ? { deck: run.deck } : {}),
    ...(run.goals ? { goals: run.goals.map((g) => `#${g}`) } : {}),
  };
}

module.exports = {
  KEEP, MAX_FINDINGS, KINDS, SEVERITIES, STATUSES,
  graphHash, nodeHash, runsOf, findRun, putRun, removeRun, newRun, record, normalizeFinding, setStatus, applyFinding,
  metrics, view, summary, instructionsOf,
};

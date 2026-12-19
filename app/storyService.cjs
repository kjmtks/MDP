// The story's file side (2026-12-20): a deck's story lives IN the deck (`@story:` /
// `@beat:` / `@branch:`, app/story.cjs) and points into knowledge graphs, `.kg.json`
// files anywhere in the workspace (app/knowledge.cjs). This service reads the graphs a
// deck names, gives the view (the map, the route, the analysis), computes a deck edit
// (the caller applies it — the editor as one undo step, or the MCP bridge's
// writeDeckBack), edits a graph file (keeping its BOM and line endings; undo / redo by
// whole texts, never over a change made meanwhile), keeps the map's layout of the
// deck's own entries (`.ai.json` story.positions — inside the deck's records block),
// and moves a retired flow file (`<deck>.flow.md`) into the deck.
//
// One service for every caller — the desktop's IPC `storyCompute` (app/main.cjs), the
// web's POST /api/story (server.cjs) and the MCP tools (app/storyTools.cjs) — each
// passing its own file access (`io`): the renderer never parses a story or a graph.

const story = require('./story.cjs');
const kgLib = require('./knowledge.cjs');
const review = require('./review.cjs');

const BOM = '\uFEFF';
/** A lock key for a resolved target (app/mdplink.cjs resolve): its local path, or the
 *  SSH server and the path there. */
const targetKey = (t) => {
  if (!t) return '';
  if (t.abs) return `local:${t.abs}`;
  const c = t.cfg || {};
  return `${t.kind || 'ssh'}:${c.user || ''}@${c.host || ''}:${c.port || ''}${t.rpath || ''}`;
};
const aiPathFor = (deckPath) => `${String(deckPath).replace(/\.md$/i, '')}.ai.json`;

// One writer at a time per file, across every service of the process (the IPC, the
// web endpoint and the MCP bridge each make their own service).
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

const formatOf = (raw) => {
  const s = String(raw == null ? '' : raw);
  const bom = s.startsWith(BOM);
  const body = bom ? s.slice(1) : s;
  return { text: body.replace(/\r\n?/g, '\n'), bom, crlf: /\r\n/.test(body) };
};
const withFormat = (text, fmt) => (fmt && fmt.bom ? BOM : '') + (fmt && fmt.crlf ? String(text).replace(/\n/g, '\r\n') : String(text));
const lf = (s) => String(s == null ? '' : s).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

const pad = (n) => String(n).padStart(2, '0');
const stamp = () => { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };
const flat = (rel) => String(rel).replace(/[\\/]/g, '__');

const cleanRel = (p, what) => {
  const rel = String(p || '').replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!rel) throw new Error(`${what}: no path.`);
  if (/^\/|^[A-Za-z]:|^\/\/|(^|\/)\.\.(\/|$)|^[a-z]+:\/\//i.test(rel)) throw new Error(`${what}: "${rel}" must be workspace-relative, without "..".`);
  return rel;
};
const deckRel = (p) => {
  const rel = cleanRel(p, 'story');
  if (!/\.slide\.md$/i.test(rel)) throw new Error(`story: "${rel}" is not a deck (.slide.md).`);
  return rel;
};
const kgRel = (p) => {
  const rel = cleanRel(p, 'knowledge');
  if (!kgLib.KG_RE.test(rel)) throw new Error(`knowledge: "${rel}" is not a knowledge graph (.kg.json).`);
  return rel;
};

/**
 * io = {
 *   read(rel) → Promise<string>   (rejects when the file is not there)
 *   write(rel, text) → Promise    (UTF-8)
 *   key(rel) → string             (the lock key: the resolved path)
 *   remove?(rel) → Promise        (retiring a flow file)
 *   deckText?(deckPath) → Promise<string|null>  (the editor's text when the deck is open)
 * }
 */
function createStoryService(io) {
  const key = (rel) => (io.key ? io.key(rel) : rel);
  async function readFmt(rel) {
    try { return formatOf(await io.read(rel)); } catch { return null; }
  }
  /** The deck's text: the caller's (the editor's), else the open editor's, else the disk's. */
  async function deckTextOf(deckPath, given) {
    if (typeof given === 'string') return lf(given);
    if (io.deckText) { const t = await io.deckText(deckPath).catch(() => null); if (typeof t === 'string') return lf(t); }
    const f = await readFmt(deckPath);
    return f ? f.text : null;
  }
  const titleOf = (text) => ((/<!--\s*@title[:\s]\s*([\s\S]*?)\s*-->/.exec(String(text || '').split(/\n---[ \t]*\n/)[0] || '') || [])[1] || '').trim();

  /** The graphs the deck names, read (or taken from `known`: {path: text}). */
  async function readGraphs(deckPath, written, known = {}) {
    const out = [];
    const fresh = {};
    for (const w of written || []) {
      const p = story.resolveKgPath(deckPath, w);
      if (!p) { out.push({ written: w, path: '', ok: false, error: 'outside the workspace' }); continue; }
      if (!kgLib.KG_RE.test(p)) { out.push({ written: w, path: p, ok: false, error: 'not a .kg.json file' }); continue; }
      let text = typeof known[p] === 'string' ? known[p] : null;
      if (text == null) {
        const f = await readFmt(p);
        if (!f) { out.push({ written: w, path: p, ok: false, error: 'not found' }); continue; }
        text = f.text;
        fresh[p] = text;
      }
      const model = kgLib.parseKnowledge(text);
      out.push(model.ok ? { written: w, path: p, ok: true, model } : { written: w, path: p, ok: false, error: model.error || 'unreadable' });
    }
    return { kgs: out, fresh };
  }

  async function readAi(deckPath) {
    const f = await readFmt(aiPathFor(deckPath));
    if (!f) return {};
    try { const j = JSON.parse(f.text); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
  }
  async function positionsOf(deckPath) {
    const ai = await readAi(deckPath);
    const p = ai.story && ai.story.positions;
    return p && typeof p === 'object' ? p : {};
  }

  /** The retired flow file beside the deck, when the deck has no story yet. */
  async function legacyFlowOf(deckPath, model) {
    if (model.sheet || model.beats.length || model.branches.length) return null;
    const flowPath = review.flowPathFor(deckPath);
    const f = await readFmt(flowPath);
    if (!f || !f.text.trim()) return null;
    const steps = (f.text.match(/^#{2,3}[ \t]+\S/gm) || []).length;
    return { path: flowPath, steps, text: f.text };
  }

  const kgSummary = (k) => (k.ok
    ? { written: k.written, path: k.path, ok: true, label: k.model.graph.label || '', nodes: k.model.nodes.length, edges: k.model.edges.length, problems: k.model.problems }
    : { written: k.written, path: k.path, ok: false, error: k.error });

  /** The deck's story: the map (graph nodes and the deck's own entries, the route, the
   *  side paths), beats, branches, each slide's beat, the analysis — and the graphs read
   *  (`kgTexts`: the texts read now, for the caller to pass back as `known`). */
  async function view(deckPath0, opts = {}) {
    const deckPath = deckRel(deckPath0);
    const text = await deckTextOf(deckPath, opts.deckText);
    if (text == null) throw Object.assign(new Error(`No deck "${deckPath}".`), { status: 404 });
    const model = story.parseDeckStory(text);
    const written = model.knowledge ? model.knowledge.paths : [];
    const { kgs, fresh } = await readGraphs(deckPath, written, opts.known || {});
    const positions = opts.positions && typeof opts.positions === 'object' ? opts.positions : await positionsOf(deckPath);
    const legacy = opts.legacy === false ? null : await legacyFlowOf(deckPath, model);
    return {
      deck: deckPath,
      deckTitle: titleOf(text),
      view: story.storyView(text, kgs, positions),
      knowledge: kgs.map(kgSummary),
      kgTexts: fresh,
      positions,
      ...(legacy ? { legacyFlow: { path: legacy.path, steps: legacy.steps } } : {}),
    };
  }

  /** What the review's readiness check and the presenter need, without the map: the
   *  beats with their slides and question / insight / link, and the analysis's counts. */
  async function summary(deckPath0, opts = {}) {
    const deckPath = deckRel(deckPath0);
    const text = await deckTextOf(deckPath, opts.deckText);
    if (text == null) throw Object.assign(new Error(`No deck "${deckPath}".`), { status: 404 });
    const model = story.parseDeckStory(text);
    const { kgs, fresh } = await readGraphs(deckPath, model.knowledge ? model.knowledge.paths : [], opts.known || {});
    const a = story.analyzeStory(model, kgs, review.slideFacts(model.blocks.map((b) => b.text)));
    const legacy = opts.legacy === false ? null : await legacyFlowOf(deckPath, model);
    return {
      deck: deckPath,
      beats: story.presenterBeats(text),
      check: { beats: a.summary.beats, errors: a.summary.errors, warnings: a.summary.warnings, inNoBeat: a.summary.slidesInNoBeat, legacyFlow: !!legacy },
      kgTexts: fresh,
    };
  }

  /** A deck edit by operations — computed, not written: `{before, text, edit, created}`
   *  (edit = the smallest {from, to, insert} turning before into text). An `importFlow`
   *  op without `flowText` reads the deck's retired flow file. */
  async function apply(deckPath0, ops0, opts = {}) {
    const deckPath = deckRel(deckPath0);
    const before = await deckTextOf(deckPath, opts.deckText);
    if (before == null) throw Object.assign(new Error(`No deck "${deckPath}".`), { status: 404 });
    const list = Array.isArray(ops0) ? ops0 : (ops0 && typeof ops0 === 'object' ? [ops0] : []);
    if (!list.length) throw new Error('story: no operations.');
    const ops = [];
    for (const op of list) {
      if (op && op.op === 'importFlow' && typeof op.flowText !== 'string') {
        const f = await readFmt(review.flowPathFor(deckPath));
        if (!f) throw new Error(`No flow file "${review.flowPathFor(deckPath)}" to move into the deck.`);
        ops.push({ ...op, flowText: f.text });
      } else ops.push(op);
    }
    const r = story.applyStoryOps(before, ops);
    const out = { deck: deckPath, before, text: r.text, changed: r.text !== before, edit: story.diffEdit(before, r.text), created: r.created || [], ...(r.report ? { report: r.report } : {}) };
    if (opts.view !== false) {
      const model = story.parseDeckStory(r.text);
      const { kgs, fresh } = await readGraphs(deckPath, model.knowledge ? model.knowledge.paths : [], opts.known || {});
      out.view = story.storyView(r.text, kgs, opts.positions && typeof opts.positions === 'object' ? opts.positions : await positionsOf(deckPath));
      out.knowledge = kgs.map(kgSummary);
      out.kgTexts = fresh;
    }
    return out;
  }

  /** The retired flow file moved into `.mdp/mcp-backups/deleted/<time>/` (kept, not
   *  read again). Only when the deck on disk has a story — the flow is never lost. */
  async function retireFlow(deckPath0) {
    const deckPath = deckRel(deckPath0);
    const flowPath = review.flowPathFor(deckPath);
    const f = await readFmt(flowPath);
    if (!f) return { deck: deckPath, flow: flowPath, retired: false, note: 'No flow file.' };
    const disk = await readFmt(deckPath);
    const m = disk ? story.parseDeckStory(disk.text) : null;
    if (!m || !(m.sheet || m.beats.length || m.branches.length)) {
      throw new Error(`The deck "${deckPath}" on disk has no story yet — save it with its story first; "${flowPath}" is kept.`);
    }
    if (!io.remove) throw new Error('story: this caller cannot remove files.');
    const bak = `.mdp/mcp-backups/deleted/${stamp()}/${flat(flowPath)}`;
    return withLock(key(flowPath), async () => {
      const raw = await io.read(flowPath);
      await io.write(bak, String(raw));
      const kept = await readFmt(bak);
      if (!kept || kept.text !== formatOf(raw).text) throw new Error(`Could not keep a copy of "${flowPath}" in .mdp/mcp-backups — it was NOT removed.`);
      await io.remove(flowPath);
      return { deck: deckPath, flow: flowPath, retired: true, movedTo: bak };
    });
  }

  // ---- knowledge graphs

  async function kgView(path0, opts = {}) {
    const path = kgRel(path0);
    const f = typeof opts.text === 'string' ? formatOf(opts.text) : await readFmt(path);
    if (!f) return { path, exists: false };
    const model = kgLib.parseKnowledge(f.text);
    return { path, exists: true, text: f.text, view: kgLib.knowledgeView(model, path) };
  }

  /** Operations on a graph file (app/knowledge.cjs applyKnowledgeOps). `create` makes a
   *  missing file ({label, lang} for it); `expect` = the text it must still have. */
  async function kgApply(path0, ops0, opts = {}) {
    const path = kgRel(path0);
    const ops = Array.isArray(ops0) ? ops0 : (ops0 && typeof ops0 === 'object' ? [ops0] : []);
    return withLock(key(path), async () => {
      const fmt = await readFmt(path);
      if (!fmt && !opts.create) throw Object.assign(new Error(`No knowledge graph "${path}" — pass create: true to make it.`), { status: 404 });
      const before = fmt ? fmt.text : '';
      if (typeof opts.expect === 'string' && fmt && before !== lf(opts.expect)) {
        return { path, conflict: true, text: before, view: kgLib.knowledgeView(kgLib.parseKnowledge(before), path) };
      }
      let model;
      if (fmt) {
        model = kgLib.parseKnowledge(before);
        if (!model.ok) throw new Error(`"${path}" cannot be read (${model.error}) — fix it by hand (read_file / write_file); it was not changed.`);
      } else {
        model = kgLib.newKnowledge({ label: opts.label || '', ...(opts.lang ? { lang: opts.lang } : {}) });
      }
      const r = kgLib.applyKnowledgeOps(model, ops);
      const text = kgLib.serializeKnowledge(r.model);
      const changed = text !== before;
      if (changed) {
        if (opts.beforeWrite && fmt) await opts.beforeWrite(path);
        await io.write(path, withFormat(text, fmt || { bom: false, crlf: false }));
      }
      return { path, created: !fmt, before, text, changed, ids: r.created || [], renamed: r.renamed || [], view: kgLib.knowledgeView(r.model, path) };
    });
  }

  /** A whole text (undo / redo) — only while the file still reads `expect`. */
  async function kgWrite(path0, text0, expect) {
    const path = kgRel(path0);
    const text = lf(text0);
    const model = kgLib.parseKnowledge(text);
    if (!model.ok) throw new Error(`Not a knowledge graph: ${model.error}`);
    return withLock(key(path), async () => {
      const fmt = await readFmt(path);
      const cur = fmt ? fmt.text : '';
      if (typeof expect === 'string' && cur !== lf(expect)) return { path, conflict: true, text: cur, view: kgLib.knowledgeView(kgLib.parseKnowledge(cur), path) };
      if (text !== cur) await io.write(path, withFormat(text, fmt || { bom: false, crlf: false }));
      return { path, before: cur, text, changed: text !== cur, view: kgLib.knowledgeView(model, path) };
    });
  }

  /** The map's layout of the deck's own entries (`local:<name>` → {x, y}; null forgets
   *  one; `replace` = the given map is the whole layout) in `.ai.json` story.positions.
   *  Everything else of the record is kept. */
  async function setPositions(deckPath0, positions, replace = false) {
    const deckPath = deckRel(deckPath0);
    const aiPath = aiPathFor(deckPath);
    return withLock(key(aiPath), async () => {
      const fmt = await readFmt(aiPath);
      let ai = {};
      if (fmt) {
        try { ai = JSON.parse(fmt.text); } catch { throw new Error(`${aiPath} is not valid JSON — not overwritten.`); }
        if (!ai || typeof ai !== 'object' || Array.isArray(ai)) throw new Error(`${aiPath} is not a JSON object — not overwritten.`);
      }
      const storyRec = ai.story && typeof ai.story === 'object' ? ai.story : {};
      const cur = !replace && storyRec.positions && typeof storyRec.positions === 'object' ? { ...storyRec.positions } : {};
      for (const [id, p] of Object.entries(positions || {})) {
        if (p == null) { delete cur[id]; continue; }
        const x = Number(p.x); const y = Number(p.y);
        if (Number.isFinite(x) && Number.isFinite(y)) cur[id] = { x: Math.round(x), y: Math.round(y) };
      }
      const next = { version: 1, deck: deckPath, ...ai, story: { ...storyRec, positions: cur } };
      await io.write(aiPath, `${JSON.stringify(next, null, 2)}\n`);
      return { deck: deckPath, positions: cur };
    });
  }

  /** The one entry point of the IPC / the web endpoint. */
  async function compute(req) {
    const r = req || {};
    switch (r.fn) {
      case 'view': return view(r.deckPath, { deckText: r.deckText, known: r.known, positions: r.positions, legacy: r.legacy });
      case 'summary': return summary(r.deckPath, { deckText: r.deckText, known: r.known, legacy: r.legacy });
      case 'apply': return apply(r.deckPath, r.ops, { deckText: r.deckText, known: r.known, positions: r.positions });
      case 'retireFlow': return retireFlow(r.deckPath);
      case 'positions': return setPositions(r.deckPath, r.positions, !!r.replace);
      case 'kgView': return kgView(r.path);
      case 'kgApply': return kgApply(r.path, r.ops, { expect: r.expect, create: !!r.create, label: r.label, lang: r.lang });
      case 'kgWrite': return kgWrite(r.path, r.text, r.expect);
      case 'kgRelative': return { path: story.relativeKgPath(deckRel(r.deckPath), kgRel(r.path)) };
      default: throw new Error(`storyCompute: unknown fn "${r.fn}" — view, summary, apply, retireFlow, positions, kgView, kgApply, kgWrite, kgRelative.`);
    }
  }

  return { view, summary, apply, retireFlow, setPositions, positionsOf, readAi, kgView, kgApply, kgWrite, readGraphs, compute };
}

module.exports = { createStoryService, aiPathFor, formatOf, withFormat, targetKey, withLock };

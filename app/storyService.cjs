// The story's file side (2026-12-20): a deck's story lives IN the deck (`@story:` /
// `@beat:` / `@branch:`, app/story.cjs) and points into knowledge graphs, `.kg.json`
// files anywhere in the workspace (app/knowledge.cjs). This service reads the graphs a
// deck names, gives the view (the map, the route, the analysis), computes a deck edit
// (the caller applies it — the editor as one undo step, or the MCP bridge's
// writeDeckBack), edits a graph file (keeping its BOM and line endings; undo / redo by
// whole texts, never over a change made meanwhile), keeps the map's layout of the
// deck's own entries (`.ai.json` story.positions — inside the deck's records block),
// moves a retired flow file (`<deck>.flow.md`) into the deck, and keeps the KNOWLEDGE
// CHECKS a graph carries (app/knowledgeChecks.cjs — written into the graph file, under its
// lock, like any other change of it).
//
// One service for every caller — the desktop's IPC `storyCompute` (app/main.cjs), the
// web's POST /api/story (server.cjs) and the MCP tools (app/storyTools.cjs) — each
// passing its own file access (`io`): the renderer never parses a story or a graph.

const story = require('./story.cjs');
const kgLib = require('./knowledge.cjs');
const review = require('./review.cjs');
const storyChecks = require('./storyChecks.cjs');
const slideChecks = require('./slideChecks.cjs');
const knowledgeChecks = require('./knowledgeChecks.cjs');
const personaChecks = require('./personaChecks.cjs');
const strategy = require('./strategy.cjs');
const { flowStatus } = require('./storyFlow.cjs');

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
    const ai = await readAi(deckPath);
    const stored = ai.story && ai.story.positions && typeof ai.story.positions === 'object' ? ai.story.positions : {};
    const positions = opts.positions && typeof opts.positions === 'object' ? opts.positions : stored;
    const legacy = opts.legacy === false ? null : await legacyFlowOf(deckPath, model);
    const out = {
      deck: deckPath,
      deckTitle: titleOf(text),
      view: story.storyView(text, kgs, positions),
      knowledge: kgs.map(kgSummary),
      kgTexts: fresh,
      positions,
      ...(legacy ? { legacyFlow: { path: legacy.path, steps: legacy.steps } } : {}),
    };
    // the checks that bear on the story (the newest of each kind, placed in the deck — or the
    // graph — as it is now) and where the deck stands on the author's four steps (app/storyFlow.cjs)
    out.knowledgeChecks = kgs.filter((k) => k.ok && k.model).map((k) => {
      const kr = knowledgeChecks.runsOf(k.model);
      return { path: k.path, written: k.written, label: k.model.graph.label || '', runs: kr.map(knowledgeChecks.summary), check: kr[0] ? knowledgeChecks.view(kr[0], k.model) : null };
    });
    const lastStory = storyChecks.runsOf(ai)[0] || null;
    const lastSlides = slideChecks.runsOf(ai)[0] || null;
    const pc = personaChecks.checksOf(ai);
    const stc = lastStory ? storyChecks.view(lastStory, text) : null;
    const sc = lastSlides ? slideChecks.view(lastSlides, text) : null;
    const aud = pc.audience[0] ? personaChecks.view(pc.audience[0], text) : null;
    const pres = pc.presenter[0] ? personaChecks.view(pc.presenter[0], text) : null;
    const runs = strategy.runsOf(ai);
    out.storyCheck = stc;
    out.slideCheck = sc;
    // per slide (as it is now) who falls short in the newest audience check — the strip and a beat show it
    out.audienceShort = aud ? aud.metrics.perSlide.filter((x) => x.short.length).map((x) => {
      const l = aud.located.find((y) => y.slide === x.slide);
      return l && l.now ? { slide: l.now, short: x.short, ...(l.changed ? { changed: true } : {}) } : null;
    }).filter(Boolean) : [];
    out.flow = flowStatus({ view: out, knowledgeChecks: out.knowledgeChecks, storyCheck: stc, slideCheck: sc, audience: aud, presenter: pres, strategy: runs[0] ? strategy.runSummary(runs[0]) : null });
    return out;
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
    const out = { deck: deckPath, before, text: r.text, changed: r.text !== before, edit: story.diffEdit(before, r.text), created: r.created || [], ...(r.report ? { report: r.report } : {}), ...(r.written ? { written: r.written } : {}) };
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

  // ---- knowledge checks: kept in the graph file (graph.metadata.checks), written under its
  // lock with the file's BOM / line endings, like any change of the graph

  /** The graph read for a check (refused when it cannot be read: it is never written over). */
  async function kgForCheck(path) {
    const fmt = await readFmt(path);
    if (!fmt) throw Object.assign(new Error(`No knowledge graph "${path}".`), { status: 404 });
    const model = kgLib.parseKnowledge(fmt.text);
    if (!model.ok) throw new Error(`"${path}" cannot be read (${model.error}) — fix it by hand first; it was not changed.`);
    return { fmt, model };
  }
  async function kgPut(path, fmt, model, beforeWrite) {
    const text = kgLib.serializeKnowledge(model);
    if (text !== fmt.text) {
      if (beforeWrite) await beforeWrite(path);
      await io.write(path, withFormat(text, fmt));
    }
    return text;
  }
  const runOfKg = (model, path, id) => {
    const run = knowledgeChecks.findRun(model, String(id || ''));
    if (!run) throw Object.assign(new Error(`No knowledge check "${id}" in ${path} (get_knowledge_checks lists them).`), { status: 404 });
    return run;
  };

  /** A new knowledge check of one graph: the run (written into the graph) and the procedure.
   *  `deck` / `goals` = the deck it was started from. */
  async function kgCheckStart(path0, opts = {}) {
    const path = kgRel(path0);
    return withLock(key(path), async () => {
      const { fmt, model } = await kgForCheck(path);
      const run = knowledgeChecks.newRun({ path, model, by: opts.by, job: opts.job, lang: opts.lang, deck: opts.deck, goals: opts.goals });
      knowledgeChecks.putRun(model, run);
      await kgPut(path, fmt, model);
      return { path, run: knowledgeChecks.summary(run), ...knowledgeChecks.instructionsOf(run, path, model) };
    });
  }
  /** Results of a knowledge check (findings, decisions, overall, done) and, with `apply`
   *  (finding numbers), their operations applied to the graph — one write. */
  async function kgCheckRecord(path0, runId, input = {}, opts = {}) {
    const path = kgRel(path0);
    return withLock(key(path), async () => {
      const g = await kgForCheck(path);
      const { fmt } = g;
      let { model } = g;
      const run = runOfKg(model, path, runId);
      const r = knowledgeChecks.record(run, input, model);
      const applied = [];
      const failed = [];
      const created = [];
      const renamed = [];
      for (const i of Array.isArray(input.apply) ? input.apply : (input.apply != null ? [input.apply] : [])) {
        try {
          const a = knowledgeChecks.applyFinding(model, run.id, i, opts.by);
          model = a.model;
          applied.push(Number(i));
          created.push(...a.created);
          renamed.push(...a.renamed);
        } catch (e) { failed.push(`finding ${i}: ${e.message}`); }
      }
      await kgPut(path, fmt, model, applied.length ? opts.beforeWrite : null);
      const now = knowledgeChecks.findRun(model, run.id);
      return {
        path, run: run.id, ...r, ...(applied.length ? { applied } : {}), ...(failed.length ? { applyFailed: failed } : {}),
        ...(created.length ? { created } : {}), ...(renamed.length ? { renamed } : {}),
        metrics: knowledgeChecks.summary(now).metrics,
      };
    });
  }
  /** The person's (or an AI's) decision on one finding: open | dismissed | applied. */
  async function kgCheckDecide(path0, runId, i, status, note, by) {
    const path = kgRel(path0);
    return withLock(key(path), async () => {
      const { fmt, model } = await kgForCheck(path);
      const run = runOfKg(model, path, runId);
      const before = fmt.text;
      const r = knowledgeChecks.record(run, { decisions: [{ finding: i, status, note, by }] }, model);
      if (r.errors) throw new Error(r.errors.join(' '));
      const text = await kgPut(path, fmt, model);
      return { path, before, text, changed: text !== before, view: kgLib.knowledgeView(model, path), check: knowledgeChecks.view(run, model) };
    });
  }
  /** A finding's operations applied to the graph, the finding marked applied — one change
   *  the panel's undo takes back whole (the text before and after, like a graph edit). */
  async function kgCheckApply(path0, runId, i, by, beforeWrite) {
    const path = kgRel(path0);
    return withLock(key(path), async () => {
      const { fmt, model } = await kgForCheck(path);
      runOfKg(model, path, runId);
      const a = knowledgeChecks.applyFinding(model, runId, i, by);
      const before = fmt.text;
      const text = await kgPut(path, fmt, a.model, beforeWrite);
      return { path, before, text, changed: text !== before, ids: a.created, renamed: a.renamed, view: kgLib.knowledgeView(a.model, path), check: knowledgeChecks.view(a.run, a.model) };
    });
  }
  async function kgCheckRemove(path0, runId) {
    const path = kgRel(path0);
    return withLock(key(path), async () => {
      const { fmt, model } = await kgForCheck(path);
      const removed = knowledgeChecks.removeRun(model, String(runId || ''));
      if (removed) await kgPut(path, fmt, model);
      return { path, removed };
    });
  }
  /** A graph's knowledge checks: the runs (newest first) and one in full (`run`, else the newest). */
  async function kgChecks(path0, runId) {
    const path = kgRel(path0);
    const { model } = await kgForCheck(path);
    const runs = knowledgeChecks.runsOf(model);
    const one = runId ? runOfKg(model, path, runId) : runs[0] || null;
    return { path, label: model.graph.label || '', runs: runs.map(knowledgeChecks.summary), check: one ? knowledgeChecks.view(one, model) : null };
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
      case 'kgChecks': return kgChecks(r.path, r.run);
      case 'kgCheckDecide': return kgCheckDecide(r.path, r.run, r.finding, r.status, r.note, 'person');
      case 'kgCheckApply': return kgCheckApply(r.path, r.run, r.finding, 'person');
      case 'kgCheckRemove': return kgCheckRemove(r.path, r.run);
      default: throw new Error(`storyCompute: unknown fn "${r.fn}" — view, summary, apply, retireFlow, positions, kgView, kgApply, kgWrite, kgRelative, kgChecks, kgCheckDecide, kgCheckApply, kgCheckRemove.`);
    }
  }

  return {
    view, summary, apply, retireFlow, setPositions, positionsOf, readAi, kgView, kgApply, kgWrite, readGraphs, compute,
    kgCheckStart, kgCheckRecord, kgCheckDecide, kgCheckApply, kgCheckRemove, kgChecks,
  };
}

module.exports = { createStoryService, aiPathFor, formatOf, withFormat, targetKey, withLock };

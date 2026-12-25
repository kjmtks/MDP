// The story's file side (2026-12-20): a deck's story lives IN the deck (`@story:` /
// `@step:` / `@branch:`, app/story.cjs) and points into knowledge graphs, `.kg.json`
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
const tagChecks = require('./tagChecks.cjs');
const planChecks = require('./planChecks.cjs');
const knowledgeChecks = require('./knowledgeChecks.cjs');
const personaChecks = require('./personaChecks.cjs');
const strategy = require('./strategy.cjs');
const { flowStatus } = require('./storyFlow.cjs');
const kgSeen = require('./kgSeen.cjs');
const linkOffer = require('./linkOffer.cjs');

const BOM = '\uFEFF';
/** A lock key for a resolved target (app/mdplink.cjs resolve): its local path, or the
 *  SSH server and the path there. */
const targetKey = (t) => {
  if (!t) return '';
  if (t.kind === 'git') {           // a git link's file (read only): the link file and the path in it
    const f = t.file || {};
    return `git:${f.abs || `${(f.cfg || {}).host || ''}${f.rpath || ''}`}${t.rpath || ''}`;
  }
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
  return { text: body.replace(/\r\n?/g, '\n'), bom, crlf: /\r\n/.test(body), raw: s };
};
const withFormat = (text, fmt) => (fmt && fmt.bom ? BOM : '') + (fmt && fmt.crlf ? String(text).replace(/\n/g, '\r\n') : String(text));
const lf = (s) => String(s == null ? '' : s).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

const pad = (n) => String(n).padStart(2, '0');
const stamp = () => { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };
const flat = (rel) => String(rel).replace(/[\\/]/g, '__');

// the decks before a deck (earlierOf): at most the nearest EARLIER_MAX are read; a folder's
// listing and a deck's text are kept a while (a deck behind an SSH link is read over the
// network) — a text by its size and time where the listing gives them, else EARLIER_TTL
const EARLIER_MAX = 40;
const EARLIER_TTL = 60 * 1000;
const earlierLists = new Map();
const earlierDecksCache = new Map();
const keep = (map, k, v, max = 400) => {
  map.delete(k);
  map.set(k, v);
  while (map.size > max) map.delete(map.keys().next().value);
};
const DECK_FILE_RE = /\.slide\.md$/i;
// 第2回 before 第10回, 02 before 10: numbers read as numbers
const nameOrder = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });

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
 *   readOnly?(rel) → Promise<string|null>  (why a file cannot be written — a git link's — else null)
 *   inGit?(rel) → Promise<string|null>     (the git repository a file is kept in, else null)
 *   webUrl?(rel) → Promise<string|null>    (the page of a graph read through a git link, on its host)
 *   checksPlace?(rel) → Promise<{side, repo} | {refuse, repo} | null>  (where the knowledge checks of
 *                                          a graph kept in git are kept: outside its repository —
 *                                          a check is not knowledge and stays out of its history)
 * }
 *
 * A knowledge graph is written in the canonical layout (no BOM, LF — the portal's bytes), whatever
 * the file had; every other file keeps its BOM and line endings.
 */
function createStoryService(io) {
  const key = (rel) => (io.key ? io.key(rel) : rel);
  const readOnlyOf = async (rel) => { if (!io.readOnly) return null; try { return (await io.readOnly(rel)) || null; } catch { return null; } };
  const inGitOf = async (rel) => { if (!io.inGit) return null; try { return (await io.inGit(rel)) || null; } catch { return null; } };
  const webOf = async (rel) => { if (!io.webUrl) return null; try { return (await io.webUrl(rel)) || null; } catch { return null; } };
  // a place that cannot be told is no place: never the graph itself, which may be in a repository
  const checksPlaceOf = async (rel) => {
    if (!io.checksPlace) return null;
    try { return (await io.checksPlace(rel)) || null; } catch (e) { return { refuse: `MDP cannot tell where to keep them (${e.message || e})` }; }
  };
  // the commit a graph read through a git link is read from now ({commit, short}), else null
  const gitCommitOf = async (rel) => { if (!io.gitCommit) return null; try { return (await io.gitCommit(rel)) || null; } catch { return null; } };
  /** What is said about where a graph is kept: read only (and its page on its host), or in git. */
  async function placeOf(rel) {
    const ro = await readOnlyOf(rel);
    if (ro) {
      const web = await webOf(rel);
      return { readOnly: ro, ...(web ? { web } : {}) };
    }
    const git = await inGitOf(rel);
    return git ? { inGit: git } : {};
  }
  /** Refuses a write to a graph that cannot be written (a git link's: read only). */
  async function writable(path) {
    const why = await readOnlyOf(path);
    if (why) throw Object.assign(new Error(`"${path}" is read only — ${why}. To change it, edit a clone of the repository and push it with your git tool (the link then shows the new commit).`), { status: 403, code: 'READ_ONLY' });
  }
  /** Where a graph's knowledge checks are kept: in the graph (null), or — a graph kept in git, read
   *  through a git link or a file of a clone — in a file of their own outside the repository
   *  ({side, repo}; the author's rule, spec §4.3: a check is not knowledge and does not go into
   *  the history). Refused when the graph is in git and no such place is found, or when its
   *  checks are kept in it and it cannot be written. */
  async function checkable(path) {
    const place = await checksPlaceOf(path);
    if (place && place.side) return place;
    if (place && place.refuse) {
      throw Object.assign(new Error(`"${path}" is kept in git${place.repo ? ` (${place.repo})` : ''} and MDP has no place outside the repository for its knowledge checks: ${place.refuse}. A check is not knowledge and is never written into a repository.`), { status: 409, code: 'IN_GIT' });
    }
    await writable(path);
    return null;
  }
  /** A finding's operations change the graph itself: refused for a graph read only here (a git
   *  link's — the change is made in a clone of its repository and pushed). */
  async function appliable(path) {
    const why = await readOnlyOf(path);
    if (why) throw Object.assign(new Error(`"${path}" is read only — ${why}. A finding's operations cannot be applied here: make the change in a clone of the repository and push it (or mark the finding applied once the new commit has it).`), { status: 403, code: 'READ_ONLY' });
  }

  // ---- the knowledge checks of a graph kept in git: a JSON file of their own outside the
  // repository (kgChecksPlace) — {version, graph, repo, checks: [runs, newest first]} —, put into
  // the model in place of the graph's own while a check is read or changed, and taken out again
  // before the graph itself is written (the graph's own `checks`, if any, kept as they are).
  const isPlainObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  async function readSideRuns(place) {
    const f = await readFmt(place.side);
    if (!f || !f.text.trim()) return { runs: [], text: f ? f.text : null };
    let j;
    try { j = JSON.parse(f.text); } catch { throw new Error(`${place.side} (the knowledge checks MDP keeps for a graph kept in git) is not valid JSON — fix or remove it; it was not overwritten.`); }
    return { runs: isPlainObj(j) && Array.isArray(j.checks) ? j.checks : [], text: f.text };
  }
  async function writeSideRuns(place, graphPath, runs, before) {
    if (!runs.length) {
      if (before != null && io.remove) { await io.remove(place.side); return; }
      if (before == null) return;
    }
    const text = `${JSON.stringify({
      version: 1, graph: graphPath, ...(place.repo ? { repo: place.repo } : {}),
      note: 'The knowledge checks MDP keeps for a graph kept in git, outside its repository: a check is not knowledge.',
      checks: runs,
    }, null, 2)}\n`;
    if (text !== before) await io.write(place.side, text);
  }
  /** The side runs put into the model in place of its own; → what to put back (own). */
  function injectRuns(model, runs) {
    const meta = isPlainObj(model.graph.metaExtra) ? model.graph.metaExtra : {};
    const own = Object.prototype.hasOwnProperty.call(meta, 'checks') ? meta.checks : undefined;
    model.graph.metaExtra = { ...meta, checks: runs };
    return own;
  }
  /** The runs taken out of the model (the graph's own `checks` put back). */
  function extractRuns(model, own) {
    const meta = isPlainObj(model.graph.metaExtra) ? model.graph.metaExtra : {};
    const runs = Array.isArray(meta.checks) ? meta.checks : [];
    const rest = { ...meta };
    if (own === undefined) delete rest.checks; else rest.checks = own;
    model.graph.metaExtra = rest;
    return runs;
  }
  /** The knowledge-check runs of a graph read for a view (a graph kept in git: its side file's). */
  async function runsFor(k) {
    if (!k.checksPlace || !k.checksPlace.side) return knowledgeChecks.runsOf(k.model);
    try {
      const { runs } = await readSideRuns(k.checksPlace);
      return knowledgeChecks.runsOf({ graph: { metaExtra: { checks: runs } } });
    } catch { return []; }
  }
  /** What the views say about where a graph's checks are kept. */
  const checksMarks = (k) => (k.checksPlace && k.checksPlace.side ? { checksAt: k.checksPlace.side }
    : (k.checksPlace && k.checksPlace.refuse ? { noChecks: k.checksPlace.refuse } : {}));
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
        text = f.raw;
        fresh[p] = text;
      }
      const model = kgLib.parseKnowledge(text);
      const marks = await placeOf(p);
      const checksPlace = await checksPlaceOf(p);
      out.push(model.ok ? { written: w, path: p, ok: true, model, ...marks, ...(checksPlace ? { checksPlace } : {}) } : { written: w, path: p, ok: false, error: model.error || 'unreadable', ...marks });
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
    if (model.sheet || model.marks.length || model.branches.length) return null;
    const flowPath = review.flowPathFor(deckPath);
    const f = await readFmt(flowPath);
    if (!f || !f.text.trim()) return null;
    const steps = (f.text.match(/^#{2,3}[ \t]+\S/gm) || []).length;
    return { path: flowPath, steps, text: f.text };
  }

  const kgSummary = (k) => (k.ok
    ? {
      written: k.written, path: k.path, ok: true, label: k.model.graph.label || '', nodes: k.model.nodes.length, edges: k.model.edges.length,
      levels: k.model.nodes.reduce((m, n) => Math.max(m, n.level || 1), 1), problems: k.model.problems,
      // the graph's start view (the portal opens it so): the map starts at its level
      startView: (() => { const v = k.model.views.find((x) => x.name === k.model.view); return v ? { name: v.name, level: v.level == null ? null : v.level, open: v.open || [] } : null; })(),
      ...(k.readOnly ? { readOnly: k.readOnly } : {}), ...(k.inGit ? { inGit: k.inGit } : {}), ...(k.web ? { web: k.web } : {}), ...checksMarks(k),
    }
    : { written: k.written, path: k.path, ok: false, error: k.error, ...(k.readOnly ? { readOnly: k.readOnly } : {}), ...(k.web ? { web: k.web } : {}) });

  // ---- the decks before this one (2026-12-25, the author: whether a persona knows a node
  // depends on what the lectures BEFORE this slide taught): the decks of the same folder that
  // come before this one in the folder's order (numbers read as numbers) and name one of its
  // graphs — what each did with each node. Read for the tags' findings and the checks.

  /** A folder's entries, kept EARLIER_TTL (a deck behind an SSH link is listed over the network). */
  async function listOf(dir) {
    let lkey = null;
    try { lkey = key(dir); } catch { lkey = null; }
    const hit = lkey && earlierLists.get(lkey);
    if (hit && Date.now() - hit.at < EARLIER_TTL) return hit.entries;
    const entries = await io.list(dir);
    if (lkey) keep(earlierLists, lkey, { at: Date.now(), entries: Array.isArray(entries) ? entries : [] });
    return Array.isArray(entries) ? entries : [];
  }

  /** What one earlier deck did with the nodes: {title, graphs: [paths], nodes: {key: [how]}},
   *  its refs resolved through `idx` (this deck's graphs: an old id is found by its new one). */
  async function earlierDeckOf(path, entry, idx) {
    let dkey = null;
    try { dkey = key(path); } catch { dkey = null; }
    const sig = entry && (entry.size != null || entry.mtime != null) ? `${entry.size}:${entry.mtime}` : '';
    const hit = dkey && earlierDecksCache.get(dkey);
    let parsed = hit && ((sig && hit.sig === sig) || (!sig && Date.now() - hit.at < EARLIER_TTL)) ? hit.parsed : null;
    if (!parsed) {
      const f = await readFmt(path);
      if (!f) return null;
      parsed = { text: f.text, title: titleOf(f.text) };
      if (dkey) keep(earlierDecksCache, dkey, { sig, at: Date.now(), parsed });
    }
    const m = story.parseDeckStory(parsed.text);
    const graphs = (m.knowledge ? m.knowledge.paths : []).map((w) => story.resolveKgPath(path, w)).filter(Boolean);
    story.resolveAliases(m, idx);
    const nodes = {};
    const put = (e, how) => {
      if (!e || !e.ref) return;
      const k = `#${e.ref}`;
      if (!nodes[k]) nodes[k] = [];
      if (!nodes[k].includes(how)) nodes[k].push(how);
    };
    if (!m.noRoute) for (const s of m.steps) { put(s.entry, 'step'); for (const p of s.sidePaths) p.path.forEach((e) => put(e, 'side')); }
    for (const k of m.tags.kinds) if (k.builtin) k.entries.forEach((e) => put(e, k.builtin));
    for (const x of m.branches) x.knowledge.forEach((e) => put(e, 'branch'));
    return { title: parsed.title, graphs, nodes };
  }

  /** `context.earlier` for storyView / analyzeStory — null when it cannot be told (no listing
   *  here, the folder unreadable, the deck names no graph). */
  async function earlierOf(deckPath, kgs) {
    if (!io.list) return null;
    const mine = new Set((kgs || []).filter((k) => k && k.ok && k.path).map((k) => k.path));
    if (!mine.size) return null;
    const cut = deckPath.lastIndexOf('/');
    const dir = cut >= 0 ? deckPath.slice(0, cut) : '';
    const name = deckPath.slice(cut + 1);
    let entries;
    try { entries = await listOf(dir); } catch { return null; }
    const before = entries.filter((e) => e && !e.isDir && DECK_FILE_RE.test(e.name) && e.name !== name && nameOrder.compare(e.name, name) < 0)
      .sort((a, b) => nameOrder.compare(a.name, b.name));
    const out = { decks: [], nodes: {} };
    if (!before.length) return { ...out, note: 'No deck comes before this one in its folder.' };
    const taken = before.slice(-EARLIER_MAX);
    const idx = story.kgIndex(kgs);
    let other = 0;
    let unread = 0;
    for (const e of taken) {
      const p = dir ? `${dir}/${e.name}` : e.name;
      let d = null;
      try { d = await earlierDeckOf(p, e, idx); } catch { d = null; }
      if (!d) { unread++; continue; }
      if (!d.graphs.some((g) => mine.has(g))) { other++; continue; }
      const i = out.decks.length;
      out.decks.push({ path: p, title: d.title || e.name.replace(DECK_FILE_RE, '') });
      for (const [k, how] of Object.entries(d.nodes)) {
        if (!out.nodes[k]) out.nodes[k] = [];
        out.nodes[k].push({ deck: i, how });
      }
    }
    const notes = [];
    if (before.length > taken.length) notes.push(`only the ${taken.length} nearest of the ${before.length} decks before this one were read`);
    if (other) notes.push(`${other} deck${other > 1 ? 's' : ''} before this one name${other > 1 ? '' : 's'} none of its knowledge graphs: what ${other > 1 ? 'they' : 'it'} covered is not known here`);
    if (unread) notes.push(`${unread} deck${unread > 1 ? 's' : ''} before this one could not be read`);
    return notes.length ? { ...out, note: `${notes.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) } : out;
  }

  /** The deck's story: the map (graph nodes and the deck's own entries, the route, the
   *  side paths), steps, branches, each slide's step, the analysis — and the graphs read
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
    const earlier = opts.earlier === false ? null : await earlierOf(deckPath, kgs);
    const out = {
      deck: deckPath,
      deckTitle: titleOf(text),
      view: story.storyView(text, kgs, positions, earlier ? { earlier } : {}),
      knowledge: kgs.map(kgSummary),
      kgTexts: fresh,
      positions,
      ...(legacy ? { legacyFlow: { path: legacy.path, steps: legacy.steps } } : {}),
    };
    // the checks that bear on the story (the newest of each kind, placed in the deck — or the
    // graph — as it is now) and where the deck stands on the author's four steps (app/storyFlow.cjs)
    out.knowledgeChecks = [];
    for (const k of kgs.filter((x) => x.ok && x.model)) {
      const kr = await runsFor(k);
      out.knowledgeChecks.push({
        path: k.path, written: k.written, label: k.model.graph.label || '', runs: kr.map(knowledgeChecks.summary), check: kr[0] ? knowledgeChecks.view(kr[0], k.model) : null,
        // a graph kept in git: its checks are kept outside the repository (checksAt), or nowhere (noChecks)
        ...(k.readOnly ? { readOnly: k.readOnly } : {}), ...(k.web ? { web: k.web } : {}), ...checksMarks(k),
      });
    }
    const lastStory = storyChecks.runsOf(ai)[0] || null;
    const lastSlides = slideChecks.runsOf(ai)[0] || null;
    const lastTags = tagChecks.runsOf(ai)[0] || null;
    const lastPlan = planChecks.runsOf(ai)[0] || null;
    const tgc = lastTags ? tagChecks.view(lastTags, text) : null;
    const plc = lastPlan ? planChecks.view(lastPlan, text) : null;
    const pc = personaChecks.checksOf(ai);
    const stc = lastStory ? storyChecks.view(lastStory, text) : null;
    const sc = lastSlides ? slideChecks.view(lastSlides, text) : null;
    const aud = pc.audience[0] ? personaChecks.view(pc.audience[0], text) : null;
    const pres = pc.presenter[0] ? personaChecks.view(pc.presenter[0], text) : null;
    const runs = strategy.runsOf(ai);
    out.storyCheck = stc;
    out.slideCheck = sc;
    out.tagCheck = tgc;
    out.planCheck = plc;
    // per slide (as it is now) who falls short in the newest audience check — the strip and a step show it
    out.audienceShort = aud ? aud.metrics.perSlide.filter((x) => x.short.length).map((x) => {
      const l = aud.located.find((y) => y.slide === x.slide);
      return l && l.now ? { slide: l.now, short: x.short, ...(l.changed ? { changed: true } : {}) } : null;
    }).filter(Boolean) : [];
    out.flow = flowStatus({ view: out, knowledgeChecks: out.knowledgeChecks, tagCheck: tgc, storyCheck: stc, planCheck: plc, slideCheck: sc, audience: aud, presenter: pres, strategy: runs[0] ? strategy.runSummary(runs[0]) : null });
    out.kgChanges = await seenChanges(deckPath, model, kgs, fresh, ai);
    return out;
  }

  // ---- what changed in a graph read through a git link since the deck last saw it (spec §5.3)

  /** The story's nodes that changed in each graph at a newer commit than the deck last saw
   *  (app/kgSeen.cjs). Records quietly what needs no word: a first sight, nodes the story names
   *  anew at the same commit, a newer commit where nothing the story names changed — only for a
   *  graph read now (a text the caller passed back may be older than the commit). */
  async function seenChanges(deckPath, model, kgs, fresh, ai) {
    const out = [];
    const refs = kgSeen.refsOfStory(model);
    const found = new Set([...refs].filter((r) => kgs.some((k) => k.ok && k.model && kgLib.resolveRef(k.model, r))));
    const seenAll = ai.story && ai.story.kgSeen && typeof ai.story.kgSeen === 'object' && !Array.isArray(ai.story.kgSeen) ? ai.story.kgSeen : {};
    const updates = {};
    for (const k of kgs) {
      if (!k.ok || !k.model) continue;
      const now = await gitCommitOf(k.path);
      if (!now) continue;
      const seen = seenAll[k.path];
      const r = kgSeen.compare(seen, k.model, refs, now, { found });
      if (r.changes) {
        out.push({
          path: k.path, written: k.written, label: k.model.graph.label || '',
          seen: { commit: seen.commit, ...(seen.short ? { short: seen.short } : {}), ...(seen.at ? { at: seen.at } : {}) },
          now: { commit: now.commit, ...(now.short ? { short: now.short } : {}) },
          changes: r.changes, ...(k.web ? { web: k.web } : {}),
        });
      }
      if (r.record && fresh[k.path] != null) updates[k.path] = r.record;
    }
    if (Object.keys(updates).length) { try { await recordSeen(deckPath, updates); } catch { /* a place that keeps no records */ } }
    return out;
  }

  /** Write what was seen of graphs (path → record) into the deck's records; false when the
   *  deck keeps none (a read-only place, a records file that cannot be read). */
  async function recordSeen(deckPath, updates) {
    const aiPath = aiPathFor(deckPath);
    if (await readOnlyOf(aiPath)) return false;
    return withLock(key(aiPath), async () => {
      const fmt = await readFmt(aiPath);
      let ai = {};
      if (fmt) {
        try { ai = JSON.parse(fmt.text); } catch { return false; }
        if (!ai || typeof ai !== 'object' || Array.isArray(ai)) return false;
      }
      const storyRec = ai.story && typeof ai.story === 'object' ? ai.story : {};
      const seen = storyRec.kgSeen && typeof storyRec.kgSeen === 'object' && !Array.isArray(storyRec.kgSeen) ? { ...storyRec.kgSeen } : {};
      for (const [p, r] of Object.entries(updates)) seen[p] = r;
      const next = { version: 1, deck: deckPath, ...ai, story: { ...storyRec, kgSeen: seen } };
      await io.write(aiPath, `${JSON.stringify(next, null, 2)}\n`);
      return true;
    });
  }

  /** 「確認した」: what the story names in the graph (every graph of the deck read through a git
   *  link, without `path`) recorded at the commit it is read from now. */
  async function kgSeenConfirm(deckPath0, path0, opts = {}) {
    const deckPath = deckRel(deckPath0);
    const text = await deckTextOf(deckPath, opts.deckText);
    if (text == null) throw Object.assign(new Error(`No deck "${deckPath}".`), { status: 404 });
    const model = story.parseDeckStory(text);
    const { kgs } = await readGraphs(deckPath, model.knowledge ? model.knowledge.paths : []);
    const refs = kgSeen.refsOfStory(model);
    const want = path0 ? kgRel(path0) : null;
    const updates = {};
    for (const k of kgs) {
      if (!k.ok || !k.model || (want && k.path !== want)) continue;
      const now = await gitCommitOf(k.path);
      if (now) updates[k.path] = kgSeen.recordOf(k.model, refs, now);
    }
    if (!Object.keys(updates).length) {
      throw Object.assign(new Error(want ? `"${want}" is not a knowledge graph of this deck read through a git link.` : 'This deck names no knowledge graph read through a git link.'), { status: 404 });
    }
    if (!(await recordSeen(deckPath, updates))) {
      throw Object.assign(new Error(`The deck's records cannot be written ("${deckPath}" is in a read-only place, or its records cannot be read).`), { status: 409 });
    }
    return { deck: deckPath, confirmed: Object.entries(updates).map(([p, r]) => ({ path: p, commit: r.commit, ...(r.short ? { short: r.short } : {}), nodes: Object.keys(r.nodes).length })) };
  }

  /** What the review's readiness check and the presenter need, without the map: the
   *  steps with their slides and nodes, and the analysis's counts. */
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
      steps: story.presenterSteps(text, kgs),
      check: { steps: a.summary.steps, errors: a.summary.errors, warnings: a.summary.warnings, inNoStep: a.summary.slidesInNoStep, ...(a.summary.oldBeats ? { oldBeats: a.summary.oldBeats } : {}), legacyFlow: !!legacy, ...(a.summary.tagged ? { tagged: a.summary.tagged } : {}), ...(a.summary.noRoute ? { noRoute: true } : {}) },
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
      const earlier = opts.earlier === false ? null : await earlierOf(deckPath, kgs);
      out.view = story.storyView(r.text, kgs, opts.positions && typeof opts.positions === 'object' ? opts.positions : await positionsOf(deckPath), earlier ? { earlier } : {});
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
    if (!m || !(m.sheet || m.marks.length || m.branches.length)) {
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

  /** The knowledge graphs inside the git links a deck's folders can see (2026-12-25, the
   *  author: どの知識グラフを使うかを UI で選んでデッキに書き込む): the links at the workspace
   *  root, directly in each `.mdp` of `dirs` and in each such `.mdp`'s folder (app/linkOffer.cjs)
   *  — the file tree lists a link's contents only once it is opened, so the Story panel's
   *  Attach asks here. → {libraries: [{link, name, place, files: [workspace paths], web?,
   *  truncated?} | {link, name, place, error}]} — a link without a graph is left out. */
  async function kgOffer(dirs) {
    if (!io.list) return { libraries: [] };
    const list = (rel) => io.list(rel);
    const links = await linkOffer.gitLinksIn(linkOffer.linkPlaces(Array.isArray(dirs) ? dirs : []), list);
    const libraries = [];
    for (const l of links) {
      let found;
      try { found = await linkOffer.filesUnder(l.path, list, /\.kg\.json$/i); }
      catch (e) { libraries.push({ link: l.path, name: l.name, place: l.place, error: String((e && e.message) || e).slice(0, 300) }); continue; }
      if (!found.files.length) continue;
      const web = await webOf(l.path);
      libraries.push({ link: l.path, name: l.name, place: l.place, files: found.files, ...(web ? { web } : {}), ...(found.truncated ? { truncated: true } : {}) });
    }
    return { libraries };
  }

  async function kgView(path0, opts = {}) {
    const path = kgRel(path0);
    const f = typeof opts.text === 'string' ? formatOf(opts.text) : await readFmt(path);
    if (!f) return { path, exists: false };
    const model = kgLib.parseKnowledge(f.raw);
    return { path, exists: true, text: f.text, view: kgLib.knowledgeView(model, path, await placeOf(path)) };
  }

  /** Operations on a graph file (app/knowledge.cjs applyKnowledgeOps). `create` makes a
   *  missing file ({label, lang} for it); `expect` = the text it must still have. */
  async function kgApply(path0, ops0, opts = {}) {
    const path = kgRel(path0);
    const ops = Array.isArray(ops0) ? ops0 : (ops0 && typeof ops0 === 'object' ? [ops0] : []);
    await writable(path);
    return withLock(key(path), async () => {
      const fmt = await readFmt(path);
      if (!fmt && !opts.create) throw Object.assign(new Error(`No knowledge graph "${path}" — pass create: true to make it.`), { status: 404 });
      const before = fmt ? fmt.text : '';
      if (typeof opts.expect === 'string' && fmt && before !== lf(opts.expect)) {
        return { path, conflict: true, text: before, view: kgLib.knowledgeView(kgLib.parseKnowledge(fmt.raw), path) };
      }
      let model;
      if (fmt) {
        model = kgLib.parseKnowledge(fmt.raw);
        if (!model.ok) throw new Error(`"${path}" cannot be read (${model.error}) — fix it by hand (read_file / write_file); it was not changed.`);
        if (model.unwritable.length) throw new Error(`"${path}" cannot be written without losing something (${model.unwritable.join('; ')}) — fix it by hand (read_file / write_file); it was not changed.`);
      } else {
        model = kgLib.newKnowledge({ label: opts.label || '', ...(opts.lang ? { lang: opts.lang } : {}) });
      }
      const r = kgLib.applyKnowledgeOps(model, ops);
      const git = await inGitOf(path);
      const text = kgLib.serializeKnowledge(r.model);
      const changed = !fmt || text !== fmt.raw;
      if (changed) {
        if (opts.beforeWrite && fmt) await opts.beforeWrite(path);
        await io.write(path, text);
      }
      return {
        path, created: !fmt, before, text, changed, ids: r.created || [], renamed: r.renamed || [],
        ...(r.warnings.length ? { warnings: r.warnings } : {}), ...(r.notes.length ? { notes: r.notes } : {}),
        ...(fmt && !model.canonical && changed ? { rewritten: 'The file was rewritten in the canonical layout (the portal\'s): a larger diff, once.' } : {}),
        view: kgLib.knowledgeView(r.model, path, git ? { inGit: git } : {}),
      };
    });
  }

  /** A whole text (undo / redo) — only while the file still reads `expect`. */
  async function kgWrite(path0, text0, expect) {
    const path = kgRel(path0);
    const text = lf(text0);
    const model = kgLib.parseKnowledge(text);
    if (!model.ok) throw new Error(`Not a knowledge graph: ${model.error}`);
    await writable(path);
    return withLock(key(path), async () => {
      const fmt = await readFmt(path);
      const cur = fmt ? fmt.text : '';
      if (typeof expect === 'string' && cur !== lf(expect)) return { path, conflict: true, text: cur, view: kgLib.knowledgeView(kgLib.parseKnowledge(fmt ? fmt.raw : ''), path) };
      if (text !== cur) await io.write(path, text);
      return { path, before: cur, text, changed: text !== cur, view: kgLib.knowledgeView(model, path) };
    });
  }

  // ---- knowledge checks: kept in the graph file (graph.metadata.checks), written under its
  // lock with the file's BOM / line endings, like any change of the graph

  /** The graph read for a check (refused when it cannot be read: it is never written over); a
   *  graph kept in git (`place`) with the runs of its side file in the model. */
  async function kgForCheck(path, place) {
    const fmt = await readFmt(path);
    if (!fmt) throw Object.assign(new Error(`No knowledge graph "${path}".`), { status: 404 });
    const model = kgLib.parseKnowledge(fmt.raw);
    if (!model.ok) throw new Error(`"${path}" cannot be read (${model.error}) — fix it by hand first; it was not changed.`);
    if (!place || !place.side) return { fmt, model };
    const side = await readSideRuns(place);
    // the graph as read, canonical: only a change of the graph itself (a finding applied) writes
    // it — a check recorded never rewrites a file of a repository (one not in the canonical layout)
    const base = kgLib.serializeKnowledge(model);
    const own = injectRuns(model, side.runs);
    return { fmt, model, side: { ...side, own, base } };
  }
  /** The model written back: the graph's text (when it changed — a finding applied), and a graph
   *  kept in git's runs into their side file. → the graph's text (as it is now on disk, LF). */
  async function kgPut(path, fmt, model, beforeWrite, place, side) {
    let runs = null;
    if (place && place.side && side) runs = extractRuns(model, side.own);
    let text = kgLib.serializeKnowledge(model);
    if (runs && text === side.base) text = fmt.text;   // the graph itself unchanged: left as it is
    else if (text !== fmt.raw) {
      if (beforeWrite) await beforeWrite(path);
      await io.write(path, text);
    }
    if (runs) {
      await writeSideRuns(place, path, runs, side.text);
      injectRuns(model, runs);   // the caller's view goes on with them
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
    const place = await checkable(path);
    const ro = place ? await readOnlyOf(path) : null;
    return withLock(key(path), async () => {
      const { fmt, model, side } = await kgForCheck(path, place);
      const run = knowledgeChecks.newRun({ path, model, by: opts.by, job: opts.job, lang: opts.lang, deck: opts.deck, goals: opts.goals });
      knowledgeChecks.putRun(model, run);
      await kgPut(path, fmt, model, null, place, side);
      return {
        path, run: knowledgeChecks.summary(run), ...knowledgeChecks.instructionsOf(run, path, model),
        ...(place ? { checksAt: place.side, keptIn: place.repo || 'git' } : {}),
        ...(ro ? { readOnly: `${ro}: record the findings with their operations as usual; they cannot be applied here (the person changes the graph in a clone of the repository and pushes it)` } : {}),
      };
    });
  }
  /** Results of a knowledge check (findings, decisions, overall, done) and, with `apply`
   *  (finding numbers), their operations applied to the graph — one write. */
  async function kgCheckRecord(path0, runId, input = {}, opts = {}) {
    const path = kgRel(path0);
    const place = await checkable(path);
    const wantApply = Array.isArray(input.apply) ? input.apply.length > 0 : input.apply != null;
    if (wantApply && place) await appliable(path);
    return withLock(key(path), async () => {
      const g = await kgForCheck(path, place);
      const { fmt, side } = g;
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
      await kgPut(path, fmt, model, applied.length ? opts.beforeWrite : null, place, side);
      const now = knowledgeChecks.findRun(model, run.id);
      return {
        path, run: run.id, ...r, ...(applied.length ? { applied } : {}), ...(failed.length ? { applyFailed: failed } : {}),
        ...(created.length ? { created } : {}), ...(renamed.length ? { renamed } : {}),
        metrics: knowledgeChecks.summary(now).metrics, ...(place ? { checksAt: place.side } : {}),
      };
    });
  }
  /** The person's (or an AI's) decision on one finding: open | dismissed | applied. */
  async function kgCheckDecide(path0, runId, i, status, note, by) {
    const path = kgRel(path0);
    const place = await checkable(path);
    return withLock(key(path), async () => {
      const { fmt, model, side } = await kgForCheck(path, place);
      const run = runOfKg(model, path, runId);
      const before = fmt.text;
      const r = knowledgeChecks.record(run, { decisions: [{ finding: i, status, note, by }] }, model);
      if (r.errors) throw new Error(r.errors.join(' '));
      const text = await kgPut(path, fmt, model, null, place, side);
      return { path, before, text, changed: text !== before, view: kgLib.knowledgeView(model, path), check: knowledgeChecks.view(run, model) };
    });
  }
  /** A finding's operations applied to the graph, the finding marked applied — one change
   *  the panel's undo takes back whole (the text before and after, like a graph edit). */
  async function kgCheckApply(path0, runId, i, by, beforeWrite) {
    const path = kgRel(path0);
    const place = await checkable(path);
    if (place) await appliable(path);
    return withLock(key(path), async () => {
      const { fmt, model, side } = await kgForCheck(path, place);
      runOfKg(model, path, runId);
      const a = knowledgeChecks.applyFinding(model, runId, i, by);
      const before = fmt.text;
      const text = await kgPut(path, fmt, a.model, beforeWrite, place, side);
      return { path, before, text, changed: text !== before, ids: a.created, renamed: a.renamed, view: kgLib.knowledgeView(a.model, path), check: knowledgeChecks.view(a.run, a.model) };
    });
  }
  async function kgCheckRemove(path0, runId) {
    const path = kgRel(path0);
    const place = await checkable(path);
    return withLock(key(path), async () => {
      const { fmt, model, side } = await kgForCheck(path, place);
      const removed = knowledgeChecks.removeRun(model, String(runId || ''));
      if (removed) await kgPut(path, fmt, model, null, place, side);
      return { path, removed };
    });
  }
  /** A graph's knowledge checks: the runs (newest first) and one in full (`run`, else the newest). */
  async function kgChecks(path0, runId) {
    const path = kgRel(path0);
    const place = await checksPlaceOf(path);
    const { model } = await kgForCheck(path, place && place.side ? place : null);
    const runs = knowledgeChecks.runsOf(model);
    const one = runId ? runOfKg(model, path, runId) : runs[0] || null;
    return {
      path, label: model.graph.label || '', runs: runs.map(knowledgeChecks.summary), check: one ? knowledgeChecks.view(one, model) : null,
      ...(place && place.side ? { checksAt: place.side } : {}), ...(place && place.refuse ? { noChecks: place.refuse } : {}),
    };
  }

  // ---- one knowledge graph alone: a .kg.json opened in the editor. Its TEXT is the editor's
  // (unsaved edits count); a change is computed on that text and handed back as one edit for
  // the editor (undone with Ctrl+Z, saved with the file) — nothing is written here.

  /** The graph's view in the shape of view() without a deck — the map of ALL its nodes and
   *  relations, its own findings, its knowledge checks —, so the Story's map and inspector show
   *  it. `text` = the editor's, else the file's. */
  async function graphView(path0, opts = {}) {
    const path = kgRel(path0);
    const f = typeof opts.text === 'string' ? formatOf(opts.text) : await readFmt(path);
    if (!f) throw Object.assign(new Error(`No knowledge graph "${path}".`), { status: 404 });
    const model = kgLib.parseKnowledge(f.raw);
    const marks = await placeOf(path);
    const checksPlace = await checksPlaceOf(path);
    const k = model.ok ? { written: path, path, ok: true, model, ...marks, ...(checksPlace ? { checksPlace } : {}) } : { written: path, path, ok: false, error: model.error || 'unreadable', ...marks };
    const v = story.storyView('', [k], {});
    const g = model.graph;
    const runs = model.ok ? await runsFor(k) : [];
    return {
      deck: '',
      graph: path,
      deckTitle: g.label || '',
      // the deck's own findings mean nothing here: only the graph's
      view: { ...v, lang: g.lang === 'en' || g.lang === 'ja' ? g.lang : v.lang, analysis: { ...v.analysis, findings: v.analysis.findings.filter((x) => /^kg-/.test(x.code)) } },
      knowledge: [kgSummary(k)],
      kgTexts: {},
      positions: {},
      knowledgeChecks: model.ok ? [{
        path, written: path, label: g.label || '', runs: runs.map(knowledgeChecks.summary), check: runs[0] ? knowledgeChecks.view(runs[0], model) : null,
        ...(k.readOnly ? { readOnly: k.readOnly } : {}), ...(k.web ? { web: k.web } : {}), ...checksMarks(k),
      }] : [],
      graphInfo: {
        ok: !!model.ok, ...(model.ok ? {} : { error: model.error || 'unreadable' }),
        label: g.label || '', description: g.description || '', lang: g.lang || '',
        canonical: !!model.canonical, ...(model.unwritable.length ? { unwritable: model.unwritable } : {}),
        problems: model.problems || [],
      },
    };
  }

  /** The editor's text of a graph, read for a change: refused when it is not a graph, or
   *  when writing it would lose something. `before` is the text EXACTLY as given (the edit's
   *  offsets are counted in it). */
  function textModel(path, text0) {
    const before = String(text0 == null ? '' : text0);
    const model = kgLib.parseKnowledge(before);
    if (!model.ok) throw Object.assign(new Error(`"${path}" is not a knowledge graph as it stands in the editor (${model.error}) — fix the text first.`), { status: 422 });
    if (model.unwritable.length) throw Object.assign(new Error(`"${path}" cannot be written without losing something (${model.unwritable.join('; ')}) — fix the text by hand.`), { status: 422 });
    return { before, model };
  }
  const textChange = (path, before, text, extra = {}) => ({
    path, before, text, changed: text !== before, edit: story.diffEdit(before, text), ...extra,
    ...(text !== before && !kgLib.parseKnowledge(before).canonical ? { rewritten: 'The text was rewritten in the canonical layout (the portal\'s): a larger change, once.' } : {}),
  });

  /** Operations (app/knowledge.cjs applyKnowledgeOps) on a graph's text — `edit` for the editor. */
  async function kgEdit(path0, text0, ops0) {
    const path = kgRel(path0);
    await writable(path);
    const ops = Array.isArray(ops0) ? ops0 : (ops0 && typeof ops0 === 'object' ? [ops0] : []);
    const { before, model } = textModel(path, text0);
    const r = kgLib.applyKnowledgeOps(model, ops);
    return textChange(path, before, kgLib.serializeKnowledge(r.model), {
      ids: r.created || [], renamed: r.renamed || [],
      ...(r.warnings.length ? { warnings: r.warnings } : {}), ...(r.notes.length ? { notes: r.notes } : {}),
    });
  }

  /** A knowledge check's finding on a graph's text: `apply` (its operations, the finding marked
   *  applied) or the person's decision (`dismissed` / `open`) — `edit` for the editor. */
  async function kgCheckEdit(path0, text0, runId, i, act, note) {
    const path = kgRel(path0);
    const place = await checkable(path);
    if (act === 'apply' && place) await appliable(path);
    const { before, model } = textModel(path, text0);
    if (!place) {
      const run = runOfKg(model, path, runId);
      if (act === 'apply') {
        const a = knowledgeChecks.applyFinding(model, run.id, i, 'person');
        return textChange(path, before, kgLib.serializeKnowledge(a.model), { ids: a.created, renamed: a.renamed, check: knowledgeChecks.view(a.run, a.model) });
      }
      const r = knowledgeChecks.record(run, { decisions: [{ finding: i, status: act, note, by: 'person' }] }, model);
      if (r.errors) throw new Error(r.errors.join(' '));
      return textChange(path, before, kgLib.serializeKnowledge(model), { check: knowledgeChecks.view(run, model) });
    }
    // a graph kept in git: the check's change goes into its side file now; the graph's own text
    // changes only when a finding is applied (an edit for the editor, as for any graph)
    return withLock(key(path), async () => {
      const side = await readSideRuns(place);
      const own = injectRuns(model, side.runs);
      const run = runOfKg(model, path, runId);
      if (act === 'apply') {
        const a = knowledgeChecks.applyFinding(model, run.id, i, 'person');
        const runs = extractRuns(a.model, own);
        await writeSideRuns(place, path, runs, side.text);
        const text = kgLib.serializeKnowledge(a.model);
        injectRuns(a.model, runs);
        return textChange(path, before, text, { ids: a.created, renamed: a.renamed, check: knowledgeChecks.view(a.run, a.model), checksAt: place.side });
      }
      const r = knowledgeChecks.record(run, { decisions: [{ finding: i, status: act, note, by: 'person' }] }, model);
      if (r.errors) throw new Error(r.errors.join(' '));
      await writeSideRuns(place, path, extractRuns(model, own), side.text);
      return { path, before, text: before, changed: false, edit: null, check: knowledgeChecks.view(run, model), checksAt: place.side };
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
      case 'kgOffer': return kgOffer(r.dirs);
      case 'kgChecks': return kgChecks(r.path, r.run);
      case 'kgCheckDecide': return kgCheckDecide(r.path, r.run, r.finding, r.status, r.note, 'person');
      case 'kgCheckApply': return kgCheckApply(r.path, r.run, r.finding, 'person');
      case 'kgCheckRemove': return kgCheckRemove(r.path, r.run);
      case 'kgSeen': return kgSeenConfirm(r.deckPath, r.path, { deckText: r.deckText });
      // a .kg.json opened in the editor: computed on its text, nothing written
      case 'graph': return graphView(r.path, { text: r.text });
      case 'kgEdit': return kgEdit(r.path, r.text, r.ops);
      case 'kgCheckEdit': return kgCheckEdit(r.path, r.text, r.run, r.finding, r.act, r.note);
      default: throw new Error(`storyCompute: unknown fn "${r.fn}" — view, summary, apply, retireFlow, positions, kgView, kgApply, kgWrite, kgRelative, kgOffer, kgChecks, kgCheckDecide, kgCheckApply, kgCheckRemove, kgSeen, graph, kgEdit, kgCheckEdit.`);
    }
  }

  return {
    view, summary, apply, retireFlow, setPositions, positionsOf, readAi, kgView, kgApply, kgWrite, readGraphs, compute, kgSeenConfirm, earlierOf,
    kgCheckStart, kgCheckRecord, kgCheckDecide, kgCheckApply, kgCheckRemove, kgChecks, graphView, kgEdit, kgCheckEdit,
  };
}

module.exports = { createStoryService, aiPathFor, formatOf, withFormat, targetKey, withLock };

// The story graph's file side (2026-12-17): read a deck's flow file as a graph
// (app/story.cjs), apply edit operations to it and write it back keeping its BOM and
// line endings, undo / redo by whole texts, and the layout the person gave the graph
// (node positions, in `<deck minus .md>.ai.json`, the deck's AI-support record).
//
// One service for every caller — the desktop's IPC `storyCompute` (app/main.cjs), the
// web's POST /api/story (server.cjs) and the MCP tools (app/storyTools.cjs) — each
// passing its own file access (`io`): the renderer never parses or edits a flow itself.

const story = require('./story.cjs');
const review = require('./review.cjs');
const { splitBlocks } = require('./deckBlocks.cjs');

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

/**
 * io = {
 *   read(rel) → Promise<string>   (rejects when the file is not there)
 *   write(rel, text) → Promise    (UTF-8)
 *   key(rel) → string             (the lock key: the resolved path)
 *   deckText?(deckPath) → Promise<string|null>  (the editor's text when the deck is open)
 * }
 */
function createStoryService(io) {
  const key = (rel) => (io.key ? io.key(rel) : rel);
  async function readFmt(rel) {
    try { return formatOf(await io.read(rel)); } catch { return null; }
  }
  async function blocksOf(deckPath, deckText) {
    let text = typeof deckText === 'string' ? deckText : null;
    if (text == null && io.deckText) text = await io.deckText(deckPath).catch(() => null);
    if (text == null) { const f = await readFmt(deckPath); text = f ? f.text : ''; }
    return splitBlocks(String(text).replace(/^\uFEFF/, ''));
  }
  const titleOf = (blocks) => ((/<!--\s*@title[:\s]\s*([\s\S]*?)\s*-->/.exec(blocks[0] || '') || [])[1] || '').trim();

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

  /** The graph, the deck's slides and the analysis (+ the text and the person's layout).
   *  `flowText` = the flow as the caller already has it (the Story view, after the deck's
   *  slides changed): neither the flow nor the layout is read again — a flow behind an
   *  SSH link is not fetched on every edit of the deck. */
  async function view(deckPath, opts = {}) {
    const flowPath = review.flowPathFor(deckPath);
    const known = typeof opts.flowText === 'string';
    const [fmt, blocks, positions] = await Promise.all([
      known ? (opts.exists === false ? null : formatOf(opts.flowText)) : readFmt(flowPath),
      blocksOf(deckPath, opts.deckText),
      known || opts.positions === false ? null : positionsOf(deckPath),
    ]);
    const text = fmt ? fmt.text : '';
    return {
      deck: deckPath, flowPath, exists: !!fmt, text, deckTitle: titleOf(blocks),
      view: story.storyView(text, blocks),
      ...(positions ? { positions } : {}),
    };
  }

  /** Apply ops to the flow file (a missing file is made from the template). Returns the
   *  new view, the ids made, and the text before (for undo). */
  async function edit(deckPath, ops, opts = {}) {
    const flowPath = review.flowPathFor(deckPath);
    return withLock(key(flowPath), async () => {
      const fmt = await readFmt(flowPath);
      const before = fmt ? fmt.text : '';
      const blocks = await blocksOf(deckPath, opts.deckText);
      const { text, created } = story.applyOps(before, ops, { title: opts.title || titleOf(blocks) });
      if (text !== before) {
        if (opts.beforeWrite && fmt) await opts.beforeWrite(flowPath);
        await io.write(flowPath, withFormat(text, fmt || { bom: false, crlf: false }));
      }
      return { deck: deckPath, flowPath, exists: true, before, text, created, changed: text !== before, view: story.storyView(text, blocks) };
    });
  }

  /** Write a whole text (undo / redo of the Story view) — only while the file still
   *  reads `expect` (an edit made meanwhile, by the person elsewhere or an AI, is never
   *  overwritten: `conflict`). */
  async function writeText(deckPath, text, expect, opts = {}) {
    const flowPath = review.flowPathFor(deckPath);
    return withLock(key(flowPath), async () => {
      const fmt = await readFmt(flowPath);
      const cur = fmt ? fmt.text : '';
      const blocks = await blocksOf(deckPath, opts.deckText);
      if (typeof expect === 'string' && cur !== String(expect).replace(/\r\n?/g, '\n')) {
        return { deck: deckPath, flowPath, exists: !!fmt, conflict: true, text: cur, view: story.storyView(cur, blocks) };
      }
      const next = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      if (next !== cur) await io.write(flowPath, withFormat(next, fmt || { bom: false, crlf: false }));
      return { deck: deckPath, flowPath, exists: true, before: cur, text: next, changed: next !== cur, view: story.storyView(next, blocks) };
    });
  }

  /** The person's layout: `{id: {x, y} | null}` merged into `.ai.json` story.positions
   *  (null forgets one; `replace` = the given map is the whole layout). Everything
   *  else in the file is kept. */
  async function setPositions(deckPath, positions, replace = false) {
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
      return { deck: deckPath, aiPath, positions: cur };
    });
  }

  /** The one entry point of the IPC / the web endpoint. */
  async function compute(req) {
    const r = req || {};
    const deckPath = String(r.deckPath || '').replace(/\\/g, '/');
    if (!/\.slide\.md$/i.test(deckPath)) throw new Error('storyCompute: "deckPath" must be a deck (.slide.md).');
    if (/^\/|^[A-Za-z]:|(^|\/)\.\.(\/|$)/.test(deckPath)) throw new Error('storyCompute: "deckPath" must be workspace-relative, without "..".');
    switch (r.fn) {
      case 'view': return view(deckPath, { deckText: r.deckText, ...(typeof r.flowText === 'string' ? { flowText: r.flowText, exists: r.exists !== false } : {}) });
      case 'edit': return edit(deckPath, r.ops, { deckText: r.deckText, title: r.title });
      case 'write': return writeText(deckPath, r.text, r.expect, { deckText: r.deckText });
      case 'positions': return setPositions(deckPath, r.positions, !!r.replace);
      default: throw new Error(`storyCompute: unknown fn "${r.fn}" — view, edit, write, positions.`);
    }
  }

  return { view, edit, writeText, setPositions, positionsOf, readAi, compute };
}

module.exports = { createStoryService, aiPathFor, formatOf, withFormat, targetKey, withLock };

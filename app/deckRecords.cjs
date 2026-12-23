'use strict';
// A deck's RECORDS — what MDP keeps about a deck that is not part of its slides — live IN
// the deck since 2026-12-20 (the author: 「共用しないスライド固有の付属ファイルは全て本体の
// スライドに含める形にしよう」): the review (findings, comments, the snapshots' index), the
// rehearsals and narration timings, the AI checks and strategy runs. One block at the end:
//
//   <!-- @mdp-records (…a short note…)
//   { "review": {…}, "rehearsals": {…}, "ai": {…} }
//   -->
//
// The file layer (app/mdplink.cjs) makes it invisible to everything else:
// - a deck READ through it never shows the block — the editor, the slide parser, the search,
//   every MCP tool see the slides only (and a hash of the deck changes only with them);
// - a deck WRITTEN through it keeps the block that is on disk (the editor's save, write_deck,
//   patch_deck … never carry one; an incoming block is dropped in favour of the disk's);
// - the old side files `<deck minus .md>.review.json`, `.rehearsals.json`, `.ai.json` are
//   VIRTUAL: reading one gives that record, writing one writes it into the deck. A side file
//   still on disk (written before, or by an older MDP on another computer) is merged in and
//   removed when it is read. So every reader and writer of those files keeps working.
//
// The JSON cannot close the comment: every `--` in it is written `-\u002d` (in valid JSON a
// `--` occurs only inside a string, where that escape means the same).

const MARKER = '<!-- @mdp-records';
const NOTE = ' — MDP keeps this deck\'s review, rehearsals and AI checks here (not part of the slides; MDP edits it)';
const DECK_RE = /\.slide\.md$/i;
const SIDES = [
  { kind: 'review', re: /\.slide\.review\.json$/i },
  { kind: 'rehearsals', re: /\.slide\.rehearsals\.json$/i },
  { kind: 'ai', re: /\.slide\.ai\.json$/i },
];
const KINDS = SIDES.map((s) => s.kind);
const BOM = '\uFEFF';

// ---- targets (app/mdplink.cjs: {kind:'local', abs} | {kind:'ssh', cfg, rpath}) ----------------

// (a git link's target, {kind: 'git', file, rpath}, has its path in the repository as rpath)
const inRemote = (target) => target.kind === 'ssh' || target.kind === 'git';
const pathOf = (target) => (target ? String(inRemote(target) ? target.rpath || '' : target.abs || '') : '');
const withPath = (target, p) => (inRemote(target) ? { ...target, rpath: p } : { ...target, abs: p });
const isDeckPath = (p) => DECK_RE.test(String(p || ''));
const isDeckTarget = (target) => isDeckPath(pathOf(target));
/** A virtual side file: its kind and the deck's target. */
function sideOfTarget(target) {
  const p = pathOf(target);
  for (const s of SIDES) if (s.re.test(p)) return { kind: s.kind, deck: withPath(target, p.replace(s.re, '.slide.md')) };
  return null;
}
/** The same for a workspace-relative path (the bridge, the tests). */
function sideOfPath(p) {
  for (const s of SIDES) if (s.re.test(String(p || ''))) return { kind: s.kind, deck: String(p).replace(s.re, '.slide.md') };
  return null;
}
const keyOf = (t) => {
  if (!t) return '';
  if (t.kind === 'git') {
    const f = t.file || {};
    return `git:${f.kind === 'ssh' ? `${(f.cfg || {}).host || ''}${f.rpath || ''}` : String(f.abs || '').toLowerCase()}${t.rpath || ''}`;
  }
  if (t.kind !== 'ssh') return `local:${String(t.abs || '').toLowerCase()}`;
  const c = t.cfg || {};
  return `ssh:${c.user || ''}@${c.host || ''}:${c.port || ''}${t.rpath || ''}`;
};

// ---- the block ------------------------------------------------------------------------

/** Where the block is: the LAST `<!-- @mdp-records` at a line start, closed by the next
 *  `-->` (`end` = after the line break that follows it). */
function locate(raw) {
  const s = String(raw);
  let from = s.length;
  while (from >= 0) {
    const i = s.lastIndexOf(MARKER, from);
    if (i < 0) return null;
    if (i === 0 || s[i - 1] === '\n' || (i === 1 && s[0] === BOM)) {
      const close = s.indexOf('-->', i + MARKER.length);
      if (close < 0) return null;
      let end = close + 3;
      if (s[end] === '\r' && s[end + 1] === '\n') end += 2;
      else if (s[end] === '\n') end += 1;
      return { start: i, close, end };
    }
    from = i - 1;
  }
  return null;
}

const unescapeJson = (s) => s;   // `--` is plain JSON: JSON.parse reads it back
/** The deck's text without the block, and the records (null = none; `broken` = a block
 *  whose JSON does not parse — kept as it is, never overwritten). */
function split(raw) {
  const s = String(raw == null ? '' : raw);
  const at = locate(s);
  if (!at) return { text: s, records: null, broken: false, block: null };
  let before = s.slice(0, at.start);
  // the blank line attach() put before the block
  if (before.endsWith('\r\n')) before = before.slice(0, -2);
  else if (before.endsWith('\n')) before = before.slice(0, -1);
  const after = s.slice(at.end);
  const body = s.slice(at.start + MARKER.length, at.close);
  const nl = body.indexOf('\n');
  const json = nl < 0 ? '' : unescapeJson(body.slice(nl + 1));
  let records = null;
  let broken = false;
  try {
    const v = JSON.parse(json.trim() || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) records = v; else broken = true;
  } catch { broken = true; }
  return { text: before + after, records: broken ? null : records, broken, block: s.slice(at.start, at.close + 3), json };
}
const strip = (raw) => split(raw).text;
const hasBlock = (raw) => !!locate(raw);

/** JSON for the block: objects key by key on their own lines, every element of an array
 *  on one line (a review item, a rehearsal run, a check run each a line: a change shows as
 *  that line in a diff) — `--` escaped. */
function serialize(records) {
  const pretty = (v, depth) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    const pad = ' '.repeat(depth + 1);
    const end = ' '.repeat(depth);
    if (Array.isArray(v)) {
      const xs = v.filter((x) => x !== undefined);
      return xs.length ? `[\n${xs.map((x) => pad + JSON.stringify(x)).join(',\n')}\n${end}]` : '[]';
    }
    const keys = Object.keys(v).filter((k) => v[k] !== undefined);
    return keys.length ? `{\n${keys.map((k) => `${pad}${JSON.stringify(k)}: ${pretty(v[k], depth + 1)}`).join(',\n')}\n${end}}` : '{}';
  };
  return pretty(records, 0).replace(/--/g, '-\\u002d');
}

/** The text with a block for these records (none when there is nothing to keep). The
 *  block uses the text's line breaks; the text gets a final line break if it had none. */
function attach(text, records) {
  const t = String(text == null ? '' : text);
  const keep = records && typeof records === 'object' ? Object.fromEntries(Object.entries(records).filter(([, v]) => v !== undefined && v !== null)) : {};
  if (!Object.keys(keep).length) return t;
  const nl = /\r\n/.test(t) ? '\r\n' : '\n';
  const body = !t || t === BOM ? t : (t.endsWith('\n') ? t : t + nl);
  const json = serialize(keep).replace(/\n/g, nl);
  return `${body}${nl}${MARKER}${NOTE}${nl}${json}${nl}-->${nl}`;
}
/** The text with a block kept exactly as it was (a broken one). */
function attachRaw(text, block) {
  const t = String(text == null ? '' : text);
  const nl = /\r\n/.test(t) ? '\r\n' : '\n';
  const body = !t ? t : (t.endsWith('\n') ? t : t + nl);
  return `${body}${nl}${block}${nl}`;
}

// ---- side files written before (or by an older MDP) ------------------------------------

const stamp = (x) => String((x && typeof x === 'object' && (x.updatedAt || x.decidedAt || x.endedAt || x.finishedAt || x.at || x.when || x.startedAt)) || '');
function unionById(a, b, order) {
  const out = Array.isArray(a) ? a.filter((x) => x && typeof x === 'object') : [];
  const idx = new Map(out.map((x, i) => [x.id, i]));
  let added = false;
  for (const y of Array.isArray(b) ? b : []) {
    if (!y || typeof y !== 'object') continue;
    if (y.id != null && idx.has(y.id)) {
      const i = idx.get(y.id);
      if (stamp(y) > stamp(out[i])) out[i] = y;
    } else {
      out.push(y);
      if (y.id != null) idx.set(y.id, out.length - 1);
      added = true;
    }
  }
  if (added && order) out.sort((p, q) => (order === 'desc' ? stamp(q).localeCompare(stamp(p)) : stamp(p).localeCompare(stamp(q))));
  return out;
}
/** A record in the deck (`a`) with the same record from a side file (`b`): lists joined
 *  by id (on the same id the newer wins), everything else the deck's. */
function mergeKind(kind, a, b) {
  if (a == null) return b;
  if (b == null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return a;
  if (kind === 'review') return { ...b, ...a, items: unionById(a.items, b.items, 'asc'), snapshots: unionById(a.snapshots, b.snapshots, 'asc') };
  if (kind === 'rehearsals') return { ...b, ...a, runs: unionById(a.runs, b.runs, 'asc') };
  if (kind === 'ai') {
    const out = { ...b, ...a };
    if (a.checks || b.checks) {
      const ac = a.checks || {};
      const bc = b.checks || {};
      out.checks = { ...bc, ...ac, audience: unionById(ac.audience, bc.audience, 'desc'), presenter: unionById(ac.presenter, bc.presenter, 'desc') };
    }
    if (a.strategy || b.strategy) {
      const as = a.strategy || {};
      const bs = b.strategy || {};
      out.strategy = { ...bs, ...as, runs: unionById(as.runs, bs.runs, 'desc') };
    }
    return out;
  }
  return a;
}

// ---- the layer the file access goes through ---------------------------------------------

// One writer at a time per deck, across every user of the module (the IPC, the web
// endpoint, the MCP bridge).
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

const enoent = (target) => Object.assign(new Error(`ENOENT: no such file, '${pathOf(target)}'`), { code: 'ENOENT' });
const textOf = (buf) => (Buffer.isBuffer(buf) ? buf.toString('utf-8') : String(buf == null ? '' : buf));
const noBom = (s) => (s.startsWith(BOM) ? s.slice(1) : s);

/**
 * io = { readRaw(target) → Buffer, writeRaw(target, Buffer), statRaw(target) → {isDir, size, mtime},
 *        removeRaw(target) }  — the plain file access underneath.
 */
function createLayer(io) {
  const readTextOrNull = async (t) => { try { return textOf(await io.readRaw(t)); } catch { return null; } };

  /** The side file `target` (of `side`) as JSON text: the deck's record, with a side file
   *  still on disk merged in — and absorbed into the deck (best effort: a read-only place
   *  keeps it). A side file without a deck is an ordinary file. */
  async function readSide(target, side) {
    const [raw, legacyText] = await Promise.all([readTextOrNull(side.deck), readTextOrNull(target)]);
    if (raw == null) {
      if (legacyText == null) throw enoent(target);
      return legacyText;
    }
    const sp = split(raw);
    // a block that does not parse: its text, so the reader reports it (and refuses to write) as it did a broken side file
    if (sp.broken && legacyText == null) return sp.json;
    const embedded = sp.records ? sp.records[side.kind] : undefined;
    let legacy;
    if (legacyText != null) { try { legacy = JSON.parse(noBom(legacyText)); } catch { legacy = undefined; } }
    if (embedded === undefined && legacy === undefined) {
      if (legacyText != null) return legacyText;
      throw enoent(target);
    }
    const merged = legacy === undefined ? embedded : mergeKind(side.kind, embedded, legacy);
    if (legacy !== undefined && !sp.broken) await absorb(target, side).catch(() => {});
    return JSON.stringify(merged, null, 2);
  }

  /** Move a side file into its deck (merged with what the deck already has). */
  async function absorb(target, side) {
    return withLock(keyOf(side.deck), async () => {
      const [raw, legacyText] = await Promise.all([readTextOrNull(side.deck), readTextOrNull(target)]);
      if (raw == null || legacyText == null) return false;
      let legacy;
      try { legacy = JSON.parse(noBom(legacyText)); } catch { return false; }
      const sp = split(raw);
      if (sp.broken) return false;
      const records = { ...(sp.records || {}) };
      records[side.kind] = mergeKind(side.kind, records[side.kind], legacy);
      await io.writeRaw(side.deck, Buffer.from(attach(sp.text, records), 'utf-8'));
      await io.removeRaw(target).catch(() => {});
      return true;
    });
  }

  /** Writing a side file = setting that record in the deck (and the old file goes). */
  async function writeSide(target, side, buffer) {
    const text = noBom(textOf(buffer));
    let value;
    try { value = JSON.parse(text); } catch { throw new Error(`${pathOf(target)}: MDP keeps this record inside the deck — it must be JSON.`); }
    return withLock(keyOf(side.deck), async () => {
      const raw = await readTextOrNull(side.deck);
      if (raw == null) return io.writeRaw(target, Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf-8'));
      const sp = split(raw);
      if (sp.broken) throw new Error(`The records block at the end of ${pathOf(side.deck)} is not valid JSON — fix or remove it (nothing was overwritten).`);
      const records = { ...(sp.records || {}) };
      records[side.kind] = value;
      await io.writeRaw(side.deck, Buffer.from(attach(sp.text, records), 'utf-8'));
      await io.removeRaw(target).catch(() => {});
      return undefined;
    });
  }

  async function statSide(target, side) {
    const raw = await readTextOrNull(side.deck);
    if (raw != null) {
      const sp = split(raw);
      if (sp.broken) {
        const st = await io.statRaw(side.deck);
        return { isDir: false, size: Buffer.byteLength(sp.json), mtime: st.mtime };
      }
      const v = sp.records ? sp.records[side.kind] : undefined;
      if (v !== undefined) {
        const st = await io.statRaw(side.deck);
        return { isDir: false, size: Buffer.byteLength(JSON.stringify(v, null, 2)), mtime: st.mtime };
      }
    }
    return io.statRaw(target);
  }

  async function removeSide(target, side) {
    await withLock(keyOf(side.deck), async () => {
      const raw = await readTextOrNull(side.deck);
      if (raw == null) return;
      const sp = split(raw);
      if (!sp.records || sp.records[side.kind] === undefined) return;
      const records = { ...sp.records };
      delete records[side.kind];
      await io.writeRaw(side.deck, Buffer.from(attach(sp.text, records), 'utf-8'));
    });
    await io.removeRaw(target).catch(() => {});
  }

  /** A deck written: the block on disk stays (an incoming one is dropped). */
  async function writeDeck(target, buffer) {
    return withLock(keyOf(target), async () => {
      const raw = await readTextOrNull(target);
      const disk = raw != null && hasBlock(raw) ? split(raw) : null;
      const incoming = textOf(buffer);
      if (!disk) {
        // nothing kept on disk: the incoming text as it is (a new deck, a copy with its block)
        return io.writeRaw(target, Buffer.isBuffer(buffer) ? buffer : Buffer.from(incoming, 'utf-8'));
      }
      const text = hasBlock(incoming) ? split(incoming).text : incoming;
      const out = disk.broken ? attachRaw(text, disk.block) : attach(text, disk.records);
      return io.writeRaw(target, Buffer.from(out, 'utf-8'));
    });
  }

  /** Read a deck's records object (null = none) — the bridge's migration and tests. */
  async function readRecords(deckTarget) {
    const raw = await readTextOrNull(deckTarget);
    if (raw == null) return null;
    const sp = split(raw);
    return sp.records;
  }

  return { readSide, writeSide, statSide, removeSide, writeDeck, absorb, readRecords };
}

module.exports = {
  MARKER, KINDS, SIDES, isDeckPath, isDeckTarget, sideOfTarget, sideOfPath, pathOf, keyOf,
  locate, split, strip, hasBlock, serialize, attach, attachRaw, mergeKind, unionById,
  withLock, createLayer,
};

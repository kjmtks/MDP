'use strict';
// THE STORY OF A DECK, written IN the deck (2026-12-20; the author: 「フローファイルは廃止して、
// スライドにストーリー(フロー)を特別な記法で記述するようにする。余分な補足ファイルは極力作ら
// ない。」, 「知識グラフを主にして、それに対して、今回のスライドで採用するストーリーをそこに経路を
// 引く」, 「スライドのストーリーは分岐のない経路であるべき。だが、経路外の別の要素を意識しておき
// たいこともあるだろうから、破線で関連としての分岐のサブの枝分かれの経路も書けるように」,
// 「意識はしておくが、説明スライドは不要な場合もある。〇〇については前回の授業で扱った、のような
// ケースもある」).
//
// Knowledge is a graph (app/knowledge.cjs, `*.kg.json` files anywhere); a deck's story is ONE
// route through it, slide after slide. Written in the deck as directives (HTML comments —
// never drawn on a slide):
//
//   meta page   <!-- @knowledge ../統計の基礎.kg.json -->       the graphs it walks (from the
//                                                               deck's folder; /x = the workspace's)
//               <!-- @story:                                   the story sheet: free Markdown;
//               - ゴール: #ttest2                              `ゴール` = where the route must get,
//               - 前提: #var（前回の授業で扱った）              `前提` = known already (kept in mind,
//               …the author's sheet…                             no slide needed)
//               -->
//   a slide     <!-- @beat: 2 群の比較を立てる {cmp}            a BEAT of the route starts here and
//               - 知識: #se, #var（名前と式だけ再掲）, 2 工場の電池  runs to the next beat: the
//               - 問い: … - 仕掛け: … - 腹落ち: … - つなぎ: …        knowledge it visits (#id = a
//               - 時間: 3 分                                     node of the graph, other words =
//               - 枝: #clt → #non-normal（質疑で聞かれたら）      this deck's own), the fields the
//               -->                                             presenter and review read, and
//                                                               side paths it keeps in mind
//                                                               (dashed: never on the route)
//   a slide     <!-- @branch: 外れ値の場合 {outlier}             slides OFF the route (a backup, an
//               - から: cmp                                     appendix) from that slide on
//               - 用途: 質疑で聞かれたら
//               - 知識: #outlier
//               -->
//
// ONE implementation (no second copy to keep in step): the MCP bridge (app/storyTools.cjs)
// and the renderer through storyCompute (app/storyService.cjs) — the renderer never parses
// a story itself. Pure: no I/O here. Edits change only the directives they are about; a
// value never holds `-->` (written `--&gt;`, read back as `-->`).

const { advanceComment } = require('./deckBlocks.cjs');
const review = require('./review.cjs');
const kgLib = require('./knowledge.cjs');
const { textArg, shownArg } = kgLib;
const records = require('./deckRecords.cjs');
const legacy = require('./flowLegacy.cjs');

// ---- the vocabulary -------------------------------------------------------------------------

const LABELS = {
  ja: { knowledge: '知識', question: '問い', device: '仕掛け', insight: '腹落ち', link: 'つなぎ', time: '時間', kind: '種類', branch: '枝', goal: 'ゴール', assumed: '前提', from: 'から', purpose: '用途' },
  en: { knowledge: 'knowledge', question: 'question', device: 'device', insight: 'insight', link: 'link', time: 'time', kind: 'kind', branch: 'branch', goal: 'goal', assumed: 'assumed', from: 'from', purpose: 'purpose' },
};
const ROLE_RE = {
  knowledge: /^(知識|knowledge|nodes?)$/i,
  question: /^(学生の問い|聴衆の問い|問い|question|student'?s question|audience'?s question)$/i,
  device: /^(仕掛け|device|hook)$/i,
  insight: /^(腹落ち|insight|lands?|takeaway)$/i,
  link: /^(つなぎ|link|transition|bridge)$/i,
  time: /^(時間|time)$/i,
  kind: /^(種類|kind|type)$/i,
  branch: /^(枝|branch(es)?|side( paths?)?)$/i,
  goal: /^(ゴール|到達点|goals?)$/i,
  assumed: /^(前提|既習|assumed|assumes|prerequisites?|known)$/i,
  from: /^(から|from)$/i,
  purpose: /^(用途|purpose|for)$/i,
};
const roleOf = (label) => {
  for (const [k, re] of Object.entries(ROLE_RE)) if (re.test(String(label || '').trim())) return k;
  return null;
};
const FIELD_RE = /^(\s*[-*]\s*)([^:：\n]{1,24})([:：])[ \t]*(.*)$/;
const ID_SRC = '[\\p{L}\\p{N}_.-]+';
const ID_OK = new RegExp(`^${ID_SRC}$`, 'u');
const HEAD_ID = new RegExp(`\\s*\\{(${ID_SRC})\\}\\s*$`, 'u');
const REF_RE = new RegExp(`^#(${ID_SRC})$`, 'u');
const DIR_RE = /<!--[ \t\r\n]*@(knowledge|story|beat|branch)(?=[\s:]|-->)(:?)([\s\S]*?)-->/g;
const JA_RE = /[぀-ヿ一-鿿]/;

const escC = (s) => String(s == null ? '' : s).replace(/-->/g, '--&gt;');
const unescC = (s) => String(s == null ? '' : s).replace(/--&gt;/g, '-->');
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();

/** The deck's text as the story reads it: LF, no BOM, no records block. */
const normalize = (text) => records.strip(String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));

// ---- the deck's blocks with their places ------------------------------------------------------

/** The deck split on `---` lines as the slide parser splits it (fences and comments
 *  respected), each block with its offsets and the separator line after it. */
function blockRanges(text) {
  const lines = text.split('\n');
  const out = [];
  let pos = 0;
  let curStart = 0;
  let inCode = false;
  let inComment = false;
  for (const line of lines) {
    if (line.trim().startsWith('```')) inCode = !inCode;
    const sep = !inCode && !inComment && /^---$/.test(line.trim());
    if (!inCode) inComment = advanceComment(line, inComment);
    if (sep) {
      const end = Math.max(curStart, pos - 1);
      out.push({ start: curStart, end, sep: line });
      curStart = pos + line.length + 1;
    }
    pos += line.length + 1;
  }
  out.push({ start: Math.min(curStart, text.length), end: text.length, sep: null });
  return out.map((b) => ({ ...b, text: text.slice(b.start, b.end) }));
}
const joinBlocks = (blocks) => blocks.map((b, i) => (i < blocks.length - 1 ? `${b.text}\n${b.sep || '---'}\n` : b.text)).join('');

/** Fenced code blanked out (same length): a directive in a code sample is an example. */
function maskFences(s) {
  let inCode = false;
  return s.split('\n').map((line) => {
    if (line.trim().startsWith('```')) { inCode = !inCode; return ' '.repeat(line.length); }
    return inCode ? ' '.repeat(line.length) : line;
  }).join('\n');
}

// ---- entries: `#id（note）` / `words（note）` ---------------------------------------------------

const OPEN = '（(「『[';
const CLOSE = '）)」』]';
/** `a, b（x, y）、c` → ['a', 'b（x, y）', 'c'] — commas inside brackets do not split. */
function splitTop(value, seps = ',、，;；') {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of String(value || '')) {
    if (OPEN.includes(ch)) depth++;
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1);
    if (depth === 0 && seps.includes(ch)) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts.map((s) => s.trim()).filter(Boolean);
}
/** `head（note）` → {head, note}: the LAST bracketed part at the end (nested brackets kept). */
function trailingNote(s) {
  const t = String(s || '').trim();
  const last = t.slice(-1);
  if (last !== '）' && last !== ')') return { head: t, note: '' };
  let depth = 0;
  for (let i = t.length - 1; i >= 0; i--) {
    const ch = t[i];
    if (ch === '）' || ch === ')') depth++;
    else if (ch === '（' || ch === '(') {
      depth--;
      if (depth === 0) {
        const head = t.slice(0, i).trim();
        if (!head) return { head: t, note: '' };
        return { head, note: t.slice(i + 1, -1).trim() };
      }
    }
  }
  return { head: t, note: '' };
}
/** One entry: a node of a knowledge graph (`#id`) or this deck's own words. */
function parseEntry(s) {
  const { head, note } = trailingNote(s);
  const m = REF_RE.exec(head);
  if (m) return { ref: m[1], name: '', note, raw: String(s).trim() };
  return { ref: null, name: head, note, raw: String(s).trim(), ...(head.startsWith('#') ? { malformed: true } : {}) };
}
const parseEntries = (value) => splitTop(value).map(parseEntry);
const entryKey = (e) => (e.ref ? `#${e.ref}` : `local:${e.name}`);
/** A branch path: `#a → #b → words（label）`. */
function parseBranch(value) {
  const { head, note } = trailingNote(value);
  const path = String(head).split(/\s*(?:→|->|⇒|=>)\s*/).map((x) => x.trim()).filter(Boolean).map(parseEntry);
  return { path, label: note, raw: String(value).trim() };
}

// ---- directives' bodies ------------------------------------------------------------------------

/** `@beat:` / `@branch:` body → { title, id, items } (items keep the order and the bullets). */
function parseBody(body) {
  const lines = unescC(body).replace(/\r\n?/g, '\n').split('\n');
  let title = (lines.shift() || '').trim();
  let id = '';
  const idm = HEAD_ID.exec(title);
  if (idm) { id = idm[1]; title = title.slice(0, idm.index).trim(); }
  const items = [];
  for (const l of lines) {
    if (!l.trim()) { items.push({ type: 'blank' }); continue; }
    const f = FIELD_RE.exec(l);
    if (f) items.push({ type: 'field', bullet: f[1], label: f[2].trim(), colon: f[3], value: f[4].trim() });
    else items.push({ type: 'text', raw: l });
  }
  while (items.length && items[items.length - 1].type === 'blank') items.pop();
  while (items.length && items[0].type === 'blank') items.shift();
  return { title, id, items };
}
function serializeBody(name, b) {
  const head = `<!-- @${name}: ${escC(oneLine(b.title))}${b.id ? ` {${b.id}}` : ''}`.replace(/: $/, ':');
  if (!b.items.length) return `${head} -->`;
  const lines = b.items.map((it) => {
    if (it.type === 'blank') return '';
    if (it.type === 'text') return escC(it.raw);
    return `${it.bullet || '- '}${it.label}${it.colon || ':'}${it.value ? ` ${escC(oneLine(it.value))}` : ''}`;
  });
  return `${head}\n${lines.join('\n')}\n-->`;
}

// ---- reading a deck ----------------------------------------------------------------------------

/** Every story directive of the deck with its place (offsets in the normalized text). */
function parseDeckStory(text0) {
  const text = normalize(text0);
  const blocks = blockRanges(text);
  const model = { text, blocks, knowledge: null, sheet: null, beats: [], branches: [], misplaced: [] };
  blocks.forEach((b, bi) => {
    const masked = maskFences(b.text);
    DIR_RE.lastIndex = 0;
    let m;
    while ((m = DIR_RE.exec(masked))) {
      const raw = b.text.slice(m.index, m.index + m[0].length);
      const mm = new RegExp(DIR_RE.source).exec(raw);
      if (!mm) continue;
      const name = mm[1];
      const body = mm[3];
      const at = { block: bi, start: b.start + m.index, end: b.start + m.index + m[0].length };
      if (name === 'knowledge') {
        if (bi !== 0) { model.misplaced.push({ directive: 'knowledge', slide: bi }); continue; }
        model.knowledge = { paths: splitTop(unescC(body).replace(/^\s*:/, ''), ',').map((p) => p.trim()).filter(Boolean), ...at };
      } else if (name === 'story') {
        if (bi !== 0) { model.misplaced.push({ directive: 'story', slide: bi }); continue; }
        const sheet = unescC(body).replace(/^[ \t]*\r?\n?/, '').replace(/\s+$/, '');
        const goals = [];
        const assumed = [];
        for (const l of sheet.split('\n')) {
          const f = FIELD_RE.exec(l);
          if (!f) continue;
          const role = roleOf(f[2]);
          if (role === 'goal') goals.push(...parseEntries(f[4]));
          else if (role === 'assumed') assumed.push(...parseEntries(f[4]));
        }
        model.sheet = { text: sheet, goals, assumed, ...at };
      } else {
        if (bi === 0) { model.misplaced.push({ directive: name, slide: 0 }); continue; }
        const p = parseBody(body);
        const rec = { ...p, slide: bi, ...at };
        if (name === 'beat') model.beats.push(rec); else model.branches.push(rec);
      }
    }
  });
  // ids: as written, else b<n> / x<n> by place (unique)
  const taken = new Set([...model.beats, ...model.branches].filter((x) => x.id).map((x) => x.id));
  const name = (list, prefix) => list.forEach((x, i) => {
    x.n = i + 1;
    x.explicitId = !!x.id;
    if (x.id) return;
    let id = `${prefix}${i + 1}`;
    let k = 2;
    while (taken.has(id)) id = `${prefix}${i + 1}-${k++}`;
    taken.add(id);
    x.id = id;
  });
  name(model.beats, 'b');
  name(model.branches, 'x');
  for (const x of [...model.beats, ...model.branches]) describe(x);
  assignSlides(model);
  model.lang = langOf(model);
  return model;
}

/** A beat's / a branch's fields read: kind, knowledge, side paths, from, purpose and the
 *  rest in their order. */
function describe(x) {
  x.kind = '';
  x.knowledge = [];
  x.sidePaths = [];
  x.from = '';
  x.purpose = '';
  x.fields = [];
  x.notes = [];
  for (const it of x.items) {
    if (it.type === 'text') { x.notes.push(it.raw); continue; }
    if (it.type !== 'field') continue;
    const role = roleOf(it.label);
    if (role === 'kind') { if (!x.kind) x.kind = it.value; }
    else if (role === 'knowledge') x.knowledge.push(...parseEntries(it.value));
    else if (role === 'branch') { if (it.value) x.sidePaths.push(parseBranch(it.value)); }
    else if (role === 'from') x.from = it.value.replace(/^#/, '').trim();
    else if (role === 'purpose') x.purpose = it.value;
    else x.fields.push({ label: it.label, value: it.value, role });
  }
}

/** Each beat / branch runs from its slide to the slide before the next one's (two on one
 *  slide: the first gets only that slide). `model.owner[slide]` = what a slide is in. */
function assignSlides(model) {
  const n = model.blocks.length - 1;
  const starts = [...model.beats.map((b) => ({ t: 'beat', x: b })), ...model.branches.map((b) => ({ t: 'branch', x: b }))]
    .sort((a, b) => a.x.slide - b.x.slide || a.x.start - b.x.start);
  model.owner = new Array(n + 1).fill(null);
  starts.forEach((s, k) => {
    const nxt = starts[k + 1];
    const end = nxt ? (nxt.x.slide === s.x.slide ? s.x.slide : nxt.x.slide - 1) : n;
    s.x.slides = [];
    for (let i = s.x.slide; i <= end; i++) { s.x.slides.push(i); model.owner[i] = { t: s.t, id: s.x.id }; }
  });
}

function langOf(model) {
  const labels = [...model.beats, ...model.branches].flatMap((x) => x.items.filter((it) => it.type === 'field').map((it) => it.label));
  if (model.sheet) for (const l of model.sheet.text.split('\n')) { const f = FIELD_RE.exec(l); if (f) labels.push(f[2]); }
  if (labels.some((l) => JA_RE.test(l))) return 'ja';
  if (labels.length) return 'en';
  return JA_RE.test(model.text) || !model.text.trim() ? 'ja' : 'en';
}

/** A slide with nothing on it but directives: a beat still to be made. */
const isSkeleton = (blockText) => !String(blockText).replace(/<!--[\s\S]*?-->/g, '').trim();

// ---- the knowledge graphs ----------------------------------------------------------------------

/** The graphs a deck names, merged by node id (the first file listed wins an id). `alias` =
 *  an id a node had before (its `aliases`) → {id: the id now, path}: a deck that still names
 *  the old one finds the node, and is told to rename it. */
function kgIndex(kgs) {
  const byId = new Map();
  const dup = new Map();
  for (const k of kgs || []) {
    if (!k || !k.ok || !k.model) continue;
    for (const n of k.model.nodes) {
      if (byId.has(n.id)) { if (!dup.has(n.id)) dup.set(n.id, [byId.get(n.id).path]); dup.get(n.id).push(k.path); continue; }
      byId.set(n.id, { node: n, path: k.path });
    }
  }
  const alias = new Map();
  for (const k of kgs || []) {
    if (!k || !k.ok || !k.model) continue;
    for (const n of k.model.nodes) {
      for (const a of n.aliases || []) if (!byId.has(a) && !alias.has(a)) alias.set(a, { id: n.id, path: k.path });
    }
  }
  return { byId, dup, alias };
}

/** Every `#old` entry of a parsed deck whose node was renamed → `#now` (`renamedFrom` keeps
 *  what the deck says). In place; the model is the caller's own parse. */
function resolveAliases(model, idx) {
  if (!idx.alias.size) return model;
  const fix = (e) => {
    if (!e || !e.ref || idx.byId.has(e.ref) || !idx.alias.has(e.ref)) return;
    e.renamedFrom = e.ref;
    e.ref = idx.alias.get(e.ref).id;
  };
  for (const b of model.beats) { b.knowledge.forEach(fix); for (const p of b.sidePaths) p.path.forEach(fix); }
  for (const x of model.branches) x.knowledge.forEach(fix);
  if (model.sheet) { model.sheet.goals.forEach(fix); model.sheet.assumed.forEach(fix); }
  return model;
}

/** Relative paths the way a deck writes them: from its folder; `/x` = from the workspace's. */
function resolveKgPath(deckPath, written) {
  const w = String(written || '').trim().replace(/\\/g, '/');
  if (!w) return '';
  const baseParts = w.startsWith('/') ? [] : String(deckPath || '').replace(/\\/g, '/').split('/').slice(0, -1);
  const parts = [...baseParts];
  for (const seg of w.replace(/^\/+/, '').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return ''; parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}
/** The path a deck should write for a graph at `kgPath` (workspace-relative). */
function relativeKgPath(deckPath, kgPath) {
  const from = String(deckPath || '').replace(/\\/g, '/').split('/').slice(0, -1);
  const to = String(kgPath || '').replace(/\\/g, '/').split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  const up = from.length - i;
  if (up > 2) return `/${to.join('/')}`;
  return [...new Array(up).fill('..'), ...to.slice(i)].join('/');
}

// ---- analysis -----------------------------------------------------------------------------------

const beatName = (b) => `${b.n}${b.title ? `. ${b.title}` : ''}`;
function pagesText(facts, slides) {
  const pages = slides.map((s) => facts[s - 1]).filter((f) => f && f.page).map((f) => f.page);
  if (!pages.length) return slides.map((s) => `slide ${s}`).join(', ');
  const s = [...new Set(pages)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i]}` : `${s[i]}–${s[j]}`);
    i = j;
  }
  return `p.${out.join(', ')}`;
}

/** What the story says about the deck — the same list for the person and the AI.
 *  Findings: {level: error | warn | info, code, params, text, beats, nodes, slides}. */
function analyzeStory(model, kgs, facts) {
  const findings = [];
  const add = (level, code, params, text, extra = {}) => findings.push({ level, code, params, text, beats: extra.beats || [], nodes: extra.nodes || [], slides: extra.slides || [] });
  const idx = kgIndex(kgs);
  resolveAliases(model, idx);
  const labelOf = (ref) => (idx.byId.has(ref) ? idx.byId.get(ref).node.label : `#${ref}`);
  const beats = model.beats;

  for (const k of kgs || []) if (k && !k.ok) add('error', 'kg-unreadable', { path: k.written || k.path, error: k.error || 'cannot be read' }, `The knowledge graph ${k.written || k.path} cannot be read: ${k.error || 'cannot be read'}`);
  // each graph's own findings (knowledge.cjs analyzeKnowledge: the portal's check of the file —
  // an id twice, a relation to no node, an isolated node …) — the graph is ① of the author's
  // flow; counted apart below
  for (const k of kgs || []) {
    if (!k || !k.ok || !k.model) continue;
    for (const g of kgLib.analyzeKnowledge(k.model, { readOnly: k.readOnly, inGit: k.inGit })) add(g.level, g.code, { ...g.params, graph: k.written || k.path }, `${k.written || k.path}: ${g.text}`, { nodes: (g.nodes || []).map((id) => `#${id}`) });
  }
  for (const m of model.misplaced) add('warn', 'misplaced', { directive: m.directive, slide: m.slide }, m.slide === 0 ? `@${m.directive} belongs on a slide, not on the meta page — ignored` : `@${m.directive} belongs on the meta page (it is on slide ${m.slide}) — ignored`, { slides: m.slide ? [m.slide] : [] });

  // ids
  const seenIds = new Map();
  for (const x of [...beats, ...model.branches]) {
    if (!x.explicitId) continue;
    if (seenIds.has(x.id)) add('error', 'beat-dup-id', { id: x.id }, `Two beats are called {${x.id}}`, { beats: [x.id], slides: [seenIds.get(x.id), x.slide] });
    else seenIds.set(x.id, x.slide);
  }

  // references to the graphs
  const allRefs = [];
  const renamedRefs = new Map();   // the old id → {now, where[]}
  const refSites = (list, where) => {
    for (const e of list) {
      if (e.ref) {
        allRefs.push({ ref: e.ref, where });
        if (e.renamedFrom) {
          if (!renamedRefs.has(e.renamedFrom)) renamedRefs.set(e.renamedFrom, { now: e.ref, where: [] });
          if (!renamedRefs.get(e.renamedFrom).where.includes(where)) renamedRefs.get(e.renamedFrom).where.push(where);
        }
      } else if (e.malformed) add('warn', 'ref-malformed', { entry: e.raw, where }, `"${e.raw}" (${where}) is no #id — an id is letters, digits, _ . - only`);
    }
  };
  for (const b of beats) { refSites(b.knowledge, `beat ${b.n}`); for (const p of b.sidePaths) refSites(p.path, `beat ${b.n}`); }
  for (const x of model.branches) refSites(x.knowledge, `branch ${x.title || x.id}`);
  if (model.sheet) { refSites(model.sheet.goals, 'the story sheet'); refSites(model.sheet.assumed, 'the story sheet'); }
  const attached = (kgs || []).filter((k) => k && k.ok);
  if (allRefs.length && !(kgs || []).length) {
    add('error', 'ref-no-kg', { count: allRefs.length }, `#ids are used (${[...new Set(allRefs.map((r) => `#${r.ref}`))].slice(0, 6).join(', ')}) but the deck names no knowledge graph — put <!-- @knowledge path.kg.json --> on its meta page`);
  } else if (attached.length) {
    const unknown = new Map();
    for (const r of allRefs) if (!idx.byId.has(r.ref)) { if (!unknown.has(r.ref)) unknown.set(r.ref, []); if (!unknown.get(r.ref).includes(r.where)) unknown.get(r.ref).push(r.where); }
    for (const [ref, where] of unknown) add('error', 'ref-unknown', { ref, where: where.join(', ') }, `#${ref} (${where.join(', ')}) is in no knowledge graph the deck names`, { nodes: [`#${ref}`] });
    for (const [ref, paths] of idx.dup) if (allRefs.some((r) => r.ref === ref)) add('warn', 'ref-ambiguous', { ref, paths: paths.join(', ') }, `#${ref} is in ${paths.length} graphs (${paths.join(', ')}) — the first is used`, { nodes: [`#${ref}`] });
    for (const [old, r] of renamedRefs) add('warn', 'ref-renamed', { ref: old, now: r.now, where: r.where.join(', ') }, `#${old} (${r.where.join(', ')}) is called #${r.now} in its graph now — the old id still finds it; rename it in the deck (patch_story renameRef {from: "${old}", to: "${r.now}"})`, { nodes: [`#${r.now}`] });
  }

  // the route: what each beat visits. What a node needs before it is the relations' words,
  // read by the AI's story check, not by MDP (the author, 2026-12-23: no machine checks of
  // prerequisites — a relation means what its words say)
  const assumed = new Set((model.sheet ? model.sheet.assumed : []).map(entryKey));
  const visitsOf = new Map();   // key → [beat n]
  beats.forEach((b) => { for (const e of b.knowledge) { const k = entryKey(e); if (!visitsOf.has(k)) visitsOf.set(k, []); if (!visitsOf.get(k).includes(b.n)) visitsOf.get(k).push(b.n); } });

  // the goals
  const goals = (model.sheet ? model.sheet.goals : []);
  const inBranch = new Map();
  for (const x of model.branches) for (const e of x.knowledge) inBranch.set(entryKey(e), x);
  for (const b of beats) for (const p of b.sidePaths) for (const e of p.path) if (!inBranch.has(entryKey(e))) inBranch.set(entryKey(e), b);
  let reached = 0;
  for (const gl of goals) {
    const k = entryKey(gl);
    const name = gl.ref ? labelOf(gl.ref) : gl.name;
    if (visitsOf.has(k)) { reached++; }
    else if (inBranch.has(k)) add('warn', 'goal-branch-only', { goal: name }, `The goal ${name} is reached only off the route (a branch) — the audience following the route never gets there`, { nodes: [k] });
    else add('warn', 'goal-unvisited', { goal: name }, `The route never reaches the goal ${name}`, { nodes: [k] });
  }

  // the beats themselves
  const qless = beats.filter((b) => !b.fields.some((f) => f.role === 'question' && f.value));
  let run = [];
  const flush = () => { if (run.length >= 3) add('warn', 'flat', { beats: run.map((b) => b.n).join(', '), count: run.length }, `${run.length} beats in a row without the audience's question: ${run.map(beatName).join(' → ')} — what does the audience want to know there?`, { beats: run.map((b) => b.id), slides: [run[0].slide] }); run = []; };
  for (const b of beats) { if (qless.includes(b)) run.push(b); else flush(); }
  flush();
  if (qless.length) add('info', 'no-question', { beats: qless.map((b) => b.n).join(', ') }, `No audience question (問い) on beat${qless.length > 1 ? 's' : ''} ${qless.map((b) => b.n).join(', ')}`, { beats: qless.map((b) => b.id) });
  const noIns = beats.filter((b) => !b.fields.some((f) => f.role === 'insight' && f.value));
  if (noIns.length) add('info', 'no-insight', { beats: noIns.map((b) => b.n).join(', ') }, `No insight (腹落ち) on beat${noIns.length > 1 ? 's' : ''} ${noIns.map((b) => b.n).join(', ')}`, { beats: noIns.map((b) => b.id) });
  const noLink = beats.slice(0, -1).filter((b) => !b.fields.some((f) => f.role === 'link' && f.value));
  if (noLink.length) add('info', 'no-link', { beats: noLink.map((b) => b.n).join(', ') }, `No link to the next beat (つなぎ) on beat${noLink.length > 1 ? 's' : ''} ${noLink.map((b) => b.n).join(', ')}`, { beats: noLink.map((b) => b.id) });
  const content = (facts || []).filter((f) => !f.hidden && !f.cover);
  for (const b of beats) {
    const k = b.slides.filter((s) => facts[s - 1] && !facts[s - 1].hidden && !facts[s - 1].cover).length;
    if (k > 4) add('info', 'beat-long', { beat: beatName(b), count: k }, `Beat ${beatName(b)} runs over ${k} slides — one beat for several points?`, { beats: [b.id], slides: [b.slide] });
  }
  const skel = beats.filter((b) => b.slides.every((s) => isSkeleton(model.blocks[s].text)));
  if (skel.length) add('info', 'beat-skeleton', { beats: skel.map((b) => b.n).join(', ') }, `No slide made yet for beat${skel.length > 1 ? 's' : ''} ${skel.map(beatName).join(', ')}`, { beats: skel.map((b) => b.id), slides: skel.map((b) => b.slide) });
  if (beats.length) {
    const first = Math.min(...[...beats, ...model.branches].map((b) => b.slide));
    const pre = content.filter((f) => f.slide < first).map((f) => f.slide);
    if (pre.length) add('warn', 'before-first-beat', { pages: pagesText(facts, pre) }, `${pagesText(facts, pre)} ${pre.length > 1 ? 'come' : 'comes'} before the first beat — in no beat`, { slides: pre });
  }
  for (const x of model.branches) {
    if (x.from && !beats.some((b) => b.id === x.from)) add('warn', 'branch-from-unknown', { branch: x.title || x.id, from: x.from }, `The branch ${x.title || x.id} goes off from "${x.from}", which is no beat`, { slides: [x.slide] });
  }

  const rank = { error: 0, warn: 1, info: 2 };
  findings.sort((a, b) => rank[a.level] - rank[b.level]);
  // the story's own counts; the graphs' findings (kg-*, but not kg-unreadable — the deck's reference) apart
  const ofGraph = (f) => f.code.startsWith('kg-') && f.code !== 'kg-unreadable';
  const count = (lv) => findings.filter((f) => f.level === lv && !ofGraph(f)).length;
  const countKg = (lv) => findings.filter((f) => f.level === lv && ofGraph(f)).length;
  const refsVisited = new Set(beats.flatMap((b) => b.knowledge.filter((e) => e.ref).map((e) => e.ref)));
  return {
    summary: {
      beats: beats.length,
      branches: model.branches.length,
      contentSlides: content.length,
      slidesInBeats: content.filter((f) => model.owner[f.slide] && model.owner[f.slide].t === 'beat').length,
      slidesInNoBeat: content.filter((f) => !model.owner[f.slide]).length,
      knowledgeFiles: (kgs || []).length,
      kgNodes: idx.byId.size,
      visited: refsVisited.size,
      local: new Set(beats.flatMap((b) => b.knowledge.filter((e) => !e.ref).map((e) => e.name))).size,
      assumed: assumed.size,
      goals: goals.length,
      goalsReached: reached,
      errors: count('error'), warnings: count('warn'), notes: count('info'),
      kgErrors: countKg('error'), kgWarnings: countKg('warn'), kgNotes: countKg('info'),
    },
    findings,
  };
}

// ---- the view (the Story panel, the MCP tools) --------------------------------------------------

/** The story as a reader sees it: the sheet, the beats with their slides and knowledge,
 *  the branches, the slides, the map (the graphs' nodes and edges, the route, the side
 *  paths) and the analysis. `kgs` = [{written, path, ok, error?, model}] (the service
 *  reads them); `positions` = where the person put the deck's own words on the map. */
function storyView(text0, kgs = [], positions = {}) {
  const model = parseDeckStory(text0);
  const texts = model.blocks.map((b) => b.text);
  const facts = review.slideFacts(texts);
  const idx = kgIndex(kgs);
  resolveAliases(model, idx);
  const entryView = (e) => {
    const hit = e.ref ? idx.byId.get(e.ref) : null;
    return { key: entryKey(e), ref: e.ref, name: e.name, note: e.note, raw: e.raw, label: hit ? hit.node.label : (e.ref ? `#${e.ref}` : e.name), kg: hit ? hit.path : null, known: !!hit, ...(e.renamedFrom ? { renamedFrom: e.renamedFrom } : {}), ...(e.malformed ? { malformed: true } : {}) };
  };
  const pageOf = (s) => (facts[s - 1] ? facts[s - 1].page : null);
  const beats = model.beats.map((b) => ({
    id: b.id, n: b.n, title: b.title, explicitId: b.explicitId, kind: b.kind,
    slide: b.slide, slides: b.slides, pages: b.slides.map(pageOf).filter((p) => p != null),
    knowledge: b.knowledge.map(entryView),
    fields: b.fields.map((f) => ({ label: f.label, value: f.value, role: f.role })),
    sidePaths: b.sidePaths.map((p) => ({ path: p.path.map(entryView), label: p.label, raw: p.raw })),
    notes: b.notes,
    skeleton: b.slides.every((s) => isSkeleton(model.blocks[s].text)),
  }));
  const branches = model.branches.map((x) => ({
    id: x.id, n: x.n, title: x.title, explicitId: x.explicitId, slide: x.slide, slides: x.slides, pages: x.slides.map(pageOf).filter((p) => p != null),
    from: x.from, purpose: x.purpose, knowledge: x.knowledge.map(entryView), fields: x.fields.map((f) => ({ label: f.label, value: f.value, role: f.role })),
  }));
  const sheet = model.sheet ? { text: model.sheet.text, goals: model.sheet.goals.map(entryView), assumed: model.sheet.assumed.map(entryView) } : null;
  const analysis = analyzeStory(model, kgs, facts);

  // the map
  const nodes = new Map();
  const keyOfRef = (ref) => `#${ref}`;
  for (const k of kgs || []) {
    if (!k || !k.ok || !k.model) continue;
    for (const n of k.model.nodes) {
      const key = keyOfRef(n.id);
      if (nodes.has(key)) continue;
      // where the graph puts it — or the deck's own place for it (a read-only graph's node
      // moved on this deck's map is kept in the deck's records)
      const own = positions && positions[key];
      nodes.set(key, {
        key, ref: n.id, local: false, kg: k.path, label: n.label, kind: n.kind, level: n.level || 1, summary: n.summary, content: n.content, sources: n.sources,
        urls: n.urls || '', ...(n.urls ? { links: kgLib.urlLinks(n.urls) } : {}),
        ...(n.origin ? { origin: n.origin } : {}), ...(n.tags && n.tags.length ? { tags: n.tags } : {}), ...(n.aliases && n.aliases.length ? { aliases: n.aliases } : {}),
        // the frame it is drawn in (its map key; a frame the map cannot use stays written: groupBad)
        ...(n.frame ? { group: keyOfRef(n.frame) } : {}), ...(n.group && !n.frame ? { groupBad: n.group } : {}),
        ...(kgLib.lookOf(n.style) ? { style: kgLib.lookOf(n.style) } : {}),
        x: own ? own.x : n.x, y: own ? own.y : n.y, visits: [], sideOf: [], assumed: false, goal: false,
      });
    }
  }
  // a frame is a node of the same graph (an id two graphs share is the first graph's on the map)
  for (const nd of nodes.values()) if (nd.group && (!nodes.has(nd.group) || nodes.get(nd.group).kg !== nd.kg)) delete nd.group;
  const touch = (e) => {
    const key = entryKey(e);
    if (!nodes.has(key)) {
      const p = positions && positions[key];
      nodes.set(key, {
        key, ref: e.ref || null, local: !e.ref, missing: !!e.ref, kg: null, label: e.ref ? `#${e.ref}` : e.name, kind: '', level: 1, summary: '', content: '', sources: '', urls: '',
        x: p ? p.x : null, y: p ? p.y : null, visits: [], sideOf: [], assumed: false, goal: false,
      });
    }
    return nodes.get(key);
  };
  const edges = [];
  for (const k of kgs || []) {
    if (!k || !k.ok || !k.model) continue;
    for (const e of k.model.edges) {
      if (!nodes.has(keyOfRef(e.source)) || !nodes.has(keyOfRef(e.target))) continue;
      edges.push({
        type: 'kg', source: keyOfRef(e.source), target: keyOfRef(e.target), relation: e.relation, line: e.line || 'solid', head: e.head || 'end',
        ...(e.note ? { note: e.note } : {}), ...(e.origin ? { origin: e.origin } : {}), ...(e.tags && e.tags.length ? { tags: e.tags } : {}), kg: k.path,
      });
    }
  }
  if (model.sheet) {
    for (const e of model.sheet.assumed) touch(e).assumed = true;
    for (const e of model.sheet.goals) touch(e).goal = true;
  }
  const route = [];
  model.beats.forEach((b) => { for (const e of b.knowledge) { const nd = touch(e); if (!nd.visits.includes(b.n)) nd.visits.push(b.n); route.push({ key: nd.key, beat: b.n, beatId: b.id }); } });
  for (let i = 0; i + 1 < route.length; i++) {
    if (route[i].key === route[i + 1].key) continue;
    edges.push({ type: 'route', source: route[i].key, target: route[i + 1].key, beat: route[i + 1].beat, from: route[i].beat, step: i + 1 });
  }
  model.beats.forEach((b) => {
    const last = b.knowledge.length ? entryKey(b.knowledge[b.knowledge.length - 1]) : null;
    b.sidePaths.forEach((p, pi) => {
      let prev = last;
      let labelled = false;
      p.path.forEach((e) => {
        const nd = touch(e);
        if (!nd.sideOf.includes(b.n)) nd.sideOf.push(b.n);
        if (prev && prev !== nd.key) {
          edges.push({ type: 'side', source: prev, target: nd.key, beat: b.n, path: pi, ...(!labelled && p.label ? { label: p.label } : {}) });
          labelled = true;
        }
        prev = nd.key;
      });
    });
  });
  model.branches.forEach((x) => {
    const fromBeat = model.beats.find((b) => b.id === x.from);
    let prev = fromBeat && fromBeat.knowledge.length ? entryKey(fromBeat.knowledge[fromBeat.knowledge.length - 1]) : null;
    let labelled = false;
    x.knowledge.forEach((e) => {
      const nd = touch(e);
      if (!nd.sideOf.includes(`branch:${x.id}`)) nd.sideOf.push(`branch:${x.id}`);
      if (prev && prev !== nd.key) {
        edges.push({ type: 'side', source: prev, target: nd.key, branch: x.id, ...(!labelled && (x.purpose || x.title) ? { label: x.purpose || x.title } : {}) });
        labelled = true;
      }
      prev = nd.key;
    });
  });

  const slides = facts.map((f) => {
    const o = model.owner[f.slide];
    return { slide: f.slide, id: f.id, page: f.page, heading: f.heading, hidden: f.hidden, cover: f.cover, beat: o && o.t === 'beat' ? o.id : null, branch: o && o.t === 'branch' ? o.id : null };
  });
  return {
    lang: model.lang,
    knowledge: model.knowledge ? model.knowledge.paths : [],
    sheet,
    beats,
    branches,
    slides,
    map: { nodes: [...nodes.values()], edges },
    analysis,
  };
}

/** What the presenter shows for the slide on screen (SYNC_STATE `flow`). */
function presenterBeats(text) {
  const model = parseDeckStory(text);
  const pick = (b, role) => { const f = b.fields.find((x) => x.role === role && x.value); return f ? f.value : ''; };
  return model.beats.map((b) => ({
    n: b.n, title: b.title, kind: b.kind, from: b.slide, to: b.slides[b.slides.length - 1] || b.slide,
    question: pick(b, 'question'), insight: pick(b, 'insight'), link: pick(b, 'link'),
  }));
}

// ---- editing --------------------------------------------------------------------------------------

const splice = (text, start, end, insert) => text.slice(0, start) + insert + text.slice(end);
/** Remove a directive (and its line when nothing else is on it). */
function cut(text, at) {
  let s = at.start;
  let e = at.end;
  const lineStart = text.lastIndexOf('\n', s - 1) + 1;
  const lineEnd = text.indexOf('\n', e);
  const le = lineEnd < 0 ? text.length : lineEnd;
  if (!text.slice(lineStart, s).trim() && !text.slice(e, le).trim()) { s = lineStart; e = lineEnd < 0 ? le : le + 1; }
  return splice(text, s, e, '');
}
/** Put a directive at the top of a slide's block (after its leading blank lines), or after
 *  `afterEnd` (the end of a directive already there). */
function putInBlock(text, block, comment, afterEnd) {
  if (afterEnd != null) return splice(text, afterEnd, afterEnd, `\n${comment}`);
  const body = text.slice(block.start, block.end);
  const lead = /^\s*/.exec(body)[0];
  const nl = lead.lastIndexOf('\n');
  const at = block.start + (nl >= 0 ? nl + 1 : 0);
  if (!body.trim()) return splice(text, block.start, block.end, `${block.start > 0 ? '\n' : ''}${comment}\n`);
  return splice(text, at, at, `${comment}\n`);
}
/** Put a directive at the end of the meta page (before its trailing blank lines). */
function putInMeta(text, block, comment) {
  const body = text.slice(block.start, block.end);
  const at = block.start + body.replace(/\s+$/, '').length;
  return splice(text, at, at, `${at > 0 ? '\n' : ''}${comment}`);
}
/** A new slide holding `comment`, after slide `after` (0 = right after the meta page). */
function newSlideAfter(text, blocks, after, comment) {
  const b = blocks[after];
  const at = b.start + b.text.replace(/\s+$/, '').length;
  const tail = text.slice(at);
  // the last block: the file's final newline stays last
  if (after === blocks.length - 1) return `${text.slice(0, at)}\n\n---\n\n${comment}\n${tail.replace(/^\s+/, '')}`;
  return splice(text, at, at, `\n\n---\n\n${comment}`);
}

// ---- what an operation is given ---------------------------------------------------------------
// Ops come as JSON — from an AI through MCP above all —, and a value the deck holds as text may
// arrive as an object: String() of it wrote "[object Object]" into the deck (2026-12-22, the
// author: a side path given as an object — {path: […], label}, the very form patch_story's
// description showed — came out as `- 枝: [object Object]`). An entry and a side path are taken
// as objects too; any other value where text belongs goes through textArg (knowledge.cjs), which
// refuses an object saying what was got.

const ENTRY_FORMS = 'an entry is "#id" (a node of a graph), "#id（note）" or the deck\'s own words — or {"ref": "id", "note": "…"} / {"name": "words"}';
/** One entry as the deck writes it: from its text, or from {ref|id, note?} (a graph node's id)
 *  / {name, note?} (the deck's own words) — the shape of the story view's entries (with `raw`). */
function entryText(v, where) {
  if (v == null || v === '') return '';
  if (typeof v !== 'object') return oneLine(textArg(v, where, 'an entry'));
  if (Array.isArray(v)) throw new Error(`${where}: ${ENTRY_FORMS} — got ${shownArg(v)}`);
  const pick = (...keys) => {
    for (const k of keys) { const s = oneLine(textArg(v[k], where, `an entry's "${k}"`)); if (s) return s; }
    return '';
  };
  const note = pick('note');
  const ref = pick('ref', 'id').replace(/^#/, '');
  const name = ref ? '' : pick('name');
  if (ref || name) return `${ref ? `#${ref}` : name}${note ? `（${note}）` : ''}`;
  const raw = pick('raw');
  if (raw) return raw;
  throw new Error(`${where}: ${ENTRY_FORMS} — got ${shownArg(v)}`);
}
/** Entries: a list (texts or entry objects), one entry object, or a text with commas between
 *  them (a comma inside brackets does not split). */
function makeEntries(list, where = 'entries') {
  if (list == null || list === '') return [];
  const items = Array.isArray(list) ? list : typeof list === 'object' ? [list] : splitTop(textArg(list, where, 'the entries'));
  return items.map((s) => entryText(s, where)).filter(Boolean);
}
function checkEntries(list, where) {
  for (const s of list) { const e = parseEntry(s); if (e.malformed) throw new Error(`${where}: "${s}" — an id after # is letters, digits, _ . - only`); }
  return list;
}

const SIDE_FORMS = 'a side path is "#a → #b（label）" or {"path": ["#a", "#b"], "label": "…"}';
const ARROWS = /\s*(?:→|->|⇒|=>)\s*/;
/** One side path as the deck writes it (`#a → #b（label）`): from that text, from
 *  {path: [entries] or "#a → #b", label?} (the form patch_story's description gives), or
 *  from a list of entries. */
function sidePathText(v, where) {
  if (v == null || v === '') return '';
  if (typeof v === 'string') return oneLine(v);
  let path = null;
  let label = '';
  if (Array.isArray(v)) path = v;
  else if (typeof v === 'object') {
    if (Array.isArray(v.path)) path = v.path;
    else if (typeof v.path === 'string') path = [v.path];
    label = oneLine(textArg(v.label, where, 'a side path\'s "label"'));
  }
  if (!path) throw new Error(`${where}: give the side path's "path" (the entries it goes through) — ${SIDE_FORMS} — got ${shownArg(v)}`);
  // an item "#a → #b" in the list: its entries (as the deck's text splits them)
  const entries = checkEntries(path.flatMap((e) => (typeof e === 'string' ? e.split(ARROWS) : [e])).map((e) => entryText(e, where)).filter(Boolean), where);
  if (!entries.length) throw new Error(`${where}: the side path's "path" names no entry — ${SIDE_FORMS}`);
  return `${entries.join(' → ')}${label ? `（${label}）` : ''}`;
}
/** A beat's side paths: a list (texts, objects, lists of entries), one object, or a text with
 *  commas between paths. */
function sidePathsOf(list, where) {
  if (list == null || list === '') return [];
  const items = Array.isArray(list) ? list : typeof list === 'object' ? [list] : splitTop(textArg(list, where, 'sidePaths'));
  return items.map((s) => sidePathText(s, where)).filter(Boolean);
}
/** `fields` = {label: value}: each value one line of text (null = the line goes). */
function fieldsOf(fields, where) {
  if (fields == null) return {};
  if (typeof fields !== 'object' || Array.isArray(fields)) throw new Error(`${where}: fields is {label: value}, e.g. {"問い": "…", "腹落ち": "…"} — got ${shownArg(fields)}`);
  const out = {};
  for (const [label, v] of Object.entries(fields)) out[label] = v === null ? null : textArg(v, where, `field "${label}"`);
  return out;
}

/** A beat's items with fields set (value '' / null = the line goes; a new one is added
 *  after the beat's last field). `label` may be a role name (question, insight …): the
 *  beat's own label for it is used, else the deck's language's. */
function setItem(items, label, value, lang) {
  const role = ROLE_RE[label] ? label : roleOf(label);
  const lab = ROLE_RE[label] ? LABELS[lang][label] : label;
  const idx = items.findIndex((it) => it.type === 'field' && (role ? roleOf(it.label) === role : it.label === label));
  const v = value == null ? '' : oneLine(value);
  if (idx >= 0) {
    // further lines of the same role go with it
    for (let i = items.length - 1; i > idx; i--) if (items[i].type === 'field' && (role ? roleOf(items[i].label) === role : items[i].label === label)) items.splice(i, 1);
    if (!v) items.splice(idx, 1);
    else items[idx] = { ...items[idx], value: v };
    return items;
  }
  if (!v) return items;
  let at = -1;
  items.forEach((it, i) => { if (it.type === 'field') at = i; });
  const bullet = (items.find((it) => it.type === 'field') || {}).bullet || '- ';
  items.splice(at + 1, 0, { type: 'field', bullet, label: lab, colon: ':', value: v });
  return items;
}
const ORDER = ['kind', 'knowledge', 'question', 'device', 'insight', 'link', 'time', 'branch'];
/** A new beat's items, in the usual order. */
function newItems(op, lang) {
  const items = [];
  const L = LABELS[lang];
  const put = (role, v) => { if (v != null && String(v).trim()) items.push({ type: 'field', bullet: '- ', label: L[role], colon: ':', value: oneLine(v) }); };
  put('kind', op.kind);
  const k = makeEntries(op.knowledge || []);
  if (k.length) put('knowledge', k.join(', '));
  const fields = op.fields || {};
  for (const role of ORDER.slice(2, 7)) {
    const key = Object.keys(fields).find((x) => x === role || roleOf(x) === role);
    if (key) put(role, fields[key]);
  }
  for (const [label, v] of Object.entries(fields)) if (!ORDER.includes(label) && !roleOf(label) && v) items.push({ type: 'field', bullet: '- ', label, colon: ':', value: oneLine(v) });
  for (const b of op.sidePaths || op.branches || []) put('branch', b);
  return items;
}

/** Ids a new beat may take: `want` when free, else b<k>. */
function freshBeatId(model, want) {
  const taken = new Set([...model.beats, ...model.branches].map((x) => x.id));
  if (want) {
    if (!ID_OK.test(want)) throw new Error(`id "${want}" is not a name (letters, digits, _ . - only)`);
    if (taken.has(want)) throw new Error(`id "${want}" is taken`);
    return want;
  }
  return '';
}

/** Rewrite entries in every story directive (a node renamed in its graph, a deck word made
 *  a node). `match(entry)` → the new entry text or null. */
function rewriteEntries(text, match) {
  let model = parseDeckStory(text);
  let out = model.text;
  const jobs = [];
  const fix = (value) => splitTop(value).map((s) => { const e = parseEntry(s); const r = match(e); return r == null ? s : (e.note ? `${r}（${e.note}）` : r); }).join(', ');
  const fixPath = (value) => {
    const { head, note } = trailingNote(value);
    const parts = String(head).split(/\s*(?:→|->|⇒|=>)\s*/).map((x) => { const e = parseEntry(x.trim()); const r = match(e); return r == null ? x.trim() : r; });
    return `${parts.join(' → ')}${note ? `（${note}）` : ''}`;
  };
  for (const x of [...model.beats, ...model.branches]) {
    let changed = false;
    const items = x.items.map((it) => {
      if (it.type !== 'field') return it;
      const role = roleOf(it.label);
      if (role === 'knowledge') { const v = fix(it.value); if (v !== it.value) { changed = true; return { ...it, value: v }; } }
      if (role === 'branch') { const v = fixPath(it.value); if (v !== it.value) { changed = true; return { ...it, value: v }; } }
      return it;
    });
    if (changed) jobs.push({ at: x, comment: serializeBody(model.beats.includes(x) ? 'beat' : 'branch', { title: x.title, id: x.explicitId ? x.id : '', items }) });
  }
  if (model.sheet) {
    const lines = model.sheet.text.split('\n').map((l) => {
      const f = FIELD_RE.exec(l);
      if (!f) return l;
      const role = roleOf(f[2]);
      if (role !== 'goal' && role !== 'assumed') return l;
      const v = fix(f[4]);
      return v === f[4].trim() ? l : `${f[1]}${f[2]}${f[3]} ${v}`;
    });
    const t = lines.join('\n');
    if (t !== model.sheet.text) jobs.push({ at: model.sheet, comment: `<!-- @story:\n${escC(t)}\n-->` });
  }
  jobs.sort((a, b) => b.at.start - a.at.start);
  for (const j of jobs) out = splice(out, j.at.start, j.at.end, j.comment);
  model = null;
  return { text: out, changed: jobs.length };
}

/**
 * Apply edit operations to a deck's text. Ops (each sees the result of the ones before):
 *  - {op:'setSheet', text}                       the @story sheet ('' removes it)
 *  - {op:'setSheetField', field:'goal'|'assumed', entries:[…]}
 *  - {op:'setKnowledgeFiles', paths:[…]}         the @knowledge line ([] removes it)
 *  - {op:'addBeat', title, id?, kind?, knowledge?:[…], fields?:{label: value}, sidePaths?:[…],
 *        slide?: n  (on that slide)  |  after?: beatId | null  (a new slide after that beat's
 *        slides; null = before the first beat; neither = at the end of the deck)}
 *  - {op:'setBeat', id, title?, kind?, knowledge?:[…], fields?:{label: value | null}, sidePaths?:[…], newId?}
 *  - {op:'removeBeat', id}                       the directive; a slide left empty goes too
 *  - {op:'moveBeat', id, after: beatId | null}   its slides move (null = before the first beat)
 *  - {op:'setBeatSlide', id, slide}              the beat starts on another slide
 *  - {op:'visit', beat, entry, index?} / {op:'unvisit', beat, key}   one knowledge entry
 *  - {op:'addSidePath', beat, path:[…], label?} / {op:'removeSidePath', beat, index}
 *  - {op:'addBranch', title, from?, purpose?, knowledge?:[…], slide?: n | after?: beatId}
 *  - {op:'setBranch', id, title?, from?, purpose?, knowledge?:[…], fields?:{label: value | null}} / {op:'removeBranch', id}
 *  - {op:'renameRef', from, to}                  #from → #to everywhere (a node renamed)
 *  - {op:'promote', name, to}                    the deck's word `name` → #to everywhere
 *  - {op:'importFlow', flowText, replace?}       a retired flow file moved into the deck
 *  - {op:'clearStory'}                           every @story / @beat / @branch removed
 * An entry is its text ("#id", "#id（note）", the deck's words) or {ref|id|name, note?}; a side
 * path is its text ("#a → #b（label）") or {path: [entries], label?}. Every other value where text
 * belongs is text: an object there is refused (String() of it wrote "[object Object]").
 * Returns { text, created: [ids], report? (importFlow), written? (setBeatSlides: per op, the beat and
 * its slides now) }; throws an Error naming the op that cannot apply.
 */
function applyStoryOps(text0, ops) {
  let text = normalize(text0);
  const created = [];
  let report = null;
  const written = [];
  const list = Array.isArray(ops) ? ops : [ops];
  list.forEach((op, k) => {
    const where = `op ${k + 1} (${op && op.op})`;
    if (!op || typeof op !== 'object') throw new Error(`${where}: not an object`);
    const model = parseDeckStory(text);
    const lang = model.lang;
    const L = LABELS[lang];
    const beat = (id) => { const s = textArg(id, where, 'a beat id'); const b = model.beats.find((x) => x.id === s); if (!b) throw new Error(`${where}: no beat "${s}"`); return b; };
    const branch = (id) => { const s = textArg(id, where, 'a branch id'); const b = model.branches.find((x) => x.id === s); if (!b) throw new Error(`${where}: no branch "${s}"`); return b; };
    const rewrite = (x, name, patch) => {
      const body = { title: patch.title != null ? patch.title : x.title, id: patch.id !== undefined ? patch.id : (x.explicitId ? x.id : ''), items: patch.items || x.items };
      text = splice(text, x.start, x.end, serializeBody(name, body));
    };
    // a field that has its own argument (a beat's knowledge / kind / side paths, a branch's
    // knowledge / from / purpose) is refused in `fields` — it was dropped without a word
    const ownArgs = (fields, roles, says) => {
      for (const label of Object.keys(fields)) {
        const role = ROLE_RE[label] ? label : roleOf(label);
        if (roles.includes(role)) throw new Error(`${where}: "${label}" is set with ${says}`);
      }
      return fields;
    };
    switch (op.op) {
      case 'setSheet': {
        const v = textArg(op.text, where, 'text').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
        if (model.sheet) text = v ? splice(text, model.sheet.start, model.sheet.end, `<!-- @story:\n${escC(v)}\n-->`) : cut(text, model.sheet);
        else if (v) text = putInMeta(text, model.blocks[0], `<!-- @story:\n${escC(v)}\n-->`);
        break;
      }
      case 'setSheetField': {
        const role = op.field === 'assumed' ? 'assumed' : op.field === 'goal' ? 'goal' : null;
        if (!role) throw new Error(`${where}: field is "goal" or "assumed"`);
        const entries = checkEntries(makeEntries(op.entries, where), where);
        const lines = model.sheet ? model.sheet.text.split('\n') : [];
        const i = lines.findIndex((l) => { const f = FIELD_RE.exec(l); return f && roleOf(f[2]) === role; });
        for (let j = lines.length - 1; j > i && i >= 0; j--) { const f = FIELD_RE.exec(lines[j]); if (f && roleOf(f[2]) === role) lines.splice(j, 1); }
        if (i >= 0) {
          if (entries.length) { const f = FIELD_RE.exec(lines[i]); lines[i] = `${f[1]}${f[2]}${f[3]} ${entries.join(', ')}`; }
          else lines.splice(i, 1);
        } else if (entries.length) {
          // after the other field lines at the top, else first
          let at = 0;
          while (at < lines.length && FIELD_RE.test(lines[at])) at++;
          lines.splice(at, 0, `- ${L[role]}: ${entries.join(', ')}`);
        }
        const v = lines.join('\n').replace(/\s+$/, '');
        if (model.sheet) text = v ? splice(text, model.sheet.start, model.sheet.end, `<!-- @story:\n${escC(v)}\n-->`) : cut(text, model.sheet);
        else if (v) text = putInMeta(text, model.blocks[0], `<!-- @story:\n${escC(v)}\n-->`);
        break;
      }
      case 'setKnowledgeFiles': {
        const paths = (Array.isArray(op.paths) ? op.paths : [op.paths]).map((p) => oneLine(textArg(p, where, 'a path'))).filter(Boolean);
        for (const p of paths) if (!kgLib.KG_RE.test(p)) throw new Error(`${where}: "${p}" is not a knowledge graph (*.kg.json)`);
        const line = paths.length ? `<!-- @knowledge ${escC(paths.join(', '))} -->` : '';
        if (model.knowledge) text = line ? splice(text, model.knowledge.start, model.knowledge.end, line) : cut(text, model.knowledge);
        else if (line) {
          // at the top of the meta page, after its first line of directives
          const b = model.blocks[0];
          text = putInMeta(text, b, line);
        }
        break;
      }
      case 'addBeat': {
        const title = oneLine(textArg(op.title, where, 'title'));
        const id = freshBeatId(model, op.id ? textArg(op.id, where, 'id') : '');
        const items = newItems({
          kind: textArg(op.kind, where, 'kind'), fields: ownArgs(fieldsOf(op.fields, where), ['knowledge', 'kind', 'branch'], 'knowledge / kind / sidePaths'),
          knowledge: checkEntries(makeEntries(op.knowledge, where), where), sidePaths: sidePathsOf(op.sidePaths, where),
        }, lang);
        const comment = serializeBody('beat', { title, id, items });
        if (op.slide != null) {
          const s = Number(op.slide);
          if (!Number.isInteger(s) || s < 1 || s >= model.blocks.length) throw new Error(`${where}: slide is 1 … ${model.blocks.length - 1}`);
          const onIt = [...model.beats, ...model.branches].filter((x) => x.slide === s).sort((a, b) => a.end - b.end);
          text = putInBlock(text, model.blocks[s], comment, onIt.length ? onIt[onIt.length - 1].end : null);
        } else {
          let after;
          if (op.after === undefined) after = model.blocks.length - 1;
          else if (op.after === null) {
            const first = model.beats[0];
            after = first ? first.slide - 1 : model.blocks.length - 1;
          } else {
            const b = beat(op.after);
            after = b.slides[b.slides.length - 1] || b.slide;
          }
          text = newSlideAfter(text, model.blocks, after, comment);
        }
        // its id: as given, else its place once read again
        const again = parseDeckStory(text);
        const made = id ? again.beats.find((x) => x.id === id) : again.beats.find((x) => !model.beats.some((y) => y.start === x.start && y.title === x.title) && x.title === title);
        created.push(made ? made.id : '');
        break;
      }
      case 'setBeat': {
        const b = beat(op.id);
        let items = b.items.map((it) => ({ ...it }));
        if (op.kind !== undefined) items = setItem(items, 'kind', textArg(op.kind, where, 'kind'), lang);
        if (op.knowledge !== undefined) items = setItem(items, 'knowledge', checkEntries(makeEntries(op.knowledge, where), where).join(', '), lang);
        if (op.sidePaths !== undefined) {
          const paths = sidePathsOf(op.sidePaths, where);
          items = items.filter((it) => !(it.type === 'field' && roleOf(it.label) === 'branch'));
          for (const p of paths) items = [...items, { type: 'field', bullet: '- ', label: L.branch, colon: ':', value: p }];
        }
        for (const [label, v] of Object.entries(ownArgs(fieldsOf(op.fields, where), ['knowledge', 'kind', 'branch'], 'knowledge / kind / sidePaths'))) {
          items = setItem(items, label, v, lang);
        }
        let id;
        if (op.newId !== undefined) {
          const nid = textArg(op.newId, where, 'newId');
          if (nid && nid !== b.id) { if (!ID_OK.test(nid)) throw new Error(`${where}: id "${nid}" is not a name`); if ([...model.beats, ...model.branches].some((x) => x.id === nid)) throw new Error(`${where}: id "${nid}" is taken`); }
          id = nid;
        }
        rewrite(b, 'beat', { title: op.title != null ? oneLine(textArg(op.title, where, 'title')) : null, items, ...(id !== undefined ? { id } : {}) });
        break;
      }
      case 'removeBeat': {
        const b = beat(op.id);
        text = cut(text, b);
        // a slide that held only this beat goes with it
        const again = parseDeckStory(text);
        const blk = again.blocks[b.slide];
        if (blk && !blk.text.trim() && again.blocks.length > 2) {
          const prev = again.blocks[b.slide - 1];
          text = `${text.slice(0, prev.end)}${text.slice(blk.end)}`;
          if (b.slide === again.blocks.length - 1 && !text.endsWith('\n')) text += '\n';
        }
        break;
      }
      case 'setBeatSlide': {
        const b = beat(op.id);
        const s = Number(op.slide);
        if (!Number.isInteger(s) || s < 1 || s >= model.blocks.length) throw new Error(`${where}: slide is 1 … ${model.blocks.length - 1}`);
        if (s === b.slide) break;
        const comment = text.slice(b.start, b.end);
        const without = cut(text, b);
        const m2 = parseDeckStory(without);
        const onIt = [...m2.beats, ...m2.branches].filter((x) => x.slide === s).sort((a, c) => a.end - c.end);
        text = putInBlock(without, m2.blocks[s], comment, onIt.length ? onIt[onIt.length - 1].end : null);
        break;
      }
      case 'setBeatSlides': {
        // The slides of a beat written anew (the third step of the author's flow: the
        // route first, then the slides beat by beat): its slides replaced by `slides`
        // (one Markdown text each), the beat's own mark kept at the top of the first.
        const b = beat(op.beat != null ? op.beat : op.id);
        const given = Array.isArray(op.slides) ? op.slides : op.slides != null ? [op.slides] : [];
        const slides = given.map((s, i) => textArg(s, where, `slide ${i + 1} of "slides" (one Markdown text)`).replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, ''));
        if (!slides.length || slides.some((s) => !s)) throw new Error(`${where}: give "slides" — one Markdown text per slide, in order (an empty slide is not one)`);
        slides.forEach((s, i) => {
          if (blockRanges(s).length > 1) throw new Error(`${where}: slide ${i + 1} of "slides" holds a "---" line — give each slide as its own item`);
          DIR_RE.lastIndex = 0;
          if (DIR_RE.test(maskFences(s))) throw new Error(`${where}: slide ${i + 1} of "slides" holds a story mark (@beat / @branch / @story / @knowledge) — write the slides without them: the beat's mark stays on its first slide`);
        });
        const shared = [...model.beats, ...model.branches].filter((x) => x !== b && x.slide === b.slide);
        if (shared.length) throw new Error(`${where}: slide ${b.slide} also starts ${shared.map((x) => `"${x.title || x.id}"`).join(', ')} — give that one its own slide first (setBeatSlide)`);
        const first = b.slide;
        const last = b.slides[b.slides.length - 1] || b.slide;
        const comment = text.slice(b.start, b.end);
        const blocks = model.blocks.map((x) => ({ text: x.text, sep: x.sep }));
        const endsNl = text.endsWith('\n');
        const made = slides.map((s, i) => ({ text: i === 0 ? `\n${comment}\n\n${s}\n` : `\n${s}\n`, sep: '---' }));
        blocks.splice(first, last - first + 1, ...made);
        for (let i = 0; i < blocks.length - 1; i++) if (!blocks[i].sep) blocks[i].sep = '---';
        blocks[blocks.length - 1].sep = null;
        text = joinBlocks(blocks);
        if (endsNl && !text.endsWith('\n')) text += '\n';
        written.push({ beat: b.id, slides: { from: first, to: first + slides.length - 1 }, replaced: { from: first, to: last } });
        break;
      }
      case 'moveBeat': {
        const b = beat(op.id);
        const from = b.slide;
        const to = b.slides[b.slides.length - 1] || b.slide;
        const blocks = model.blocks.map((x) => ({ text: x.text, sep: x.sep }));
        const endsNl = text.endsWith('\n');
        // the beats sharing its first slide move with it
        let dest;
        if (op.after === null) {
          const first = model.beats.find((x) => x.id !== b.id && x.slide !== from);
          dest = first ? first.slide - 1 : 0;
        } else {
          const a = beat(op.after);
          if (a.id === b.id) throw new Error(`${where}: a beat cannot follow itself`);
          if (a.slide >= from && a.slide <= to) throw new Error(`${where}: "${op.after}" is inside the slides that move`);
          dest = a.slides[a.slides.length - 1] || a.slide;
        }
        if (dest >= from - 1 && dest <= to) break;   // already there
        const moving = blocks.slice(from, to + 1).map((x) => ({ ...x, text: x.text.replace(/\s+$/, '\n') }));
        const rest = blocks.slice(0, from).concat(blocks.slice(to + 1));
        const at = dest < from ? dest + 1 : dest - (to - from + 1) + 1;
        rest.splice(at, 0, ...moving);
        for (let i = 0; i < rest.length - 1; i++) if (!rest[i].sep) rest[i].sep = '---';
        rest[rest.length - 1].sep = null;
        text = joinBlocks(rest);
        if (endsNl && !text.endsWith('\n')) text += '\n';
        break;
      }
      case 'visit': {
        const b = beat(op.beat);
        const e = checkEntries(makeEntries([op.entry], where), where)[0];
        if (!e) throw new Error(`${where}: give "entry" (#id or words)`);
        const key = entryKey(parseEntry(e));
        if (b.knowledge.some((x) => entryKey(x) === key)) break;
        const cur = b.knowledge.map((x) => x.raw);
        const i = Number.isInteger(op.index) ? Math.max(0, Math.min(cur.length, op.index)) : cur.length;
        cur.splice(i, 0, e);
        rewrite(b, 'beat', { items: setItem(b.items.map((it) => ({ ...it })), 'knowledge', cur.join(', '), lang) });
        break;
      }
      case 'unvisit': {
        const b = beat(op.beat);
        // "#id", "local:words", an entry as written ("#id（note）", words) or an entry object
        const given = op.key != null && typeof op.key === 'object' ? entryText(op.key, where) : textArg(op.key, where, 'key');
        const key = given.startsWith('local:') ? given : entryKey(parseEntry(given));
        const cur = b.knowledge.filter((x) => entryKey(x) !== key).map((x) => x.raw);
        if (cur.length === b.knowledge.length) throw new Error(`${where}: beat ${b.n} does not visit ${given}`);
        rewrite(b, 'beat', { items: setItem(b.items.map((it) => ({ ...it })), 'knowledge', cur.join(', '), lang) });
        break;
      }
      case 'addSidePath': {
        const b = beat(op.beat);
        // the op itself holds the side path: {path: [entries] or "#a → #b", label?}
        const value = sidePathText({ path: op.path, label: op.label }, where);
        const items = [...b.items.map((it) => ({ ...it }))];
        let at = -1;
        items.forEach((it, i) => { if (it.type === 'field') at = i; });
        items.splice(at + 1, 0, { type: 'field', bullet: '- ', label: L.branch, colon: ':', value });
        rewrite(b, 'beat', { items });
        break;
      }
      case 'removeSidePath': {
        const b = beat(op.beat);
        let i = -1;
        const items = b.items.filter((it) => { if (it.type === 'field' && roleOf(it.label) === 'branch' && it.value) { i++; return i !== Number(op.index); } return true; });
        if (items.length === b.items.length) throw new Error(`${where}: beat ${b.n} has no side path ${op.index}`);
        rewrite(b, 'beat', { items });
        break;
      }
      case 'addBranch': {
        const title = oneLine(textArg(op.title, where, 'title'));
        const id = freshBeatId(model, op.id ? textArg(op.id, where, 'id') : '');
        const items = [];
        const from = textArg(op.from, where, 'from');
        if (from) { beat(from); items.push({ type: 'field', bullet: '- ', label: L.from, colon: ':', value: from }); }
        const purpose = oneLine(textArg(op.purpose, where, 'purpose'));
        if (purpose) items.push({ type: 'field', bullet: '- ', label: L.purpose, colon: ':', value: purpose });
        const kn = checkEntries(makeEntries(op.knowledge, where), where);
        if (kn.length) items.push({ type: 'field', bullet: '- ', label: L.knowledge, colon: ':', value: kn.join(', ') });
        const comment = serializeBody('branch', { title, id, items });
        if (op.slide != null) {
          const s = Number(op.slide);
          if (!Number.isInteger(s) || s < 1 || s >= model.blocks.length) throw new Error(`${where}: slide is 1 … ${model.blocks.length - 1}`);
          text = putInBlock(text, model.blocks[s], comment, null);
        } else {
          const a = op.after != null ? beat(op.after) : null;
          text = newSlideAfter(text, model.blocks, a ? (a.slides[a.slides.length - 1] || a.slide) : model.blocks.length - 1, comment);
        }
        const again = parseDeckStory(text);
        const made = id ? again.branches.find((x) => x.id === id) : again.branches.find((x) => !model.branches.some((y) => y.title === x.title && y.slide === x.slide) && x.title === title);
        created.push(made ? made.id : '');
        break;
      }
      case 'setBranch': {
        const x = branch(op.id);
        let items = x.items.map((it) => ({ ...it }));
        if (op.from !== undefined) { const from = textArg(op.from, where, 'from'); if (from) beat(from); items = setItem(items, 'from', from, lang); }
        if (op.purpose !== undefined) items = setItem(items, 'purpose', textArg(op.purpose, where, 'purpose'), lang);
        if (op.knowledge !== undefined) items = setItem(items, 'knowledge', checkEntries(makeEntries(op.knowledge, where), where).join(', '), lang);
        // its other fields (they were dropped without a word, though the tool's notes offered them)
        for (const [label, v] of Object.entries(ownArgs(fieldsOf(op.fields, where), ['knowledge', 'from', 'purpose'], 'knowledge / from / purpose'))) {
          items = setItem(items, label, v, lang);
        }
        rewrite(x, 'branch', { title: op.title != null ? oneLine(textArg(op.title, where, 'title')) : null, items });
        break;
      }
      case 'removeBranch': {
        const x = branch(op.id);
        text = cut(text, x);
        break;
      }
      case 'renameRef': {
        const from = textArg(op.from, where, 'from').replace(/^#/, '');
        const to = textArg(op.to, where, 'to').replace(/^#/, '');
        if (!ID_OK.test(from) || !ID_OK.test(to)) throw new Error(`${where}: from and to are ids`);
        text = rewriteEntries(text, (e) => (e.ref === from ? `#${to}` : null)).text;
        break;
      }
      case 'promote': {
        const name = oneLine(textArg(op.name, where, 'name'));
        const to = textArg(op.to, where, 'to').replace(/^#/, '');
        if (!name || !ID_OK.test(to)) throw new Error(`${where}: give name (the deck's words) and to (an id)`);
        text = rewriteEntries(text, (e) => (!e.ref && e.name === name ? `#${to}` : null)).text;
        break;
      }
      case 'clearStory': {
        text = clearStory(text);
        break;
      }
      case 'importFlow': {
        const r = importFlow(text, textArg(op.flowText, where, 'flowText'), { replace: !!op.replace });
        text = r.text;
        report = r.report;
        break;
      }
      default:
        throw new Error(`${where}: unknown op — setSheet, setSheetField, setKnowledgeFiles, addBeat, setBeat, removeBeat, moveBeat, setBeatSlide, setBeatSlides, visit, unvisit, addSidePath, removeSidePath, addBranch, setBranch, removeBranch, renameRef, promote, importFlow, clearStory`);
    }
  });
  return { text, created, ...(report ? { report } : {}), ...(written.length ? { written } : {}) };
}

/**
 * A deck's text without its story marks (@knowledge, @story, @beat, @branch) — for a
 * reader who must not see the design behind the slides yet (a reviewer reading as the
 * audience, before the story). Every slide stays (a slide of nothing but a beat stays as an
 * empty slide: the numbering never moves).
 */
function withoutStory(text0) {
  let text = normalize(text0);
  const model = parseDeckStory(text);
  const all = [...(model.knowledge ? [model.knowledge] : []), ...(model.sheet ? [model.sheet] : []), ...model.beats, ...model.branches].sort((a, b) => b.start - a.start);
  for (const x of all) text = cut(text, x);
  return text;
}

/** Every @story / @beat / @branch taken out; a slide left with nothing goes too. */
function clearStory(text0) {
  let text = normalize(text0);
  const model = parseDeckStory(text);
  const all = [...(model.sheet ? [model.sheet] : []), ...model.beats, ...model.branches].sort((a, b) => b.start - a.start);
  const emptied = new Set();
  for (const x of all) {
    text = cut(text, x);
    if (x.block > 0) emptied.add(x.block);
  }
  // drop the slides that are now blank (they held only the story: skeletons)
  const blocks = blockRanges(text);
  const keep = blocks.filter((b, i) => !(i > 0 && emptied.has(i) && !b.text.trim()));
  if (keep.length !== blocks.length) {
    const endsNl = text.endsWith('\n');
    for (let i = 0; i < keep.length - 1; i++) if (!keep[i].sep) keep[i].sep = '---';
    keep[keep.length - 1] = { ...keep[keep.length - 1], sep: null };
    text = joinBlocks(keep);
    if (endsNl && !text.endsWith('\n')) text += '\n';
  }
  return text;
}

// ---- a retired flow file, moved into the deck ------------------------------------------------------

/** The flow file (`<deck>.flow.md`) as the deck's story: the text outside its steps → the
 *  @story sheet; each step on the main line → a @beat on the first slide it names (#id,
 *  `slide N`, `p.N`), in the main line's order; a step naming no slide → a new slide (to be
 *  made) after the one before it; a step off the main line → a @branch. The step's number
 *  stays in the title (the sheet's ledger refers to steps by it); `次` and `スライド` go
 *  (the deck's order says them), every other field stays as written. */
function importFlow(deckText0, flowText, { replace = false } = {}) {
  let text = normalize(deckText0);
  const before = parseDeckStory(text);
  if ((before.beats.length || before.sheet || before.branches.length) && !replace) throw new Error('The deck already has a story (@story / @beat) — give replace: true to put the flow in its place.');
  if (replace) text = clearStory(text);
  const flow = String(flowText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const g = legacy.parseStory(flow);
  const lines = flow.split('\n');
  const blocks = blockRanges(text);
  const facts = review.slideFacts(blocks.map((b) => b.text));
  const bySlideId = new Map(facts.filter((f) => f.id).map((f) => [f.id, f.slide]));
  const byPage = new Map(facts.filter((f) => f.page).map((f) => [f.page, f.slide]));
  const lang = /[぀-ヿ一-鿿]/.test(flow) || JA_RE.test(text) ? 'ja' : 'en';
  const L = LABELS[lang];

  const firstSlideOf = (node) => {
    let best = null;
    for (const id of node.ids) if (bySlideId.has(id)) best = best == null ? bySlideId.get(id) : Math.min(best, bySlideId.get(id));
    if (best != null) return best;
    for (let i = node.start + 1; i <= node.end; i++) {
      const f = legacy.FIELD_RE.exec(lines[i] || '');
      if (!f || !/^(スライド|slides?)$/i.test(f[2].trim())) continue;
      const s = /\bslides?\s*(\d+)/i.exec(f[4]);
      if (s && Number(s[1]) >= 1 && Number(s[1]) < blocks.length) return Number(s[1]);
      const p = /\bp\.?\s*(\d+)/i.exec(f[4]);
      if (p && byPage.has(Number(p[1]))) return byPage.get(Number(p[1]));
    }
    return null;
  };
  const itemsOf = (node) => {
    const items = [];
    for (let i = node.start + 1; i <= node.end; i++) {
      const l = lines[i];
      if (!l.trim()) { if (items.length && items[items.length - 1].type !== 'blank') items.push({ type: 'blank' }); continue; }
      const f = legacy.FIELD_RE.exec(l);
      if (f) {
        const lab = f[2].trim();
        if (/^(スライド|slides?|次|next)$/i.test(lab)) continue;
        items.push({ type: 'field', bullet: f[1], label: lab, colon: f[3], value: f[4].trim() });
      } else items.push({ type: 'text', raw: l });
    }
    while (items.length && items[items.length - 1].type === 'blank') items.pop();
    return items;
  };
  const titleOf = (node) => `${node.num ? `${node.num}. ` : ''}${node.title}`;

  // the sheet: every line outside the steps (an empty "## 流れ" heading dropped)
  const inStep = new Array(lines.length).fill(false);
  for (const n of g.nodes) for (let i = n.start; i <= n.end; i++) inStep[i] = true;
  let sheetLines = lines.filter((_, i) => !inStep[i]);
  // the flow file's own title (`# 第6回（筋書きと流れ）`, renderFlow's `# <title>`): the deck
  // has its @title — only the FIRST line, when it is a level-1 heading
  const firstReal = sheetLines.findIndex((l) => l.trim());
  if (firstReal >= 0 && /^#[ \t]+\S/.test(sheetLines[firstReal])) sheetLines.splice(firstReal, 1);
  const isFlowHead = (l) => /^#{1,2}[ \t]+(流れ|flow)\s*$/i.test(l.trim());
  sheetLines = sheetLines.filter((l, i) => {
    if (!isFlowHead(l)) return true;
    for (let j = i + 1; j < sheetLines.length; j++) { if (!sheetLines[j].trim()) continue; return !/^#{1,2}[ \t]+\S/.test(sheetLines[j]); }
    return false;
  });
  const sheet = sheetLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  const { main, off } = legacy.mainOrder(g);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  // a step an aside goes off from keeps its id on its beat (the branch's `から` names it)
  const fromField = (n) => {
    for (let i = n.start + 1; i <= n.end; i++) { const f = legacy.FIELD_RE.exec(lines[i] || ''); if (f && ROLE_RE.from.test(f[2].trim())) return f[4].replace(/^#/, '').trim(); }
    return '';
  };
  const relFrom = new Map(off.map((id) => {
    const named = fromField(byId.get(id));
    return [id, (named && byId.get(named)) || g.nodes.find((x) => x.related.some((r) => r.to === id)) || null];
  }));
  const needed = new Set([...relFrom.values()].filter(Boolean).map((x) => x.id));
  const onSlide = new Map();     // slide → [comments]
  const newAfter = new Map();    // slide → [comments] (each a new slide)
  const report = { beats: 0, newSlides: 0, branches: 0, stepsWithoutSlides: [] };
  // where each placed step starts: a step without slides goes after the slides of the one
  // before it (to the slide before the next placed step's), never inside them
  const placedAt = [...main, ...off].map((id) => firstSlideOf(byId.get(id))).filter((x) => x != null);
  const endOfRange = (s) => { const nxt = placedAt.filter((x) => x > s); return nxt.length ? Math.min(...nxt) - 1 : blocks.length - 1; };
  let lastPlaced = null;
  const pendingBeforeFirst = [];
  for (const id of main) {
    const n = byId.get(id);
    const comment = serializeBody('beat', { title: titleOf(n), id: n.explicitId || needed.has(n.id) ? n.id : '', items: itemsOf(n) });
    const s = firstSlideOf(n);
    report.beats++;
    if (s != null) {
      if (!onSlide.has(s)) onSlide.set(s, []);
      onSlide.get(s).push(comment);
      if (pendingBeforeFirst.length && lastPlaced == null) { if (!newAfter.has(s - 1)) newAfter.set(s - 1, []); newAfter.get(s - 1).push(...pendingBeforeFirst.splice(0)); }
      lastPlaced = s;
    } else {
      report.newSlides++;
      report.stepsWithoutSlides.push(titleOf(n));
      if (lastPlaced == null) pendingBeforeFirst.push(comment);
      else { const at = endOfRange(lastPlaced); if (!newAfter.has(at)) newAfter.set(at, []); newAfter.get(at).push(comment); }
    }
  }
  if (pendingBeforeFirst.length) { const end = blocks.length - 1; if (!newAfter.has(end)) newAfter.set(end, []); newAfter.get(end).push(...pendingBeforeFirst); }
  for (const id of off) {
    const n = byId.get(id);
    const rel = relFrom.get(id);
    const items = itemsOf(n).filter((it) => !(it.type === 'field' && ROLE_RE.from.test(it.label)));
    if (rel && main.includes(rel.id)) items.unshift({ type: 'field', bullet: '- ', label: L.from, colon: ':', value: rel.id });
    const comment = serializeBody('branch', { title: titleOf(n), id: n.explicitId ? n.id : '', items });
    report.branches++;
    const s = firstSlideOf(n);
    if (s != null) { if (!onSlide.has(s)) onSlide.set(s, []); onSlide.get(s).push(comment); }
    else { const end = blocks.length - 1; if (!newAfter.has(end)) newAfter.set(end, []); newAfter.get(end).push(comment); report.newSlides++; }
  }
  // write: slides from the end, so the offsets before stay right
  const out = blocks.map((b) => ({ text: b.text, sep: b.sep }));
  const slidesDesc = [...new Set([...onSlide.keys(), ...newAfter.keys()])].sort((a, b) => b - a);
  for (const s of slidesDesc) {
    if (newAfter.has(s)) {
      const fresh = newAfter.get(s).map((c) => ({ text: `\n${c}\n`, sep: '---' }));
      if (s === out.length - 1) { out[s] = { ...out[s], sep: '---', text: out[s].text.replace(/\s+$/, '\n') }; fresh[fresh.length - 1].sep = null; }
      out.splice(s + 1, 0, ...fresh);
    }
    if (onSlide.has(s)) {
      const body = out[s].text;
      const lead = /^\s*/.exec(body)[0];
      const nl = lead.lastIndexOf('\n');
      const at = nl >= 0 ? nl + 1 : 0;
      out[s] = { ...out[s], text: body.trim() ? `${body.slice(0, at)}${onSlide.get(s).join('\n')}\n${body.slice(at)}` : `\n${onSlide.get(s).join('\n')}\n` };
    }
  }
  const endsNl = text.endsWith('\n');
  text = joinBlocks(out);
  if (endsNl && !text.endsWith('\n')) text += '\n';
  if (sheet) text = applyStoryOps(text, [{ op: 'setSheet', text: sheet }]).text;
  return { text, report };
}

/** The story in the retired flow format — what get_flow answers now (write_flow takes the
 *  same text back through importFlow). */
function renderFlow(text0) {
  const m = parseDeckStory(text0);
  const en = m.lang === 'en';
  const out = [];
  const deckTitle = ((/<!--\s*@title[:\s]\s*([\s\S]*?)\s*-->/.exec((m.blocks[0] && m.blocks[0].text) || '') || [])[1] || '').trim();
  out.push(`# ${deckTitle || (en ? 'Story' : 'ストーリー')}`, '');
  if (m.sheet) out.push(m.sheet.text.trim(), '');
  out.push(en ? '## Flow' : '## 流れ', '');
  // a step's id as the flow reads it: {id} when the beat has one, else s<place>
  const fid = (x, i) => (x.explicitId ? x.id : `s${i + 1}`);
  const all = [...m.beats, ...m.branches];
  const idOf = new Map(all.map((x, i) => [x, fid(x, i)]));
  m.beats.forEach((b, i) => {
    out.push(`### ${b.title || (en ? '(untitled)' : '（題なし）')}${b.explicitId ? ` {${b.id}}` : ''}`);
    const last = b.slides[b.slides.length - 1] || b.slide;
    out.push(`- ${en ? 'slides' : 'スライド'}: ${b.slide === last ? `slide ${b.slide}` : `slides ${b.slide}–${last}`}`);
    for (const it of b.items) {
      if (it.type === 'field') out.push(`${it.bullet || '- '}${it.label}${it.colon || ':'}${it.value ? ` ${it.value}` : ''}`);
      else if (it.type === 'text') out.push(it.raw);
    }
    out.push(`- ${en ? 'next' : '次'}: ${i + 1 < m.beats.length ? idOf.get(m.beats[i + 1]) : '-'}`);
    out.push('');
  });
  for (const x of m.branches) {
    out.push(`### ${x.title || x.id}${x.explicitId ? ` {${x.id}}` : ''}`);
    out.push(`- ${en ? 'slides' : 'スライド'}: slide ${x.slide}`);
    const from = m.beats.find((b) => b.id === x.from);
    if (from) out.push(`- ${en ? 'from' : 'から'}: ${idOf.get(from)}`);
    for (const it of x.items) if (it.type === 'field' && roleOf(it.label) !== 'from') out.push(`${it.bullet || '- '}${it.label}${it.colon || ':'}${it.value ? ` ${it.value}` : ''}`);
    out.push('');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/** The smallest edit turning `a` into `b`: { from, to, insert } (offsets in `a`). */
function diffEdit(a, b) {
  let i = 0;
  const n = Math.min(a.length, b.length);
  while (i < n && a[i] === b[i]) i++;
  let ea = a.length;
  let eb = b.length;
  while (ea > i && eb > i && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  return { from: i, to: ea, insert: b.slice(i, eb) };
}

module.exports = {
  LABELS, ROLE_RE, roleOf, normalize, blockRanges, parseDeckStory, parseEntry, parseEntries, entryKey, parseBranch,
  analyzeStory, storyView, presenterBeats, applyStoryOps, clearStory, importFlow, renderFlow, diffEdit,
  resolveKgPath, relativeKgPath, kgIndex, isSkeleton, escC, unescC, withoutStory,
};

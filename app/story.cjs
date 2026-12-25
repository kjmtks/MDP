'use strict';
// THE STORY OF A DECK, written IN the deck (2026-12-20; the author: 「フローファイルは廃止して、
// スライドにストーリー(フロー)を特別な記法で記述するようにする。余分な補足ファイルは極力作ら
// ない。」, 「知識グラフを主にして、それに対して、今回のスライドで採用するストーリーをそこに経路を
// 引く」, 「スライドのストーリーは分岐のない経路であるべき。だが、経路外の別の要素を意識しておき
// たいこともあるだろうから、破線で関連としての分岐のサブの枝分かれの経路も書けるように」,
// 「意識はしておくが、説明スライドは不要な場合もある。〇〇については前回の授業で扱った、のような
// ケースもある」).
//
// The ROUTE is a row of numbered STEPS, one knowledge node each (2026-12-25; the author:
// 「MDPの機能で、知識グラフのノードに番号をつけて、それを順に結ぶ経路としてスライドストーリーを
// 作る機能を実装したい。」 — one node per step, written on the slides, numbered by the slides'
// order; the route carries no fields: the audience's questions and insights belong to the story
// sheet and the script; a step may be the deck's own words, drawn in a dotted box).
//
// Knowledge is a graph (app/knowledge.cjs, `*.kg.json` files anywhere); a deck's story is ONE
// route through it, step after step. Written in the deck as directives (HTML comments — never
// drawn on a slide):
//
//   meta page   <!-- @knowledge ../統計の基礎.kg.json -->       the graphs it walks (from the
//                                                               deck's folder; /x = the workspace's)
//               <!-- @story:                                   the story sheet: free Markdown;
//               - ゴール: #ttest2                              `ゴール` = where the route must get,
//               - 前提: #var（前回の授業で扱った）              `前提` = known already (kept in mind,
//               …the author's sheet…                             no slide needed)
//               -->
//   a slide     <!-- @step: #se -->                            a STEP of the route: the node it
//                                                               visits (#id = a node of a graph,
//                                                               other words = this deck's own), from
//                                                               this slide to the next step's
//               <!-- @step: #clt                               a step that keeps something in mind
//               - 枝: #non-normal（質疑で聞かれたら）              off the route: a side path from its
//               -->                                             node (dashed: never on the route)
//   a slide     <!-- @branch: 外れ値の場合 {outlier}             slides OFF the route (a backup, an
//               - から: #clt                                    appendix) from that slide on, going
//               - 用途: 質疑で聞かれたら                         off from the step that visits #clt
//               - 知識: #outlier
//               -->
//
// TAGS and the PLAN (2026-12-25; the author: 「タグが知識グラフ上でわかりやすく表示されておく
// べき」, 「タグ付け→ストーリー（経路）の設計→スライド計画（補足や演習などの追加，1つのノードを
// どのくらいの丁寧さで解説するか，何枚使うかの設計も含む）というながれ」, 「ペルソナにとって既知か
// は，そのスライド以前の授業内容にも依存することに注意」):
//
//   meta page   <!-- @tag ゴール: #ttest -->                   what this deck does with a node:
//               <!-- @tag 含める: #se，#t-dist -->              the built-in kinds ゴール, 含める,
//               <!-- @tag おさらい: #sd -->                     おさらい, 既知 (前提 too); any other
//               <!-- @tag 既知: #mean（前回の授業） -->          word is a kind of this deck's own,
//               <!-- @tag 発展（時間があれば触れる）: #welch -->   its meaning in brackets
//               <!-- @plan 60 分 -->                             the deck's plan (its time; 道筋なし
//                                                                = tags only, no route)
//   a slide     <!-- @step: #se -->
//               <!-- @plan 丁寧，3 枚，8 分                       the step's plan: how carefully
//               - 演習: 標準誤差を手で計算する（2 分）               (軽く / ふつう / 丁寧), how many
//               -->                                               slides, how long, what is added
//
// The story sheet's `- ゴール:` / `- 前提:` lines are read as the tags ゴール / 既知 (the first tag
// edit moves them into @tag lines). A @plan on a slide belongs to the last step mark before it.
//
// Steps are numbered in the deck's order (several on one slide: in the order written); a node
// the route visits twice has two numbers. The form of MDP ≤ 1.6 — `<!-- @beat: title {id}` with
// `- 知識:` (several nodes) and fields (問い, 仕掛け, 腹落ち, つなぎ …) — is still READ, each beat's
// knowledge as steps, and `convertBeats` rewrites it: a @step per node where the beat was, the
// beat's fields into the story sheet (nothing is lost).
//
// ONE implementation (no second copy to keep in step): the MCP bridge (app/storyTools.cjs)
// and the renderer through storyCompute (app/storyService.cjs) — the renderer never parses
// a story itself. KJPortal's kguses.py reads @knowledge / @story / @step / @beat / @branch as
// parseDeckStory does (a node's 「使われている所」): CHANGE BOTH TOGETHER. Pure: no I/O here.
// Edits change only the directives they are about; a value never holds `-->` (written
// `--&gt;`, read back as `-->`).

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
const DIR_RE = /<!--[ \t\r\n]*@(knowledge|story|step|beat|branch|tag|plan)(?=[\s:]|-->)(:?)([\s\S]*?)-->/g;
const JA_RE = /[぀-ヿ一-鿿]/;
/** How an op names a step (its number now, its key, or its node). */
const STEP_REF = 'a step is named by its number (1, 2 …), its key ("#id"; "#id~2" = the second visit of #id; "local:words") or its node ("#id" = its first visit)';

// ---- tags: what this deck does with a node ------------------------------------------------------

const TAG_KINDS = ['goal', 'include', 'review', 'known'];
const TAG_RE = {
  goal: /^(ゴール|到達点|目標|goals?)$/i,
  include: /^(含める|扱う|説明する|include[sd]?|covers?|teach(es)?)$/i,
  review: /^(おさらい|復習|review|recap)$/i,
  known: /^(既知|前提|既習|known|assumed|assumes|prerequisites?)$/i,
};
const TAG_NAMES = {
  ja: { goal: 'ゴール', include: '含める', review: 'おさらい', known: '既知' },
  en: { goal: 'goal', include: 'include', review: 'review', known: 'known' },
};
/** What a built-in kind means (the AI's tools say it; the legend says it in the UI's words). */
const TAG_MEANING = {
  goal: 'where the talk arrives — taught, with care',
  include: 'taught in this deck',
  review: 'known already, reviewed briefly',
  known: 'assumed known — kept in mind, not explained',
};
/** A node in two of these is told two things (taught and known, reviewed and assumed …);
 *  ゴール and 含める go together. */
const TAG_CAT = { goal: 'taught', include: 'taught', review: 'review', known: 'known' };
/** The plan's depth a kind suggests for a step that visits its node. */
const TAG_DEPTH = { goal: 'careful', include: 'normal', review: 'light' };
const tagKindOf = (name) => {
  const s = String(name == null ? '' : name).normalize('NFKC').trim();
  for (const k of TAG_KINDS) if (TAG_RE[k].test(s)) return k;
  return null;
};
/** A kind of the deck's own, as compared ("Advanced" = "advanced"). */
const normKind = (name) => String(name == null ? '' : name).normalize('NFKC').trim().toLowerCase();
const KIND_BAD = /[#,、，;；]|-->/;

// ---- the plan: how a step (or the deck) is to be made ---------------------------------------------

const DEPTHS = ['light', 'normal', 'careful'];
const DEPTH_RE = {
  light: /^(軽く|軽め|簡単に|一言|さらっと|light|brief(ly)?|short)$/i,
  normal: /^(ふつう|普通|標準|normal|standard|regular)$/i,
  careful: /^(丁寧|丁寧に|詳しく|じっくり|careful(ly)?|detailed|deep|thorough)$/i,
};
const DEPTH_NAMES = { ja: { light: '軽く', normal: 'ふつう', careful: '丁寧' }, en: { light: 'light', normal: 'normal', careful: 'careful' } };
const depthOf = (w) => {
  const s = String(w == null ? '' : w).normalize('NFKC').trim();
  for (const d of DEPTHS) if (DEPTH_RE[d].test(s)) return d;
  return null;
};
const SLIDES_RE = /^(\d+)\s*(?:枚|slides?)$/i;
const MIN_RE = /^(\d+(?:\.\d+)?)\s*(?:分|min(?:ute)?s?)$/i;
const NO_ROUTE_RE = /^(道筋なし|経路なし|タグだけ|no route|without (?:a )?route|tags only)$/i;
const numText = (n) => String(Math.round(Number(n) * 100) / 100);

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
/** An entry as a reference to it ("#id", or the words) — what `から` writes. */
const entryRefText = (e) => (e.ref ? `#${e.ref}` : e.name);
/** A side path: `#a → #b → words（label）`. */
function parseBranch(value) {
  const { head, note } = trailingNote(value);
  const path = String(head).split(/\s*(?:→|->|⇒|=>)\s*/).map((x) => x.trim()).filter(Boolean).map(parseEntry);
  return { path, label: note, raw: String(value).trim() };
}

// ---- directives' bodies ------------------------------------------------------------------------

/** Field lines after a directive's first line (items keep the order and the bullets). */
function parseItems(lines) {
  const items = [];
  for (const l of lines) {
    if (!l.trim()) { items.push({ type: 'blank' }); continue; }
    const f = FIELD_RE.exec(l);
    if (f) items.push({ type: 'field', bullet: f[1], label: f[2].trim(), colon: f[3], value: f[4].trim() });
    else items.push({ type: 'text', raw: l });
  }
  while (items.length && items[items.length - 1].type === 'blank') items.pop();
  while (items.length && items[0].type === 'blank') items.shift();
  return items;
}
const itemLine = (it) => {
  if (it.type === 'blank') return '';
  if (it.type === 'text') return escC(it.raw);
  return `${it.bullet || '- '}${it.label}${it.colon || ':'}${it.value ? ` ${escC(oneLine(it.value))}` : ''}`;
};

/** `@beat:` / `@branch:` body → { title, id, items }. */
function parseBody(body) {
  const lines = unescC(body).replace(/\r\n?/g, '\n').split('\n');
  let title = (lines.shift() || '').trim();
  let id = '';
  const idm = HEAD_ID.exec(title);
  if (idm) { id = idm[1]; title = title.slice(0, idm.index).trim(); }
  return { title, id, items: parseItems(lines) };
}
function serializeBody(name, b) {
  const head = `<!-- @${name}: ${escC(oneLine(b.title))}${b.id ? ` {${b.id}}` : ''}`.replace(/: $/, ':');
  if (!b.items.length) return `${head} -->`;
  return `${head}\n${b.items.map(itemLine).join('\n')}\n-->`;
}

/** `@step:` body → { head (the node as written), entries, items (side paths, anything else) }.
 *  The node on the first line — or, the first line empty, on the first line of words (or a
 *  `- 知識:` line, as a beat wrote it). */
function parseStepBody(body) {
  const lines = unescC(body).replace(/\r\n?/g, '\n').split('\n');
  let head = (lines.shift() || '').trim();
  const items = parseItems(lines);
  if (!head) {
    let i = items.findIndex((it) => it.type === 'text' && it.raw.trim());
    if (i >= 0) { head = items[i].raw.trim(); items.splice(i, 1); }
    else {
      i = items.findIndex((it) => it.type === 'field' && roleOf(it.label) === 'knowledge' && it.value);
      if (i >= 0) { head = items[i].value.trim(); items.splice(i, 1); }
    }
  }
  return { head, entries: head ? parseEntries(head) : [], items };
}
/** A step's mark: one line when it has nothing but its node. */
function serializeStep(s) {
  const head = `<!-- @step: ${escC(oneLine(s.head))}`;
  const items = (s.items || []).filter((it, i, a) => !(it.type === 'blank' && (i === 0 || i === a.length - 1)));
  if (!items.length) return `${head} -->`;
  return `${head}\n${items.map(itemLine).join('\n')}\n-->`;
}
/** Side paths as a step's field lines (`- 枝: …`). */
const sideItems = (paths, L) => paths.map((p) => ({ type: 'field', bullet: '- ', label: L.branch, colon: ':', value: p }));

/** The first `:` / `：` outside brackets, or -1. */
function topColon(s) {
  let depth = 0;
  const t = String(s || '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (OPEN.includes(ch)) depth++;
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && (ch === ':' || ch === '：')) return i;
  }
  return -1;
}

/** A kind as written (`含める`, `発展（時間があれば触れる）`) → {name, meaning, builtin} or null
 *  (not a kind's name: empty, an entry, a list). */
function kindHead(head) {
  const { head: name, note } = trailingNote(head);
  const n = String(name || '').trim();
  if (!n || n.length > 24 || KIND_BAD.test(n) || n.startsWith('#')) return null;
  return { name: n, meaning: note, builtin: tagKindOf(n) };
}

/** `@tag` body → {groups: [{name, meaning, builtin, entries}], problems: [the lines not read]}.
 *  `KIND（MEANING）: entries` (the entries may go on over the next lines), or `@tag:` with one
 *  `- KIND: entries` line per kind. A kind with no entries is a kind defined, still empty. */
function parseTagBody(body) {
  const lines = unescC(body).replace(/\r\n?/g, '\n').split('\n');
  const groups = [];
  const problems = [];
  let cur = null;
  lines.forEach((l0, li) => {
    const l = l0.trim();
    if (!l) return;
    const bullet = /^[-*][ \t]+/.exec(l);
    const s = bullet ? l.slice(bullet[0].length).trim() : l;
    const i = topColon(s);
    const kh = i >= 0 ? kindHead(s.slice(0, i)) : (li === 0 && !cur ? kindHead(s) : null);
    if ((li === 0 || bullet) && kh) {
      cur = { ...kh, entries: i >= 0 ? parseEntries(s.slice(i + 1)) : [] };
      groups.push(cur);
    } else if (cur) cur.entries.push(...parseEntries(s));
    else problems.push(l);
  });
  return { groups, problems };
}

/** One tag line as the deck writes it (an empty kind keeps its meaning: `発展（…）:`). */
function serializeTag(name, meaning, entries, lang) {
  const sep = lang === 'en' ? ', ' : '，';
  const head = `${oneLine(name)}${meaning ? `（${oneLine(meaning)}）` : ''}`;
  return `<!-- @tag ${escC(head)}:${entries.length ? ` ${escC(entries.map(oneLine).join(sep))}` : ''} -->`;
}

/** `@plan` body → {depth, depthWord, slides, minutes, noRoute, notes, extras: [{label, text,
 *  minutes}]}. The first line: comma-separated items (a depth word, `N 枚`, `N 分`, `道筋なし`,
 *  anything else a note); then `- 演習: …（2 分）` lines — what is added to the step. */
function parsePlanBody(body) {
  const lines = unescC(body).replace(/\r\n?/g, '\n').split('\n');
  const plan = { depth: null, depthWord: '', slides: null, minutes: null, noRoute: false, notes: [], extras: [] };
  const first = (lines.shift() || '').trim();
  for (const part of splitTop(first)) {
    const p = part.normalize('NFKC').trim();
    let m;
    const d = depthOf(p);
    if (d && plan.depth == null) { plan.depth = d; plan.depthWord = part.trim(); }
    else if ((m = SLIDES_RE.exec(p)) && plan.slides == null) plan.slides = Number(m[1]);
    else if ((m = MIN_RE.exec(p)) && plan.minutes == null) plan.minutes = Number(m[1]);
    else if (NO_ROUTE_RE.test(p)) plan.noRoute = true;
    else plan.notes.push(part.trim());
  }
  const minutesIn = (s) => { const m = MIN_RE.exec(String(s || '').normalize('NFKC').trim()); return m ? Number(m[1]) : null; };
  for (const l0 of lines) {
    const l = l0.trim();
    if (!l) continue;
    const bullet = /^[-*][ \t]+/.exec(l);
    if (!bullet) { plan.notes.push(l); continue; }
    const s = l.slice(bullet[0].length).trim();
    const i = topColon(s);
    let label = i >= 0 ? s.slice(0, i).trim() : '';
    let text = i >= 0 ? s.slice(i + 1).trim() : s;
    let minutes = null;
    // its minutes in brackets at the end (`…（2 分）`), or on its label (`演習（2 分）: …`)
    const tn = trailingNote(text);
    if (tn.note && minutesIn(tn.note) != null) { minutes = minutesIn(tn.note); text = tn.head; }
    else if (label) { const tl = trailingNote(label); if (tl.note && minutesIn(tl.note) != null) { minutes = minutesIn(tl.note); label = tl.head; } }
    plan.extras.push({ label, text, minutes });
  }
  return plan;
}
const planEmpty = (p) => !p || (p.depth == null && p.slides == null && p.minutes == null && !p.noRoute && !(p.notes || []).length && !(p.extras || []).length);
/** A plan as the deck writes it ('' when there is nothing to say). */
function serializePlan(p, lang) {
  if (planEmpty(p)) return '';
  const en = lang === 'en';
  const head = [];
  if (p.depth) head.push(DEPTH_NAMES[en ? 'en' : 'ja'][p.depth]);
  if (p.slides != null) head.push(en ? `${p.slides} slide${p.slides === 1 ? '' : 's'}` : `${p.slides} 枚`);
  if (p.minutes != null) head.push(en ? `${numText(p.minutes)} min` : `${numText(p.minutes)} 分`);
  if (p.noRoute) head.push(en ? 'no route' : '道筋なし');
  for (const n of p.notes || []) if (oneLine(n)) head.push(oneLine(n));
  const extras = (p.extras || []).map((x) => `- ${x.label ? `${oneLine(x.label)}: ` : ''}${oneLine(x.text)}${x.minutes != null ? (en ? ` (${numText(x.minutes)} min)` : `（${numText(x.minutes)} 分）`) : ''}`);
  const first = `<!-- @plan${head.length ? ` ${escC(head.join(en ? ', ' : '，'))}` : ''}`;
  return extras.length ? `${first}\n${extras.map(escC).join('\n')}\n-->` : `${first} -->`;
}
/** A plan for a reader (the view, the tools). */
const planOut = (p) => (planEmpty(p) ? null : {
  depth: p.depth, slides: p.slides, minutes: p.minutes, note: (p.notes || []).join(' / '),
  extras: (p.extras || []).map((x) => ({ label: x.label, text: x.text, minutes: x.minutes })),
  ...(p.noRoute ? { noRoute: true } : {}),
});

// ---- reading a deck ----------------------------------------------------------------------------

/** Every story directive of the deck with its place (offsets in the normalized text), and the
 *  ROUTE: `steps` in the deck's order, numbered — a @step mark's node, or (the old form) each
 *  node a @beat's knowledge visits. */
function parseDeckStory(text0) {
  const text = normalize(text0);
  const blocks = blockRanges(text);
  const model = {
    text, blocks, knowledge: null, sheet: null, marks: [], steps: [], beats: [], branches: [], misplaced: [], emptySteps: [],
    tagDirs: [], planDirs: [], deckPlan: null, planProblems: [],
  };
  // the last story mark read (a @plan on a slide belongs to it)
  let lastMark = null;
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
      if (name === 'tag') {
        if (bi !== 0) { model.misplaced.push({ directive: 'tag', slide: bi }); continue; }
        model.tagDirs.push({ kind: 'tag', ...at, ...parseTagBody(body) });
        continue;
      }
      if (name === 'plan') {
        const plan = { kind: 'plan', slide: bi, ...at, plan: parsePlanBody(body) };
        if (bi === 0) {
          if (model.deckPlan) model.planProblems.push({ code: 'plan-dup', slide: 0, at: plan });
          else model.deckPlan = plan;
        } else {
          plan.after = lastMark;
          model.planDirs.push(plan);
        }
        continue;
      }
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
        if (name === 'step') {
          const p = parseStepBody(body);
          const mark = { kind: 'step', slide: bi, ...at, head: p.head, entries: p.entries, items: p.items };
          describe(mark);
          if (p.entries.length) model.marks.push(mark); else model.emptySteps.push(mark);
          lastMark = mark;
        } else {
          const p = parseBody(body);
          const rec = { kind: name, ...p, slide: bi, ...at };
          describe(rec);
          if (name === 'beat') { model.beats.push(rec); model.marks.push(rec); } else model.branches.push(rec);
          lastMark = rec;
        }
      }
    }
  });
  // ids of the old beats and of the branches: as written, else b<n> / x<n> by place (unique)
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
  // the route: every mark's nodes in the deck's order (an old beat that visits nothing: its
  // title, as the deck's own words)
  const occ = new Map();
  for (const mk of model.marks) {
    let entries = mk.kind === 'beat' ? mk.knowledge : mk.entries;
    if (mk.kind === 'beat' && !entries.length && mk.title) entries = [parseEntry(oneLine(mk.title))];
    mk.stepIdx = [];
    entries.forEach((e, i) => {
      const k = entryKey(e);
      const c = (occ.get(k) || 0) + 1;
      occ.set(k, c);
      const last = i === entries.length - 1;
      const st = {
        n: model.steps.length + 1, key: c > 1 ? `${k}~${c}` : k, visit: c, entry: e, mark: mk, index: i, last,
        slide: mk.slide, start: mk.start, end: mk.end, legacy: mk.kind === 'beat',
        // a mark's side paths go off from its last node (as they went off from a beat's)
        sidePaths: last ? mk.sidePaths : [],
      };
      mk.stepIdx.push(model.steps.length);
      model.steps.push(st);
    });
  }
  for (const x of model.branches) x.fromStep = stepOfFrom(model, x);
  assignSlides(model);
  // each step's plan: a @plan on a slide belongs to the last mark before it (a step's mark: its
  // last node's step; a branch, a mark naming nothing, none at all: misplaced; a second: dup)
  for (const pd of model.planDirs) {
    const mk = pd.after;
    if (!mk || !mk.stepIdx || !mk.stepIdx.length) { model.planProblems.push({ code: 'plan-misplaced', slide: pd.slide, at: pd, why: !mk ? 'none' : mk.kind === 'branch' ? 'branch' : 'empty' }); continue; }
    const st = model.steps[mk.stepIdx[mk.stepIdx.length - 1]];
    if (st.planDir) { model.planProblems.push({ code: 'plan-dup', slide: pd.slide, at: pd, step: st }); continue; }
    st.planDir = pd;
    st.plan = pd.plan;
    pd.step = st;
  }
  model.tags = mergeTags(model);
  model.goals = (model.tags.kinds.find((k) => k.key === 'goal') || { entries: [] }).entries;
  model.assumed = (model.tags.kinds.find((k) => k.key === 'known') || { entries: [] }).entries;
  model.noRoute = !!(model.deckPlan && model.deckPlan.plan.noRoute);
  model.lang = langOf(model);
  return model;
}

/** The deck's tags, kind by kind: the @tag lines and the story sheet's `ゴール` / `前提` lines
 *  (read as ゴール / 既知), in the deck's order — the built-in kinds first (ゴール, 含める,
 *  おさらい, 既知), then the deck's own in the order they come. A node named twice in one kind
 *  counts once (`dups`). → {kinds: [{key, builtin, name, meaning, entries}], dups, problems}. */
function mergeTags(model) {
  const byKey = new Map();
  const order = [];
  const dups = [];
  const problems = [];
  // a kind first met in the sheet has no name of its own yet: a @tag's name for it is taken
  const kindFor = (g, fromSheet) => {
    const key = g.builtin || normKind(g.name);
    let k = byKey.get(key);
    if (!k) {
      k = { key: g.builtin || g.name, builtin: g.builtin || null, name: fromSheet ? '' : g.name, meaning: g.meaning || '', entries: [], seen: new Set() };
      byKey.set(key, k);
      order.push(k);
    } else {
      if (!k.name && !fromSheet) k.name = g.name;
      if (!k.meaning && g.meaning) k.meaning = g.meaning;
    }
    return k;
  };
  const addAll = (k, entries, extra) => {
    for (const e of entries) {
      const ek = entryKey(e);
      if (k.seen.has(ek)) { dups.push({ kind: k.key, name: k.name, entry: e }); const had = k.entries.find((x) => entryKey(x) === ek); if (had && !had.note && e.note) had.note = e.note; continue; }
      k.seen.add(ek);
      if (extra) Object.assign(e, extra);
      k.entries.push(e);
    }
  };
  const sources = [
    ...(model.sheet ? [{ start: model.sheet.start, sheet: true }] : []),
    ...model.tagDirs.map((d) => ({ start: d.start, dir: d })),
  ].sort((a, b) => a.start - b.start);
  for (const s of sources) {
    if (s.sheet) {
      if (model.sheet.goals.length) addAll(kindFor({ builtin: 'goal' }, true), model.sheet.goals, { fromSheet: true });
      if (model.sheet.assumed.length) addAll(kindFor({ builtin: 'known' }, true), model.sheet.assumed, { fromSheet: true });
      continue;
    }
    for (const g of s.dir.groups) addAll(kindFor(g, false), g.entries, null);
    for (const l of s.dir.problems) problems.push({ line: l, at: s.dir });
  }
  const kinds = [
    ...TAG_KINDS.map((k) => byKey.get(k)).filter(Boolean),
    ...order.filter((k) => !k.builtin),
  ].map((k) => ({ key: k.key, builtin: k.builtin, name: k.name, meaning: k.meaning, entries: k.entries }));
  return { kinds, dups, problems };
}

/** Every node's tags (after the aliases are resolved): entry key → [{kind, builtin, name, note}]. */
function tagsByNode(model) {
  const out = new Map();
  for (const k of model.tags.kinds) {
    for (const e of k.entries) {
      const key = entryKey(e);
      if (!out.has(key)) out.set(key, []);
      out.get(key).push({ kind: k.key, builtin: k.builtin, name: kindName(k, model.lang), note: e.note || '', ...(e.fromSheet ? { fromSheet: true } : {}) });
    }
  }
  return out;
}
/** A kind's name as shown: the deck's own words for it, else the built-in name in the deck's language. */
const kindName = (k, lang) => (k.name || (k.builtin ? TAG_NAMES[lang === 'en' ? 'en' : 'ja'][k.builtin] : ''));

/** A directive's fields read: kind, knowledge, side paths, from, purpose and the rest in their
 *  order (`fields` — on a step mark nothing reads them: `extra`). */
function describe(x) {
  x.beatKind = '';
  x.knowledge = [];
  x.sidePaths = [];
  x.fromRaw = '';
  x.purpose = '';
  x.fields = [];
  x.notes = [];
  for (const it of x.items) {
    if (it.type === 'text') { x.notes.push(it.raw); continue; }
    if (it.type !== 'field') continue;
    const role = roleOf(it.label);
    if (role === 'branch') { if (it.value) x.sidePaths.push(parseBranch(it.value)); }
    else if (x.kind === 'step') x.fields.push({ label: it.label, value: it.value, role });
    else if (role === 'kind') { if (!x.beatKind) x.beatKind = it.value; }
    else if (role === 'knowledge') x.knowledge.push(...parseEntries(it.value));
    else if (role === 'from') x.fromRaw = it.value.trim();
    else if (role === 'purpose') x.purpose = it.value;
    else x.fields.push({ label: it.label, value: it.value, role });
  }
  x.extra = x.kind === 'step' ? x.fields : [];
}

/** The step a branch goes off from: `から` = a step's number, its node (#id or the deck's
 *  words — the last visit before the branch, else the first), or an old beat's id (its last
 *  node). null when it names none. */
function stepOfFrom(model, x) {
  const raw = String(x.fromRaw || '').trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return model.steps[Number(raw) - 1] ? Number(raw) : null;
  if (!raw.startsWith('#')) {
    const b = model.beats.find((y) => y.id === raw);
    if (b && b.stepIdx && b.stepIdx.length) return model.steps[b.stepIdx[b.stepIdx.length - 1]].n;
  }
  const key = entryKey(parseEntry(raw));
  const cands = model.steps.filter((s) => entryKey(s.entry) === key);
  if (!cands.length) return null;
  const before = cands.filter((s) => s.slide <= x.slide);
  return (before.length ? before[before.length - 1] : cands[0]).n;
}

/** Each step / branch runs from its slide to the slide before the next one's (two on one
 *  slide: the first gets only that slide). `model.owner[slide]` = what a slide is in. */
function assignSlides(model) {
  const n = model.blocks.length - 1;
  const starts = [...model.steps.map((s) => ({ t: 'step', x: s, o: s.index })), ...model.branches.map((b) => ({ t: 'branch', x: b, o: 0 }))]
    .sort((a, b) => a.x.slide - b.x.slide || a.x.start - b.x.start || a.o - b.o);
  model.owner = new Array(n + 1).fill(null);
  starts.forEach((s, k) => {
    const nxt = starts[k + 1];
    const end = nxt ? (nxt.x.slide === s.x.slide ? s.x.slide : nxt.x.slide - 1) : n;
    // another mark after it on its slide: that one's slides start there (this one has none of its own)
    s.x.sharesSlide = !!(nxt && nxt.x.slide === s.x.slide);
    s.x.slides = [];
    for (let i = s.x.slide; i <= end; i++) { s.x.slides.push(i); model.owner[i] = s.t === 'step' ? { t: 'step', key: s.x.key, n: s.x.n } : { t: 'branch', id: s.x.id }; }
  });
}
const lastSlideOf = (x) => x.slides[x.slides.length - 1] || x.slide;

function langOf(model) {
  const labels = [...model.marks, ...model.branches].flatMap((x) => x.items.filter((it) => it.type === 'field').map((it) => it.label));
  if (model.sheet) for (const l of model.sheet.text.split('\n')) { const f = FIELD_RE.exec(l); if (f) labels.push(f[2]); }
  // the tags' kinds and the plans' words say it too
  for (const d of model.tagDirs || []) for (const g of d.groups) labels.push(g.name);
  for (const p of [...(model.planDirs || []), ...(model.deckPlan ? [model.deckPlan] : [])]) {
    if (p.plan.depthWord) labels.push(p.plan.depthWord);
    for (const x of p.plan.extras) if (x.label) labels.push(x.label);
  }
  if (labels.some((l) => JA_RE.test(l))) return 'ja';
  if (labels.length) return 'en';
  return JA_RE.test(model.text) || !model.text.trim() ? 'ja' : 'en';
}

/** A slide with nothing on it but directives: a step still to be made. */
const isSkeleton = (blockText) => !String(blockText).replace(/<!--[\s\S]*?-->/g, '').trim();

/** Every story mark on a slide (steps, old beats, branches, steps naming nothing), in order. */
const marksOn = (model, slide) => [...model.marks, ...model.branches, ...model.emptySteps].filter((x) => x.slide === slide).sort((a, b) => a.start - b.start);
/** …and the plans there: where a new mark goes after (a mark put before a plan would take it). */
const dirsOn = (model, slide) => [...marksOn(model, slide), ...model.planDirs.filter((p) => p.slide === slide)].sort((a, b) => a.start - b.start);
/** Where a step's mark ends, its plan included when the plan follows it on its slide. */
const stepEnd = (s) => (s.planDir && s.planDir.slide === s.slide && s.planDir.start >= s.mark.end ? s.planDir.end : s.mark.end);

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
  if (!idx.alias.size || model.aliasesResolved) return model;
  model.aliasesResolved = true;
  const fix = (e) => {
    if (!e || !e.ref || idx.byId.has(e.ref) || !idx.alias.has(e.ref)) return;
    e.renamedFrom = e.ref;
    e.ref = idx.alias.get(e.ref).id;
  };
  const seen = new Set();
  const fixOnce = (e) => { if (!e || seen.has(e)) return; seen.add(e); fix(e); };
  for (const s of model.steps) { fixOnce(s.entry); for (const p of s.sidePaths) p.path.forEach(fixOnce); }
  for (const b of model.beats) { b.knowledge.forEach(fixOnce); for (const p of b.sidePaths) p.path.forEach(fixOnce); }
  for (const x of model.branches) x.knowledge.forEach(fixOnce);
  if (model.sheet) { model.sheet.goals.forEach(fixOnce); model.sheet.assumed.forEach(fixOnce); }
  for (const d of model.tagDirs || []) for (const g of d.groups) g.entries.forEach(fixOnce);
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
/** Numbers as runs: [1, 2, 3, 5] → "1–3, 5". */
function numsText(ns) {
  const s = [...new Set(ns)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i]}` : `${s[i]}–${s[j]}`);
    i = j;
  }
  return out.join(', ');
}

/** The slides a step has of its own, as the plan counts them: its slides the audience sees (not
 *  hidden, not the cover); 0 when another mark starts after it on its slide (that one has it). */
function ownSlides(model, s, facts) {
  if (s.sharesSlide) return 0;
  return s.slides.filter((sl) => { const f = facts && facts[sl - 1]; return !f || (!f.hidden && !f.cover); }).length;
}
/** The depth the node's tags suggest for a step that visits it (ゴール → 丁寧, 含める → ふつう,
 *  おさらい / 既知 → 軽く), or null. */
function suggestedDepth(tags) {
  const has = (k) => (tags || []).some((t) => t.builtin === k);
  if (has('goal')) return 'careful';
  if (has('include')) return 'normal';
  if (has('review') || has('known')) return 'light';
  return null;
}
/** What the decks before this one did with each node (the service reads them: the earlier
 *  lectures of the course), for the tags' findings: key → [{deck, how: ['step' | kind …]}]. */
const earlierHow = (context, key) => ((context && context.earlier && context.earlier.nodes && context.earlier.nodes[key]) || []);
const TAUGHT_HOW = ['step', 'goal', 'include'];
const COVERED_HOW = ['step', 'goal', 'include', 'review'];

/** What the story says about the deck — the same list for the person and the AI.
 *  Findings: {level: error | warn | info, code, params, text, steps (keys), nodes, slides}.
 *  `context.earlier` = what the decks before it did with the nodes (storyService). */
function analyzeStory(model, kgs, facts, context = {}) {
  const findings = [];
  const add = (level, code, params, text, extra = {}) => findings.push({ level, code, params, text, steps: extra.steps || [], nodes: extra.nodes || [], slides: extra.slides || [] });
  const idx = kgIndex(kgs);
  resolveAliases(model, idx);
  const labelOf = (ref) => (idx.byId.has(ref) ? idx.byId.get(ref).node.label : `#${ref}`);
  const nameOf = (e) => (e.ref ? labelOf(e.ref) : e.name);
  const steps = model.steps;
  const lang = model.lang;
  const byNode = tagsByNode(model);
  const entryOfKey = new Map();
  for (const k of model.tags.kinds) for (const e of k.entries) if (!entryOfKey.has(entryKey(e))) entryOfKey.set(entryKey(e), e);
  const nameOfKey = (key) => (entryOfKey.has(key) ? nameOf(entryOfKey.get(key)) : (key.startsWith('#') ? labelOf(key.slice(1)) : key.replace(/^local:/, '')));
  const kindNamed = (k) => kindName(k, lang);
  const routed = steps.length > 0 && !model.noRoute;

  for (const k of kgs || []) if (k && !k.ok) add('error', 'kg-unreadable', { path: k.written || k.path, error: k.error || 'cannot be read' }, `The knowledge graph ${k.written || k.path} cannot be read: ${k.error || 'cannot be read'}`);
  // each graph's own findings (knowledge.cjs analyzeKnowledge: the portal's check of the file —
  // an id twice, a relation to no node, an isolated node …) — the graph is ① of the author's
  // flow; counted apart below
  for (const k of kgs || []) {
    if (!k || !k.ok || !k.model) continue;
    for (const g of kgLib.analyzeKnowledge(k.model, { readOnly: k.readOnly, inGit: k.inGit })) add(g.level, g.code, { ...g.params, graph: k.written || k.path }, `${k.written || k.path}: ${g.text}`, { nodes: (g.nodes || []).map((id) => `#${id}`) });
  }
  for (const m of model.misplaced) add('warn', 'misplaced', { directive: m.directive, slide: m.slide }, m.slide === 0 ? `@${m.directive} belongs on a slide, not on the meta page — ignored` : `@${m.directive} belongs on the meta page (it is on slide ${m.slide}) — ignored`, { slides: m.slide ? [m.slide] : [] });

  // the tags
  for (const p of model.tags.problems) add('warn', 'tag-malformed', { line: p.line }, `A @tag line cannot be read: "${p.line}" — write <!-- @tag KIND: #id, … --> (KIND: ゴール, 含める, おさらい, 既知, or a word of the deck's own with its meaning in brackets)`);
  for (const d of model.tags.dups) {
    const k = model.tags.kinds.find((x) => x.key === d.kind) || { name: d.name, builtin: null };
    add('info', 'tag-dup', { node: nameOf(d.entry), tag: kindNamed(k) }, `${nameOf(d.entry)} is tagged ${kindNamed(k)} twice — once is enough`, { nodes: [entryKey(d.entry)] });
  }
  for (const [key, tags] of byNode) {
    const cats = new Set(tags.filter((t) => t.builtin).map((t) => TAG_CAT[t.builtin]));
    if (cats.size < 2) continue;
    const names = [...new Set(tags.filter((t) => t.builtin).map((t) => t.name))].join(', ');
    add('warn', 'tag-conflict', { node: nameOfKey(key), tags: names }, `${nameOfKey(key)} is tagged ${names} — taught here, reviewed briefly and assumed known exclude one another: keep one`, { nodes: [key] });
  }
  if (model.noRoute && steps.length) add('warn', 'route-off-steps', { count: steps.length }, `The deck's plan says it has no route (道筋なし), yet ${steps.length} step${steps.length > 1 ? 's are' : ' is'} written — take 道筋なし out of the meta page's @plan, or the steps`, { steps: steps.map((s) => s.key) });

  // the plans
  for (const p of model.planProblems) {
    if (p.code === 'plan-dup') {
      if (p.slide === 0) add('warn', 'plan-dup', { slide: 0 }, 'The meta page has two @plan lines — the first is used');
      else add('warn', 'plan-dup', { slide: p.slide, step: p.step.n }, `A second @plan for step ${p.step.n} (slide ${p.slide}) — the first is used`, { steps: [p.step.key], slides: [p.slide] });
    } else {
      const why = p.why === 'branch' ? 'it follows a @branch, whose slides are off the route' : p.why === 'empty' ? 'the @step before it names no node' : 'no @step comes before it';
      add('warn', 'plan-misplaced', { slide: p.slide, why: p.why }, `The @plan on slide ${p.slide} belongs to no step (${why}) — a step's plan goes right after its @step`, { slides: [p.slide] });
    }
  }

  // the old form, and marks that do not say one node
  if (model.beats.length) {
    const k = model.beats.length;
    add('warn', 'beats-old', { count: k }, `${k} @beat mark${k > 1 ? 's' : ''}: the story's old form (several nodes and fields per beat), read here as steps — convert it with patch_story {op: "convertBeats"}: each beat becomes one @step per node, its fields go into the story sheet`, { slides: model.beats.map((b) => b.slide) });
  }
  for (const m of model.marks) {
    if (m.kind !== 'step' || m.entries.length < 2) continue;
    const ss = steps.filter((s) => s.mark === m);
    add('warn', 'step-several', { slide: m.slide, count: ss.length, steps: numsText(ss.map((s) => s.n)) }, `The @step on slide ${m.slide} names ${ss.length} nodes — one @step per node (read here as steps ${numsText(ss.map((s) => s.n))})`, { steps: ss.map((s) => s.key), slides: [m.slide] });
  }
  for (const m of model.emptySteps) add('warn', 'step-empty', { slide: m.slide }, `An @step on slide ${m.slide} names no node — ignored`, { slides: [m.slide] });
  const fielded = model.marks.filter((m) => m.kind === 'step' && (m.extra.length || m.notes.length));
  if (fielded.length) {
    const ss = fielded.map((m) => steps[m.stepIdx[m.stepIdx.length - 1]]).filter(Boolean);
    const labels = [...new Set(fielded.flatMap((m) => m.extra.map((f) => f.label)))];
    add('info', 'step-fields', { steps: ss.map((s) => s.n).join(', '), labels: labels.join(', ') }, `Step${ss.length > 1 ? 's' : ''} ${ss.map((s) => s.n).join(', ')} hold${ss.length > 1 ? '' : 's'} ${labels.length ? `fields (${labels.join(', ')})` : 'lines'} that nothing reads: a step names its node only (and its side paths) — the audience's question, the insight and the like go into the story sheet or the script`, { steps: ss.map((s) => s.key), slides: ss.map((s) => s.slide) });
  }

  // ids of the branches
  const seenIds = new Map();
  for (const x of model.branches) {
    if (!x.explicitId) continue;
    if (seenIds.has(x.id)) add('error', 'branch-dup-id', { id: x.id }, `Two branches are called {${x.id}}`, { slides: [seenIds.get(x.id), x.slide] });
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
  for (const s of steps) { refSites([s.entry], `step ${s.n}`); for (const p of s.sidePaths) refSites(p.path, `step ${s.n}`); }
  for (const x of model.branches) refSites(x.knowledge, `branch ${x.title || x.id}`);
  if (model.sheet) { refSites(model.sheet.goals, 'the story sheet'); refSites(model.sheet.assumed, 'the story sheet'); }
  for (const d of model.tagDirs) for (const g of d.groups) refSites(g.entries, 'the tags');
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

  // the route: the nodes its steps visit, in order. What a node needs before it is the
  // relations' words, read by the AI's story check, not by MDP (the author, 2026-12-23: no
  // machine checks of prerequisites — a relation means what its words say)
  const assumed = new Set(model.assumed.map(entryKey));
  const visited = new Set(steps.map((s) => entryKey(s.entry)));
  if (routed) {
    // a node the tags say is taught or reviewed, which no step visits (the goals: below)
    for (const k of model.tags.kinds) {
      if (k.builtin !== 'include' && k.builtin !== 'review') continue;
      const off = k.entries.filter((e) => !visited.has(entryKey(e)));
      if (!off.length) continue;
      const names = off.map(nameOf);
      add('warn', 'tag-unvisited', { tag: kindNamed(k), nodes: names.slice(0, 8).join(', '), count: off.length }, `${off.length} node${off.length > 1 ? 's' : ''} tagged ${kindNamed(k)} ${off.length > 1 ? 'are' : 'is'} on no step of the route (${names.slice(0, 8).join(', ')}${off.length > 8 ? ' …' : ''}) — add a step for ${off.length > 1 ? 'each' : 'it'}, or change the tag`, { nodes: off.map(entryKey) });
    }
    // a node assumed known that a step visits: reviewed, then?
    for (const k of assumed) {
      const ss = steps.filter((s) => entryKey(s.entry) === k);
      if (!ss.length) continue;
      add('info', 'known-visited', { node: nameOfKey(k), steps: numsText(ss.map((s) => s.n)) }, `${nameOfKey(k)} is tagged 既知 (assumed known), yet step${ss.length > 1 ? 's' : ''} ${numsText(ss.map((s) => s.n))} visit${ss.length > 1 ? '' : 's'} it — おさらい (reviewed briefly), then?`, { steps: ss.map((s) => s.key), nodes: [k] });
    }
  }
  // the lectures before this one (storyService reads the earlier decks of the folder): a node
  // assumed known that none of them covers, a node taught here that one of them taught already
  if (context && context.earlier && (context.earlier.decks || []).length) {
    const decks = context.earlier.decks;
    const deckName = (i) => (decks[i] ? decks[i].title || decks[i].path : '');
    const untaught = [...assumed].filter((k) => k.startsWith('#') && !earlierHow(context, k).some((h) => h.how.some((w) => COVERED_HOW.includes(w))));
    if (untaught.length) {
      const names = untaught.map(nameOfKey);
      add('info', 'known-untaught', { nodes: names.slice(0, 8).join(', '), count: untaught.length, decks: decks.length }, `${untaught.length} node${untaught.length > 1 ? 's' : ''} tagged 既知 (${names.slice(0, 8).join(', ')}${untaught.length > 8 ? ' …' : ''}) ${untaught.length > 1 ? 'are' : 'is'} covered by none of the ${decks.length} deck${decks.length > 1 ? 's' : ''} before this one — known from elsewhere (say where in its note), or おさらい?`, { nodes: untaught });
    }
    const taught = [];
    for (const k of model.tags.kinds) {
      if (k.builtin !== 'goal' && k.builtin !== 'include') continue;
      for (const e of k.entries) {
        const key = entryKey(e);
        const before = earlierHow(context, key).filter((h) => h.how.some((w) => TAUGHT_HOW.includes(w)));
        if (before.length && !taught.some((x) => x.key === key)) taught.push({ key, name: nameOf(e), deck: deckName(before[before.length - 1].deck) });
      }
    }
    if (taught.length) {
      const list = taught.slice(0, 8).map((x) => `${x.name} (${x.deck})`).join(', ');
      add('info', 'taught-before', { nodes: list, count: taught.length }, `${taught.length} node${taught.length > 1 ? 's' : ''} taught here ${taught.length > 1 ? 'were' : 'was'} taught in a deck before this one already: ${list}${taught.length > 8 ? ' …' : ''} — おさらい, or taught again on purpose?`, { nodes: taught.map((x) => x.key) });
    }
  }
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i - 1];
    const b = steps[i];
    if (entryKey(a.entry) !== entryKey(b.entry)) continue;
    add('info', 'step-repeat', { steps: `${a.n}, ${b.n}`, node: nameOf(b.entry) }, `Steps ${a.n} and ${b.n} both visit ${nameOf(b.entry)} — one step is enough (visiting it again later is another matter)`, { steps: [a.key, b.key], nodes: [entryKey(b.entry)], slides: [b.slide] });
  }

  // the goals (the route's: a deck without a route reaches them by its slides — the slide check)
  const goals = model.goals;
  const offRoute = new Set();
  for (const x of model.branches) for (const e of x.knowledge) offRoute.add(entryKey(e));
  for (const s of steps) for (const p of s.sidePaths) for (const e of p.path) offRoute.add(entryKey(e));
  let reached = 0;
  for (const gl of goals) {
    const k = entryKey(gl);
    const name = nameOf(gl);
    if (visited.has(k)) { reached++; }
    else if (!routed) continue;
    else if (offRoute.has(k)) add('warn', 'goal-branch-only', { goal: name }, `The goal ${name} is reached only off the route (a branch or a side path) — the audience following the route never gets there`, { nodes: [k] });
    else add('warn', 'goal-unvisited', { goal: name }, `The route never reaches the goal ${name}`, { nodes: [k] });
  }

  // the steps' plans: the slides they plan against the slides they have, the minutes against the
  // deck's time
  let plannedSteps = 0;
  let plannedSlides = 0;
  let plannedMinutes = 0;
  let minutesSteps = 0;
  for (const s of steps) {
    if (!s.plan) continue;
    plannedSteps++;
    if (s.plan.slides != null) {
      plannedSlides += s.plan.slides;
      const now = ownSlides(model, s, facts);
      if (now !== s.plan.slides) add('info', 'plan-slides-differ', { step: s.n, node: nameOf(s.entry), planned: s.plan.slides, now }, `Step ${s.n} (${nameOf(s.entry)}): ${s.plan.slides} slide${s.plan.slides === 1 ? '' : 's'} planned, ${now} now${now < s.plan.slides ? ' — realizePlan adds the empty slides still missing' : ''}`, { steps: [s.key], slides: [s.slide] });
    }
    if (s.plan.minutes != null) { plannedMinutes += s.plan.minutes; minutesSteps++; }
  }
  const budget = model.deckPlan && model.deckPlan.plan.minutes != null ? model.deckPlan.plan.minutes : null;
  if (budget != null && minutesSteps && plannedMinutes > budget) add('warn', 'plan-over-budget', { planned: numText(plannedMinutes), budget: numText(budget) }, `The steps' plans add up to ${numText(plannedMinutes)} min, over the deck's ${numText(budget)} min`);

  // the steps and their slides
  const content = (facts || []).filter((f) => !f.hidden && !f.cover);
  const isContent = (sl) => !!(facts[sl - 1] && !facts[sl - 1].hidden && !facts[sl - 1].cover);
  for (const s of steps) {
    const k = s.slides.filter(isContent).length;
    if (k > 4) add('info', 'step-long', { step: s.n, node: nameOf(s.entry), count: k }, `Step ${s.n} (${nameOf(s.entry)}) runs over ${k} slides — more than one node's worth?`, { steps: [s.key], slides: [s.slide] });
  }
  const skel = steps.filter((s) => s.slides.every((x) => isSkeleton(model.blocks[x].text)));
  if (skel.length) add('info', 'step-skeleton', { steps: numsText(skel.map((s) => s.n)) }, `No slide made yet for step${skel.length > 1 ? 's' : ''} ${numsText(skel.map((s) => s.n))}`, { steps: skel.map((s) => s.key), slides: [...new Set(skel.map((s) => s.slide))] });
  if (steps.length || model.branches.length) {
    const first = Math.min(...[...steps, ...model.branches].map((b) => b.slide));
    const pre = content.filter((f) => f.slide < first).map((f) => f.slide);
    if (pre.length) add('warn', 'before-first-step', { pages: pagesText(facts, pre) }, `${pagesText(facts, pre)} ${pre.length > 1 ? 'come' : 'comes'} before the first step — on no step of the route`, { slides: pre });
  }
  for (const x of model.branches) {
    if (x.fromRaw && !x.fromStep) add('warn', 'branch-from-unknown', { branch: x.title || x.id, from: x.fromRaw }, `The branch ${x.title || x.id} goes off from "${x.fromRaw}", which no step visits`, { slides: [x.slide] });
  }

  const rank = { error: 0, warn: 1, info: 2 };
  findings.sort((a, b) => rank[a.level] - rank[b.level]);
  // the story's own counts; the graphs' findings (kg-*, but not kg-unreadable — the deck's reference) apart
  const ofGraph = (f) => f.code.startsWith('kg-') && f.code !== 'kg-unreadable';
  const count = (lv) => findings.filter((f) => f.level === lv && !ofGraph(f)).length;
  const countKg = (lv) => findings.filter((f) => f.level === lv && ofGraph(f)).length;
  return {
    summary: {
      steps: steps.length,
      branches: model.branches.length,
      contentSlides: content.length,
      slidesInSteps: content.filter((f) => model.owner[f.slide] && model.owner[f.slide].t === 'step').length,
      slidesInNoStep: content.filter((f) => !model.owner[f.slide]).length,
      knowledgeFiles: (kgs || []).length,
      kgNodes: idx.byId.size,
      visited: new Set(steps.filter((s) => s.entry.ref).map((s) => s.entry.ref)).size,
      local: new Set(steps.filter((s) => !s.entry.ref).map((s) => s.entry.name)).size,
      assumed: assumed.size,
      goals: goals.length,
      goalsReached: reached,
      oldBeats: model.beats.length,
      // the tags and the plans
      tagged: byNode.size,
      tagKinds: model.tags.kinds.length,
      tagCounts: Object.fromEntries(TAG_KINDS.map((k) => [k, (model.tags.kinds.find((x) => x.key === k) || { entries: [] }).entries.length])),
      noRoute: model.noRoute,
      planned: plannedSteps,
      plannedSlides,
      plannedMinutes,
      budget,
      errors: count('error'), warnings: count('warn'), notes: count('info'),
      kgErrors: countKg('error'), kgWarnings: countKg('warn'), kgNotes: countKg('info'),
    },
    findings,
  };
}

// ---- the view (the Story panel, the MCP tools) --------------------------------------------------

/** The story as a reader sees it: the sheet, the steps with their slides and nodes, the
 *  branches, the slides, the map (the graphs' nodes and edges, the route, the side paths) and
 *  the analysis. `kgs` = [{written, path, ok, error?, model}] (the service reads them);
 *  `positions` = where the person put the deck's own words on the map. */
function storyView(text0, kgs = [], positions = {}, context = {}) {
  const model = parseDeckStory(text0);
  const texts = model.blocks.map((b) => b.text);
  const facts = review.slideFacts(texts);
  const idx = kgIndex(kgs);
  resolveAliases(model, idx);
  const byNode = tagsByNode(model);
  const entryView = (e) => {
    const hit = e.ref ? idx.byId.get(e.ref) : null;
    return { key: entryKey(e), ref: e.ref, name: e.name, note: e.note, raw: e.raw, label: hit ? hit.node.label : (e.ref ? `#${e.ref}` : e.name), kg: hit ? hit.path : null, known: !!hit, ...(e.renamedFrom ? { renamedFrom: e.renamedFrom } : {}), ...(e.malformed ? { malformed: true } : {}) };
  };
  const pageOf = (s) => (facts[s - 1] ? facts[s - 1].page : null);
  const steps = model.steps.map((s) => {
    const mk = s.mark;
    const shared = marksOn(model, s.slide).length > 1;
    const tags = byNode.get(entryKey(s.entry)) || [];
    return {
      key: s.key, n: s.n, entry: entryView(s.entry), visit: s.visit,
      slide: s.slide, slides: s.slides, pages: s.slides.map(pageOf).filter((p) => p != null),
      sidePaths: s.sidePaths.map((p) => ({ path: p.path.map(entryView), label: p.label, raw: p.raw })),
      skeleton: s.slides.every((x) => isSkeleton(model.blocks[x].text)),
      // what the deck's tags say of its node, and its plan (how carefully, how many slides …)
      deckTags: tags, plan: planOut(s.plan), slideCount: ownSlides(model, s, facts),
      ...(suggestedDepth(tags) ? { suggestedDepth: suggestedDepth(tags) } : {}),
      ...(s.planDir ? { planSlide: s.planDir.slide } : {}),
      // what nothing reads on its mark (shown, so that it can be moved where it belongs)
      ...(s.last && mk.kind === 'step' && (mk.extra.length || mk.notes.length) ? { extra: mk.extra.map((f) => ({ label: f.label, value: f.value })), notes: mk.notes } : {}),
      ...(mk.kind === 'step' && mk.entries.length > 1 ? { several: true } : {}),
      ...(shared ? { shared: true } : {}),
      // the old form: the beat it is read from (its fields — convertBeats moves them to the sheet)
      ...(mk.kind === 'beat' ? { beat: { id: mk.id, n: mk.n, title: mk.title, kind: mk.beatKind, fields: mk.fields.map((f) => ({ label: f.label, value: f.value, role: f.role })) } } : {}),
    };
  });
  const branches = model.branches.map((x) => ({
    id: x.id, n: x.n, title: x.title, explicitId: x.explicitId, slide: x.slide, slides: x.slides, pages: x.slides.map(pageOf).filter((p) => p != null),
    from: x.fromRaw, fromStep: x.fromStep, purpose: x.purpose, knowledge: x.knowledge.map(entryView), fields: x.fields.map((f) => ({ label: f.label, value: f.value, role: f.role })),
  }));
  // the goals and what is assumed known: the tags ゴール / 既知 (the sheet's lines among them);
  // `sheet.goals` / `sheet.assumed` say the same, for the readers of before
  const goals = model.goals.map(entryView);
  const assumedList = model.assumed.map(entryView);
  const sheet = model.sheet ? { text: model.sheet.text, goals, assumed: assumedList, ...(model.sheet.goals.length || model.sheet.assumed.length ? { tagLines: true } : {}) } : null;
  const analysis = analyzeStory(model, kgs, facts, context);
  const tags = {
    kinds: model.tags.kinds.map((k) => ({
      key: k.key, builtin: k.builtin, name: kindName(k, model.lang), written: k.name, meaning: k.meaning,
      ...(k.builtin ? { builtinMeaning: TAG_MEANING[k.builtin] } : {}),
      count: k.entries.length,
      entries: k.entries.map((e) => ({ ...entryView(e), ...(e.fromSheet ? { fromSheet: true } : {}) })),
    })),
    nodes: byNode.size,
  };
  const deckPlanOut = model.deckPlan ? planOut(model.deckPlan.plan) : null;
  const plan = {
    deck: deckPlanOut,
    steps: analysis.summary.planned, slides: analysis.summary.plannedSlides, minutes: analysis.summary.plannedMinutes,
    budget: analysis.summary.budget,
    over: analysis.summary.budget != null && analysis.summary.plannedMinutes > analysis.summary.budget,
  };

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
  // the tags: every node tagged is on the map with its tags (the goals and what is assumed
  // known keep their marks); what the decks before this one did with it
  for (const k of model.tags.kinds) for (const e of k.entries) touch(e);
  for (const e of model.assumed) touch(e).assumed = true;
  for (const e of model.goals) touch(e).goal = true;
  // the route: step after step, each node numbered by the steps that visit it
  const route = model.steps.map((s) => { const nd = touch(s.entry); if (!nd.visits.includes(s.n)) nd.visits.push(s.n); return { key: nd.key, n: s.n }; });
  for (let i = 0; i + 1 < route.length; i++) {
    if (route[i].key === route[i + 1].key) continue;
    edges.push({ type: 'route', source: route[i].key, target: route[i + 1].key, step: route[i + 1].n, from: route[i].n });
  }
  // side paths: from the step's node
  model.steps.forEach((s) => {
    s.sidePaths.forEach((p, pi) => {
      let prev = touch(s.entry).key;
      let labelled = false;
      p.path.forEach((e) => {
        const nd = touch(e);
        if (!nd.sideOf.includes(s.n)) nd.sideOf.push(s.n);
        if (prev && prev !== nd.key) {
          edges.push({ type: 'side', source: prev, target: nd.key, step: s.n, path: pi, ...(!labelled && p.label ? { label: p.label } : {}) });
          labelled = true;
        }
        prev = nd.key;
      });
    });
  });
  // branches: from the step they go off from
  model.branches.forEach((x) => {
    const from = x.fromStep ? model.steps[x.fromStep - 1] : null;
    let prev = from ? touch(from.entry).key : null;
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

  for (const nd of nodes.values()) {
    const tg = byNode.get(nd.key);
    if (tg && tg.length) nd.deckTags = tg;
    const before = earlierHow(context, nd.key);
    if (before.length) nd.earlier = before.map((h) => ({ deck: h.deck, how: h.how }));
  }

  const startsAt = new Map();
  for (const s of model.steps) { if (!startsAt.has(s.slide)) startsAt.set(s.slide, []); startsAt.get(s.slide).push(s.n); }
  const slides = facts.map((f) => {
    const o = model.owner[f.slide];
    return {
      slide: f.slide, id: f.id, page: f.page, heading: f.heading, hidden: f.hidden, cover: f.cover,
      step: o && o.t === 'step' ? o.key : null, stepN: o && o.t === 'step' ? o.n : null, starts: startsAt.get(f.slide) || [],
      branch: o && o.t === 'branch' ? o.id : null,
    };
  });
  return {
    lang: model.lang,
    knowledge: model.knowledge ? model.knowledge.paths : [],
    sheet,
    goals,
    assumed: assumedList,
    tags,
    plan,
    ...(model.noRoute ? { noRoute: true } : {}),
    steps,
    branches,
    slides,
    ...(model.beats.length ? { oldBeats: model.beats.length } : {}),
    ...(context && context.earlier ? { earlier: { decks: context.earlier.decks || [], ...(context.earlier.note ? { note: context.earlier.note } : {}) } } : {}),
    map: { nodes: [...nodes.values()], edges },
    analysis,
  };
}

/** What the presenter shows for the slide on screen (SYNC_STATE `flow`): every step with the
 *  slides it runs over — its node's name (from the graphs, when given) and one line. */
function presenterSteps(text, kgs = []) {
  const model = parseDeckStory(text);
  const idx = kgIndex(kgs);
  resolveAliases(model, idx);
  const tags = tagsByNode(model);
  return model.steps.map((s) => {
    const hit = s.entry.ref ? idx.byId.get(s.entry.ref) : null;
    const plan = planOut(s.plan);
    const own = (tags.get(entryKey(s.entry)) || []).map((t) => t.name).filter(Boolean);
    return {
      n: s.n, key: s.key, label: hit ? hit.node.label : (s.entry.ref ? `#${s.entry.ref}` : s.entry.name), note: s.entry.note,
      summary: hit && hit.node.summary ? String(hit.node.summary) : '', from: s.slide, to: lastSlideOf(s),
      // the step's plan (how carefully, the minutes, what is added) and its node's tags
      ...(plan ? { plan } : {}), ...(own.length ? { tags: own } : {}),
    };
  });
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
 *  `afterEnd` (the end of a directive already there). → {text, at: where the directive starts}. */
function putInBlock(text, block, comment, afterEnd) {
  if (afterEnd != null) return { text: splice(text, afterEnd, afterEnd, `\n${comment}`), at: afterEnd + 1 };
  const body = text.slice(block.start, block.end);
  const lead = /^\s*/.exec(body)[0];
  const nl = lead.lastIndexOf('\n');
  const at = block.start + (nl >= 0 ? nl + 1 : 0);
  if (!body.trim()) {
    const pre = block.start > 0 ? '\n' : '';
    return { text: splice(text, block.start, block.end, `${pre}${comment}\n`), at: block.start + pre.length };
  }
  return { text: splice(text, at, at, `${comment}\n`), at };
}
/** Put a directive at the end of the meta page (before its trailing blank lines). */
function putInMeta(text, block, comment) {
  const body = text.slice(block.start, block.end);
  const at = block.start + body.replace(/\s+$/, '').length;
  return splice(text, at, at, `${at > 0 ? '\n' : ''}${comment}`);
}
/** How the deck writes a slide break: `---` right under the text when the deck does so more
 *  often than with blank lines around it (the blank lines are the default). */
function breakOf(text) {
  const tight = (text.match(/[^\n]\n---[ \t]*\n(?!\n)/g) || []).length;
  const airy = (text.match(/\n\n---[ \t]*\n\n/g) || []).length;
  return tight > airy ? '\n---\n' : '\n\n---\n\n';
}
/** A new slide holding `comment`, after slide `after` (0 = right after the meta page), its
 *  break written as the deck writes its own. → {text, at: where the directive starts}. */
function newSlideAfter(text, blocks, after, comment) {
  const b = blocks[after];
  const at = b.start + b.text.replace(/\s+$/, '').length;
  const tail = text.slice(at);
  const ins = breakOf(text);
  // the last block: the file's final newline stays last
  if (after === blocks.length - 1) {
    const head = `${text.slice(0, at)}${ins}`;
    return { text: `${head}${comment}\n${tail.replace(/^\s+/, '')}`, at: head.length };
  }
  return { text: splice(text, at, at, `${ins}${comment}`), at: at + ins.length };
}
/** The blocks put back together (`---` between them; the text's final newline kept). */
function rejoin(blocks, endsNl) {
  for (let i = 0; i < blocks.length - 1; i++) if (!blocks[i].sep) blocks[i].sep = '---';
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], sep: null };
  let text = joinBlocks(blocks);
  if (endsNl && !text.endsWith('\n')) text += '\n';
  return text;
}
/** A slide left with nothing (after its mark went) goes too — never the meta page, never the
 *  only slide. */
function dropIfBlank(text, slide) {
  const again = parseDeckStory(text);
  const blk = again.blocks[slide];
  if (!blk || slide < 1 || blk.text.trim() || again.blocks.length <= 2) return text;
  const prev = again.blocks[slide - 1];
  let out = `${text.slice(0, prev.end)}${text.slice(blk.end)}`;
  if (slide === again.blocks.length - 1 && !out.endsWith('\n')) out += '\n';
  return out;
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
/** The one node of a step: an entry (text or object); several → refused (one step per node). */
function oneEntry(v, where) {
  const list = checkEntries(makeEntries(v == null ? [] : (Array.isArray(v) ? v : [v]), where), where);
  if (list.length !== 1) throw new Error(`${where}: give "entry" — the ONE node of the step: "#id", "#id（note）" or the deck's own words${list.length > 1 ? ' (a step visits one node: add one step each)' : ''}`);
  return list[0];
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
/** A step's side paths: a list (texts, objects, lists of entries), one object, or a text with
 *  commas between paths. */
function sidePathsOf(list, where) {
  if (list == null || list === '') return [];
  const items = Array.isArray(list) ? list : typeof list === 'object' ? [list] : splitTop(textArg(list, where, 'sidePaths'));
  return items.map((s) => sidePathText(s, where)).filter(Boolean);
}
/** `fields` = {label: value}: each value one line of text (null = the line goes). */
function fieldsOf(fields, where) {
  if (fields == null) return {};
  if (typeof fields !== 'object' || Array.isArray(fields)) throw new Error(`${where}: fields is {label: value}, e.g. {"用途": "…"} — got ${shownArg(fields)}`);
  const out = {};
  for (const [label, v] of Object.entries(fields)) out[label] = v === null ? null : textArg(v, where, `field "${label}"`);
  return out;
}

/** A directive's items with a field set (value '' / null = the line goes; a new one is added
 *  after the last field). `label` may be a role name (purpose, from …): the directive's own label
 *  for it is used, else the deck's language's. */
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

/** A branch's id: `want` when free, else '' (its place names it). */
function freshId(model, want) {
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
  const model = parseDeckStory(text);
  let out = model.text;
  const jobs = [];
  const fix = (value) => splitTop(value).map((s) => { const e = parseEntry(s); const r = match(e); return r == null ? s : (e.note ? `${r}（${e.note}）` : r); }).join(', ');
  const fixPath = (value) => {
    const { head, note } = trailingNote(value);
    const parts = String(head).split(/\s*(?:→|->|⇒|=>)\s*/).map((x) => { const e = parseEntry(x.trim()); const r = match(e); return r == null ? x.trim() : r; });
    return `${parts.join(' → ')}${note ? `（${note}）` : ''}`;
  };
  // `から` names a step by its node (or a number, an old beat's id: left alone)
  const fixFrom = (value) => { const v = String(value || '').trim(); if (!v || /^\d+$/.test(v)) return value; const r = match(parseEntry(v)); return r == null ? value : r; };
  for (const x of [...model.marks, ...model.branches]) {
    let changed = false;
    let head = x.head;
    if (x.kind === 'step') { const h = fix(x.head); if (h !== x.head) { head = h; changed = true; } }
    const items = x.items.map((it) => {
      if (it.type !== 'field') return it;
      const role = roleOf(it.label);
      if (role === 'knowledge' && x.kind !== 'step') { const v = fix(it.value); if (v !== it.value) { changed = true; return { ...it, value: v }; } }
      if (role === 'branch') { const v = fixPath(it.value); if (v !== it.value) { changed = true; return { ...it, value: v }; } }
      if (role === 'from' && x.kind === 'branch') { const v = fixFrom(it.value); if (v !== it.value) { changed = true; return { ...it, value: v }; } }
      return it;
    });
    if (!changed) continue;
    jobs.push({ at: x, comment: x.kind === 'step' ? serializeStep({ head, items }) : serializeBody(x.kind, { title: x.title, id: x.explicitId ? x.id : '', items }) });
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
  // the @tag lines (each written back as it was: one kind on one line, or the block form)
  for (const d of model.tagDirs) {
    let changed = false;
    const groups = d.groups.map((g) => ({
      ...g,
      written: g.entries.map((e) => { const r = match(e); if (r == null) return e.raw; changed = true; return e.note ? `${r}（${e.note}）` : r; }),
    }));
    if (changed) jobs.push({ at: d, comment: serializeTagDir(groups, d.problems, model.lang) });
  }
  jobs.sort((a, b) => b.at.start - a.at.start);
  for (const j of jobs) out = splice(out, j.at.start, j.at.end, j.comment);
  return { text: out, changed: jobs.length };
}

/** A @tag directive written back: one kind → one line; several (or lines not read) → the block
 *  form, one `- KIND: entries` line each (the lines not read kept as they were). */
function serializeTagDir(groups, problems, lang) {
  const head = (g) => `${oneLine(g.name)}${g.meaning ? `（${oneLine(g.meaning)}）` : ''}`;
  if (groups.length === 1 && !(problems || []).length) return serializeTag(groups[0].name, groups[0].meaning, groups[0].written, lang);
  const sep = lang === 'en' ? ', ' : '，';
  const lines = groups.map((g) => `- ${escC(head(g))}:${g.written.length ? ` ${escC(g.written.map(oneLine).join(sep))}` : ''}`);
  return `<!-- @tag:\n${[...lines, ...(problems || []).map(escC)].join('\n')}\n-->`;
}

// ---- the tags written: one line per kind ------------------------------------------------------------

const TAG_PLACE = '\u0000MDP-TAGS\u0000';
/** The deck's tags as kinds to edit: [{key, builtin, name, meaning, entries: [entry texts]}]
 *  (the story sheet's ゴール / 前提 lines among them). */
const tagKindsOf = (model) => model.tags.kinds.map((k) => ({ key: k.key, builtin: k.builtin, name: k.name, meaning: k.meaning, entries: k.entries.map((e) => e.raw) }));
/** The built-in kinds first (ゴール, 含める, おさらい, 既知), then the deck's own as they came. */
const sortKinds = (kinds) => [...TAG_KINDS.map((b) => kinds.find((k) => k.builtin === b)).filter(Boolean), ...kinds.filter((k) => !k.builtin)];
/** The tags written as one `@tag` line per kind — where the first @tag was, else at the end of
 *  the meta page —, every other @tag line and the story sheet's ゴール / 前提 lines taken out
 *  (they are tags now; a sheet left empty goes). A kind of the deck's own with a meaning and no
 *  node stays (`発展（…）:`). */
function writeTags(text, model, kinds) {
  const lang = model.lang;
  const lines = sortKinds(kinds)
    .filter((k) => k.entries.length || (!k.builtin && k.meaning))
    .map((k) => serializeTag(k.name || TAG_NAMES[lang === 'en' ? 'en' : 'ja'][k.builtin], k.meaning, k.entries, lang));
  const jobs = model.tagDirs.map((d, i) => ({ at: d, insert: i === 0 ? TAG_PLACE : null }));
  if (model.sheet && (model.sheet.goals.length || model.sheet.assumed.length)) {
    const rest = model.sheet.text.split('\n').filter((l) => {
      const f = FIELD_RE.exec(l);
      if (!f) return true;
      const role = roleOf(f[2]);
      return !((role === 'goal' || role === 'assumed') && parseEntries(f[4]).length);
    }).join('\n').replace(/^\s*\n|\s+$/g, '');
    jobs.push({ at: model.sheet, insert: rest.trim() ? `<!-- @story:\n${escC(rest)}\n-->` : null });
  }
  jobs.sort((a, b) => b.at.start - a.at.start);
  let out = text;
  for (const j of jobs) out = j.insert != null ? splice(out, j.at.start, j.at.end, j.insert) : cut(out, j.at);
  const block = lines.join('\n');
  const p = out.indexOf(TAG_PLACE);
  if (p >= 0) out = block ? splice(out, p, p + TAG_PLACE.length, block) : cut(out, { start: p, end: p + TAG_PLACE.length });
  else if (block) out = putInMeta(out, blockRanges(out)[0], block);
  return out;
}
/** An entry text with `note` as its note ('' = none; null = the one it has). */
function withNote(raw, note) {
  if (note == null) return raw;
  const e = parseEntry(raw);
  return `${entryRefText(e)}${note ? `（${note}）` : ''}`;
}

// ---- the plan: what an op gives --------------------------------------------------------------------

/** What is added to a step: {label, text, minutes?} or its line ("演習: 標準誤差を手で計算する（2 分）"). */
function extrasOf(v, where) {
  if (v == null || v === '') return [];
  const list = Array.isArray(v) ? v : [v];
  return list.map((x, i) => {
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      const text = oneLine(textArg(x.text != null ? x.text : x.what, where, `extras[${i}].text`));
      const label = oneLine(textArg(x.label != null ? x.label : x.kind, where, `extras[${i}].label`));
      let minutes = null;
      if (x.minutes != null && x.minutes !== '') {
        minutes = Number(x.minutes);
        if (!Number.isFinite(minutes) || minutes < 0) throw new Error(`${where}: extras[${i}].minutes is a number of minutes`);
      }
      if (!text && !label) throw new Error(`${where}: extras[${i}] says nothing — {label: "演習", text: "…", minutes?}`);
      return { label, text, minutes };
    }
    const line = oneLine(textArg(x, where, `extras[${i}]`));
    if (!line) return null;
    const p = parsePlanBody(`\n- ${line}`).extras[0];
    return p || null;
  }).filter(Boolean);
}
const countArg = (v, where, what) => {
  if (v == null || v === '') return null;
  const n = Number(typeof v === 'string' ? v.normalize('NFKC').replace(/\s*(枚|slides?|分|min(ute)?s?)$/i, '') : v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${where}: ${what} is a number (0 or more)`);
  return what === 'slides' ? Math.round(n) : n;
};
const copyPlan = (p) => (p ? { depth: p.depth, depthWord: p.depthWord, slides: p.slides, minutes: p.minutes, noRoute: !!p.noRoute, notes: [...(p.notes || [])], extras: (p.extras || []).map((x) => ({ ...x })) } : { depth: null, depthWord: '', slides: null, minutes: null, noRoute: false, notes: [], extras: [] });

const PLACE = '\u0000MDP-PLACE\u0000';
/** A step's mark with its plan after it (the text to move). */
const markWithPlan = (text, s) => `${text.slice(s.mark.start, s.mark.end)}${s.planDir ? `\n${text.slice(s.planDir.start, s.planDir.end)}` : ''}`;
/** Step `s`'s mark — and its plan — moved to offset `at` of the text (never inside a directive):
 *  after it (`\n` + the mark) or, `before`, ahead of it (the mark + `\n`). */
function moveMarkTo(text, s, at, before) {
  const moving = markWithPlan(text, s);
  let t = splice(text, at, at, before ? `${PLACE}\n` : `\n${PLACE}`);
  const m2 = parseDeckStory(t);
  const s2 = m2.steps.find((x) => x.key === s.key);
  for (const p of [s2.mark, s2.planDir].filter(Boolean).sort((a, b) => b.start - a.start)) t = cut(t, p);
  const p = t.indexOf(PLACE);
  return splice(t, p, p + PLACE.length, moving);
}
/** A step's plan moved right after its mark (a plan further down would be taken by a mark put
 *  between them). */
function pinPlan(text, s) {
  if (!s.planDir) return text;
  if (s.planDir.slide === s.slide && !text.slice(s.mark.end, s.planDir.start).trim()) return text;
  const planText = text.slice(s.planDir.start, s.planDir.end);
  const t = cut(text, s.planDir);
  return splice(t, s.mark.end, s.mark.end, `\n${planText}`);
}

/** Every @step mark that names several nodes made one mark per node (its side paths and other
 *  lines stay with its last node) — the form the step operations edit. */
function splitMarks(text) {
  const model = parseDeckStory(text);
  const several = model.marks.filter((m) => m.kind === 'step' && m.entries.length > 1).sort((a, b) => b.start - a.start);
  let out = model.text;
  for (const m of several) {
    const marks = m.entries.map((e, i) => serializeStep({ head: e.raw, items: i === m.entries.length - 1 ? m.items : [] }));
    out = splice(out, m.start, m.end, marks.join('\n'));
  }
  return out;
}

// ---- the old form (@beat, MDP ≤ 1.6) rewritten as steps ---------------------------------------------

const today = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
/** A beat's own words for the story sheet: its title, the nodes it visited, its fields and lines
 *  (a field the sheet reads — a goal, what is assumed — is renamed, so it stays a note). */
function beatRecord(b, lang) {
  const en = lang === 'en';
  // a title that carries its own number (a step moved in from a flow file: `3. …`) keeps it
  const numbered = /^\d+[a-z]?\s*[.．)）]/.test(b.title || '');
  const out = [numbered
    ? (en ? `### Beat ${b.title}` : `### 段 ${b.title}`)
    : (en ? `### Beat ${b.n}${b.title ? `: ${b.title}` : ''}` : `### 段 ${b.n}${b.title ? `：${b.title}` : ''}`)];
  if (b.knowledge.length) out.push(`- ${en ? 'visited' : '通った知識'}: ${b.knowledge.map((e) => e.raw).join(', ')}`);
  for (const it of b.items) {
    if (it.type === 'text') { out.push(it.raw); continue; }
    if (it.type !== 'field') continue;
    const role = roleOf(it.label);
    if (role === 'knowledge' || role === 'branch') continue;
    const label = role === 'goal' || role === 'assumed' ? (en ? `beat's ${it.label}` : `段の${it.label}`) : it.label;
    out.push(`${it.bullet || '- '}${label}${it.colon || ':'}${it.value ? ` ${oneLine(it.value)}` : ''}`);
  }
  return out.join('\n');
}
/** The old form rewritten: each @beat → one `<!-- @step: … -->` per node it visits, where the
 *  beat was (its side paths on the last; a beat that visits nothing → a step of its title's
 *  words); a beat's own fields (問い, 仕掛け, 腹落ち, つなぎ, 時間, 種類, other lines) → a section
 *  at the end of the story sheet, so nothing is lost; a branch going off from a beat → from its
 *  last step. → {text, report: {beats, steps, recorded, branches}}. */
function convertBeats(text0, { date } = {}) {
  let text = normalize(text0);
  const model = parseDeckStory(text);
  if (!model.beats.length) return { text, report: { beats: 0, steps: 0, recorded: 0, branches: 0 } };
  const lang = model.lang;
  const recordParts = [];
  const jobs = [];
  let nSteps = 0;
  let nBranches = 0;
  const lastEntryOf = (b) => {
    const list = b.knowledge.length ? b.knowledge : (b.title ? [parseEntry(oneLine(b.title))] : []);
    return list[list.length - 1] || null;
  };
  for (const b of model.beats) {
    const entries = b.knowledge.length ? b.knowledge.map((e) => e.raw) : (b.title ? [oneLine(b.title)] : []);
    const sides = b.items.filter((it) => it.type === 'field' && roleOf(it.label) === 'branch' && it.value);
    const marks = entries.map((raw, i) => serializeStep({ head: raw, items: i === entries.length - 1 ? sides.map((it) => ({ ...it })) : [] }));
    nSteps += marks.length;
    jobs.push({ at: b, insert: marks.join('\n') });
    const own = b.items.some((it) => it.type === 'text' || (it.type === 'field' && !['knowledge', 'branch'].includes(roleOf(it.label))));
    if (own) recordParts.push(beatRecord(b, lang));
  }
  for (const x of model.branches) {
    const raw = String(x.fromRaw || '').trim();
    if (!raw || raw.startsWith('#') || /^\d+$/.test(raw)) continue;
    const b = model.beats.find((y) => y.id === raw);
    const e = b ? lastEntryOf(b) : null;
    if (!e) continue;
    const items = x.items.map((it) => (it.type === 'field' && roleOf(it.label) === 'from' ? { ...it, value: entryRefText(e) } : it));
    jobs.push({ at: x, insert: serializeBody('branch', { title: x.title, id: x.explicitId ? x.id : '', items }) });
    nBranches++;
  }
  jobs.sort((a, c) => c.at.start - a.at.start);
  for (const j of jobs) text = j.insert ? splice(text, j.at.start, j.at.end, j.insert) : cut(text, j.at);
  if (recordParts.length) {
    const d = date || today();
    const block = lang === 'en'
      ? [`## Notes of the old beats (moved here from @beat on ${d})`, '', 'What each beat said besides its nodes. The route is now the @step marks on the slides, one node each.', '', recordParts.join('\n\n')].join('\n')
      : [`## 以前の段の記録（${d} に @beat から移した）`, '', '段ごとに，知識のほかに書かれていた欄です．経路はいま各スライドの @step（ノード 1 つずつ）にあります．', '', recordParts.join('\n\n')].join('\n');
    const m2 = parseDeckStory(text);
    const sheet = m2.sheet ? m2.sheet.text.replace(/\s+$/, '') : '';
    text = applyStoryOps(text, [{ op: 'setSheet', text: sheet ? `${sheet}\n\n${block}` : block }]).text;
  }
  return { text, report: { beats: model.beats.length, steps: nSteps, recorded: recordParts.length, branches: nBranches } };
}

const OLD_OPS = new Set(['addBeat', 'setBeat', 'removeBeat', 'moveBeat', 'setBeatSlide', 'setBeatSlides', 'visit', 'unvisit']);
const STEP_OPS = new Set(['addStep', 'setStep', 'removeStep', 'moveStep', 'setStepSlide', 'setStepSlides', 'addSidePath', 'removeSidePath', 'setPlan', 'realizePlan']);
const TAG_OPS = new Set(['tag', 'untag', 'setTags', 'defineTag', 'removeTagKind', 'routeToTags']);
const KIND_HELP = 'ゴール / 含める / おさらい / 既知 (goal / include / review / known), or a word of the deck\'s own — its meaning in brackets: "発展（時間があれば触れる）"';

/**
 * Apply edit operations to a deck's text. Ops (each sees the result of the ones before):
 *  - {op:'setSheet', text}                       the @story sheet ('' removes it)
 *  - {op:'setSheetField', field:'goal'|'assumed', entries:[…]}
 *  - {op:'setKnowledgeFiles', paths:[…]}         the @knowledge line ([] removes it)
 *  - {op:'addStep', entry, sidePaths?, slide?: n  (on that slide, after the marks there)
 *        | after?: step | null  (a NEW slide after that step's slides; null = before the first
 *          step; `sameSlide: true` = on that step's slide, right after its mark)
 *        | neither (a new slide at the end)}
 *  - {op:'setStep', step, entry?, sidePaths?}    its node / its side paths
 *  - {op:'removeStep', step}                     its mark; a slide it leaves blank goes too
 *  - {op:'moveStep', step, after: step | null}   alone on its first slide: its slides move with
 *                                                it; sharing that slide: only its mark moves
 *  - {op:'setStepSlide', step, slide}            the step starts on another slide
 *  - {op:'setStepSlides', step, slides:[markdown…]}  its slides written anew (③)
 *  - {op:'addSidePath', step, path:[…], label?} / {op:'removeSidePath', step, index}
 *  - {op:'addBranch', title, from?: step, purpose?, knowledge?:[…], slide?: n | after?: step}
 *  - {op:'setBranch', id, title?, from?, purpose?, knowledge?:[…], fields?:{label: value | null}} / {op:'removeBranch', id}
 *  - {op:'renameRef', from, to}                  #from → #to everywhere (a node renamed)
 *  - {op:'promote', name, to}                    the deck's word `name` → #to everywhere
 *  - {op:'tag', kind, node | entries, note?, replace?}  nodes given a tag (replace: out of the
 *                                                built-in kinds that contradict it — a node moved
 *                                                so keeps its note unless one is given)
 *  - {op:'untag', node | entries, kind?}         a tag taken off (no kind: every tag of the node)
 *  - {op:'setTags', kind, entries, meaning?}     a kind's nodes written anew ([] = none)
 *  - {op:'defineTag', kind, meaning?, rename?}   a kind's meaning / name (a kind of the deck's own)
 *  - {op:'removeTagKind', kind}                  a kind and its tags taken out
 *  - {op:'routeToTags'}                          the route's nodes tagged 含める (the goals and
 *                                                what is assumed keep their tags)
 *  - {op:'setPlan', step, depth?, slides?, minutes?, note?, extras?}   a step's plan
 *  - {op:'setDeckPlan', minutes?, slides?, note?, route?}  the deck's plan (route: false = 道筋なし)
 *  - {op:'realizePlan', steps?}                  empty slides added where a step has fewer than
 *                                                its plan says (never one taken away)
 *  - {op:'convertBeats'}                         the old @beat marks → steps (their fields → the sheet)
 *  - {op:'importFlow', flowText, replace?}       a retired flow file moved into the deck
 *  - {op:'clearStory'}                           every @story / @step / @beat / @branch / @tag /
 *                                                @plan removed
 * A step is named by its number, its key ("#id", "#id~2", "local:words") or its node. An entry
 * is its text ("#id", "#id（note）", the deck's words) or {ref|id|name, note?}; a side path is its
 * text ("#a → #b（label）") or {path: [entries], label?}. Every other value where text belongs is
 * text: an object there is refused (String() of it wrote "[object Object]").
 * A setSheetField goal / assumed writes the tags ゴール / 既知 (every tag op moves the sheet's
 * ゴール / 前提 lines into @tag lines).
 * Returns { text, created: [step keys / branch ids], report? (importFlow, convertBeats,
 * realizePlan, routeToTags), written? (setStepSlides: per op, the step and its slides now) };
 * throws an Error naming the op that cannot apply.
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
    if (OLD_OPS.has(op.op)) {
      throw new Error(`${where}: the story's route is written as STEPS now (MDP 1.7: <!-- @step: #id --> on a slide, one node each, numbered by the slides' order; no fields — the audience's question, the insight … go into the story sheet). Use addStep {entry, after?}, setStep, removeStep, moveStep, setStepSlide, setStepSlides {step, slides}, addSidePath {step, …}. A deck still in the old form (@beat): {op: "convertBeats"} first.`);
    }
    let model = parseDeckStory(text);
    if (STEP_OPS.has(op.op)) {
      if (model.beats.length) throw new Error(`${where}: this deck's story is still in the old form (${model.beats.length} @beat mark${model.beats.length > 1 ? 's' : ''}) — convert it first: {op: "convertBeats"} (in the same call is fine: the ops apply in order)`);
      // a mark naming several nodes: one mark per node first (the same route)
      if (model.marks.some((m) => m.kind === 'step' && m.entries.length > 1)) { text = splitMarks(text); model = parseDeckStory(text); }
    }
    const lang = model.lang;
    const L = LABELS[lang];
    const step = (ref, what = 'step') => {
      if (ref == null || ref === '') throw new Error(`${where}: give "${what}" — ${STEP_REF}`);
      const listing = () => model.steps.slice(0, 40).map((s) => `${s.n} ${s.key}`).join(', ') || 'none yet';
      if (typeof ref === 'number' || /^\d+$/.test(String(ref).trim())) {
        const s = model.steps[Number(ref) - 1];
        if (!s) throw new Error(`${where}: no step ${ref} (the steps: ${listing()})`);
        return s;
      }
      const r = typeof ref === 'object' ? entryText(ref, where) : oneLine(textArg(ref, where, `"${what}"`));
      const s = model.steps.find((x) => x.key === r) || model.steps.find((x) => x.key === (r.startsWith('local:') ? r : entryKey(parseEntry(r))));
      if (!s) throw new Error(`${where}: no step "${r}" — ${STEP_REF} (the steps: ${listing()})`);
      return s;
    };
    const branch = (id) => { const s = textArg(id, where, 'a branch id'); const b = model.branches.find((x) => x.id === s); if (!b) throw new Error(`${where}: no branch "${s}"`); return b; };
    const slideArg = (v) => {
      const s = Number(v);
      if (!Number.isInteger(s) || s < 1 || s >= model.blocks.length) throw new Error(`${where}: slide is 1 … ${model.blocks.length - 1}`);
      return s;
    };
    // another mark after this step's on its slide (the step then has only that slide)
    const laterOnSlide = (s) => marksOn(model, s.slide).filter((x) => x.start > s.mark.start);
    const markText = (s, patch = {}) => serializeStep({ head: patch.head != null ? patch.head : s.mark.head, items: patch.items || s.mark.items });
    // a kind as an op names it → {name, meaning, builtin}; the deck's kind of that name
    const kindArg = (v) => {
      const s = oneLine(textArg(v, where, '"kind"'));
      if (!s) throw new Error(`${where}: give "kind" — ${KIND_HELP}`);
      const kh = kindHead(s);
      if (!kh) throw new Error(`${where}: "${s}" is no kind's name (a word or two, without # and commas) — ${KIND_HELP}`);
      return kh;
    };
    const findKind = (kinds, kh) => kinds.find((k) => (kh.builtin ? k.builtin === kh.builtin : !k.builtin && normKind(k.name) === normKind(kh.name)));
    const kindOrNew = (kinds, kh) => {
      let k = findKind(kinds, kh);
      if (!k) { k = { key: kh.builtin || kh.name, builtin: kh.builtin, name: kh.builtin ? '' : kh.name, meaning: kh.meaning || '', entries: [] }; kinds.push(k); }
      else if (kh.meaning) k.meaning = kh.meaning;
      return k;
    };
    const nodesArg = () => {
      const list = checkEntries(op.node != null ? makeEntries(Array.isArray(op.node) ? op.node : [op.node], where) : makeEntries(op.entries != null ? op.entries : op.nodes, where), where);
      if (!list.length) throw new Error(`${where}: give "node" (one) or "entries" (several) — ${ENTRY_FORMS}`);
      return list;
    };
    const noteArg = () => (op.note === undefined ? null : oneLine(textArg(op.note, where, '"note"')));
    switch (op.op) {
      case 'setSheet': {
        const v = textArg(op.text, where, 'text').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
        if (model.sheet) text = v ? splice(text, model.sheet.start, model.sheet.end, `<!-- @story:\n${escC(v)}\n-->`) : cut(text, model.sheet);
        else if (v) text = putInMeta(text, model.blocks[0], `<!-- @story:\n${escC(v)}\n-->`);
        break;
      }
      case 'setSheetField': {
        // the goals and what is assumed known are the tags ゴール / 既知 now (the sheet's lines
        // move into @tag lines)
        const role = op.field === 'assumed' ? 'known' : op.field === 'goal' ? 'goal' : null;
        if (!role) throw new Error(`${where}: field is "goal" or "assumed"`);
        const entries = checkEntries(makeEntries(op.entries, where), where);
        const kinds = tagKindsOf(model);
        kindOrNew(kinds, { name: '', meaning: '', builtin: role }).entries = entries;
        text = writeTags(text, model, kinds);
        break;
      }
      case 'tag': {
        const kh = kindArg(op.kind);
        const list = nodesArg();
        const note = noteArg();
        const kinds = tagKindsOf(model);
        const k = kindOrNew(kinds, kh);
        if (op.meaning !== undefined && !kh.builtin) k.meaning = oneLine(textArg(op.meaning, where, '"meaning"'));
        for (const raw of list) {
          const key = entryKey(parseEntry(raw));
          const i = k.entries.findIndex((x) => entryKey(parseEntry(x)) === key);
          // a node moved here from a built-in kind that says otherwise keeps its note (前回の授業
          // still says why it stands where it does), unless a note is given
          let carried = null;
          if (op.replace && kh.builtin && i < 0 && note == null && !parseEntry(raw).note) {
            for (const o of kinds) {
              if (!o.builtin || o === k || TAG_CAT[o.builtin] === TAG_CAT[kh.builtin]) continue;
              const e = o.entries.map(parseEntry).find((x) => entryKey(x) === key && x.note);
              if (e) { carried = e.note; break; }
            }
          }
          const written = withNote(raw, carried != null ? carried : note);
          if (i < 0) k.entries.push(written);
          else if (note != null || parseEntry(raw).note) k.entries[i] = written;
          // out of the built-in kinds that say otherwise (taught / reviewed / assumed known)
          if (op.replace && kh.builtin) {
            for (const o of kinds) {
              if (!o.builtin || o === k || TAG_CAT[o.builtin] === TAG_CAT[kh.builtin]) continue;
              o.entries = o.entries.filter((x) => entryKey(parseEntry(x)) !== key);
            }
          }
        }
        text = writeTags(text, model, kinds);
        break;
      }
      case 'untag': {
        const list = nodesArg().map((x) => entryKey(parseEntry(x)));
        const kinds = tagKindsOf(model);
        const only = op.kind != null && op.kind !== '' ? findKind(kinds, kindArg(op.kind)) : null;
        if (op.kind != null && op.kind !== '' && !only) throw new Error(`${where}: the deck has no tag "${oneLine(textArg(op.kind, where, '"kind"'))}" (its kinds: ${kinds.map((k) => kindName(k, lang)).join(', ') || 'none'})`);
        let removed = 0;
        for (const k of only ? [only] : kinds) {
          const before = k.entries.length;
          k.entries = k.entries.filter((x) => !list.includes(entryKey(parseEntry(x))));
          removed += before - k.entries.length;
        }
        if (!removed) throw new Error(`${where}: ${list.join(', ')} ${list.length > 1 ? 'have' : 'has'} no ${only ? `tag ${kindName(only, lang)}` : 'tag'}`);
        text = writeTags(text, model, kinds);
        break;
      }
      case 'setTags': {
        const kh = kindArg(op.kind);
        const kinds = tagKindsOf(model);
        const k = kindOrNew(kinds, kh);
        k.entries = checkEntries(makeEntries(op.entries, where), where);
        if (op.meaning !== undefined) k.meaning = oneLine(textArg(op.meaning, where, '"meaning"'));
        text = writeTags(text, model, kinds);
        break;
      }
      case 'defineTag': {
        const kh = kindArg(op.kind);
        const kinds = tagKindsOf(model);
        const k = kindOrNew(kinds, kh);
        if (op.meaning !== undefined) k.meaning = oneLine(textArg(op.meaning, where, '"meaning"'));
        if (op.rename != null && op.rename !== '') {
          if (k.builtin) throw new Error(`${where}: ${kindName(k, lang)} is a built-in kind — its name stays (a kind of the deck's own can be renamed)`);
          const to = kindHead(oneLine(textArg(op.rename, where, '"rename"')));
          if (!to || to.builtin) throw new Error(`${where}: "${op.rename}" — a new name is a word or two of the deck's own (not ${Object.values(TAG_NAMES.ja).join(', ')})`);
          if (kinds.some((o) => o !== k && !o.builtin && normKind(o.name) === normKind(to.name))) throw new Error(`${where}: the deck has a kind "${to.name}" already`);
          k.name = to.name;
          k.key = to.name;
          if (to.meaning) k.meaning = to.meaning;
        }
        if (!k.builtin && !k.meaning && !k.entries.length) throw new Error(`${where}: a kind of the deck's own needs a meaning or a node (else it says nothing)`);
        text = writeTags(text, model, kinds);
        break;
      }
      case 'removeTagKind': {
        const kh = kindArg(op.kind);
        const kinds = tagKindsOf(model);
        const k = findKind(kinds, kh);
        if (!k) throw new Error(`${where}: the deck has no tag "${kh.name}" (its kinds: ${kinds.map((x) => kindName(x, lang)).join(', ') || 'none'})`);
        text = writeTags(text, model, kinds.filter((x) => x !== k));
        break;
      }
      case 'routeToTags': {
        // the route's graph nodes become 含める; a node the tags give ゴール, おさらい or 既知 keeps
        // it. The deck's own words are left out: a tag says what this deck does with the field's
        // knowledge, and words of this deck only are taught here by being there
        const kinds = tagKindsOf(model);
        const told = new Set(kinds.filter((k) => k.builtin).flatMap((k) => k.entries.map((x) => entryKey(parseEntry(x)))));
        const inc = kindOrNew(kinds, { name: '', meaning: '', builtin: 'include' });
        let added = 0;
        for (const s of model.steps) {
          const key = entryKey(s.entry);
          if (!s.entry.ref || told.has(key)) continue;
          told.add(key);
          inc.entries.push(entryRefText(s.entry));
          added++;
        }
        if (added) text = writeTags(text, model, kinds);
        report = { ...(report || {}), routeToTags: { included: added, steps: model.steps.length } };
        break;
      }
      case 'setPlan': {
        const s = step(op.step);
        const p = copyPlan(s.plan);
        if (op.depth !== undefined) {
          const w = op.depth == null ? '' : oneLine(textArg(op.depth, where, '"depth"'));
          if (!w) { p.depth = null; p.depthWord = ''; }
          else {
            const d = depthOf(w) || (DEPTHS.includes(w) ? w : null);
            if (!d) throw new Error(`${where}: depth is 軽く / ふつう / 丁寧 (light / normal / careful) — got "${w}"`);
            p.depth = d;
          }
        }
        if (op.slides !== undefined) p.slides = countArg(op.slides, where, 'slides');
        if (op.minutes !== undefined) p.minutes = countArg(op.minutes, where, 'minutes');
        if (op.note !== undefined) { const n = oneLine(textArg(op.note, where, '"note"')); p.notes = n ? [n] : []; }
        if (op.extras !== undefined) p.extras = extrasOf(op.extras, where);
        const t = serializePlan(p, lang);
        if (s.planDir) text = t ? splice(text, s.planDir.start, s.planDir.end, t) : cut(text, s.planDir);
        else if (t) text = splice(text, s.mark.end, s.mark.end, `\n${t}`);
        break;
      }
      case 'setDeckPlan': {
        const p = copyPlan(model.deckPlan ? model.deckPlan.plan : null);
        if (op.minutes !== undefined) p.minutes = countArg(op.minutes, where, 'minutes');
        if (op.slides !== undefined) p.slides = countArg(op.slides, where, 'slides');
        if (op.note !== undefined) { const n = oneLine(textArg(op.note, where, '"note"')); p.notes = n ? [n] : []; }
        if (op.route !== undefined) p.noRoute = op.route === false || op.route === 'none' || op.route === 'no';
        const t = serializePlan(p, lang);
        if (model.deckPlan) text = t ? splice(text, model.deckPlan.start, model.deckPlan.end, t) : cut(text, model.deckPlan);
        else if (t) text = putInMeta(text, model.blocks[0], t);
        break;
      }
      case 'realizePlan': {
        // empty slides after a step's slides, up to the number its plan says — never a slide
        // taken away (a step with more slides than planned is the person's to judge)
        const facts = review.slideFacts(model.blocks.map((b) => b.text));
        const picked = op.steps != null ? (Array.isArray(op.steps) ? op.steps : [op.steps]).map((x) => step(x, 'steps')) : model.steps.filter((x) => x.plan && x.plan.slides != null);
        const blocks = model.blocks.map((x) => ({ text: x.text, sep: x.sep }));
        const endsNl = text.endsWith('\n');
        const added = [];
        const skipped = [];
        // from the last slide back: slides put after a later step move no earlier one
        for (const s of [...picked].sort((a, b) => lastSlideOf(b) - lastSlideOf(a) || b.n - a.n)) {
          if (!s.plan || s.plan.slides == null) { skipped.push({ step: s.key, n: s.n, why: 'its plan names no number of slides' }); continue; }
          if (s.sharesSlide) { skipped.push({ step: s.key, n: s.n, why: 'it shares its slide with the next mark — give it a slide of its own first (setStepSlide)' }); continue; }
          const need = s.plan.slides - ownSlides(model, s, facts);
          if (need <= 0) continue;
          const at = lastSlideOf(s);
          const what = escC(entryRefText(s.entry));
          const mark = lang === 'en' ? `<!-- a slide the plan asks for: ${what} -->` : `<!-- 計画で用意したスライド: ${what} -->`;
          // after the deck's last slide: that one ends in one line break, as any slide before a break
          if (at === model.blocks.length - 1) blocks[at].text = blocks[at].text.replace(/\s+$/, '\n');
          blocks.splice(at + 1, 0, ...Array.from({ length: need }, () => ({ text: `\n${mark}\n`, sep: '---' })));
          added.push({ step: s.key, n: s.n, added: need, after: at });
        }
        if (added.length) text = rejoin(blocks, endsNl);
        // the new slides' numbers, counted in the deck as it is now
        let shift = 0;
        for (const a of [...added].sort((x, y) => x.after - y.after)) { a.slides = { from: a.after + 1 + shift, to: a.after + a.added + shift }; shift += a.added; delete a.after; }
        report = { ...(report || {}), realized: { added: added.sort((x, y) => x.n - y.n), skipped } };
        break;
      }
      case 'setKnowledgeFiles': {
        const paths = (Array.isArray(op.paths) ? op.paths : [op.paths]).map((p) => oneLine(textArg(p, where, 'a path'))).filter(Boolean);
        for (const p of paths) if (!kgLib.KG_RE.test(p)) throw new Error(`${where}: "${p}" is not a knowledge graph (*.kg.json)`);
        const line = paths.length ? `<!-- @knowledge ${escC(paths.join(', '))} -->` : '';
        if (model.knowledge) text = line ? splice(text, model.knowledge.start, model.knowledge.end, line) : cut(text, model.knowledge);
        else if (line) text = putInMeta(text, model.blocks[0], line);
        break;
      }
      case 'addStep': {
        const entry = oneEntry(op.entry != null ? op.entry : op.node, where);
        const comment = serializeStep({ head: entry, items: sideItems(sidePathsOf(op.sidePaths, where), L) });
        let r;
        if (op.slide != null) {
          const s = slideArg(op.slide);
          // after the marks there — and after a plan there, which the new mark would take otherwise
          const on = dirsOn(model, s);
          r = putInBlock(text, model.blocks[s], comment, on.length ? on[on.length - 1].end : null);
        } else if (op.after != null) {
          let a = step(op.after, 'after');
          // on the same slide right after its mark — asked for, or because another mark follows it
          // there (a new slide would come after that one's); after its plan, which goes right
          // after its mark first
          if (op.sameSlide || laterOnSlide(a).length) {
            const pinned = pinPlan(text, a);
            if (pinned !== text) { text = pinned; model = parseDeckStory(text); a = step(op.after, 'after'); }
            const at = stepEnd(a);
            r = { text: splice(text, at, at, `\n${comment}`), at: at + 1 };
          } else r = newSlideAfter(text, model.blocks, lastSlideOf(a), comment);
        } else if (op.after === null) {
          const first = model.steps[0];
          r = newSlideAfter(text, model.blocks, first ? first.slide - 1 : model.blocks.length - 1, comment);
        } else {
          r = newSlideAfter(text, model.blocks, model.blocks.length - 1, comment);
        }
        text = r.text;
        const made = parseDeckStory(text).steps.find((x) => x.start === r.at);
        created.push(made ? made.key : '');
        break;
      }
      case 'setStep': {
        const s = step(op.step);
        let head = s.mark.head;
        if (op.entry !== undefined) head = oneEntry(op.entry, where);
        let items = s.mark.items.map((it) => ({ ...it }));
        if (op.sidePaths !== undefined) {
          items = items.filter((it) => !(it.type === 'field' && roleOf(it.label) === 'branch'));
          items = [...items, ...sideItems(sidePathsOf(op.sidePaths, where), L)];
        }
        text = splice(text, s.mark.start, s.mark.end, markText(s, { head, items }));
        break;
      }
      case 'removeStep': {
        // its mark and its plan (a slide either leaves blank goes too)
        const s = step(op.step);
        let t = text;
        const parts = [s.mark, s.planDir].filter(Boolean).sort((a, b) => b.start - a.start);
        for (const p of parts) t = cut(t, p);
        if (s.planDir && s.planDir.slide !== s.slide) t = dropIfBlank(t, s.planDir.slide);
        text = dropIfBlank(t, s.slide);
        break;
      }
      case 'setStepSlide': {
        // its mark — with its plan — onto another slide, after the marks there
        const s = step(op.step);
        const to = slideArg(op.slide);
        if (to === s.slide) break;
        const comment = markWithPlan(text, s);
        let without = text;
        for (const p of [s.mark, s.planDir].filter(Boolean).sort((a, b) => b.start - a.start)) without = cut(without, p);
        const m2 = parseDeckStory(without);
        const on = dirsOn(m2, to);
        text = putInBlock(without, m2.blocks[to], comment, on.length ? on[on.length - 1].end : null).text;
        break;
      }
      case 'setStepSlides': {
        // The slides of a step written anew (the third step of the author's flow: the route
        // first, then the slides step by step): its slides replaced by `slides` (one Markdown
        // text each); the marks on its first slide stay at the top of the first new one.
        const s = step(op.step != null ? op.step : op.beat);
        const given = Array.isArray(op.slides) ? op.slides : op.slides != null ? [op.slides] : [];
        const slides = given.map((x, i) => textArg(x, where, `slide ${i + 1} of "slides" (one Markdown text)`).replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, ''));
        if (!slides.length || slides.some((x) => !x)) throw new Error(`${where}: give "slides" — one Markdown text per slide, in order (an empty slide is not one)`);
        slides.forEach((x, i) => {
          if (blockRanges(x).length > 1) throw new Error(`${where}: slide ${i + 1} of "slides" holds a "---" line — give each slide as its own item`);
          DIR_RE.lastIndex = 0;
          if (DIR_RE.test(maskFences(x))) throw new Error(`${where}: slide ${i + 1} of "slides" holds a story mark (@step / @branch / @story / @knowledge / @tag / @plan) — write the slides without them: the step's mark (and its plan: setPlan) stays on its first slide`);
        });
        const later = laterOnSlide(s);
        if (later.length) {
          const nxt = later[0];
          const what = nxt.kind === 'branch' ? `the branch "${nxt.title || nxt.id}"` : `step ${model.steps[nxt.stepIdx[0]].n}`;
          throw new Error(`${where}: slide ${s.slide} also starts ${what} after step ${s.n} — write the slides of the last step on that slide (they start there), or give step ${s.n} a slide of its own first (setStepSlide)`);
        }
        const first = s.slide;
        const last = lastSlideOf(s);
        // the marks on its first slide stay — the plans there too, and its own plan wherever it was
        const keepDirs = dirsOn(model, first);
        if (s.planDir && !keepDirs.includes(s.planDir)) keepDirs.push(s.planDir);
        const keep = keepDirs.map((x) => text.slice(x.start, x.end)).join('\n');
        const blocks = model.blocks.map((x) => ({ text: x.text, sep: x.sep }));
        const endsNl = text.endsWith('\n');
        const made = slides.map((x, i) => ({ text: i === 0 ? `\n${keep}\n\n${x}\n` : `\n${x}\n`, sep: '---' }));
        blocks.splice(first, last - first + 1, ...made);
        text = rejoin(blocks, endsNl);
        written.push({ step: s.key, n: s.n, slides: { from: first, to: first + slides.length - 1 }, replaced: { from: first, to: last } });
        break;
      }
      case 'moveStep': {
        const s = step(op.step);
        if (op.after === undefined) throw new Error(`${where}: give "after" — the step it comes after (null: before the first step)`);
        const target = op.after === null ? null : step(op.after, 'after');
        if (target && target.n === s.n) throw new Error(`${where}: a step cannot follow itself`);
        const alone = marksOn(model, s.slide).length === 1;
        const from = s.slide;
        const to = lastSlideOf(s);
        if (alone && !(target && laterOnSlide(target).length)) {
          // alone on its first slide: its slides move with it (the next step's start the next ones)
          if (target && target.slide >= from && target.slide <= to) throw new Error(`${where}: step ${target.n} is on the slides that move`);
          let dest;
          if (!target) { const first = model.steps.find((x) => x !== s); dest = first ? first.slide - 1 : 0; }
          else dest = lastSlideOf(target);
          if (dest >= from - 1 && dest <= to) break;   // already there
          const blocks = model.blocks.map((x) => ({ text: x.text, sep: x.sep }));
          const endsNl = text.endsWith('\n');
          const moving = blocks.slice(from, to + 1).map((x) => ({ ...x, text: x.text.replace(/\s+$/, '\n') }));
          const rest = blocks.slice(0, from).concat(blocks.slice(to + 1));
          const at = dest < from ? dest + 1 : dest - (to - from + 1) + 1;
          rest.splice(at, 0, ...moving);
          text = rejoin(rest, endsNl);
        } else {
          // sharing its slide (or going between two marks of one slide): only its mark moves,
          // with its plan — right after the target's mark (and its plan), or before the first step's
          if (target) {
            const pinned = pinPlan(text, target);
            if (pinned !== text) {
              text = pinned;
              model = parseDeckStory(text);
            }
            const s2 = step(s.key);
            const t2 = step(target.key, 'after');
            text = moveMarkTo(text, s2, stepEnd(t2), false);
          } else {
            const first = model.steps.find((x) => x !== s);
            if (!first) break;
            text = moveMarkTo(text, s, first.mark.start, true);
          }
          // a slide that held nothing but its mark goes (moving a mark changes no slide's number)
          text = dropIfBlank(text, s.slide);
        }
        break;
      }
      case 'addSidePath': {
        const s = step(op.step);
        // the op itself holds the side path: {path: [entries] or "#a → #b", label?}
        const value = sidePathText({ path: op.path, label: op.label }, where);
        text = splice(text, s.mark.start, s.mark.end, markText(s, { items: [...s.mark.items.map((it) => ({ ...it })), ...sideItems([value], L)] }));
        break;
      }
      case 'removeSidePath': {
        const s = step(op.step);
        let i = -1;
        const items = s.mark.items.filter((it) => { if (it.type === 'field' && roleOf(it.label) === 'branch' && it.value) { i++; return i !== Number(op.index); } return true; });
        if (items.length === s.mark.items.length) throw new Error(`${where}: step ${s.n} has no side path ${op.index}`);
        text = splice(text, s.mark.start, s.mark.end, markText(s, { items }));
        break;
      }
      case 'addBranch': {
        const title = oneLine(textArg(op.title, where, 'title'));
        const id = freshId(model, op.id ? textArg(op.id, where, 'id') : '');
        const items = [];
        if (op.from != null && op.from !== '') { const s = step(op.from, 'from'); items.push({ type: 'field', bullet: '- ', label: L.from, colon: ':', value: entryRefText(s.entry) }); }
        const purpose = oneLine(textArg(op.purpose, where, 'purpose'));
        if (purpose) items.push({ type: 'field', bullet: '- ', label: L.purpose, colon: ':', value: purpose });
        const kn = checkEntries(makeEntries(op.knowledge, where), where);
        if (kn.length) items.push({ type: 'field', bullet: '- ', label: L.knowledge, colon: ':', value: kn.join(', ') });
        const comment = serializeBody('branch', { title, id, items });
        if (op.slide != null) {
          const s = slideArg(op.slide);
          text = putInBlock(text, model.blocks[s], comment, null).text;
        } else {
          const a = op.after != null ? step(op.after, 'after') : null;
          text = newSlideAfter(text, model.blocks, a ? lastSlideOf(a) : model.blocks.length - 1, comment).text;
        }
        const again = parseDeckStory(text);
        const made = id ? again.branches.find((x) => x.id === id) : again.branches.find((x) => !model.branches.some((y) => y.title === x.title && y.slide === x.slide) && x.title === title);
        created.push(made ? made.id : '');
        break;
      }
      case 'setBranch': {
        const x = branch(op.id);
        let items = x.items.map((it) => ({ ...it }));
        if (op.from !== undefined) {
          const from = op.from == null || op.from === '' ? '' : entryRefText(step(op.from, 'from').entry);
          items = setItem(items, 'from', from, lang);
        }
        if (op.purpose !== undefined) items = setItem(items, 'purpose', textArg(op.purpose, where, 'purpose'), lang);
        if (op.knowledge !== undefined) items = setItem(items, 'knowledge', checkEntries(makeEntries(op.knowledge, where), where).join(', '), lang);
        // its other fields (they were dropped without a word, though the tool's notes offered them)
        for (const [label, v] of Object.entries(fieldsOf(op.fields, where))) {
          const role = ROLE_RE[label] ? label : roleOf(label);
          if (['knowledge', 'from', 'purpose'].includes(role)) throw new Error(`${where}: "${label}" is set with knowledge / from / purpose`);
          items = setItem(items, label, v, lang);
        }
        text = splice(text, x.start, x.end, serializeBody('branch', { title: op.title != null ? oneLine(textArg(op.title, where, 'title')) : x.title, id: x.explicitId ? x.id : '', items }));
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
      case 'convertBeats': {
        const r = convertBeats(text, { date: op.date ? oneLine(textArg(op.date, where, 'date')) : undefined });
        text = r.text;
        report = { ...(report || {}), converted: r.report };
        break;
      }
      case 'clearStory': {
        text = clearStory(text);
        break;
      }
      case 'importFlow': {
        const r = importFlow(text, textArg(op.flowText, where, 'flowText'), { replace: !!op.replace, date: op.date });
        text = r.text;
        report = { ...(report || {}), ...r.report };
        break;
      }
      default:
        throw new Error(`${where}: unknown op — setSheet, setSheetField, setKnowledgeFiles, addStep, setStep, removeStep, moveStep, setStepSlide, setStepSlides, addSidePath, removeSidePath, addBranch, setBranch, removeBranch, renameRef, promote, tag, untag, setTags, defineTag, removeTagKind, routeToTags, setPlan, setDeckPlan, realizePlan, convertBeats, importFlow, clearStory`);
    }
  });
  return { text, created, ...(report ? { report } : {}), ...(written.length ? { written } : {}) };
}

/**
 * A deck's text without its story marks (@knowledge, @story, @step, @beat, @branch) — for a
 * reader who must not see the design behind the slides yet (a reviewer reading as the
 * audience, before the story). Every slide stays (a slide of nothing but a step stays as an
 * empty slide: the numbering never moves).
 */
function withoutStory(text0) {
  let text = normalize(text0);
  const model = parseDeckStory(text);
  const all = [...(model.knowledge ? [model.knowledge] : []), ...(model.sheet ? [model.sheet] : []), ...model.marks, ...model.emptySteps, ...model.branches, ...planAndTagDirs(model)].sort((a, b) => b.start - a.start);
  for (const x of all) text = cut(text, x);
  return text;
}
/** The @tag and @plan directives of a deck (the deck's own, the misplaced ones on its meta page). */
const planAndTagDirs = (model) => [...model.tagDirs, ...model.planDirs, ...(model.deckPlan ? [model.deckPlan] : []), ...model.planProblems.filter((p) => p.slide === 0).map((p) => p.at)];

/** Every @story / @step / @beat / @branch / @tag / @plan taken out; a slide left with nothing goes
 *  too. `keepTags`: the tags and the plans stay (a flow file put in the story's place has neither). */
function clearStory(text0, { keepTags = false } = {}) {
  let text = normalize(text0);
  const model = parseDeckStory(text);
  const all = [...(model.sheet ? [model.sheet] : []), ...model.marks, ...model.emptySteps, ...model.branches, ...(keepTags ? [] : planAndTagDirs(model))].sort((a, b) => b.start - a.start);
  const emptied = new Set();
  for (const x of all) {
    text = cut(text, x);
    if (x.block > 0) emptied.add(x.block);
  }
  // drop the slides that are now blank (they held only the story: skeletons)
  const blocks = blockRanges(text);
  const keep = blocks.filter((b, i) => !(i > 0 && emptied.has(i) && !b.text.trim()));
  if (keep.length !== blocks.length) text = rejoin(keep, text.endsWith('\n'));
  return text;
}

// ---- a retired flow file, moved into the deck ------------------------------------------------------

/** The flow file (`<deck>.flow.md`) as the deck's story: the text outside its steps → the
 *  @story sheet; each step on the main line → a beat on the first slide it names (#id,
 *  `slide N`, `p.N`), in the main line's order; a step naming no slide → a new slide (to be
 *  made) after the one before it; a step off the main line → a @branch — then the beats are
 *  rewritten as STEPS (convertBeats: one @step per node its `知識` names, else its title's
 *  words; its other fields into the story sheet). */
function importFlow(deckText0, flowText, { replace = false, date } = {}) {
  let text = normalize(deckText0);
  const before = parseDeckStory(text);
  if ((before.marks.length || before.sheet || before.branches.length) && !replace) throw new Error('The deck already has a story (@story / @step) — give replace: true to put the flow in its place.');
  // the flow takes the place of the sheet and the route; the tags and the plans (which a flow
  // file has no place for) stay
  if (replace) text = clearStory(text, { keepTags: true });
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
  // the beats as steps (their fields into the sheet)
  const c = convertBeats(text, { date });
  text = c.text;
  report.steps = c.report.steps;
  report.recorded = c.report.recorded;
  return { text, report };
}

/** The story in the retired flow format — what get_flow answers now (write_flow takes the
 *  same text back through importFlow): each step one `###` step with its node as `知識`. */
function renderFlow(text0) {
  const m = parseDeckStory(text0);
  const en = m.lang === 'en';
  const out = [];
  const deckTitle = ((/<!--\s*@title[:\s]\s*([\s\S]*?)\s*-->/.exec((m.blocks[0] && m.blocks[0].text) || '') || [])[1] || '').trim();
  out.push(`# ${deckTitle || (en ? 'Story' : 'ストーリー')}`, '');
  if (m.sheet) out.push(m.sheet.text.trim(), '');
  out.push(en ? '## Flow' : '## 流れ', '');
  m.steps.forEach((s, i) => {
    out.push(`### ${s.n}. ${s.entry.raw}`);
    const last = lastSlideOf(s);
    out.push(`- ${en ? 'slides' : 'スライド'}: ${s.slide === last ? `slide ${s.slide}` : `slides ${s.slide}–${last}`}`);
    out.push(`- ${en ? 'knowledge' : '知識'}: ${s.entry.raw}`);
    for (const p of s.sidePaths) out.push(`- ${en ? 'branch' : '枝'}: ${p.raw}`);
    out.push(`- ${en ? 'next' : '次'}: ${i + 1 < m.steps.length ? `s${i + 2}` : '-'}`);
    out.push('');
  });
  for (const x of m.branches) {
    out.push(`### ${x.title || x.id}${x.explicitId ? ` {${x.id}}` : ''}`);
    out.push(`- ${en ? 'slides' : 'スライド'}: slide ${x.slide}`);
    if (x.fromStep) out.push(`- ${en ? 'from' : 'から'}: s${x.fromStep}`);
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
  LABELS, ROLE_RE, STEP_REF, roleOf, normalize, blockRanges, parseDeckStory, parseEntry, parseEntries, entryKey, parseBranch,
  analyzeStory, storyView, presenterSteps, applyStoryOps, clearStory, importFlow, renderFlow, convertBeats, diffEdit,
  resolveKgPath, relativeKgPath, kgIndex, resolveAliases, isSkeleton, lastSlideOf, escC, unescC, withoutStory, numsText,
  // the tags and the plans
  TAG_KINDS, TAG_NAMES, TAG_MEANING, TAG_CAT, TAG_OPS, DEPTHS, DEPTH_NAMES, tagKindOf, tagsByNode, kindName,
  parseTagBody, parsePlanBody, serializePlan, planOut, ownSlides, suggestedDepth, TAUGHT_HOW, COVERED_HOW,
};

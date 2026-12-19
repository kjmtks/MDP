// The lecture FLOW FILE as it was until 2026-12-20 (`<deck minus .slide.md>.flow.md`) —
// read only to move it INTO the deck (app/story.cjs importFlow): the author retired the
// flow file that day (「フローファイルは廃止して、スライドにストーリー(フロー)を特別な記法で
// 記述するようにする。余分な補足ファイルは極力作らない。」). Each `###` step is a node with
// its fields; `- 次:` lines are the main line (a file without any reads in written order),
// `- 関連:` lines relations, `- スライド: #id …` the slides it covers.

// ---- the vocabulary ---------------------------------------------------------------------

/** Kinds of node: key → the labels read (Japanese first: what MDP writes in a Japanese
 *  file), with the English name written in an English one. */
const KINDS = {
  question: ['問い', 'question'],
  claim: ['主張', 'claim'],
  explanation: ['説明', 'explanation'],
  example: ['例', 'example'],
  definition: ['定義', 'definition'],
  conclusion: ['結論', 'conclusion'],
  aside: ['補足', 'aside'],
};
const KIND_KEYS = Object.keys(KINDS);
const kindKeyOf = (label) => {
  const v = String(label || '').trim().toLowerCase();
  if (!v) return '';
  for (const k of KIND_KEYS) if (KINDS[k].some((x) => x.toLowerCase() === v)) return k;
  // a few more spellings people write
  if (/^(例題|具体例|examples?)$/i.test(v)) return 'example';
  if (/^(まとめ|summary)$/i.test(v)) return 'conclusion';
  if (/^(問題提起|疑問)$/.test(v)) return 'question';
  return 'other';
};

const FIELD_RE = /^(\s*[-*]\s*)([^:：\n]{1,24})([:：])\s*(.*)$/;
const KIND_LABEL = /^(種類|kind|type)$/i;
const SLIDES_LABEL = /^(スライド|slides?)$/i;
const NEXT_LABEL = /^(次|next)$/i;
const RELATED_LABEL = /^(関連|related|see)$/i;
const QUESTION_LABEL = /^(学生の問い|聴衆の問い|問い|question|student'?s question|audience'?s question)$/i;
const ID_SRC = '[\\p{L}\\p{N}_.-]+';
const HEAD_ID = new RegExp(`\\s*\\{(${ID_SRC})\\}\\s*$`, 'u');
// a step's number as the author writes it: `3.`, `2b.` (a step put in later), `4)`
const NUM_PREFIX = /^(\d+[a-z]?)(\s*[.．)）]\s*)/;
const TEMPLATE_SECTIONS = /^(筋書き|目標|受講生の出発点|聴衆の出発点|問いの台帳|流れ|確かめ|story|goals?|flow|checks?)$/i;
const ID_OK = new RegExp(`^${ID_SRC}$`, 'u');
const LABELS = {
  ja: { kind: '種類', slides: 'スライド', next: '次', related: '関連', question: '学生の問い' },
  en: { kind: 'kind', slides: 'slides', next: 'next', related: 'related', question: 'question' },
};

// ---- reading ------------------------------------------------------------------------------

const splitLines = (text) => String(text || '').replace(/\r\n?/g, '\n').split('\n');

/** The heading level of the steps: `###` when the file has any, else `##` — unless its
 *  `##` headings are only the template's sections (a new file: no step yet). */
function stepLevel(lines) {
  if (lines.some((l) => /^###[ \t]+\S/.test(l))) return 3;
  const h2 = lines.filter((l) => /^##[ \t]+\S/.test(l)).map((l) => l.replace(/^##[ \t]+/, '').replace(/[ \t#]*$/, '').trim());
  if (h2.length && h2.every((t) => TEMPLATE_SECTIONS.test(t.replace(/[（(].*$/, '').trim()))) return 0;
  return 2;
}

const HAS_WORD = /[\p{L}\p{N}]/u;
/** `def（前提）, intro（回収）` → [{to, label}] — the `次:` line takes the same form (a
 *  main arrow may carry a label too). `-` / `なし` / `none` = no arrow. */
function parseRelated(value) {
  const out = [];
  const v = String(value || '').trim();
  if (/^(-|—|–|なし|無し|none)$/i.test(v)) return out;
  const re = new RegExp(`#?(${ID_SRC})\\s*(?:[（(]([^）)]*)[）)])?`, 'gu');
  for (const m of v.matchAll(re)) {
    if (!HAS_WORD.test(m[1]) || out.some((x) => x.to === m[1])) continue;
    out.push({ to: m[1], ...(m[2] && m[2].trim() ? { label: m[2].trim() } : {}) });
  }
  return out;
}
/** The slides a step names: `#id` tokens exactly as the review reads them (review.cjs
 *  ID_TOKEN; a slide's @id is a plain word) — `#intro（導入）, #q1` → intro, q1. */
const SLIDE_TOKEN = /(?:^|[\s,、，(（])#([\w-]+)/g;
function parseSlideIds(value) {
  const out = [];
  for (const m of String(value || '').matchAll(SLIDE_TOKEN)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** The flow file as a graph. Each node keeps where it is in the text (`start` / `end`:
 *  0-based line indexes of its heading and its block's last line). */
function parseStory(text) {
  const lines = splitLines(text);
  const level = stepLevel(lines);
  const title = ((lines.find((l) => /^#[ \t]+\S/.test(l)) || '').replace(/^#[ \t]+/, '')).replace(/[ \t#]*$/, '').trim();
  const nodes = [];
  let cur = null;
  if (level) {
    const head = new RegExp(`^#{${level}}[ \\t]+(.+?)[ \\t#]*$`);
    const higher = new RegExp(`^#{1,${level}}[ \\t]+\\S`);
    lines.forEach((l, i) => {
      const h = head.exec(l);
      if (h) {
        if (cur) cur.end = i - 1;
        let t = h[1].trim();
        const idm = HEAD_ID.exec(t);
        const explicitId = idm ? idm[1] : '';
        if (idm) t = t.slice(0, idm.index).trim();
        const num = NUM_PREFIX.exec(t);
        if (num) t = t.slice(num[0].length).trim();
        cur = {
          id: explicitId, explicitId: !!explicitId, n: nodes.length + 1, num: num ? num[1] : '', title: t,
          kind: '', kindLabel: '', ids: [], fields: {}, next: [], nextEdges: [], related: [], hasNext: false, start: i, end: i,
        };
        nodes.push(cur);
        return;
      }
      if (higher.test(l)) { if (cur) cur.end = i - 1; cur = null; return; }
      if (!cur) return;
      cur.end = i;
      const f = FIELD_RE.exec(l);
      if (!f) return;
      const label = f[2].trim();
      const value = f[4].trim();
      if (KIND_LABEL.test(label)) { cur.kindLabel = value; cur.kind = kindKeyOf(value); }
      else if (SLIDES_LABEL.test(label)) { for (const id of parseSlideIds(value)) if (!cur.ids.includes(id)) cur.ids.push(id); }
      else if (NEXT_LABEL.test(label)) {
        cur.hasNext = true;
        for (const r of parseRelated(value)) if (!cur.next.includes(r.to)) { cur.next.push(r.to); cur.nextEdges.push(r); }
      }
      else if (RELATED_LABEL.test(label)) { for (const r of parseRelated(value)) if (!cur.related.some((x) => x.to === r.to)) cur.related.push(r); }
      else if (value) cur.fields[label] = cur.fields[label] ? `${cur.fields[label]} ${value}` : value;
    });
  }
  // a block ends at its last non-blank line
  for (const n of nodes) while (n.end > n.start && !lines[n.end].trim()) n.end--;
  // ids: as written, else s<n> (unique)
  const taken = new Set(nodes.filter((n) => n.explicitId).map((n) => n.id));
  for (const n of nodes) {
    if (n.explicitId) continue;
    let id = `s${n.n}`;
    let k = 2;
    while (taken.has(id)) id = `s${n.n}-${k++}`;
    n.id = id;
    taken.add(id);
  }
  const explicitMain = nodes.some((n) => n.hasNext);
  const edges = [];
  if (explicitMain) {
    for (const n of nodes) for (const r of n.nextEdges) edges.push({ from: n.id, to: r.to, type: 'main', ...(r.label ? { label: r.label } : {}) });
  } else {
    for (let i = 0; i + 1 < nodes.length; i++) edges.push({ from: nodes[i].id, to: nodes[i + 1].id, type: 'main', implicit: true });
  }
  for (const n of nodes) for (const r of n.related) edges.push({ from: n.id, to: r.to, type: 'related', ...(r.label ? { label: r.label } : {}) });
  const lang = detectLang(lines);
  return { title, level: level || 3, lang, explicitMain, nodes, edges, lineCount: lines.length };
}

/** The language of the labels MDP writes: the file's own (a Japanese label anywhere →
 *  Japanese), Japanese for a file without any. */
function detectLang(lines) {
  let en = false;
  for (const l of lines) {
    const f = FIELD_RE.exec(l);
    if (!f) continue;
    if (/[぀-ヿ一-鿿]/.test(f[2])) return 'ja';
    en = true;
  }
  return en ? 'en' : 'ja';
}

const questionOf = (node) => {
  const k = Object.keys(node.fields || {}).find((x) => QUESTION_LABEL.test(x));
  return k ? node.fields[k] : '';
};

/** The steps in main-line order (from the first start, depth first), then the ones the
 *  main line never reaches (asides, isolated steps). */
function mainOrder(graph) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const main = graph.edges.filter((e) => e.type === 'main' && byId.has(e.to) && byId.has(e.from) && e.from !== e.to);
  const out = new Map(graph.nodes.map((n) => [n.id, []]));
  const inc = new Map(graph.nodes.map((n) => [n.id, 0]));
  for (const e of main) { out.get(e.from).push(e.to); inc.set(e.to, inc.get(e.to) + 1); }
  const onMain = new Set(main.flatMap((e) => [e.from, e.to]));
  const starts = graph.nodes.filter((n) => onMain.has(n.id) && !inc.get(n.id)).map((n) => n.id);
  const seen = new Set();
  const order = [];
  const walk = (id) => { if (seen.has(id)) return; seen.add(id); order.push(id); for (const to of out.get(id) || []) walk(to); };
  for (const s of starts) walk(s);
  // a main line that is all loop: from its first node in the file
  for (const n of graph.nodes) if (onMain.has(n.id) && !seen.has(n.id)) walk(n.id);
  const off = graph.nodes.filter((n) => !seen.has(n.id)).map((n) => n.id);
  // a file with a single step and no arrow: that step is the main line
  if (!order.length && graph.nodes.length) return { main: graph.nodes.map((n) => n.id), off: [] };
  return { main: order, off };
}

module.exports = { KINDS, KIND_KEYS, kindKeyOf, parseStory, questionOf, mainOrder, FIELD_RE, QUESTION_LABEL };

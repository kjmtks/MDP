// The STORY GRAPH of a deck (2026-12-17) — its flow file (`<deck minus .slide.md>.flow.md`,
// review.cjs flowPathFor) read as a graph: each `###` step is a NODE (a claim, a question,
// an explanation… with the slides it covers), `- 次:` lines are the MAIN line of the
// argument (solid arrows; several = a branch), `- 関連:` lines are RELATIONS (dashed
// arrows with a label: a premise, a foreshadowing taken up later). A file without any
// `次:` reads as one line in written order — every flow written before 2026-12-17.
//
// ONE implementation (the author's wish: no second copy to keep in step): the MCP bridge
// uses it directly, the renderer through the pure `storyCompute` IPC / POST /api/story
// (analyze, apply, …) — it never parses a flow itself. Pure: no I/O here.
//
// Edits are made to the TEXT, line by line (`applyOps`): what the author wrote around the
// steps (the story sheet, the goals, the ledger of questions), the fields MDP does not know
// and the wording of every line it does not change stay as they are. The first edit that
// needs stable references writes `{id}` at the end of each step's heading (`pinIds`);
// the first main-line edit of a file that had none writes the written order out as `次:`
// lines (`materializeMain`).

const review = require('./review.cjs');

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

// ---- the deck's slides ----------------------------------------------------------------------

/** The slides as review.cjs sees them (blocks[0] = the meta page). */
const factsOf = (blocks) => review.slideFacts(blocks || ['']);

/** For each slide (0-based), the node it belongs to: the node naming it, else the node
 *  whose first slide is the nearest before it (a node runs on to the next one's first
 *  slide, like the presenter's flow step). `named` = named by the node itself. */
function slideOwners(graph, facts) {
  const firstOf = [];
  const namedBy = new Map();
  for (const n of graph.nodes) {
    const at = facts.filter((f) => f.id && n.ids.includes(f.id)).map((f) => f.slide);
    for (const s of at) if (!namedBy.has(s)) namedBy.set(s, n.id);
    if (at.length) firstOf.push([n.id, Math.min(...at)]);
  }
  firstOf.sort((a, b) => a[1] - b[1]);
  return facts.map((f) => {
    if (namedBy.has(f.slide)) return { node: namedBy.get(f.slide), named: true };
    let node = null;
    for (const [id, first] of firstOf) if (first <= f.slide) node = id;
    return { node, named: false };
  });
}

// ---- analysis -------------------------------------------------------------------------------

/** Ranges of numbers: [9,10,11,14] → "9–11, 14" */
function ranges(nums) {
  const s = [...new Set(nums)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i]}` : `${s[i]}–${s[j]}`);
    i = j;
  }
  return out.join(', ');
}

const pageName = (f) => (f.page ? `p.${f.page}` : f.cover ? `the cover (slide ${f.slide})` : `slide ${f.slide} (hidden)`);

/** What the graph says about the deck's story — the same list for the person and the
 *  AI: the main line (one line from start to end? branches, merges, loops), the slides
 *  no node covers, the order of the slides along the main line, nodes too long, flat
 *  stretches, questions never answered, relations pointing nowhere. No score: findings
 *  with a level (error / warn / info), the nodes and the slides they are about. */
function analyzeStory(graph, facts) {
  const findings = [];
  const add = (level, code, text, nodes = [], slides = []) => findings.push({ level, code, text, nodes, slides });
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const label = (id) => { const n = byId.get(id); return n ? `${n.num || n.n}. ${n.title || id}` : id; };
  const main = graph.edges.filter((e) => e.type === 'main');
  const rel = graph.edges.filter((e) => e.type === 'related');
  const outM = new Map(graph.nodes.map((n) => [n.id, []]));
  const inM = new Map(graph.nodes.map((n) => [n.id, []]));
  for (const e of [...main, ...rel]) if (!byId.has(e.to)) add('error', 'dangling', `${label(e.from)} — its ${e.type === 'main' ? 'next' : 'related'} "${e.to}" is no node`, [e.from]);
  for (const e of main) if (byId.has(e.to)) { outM.get(e.from).push(e.to); inM.get(e.to).push(e.from); }

  // the main line: starts, ends, branches, merges, loops
  const starts = graph.nodes.filter((n) => !inM.get(n.id).length).map((n) => n.id);
  const ends = graph.nodes.filter((n) => !outM.get(n.id).length).map((n) => n.id);
  const inMain = new Set(main.flatMap((e) => (byId.has(e.to) ? [e.from, e.to] : [])));
  const mainStarts = starts.filter((id) => inMain.has(id));
  if (mainStarts.length > 1) add('warn', 'start-many', `The main line starts at ${mainStarts.length} places: ${mainStarts.map(label).join(' / ')} — one start reads easier`, mainStarts);
  for (const n of graph.nodes) {
    if (outM.get(n.id).length > 1) add('info', 'branch', `${label(n.id)} branches into ${outM.get(n.id).length}: ${outM.get(n.id).map(label).join(' / ')}`, [n.id, ...outM.get(n.id)]);
    if (inM.get(n.id).length > 1) add('info', 'merge', `${label(n.id)} joins ${inM.get(n.id).length} lines: ${inM.get(n.id).map(label).join(' / ')}`, [n.id, ...inM.get(n.id)]);
  }
  // loops (main edges only): DFS
  const color = new Map();
  const cycles = [];
  const visit = (id, stack) => {
    color.set(id, 1);
    stack.push(id);
    for (const to of outM.get(id) || []) {
      if (color.get(to) === 1) cycles.push(stack.slice(stack.indexOf(to)));
      else if (!color.get(to)) visit(to, stack);
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const n of graph.nodes) if (!color.get(n.id)) visit(n.id, []);
  for (const c of cycles.slice(0, 5)) add('error', 'cycle', `The main line goes round: ${[...c, c[0]].map(label).join(' → ')} — a loop is a relation (dashed), not the main line`, c);

  // the main line's node order: from the first start, every branch, depth first (≤ 30 lines)
  const reach = new Set();
  const order = [];
  const walk = (id) => { if (reach.has(id)) return; reach.add(id); order.push(id); for (const to of outM.get(id) || []) walk(to); };
  for (const s of (mainStarts.length ? mainStarts : starts.slice(0, 1))) walk(s);
  const paths = [];
  const pathsFrom = (id, acc, seen) => {
    if (paths.length >= 30) return;
    const nexts = (outM.get(id) || []).filter((x) => !seen.has(x));
    if (!nexts.length) { paths.push([...acc, id]); return; }
    for (const to of nexts) pathsFrom(to, [...acc, id], new Set([...seen, id]));
  };
  for (const s of (mainStarts.length ? mainStarts : starts.slice(0, 1))) pathsFrom(s, [], new Set());

  // nodes off the main line, alone
  const touched = new Set(graph.edges.flatMap((e) => [e.from, e.to]));
  for (const n of graph.nodes) {
    if (graph.nodes.length > 1 && !touched.has(n.id)) add('warn', 'isolated', `${label(n.id)} is linked to nothing`, [n.id]);
    else if (inMain.size && !inMain.has(n.id) && touched.has(n.id)) add('info', 'off-path', `${label(n.id)} is off the main line (reached only by a relation) — an aside`, [n.id]);
  }

  // slides: covered? in order? how many per node?
  const ids = new Set(facts.filter((f) => f.id).map((f) => f.id));
  const content = facts.filter((f) => !f.hidden && !f.cover);
  for (const n of graph.nodes) {
    const missing = n.ids.filter((id) => !ids.has(id));
    if (missing.length) add('error', 'id-missing', `${label(n.id)} names ${missing.map((x) => `#${x}`).join(' ')} — no slide has ${missing.length > 1 ? 'these ids' : 'this id'}`, [n.id]);
    if (!n.ids.length) add('info', 'node-no-slides', `${label(n.id)} names no slide yet`, [n.id]);
  }
  const owners = slideOwners(graph, facts);
  if (graph.nodes.length) {
    const uncovered = content.filter((f) => !owners[f.slide - 1].named);
    const noId = uncovered.filter((f) => !f.id);
    const withId = uncovered.filter((f) => f.id);
    if (withId.length) add('warn', 'slide-uncovered', `${withId.length === 1 ? pageName(withId[0]) : `p.${ranges(withId.map((f) => f.page))}`} ${withId.length === 1 ? 'is' : 'are'} in no node`, [], withId.map((f) => f.slide));
    if (noId.length) add('warn', 'slide-no-id', `${noId.length === 1 ? pageName(noId[0]) : `p.${ranges(noId.map((f) => f.page))}`} ${noId.length === 1 ? 'has' : 'have'} no @id — a node cannot name ${noId.length === 1 ? 'it' : 'them'}`, [], noId.map((f) => f.slide));
  }
  const firstSlide = new Map();
  for (const n of graph.nodes) {
    const at = facts.filter((f) => f.id && n.ids.includes(f.id)).map((f) => f.slide);
    if (at.length) firstSlide.set(n.id, Math.min(...at));
  }
  const backs = new Set();
  for (const p of paths) {
    let prev = null;
    for (const id of p) {
      if (!firstSlide.has(id)) continue;
      if (prev && firstSlide.get(id) < firstSlide.get(prev)) {
        const key = `${prev}>${id}`;
        if (!backs.has(key)) {
          backs.add(key);
          const a = facts[firstSlide.get(prev) - 1];
          const b = facts[firstSlide.get(id) - 1];
          add('warn', 'order-back', `The main line goes back in the deck: ${label(prev)} (${pageName(a)}) → ${label(id)} (${pageName(b)})`, [prev, id], [a.slide, b.slide]);
        }
      }
      prev = id;
    }
  }
  const span = new Map();
  owners.forEach((o, i) => { if (o.node && !facts[i].hidden && !facts[i].cover) span.set(o.node, (span.get(o.node) || 0) + 1); });
  for (const [id, k] of span) if (k > 4) add('info', 'long-node', `${label(id)} runs over ${k} slides — one node for several points?`, [id]);

  // flat stretches: 3 or more nodes in a row on a line with no question, no example
  const pulls = (n) => n && (n.kind === 'question' || n.kind === 'example' || !!questionOf(n));
  const flats = new Set();
  for (const p of paths) {
    let run = [];
    const flush = () => {
      if (run.length >= 3) {
        const key = run.join('>');
        if (![...flats].some((k) => k.includes(key))) { flats.add(key); add('warn', 'flat', `${run.length} nodes in a row with no question and no example: ${run.map(label).join(' → ')} — what does the audience want to know here?`, [...run]); }
      }
      run = [];
    };
    for (const id of p) { if (pulls(byId.get(id))) flush(); else run.push(id); }
    flush();
  }
  // a question node must be answered later on the main line (a claim / conclusion
  // after it) or by a relation pointing back at it
  for (const n of graph.nodes) {
    if (n.kind !== 'question') continue;
    const after = paths.filter((p) => p.includes(n.id)).flatMap((p) => p.slice(p.indexOf(n.id) + 1));
    const answered = after.some((id) => ['claim', 'conclusion', 'example', 'explanation'].includes(byId.get(id)?.kind || '') || !byId.get(id)?.kind)
      || rel.some((e) => e.to === n.id);
    if (!answered) add('warn', 'question-unanswered', `The question ${label(n.id)} is never answered — nothing follows it on the main line`, [n.id]);
  }
  // a relation pointing ahead (a foreshadowing) that the main line never reaches
  const pos = new Map(order.map((id, i) => [id, i]));
  for (const e of rel) {
    if (!byId.has(e.to) || !pos.has(e.from)) continue;
    if (!pos.has(e.to)) add('warn', 'foreshadow-open', `${label(e.from)} points to ${label(e.to)}${e.label ? `（${e.label}）` : ''}, which the main line never reaches`, [e.from, e.to]);
  }
  for (const n of graph.nodes) if (!questionOf(n) && n.kind !== 'aside') add('info', 'no-question', `${label(n.id)}: no audience question written (a flat step?)`, [n.id]);

  const rank = { error: 0, warn: 1, info: 2 };
  findings.sort((a, b) => rank[a.level] - rank[b.level]);
  const count = (lv) => findings.filter((f) => f.level === lv).length;
  return {
    summary: {
      nodes: graph.nodes.length,
      edges: { main: main.length, related: rel.length },
      implicitMain: !graph.explicitMain,
      starts: mainStarts.length || (graph.nodes.length ? 1 : 0),
      ends: ends.filter((id) => inMain.has(id)).length,
      branches: graph.nodes.filter((n) => outM.get(n.id).length > 1).length,
      merges: graph.nodes.filter((n) => inM.get(n.id).length > 1).length,
      cycles: cycles.length,
      mainLine: order,
      singleLine: mainStarts.length <= 1 && !cycles.length && graph.nodes.every((n) => outM.get(n.id).length <= 1 && inM.get(n.id).length <= 1),
      coveredSlides: content.filter((f) => owners[f.slide - 1].named).length,
      contentSlides: content.length,
      errors: count('error'), warnings: count('warn'), notes: count('info'),
    },
    findings,
  };
}

// ---- the graph as a reader sees it (the MCP tools, the renderer) ------------------------------------

/** The graph with each node's slides resolved (slide number, page, heading) and the
 *  analysis — what get_story returns and the Story view draws. */
function storyView(text, blocks) {
  const graph = parseStory(text);
  const facts = factsOf(blocks);
  const bySlideId = new Map(facts.filter((f) => f.id).map((f) => [f.id, f]));
  const owners = slideOwners(graph, facts);
  const analysis = analyzeStory(graph, facts);
  return {
    title: graph.title,
    lang: graph.lang,
    explicitMain: graph.explicitMain,
    nodes: graph.nodes.map((n) => ({
      id: n.id, n: n.n, num: n.num, title: n.title, kind: n.kind, kindLabel: n.kindLabel, explicitId: n.explicitId,
      slides: n.ids.map((id) => { const f = bySlideId.get(id); return f ? { id, slide: f.slide, page: f.page, heading: f.heading } : { id, slide: null, page: null, heading: '' }; }),
      fields: n.fields, next: n.next, related: n.related, line: n.start + 1,
    })),
    edges: graph.edges,
    slides: facts.map((f, i) => ({ slide: f.slide, id: f.id, page: f.page, heading: f.heading, hidden: f.hidden, cover: f.cover, node: owners[i].node, named: owners[i].named })),
    analysis,
  };
}

// ---- editing ------------------------------------------------------------------------------

const fieldLineOf = (lines, node, labelRe) => {
  for (let i = node.start + 1; i <= node.end; i++) {
    const f = FIELD_RE.exec(lines[i]);
    if (f && labelRe.test(f[2].trim())) return i;
  }
  return -1;
};
const exactLabel = (label) => new RegExp(`^${String(label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
/** Set (or with value '' / null, remove) a field line of a node; a new line goes after
 *  the node's last field line (else right under its heading). Returns the lines. */
function setFieldLine(lines, node, labelRe, label, value) {
  const i = fieldLineOf(lines, node, labelRe);
  const v = value == null ? '' : String(value).replace(/\s*\n\s*/g, ' ').trim();
  if (i >= 0) {
    // more lines of the same label: the reader joined them into one value — they go
    // with it (from the bottom up, so `i` stays right)
    for (let k = node.end; k > i; k--) {
      const f2 = FIELD_RE.exec(lines[k] || '');
      if (f2 && labelRe.test(f2[2].trim())) lines.splice(k, 1);
    }
    if (!v) { lines.splice(i, 1); return lines; }
    const f = FIELD_RE.exec(lines[i]);
    lines[i] = `${f[1]}${f[2]}${f[3]} ${v}`;
    return lines;
  }
  if (!v) return lines;
  let at = node.start;
  for (let k = node.start + 1; k <= node.end; k++) if (FIELD_RE.test(lines[k])) at = k;
  // the bullet style of the node's other fields
  const other = lines.slice(node.start + 1, node.end + 1).map((l) => FIELD_RE.exec(l)).find(Boolean);
  const bullet = other ? other[1] : '- ';
  const colon = other ? other[3] : (/[぀-ヿ一-鿿]/.test(label) ? ':' : ':');
  lines.splice(at + 1, 0, `${bullet}${label}${colon} ${v}`);
  return lines;
}

const KNOWN_FIELD = { kind: KIND_LABEL, slides: SLIDES_LABEL, next: NEXT_LABEL, related: RELATED_LABEL };
const formatRelated = (list) => list.map((r) => (r.label ? `${r.to}（${r.label}）` : r.to)).join(', ');
/** Arrows as `{to, label?}`, one per target (the first wins), never to `self`. */
const uniqEdges = (list, self) => {
  const out = [];
  for (const r of list) if (r && r.to && r.to !== self && !out.some((x) => x.to === r.to)) out.push(r);
  return out;
};
const formatSlides = (ids) => ids.map((id) => `#${id}`).join(' ');

/** Write `{id}` at the end of every step heading that has none — the ids a reference
 *  (次 / 関連) needs to stay right when steps are added or moved. */
function pinIds(text) {
  const g = parseStory(text);
  const lines = splitLines(text);
  for (const n of g.nodes) if (!n.explicitId) lines[n.start] = `${lines[n.start].replace(/[ \t#]*$/, '')} {${n.id}}`;
  return lines.join('\n');
}

/** A file whose main line is its written order gets that order as `次:` lines. */
function materializeMain(text) {
  let g = parseStory(text);
  if (g.explicitMain || g.nodes.length < 2) return text;
  text = pinIds(text);
  g = parseStory(text);
  const lines = splitLines(text);
  // from the last node up, so the earlier nodes' line numbers stay right
  for (let i = g.nodes.length - 2; i >= 0; i--) setFieldLine(lines, g.nodes[i], NEXT_LABEL, LABELS[g.lang].next, g.nodes[i + 1].id);
  return lines.join('\n');
}

/** The number a new step's heading gets. A step's number is its NAME — the author's
 *  text refers to steps by it (問いの台帳's 立つ場面 / 答える場面, "場面 11b") —, so no
 *  heading is ever numbered again; a step put in after `after` gets the author's own
 *  scheme for that (after 11 → 11b, after 11b → 11c; at the end of the steps the last
 *  number + 1). A file whose steps carry no numbers: none. */
function numberFor(g, after) {
  const taken = new Set(g.nodes.map((n) => n.num).filter(Boolean));
  if (!g.nodes.length) return '1';
  if (!g.nodes.some((n) => n.num)) return '';
  const last = g.nodes[g.nodes.length - 1];
  const prev = after || last;
  if (!prev.num) return '';
  if (prev === last && /^\d+$/.test(prev.num) && !taken.has(String(Number(prev.num) + 1))) return String(Number(prev.num) + 1);
  const base = /^\d+/.exec(prev.num)[0];
  const from = /[a-z]$/.test(prev.num) ? prev.num.charCodeAt(prev.num.length - 1) + 1 : 'b'.charCodeAt(0);
  for (let c = from; c <= 'z'.charCodeAt(0); c++) if (!taken.has(`${base}${String.fromCharCode(c)}`)) return `${base}${String.fromCharCode(c)}`;
  return '';
}

const slug = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 24);
function freshId(graph, want) {
  const taken = new Set(graph.nodes.map((n) => n.id));
  let base = want && ID_OK.test(want) ? want : '';
  if (!base) base = 'n';
  if (!taken.has(base) && want) return base;
  let k = graph.nodes.length + 1;
  let id = `${base === 'n' ? 'n' : `${base}-`}${k}`;
  while (taken.has(id)) id = `${base === 'n' ? 'n' : `${base}-`}${++k}`;
  return id;
}

/** A new flow file: the folder-neutral seed (review.cjs flowTemplate) without its
 *  example step — the first node is written by the op that creates the file. */
function newFlowText(title) {
  const t = review.flowTemplate(title);
  const lines = splitLines(t);
  const a = lines.findIndex((l) => /^###[ \t]+/.test(l));
  if (a < 0) return t;
  let b = a + 1;
  while (b < lines.length && !/^#{1,3}[ \t]+\S/.test(lines[b])) b++;
  lines.splice(a, b - a);
  return lines.join('\n');
}

/** Where a new step goes when it follows no node: after the last step, else at the end
 *  of the `## 流れ` / `## Flow` section, else at the end of the file. */
function appendPoint(lines, g) {
  if (g.nodes.length) return g.nodes[g.nodes.length - 1].end;
  const flow = lines.findIndex((l) => /^##[ \t]+(流れ|flow)(?=[\s（(:：]|$)/i.test(l));
  if (flow >= 0) {
    let k = flow + 1;
    while (k < lines.length && !/^#{1,2}[ \t]+\S/.test(lines[k])) k++;
    k--;
    while (k > flow && !lines[k].trim()) k--;
    return k;
  }
  let k = lines.length - 1;
  while (k > 0 && !lines[k].trim()) k--;
  return k;
}

/** Apply edit operations to a flow file's text (the Story view's every action, MCP
 *  patch_story). Ops:
 *  - {op:'addNode', id?, title, kind?, slides?:[ids], fields?:{label:value}, after?:id, splice?:bool, next?:[ids], related?:[{to,label}]}
 *      after = the node it follows in the file (and, on an explicit main line with
 *      splice ≠ false, on the main line: after → new → after's old next)
 *  - {op:'removeNode', id, bridge?:bool}  (bridge, default true: its predecessors go on to its successors)
 *  - {op:'setNode', id, title?, kind?, slides?:[ids], fields?:{label: value|null}}
 *  - {op:'addEdge', from, to, type:'main'|'related', label?}
 *  - {op:'removeEdge', from, to, type}
 *  - {op:'setEdge', from, to, type, label?, newType?}
 *  - {op:'moveNode', id, after?:id|null, relink?:bool}  (its place in the file; null = first;
 *      on an explicit main line also its place there, unless relink is false)
 *  - {op:'setTitle', title}
 *  Returns { text, created: [ids] }; throws an Error naming the op that cannot apply. */
function applyOps(text, ops, opts = {}) {
  let t = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const created = [];
  // a copy: an op may put follow-up ops right after itself (addNode's `from`)
  const list = Array.isArray(ops) ? [...ops] : [ops];
  for (let k = 0; k < list.length; k++) {
    const op = list[k];
    const where = `op ${k + 1} (${op && op.op})`;
    if (!op || typeof op !== 'object') throw new Error(`${where}: not an object`);
    if (!t.trim()) t = newFlowText(opts.title || '');
    let g = parseStory(t);
    const node = (id) => { const n = g.nodes.find((x) => x.id === id); if (!n) throw new Error(`${where}: no node "${id}"`); return n; };
    const L = LABELS[g.lang];
    switch (op.op) {
      case 'setTitle': {
        const lines = splitLines(t);
        const i = lines.findIndex((l) => /^#[ \t]+\S/.test(l));
        const v = String(op.title || '').trim();
        if (i >= 0) lines[i] = `# ${v}`; else lines.unshift(`# ${v}`, '');
        t = lines.join('\n');
        break;
      }
      case 'addNode': {
        const title = String(op.title || '').replace(/\s*\n\s*/g, ' ').trim();
        if (!title) throw new Error(`${where}: a node needs a title`);
        const needRefs = g.nodes.length > 0;
        if (needRefs) { t = pinIds(t); g = parseStory(t); }
        // arrows INTO the new node (`from`: [{id, type?, label?}] — drawn out of a node's
        // dot in the Story view): they come as addEdge ops right after this one
        const from = Array.isArray(op.from) ? op.from.filter((f) => f && typeof f === 'object' && f.id).map((f) => ({ id: String(f.id), type: f.type === 'related' ? 'related' : 'main', ...(f.label ? { label: String(f.label).trim() } : {}) })) : [];
        for (const f of from) node(f.id);
        // a `次:` on the new node alone would turn a written-order file into one whose
        // other steps follow nothing: write the order out first (also for a main arrow
        // into it: the new node is a branch, the written order stays the main line)
        if (((Array.isArray(op.next) && op.next.length) || from.some((f) => f.type === 'main')) && !g.explicitMain) { t = materializeMain(t); g = parseStory(t); }
        const after = op.after != null ? node(op.after) : null;
        const id = op.id ? (ID_OK.test(op.id) && !g.nodes.some((n) => n.id === op.id) ? op.id : (() => { throw new Error(`${where}: id "${op.id}" is taken or not a name (letters, digits, _ . -)`); })()) : freshId(g, slug(title) || 'n');
        const lines = splitLines(t);
        const at = after ? after.end : appendPoint(lines, g);
        const hashes = '#'.repeat(g.level);
        const num = numberFor(g, after);
        const block = [`${hashes} ${num ? `${num}. ` : ''}${title} {${id}}`];
        const kindVal = op.kind ? (KINDS[op.kind] ? KINDS[op.kind][g.lang === 'en' ? 1 : 0] : String(op.kind)) : '';
        if (kindVal) block.push(`- ${L.kind}: ${kindVal}`);
        const slides = Array.isArray(op.slides) ? op.slides.map((s) => String(s).replace(/^#/, '')).filter((s) => ID_OK.test(s)) : [];
        if (slides.length) block.push(`- ${L.slides}: ${formatSlides(slides)}`);
        // the main line: spliced in after `after`, or the given next
        let next = Array.isArray(op.next)
          ? uniqEdges(op.next.map((x) => (x && typeof x === 'object' ? { to: String(x.to || ''), ...(x.label ? { label: String(x.label).trim() } : {}) } : { to: String(x) })).filter((r) => ID_OK.test(r.to) && HAS_WORD.test(r.to)))
          : null;
        const splice = after && g.explicitMain && op.splice !== false;
        if (!next && splice) next = after.nextEdges.map((r) => ({ ...r }));
        if (next && next.length) block.push(`- ${L.next}: ${formatRelated(next)}`);
        if (Array.isArray(op.related) && op.related.length) block.push(`- ${L.related}: ${formatRelated(op.related.filter((r) => r && ID_OK.test(String(r.to))))}`);
        for (const [lab, val] of Object.entries(op.fields || {})) if (val != null && String(val).trim()) block.push(`- ${lab}: ${String(val).replace(/\s*\n\s*/g, ' ').trim()}`);
        const ins = ['', ...block];
        if (at + 1 < lines.length && lines[at + 1].trim()) ins.push('');
        lines.splice(at + 1, 0, ...ins);
        t = lines.join('\n');
        if (splice) {
          g = parseStory(t);
          const a = g.nodes.find((x) => x.id === after.id);
          const nl = splitLines(t);
          setFieldLine(nl, a, NEXT_LABEL, L.next, id);
          t = nl.join('\n');
        }
        created.push(id);
        list.splice(k + 1, 0, ...from.map((f) => ({ op: 'addEdge', from: f.id, to: id, type: f.type, ...(f.label ? { label: f.label } : {}) })));
        break;
      }
      case 'removeNode': {
        const n = node(op.id);
        t = pinIds(t);
        g = parseStory(t);
        const lines = splitLines(t);
        const me = g.nodes.find((x) => x.id === n.id);
        // references to it, from the last node up (line numbers stay right)
        const succ = me.nextEdges.filter((r) => r.to !== me.id);
        for (const o of [...g.nodes].reverse()) {
          if (o.id === me.id) continue;
          if (o.next.includes(me.id)) {
            const nx = op.bridge === false
              ? o.nextEdges.filter((r) => r.to !== me.id)
              : uniqEdges(o.nextEdges.flatMap((r) => (r.to === me.id ? succ.map((s) => ({ ...s })) : [r])), o.id);
            setFieldLine(lines, o, NEXT_LABEL, L.next, nx.length ? formatRelated(nx) : '-');
          }
          if (o.related.some((r) => r.to === me.id)) setFieldLine(lines, o, RELATED_LABEL, L.related, formatRelated(o.related.filter((r) => r.to !== me.id)));
        }
        // its block (and one blank line around it)
        const g2 = parseStory(lines.join('\n'));
        const m2 = g2.nodes.find((x) => x.id === me.id);
        let from = m2.start;
        let to = m2.end;
        while (to + 1 < lines.length && !lines[to + 1].trim() && !/^#/.test(lines[to + 1])) to++;
        const keep = lines.slice(0, from).concat(lines.slice(to + 1));
        // no double blank line left where it was
        if (from > 0 && from < keep.length && !keep[from - 1].trim() && !keep[from].trim()) keep.splice(from, 1);
        t = keep.join('\n');
        break;
      }
      case 'setNode': {
        const n = node(op.id);
        const lines = splitLines(t);
        if (op.title != null) {
          const v = String(op.title).replace(/\s*\n\s*/g, ' ').trim();
          if (!v) throw new Error(`${where}: a node needs a title`);
          const m = new RegExp(`^(#{${g.level}}[ \\t]+)((?:\\d+[a-z]?\\s*[.．)）]\\s*)?)(.*?)((?:\\s*\\{${ID_SRC}\\})?)([ \\t#]*)$`, 'u').exec(lines[n.start]);
          lines[n.start] = m ? `${m[1]}${m[2]}${v}${m[4]}` : `${'#'.repeat(g.level)} ${v}`;
        }
        // fields: from the bottom of the block up is not needed — each call re-finds its line
        const fieldOps = [];
        if (op.kind !== undefined) fieldOps.push([KIND_LABEL, L.kind, op.kind ? (KINDS[op.kind] ? KINDS[op.kind][g.lang === 'en' ? 1 : 0] : String(op.kind)) : '']);
        if (op.slides !== undefined) fieldOps.push([SLIDES_LABEL, L.slides, formatSlides((op.slides || []).map((s) => String(s).replace(/^#/, '')).filter((s) => ID_OK.test(s)))]);
        for (const [lab, val] of Object.entries(op.fields || {})) {
          if (KNOWN_FIELD.kind.test(lab) || KNOWN_FIELD.slides.test(lab) || KNOWN_FIELD.next.test(lab) || KNOWN_FIELD.related.test(lab)) throw new Error(`${where}: "${lab}" is set with kind / slides / an edge op, not as a field`);
          fieldOps.push([exactLabel(lab), lab, val]);
        }
        let cur = lines.join('\n');
        for (const [re, lab, val] of fieldOps) {
          const gg = parseStory(cur);
          const nn = gg.nodes.find((x) => x.start === n.start) || gg.nodes.find((x) => x.id === n.id);
          const ls = splitLines(cur);
          setFieldLine(ls, nn, re, lab, val);
          cur = ls.join('\n');
        }
        t = cur;
        break;
      }
      case 'addEdge':
      case 'removeEdge':
      case 'setEdge': {
        const type = op.type === 'related' ? 'related' : 'main';
        node(op.from);
        if (op.op !== 'removeEdge') node(op.to);
        if (type === 'main' || op.newType === 'main') t = materializeMain(t);
        t = pinIds(t);
        g = parseStory(t);
        const from = g.nodes.find((x) => x.id === op.from);
        const lines = splitLines(t);
        const newType = op.op === 'setEdge' && op.newType ? (op.newType === 'related' ? 'related' : 'main') : type;
        let next = from.nextEdges.map((r) => ({ ...r }));
        let related = from.related.map((r) => ({ ...r }));
        const put = (list, to, label) => {
          const r = list.find((x) => x.to === to);
          if (r) { if (label !== undefined) { if (label) r.label = label; else delete r.label; } return list; }
          list.push({ to, ...(label ? { label } : {}) });
          return list;
        };
        const lab = op.label != null ? String(op.label).replace(/\s*\n\s*/g, ' ').replace(/[（()）]/g, '').trim() : undefined;
        if (op.op === 'addEdge') {
          if (op.from === op.to && type === 'main') throw new Error(`${where}: a node cannot follow itself`);
          if (type === 'main') put(next, op.to, lab); else put(related, op.to, lab);
        } else if (op.op === 'removeEdge') {
          if (type === 'main') next = next.filter((x) => x.to !== op.to); else related = related.filter((x) => x.to !== op.to);
        } else {
          // setEdge: its label, or main ↔ related (the label goes with it)
          const old = (type === 'main' ? next : related).find((x) => x.to === op.to);
          if (!old) throw new Error(`${where}: no ${type} arrow ${op.from} → ${op.to}`);
          const label = lab !== undefined ? lab : old.label;
          if (type === 'main') next = next.filter((x) => x.to !== op.to); else related = related.filter((x) => x.to !== op.to);
          if (newType === 'main') { if (op.from === op.to) throw new Error(`${where}: a node cannot follow itself`); put(next, op.to, label || ''); }
          else put(related, op.to, label || '');
        }
        // related first (lower in the block), then next: line numbers stay right
        setFieldLine(lines, from, RELATED_LABEL, L.related, formatRelated(related));
        const g2 = parseStory(lines.join('\n'));
        const f2 = g2.nodes.find((x) => x.id === op.from);
        // an explicit file keeps `次: -` on a node that now ends the line (else the
        // line would vanish and, were it the last one, the file read in written order)
        setFieldLine(lines, f2, NEXT_LABEL, L.next, next.length ? formatRelated(next) : (f2.hasNext ? '-' : ''));
        t = lines.join('\n');
        // the last 次: removed from an explicit file → it would read as the written
        // order again; keep it explicit with an empty line on the first node
        const g3 = parseStory(t);
        if (!g3.explicitMain && g3.nodes.length > 1 && (g.explicitMain || type === 'main')) {
          const ls = splitLines(t);
          const first = g3.nodes[0];
          let at = first.start;
          for (let i2 = first.start + 1; i2 <= first.end; i2++) if (FIELD_RE.test(ls[i2])) at = i2;
          ls.splice(at + 1, 0, `- ${L.next}: -`);
          t = ls.join('\n');
        }
        break;
      }
      case 'moveNode': {
        const n = node(op.id);
        if (op.after != null && op.after === op.id) throw new Error(`${where}: a node cannot follow itself`);
        if (op.after != null) node(op.after);
        t = pinIds(t);
        g = parseStory(t);
        // On an explicit main line the node also moves THERE (relink, default): its
        // predecessors go on to its successors, and it goes in after `after` (or first).
        // A written-order file needs nothing more — its order is the main line.
        if (g.explicitMain && op.relink !== false) {
          const nextOf = new Map(g.nodes.map((x) => [x.id, x.nextEdges.map((r) => ({ ...r }))]));
          const succ = (nextOf.get(op.id) || []).filter((r) => r.to !== op.id);
          for (const x of g.nodes) {
            if (x.id === op.id) continue;
            const cur = nextOf.get(x.id);
            if (cur.some((r) => r.to === op.id)) nextOf.set(x.id, uniqEdges(cur.flatMap((r) => (r.to === op.id ? succ.map((s) => ({ ...s })) : [r])), x.id));
          }
          if (op.after != null) {
            nextOf.set(op.id, uniqEdges(nextOf.get(op.after).map((r) => ({ ...r })), op.id));
            nextOf.set(op.after, [{ to: op.id }]);
          } else {
            const hasIn = new Set();
            for (const [id, list] of nextOf) if (id !== op.id) for (const r of list) hasIn.add(r.to);
            const start = g.nodes.find((x) => x.id !== op.id && !hasIn.has(x.id));
            nextOf.set(op.id, start ? [{ to: start.id }] : []);
          }
          const ls = splitLines(t);
          for (const x of [...g.nodes].sort((a, b) => b.start - a.start)) {
            const was = formatRelated(x.nextEdges);
            const now = formatRelated(nextOf.get(x.id));
            if (was !== now) setFieldLine(ls, x, NEXT_LABEL, L.next, now || '-');
          }
          t = ls.join('\n');
          g = parseStory(t);
        }
        const me = g.nodes.find((x) => x.id === n.id);
        const lines = splitLines(t);
        const block = lines.slice(me.start, me.end + 1);
        let to = me.end;
        while (to + 1 < lines.length && !lines[to + 1].trim() && !/^#/.test(lines[to + 1])) to++;
        lines.splice(me.start, to - me.start + 1);
        let t2 = lines.join('\n');
        const g2 = parseStory(t2);
        const ls = splitLines(t2);
        let at;
        if (op.after == null) at = g2.nodes.length ? g2.nodes[0].start - 1 : appendPoint(ls, g2);
        else { const a = g2.nodes.find((x) => x.id === op.after); if (!a) throw new Error(`${where}: no node "${op.after}"`); at = a.end; }
        const ins = ['', ...block];
        if (at + 1 < ls.length && ls[at + 1].trim()) ins.push('');
        if (op.after == null && g2.nodes.length) { ls.splice(at + 1, 0, ...block, ''); }
        else ls.splice(at + 1, 0, ...ins);
        t = ls.join('\n');
        break;
      }
      default:
        throw new Error(`${where}: unknown op — addNode, removeNode, setNode, addEdge, removeEdge, setEdge, moveNode, setTitle`);
    }
  }
  return { text: t, created };
}

module.exports = {
  KINDS, KIND_KEYS, kindKeyOf, parseStory, analyzeStory, storyView, slideOwners, applyOps,
  pinIds, materializeMain, numberFor, newFlowText, questionOf, factsOf,
};

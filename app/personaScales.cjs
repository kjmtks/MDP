'use strict';
// The scales a persona check judges on (app/personaChecks.cjs) — MDP's defaults, and the
// scale a persona file defines for itself (2026-12-23, the author: 「尺度の定義はハード
// コーディングではなく、ペルソナ側に持たせられるようにしたい」).
//
// A persona file defines a scale in a section whose heading names it, one line per anchor:
//
//   ## 満足度の尺度                 (an audience persona, each slide; "## Satisfaction scale" too)
//   - 0: 置いていかれた．聞くのをやめる
//   - 60: 言っていることはわかった．不満はない
//   - 80: わかって納得した．聞く価値があった
//
//   ## 全体の満足度の尺度           (an audience persona, the talk as a whole;
//                                    "## Overall satisfaction scale")
//
//   ## 話しやすさの尺度 / ## 習熟度の尺度   (a presenter persona: comfort / mastery;
//                                          "## Comfort scale" / "## Mastery scale")
//
// A line may also be `80 = …`, `80：…`, `1. 80: …` or a table row `| 80 | … |`; at least
// two anchors, values 0–100. A measure the file does not define keeps MDP's default. The
// numbers mean what the persona's own words say: its `target` is on that scale.
//
// The satisfaction with the whole talk is a measure of its own, never the mean of the
// slides' (2026-12-23, the author: 「スライド全体を通しての満足度は、スライド毎の満足度の
// 平均ではないことに注意。スライドを通して、ペルソナの頭の中に作られる像であったり、各スライド
// の表現の明晰さや親切さの総合点である。」): the reader judges it at the end, from the picture
// the talk left in the persona's head and the clarity and consideration of its slides.
// Shared by app/personas.cjs (reading a persona) and app/personaChecks.cjs (a run keeps
// the scale each persona was judged on).

const DEFAULTS = {
  satisfaction: {
    en: [
      [0, 'lost or put off — stops listening'],
      [20, 'hardly follows; confused or bored'],
      [40, 'follows with effort; takes little away'],
      [60, 'understands what the slide says; no complaint'],
      [80, 'understands it and is convinced; it was worth hearing'],
      [100, 'understands, is convinced, and found it interesting — would tell someone'],
    ],
    ja: [
      [0, '置いていかれた．聞くのをやめる'],
      [20, 'ほとんどわからない．混乱か退屈'],
      [40, 'なんとかついていくが，得るものは少ない'],
      [60, '言っていることはわかった．不満はない'],
      [80, 'わかって納得した．聞く価値があった'],
      [100, 'わかって納得し，面白かった．人に話したくなる'],
    ],
  },
  overall: {
    en: [
      [0, 'cannot say what the talk was about; stopped listening'],
      [20, 'only fragments remain; many slides were unclear or unkind to them'],
      [40, 'can give the gist, but the main point is blurred; unclear in places'],
      [60, 'can retell the story in their own words; the slides were mostly clear; no complaint'],
      [80, 'the story and its main points form one connected picture, and they are convinced; the slides were clear and considerate'],
      [100, 'a sharp picture they want to explain to someone; the slides were clear, considerate and interesting'],
    ],
    ja: [
      [0, '何の話だったか言えない．途中で聞くのをやめた'],
      [20, '断片しか残らない．わかりにくく不親切なスライドが多かった'],
      [40, '大筋は言えるが，肝心の所がぼやけている．わかりにくい所があった'],
      [60, '筋を自分の言葉で言える．表現はおおむね明晰で，不満はない'],
      [80, '筋と要点がつながった像になり，納得した．スライドは明晰で親切だった'],
      [100, 'はっきりした像ができ，人に説明したくなる．明晰で親切で，面白かった'],
    ],
  },
  comfort: {
    en: [
      [0, 'cannot give this slide — does not understand it, or cannot say it'],
      [20, 'would read the script aloud and fear every question'],
      [40, 'can give it after real preparation; stiff'],
      [60, 'can give it in their own words; some questions would be hard'],
      [80, 'gives it comfortably, in their own style; answers most questions'],
      [100, 'enjoys giving it; it shows their strengths'],
    ],
    ja: [
      [0, 'このスライドは話せない．わかっていないか，言えない'],
      [20, '台本を読み上げるだけ．質問が怖い'],
      [40, 'しっかり準備すれば話せる．ぎこちない'],
      [60, '自分の言葉で話せる．答えにくい質問もある'],
      [80, '自分らしく気持ちよく話せる．たいていの質問に答えられる'],
      [100, '話すのが楽しい．持ち味が出る'],
    ],
  },
  mastery: {
    en: [
      [0, 'could not answer a basic question about it'],
      [20, 'can only repeat what the slide says'],
      [40, 'answers the likely questions after preparing'],
      [60, 'answers the likely questions now'],
      [80, 'answers follow-up questions too, with examples'],
      [100, 'knows it deeply — any question, and the field around it'],
    ],
    ja: [
      [0, '基本的な質問にも答えられない'],
      [20, 'スライドに書いてあることしか言えない'],
      [40, '準備すれば，出そうな質問に答えられる'],
      [60, '出そうな質問にいま答えられる'],
      [80, '突っ込んだ質問にも例を挙げて答えられる'],
      [100, '深く知っている．周りの分野の質問まで受けられる'],
    ],
  },
};

// The measures a kind of persona is judged on, the words that name each in a heading
// (`unless`: words that make it another measure; `fallback`: what a heading naming none
// is — an audience file had only the slides' scale until the overall one came), and the
// heading MDP writes (the Checks panel's names: 満足度, 全体の満足度, 話しやすさ, 習熟度).
const OVERALL_WORDS = /全体|総合|通して|通じて|overall|whole/i;
const MEASURES = {
  audience: [
    { id: 'satisfaction', words: /満足|satisfaction/i, unless: OVERALL_WORDS, fallback: true, ja: '満足度の尺度', en: 'Satisfaction scale' },
    { id: 'overall', words: OVERALL_WORDS, ja: '全体の満足度の尺度', en: 'Overall satisfaction scale' },
  ],
  presenter: [
    { id: 'comfort', words: /話しやす|comfort/i, ja: '話しやすさの尺度', en: 'Comfort scale' },
    { id: 'mastery', words: /習熟|答えられ|mastery/i, ja: '習熟度の尺度', en: 'Mastery scale' },
  ],
};
const HEADING_RE = /尺度|\bscale\b/i;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
// `- 80: words`, `80 = words`, `1. 80：words`, `| 80 | words |` (点 or % after the value)
const ANCHOR_RE = /^\s*(?:[-*+・]\s*|\d+[.)]\s+)?\|?\s*(\d{1,3})\s*(?:点|%|％)?\s*(?:[:：=＝|｜…]|[-–—](?=\s)|\s)\s*(\S.*?)\s*\|?\s*$/;
const WORDS_MAX = 200;

const langOf = (lang) => (lang === 'en' ? 'en' : 'ja');
const hasJapanese = (s) => /[぀-ヿ㐀-鿿]/.test(String(s || ''));

/** MDP's default scale of a measure: [{value, words}]. */
function defaultScale(measure, lang) {
  const d = DEFAULTS[measure];
  if (!d) throw new Error(`No scale "${measure}".`);
  return d[langOf(lang)].map(([value, words]) => ({ value, words }));
}

const measuresOf = (kind) => MEASURES[kind === 'presenter' ? 'presenter' : 'audience'];

/** Which measure a scale section's heading names for this kind of persona (null = not a
 *  scale section; `ambiguous` = a heading naming none — a presenter's — or several). */
function measureOfHeading(kind, heading) {
  const h = String(heading || '');
  if (!HEADING_RE.test(h)) return null;
  const ms = measuresOf(kind);
  const hits = ms.filter((m) => m.words.test(h) && !(m.unless && m.unless.test(h)));
  if (hits.length === 1) return { measure: hits[0] };
  const fallback = !hits.length && ms.find((m) => m.fallback);
  return fallback ? { measure: fallback } : { ambiguous: true };
}

/** A persona's own scales from its `## ` sections ([{heading, text}]): {scales: {measure:
 *  [{value, words}]}, problems: [...]}. A section that cannot be read is a problem and
 *  leaves that measure to MDP's default. */
function parseScales(sections, kind) {
  const scales = {};
  const problems = [];
  const ms = measuresOf(kind);
  for (const s of sections || []) {
    const hit = measureOfHeading(kind, s.heading);
    if (!hit) continue;
    if (hit.ambiguous) {
      problems.push(`scale section "${s.heading}": say which scale it is — ${ms.map((m) => `"## ${m.ja}" (${m.en})`).join(' or ')}; MDP's default is used meanwhile`);
      continue;
    }
    const id = hit.measure.id;
    if (scales[id]) { problems.push(`scale section "${s.heading}": a second ${id} scale — the first one is used`); continue; }
    const anchors = [];
    const seen = new Set();
    for (const line of String(s.text || '').replace(COMMENT_RE, '').split('\n')) {
      const m = ANCHOR_RE.exec(line);
      if (!m) continue;
      const value = Number(m[1]);
      const words = m[2].trim().slice(0, WORDS_MAX);
      if (value > 100 || !words) { problems.push(`scale section "${s.heading}": "${line.trim().slice(0, 60)}" — a value must be 0–100 with its words`); continue; }
      if (seen.has(value)) { problems.push(`scale section "${s.heading}": ${value} is given twice — the first is used`); continue; }
      seen.add(value);
      anchors.push({ value, words });
    }
    if (anchors.length < 2) {
      problems.push(`scale section "${s.heading}": fewer than two lines like "- 80: …" — MDP's default ${id} scale is used`);
      continue;
    }
    scales[id] = anchors.sort((a, b) => a.value - b.value);
  }
  return { scales, problems };
}

/** The scales a persona is judged on: its own where it has one, else MDP's default —
 *  [{measure, own, anchors, heading}] in the kind's order (`lang` for the defaults and the
 *  heading MDP would write). */
function effectiveScales(kind, own, lang) {
  return measuresOf(kind).map((m) => ({
    measure: m.id,
    own: !!(own && own[m.id]),
    anchors: own && own[m.id] ? own[m.id].map((a) => ({ ...a })) : defaultScale(m.id, lang),
    heading: m[langOf(lang)],
  }));
}

/** A scale section as MDP writes it (for the persona's language). */
function sectionText(kind, measure, anchors, lang) {
  const m = measuresOf(kind).find((x) => x.id === measure);
  if (!m) throw new Error(`A ${kind === 'presenter' ? 'presenter' : 'audience'} persona has no "${measure}" scale (${measuresOf(kind).map((x) => x.id).join(', ')}).`);
  return `## ${m[langOf(lang)]}\n\n${anchors.map((a) => `- ${a.value}: ${String(a.words).replace(/\s+/g, ' ').trim()}`).join('\n')}\n`;
}

/** Anchors given by a tool ([{value, words}], {"80": "…"} or ["80: …"]) → checked and sorted. */
function anchorsArg(v, measure) {
  let list = [];
  if (Array.isArray(v)) list = v.map((x) => (typeof x === 'string' ? (() => { const m = ANCHOR_RE.exec(x); return m ? { value: m[1], words: m[2] } : { value: NaN, words: x }; })() : x || {}));
  else if (v && typeof v === 'object') list = Object.entries(v).map(([value, words]) => ({ value, words }));
  else throw new Error(`scale.${measure}: give the anchors as [{value, words}] (or null to remove the persona's own scale).`);
  const seen = new Set();
  const out = [];
  for (const a of list) {
    const value = Number(a.value);
    const words = typeof a.words === 'string' ? a.words.replace(/\s+/g, ' ').trim().slice(0, WORDS_MAX) : '';
    if (!Number.isInteger(value) || value < 0 || value > 100 || !words) throw new Error(`scale.${measure}: each anchor needs a value 0–100 and its words (got ${JSON.stringify(a).slice(0, 80)}).`);
    if (seen.has(value)) throw new Error(`scale.${measure}: ${value} is given twice.`);
    seen.add(value);
    out.push({ value, words });
  }
  if (out.length < 2) throw new Error(`scale.${measure}: at least two anchors (e.g. 60 and 80).`);
  return out.sort((a, b) => a.value - b.value);
}

/** A persona text (frontmatter and body, LF) with the scale section of `measure` written
 *  (`anchors`) or removed (null). The section is replaced where it is, else added at the end. */
function setScaleSection(text, kind, measure, anchors) {
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  // the body's `## ` headings (the frontmatter's lines are never headings)
  let start = 0;
  if (lines[0] === '---') { const end = lines.indexOf('---', 1); if (end > 0) start = end + 1; }
  const heads = [];
  for (let i = start; i < lines.length; i++) if (/^##\s+\S/.test(lines[i])) heads.push(i);
  let at = -1;
  let to = lines.length;
  for (const [k, i] of heads.entries()) {
    const hit = measureOfHeading(kind, lines[i].replace(/^##\s+/, '').trim());
    if (hit && hit.measure && hit.measure.id === measure) { at = i; to = k + 1 < heads.length ? heads[k + 1] : lines.length; break; }
  }
  const lang = hasJapanese(src) ? 'ja' : 'en';
  const block = anchors ? sectionText(kind, measure, anchors, lang).replace(/\n$/, '').split('\n') : [];
  if (at >= 0) {
    // only the section's own lines change; the text around it is kept as it is
    const before = lines.slice(0, at);
    const after = lines.slice(to);
    if (!after.length) {
      while (before.length && !before[before.length - 1].trim()) before.pop();
      if (block.length && before.length) before.push('');
    }
    const mid = block.length && after.length ? [...block, ''] : block;
    const out = [...before, ...mid, ...after].join('\n');
    return out.endsWith('\n') ? out : `${out}\n`;
  }
  if (!anchors) return src;
  return `${src.replace(/\n*$/, '')}\n\n${block.join('\n')}\n`;
}

module.exports = {
  DEFAULTS, MEASURES, defaultScale, measuresOf, measureOfHeading, parseScales, effectiveScales,
  sectionText, anchorsArg, setScaleSection, hasJapanese,
};

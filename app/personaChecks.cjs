'use strict';
// Persona checks (2026-12-17) — how a deck's AUDIENCE personas would take each slide and
// how its PRESENTER would give it, predicted by an AI that reads the deck AS each
// persona, against what the deck's plan aims at (app/deckPlan.cjs: the targets of
// @audience / @presenter-persona). Pure: the run records, the merge of what an AI
// records, the metrics, the scales and the reading procedures. The file side — a deck's
// runs in `<deck minus .md>.ai.json` → `checks` — is app/aiService.cjs (area `checks`),
// shared by the app (IPC aiCompute / POST /api/ai) and the MCP tools (app/aiTools.cjs:
// start_persona_check, record_persona_check, get_persona_checks).
//
// The author (2026-12-17): a target is to be EXCEEDED, not met — a low one says the
// persona may be in the room but the slide does not aim at them; each persona's opinion
// is kept whole but SHOWN as one short line in their own voice (「情報は持ちつつも，要は
// どういう意見なのかをわかりやすく簡潔にまとめたセリフを喋っているようにUIで見せること」);
// the presenter check asks whether the presenter can give each slide comfortably and
// within their skill, and prepares what they must understand first (「未知の技術に関する
// プレゼンを行う場合，発表者自身もよくわかっていないのだ．そこの解決が実はしんどい．」).

const review = require('./review.cjs');
const { splitBlocks } = require('./deckBlocks.cjs');

const KINDS = ['audience', 'presenter'];
const KEEP = { audience: 8, presenter: 5 };   // runs kept per deck, newest first
const LINE_MAX = 40;                           // the one-line voice, full-width characters

// ---- small helpers -------------------------------------------------------------------
const norm = (t) => String(t == null ? '' : t).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
// the plan directives say whom a slide is for, not what it says: a changed target
// leaves the slide's prediction valid
const PLAN_RE = /<!--[ \t]*@(?:audience|presenter-persona|paradigms?)(?=[\s>]|-->)[\s\S]*?-->/g;
const blockHash = (block) => fnv(String(block || '').replace(PLAN_RE, '').replace(/\s+/g, ' ').trim());
const deckHash = (text) => fnv(norm(text));
/** Width in full-width characters (Latin, digits, half-width kana = ½). */
function lineWidth(s) {
  let w = 0;
  for (const ch of String(s || '')) {
    const c = ch.codePointAt(0);
    w += c <= 0xff || (c >= 0xff61 && c <= 0xff9f) ? 0.5 : 1;
  }
  return w;
}
const clip = (v, n) => {
  const s = String(v == null ? '' : v).trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const score = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/%$/, ''));
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const lc = (s) => String(s).toLowerCase();

// ---- the scales (the same words for the AI and the person) ---------------------------
const SCALES = {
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
const scaleOf = (name, lang) => SCALES[name][lang === 'en' ? 'en' : 'ja'].map(([value, words]) => ({ value, words }));

// ---- which slides a run reads, for whom ---------------------------------------------
/** "3-7, 10" | [3, 4] | {from, to} → a test, or null for every slide. */
function slideFilter(spec) {
  if (spec == null || spec === '' || (Array.isArray(spec) && !spec.length)) return null;
  if (Array.isArray(spec)) { const set = new Set(spec.map(Number)); return (n) => set.has(n); }
  if (typeof spec === 'object') {
    const from = Number(spec.from) || 1; const to = Number(spec.to) || Infinity;
    return (n) => n >= from && n <= to;
  }
  const parts = String(spec).split(/[,，、\s]+/).filter(Boolean).map((p) => {
    const m = /^(\d+)\s*[-–~〜]\s*(\d+)$/.exec(p);
    if (m) return [Number(m[1]), Number(m[2])];
    const n = Number(p);
    if (!Number.isInteger(n)) throw new Error(`slides: "${p}" is not a slide number or a range (e.g. "3-7, 10").`);
    return [n, n];
  });
  return (n) => parts.some(([a, b]) => n >= a && n <= b);
}

/** The slides of a deck's plan (app/deckPlan.cjs deckPlan) a check reads, with whom
 *  and the target on each: hidden slides never; the cover only when it names its own;
 *  an audience slide with `none` never. */
function targetsOf(kind, planView, { personas, slides } = {}) {
  const only = Array.isArray(personas) && personas.length ? new Set(personas.map(lc)) : null;
  const inRange = slideFilter(slides);
  const out = [];
  for (const s of (planView && planView.slides) || []) {
    if (s.hidden || (inRange && !inRange(s.slide))) continue;
    const base = { slide: s.slide, ...(s.id ? { id: s.id } : {}), heading: s.heading || '', ...(s.page ? { page: s.page } : {}), ...(s.cover ? { cover: true } : {}) };
    if (kind === 'audience') {
      if (s.cover && s.audienceFrom !== 'slide') continue;
      const list = (s.audience || []).filter((a) => !only || only.has(lc(a.name)));
      if (list.length) out.push({ ...base, audience: list.map((a) => ({ name: a.name, target: a.target })) });
    } else {
      if (!s.presenter || (s.cover && s.presenterFrom !== 'slide')) continue;
      if (only && !only.has(lc(s.presenter.name))) continue;
      out.push({ ...base, presenter: { name: s.presenter.name, target: s.presenter.target } });
    }
  }
  return out;
}
const namesOf = (run) => Object.keys(run.personas || {});
const plannedFor = (run, name) => run.targets.filter((t) => (run.kind === 'audience'
  ? t.audience.some((a) => lc(a.name) === lc(name))
  : lc(t.presenter.name) === lc(name)));
const targetValue = (run, t, name) => (run.kind === 'audience'
  ? (t.audience.find((a) => lc(a.name) === lc(name)) || {}).target
  : t.presenter.target);

// ---- a new run -----------------------------------------------------------------------
/**
 * A run of a check, before anything is recorded. `previous` = the newest run of this kind
 * (for `onlyChanged`: a slide whose text has not changed since keeps what that run
 * recorded — `carried` — and only the others are read again).
 */
function newRun({ kind, deck, text, planView, personas, slides, by, job, lang, onlyChanged, previous, now = new Date() }) {
  if (!KINDS.includes(kind)) throw new Error('kind must be "audience" or "presenter".');
  const targets = targetsOf(kind, planView, { personas, slides });
  if (!targets.length) {
    throw new Error(kind === 'audience'
      ? 'No slide of this deck is planned for these audience personas. Say whom the deck is for first (set_slide_plan: @audience on the meta page), or name personas it has.'
      : 'No slide of this deck has a presenter persona. Name one first (set_slide_plan: @presenter-persona on the meta page).');
  }
  const blocks = splitBlocks(norm(text));
  for (const t of targets) t.h = blockHash(blocks[t.slide]);
  const names = [...new Set(targets.flatMap((t) => (kind === 'audience' ? t.audience.map((a) => a.name) : [t.presenter.name])))];
  const run = {
    id: `${kind === 'audience' ? 'ac' : 'pc'}-${stamp(now)}-${rand()}`,
    kind, at: now.toISOString(), deck, by: by || 'ai', ...(job ? { job: String(job) } : {}),
    lang: lang === 'en' ? 'en' : 'ja',
    deckHash: deckHash(text), status: 'running',
    ...(onlyChanged ? { onlyChanged: true } : {}),
    targets,
    personas: Object.fromEntries(names.map((n) => [n, { status: 'pending', slides: [], overall: null }])),
    ...(kind === 'presenter' ? { understood: {} } : {}),
  };
  if (onlyChanged && previous && previous.kind === kind) carryOver(run, previous, blocks);
  for (const n of names) if (!plannedFor(run, n).some((t) => !t.carried)) run.personas[n].status = 'done';
  run.status = names.every((n) => run.personas[n].status === 'done') ? 'done' : 'running';
  return run;
}

// a slide unchanged since `previous` keeps that run's records (marked `carried`)
function carryOver(run, previous, blocks) {
  const facts = review.slideFacts(blocks);
  const prevNow = new Map(); // current slide → the previous run's target
  for (const t of previous.targets || []) {
    const l = review.locate({ slide: t.slide, id: t.id, heading: t.heading }, facts);
    if (l.slide && l.sure) prevNow.set(l.slide, t);
  }
  for (const t of run.targets) {
    const old = prevNow.get(t.slide);
    if (!old || old.h !== t.h) continue;
    let all = true;
    const copies = [];
    for (const name of run.kind === 'audience' ? t.audience.map((a) => a.name) : [t.presenter.name]) {
      const prevName = Object.keys(previous.personas || {}).find((n) => lc(n) === lc(name));
      const rec = prevName && previous.personas[prevName].slides.find((s) => s.slide === old.slide);
      if (!rec) { all = false; break; }
      copies.push([name, { ...rec, slide: t.slide, carried: true }]);
    }
    if (!all) continue;
    t.carried = true;
    for (const [name, rec] of copies) run.personas[name].slides.push(rec);
  }
  for (const n of namesOf(run)) run.personas[n].slides.sort((a, b) => a.slide - b.slide);
}

// ---- recording -----------------------------------------------------------------------
const ITEM_LIMITS = { toLearn: 10, questions: 8, scriptFit: 8 };
function listOf(v, max, map) {
  if (v == null) return [];
  const arr = Array.isArray(v) ? v : [v];
  return arr.slice(0, max).map(map).filter(Boolean);
}

// Remarks: what a persona says AT a place of the slide (2026-12-17, the author: 「オーディエ
// ンスペルソナ，プレゼンターペルソナが，スライドの具体的な箇所に疑問やコメントを呈するような
// UIもあってもイイネ」) — pinned on the preview where they point. A few per slide: where the
// slide falls short first; none where nothing stands out.
const REMARK_KINDS = {
  audience: ['question', 'stuck', 'comment', 'praise'],
  // question = one the audience may ask that the presenter cannot answer yet
  presenter: ['question', 'hard', 'unsure', 'comment'],
};
const REMARK_ALIASES = {
  audience: { q: 'question', '?': 'question', lost: 'stuck', confused: 'stuck', unclear: 'stuck', good: 'praise', like: 'praise', note: 'comment' },
  presenter: { q: 'question', '?': 'question', 'cannot-answer': 'question', 'hard-to-say': 'hard', difficult: 'hard', 'not-sure': 'unsure', doubt: 'unsure', note: 'comment' },
};
const REMARKS_MAX = 3;
function remarksOf(kind, v, slide, warnings) {
  if (v == null) return [];
  const arr = Array.isArray(v) ? v : [v];
  if (arr.length > REMARKS_MAX) warnings.push(`slide ${slide}: ${arr.length} remarks — the first ${REMARKS_MAX} are kept (a few where it matters most)`);
  const out = [];
  for (const x of arr.slice(0, REMARKS_MAX)) {
    const o = typeof x === 'string' ? { line: x } : x && typeof x === 'object' ? x : null;
    const line = o && clip(o.line || o.text, 200);
    if (!line) { warnings.push(`slide ${slide}: a remark without "line" was left out`); continue; }
    let k = lc(String(o.kind || 'comment').trim());
    k = REMARK_ALIASES[kind][k] || k;
    if (!REMARK_KINDS[kind].includes(k)) { warnings.push(`slide ${slide}: remark kind "${o.kind}" is not one of ${REMARK_KINDS[kind].join(' / ')} — kept as a comment`); k = 'comment'; }
    if (lineWidth(line) > LINE_MAX) warnings.push(`slide ${slide}: a remark's line is ${lineWidth(line)} characters wide — the pin's bubble shows about ${LINE_MAX}`);
    const target = clip(o.target || o.where, 200);
    const quote = clip(o.quote, 200);
    out.push({
      kind: k, line,
      ...(target ? { target } : {}),
      ...(quote ? { quote } : {}),
      ...(o.detail || o.opinion ? { detail: clip(o.detail || o.opinion, 3000) } : {}),
    });
  }
  return out;
}
const tagList = (v) => (typeof v === 'string' ? v.split(/[,，、]/) : Array.isArray(v) ? v : [])
  .map((t) => clip(t, 24)).filter(Boolean).slice(0, 8);

function normalizeEntry(kind, raw, where, warnings, errors) {
  if (!raw || typeof raw !== 'object') { errors.push(`${where}: not an object`); return null; }
  const slide = Number(raw.slide);
  if (!Number.isInteger(slide) || slide < 1) { errors.push(`${where}: "slide" must be a slide number (1…)`); return null; }
  const line = clip(raw.line, 200);
  if (!line) { errors.push(`${where} (slide ${slide}): "line" — the persona's one short sentence — is required`); return null; }
  if (lineWidth(line) > LINE_MAX) warnings.push(`slide ${slide}: line is ${lineWidth(line)} characters wide — the panel shows about ${LINE_MAX}; keep the gist in one short sentence (record the slide again to replace it)`);
  const remarks = remarksOf(kind, raw.remarks, slide, warnings);
  if (kind === 'audience') {
    const predicted = score(raw.predicted ?? raw.satisfaction ?? raw.score);
    if (predicted == null) { errors.push(`${where} (slide ${slide}): "predicted" 0–100 is required`); return null; }
    return {
      slide, predicted, line,
      ...(raw.opinion ? { opinion: clip(raw.opinion, 4000) } : {}),
      ...(tagList(raw.tags).length ? { tags: tagList(raw.tags) } : {}),
      ...(raw.suggestion ? { suggestion: clip(raw.suggestion, 2000) } : {}),
      ...(remarks.length ? { remarks } : {}),
    };
  }
  const comfort = score(raw.comfort);
  const mastery = score(raw.mastery);
  if (comfort == null || mastery == null) { errors.push(`${where} (slide ${slide}): "comfort" and "mastery" 0–100 are required`); return null; }
  const toLearn = listOf(raw.toLearn, ITEM_LIMITS.toLearn, (x) => {
    if (typeof x === 'string') return x.trim() ? { topic: clip(x, 160) } : null;
    if (!x || !(x.topic || x.title)) return null;
    return { topic: clip(x.topic || x.title, 160), ...(x.explain || x.explanation ? { explain: clip(x.explain || x.explanation, 4000) } : {}), ...(x.source ? { source: clip(x.source, 300) } : {}) };
  });
  const questions = listOf(raw.questions, ITEM_LIMITS.questions, (x) => {
    if (typeof x === 'string') return x.trim() ? { q: clip(x, 400) } : null;
    const q = x && (x.q || x.question);
    if (!q) return null;
    return { q: clip(q, 400), ...(x.a || x.answer ? { a: clip(x.a || x.answer, 3000) } : {}) };
  });
  const scriptFit = listOf(raw.scriptFit, ITEM_LIMITS.scriptFit, (x) => {
    if (typeof x === 'string') return x.trim() ? { line: clip(x, 400) } : null;
    const l = x && (x.line || x.quote);
    if (!l) return null;
    return { line: clip(l, 400), ...(x.why || x.reason ? { why: clip(x.why || x.reason, 600) } : {}), ...(x.rewrite || x.suggestion ? { rewrite: clip(x.rewrite || x.suggestion, 600) } : {}) };
  });
  return {
    slide, comfort, mastery, line,
    ...(toLearn.length ? { toLearn } : {}),
    ...(questions.length ? { questions } : {}),
    ...(scriptFit.length ? { scriptFit } : {}),
    ...(raw.note ? { note: clip(raw.note, 2000) } : {}),
    ...(remarks.length ? { remarks } : {}),
  };
}

function normalizeOverall(kind, raw, warnings, errors) {
  if (!raw || typeof raw !== 'object') { errors.push('overall: not an object'); return null; }
  const line = clip(raw.line, 200);
  if (line && lineWidth(line) > LINE_MAX) warnings.push(`overall: line is ${lineWidth(line)} characters wide — the panel shows about ${LINE_MAX}`);
  if (kind === 'audience') {
    const predicted = score(raw.predicted ?? raw.satisfaction);
    if (predicted == null || !line) { errors.push('overall: "predicted" 0–100 and "line" are required'); return null; }
    return { predicted, line, ...(raw.retelling ? { retelling: clip(raw.retelling, 1200) } : {}) };
  }
  const comfort = score(raw.comfort);
  const mastery = score(raw.mastery);
  if (comfort == null || mastery == null || !line) { errors.push('overall: "comfort", "mastery" (0–100) and "line" are required'); return null; }
  const prep = Number(raw.prepMinutes);
  return {
    comfort, mastery, line,
    ...(Number.isFinite(prep) && prep >= 0 ? { prepMinutes: Math.round(prep) } : {}),
    ...(raw.summary ? { summary: clip(raw.summary, 2000) } : {}),
  };
}

/**
 * Where the run's slides are now: run slide → current slide (null = gone). A slide found by
 * its @id or its heading is SURE; one placed only by its old number (neither found) is a
 * guess, dropped when a sure slide is now at that number (the slide was deleted and the
 * next one moved up) — `claimed` = the current slides taken by sure ones.
 */
function nowMap(run, facts) {
  const m = new Map();
  const guesses = [];
  const claimed = new Set();
  for (const t of run.targets) {
    const l = review.locate({ slide: t.slide, id: t.id, heading: t.heading }, facts);
    if (l.slide && l.sure) { m.set(t.slide, l.slide); claimed.add(l.slide); } else guesses.push([t.slide, l.slide]);
  }
  for (const [slide, now] of guesses) m.set(slide, now && !claimed.has(now) ? now : null);
  m.claimed = claimed;
  return m;
}

/**
 * Merge one persona's records into the run (a slide recorded again replaces the earlier
 * record). `input` = {persona, slides: [...], overall?, done?}; slide numbers are the
 * deck's as the tools number it NOW (`text` = the deck now) — translated to the run's.
 */
function record(run, input, text) {
  const errors = [];
  const warnings = [];
  const names = namesOf(run);
  const name = names.find((n) => lc(n) === lc(String((input && input.persona) || '').trim()));
  if (!name) throw new Error(`persona: this run reads ${names.map((n) => `"${n}"`).join(', ')} — not "${input && input.persona}".`);
  const p = run.personas[name];
  const facts = review.slideFacts(splitBlocks(norm(text)));
  const toRun = new Map();
  for (const [slide, now] of nowMap(run, facts)) if (now) toRun.set(now, slide);
  let recorded = 0;
  const slides = Array.isArray(input.slides) ? input.slides : input.slides ? [input.slides] : [];
  for (const [i, raw] of slides.entries()) {
    const e = normalizeEntry(run.kind, raw, `slides[${i}]`, warnings, errors);
    if (!e) continue;
    const f = facts[e.slide - 1];
    if (!f) { errors.push(`slides[${i}]: slide ${e.slide} is not in the deck (1–${facts.length})`); continue; }
    const runSlide = toRun.has(e.slide) ? toRun.get(e.slide) : null;
    const planned = runSlide != null && plannedFor(run, name).some((t) => t.slide === runSlide);
    if (!planned) warnings.push(`slide ${e.slide}: not planned for ${name} in this run — kept, but it counts in no metric`);
    const entry = { ...e, slide: planned ? runSlide : e.slide, at: { slide: f.slide, ...(f.id ? { id: f.id } : {}), heading: f.heading }, ...(planned ? {} : { unplanned: true }) };
    p.slides = p.slides.filter((s) => s.slide !== entry.slide).concat(entry).sort((a, b) => a.slide - b.slide);
    if (run.kind === 'presenter' && run.understood) {
      for (const k of Object.keys(run.understood)) if (k.startsWith(`${lc(name)}|${entry.slide}|`)) delete run.understood[k];
    }
    recorded++;
  }
  if (input.overall) {
    const o = normalizeOverall(run.kind, input.overall, warnings, errors);
    if (o) p.overall = o;
  }
  if (p.status === 'pending' && (recorded || p.overall)) p.status = 'running';
  if (input.done) p.status = 'done';
  run.status = names.every((n) => run.personas[n].status === 'done') ? 'done' : 'running';
  run.updatedAt = new Date().toISOString();
  const left = missingFor(run, name);
  if (input.done && left.length) warnings.push(`${name}: done, but slide(s) ${left.join(', ')} were planned and not recorded`);
  if (input.done && !p.overall) warnings.push(`${name}: done without "overall"`);
  return { persona: name, recorded, ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), missing: left, personaStatus: p.status, runStatus: run.status };
}
/** The run's slides planned for `name` and not recorded (or carried) yet. */
function missingFor(run, name) {
  const got = new Set(run.personas[name].slides.filter((s) => !s.unplanned).map((s) => s.slide));
  return plannedFor(run, name).filter((t) => !got.has(t.slide)).map((t) => t.slide);
}

// ---- metrics -------------------------------------------------------------------------
function agg(cells) {
  if (!cells.length) return null;
  const met = cells.filter((c) => c.met).length;
  const sumT = cells.reduce((a, c) => a + c.target, 0);
  const r2 = (x) => Math.round(x * 1000) / 1000;
  return {
    cells: cells.length, met,
    metShare: r2(met / cells.length),
    // a cell counts by what it aims at: missing a high target weighs more
    weightedMet: r2(sumT > 0 ? cells.reduce((a, c) => a + (c.met ? c.target : 0), 0) / sumT : met / cells.length),
    meanShortfall: Math.round((cells.reduce((a, c) => a + c.shortfall, 0) / cells.length) * 10) / 10,
    mean: Math.round((cells.reduce((a, c) => a + c.value, 0) / cells.length) * 10) / 10,
  };
}

/** The numbers of a run: audience — met share (predicted ≥ target), weighted by the
 *  targets, mean shortfall, per persona and per slide; presenter — the same on comfort,
 *  the mean mastery and the briefing's progress. */
function metrics(run) {
  const cells = [];
  let planned = 0;
  for (const t of run.targets) {
    const list = run.kind === 'audience' ? t.audience : [t.presenter];
    for (const a of list) {
      planned++;
      const p = run.personas[namesOf(run).find((n) => lc(n) === lc(a.name))];
      const rec = p && p.slides.find((s) => s.slide === t.slide && !s.unplanned);
      if (!rec) continue;
      const value = run.kind === 'audience' ? rec.predicted : rec.comfort;
      cells.push({ slide: t.slide, name: a.name, target: a.target, value, met: value >= a.target, shortfall: Math.max(0, a.target - value), ...(rec.carried ? { carried: true } : {}) });
    }
  }
  const all = agg(cells);
  const perPersona = {};
  for (const n of namesOf(run)) {
    const mine = cells.filter((c) => lc(c.name) === lc(n));
    perPersona[n] = { ...(agg(mine) || { cells: 0 }), planned: plannedFor(run, n).length, status: run.personas[n].status, ...(run.personas[n].overall ? { overall: run.personas[n].overall } : {}) };
  }
  const perSlide = run.targets.map((t) => {
    const mine = cells.filter((c) => c.slide === t.slide);
    const short = mine.filter((c) => !c.met).sort((a, b) => b.shortfall - a.shortfall);
    return { slide: t.slide, recorded: mine.length, planned: run.kind === 'audience' ? t.audience.length : 1, met: mine.length > 0 && !short.length, short: short.map((c) => ({ name: c.name, target: c.target, value: c.value, shortfall: c.shortfall })) };
  });
  const out = { planned, recorded: cells.length, ...(all || { cells: 0 }), perPersona, perSlide };
  if (run.kind === 'presenter') {
    const recs = namesOf(run).flatMap((n) => run.personas[n].slides.filter((s) => !s.unplanned).map((s) => ({ ...s, persona: n })));
    const keys = briefingKeys(run);
    const done = keys.filter((k) => run.understood && run.understood[k]).length;
    out.mastery = recs.length ? Math.round((recs.reduce((a, s) => a + s.mastery, 0) / recs.length) * 10) / 10 : null;
    out.lowMastery = recs.filter((s) => s.mastery < 60).map((s) => s.slide);
    out.briefing = { items: keys.length, understood: done, progress: keys.length ? Math.round((done / keys.length) * 1000) / 1000 : null };
    const prep = namesOf(run).map((n) => run.personas[n].overall && run.personas[n].overall.prepMinutes).filter((x) => Number.isFinite(x));
    if (prep.length) out.prepMinutes = prep.reduce((a, b) => a + b, 0);
  }
  return out;
}

/** The briefing's items (presenter): one per thing to learn and per likely question —
 *  `<persona>|<slide>|<kind>:<i>` (lower-case persona), the keys `understood` uses. */
function briefingKeys(run) {
  if (run.kind !== 'presenter') return [];
  const keys = [];
  for (const n of namesOf(run)) {
    for (const s of run.personas[n].slides) {
      if (s.unplanned) continue;
      (s.toLearn || []).forEach((_, i) => keys.push(`${lc(n)}|${s.slide}|learn:${i}`));
      (s.questions || []).forEach((_, i) => keys.push(`${lc(n)}|${s.slide}|q:${i}`));
    }
  }
  return keys;
}

// ---- reading a run against the deck as it is now ------------------------------------
/** The run with its metrics, where each slide is now (`now`; null = gone), which slides
 *  changed since (`changed`), and whether the deck changed at all (`stale`). */
function view(run, text) {
  const blocks = splitBlocks(norm(text));
  const facts = review.slideFacts(blocks);
  const where = nowMap(run, facts);
  const located = run.targets.map((t) => {
    const now = where.get(t.slide);
    return { slide: t.slide, now: now || null, changed: now ? blockHash(blocks[now]) !== t.h : true };
  });
  const missing = {};
  for (const n of namesOf(run)) { const m = missingFor(run, n); if (m.length) missing[n] = m; }
  return {
    ...run,
    metrics: metrics(run),
    located,
    stale: deckHash(text) !== run.deckHash,
    changedSlides: located.filter((l) => l.changed).map((l) => l.slide),
    ...(Object.keys(missing).length ? { missing } : {}),
  };
}

/**
 * The remarks of a run where its slides are NOW (for the preview's pins): one entry per
 * remark — the slide as the deck is now, whether it changed since the check, the persona,
 * the remark, and that slide's numbers for the persona. A slide gone is left out.
 */
function remarksNow(run, text) {
  const blocks = splitBlocks(norm(text));
  const facts = review.slideFacts(blocks);
  const where = nowMap(run, facts);
  const out = [];
  for (const name of namesOf(run)) {
    for (const s of run.personas[name].slides) {
      if (!s.remarks || !s.remarks.length) continue;
      const t = s.unplanned ? null : run.targets.find((x) => x.slide === s.slide);
      let now = null;
      let changed = false;
      if (t) {
        now = where.get(t.slide) || null;
        changed = now ? blockHash(blocks[now]) !== t.h : true;
      } else if (s.at) {
        const l = review.locate(s.at, facts);
        now = l.slide && (l.sure || !where.claimed.has(l.slide)) ? l.slide : null;
      }
      if (!now) continue;
      const nums = run.kind === 'audience'
        ? { value: s.predicted, ...(t ? { goal: targetValue(run, t, name) } : {}) }
        : { comfort: s.comfort, mastery: s.mastery, ...(t ? { goal: targetValue(run, t, name) } : {}) };
      s.remarks.forEach((r, i) => out.push({
        slide: now, ...(changed ? { changed: true } : {}), ...(s.carried ? { carried: true } : {}),
        check: run.kind, run: run.id, persona: name, i, ...r, ...nums,
      }));
    }
  }
  return out;
}

/** One line of the runs' list. */
function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: run.kind, at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    status: run.status, ...(run.onlyChanged ? { onlyChanged: true } : {}),
    slides: run.targets.length,
    personas: namesOf(run).map((n) => ({ name: n, status: run.personas[n].status, recorded: run.personas[n].slides.filter((s) => !s.unplanned).length, planned: plannedFor(run, n).length })),
    metrics: { cells: m.cells || 0, planned: m.planned, ...(m.cells ? { met: m.met, metShare: m.metShare, weightedMet: m.weightedMet, meanShortfall: m.meanShortfall, mean: m.mean } : {}), ...(run.kind === 'presenter' ? { mastery: m.mastery, briefing: m.briefing, ...(m.prepMinutes != null ? { prepMinutes: m.prepMinutes } : {}) } : {}) },
  };
}

// ---- the file's `checks` record ------------------------------------------------------
function checksOf(ai) {
  const c = ai && ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  return { audience: Array.isArray(c.audience) ? c.audience : [], presenter: Array.isArray(c.presenter) ? c.presenter : [] };
}
function findRun(ai, id) {
  const c = checksOf(ai);
  return c.audience.find((r) => r.id === id) || c.presenter.find((r) => r.id === id) || null;
}
/** Put a run first in its list (replacing the one of the same id), oldest dropped. */
function putRun(ai, run) {
  const c = checksOf(ai);
  const list = [run, ...c[run.kind].filter((r) => r.id !== run.id)].slice(0, KEEP[run.kind]);
  ai.checks = { ...(ai.checks && typeof ai.checks === 'object' ? ai.checks : {}), ...c, [run.kind]: list };   // the story checks (app/storyChecks.cjs) stay
  return ai;
}

// ---- what the AI is told -------------------------------------------------------------
const PROCEDURE = {
  audience: [
    'You read this deck AS ONE audience persona — their file says who they are: what they know and do not, what surprises them, how much they can keep in mind, what they care about. Predict how satisfied THEY leave each slide, as they would live the talk — not as a reviewer who knows where it goes.',
    '1. get_persona {file} — read the whole file, and take their point of view from now on.',
    '2. Read the deck IN ORDER, two or three slides at a time (read_deck {path, slides: [1, 2, 3], story: false}: the slide, its script and notes — story: false leaves out the deck\'s story marks, the plan the audience never sees), WITHOUT looking ahead — the persona does not know what comes next. The script (@script) is what they hear; the slide is what they see; render_slide_image when the look matters (a figure, a formula, a crowded slide). Keep what was said before as they would — and lose what they would lose (their file says how much they keep).',
    '3. For each slide planned for this persona (`yourSlides`), record:',
    '   - predicted: 0–100 on the scale — how satisfied the persona is when the slide ends.',
    '   - line: what they would say or think, in their own voice, ONE short sentence (about 40 full-width characters at most) — the gist of the opinion; the person sees it first.',
    '   - opinion: the opinion in full (Markdown; formulas in TeX as \\(…\\), never Unicode): what worked for them, where they lost track and why, what they did not believe.',
    '   - tags: a few words (lost, too fast, bored, got it, convinced, surprised …) in the persona\'s language.',
    '   - suggestion: what would raise THIS persona\'s satisfaction on this slide (short; optional).',
    '   - remarks (optional, at most 2–3 on a slide): what the persona says AT a place of the slide — pinned there on the person\'s preview: [{kind, target, quote, line, detail}]. kind: question (what they would ask there) | stuck (where they lose track) | comment | praise (what worked for them). target = WHERE, as get_focus_targets {path, slide} names it (a #name first, else 「the words as shown」, item:…, cell:…, math:N, fig:…); quote = the words there as shown; line = their voice, one short sentence; detail = more (Markdown; formulas as \\(…\\)). Where the slide falls short of the target first; none where nothing stands out.',
    '   The target is what the slide AIMS at for this persona — never bend a prediction toward it. A low target says the slide is not for them: predict honestly all the same.',
    '4. record_persona_check {path, run, persona, slides: [...]} every two to four slides (the person watches the results arrive), and at the end with overall {predicted, line, retelling — three sentences: what this persona would tell a friend the talk was about} and done: true.',
    'Write line, opinion, tags and retelling in the language of the persona file.',
  ],
  presenter: [
    'You check this deck FOR ITS PRESENTER — their persona file says who they are: how they speak, what they know well and what they do not, what they care about, what they avoid, how much time they have to prepare. For each slide judge whether they can give it comfortably and within their skill, and prepare what they need — above all where the slide goes beyond what they know.',
    '1. get_persona {file} — read the whole file.',
    '2. Read the deck in order with its script (read_deck; get_narration has the lines as spoken). The folder\'s skills and paradigms (bootstrap lists them) and the story (get_story) say why each slide is there.',
    '3. For each slide planned for this presenter (`yourSlides`), record:',
    '   - comfort 0–100 (scale): can they give it in their own words and style?',
    '   - mastery 0–100 (scale): can they answer the questions it invites?',
    '   - line: what the presenter would say about giving this slide, in their voice, ONE short sentence (about 40 full-width characters at most).',
    '   - toLearn: what THEY must understand before giving it — only what their file says they do not know well, or what the slide goes beyond: [{topic, explain, source?}]; explain = a short explanation written for them, at their level (Markdown; formulas as \\(…\\)); source = where to read more (a book\'s section, a paper, an earlier lecture). Nothing they already know.',
    '   - questions: what the audience is likely to ask here, each with a good answer: [{q, a}] (one to three; none when nothing is likely).',
    '   - scriptFit: lines of the script that are hard for THIS presenter to say — not their way of speaking, hard to pronounce, a claim they could not defend: [{line (quoted), why, rewrite}].',
    '   - remarks (optional, at most 2–3 on a slide): what the presenter says AT a place of the slide — pinned there on their preview: [{kind, target, quote, line, detail}]. kind: question (one the audience may ask there that they cannot answer yet) | hard (hard to say or explain) | unsure (not sure it is right) | comment. target = WHERE, as get_focus_targets {path, slide} names it (a #name first, else 「the words as shown」, item:…, cell:…, math:N, fig:…); quote = the words there; line = their voice, one short sentence; detail = more (Markdown; formulas as \\(…\\)). Where they are least ready first.',
    '4. record_persona_check {path, run, persona, slides: [...]} every few slides; at the end overall {comfort, mastery, line, prepMinutes (the preparation they need, in minutes), summary (what to prepare first)} and done: true.',
    'Do not change the deck — the presenter decides. Write in the language of the persona file.',
  ],
};

/** What start_persona_check / get_persona_checks give the AI for one persona of a run. */
function forPersona(run, name) {
  const mine = plannedFor(run, name);
  const got = new Set(run.personas[name].slides.filter((s) => !s.unplanned).map((s) => s.slide));
  return {
    persona: name,
    status: run.personas[name].status,
    yourSlides: mine.filter((t) => !t.carried).map((t) => ({ slide: t.slide, ...(t.page ? { page: t.page } : {}), heading: t.heading, target: targetValue(run, t, name), ...(got.has(t.slide) ? { recorded: true } : {}) })),
    ...(mine.some((t) => t.carried) ? { carried: mine.filter((t) => t.carried).map((t) => t.slide) } : {}),
  };
}
function instructionsOf(run) {
  return {
    procedure: PROCEDURE[run.kind].join('\n'),
    scale: run.kind === 'audience'
      ? { predicted: scaleOf('satisfaction', run.lang) }
      : { comfort: scaleOf('comfort', run.lang), mastery: scaleOf('mastery', run.lang) },
  };
}

module.exports = {
  KINDS, KEEP, LINE_MAX, SCALES, scaleOf, REMARK_KINDS, REMARKS_MAX, remarksNow,
  slideFilter, targetsOf, newRun, record, missingFor, metrics, briefingKeys, view, summary,
  checksOf, findRun, putRun, forPersona, instructionsOf,
  deckHash, blockHash, lineWidth,
};

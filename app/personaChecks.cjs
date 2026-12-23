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
const { splitBlocks, withoutPresenterParts } = require('./deckBlocks.cjs');
const scalesLib = require('./personaScales.cjs');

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
// An AUDIENCE check's hashes (runs with hv 2, 2026-12-23) cover only what the audience sees
// and hears — the screen and the script: a change to the notes, the time budget, an @id or
// the story's marks leaves its predictions valid (v6 → v7 of ビッグデータ解析 第10回: p.12
// changed only in its @note and was read again — 71 → 65 with the same screen and script).
// A presenter check keeps `blockHash` (the notes are the presenter's).
const HASH_VERSION = 2;
const audienceHash = (block) => fnv(withoutPresenterParts(String(block || '')).replace(/\s+/g, ' ').trim());
const slideHashOf = (run) => (run && run.kind === 'audience' && run.hv >= 2 ? audienceHash : blockHash);
const deckHashOf = (run, text) => (run && run.kind === 'audience' && run.hv >= 2
  ? fnv(withoutPresenterParts(norm(text)).replace(/\s+/g, ' ').trim())
  : deckHash(text));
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
// MDP's defaults (app/personaScales.cjs); a persona file may define its own — a run keeps
// the scale each persona was judged on (`personas[name].scale`, only when its own).
const SCALES = scalesLib.DEFAULTS;
const scaleOf = (name, lang) => scalesLib.defaultScale(name, lang);
// keyed as the records are: a slide's `predicted`, the run's `overall` (its `predicted`, the
// satisfaction with the talk as a whole — never a mean of the slides'); comfort, mastery
const MEASURE_KEYS = { audience: [['satisfaction', 'predicted'], ['overall', 'overall']], presenter: [['comfort', 'comfort'], ['mastery', 'mastery']] };
/** The scale a persona of a run is judged on, keyed as its records are (predicted,
 *  overall; comfort, mastery): its own where its file has one, else MDP's default. */
function scaleFor(run, name) {
  const own = (name && run.personas[name] && run.personas[name].scale) || {};
  return Object.fromEntries(MEASURE_KEYS[run.kind].map(([m, key]) => [key, own[m] ? own[m].map((a) => ({ ...a })) : scaleOf(m, run.lang)]));
}
/** The measures a persona of a run judges on its own scale ([] = MDP's defaults). */
const ownScales = (run, name) => Object.keys((name && run.personas[name] && run.personas[name].scale) || {});
/** Where each scale of `scaleFor` comes from, for the reader. */
function scaleFromOf(run, name) {
  const own = new Set(ownScales(run, name));
  return Object.fromEntries(MEASURE_KEYS[run.kind].map(([m, key]) => [key, own.has(m) ? 'the persona file' : 'MDP\'s default']));
}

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
 * recorded — `carried` — and only the others are read again). `scales` = the personas'
 * own scales ({name: {satisfaction | comfort | mastery: [{value, words}]}}, from their
 * files) — kept in the run, so its numbers keep their meaning when a file changes later.
 * `controls` (onlyChanged; default 2): that many unchanged slides are read again like the
 * others, to show how much a prediction moves when nothing changed (`metrics.drift`).
 */
function newRun({ kind, deck, text, planView, personas, slides, by, job, lang, onlyChanged, previous, scales, controls, now = new Date() }) {
  if (!KINDS.includes(kind)) throw new Error('kind must be "audience" or "presenter".');
  const targets = targetsOf(kind, planView, { personas, slides });
  if (!targets.length) {
    throw new Error(kind === 'audience'
      ? 'No slide of this deck is planned for these audience personas. Say whom the deck is for first (set_slide_plan: @audience on the meta page), or name personas it has.'
      : 'No slide of this deck has a presenter persona. Name one first (set_slide_plan: @presenter-persona on the meta page).');
  }
  const blocks = splitBlocks(norm(text));
  const names = [...new Set(targets.flatMap((t) => (kind === 'audience' ? t.audience.map((a) => a.name) : [t.presenter.name])))];
  const own = (n) => {
    const key = scales && Object.keys(scales).find((k) => lc(k) === lc(n));
    const s = key ? scales[key] : null;
    const keep = Object.fromEntries(MEASURE_KEYS[kind].map(([m]) => m).filter((m) => s && Array.isArray(s[m]) && s[m].length >= 2).map((m) => [m, s[m].map((a) => ({ value: a.value, words: a.words }))]));
    return Object.keys(keep).length ? { scale: keep } : {};
  };
  const run = {
    id: `${kind === 'audience' ? 'ac' : 'pc'}-${stamp(now)}-${rand()}`,
    kind, at: now.toISOString(), deck, by: by || 'ai', ...(job ? { job: String(job) } : {}),
    lang: lang === 'en' ? 'en' : 'ja',
    hv: HASH_VERSION,
    status: 'running',
    ...(onlyChanged ? { onlyChanged: true } : {}),
    targets,
    personas: Object.fromEntries(names.map((n) => [n, { status: 'pending', slides: [], overall: null, ...own(n) }])),
    ...(kind === 'presenter' ? { understood: {} } : {}),
  };
  run.deckHash = deckHashOf(run, text);
  const hash = slideHashOf(run);
  for (const t of targets) t.h = hash(blocks[t.slide]);
  if (onlyChanged && previous && previous.kind === kind) {
    const n = controls == null || controls === '' ? 2 : Math.max(0, Math.min(5, Math.round(Number(controls)) || 0));
    carryOver(run, previous, blocks, n);
  }
  for (const n of names) if (!plannedFor(run, n).some((t) => !t.carried)) run.personas[n].status = 'done';
  run.status = names.every((n) => run.personas[n].status === 'done') ? 'done' : 'running';
  return run;
}

/** `k` of `n` positions spread over the list (the first, the middle, the last …). */
function spread(n, k) {
  const out = new Set();
  if (n <= 0 || k <= 0) return out;
  const m = Math.min(n, k);
  for (let i = 0; i < m; i++) out.add(Math.min(n - 1, Math.floor(((i + 0.5) * n) / m)));
  return out;
}

// A slide unchanged since `previous` keeps that run's records (marked `carried`) — as the
// previous run's own hash sees it (a run before hash version 2 counted its notes too).
// `controls` of them are read again instead (`t.control` = what `previous` said there).
function carryOver(run, previous, blocks, controls = 0) {
  const facts = review.slideFacts(blocks);
  const prevHash = slideHashOf(previous);
  const prevNow = new Map(); // current slide → the previous run's target
  for (const t of previous.targets || []) {
    const l = review.locate({ slide: t.slide, id: t.id, heading: t.heading }, facts);
    if (l.slide && l.sure) prevNow.set(l.slide, t);
  }
  const unchanged = [];
  for (const t of run.targets) {
    const old = prevNow.get(t.slide);
    if (!old || old.h !== prevHash(blocks[t.slide])) continue;
    let all = true;
    const copies = [];
    for (const name of run.kind === 'audience' ? t.audience.map((a) => a.name) : [t.presenter.name]) {
      const prevName = Object.keys(previous.personas || {}).find((n) => lc(n) === lc(name));
      const rec = prevName && previous.personas[prevName].slides.find((s) => s.slide === old.slide && !s.unplanned);
      if (!rec) { all = false; break; }
      copies.push([name, rec]);
    }
    if (all) unchanged.push([t, copies]);
  }
  const picked = spread(unchanged.length, controls);
  unchanged.forEach(([t, copies], i) => {
    if (picked.has(i)) {
      t.control = Object.fromEntries(copies.map(([name, rec]) => [name, run.kind === 'audience'
        ? { predicted: rec.predicted }
        : { comfort: rec.comfort, mastery: rec.mastery }]));
      return;
    }
    t.carried = true;
    for (const [name, rec] of copies) run.personas[name].slides.push({ ...rec, slide: t.slide, carried: true });
  });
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
  const drift = driftOf(run);
  if (drift) out.drift = drift;
  return out;
}

/** The control slides of an `onlyChanged` run — unchanged slides read again — against what
 *  the previous run said there: how far a prediction moves when nothing changed (the
 *  reading's own noise). A difference between two runs smaller than this says nothing.
 *  null when the run has no control slide. */
function driftOf(run) {
  const slides = run.targets.filter((t) => t.control).map((t) => t.slide);
  if (!slides.length) return null;
  const items = [];
  for (const t of run.targets) {
    if (!t.control) continue;
    for (const [name, before] of Object.entries(t.control)) {
      const n = namesOf(run).find((x) => lc(x) === lc(name));
      const rec = n && run.personas[n].slides.find((s) => s.slide === t.slide && !s.unplanned && !s.carried);
      if (!rec) continue;
      items.push(run.kind === 'audience'
        ? { slide: t.slide, name: n, before: before.predicted, after: rec.predicted, diff: Math.abs(rec.predicted - before.predicted) }
        : { slide: t.slide, name: n, before: before.comfort, after: rec.comfort, diff: Math.abs(rec.comfort - before.comfort), masteryBefore: before.mastery, masteryAfter: rec.mastery });
    }
  }
  return {
    slides, cells: items.length,
    ...(items.length ? { mean: Math.round((items.reduce((a, x) => a + x.diff, 0) / items.length) * 10) / 10, max: Math.max(...items.map((x) => x.diff)) } : {}),
    items,
  };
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
  const hash = slideHashOf(run);
  const located = run.targets.map((t) => {
    const now = where.get(t.slide);
    return { slide: t.slide, now: now || null, changed: now ? hash(blocks[now]) !== t.h : true };
  });
  const missing = {};
  for (const n of namesOf(run)) { const m = missingFor(run, n); if (m.length) missing[n] = m; }
  return {
    ...run,
    metrics: metrics(run),
    // the scale each persona was judged on (its own, or MDP's default) — for the person
    scales: Object.fromEntries(namesOf(run).map((n) => [n, { ...scaleFor(run, n), own: ownScales(run, n) }])),
    located,
    stale: deckHashOf(run, text) !== run.deckHash,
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
  const hash = slideHashOf(run);
  const out = [];
  for (const name of namesOf(run)) {
    for (const s of run.personas[name].slides) {
      if (!s.remarks || !s.remarks.length) continue;
      const t = s.unplanned ? null : run.targets.find((x) => x.slide === s.slide);
      let now = null;
      let changed = false;
      if (t) {
        now = where.get(t.slide) || null;
        changed = now ? hash(blocks[now]) !== t.h : true;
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
    metrics: { cells: m.cells || 0, planned: m.planned, ...(m.cells ? { met: m.met, metShare: m.metShare, weightedMet: m.weightedMet, meanShortfall: m.meanShortfall, mean: m.mean } : {}), ...(run.kind === 'presenter' ? { mastery: m.mastery, briefing: m.briefing, ...(m.prepMinutes != null ? { prepMinutes: m.prepMinutes } : {}) } : {}), ...(m.drift && m.drift.cells ? { drift: { mean: m.drift.mean, max: m.drift.max, cells: m.drift.cells } } : {}) },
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
    '2. Read the deck IN ORDER, two or three slides at a time (read_deck {path, slides: [1, 2, 3], view: "audience"}: the slide and its script as the audience meets them — view: "audience" leaves out what only the presenter has: the notes, the time budget, the ids, the deck\'s plan and its story marks), WITHOUT looking ahead — the persona does not know what comes next. The script (@script) is what they hear; the slide is what they see; render_slide_image when the look matters (a figure, a formula, a crowded slide). Keep what was said before as they would — and lose what they would lose (their file says how much they keep). Read nothing else about the deck: no earlier check, no review, no notes.',
    '3. For each slide planned for this persona (`yourSlides`), record:',
    '   - predicted: 0–100 on `scale.predicted` — how satisfied the persona is when the slide ends. The scales are the persona\'s own when their file defines them (`scaleFrom` says); judge by their words.',
    '   - line: what they would say or think, in their own voice, ONE short sentence (about 40 full-width characters at most) — the gist of the opinion; the person sees it first.',
    '   - opinion: the opinion in full (Markdown; formulas in TeX as \\(…\\), never Unicode): what worked for them, where they lost track and why, what they did not believe.',
    '   - tags: a few words (lost, too fast, bored, got it, convinced, surprised …) in the persona\'s language.',
    '   - suggestion: what would raise THIS persona\'s satisfaction on this slide (short; optional).',
    '   - remarks (optional, at most 2–3 on a slide): what the persona says AT a place of the slide — pinned there on the person\'s preview: [{kind, target, quote, line, detail}]. kind: question (what they would ask there) | stuck (where they lose track) | comment | praise (what worked for them). target = WHERE, as get_focus_targets {path, slide} names it (a #name first, else 「the words as shown」, item:…, cell:…, math:N, fig:…); quote = the words there as shown; line = their voice, one short sentence; detail = more (Markdown; formulas as \\(…\\)). Where the persona was least satisfied first; none where nothing stands out.',
    '   Predict what the persona would feel, nothing else: you are not told what the deck aims at for them (MDP compares your numbers with its targets afterwards).',
    '4. record_persona_check {path, run, persona, slides: [...]} every two to four slides (the person watches the results arrive), and at the end with overall {retelling, predicted, line} and done: true. Write the retelling first — three sentences: what this persona would tell a friend the talk was about. Then overall.predicted, 0–100 on `scale.overall`: the persona\'s satisfaction with the talk as a whole — the overall judgement of the picture the slides built in their head (the retelling: is it connected, is it right, does the main point stand out) and of how clear and considerate the slides\' expression was. It is NOT the mean of your slide numbers; judge it from the retelling and the talk as a whole. line = what they say about the whole talk, one short sentence.',
    'Write line, opinion, tags and retelling in the language of the persona file.',
  ],
  presenter: [
    'You check this deck FOR ITS PRESENTER — their persona file says who they are: how they speak, what they know well and what they do not, what they care about, what they avoid, how much time they have to prepare. For each slide judge whether they can give it comfortably and within their skill, and prepare what they need — above all where the slide goes beyond what they know.',
    '1. get_persona {file} — read the whole file.',
    '2. Read the deck in order with its script (read_deck; get_narration has the lines as spoken). The folder\'s skills and paradigms (bootstrap lists them) and the story (get_story) say why each slide is there.',
    '3. For each slide planned for this presenter (`yourSlides`), record:',
    '   - comfort 0–100 on `scale.comfort`: can they give it in their own words and style?',
    '   - mastery 0–100 on `scale.mastery`: can they answer the questions it invites? (The scales are the persona\'s own when their file defines them; judge by their words.)',
    '   - line: what the presenter would say about giving this slide, in their voice, ONE short sentence (about 40 full-width characters at most).',
    '   - toLearn: what THEY must understand before giving it — only what their file says they do not know well, or what the slide goes beyond: [{topic, explain, source?}]; explain = a short explanation written for them, at their level (Markdown; formulas as \\(…\\)); source = where to read more (a book\'s section, a paper, an earlier lecture). Nothing they already know.',
    '   - questions: what the audience is likely to ask here, each with a good answer: [{q, a}] (one to three; none when nothing is likely).',
    '   - scriptFit: lines of the script that are hard for THIS presenter to say — not their way of speaking, hard to pronounce, a claim they could not defend: [{line (quoted), why, rewrite}].',
    '   - remarks (optional, at most 2–3 on a slide): what the presenter says AT a place of the slide — pinned there on their preview: [{kind, target, quote, line, detail}]. kind: question (one the audience may ask there that they cannot answer yet) | hard (hard to say or explain) | unsure (not sure it is right) | comment. target = WHERE, as get_focus_targets {path, slide} names it (a #name first, else 「the words as shown」, item:…, cell:…, math:N, fig:…); quote = the words there; line = their voice, one short sentence; detail = more (Markdown; formulas as \\(…\\)). Where they are least ready first.',
    '4. record_persona_check {path, run, persona, slides: [...]} every few slides; at the end overall {comfort, mastery, line, prepMinutes (the preparation they need, in minutes), summary (what to prepare first)} and done: true.',
    'Do not change the deck — the presenter decides. Write in the language of the persona file.',
  ],
};

/** What start_persona_check / get_persona_checks give the AI for one persona of a run.
 *  No targets (2026-12-23): a reader told what a slide aims at for them may lean toward
 *  it — MDP compares the numbers with the targets afterwards. The control slides of an
 *  `onlyChanged` run are among `yourSlides` like any other. */
function forPersona(run, name) {
  const mine = plannedFor(run, name);
  const got = new Set(run.personas[name].slides.filter((s) => !s.unplanned && !s.carried).map((s) => s.slide));
  const own = ownScales(run, name);
  return {
    persona: name,
    status: run.personas[name].status,
    yourSlides: mine.filter((t) => !t.carried).map((t) => ({ slide: t.slide, ...(t.page ? { page: t.page } : {}), heading: t.heading, ...(got.has(t.slide) ? { recorded: true } : {}) })),
    ...(mine.some((t) => t.carried) ? { carried: mine.filter((t) => t.carried).map((t) => t.slide) } : {}),
    ...(own.length ? { scale: scaleFor(run, name), scaleFrom: scaleFromOf(run, name) } : {}),
  };
}
/** The procedure and the scale — the persona's own when `name` is given and its file
 *  defines one, else MDP's default. */
function instructionsOf(run, name) {
  const n = name ? namesOf(run).find((x) => lc(x) === lc(name)) : null;
  return {
    procedure: PROCEDURE[run.kind].join('\n'),
    scale: scaleFor(run, n),
    ...(n && ownScales(run, n).length ? { scaleFrom: scaleFromOf(run, n) } : {}),
  };
}

module.exports = {
  KINDS, KEEP, LINE_MAX, SCALES, scaleOf, scaleFor, ownScales, REMARK_KINDS, REMARKS_MAX, remarksNow,
  slideFilter, targetsOf, newRun, record, missingFor, metrics, driftOf, briefingKeys, view, summary,
  checksOf, findRun, putRun, forPersona, instructionsOf,
  deckHash, blockHash, audienceHash, slideHashOf, HASH_VERSION, lineWidth,
};

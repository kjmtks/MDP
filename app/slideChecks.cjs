'use strict';
// SLIDE CHECKS — do the slides carry the story? (2026-12-20; the author's flow:
// 「知識グラフの作り込み(MCP経由でAIを適宜使いながら)→今回のスライドで採用するストーリーの経路や
// 関連を経路を引く(MCPも)→スライド作成(MCP経由でAIが。あるいは、作られたスライドがストーリーを
// 満たすか？をチェック)→試行錯誤(ペルソナ、ストラテジーも活用しつつ)を流れとしたい。」)
// The third of the three checks of that flow: ① the knowledge check (is the graph right and
// whole? app/knowledgeChecks.cjs) ② the story check (does the route hold for its audience?
// app/storyChecks.cjs) ③ this one.
//
// An AI reads each beat's slides against what the beat says — the knowledge it visits, the
// audience's question, the device, the insight, the link — and records per beat whether the
// slides carry it (met / partly / unmet), what is missing, what the slides do that the beat
// does not say (drift) and what to change. MDP counts. A beat that has no slide yet
// (a skeleton) is recorded as unmet by MDP itself.
//
// Pure: a run lives in the deck's records (`ai` → `checks.slides`, newest first); the service
// (app/aiService.cjs, area `slideChecks`) reads and writes them, the MCP tools are
// start_slide_check / record_slide_check / get_slide_checks (app/storyTools.cjs).

const story = require('./story.cjs');
const { deckHash, blockHash, lineWidth, LINE_MAX } = require('./personaChecks.cjs');

const KEEP = 8;                                  // runs kept per deck, newest first
const VERDICTS = ['met', 'partly', 'unmet'];
const VERDICT_ALIAS = {
  ok: 'met', yes: 'met', full: 'met', fully: 'met', carried: 'met', pass: 'met', passed: 'met',
  part: 'partly', partial: 'partly', partially: 'partly', some: 'partly',
  no: 'unmet', not: 'unmet', none: 'unmet', missing: 'unmet', fail: 'unmet', failed: 'unmet', 'not met': 'unmet',
};
/** What a beat promises, in the order a reader meets it. */
const ASPECTS = ['knowledge', 'question', 'device', 'insight', 'link'];
const LIST_MAX = { missing: 12, drift: 8 };

const norm = (t) => String(t == null ? '' : t).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const r3 = (x) => Math.round(x * 1000) / 1000;
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();

/** The text a beat's check depends on: its slides as written (its own mark included). */
function beatHash(model, b) {
  return blockHash(b.slides.map((s) => (model.blocks[s] ? model.blocks[s].text : '')).join('\n---\n'));
}
const lastOf = (b) => b.slides[b.slides.length - 1] || b.slide;

/** Which beats `want` names: ids, numbers, "2-5, 7" (default: all). */
function pickBeats(beats, want) {
  if (want == null || want === '' || (Array.isArray(want) && !want.length)) return beats;
  const items = Array.isArray(want) ? want : String(want).split(/[,、，\s]+/).filter(Boolean);
  const picked = new Set();
  for (const it of items) {
    const s = String(it).trim();
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(s);
    if (range) { for (let k = Number(range[1]); k <= Number(range[2]); k++) { const b = beats.find((x) => x.n === k); if (b) picked.add(b); } continue; }
    const b = /^\d+$/.test(s) ? beats.find((x) => x.n === Number(s)) : beats.find((x) => x.id === s.replace(/^#/, ''));
    if (!b) throw new Error(`No beat "${s}" in this deck's story (beats are named by id or number).`);
    picked.add(b);
  }
  return beats.filter((b) => picked.has(b));
}

/** A skeleton beat's record: MDP writes it (there is nothing to read). */
const skeletonRecord = (lang) => ({ verdict: 'unmet', line: lang === 'en' ? 'No slides yet.' : 'まだスライドがない．', missing: ['slides'], auto: true });

// ---- a new run ---------------------------------------------------------------------------------
/**
 * A run of the slide check, before anything is recorded. Every beat of the route is in it;
 * `beats` = which to read now (default all) — the others keep what the deck's newest slide
 * check (`previous`) recorded when their slides have not changed since (`carried`), else they
 * are `skipped` (not checked). `onlyChanged`: of those to read, a beat whose slides have not
 * changed since keeps its record too. A run thus always says where every beat stands.
 */
function newRun({ deck, text, beats, by, job, lang, onlyChanged, previous, now = new Date() }) {
  const model = story.parseDeckStory(norm(text));
  if (!model.beats.length) {
    throw new Error('This deck has no story yet: no @beat marks the route. Draw the route first (patch_story addBeat — a beat without slides gets an empty slide to fill), then check the slides against it (start_slide_check).');
  }
  const chosen = new Set(pickBeats(model.beats, beats));
  const L = lang === 'en' || lang === 'ja' ? lang : model.lang;
  const targets = model.beats.map((b) => ({
    id: b.id, n: b.n, title: b.title, ...(b.explicitId ? { explicitId: true } : {}),
    from: b.slide, to: lastOf(b), h: beatHash(model, b),
    ...(b.slides.every((s) => story.isSkeleton(model.blocks[s].text)) ? { skeleton: true } : {}),
    ...(chosen.has(b) ? {} : { notAsked: true }),
  }));
  const run = {
    id: `slc-${stamp(now)}-${rand()}`, kind: 'slides', at: now.toISOString(), deck, by: by || 'ai',
    ...(job ? { job: String(job) } : {}), lang: L === 'en' ? 'en' : 'ja',
    deckHash: deckHash(text), status: 'running', ...(onlyChanged ? { onlyChanged: true } : {}),
    ...(chosen.size < model.beats.length ? { subset: true } : {}),
    beats: targets, records: {}, overall: null,
  };
  const prev = previous && previous.kind === 'slides' ? previous : null;
  for (const t of targets) {
    const asked = !t.notAsked;
    delete t.notAsked;
    if (t.skeleton) { run.records[t.id] = skeletonRecord(run.lang); continue; }   // MDP reads it
    if (asked && !onlyChanged) continue;                                         // to read
    const old = prev && (prev.beats || []).find((x) => x.id === t.id || (!x.explicitId && !t.explicitId && x.title === t.title));
    const rec = old && prev.records && prev.records[old.id];
    if (old && rec && old.h === t.h && !rec.auto) { run.records[t.id] = { ...rec, carried: true }; t.carried = true; }
    else if (!asked) t.skipped = true;
  }
  if (complete(run)) run.status = 'done';
  return run;
}
/** Every beat to read has its record (a skipped one is not to read). */
const complete = (run) => run.beats.every((t) => t.skipped || run.records[t.id]);

// ---- recording -----------------------------------------------------------------------------------
function verdictOf(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (VERDICTS.includes(s)) return s;
  if (VERDICT_ALIAS[s]) return VERDICT_ALIAS[s];
  return null;
}
const strList = (v, max) => (v == null ? [] : (Array.isArray(v) ? v : [v])).map(oneLine).filter(Boolean).slice(0, max);

/**
 * One batch of results: `beats` = [{beat (id or number), verdict, line, missing, drift,
 * suggestion}], `overall` {line}, `done`. A beat recorded again replaces its record.
 */
function record(run, input) {
  const errors = [];
  const warnings = [];
  let recorded = 0;
  for (const e of Array.isArray(input.beats) ? input.beats : input.beats ? [input.beats] : []) {
    if (!e || typeof e !== 'object') { errors.push('an entry is not an object'); continue; }
    const key = e.beat != null ? e.beat : e.id;
    const t = typeof key === 'number' || /^\d+$/.test(String(key)) ? run.beats.find((x) => x.n === Number(key)) : run.beats.find((x) => x.id === String(key || '').replace(/^#/, ''));
    if (!t) { errors.push(`beat "${key}" is not one this check reads (${run.beats.map((x) => x.id).join(', ')})`); continue; }
    if (t.skeleton) { warnings.push(`beat "${t.id}" has no slides yet — MDP recorded it as unmet`); continue; }
    delete t.skipped;
    const verdict = verdictOf(e.verdict);
    if (!verdict) { errors.push(`beat "${t.id}": verdict is met, partly or unmet — not "${e.verdict}"`); continue; }
    const line = oneLine(e.line);
    if (!line) { errors.push(`beat "${t.id}": give a line (one short sentence, the gist)`); continue; }
    if (lineWidth(line) > LINE_MAX * 1.5) warnings.push(`beat "${t.id}": the line is long (${Math.round(lineWidth(line))} wide; about ${LINE_MAX} is meant) — kept`);
    const missing = strList(e.missing, LIST_MAX.missing);
    const drift = strList(e.drift, LIST_MAX.drift);
    if (verdict !== 'met' && !missing.length && !drift.length) warnings.push(`beat "${t.id}": ${verdict} without "missing" or "drift" — say what is not carried`);
    const suggestion = String(e.suggestion == null ? '' : e.suggestion).trim();
    run.records[t.id] = { verdict, line, ...(missing.length ? { missing } : {}), ...(drift.length ? { drift } : {}), ...(suggestion ? { suggestion } : {}) };
    delete t.carried;
    recorded++;
  }
  if (input.overall != null) {
    const o = typeof input.overall === 'string' ? { line: input.overall } : input.overall;
    const line = oneLine(o && o.line);
    if (line) run.overall = { line, ...(o.summary ? { summary: String(o.summary).trim() } : {}) };
    else warnings.push('overall without a line — not kept');
  }
  const missingBeats = run.beats.filter((t) => !t.skipped && !run.records[t.id]).map((t) => t.id);
  if (input.done) {
    if (missingBeats.length) warnings.push(`done, but beat(s) ${missingBeats.join(', ')} were not recorded`);
    if (!run.overall) warnings.push('done without "overall"');
    run.status = 'done';
  } else if (!missingBeats.length && run.overall) run.status = 'done';
  run.updatedAt = new Date().toISOString();
  return { recorded, ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), missing: missingBeats, runStatus: run.status };
}

// ---- numbers --------------------------------------------------------------------------------------
function metrics(run) {
  const per = run.beats.map((t) => {
    const r = run.records[t.id];
    return { id: t.id, n: t.n, title: t.title, verdict: r ? r.verdict : null, ...(r && r.carried ? { carried: true } : {}), ...(r && r.auto ? { auto: true } : {}), ...(t.skipped && !r ? { skipped: true } : {}) };
  });
  const recorded = per.filter((p) => p.verdict).length;
  const count = (v) => per.filter((p) => p.verdict === v).length;
  const met = count('met');
  return {
    beats: per.length, recorded, met, partly: count('partly'), unmet: count('unmet'), short: count('partly') + count('unmet'),
    skeletons: run.beats.filter((t) => t.skeleton).length, skipped: per.filter((p) => p.skipped).length,
    ...(recorded ? { metShare: r3(met / per.length) } : {}),
    perBeat: per,
  };
}

/** The run against the deck as it is now: where each beat is (`located`: now = its id now or
 *  null when gone; changed = its slides changed since), `stale` (the deck changed),
 *  `unchecked` = the beats of the route now that no record of this run covers (skipped, or
 *  added since). */
function view(run, text) {
  const model = story.parseDeckStory(norm(text));
  const located = run.beats.map((t) => {
    const b = model.beats.find((x) => x.id === t.id && (t.explicitId || x.title === t.title))
      || model.beats.find((x) => !x.explicitId && !t.explicitId && x.title === t.title);
    if (!b) return { id: t.id, now: null, changed: true };
    return { id: t.id, now: b.id, n: b.n, from: b.slide, to: lastOf(b), changed: beatHash(model, b) !== t.h };
  });
  const missing = run.beats.filter((t) => !t.skipped && !run.records[t.id]).map((t) => t.id);
  const covered = new Set(located.filter((l, i) => l.now && run.records[run.beats[i].id]).map((l) => l.now));
  const unchecked = model.beats.filter((b) => !covered.has(b.id)).map((b) => b.id);
  return {
    ...run,
    metrics: metrics(run),
    located,
    stale: deckHash(text) !== run.deckHash,
    changedBeats: located.filter((l) => l.changed).map((l) => l.id),
    unchecked,
    ...(missing.length ? { missing } : {}),
  };
}

function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: 'slides', at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    status: run.status, ...(run.onlyChanged ? { onlyChanged: true } : {}),
    metrics: { beats: m.beats, recorded: m.recorded, met: m.met, partly: m.partly, unmet: m.unmet, short: m.short, ...(m.skipped ? { skipped: m.skipped } : {}), ...(m.metShare != null ? { metShare: m.metShare } : {}) },
    ...(run.overall ? { overall: run.overall.line } : {}),
  };
}

// ---- the records ------------------------------------------------------------------------------------
function runsOf(ai) {
  const c = ai && ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  return Array.isArray(c.slides) ? c.slides : [];
}
function findRun(ai, id) { return runsOf(ai).find((r) => r.id === id) || null; }
/** Put a run first (replacing the one of the same id), the oldest dropped; every other
 *  kind of check in the record kept. */
function putRun(ai, run) {
  const c = ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  ai.checks = { ...c, slides: [run, ...runsOf(ai).filter((r) => r.id !== run.id)].slice(0, KEEP) };
  return ai;
}
function removeRun(ai, id) {
  const before = runsOf(ai);
  const next = before.filter((r) => r.id !== id);
  ai.checks = { ...(ai.checks && typeof ai.checks === 'object' ? ai.checks : {}), slides: next };
  return next.length < before.length;
}

// ---- what the AI is told ------------------------------------------------------------------------------
const PROCEDURE = [
  'You check whether this deck\'s SLIDES carry its STORY. The story is the route the deck takes through its knowledge graphs: on the meta page the story sheet (@story — its goals, and what is assumed known), on the slides the beats (@beat — the knowledge each visits, the audience\'s question it picks up, the device it uses, the insight the audience should reach, and its link: the question it leaves). A beat runs from its slide to the slide before the next beat.',
  '1. get_story {path} — the sheet and every beat with its slides and fields; get_knowledge {path} — what the nodes the beats visit mean (their summary and content).',
  '2. For each beat of `beats` to read (the ones marked `skeleton` have no slides yet — MDP has recorded them; `carried` ones keep the last check\'s record; `skipped` ones were not asked for), read its slides as the audience meets them: read_deck {path, slides: [from … to], story: false} (the story\'s marks left out — get_story gave the beat), get_narration for the lines as spoken, render_slide_image when a figure or the layout matters. Judge as its audience would, from what is on the screen and said in the script:',
  '   - knowledge: is each node it visits taught or used there as the beat says? (a node the sheet assumes known may only be recalled)',
  '   - question: do the slides pick up the question the beat names — raised before it is answered?',
  '   - device: is the example, figure, table or prediction it names there?',
  '   - insight: can the audience reach the insight from what is shown and said — is it stated where it lands?',
  '   - link: does the beat end on the question its link names, leading into the next beat?',
  '3. Record per beat: verdict met (everything the beat says is carried) | partly (some of it) | unmet (the slides do something else); line = ONE short sentence, the gist (about 40 full-width characters); missing = what is not carried, each starting with knowledge:#id, question, device, insight or link (a few words after a colon when they help: "insight: the sign of the error is never said"); drift = what the slides do that the beat does not say (another question, knowledge off the route) — the person decides whether the story or the slides change; suggestion = what to change, the slides or the beat (Markdown; formulas as \\(…\\), never Unicode).',
  '4. record_slide_check {path, run, beats: [...]} every few beats (the person watches the results arrive), and at the end overall {line: one sentence on how well the slides carry the story} with done: true.',
  'Do not change the deck or its story — the person (or the next step of a strategy) decides. Write in the language of the deck.',
];
function instructionsOf(run) {
  return {
    procedure: PROCEDURE.join('\n'),
    beats: run.beats.map((t) => ({ beat: t.id, n: t.n, title: t.title, slides: t.from === t.to ? [t.from] : [t.from, t.to], ...(t.skeleton ? { skeleton: true } : {}), ...(t.carried ? { carried: true } : {}), ...(t.skipped ? { skipped: 'not asked this time' } : {}), ...(run.records[t.id] && !t.carried && !t.skeleton ? { recorded: true } : {}) })),
  };
}

module.exports = {
  KEEP, VERDICTS, ASPECTS, newRun, record, metrics, view, summary, runsOf, findRun, putRun, removeRun,
  instructionsOf, pickBeats, beatHash,
};

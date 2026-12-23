'use strict';
// STORY CHECKS — does the story hold for its audience? (2026-12-20; the author:
// 「先に、知識グラフとストーリーのチェックを実装しよう」 — the second of the three checks along
// the flow 知識グラフ → 道筋 → スライド: ① the knowledge check (app/knowledgeChecks.cjs),
// ② this one, ③ the slide check (do the slides carry the story? app/slideChecks.cjs)).
//
// An AI reads the deck's STORY — the sheet (the goals, what is assumed known, and whatever
// else the author writes there) and the route of beats (the knowledge each visits, the
// audience's question, the device, the insight, the link) — as its audience would, beat by
// beat, WITHOUT the slides, and records per beat whether it holds (sound | weak | broken)
// with the issues and what to change, the same for the sheet, and an overall line with the
// story retold in three sentences. MDP counts. A story can be checked before any slide is
// made — that is the point: the route is mended while it is cheap.
//
// Pure: a run lives in the deck's records (`ai` → `checks.story`, newest first); the service
// (app/aiService.cjs, area `storyChecks`) reads and writes them, the MCP tools are
// start_story_check / record_story_check / get_story_checks (app/storyTools.cjs).

const story = require('./story.cjs');
const { deckHash, lineWidth, LINE_MAX } = require('./personaChecks.cjs');
const { pickBeats } = require('./slideChecks.cjs');

const KEEP = 8;                                  // runs kept per deck, newest first
const VERDICTS = ['sound', 'weak', 'broken'];
const VERDICT_ALIAS = {
  ok: 'sound', good: 'sound', fine: 'sound', holds: 'sound', yes: 'sound', pass: 'sound', passed: 'sound', strong: 'sound', met: 'sound', solid: 'sound',
  partly: 'weak', partial: 'weak', thin: 'weak', shaky: 'weak', some: 'weak', soft: 'weak', fragile: 'weak', minor: 'weak',
  no: 'broken', break: 'broken', breaks: 'broken', fails: 'broken', fail: 'broken', failed: 'broken', gap: 'broken', unmet: 'broken', missing: 'broken', major: 'broken',
};
/** What a beat is judged on, in the order the audience meets it; the sheet's own. */
const ASPECTS = ['chain', 'question', 'knowledge', 'device', 'insight', 'link', 'order', 'time'];
const SHEET_ASPECTS = ['goal', 'assumed', 'conclusion', 'punchline', 'scene'];
const ISSUES_MAX = 10;

const norm = (t) => String(t == null ? '' : t).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const r3 = (x) => Math.round(x * 1000) / 1000;
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- what a check depends on: the story's marks, never the slides --------------------------
const markOf = (model, x) => (x ? model.text.slice(x.start, x.end) : '');
/** All the story's marks: the graphs named, the sheet, every beat and branch. */
function storyHash(model) {
  return deckHash(JSON.stringify([
    model.knowledge ? model.knowledge.paths : [],
    markOf(model, model.sheet),
    model.beats.map((b) => markOf(model, b)),
    model.branches.map((x) => markOf(model, x)),
  ]));
}
/** A beat's judgement depends on its own mark and on its neighbours' (the chain from the
 *  previous beat's link, the link into the next beat's question). */
function beatHash(model, i) {
  const b = model.beats;
  return deckHash([b[i - 1], b[i], b[i + 1]].map((x) => markOf(model, x)).join('\n|\n'));
}
const sheetHash = (model) => deckHash(markOf(model, model.sheet));

// ---- a new run ----------------------------------------------------------------------------------
/**
 * A run of the story check, before anything is recorded. Every beat of the route is in it;
 * `beats` = which to read now (default: all, and the sheet with them) — the others keep what
 * the deck's newest story check (`previous`) recorded when their mark and neighbours have not
 * changed since (`carried`), else they are `skipped`. `onlyChanged`: of those to read, an
 * unchanged beat keeps its record too; the sheet is carried only when nothing changed.
 */
function newRun({ deck, text, beats, by, job, lang, onlyChanged, previous, now = new Date() }) {
  const model = story.parseDeckStory(norm(text));
  if (!model.beats.length && !model.sheet) {
    throw new Error('This deck has no story yet: no story sheet (@story) and no beat (@beat). Write the sheet and draw the route first (patch_story setSheet / addBeat — a beat without slides gets an empty slide), then check it.');
  }
  const subset = !(beats == null || beats === '' || (Array.isArray(beats) && !beats.length));
  const chosen = new Set(pickBeats(model.beats, beats));
  const L = lang === 'en' || lang === 'ja' ? lang : model.lang;
  const targets = model.beats.map((b, i) => ({ id: b.id, n: b.n, title: b.title, ...(b.explicitId ? { explicitId: true } : {}), h: beatHash(model, i), ...(chosen.has(b) ? {} : { notAsked: true }) }));
  const withSheet = !!model.sheet;
  const run = {
    id: `stc-${stamp(now)}-${rand()}`, kind: 'story', at: now.toISOString(), deck, by: by || 'ai',
    ...(job ? { job: String(job) } : {}), lang: L === 'en' ? 'en' : 'ja',
    deckHash: deckHash(text), storyHash: storyHash(model), ...(withSheet ? { sheetHash: sheetHash(model) } : {}),
    status: 'running', ...(onlyChanged ? { onlyChanged: true } : {}), ...(subset ? { subset: true } : {}),
    beats: targets, records: {}, sheet: null, withSheet, overall: null,
  };
  const prev = previous && previous.kind === 'story' ? previous : null;
  for (const t of targets) {
    const asked = !t.notAsked;
    delete t.notAsked;
    if (asked && !onlyChanged) continue;                                         // to read
    const old = prev && (prev.beats || []).find((x) => x.id === t.id || (!x.explicitId && !t.explicitId && x.title === t.title));
    const rec = old && prev.records && prev.records[old.id];
    if (old && rec && old.h === t.h) { run.records[t.id] = { ...rec, carried: true }; t.carried = true; }
    else if (!asked) t.skipped = true;
  }
  // the sheet is judged against the whole route: carried only when nothing in the story changed
  if (withSheet && (subset || onlyChanged)) {
    if (prev && prev.sheet && prev.storyHash === run.storyHash) run.sheet = { ...prev.sheet, carried: true };
    else if (subset) run.sheetSkipped = true;
  }
  if (complete(run)) { run.status = 'done'; if (prev && prev.overall && prev.storyHash === run.storyHash) run.overall = { ...prev.overall, carried: true }; }
  return run;
}
/** Every beat to read has its record, and the sheet when it is to be judged. */
const complete = (run) => run.beats.every((t) => t.skipped || run.records[t.id]) && (!run.withSheet || run.sheetSkipped || !!run.sheet);

// ---- recording ------------------------------------------------------------------------------------
function verdictOf(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (VERDICTS.includes(s)) return s;
  return VERDICT_ALIAS[s] && VERDICTS.includes(VERDICT_ALIAS[s]) ? VERDICT_ALIAS[s] : null;
}
const strList = (v, max) => (v == null ? [] : (Array.isArray(v) ? v : [v])).map(oneLine).filter(Boolean).slice(0, max);

/** One judgement (a beat's or the sheet's) made regular: {rec} or {error}; `warnings` added. */
function judgement(e, what, warnings) {
  const verdict = verdictOf(e.verdict);
  if (!verdict) return { error: `${what}: verdict is sound, weak or broken — not "${e.verdict}"` };
  const line = oneLine(e.line);
  if (!line) return { error: `${what}: give a line (one short sentence, the gist)` };
  if (lineWidth(line) > LINE_MAX * 1.5) warnings.push(`${what}: the line is long (${Math.round(lineWidth(line))} wide; about ${LINE_MAX} is meant) — kept`);
  const issues = strList(e.issues != null ? e.issues : e.missing, ISSUES_MAX);
  if (verdict !== 'sound' && !issues.length) warnings.push(`${what}: ${verdict} without "issues" — say what does not hold`);
  const suggestion = String(e.suggestion == null ? '' : e.suggestion).trim();
  return { rec: { verdict, line, ...(issues.length ? { issues } : {}), ...(suggestion ? { suggestion } : {}) } };
}

/**
 * One batch of results: `beats` = [{beat (id or number), verdict, line, issues, suggestion}],
 * `sheet` = {verdict, line, issues, suggestion}, `overall` {line, retelling}, `done`. A beat
 * recorded again replaces its record.
 */
function record(run, input, now = new Date()) {
  const errors = [];
  const warnings = [];
  let recorded = 0;
  for (const e of Array.isArray(input.beats) ? input.beats : input.beats ? [input.beats] : []) {
    if (!isObj(e)) { errors.push('an entry is not an object'); continue; }
    const key = e.beat != null ? e.beat : e.id;
    const t = typeof key === 'number' || /^\d+$/.test(String(key)) ? run.beats.find((x) => x.n === Number(key)) : run.beats.find((x) => x.id === String(key || '').replace(/^#/, ''));
    if (!t) { errors.push(`beat "${key}" is not one this check reads (${run.beats.map((x) => x.id).join(', ') || 'none'})`); continue; }
    const j = judgement(e, `beat "${t.id}"`, warnings);
    if (j.error) { errors.push(j.error); continue; }
    run.records[t.id] = j.rec;
    delete t.carried;
    delete t.skipped;
    recorded++;
  }
  if (input.sheet != null) {
    if (!run.withSheet) warnings.push('this deck has no story sheet — not kept');
    else if (!isObj(input.sheet)) errors.push('sheet: give {verdict, line, issues, suggestion}');
    else {
      const j = judgement(input.sheet, 'the sheet', warnings);
      if (j.error) errors.push(j.error); else { run.sheet = j.rec; delete run.sheetSkipped; recorded++; }
    }
  }
  if (input.overall != null) {
    const o = typeof input.overall === 'string' ? { line: input.overall } : input.overall;
    const line = oneLine(o && o.line);
    if (line) run.overall = { line, ...(o.retelling ? { retelling: String(o.retelling).trim().slice(0, 1200) } : {}) };
    else warnings.push('overall without a line — not kept');
  }
  const missingBeats = run.beats.filter((t) => !t.skipped && !run.records[t.id]).map((t) => t.id);
  const sheetLeft = run.withSheet && !run.sheetSkipped && !run.sheet;
  if (input.done) {
    if (missingBeats.length) warnings.push(`done, but beat(s) ${missingBeats.join(', ')} were not recorded`);
    if (sheetLeft) warnings.push('done, but the sheet was not judged');
    if (!run.overall) warnings.push('done without "overall"');
    run.status = 'done';
  } else if (!missingBeats.length && !sheetLeft && run.overall) run.status = 'done';
  run.updatedAt = now.toISOString();
  return { recorded, ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), missing: missingBeats, ...(sheetLeft ? { sheetLeft: true } : {}), runStatus: run.status };
}

// ---- numbers -------------------------------------------------------------------------------------
function metrics(run) {
  const per = run.beats.map((t) => {
    const r = run.records[t.id];
    return { id: t.id, n: t.n, title: t.title, verdict: r ? r.verdict : null, ...(r && r.carried ? { carried: true } : {}), ...(t.skipped && !r ? { skipped: true } : {}) };
  });
  const recorded = per.filter((p) => p.verdict).length;
  const count = (v) => per.filter((p) => p.verdict === v).length;
  const sound = count('sound');
  return {
    beats: per.length, recorded, sound, weak: count('weak'), broken: count('broken'), short: count('weak') + count('broken'), skipped: per.filter((p) => p.skipped).length,
    ...(per.length && recorded ? { soundShare: r3(sound / per.length) } : {}),
    sheet: run.sheet ? run.sheet.verdict : null,
    perBeat: per,
  };
}

/** The run against the deck's story as it is now: where each beat is (`located`: now = its id
 *  now or null when gone; changed = its mark or a neighbour's changed since), `unchecked` =
 *  the beats of the route now that no record of this run covers (skipped, or added since),
 *  `stale` (the story changed — a change of the slides alone does not count), `sheetChanged`. */
function view(run, text) {
  const model = story.parseDeckStory(norm(text));
  const located = run.beats.map((t) => {
    const i = model.beats.findIndex((x) => x.id === t.id && (t.explicitId || x.title === t.title));
    const j = i >= 0 ? i : model.beats.findIndex((x) => !x.explicitId && !t.explicitId && x.title === t.title);
    if (j < 0) return { id: t.id, now: null, changed: true };
    const b = model.beats[j];
    return { id: t.id, now: b.id, n: b.n, changed: beatHash(model, j) !== t.h };
  });
  const covered = new Set(located.filter((l, i) => l.now && run.records[run.beats[i].id]).map((l) => l.now));
  const unchecked = model.beats.filter((b) => !covered.has(b.id)).map((b) => b.id);
  const missing = run.beats.filter((t) => !t.skipped && !run.records[t.id]).map((t) => t.id);
  return {
    ...run,
    metrics: metrics(run),
    located,
    stale: storyHash(model) !== run.storyHash,
    ...(run.withSheet ? { sheetChanged: sheetHash(model) !== run.sheetHash } : {}),
    ...(!run.withSheet && model.sheet ? { sheetChanged: true } : {}),
    changedBeats: located.filter((l) => l.changed).map((l) => l.id),
    unchecked,
    ...(missing.length ? { missing } : {}),
  };
}

function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: 'story', at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    status: run.status, ...(run.onlyChanged ? { onlyChanged: true } : {}),
    metrics: { beats: m.beats, recorded: m.recorded, sound: m.sound, weak: m.weak, broken: m.broken, short: m.short, ...(m.skipped ? { skipped: m.skipped } : {}), ...(m.soundShare != null ? { soundShare: m.soundShare } : {}), ...(m.sheet ? { sheet: m.sheet } : {}) },
    ...(run.overall ? { overall: run.overall.line } : {}),
  };
}

// ---- the records ------------------------------------------------------------------------------------
function runsOf(ai) {
  const c = ai && ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  return Array.isArray(c.story) ? c.story.filter((r) => isObj(r) && r.kind === 'story') : [];
}
function findRun(ai, id) { return runsOf(ai).find((r) => r.id === id) || null; }
/** Put a run first (replacing the one of the same id), the oldest dropped; every other
 *  kind of check in the record kept. */
function putRun(ai, run) {
  const c = ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  ai.checks = { ...c, story: [run, ...runsOf(ai).filter((r) => r.id !== run.id)].slice(0, KEEP) };
  return ai;
}
function removeRun(ai, id) {
  const before = runsOf(ai);
  const next = before.filter((r) => r.id !== id);
  ai.checks = { ...(ai.checks && typeof ai.checks === 'object' ? ai.checks : {}), story: next };
  return next.length < before.length;
}

// ---- what the AI is told ------------------------------------------------------------------------------
const PROCEDURE = [
  'You check this deck\'s STORY itself — not its slides. The story is the route the deck takes through its knowledge graphs: on the meta page the story sheet (@story: the goals, what the audience is assumed to know, and whatever else the author writes there — the opening scene, the conclusion said first, the deeper point), on the slides the beats in order (@beat: the knowledge each visits, the audience\'s question it picks up, the device, the insight the audience should reach, and the link — the question it leaves for the next beat), side paths and branches off the route.',
  '1. get_story {path} — the sheet, every beat with its fields and knowledge, the side paths and branches, `relations` (the graphs\' relations among the nodes the story touches, with their names and directions) and MDP\'s analysis (ids no graph has, goals never reached, flat stretches …). Take the analysis into account; do not repeat it as an issue unless you have more to say. MDP reads no meaning into a relation: what one says (前提 = needed before, an example of, contains …) is for you to read — a beat that uses a node before what a relation says it needs, and that the sheet does not assume, is yours to find; what counts as an error is the folder\'s guides\'.',
  '2. get_knowledge {path: <each graph>} — what the nodes the route visits mean (their summary and content, their level) and how they relate.',
  '3. Who listens: get_slide_plan {path} names the audience personas the deck is for; get_persona (or get_audience {deck}) says who they are — what they already know, where they stumble, how much they can hold. Read the folder\'s guides that fit (bootstrap lists the slide skills and paradigms; a paradigm\'s story.md, review.md …): what a good story is for this kind of deck is theirs.',
  '4. Walk the route as that audience, beat by beat, in order, without looking ahead and without the slides (read_deck is not needed); judge the beats of `beats` that are neither `carried` (the last check\'s record kept) nor `skipped` (not asked for) — but read those too, for the chain. For each beat judge: chain (does it pick up the question the previous beat left?), question (one this audience would really have at this point?), knowledge (is everything it needs visited before, or assumed known — and known by THIS audience? not too much new at once?), device (does the example, figure or prediction it names serve the question?), insight (can the audience reach it from what the beat visits and shows?), link (does it leave a question the next beat answers?), order, time.',
  '5. The sheet: does the route reach its goals; is what it assumes known really known by this audience; do the conclusion said first and the deeper point (when the sheet has them) hold along the route.',
  '6. Record with record_story_check {path, run, sheet: {verdict, line, issues, suggestion}, beats: [{beat, verdict, line, issues, suggestion}]} every few beats (the person watches them arrive): verdict sound (it holds) | weak (it holds, but the audience will stumble) | broken (the chain breaks here); line = ONE short sentence, the gist (about 40 full-width characters); issues = what does not hold, each starting with its aspect (chain, question, knowledge, device, insight, link, order, time; for the sheet: goal, assumed, conclusion, punchline, scene) and a few words after a colon ("knowledge: #se is used before #var"); suggestion = what to change in the story (Markdown; formulas as \\(…\\), never Unicode).',
  '7. End with overall {line: one sentence on the story as a whole, retelling: the story in three sentences as this audience would retell it afterwards} and done: true.',
  'Do not change the deck or its story — the person (or the next step of a strategy) decides. Write in the language of the deck.',
];
function instructionsOf(run) {
  return {
    procedure: PROCEDURE.join('\n'),
    beats: run.beats.map((t) => ({ beat: t.id, n: t.n, title: t.title, ...(t.carried ? { carried: true } : {}), ...(t.skipped ? { skipped: 'not asked this time' } : {}), ...(run.records[t.id] && !t.carried ? { recorded: true } : {}) })),
    sheet: !run.withSheet ? 'none (the deck has no story sheet)' : run.sheet && run.sheet.carried ? 'carried from the last check (nothing in the story changed)' : run.sheetSkipped ? 'not judged this time (only some beats are checked)' : 'judge it too (`sheet`)',
  };
}

module.exports = {
  KEEP, VERDICTS, ASPECTS, SHEET_ASPECTS, newRun, record, metrics, view, summary, runsOf, findRun, putRun, removeRun,
  instructionsOf, storyHash, beatHash,
};

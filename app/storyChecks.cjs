'use strict';
// STORY CHECKS — does the story hold for its audience? (2026-12-20; the author:
// 「先に、知識グラフとストーリーのチェックを実装しよう」 — the second of the three checks along
// the flow 知識グラフ → 道筋 → スライド: ① the knowledge check (app/knowledgeChecks.cjs),
// ② this one, ③ the slide check (do the slides carry the story? app/slideChecks.cjs)).
//
// The route is a row of numbered STEPS, one knowledge node each (2026-12-25, app/story.cjs;
// the author: the story check reads the order of the numbers and the graph's relations). An AI
// reads the deck's STORY — the sheet (the goals, what is assumed known, and whatever else the
// author writes there: the audience's questions, the conclusion, the deeper point) and the route
// (node after node, with the relations among them) — as its audience would, step by step,
// WITHOUT the slides, and records per step whether it holds (sound | weak | broken) with the
// issues and what to change, the same for the sheet, and an overall line with the story retold
// in three sentences. MDP counts. A story can be checked before any slide is made — that is the
// point: the route is mended while it is cheap.
//
// Pure: a run lives in the deck's records (`ai` → `checks.story`, newest first); the service
// (app/aiService.cjs, area `storyChecks`) reads and writes them, the MCP tools are
// start_story_check / record_story_check / get_story_checks (app/storyTools.cjs).

const story = require('./story.cjs');
const { deckHash, lineWidth, LINE_MAX } = require('./personaChecks.cjs');
const { pickSteps, stepOf, isStepRun } = require('./slideChecks.cjs');

const KEEP = 8;                                  // runs kept per deck, newest first
const VERDICTS = ['sound', 'weak', 'broken'];
const VERDICT_ALIAS = {
  ok: 'sound', good: 'sound', fine: 'sound', holds: 'sound', yes: 'sound', pass: 'sound', passed: 'sound', strong: 'sound', met: 'sound', solid: 'sound',
  partly: 'weak', partial: 'weak', thin: 'weak', shaky: 'weak', some: 'weak', soft: 'weak', fragile: 'weak', minor: 'weak',
  no: 'broken', break: 'broken', breaks: 'broken', fails: 'broken', fail: 'broken', failed: 'broken', gap: 'broken', unmet: 'broken', missing: 'broken', major: 'broken',
};
/** What a step is judged on; the sheet's own. */
const ASPECTS = ['chain', 'prerequisite', 'knowledge', 'order', 'side'];
const SHEET_ASPECTS = ['goal', 'assumed', 'question', 'conclusion', 'punchline', 'scene'];
const ISSUES_MAX = 10;

const norm = (t) => String(t == null ? '' : t).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const r3 = (x) => Math.round(x * 1000) / 1000;
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- what a check depends on: the story's marks, never the slides --------------------------
// The tags (@tag) are part of the story — what the deck does with each node: a goal, taught,
// reviewed, assumed known —, the plans (@plan) are not: a plan edited stales no story check.
const markOf = (model, x) => (x ? model.text.slice(x.start, x.end) : '');
/** The @tag lines as written (none: nothing — a deck without tags keeps the hashes it had). */
const tagMarks = (model) => (model.tagDirs || []).map((d) => markOf(model, d));
/** What the tags say of one node ('' when nothing). */
function nodeTags(model, key) {
  if (!model._tagsByNode) model._tagsByNode = story.tagsByNode(model);
  const t = model._tagsByNode.get(key);
  return t && t.length ? t.map((x) => `${x.kind}${x.note ? `（${x.note}）` : ''}`).join(',') : '';
}
/** A step as the story says it: its node as written and its side paths (and its node's tags). */
const stepText = (s, model) => {
  if (!s) return '';
  const tags = model ? nodeTags(model, story.entryKey(s.entry)) : '';
  return [s.entry.raw, ...s.sidePaths.map((p) => p.raw), ...(tags ? [`tags: ${tags}`] : [])].join(' | ');
};
/** The whole story: the graphs named, the sheet, the tags, every step in order, every branch.
 *  Moving a slide that changes no step's place in the order changes nothing. */
function storyHash(model) {
  const tags = tagMarks(model);
  return deckHash(JSON.stringify([
    model.knowledge ? model.knowledge.paths : [],
    markOf(model, model.sheet),
    model.steps.map((s) => stepText(s, model)),
    model.branches.map((x) => markOf(model, x)),
    ...(tags.length ? [tags] : []),
    ...(model.noRoute ? ['no route'] : []),
  ]));
}
/** A step's judgement depends on its node (and what the tags say of it) and on its neighbours'
 *  (where it comes from, where it leads). */
function stepHash(model, i) {
  const s = model.steps;
  return deckHash([s[i - 1] ? story.entryKey(s[i - 1].entry) : '', stepText(s[i], model), s[i + 1] ? story.entryKey(s[i + 1].entry) : ''].join('\n|\n'));
}
/** The sheet is judged with the tags (the goals and what is assumed known are tags). */
const sheetHash = (model) => { const tags = tagMarks(model); return deckHash(tags.length ? JSON.stringify([markOf(model, model.sheet), tags]) : markOf(model, model.sheet)); };
/** A deck whose sheet is judged: it has a story sheet, or tags. */
const hasSheet = (model) => !!model.sheet || (model.tagDirs || []).length > 0;

// ---- a new run ----------------------------------------------------------------------------------
/**
 * A run of the story check, before anything is recorded. Every step of the route is in it;
 * `steps` = which to read now (default: all, and the sheet with them) — the others keep what
 * the deck's newest story check (`previous`) recorded when they and their neighbours have not
 * changed since (`carried`), else they are `skipped`. `onlyChanged`: of those to read, an
 * unchanged step keeps its record too; the sheet is carried only when nothing changed.
 */
function newRun({ deck, text, steps, beats, by, job, lang, onlyChanged, previous, now = new Date() }) {
  const model = story.parseDeckStory(norm(text));
  if (!model.steps.length && !hasSheet(model)) {
    throw new Error('This deck has no story yet: no story sheet (@story), no tags (@tag) and no step (@step). Tag the nodes and draw the route first (patch_story tag / setSheet / addStep — a step without slides gets an empty slide), then check it.');
  }
  const want = steps != null ? steps : beats;
  const subset = !(want == null || want === '' || (Array.isArray(want) && !want.length));
  const chosen = new Set(pickSteps(model.steps, want));
  const L = lang === 'en' || lang === 'ja' ? lang : model.lang;
  const targets = model.steps.map((s, i) => ({ key: s.key, n: s.n, entry: s.entry.raw, h: stepHash(model, i), ...(chosen.has(s) ? {} : { notAsked: true }) }));
  const withSheet = hasSheet(model);
  const run = {
    id: `stc-${stamp(now)}-${rand()}`, kind: 'story', at: now.toISOString(), deck, by: by || 'ai',
    ...(job ? { job: String(job) } : {}), lang: L === 'en' ? 'en' : 'ja',
    deckHash: deckHash(text), storyHash: storyHash(model), ...(withSheet ? { sheetHash: sheetHash(model) } : {}),
    status: 'running', ...(onlyChanged ? { onlyChanged: true } : {}), ...(subset ? { subset: true } : {}),
    steps: targets, records: {}, sheet: null, withSheet, overall: null,
  };
  const prev = isStepRun(previous) && previous.kind === 'story' ? previous : null;
  for (const t of targets) {
    const asked = !t.notAsked;
    delete t.notAsked;
    if (asked && !onlyChanged) continue;                                         // to read
    const old = prev && prev.steps.find((x) => x.key === t.key);
    const rec = old && prev.records && prev.records[old.key];
    if (old && rec && old.h === t.h) { run.records[t.key] = { ...rec, carried: true }; t.carried = true; }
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
/** Every step to read has its record, and the sheet when it is to be judged. */
const complete = (run) => run.steps.every((t) => t.skipped || run.records[t.key]) && (!run.withSheet || run.sheetSkipped || !!run.sheet);

// ---- recording ------------------------------------------------------------------------------------
function verdictOf(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (VERDICTS.includes(s)) return s;
  return VERDICT_ALIAS[s] && VERDICTS.includes(VERDICT_ALIAS[s]) ? VERDICT_ALIAS[s] : null;
}
const strList = (v, max) => (v == null ? [] : (Array.isArray(v) ? v : [v])).map(oneLine).filter(Boolean).slice(0, max);
const entriesOf = (input) => { const v = input.steps != null ? input.steps : input.beats; return Array.isArray(v) ? v : v ? [v] : []; };
const refOf = (e) => (e.step != null ? e.step : e.beat != null ? e.beat : e.key != null ? e.key : e.id);

/** One judgement (a step's or the sheet's) made regular: {rec} or {error}; `warnings` added. */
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
 * One batch of results: `steps` = [{step (number, key or node), verdict, line, issues,
 * suggestion}], `sheet` = {verdict, line, issues, suggestion}, `overall` {line, retelling},
 * `done`. A step recorded again replaces its record.
 */
function record(run, input, now = new Date()) {
  const errors = [];
  const warnings = [];
  let recorded = 0;
  for (const e of entriesOf(input)) {
    if (!isObj(e)) { errors.push('an entry is not an object'); continue; }
    const key = refOf(e);
    const t = stepOf(run.steps, key);
    if (!t) { errors.push(`step "${key}" is not one this check reads (${run.steps.map((x) => `${x.n} ${x.key}`).join(', ') || 'none'})`); continue; }
    const j = judgement(e, `step ${t.n}`, warnings);
    if (j.error) { errors.push(j.error); continue; }
    run.records[t.key] = j.rec;
    delete t.carried;
    delete t.skipped;
    recorded++;
  }
  if (input.sheet != null) {
    if (!run.withSheet) warnings.push('this deck has no story sheet and no tags — not kept');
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
  const missingSteps = run.steps.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.n);
  const sheetLeft = run.withSheet && !run.sheetSkipped && !run.sheet;
  if (input.done) {
    if (missingSteps.length) warnings.push(`done, but step(s) ${story.numsText(missingSteps)} were not recorded`);
    if (sheetLeft) warnings.push('done, but the sheet was not judged');
    if (!run.overall) warnings.push('done without "overall"');
    run.status = 'done';
  } else if (!missingSteps.length && !sheetLeft && run.overall) run.status = 'done';
  run.updatedAt = now.toISOString();
  return { recorded, ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), missing: missingSteps, ...(sheetLeft ? { sheetLeft: true } : {}), runStatus: run.status };
}

// ---- numbers -------------------------------------------------------------------------------------
function metrics(run) {
  const per = run.steps.map((t) => {
    const r = run.records[t.key];
    return { key: t.key, n: t.n, entry: t.entry, verdict: r ? r.verdict : null, ...(r && r.carried ? { carried: true } : {}), ...(t.skipped && !r ? { skipped: true } : {}) };
  });
  const recorded = per.filter((p) => p.verdict).length;
  const count = (v) => per.filter((p) => p.verdict === v).length;
  const sound = count('sound');
  return {
    steps: per.length, recorded, sound, weak: count('weak'), broken: count('broken'), short: count('weak') + count('broken'), skipped: per.filter((p) => p.skipped).length,
    ...(per.length && recorded ? { soundShare: r3(sound / per.length) } : {}),
    sheet: run.sheet ? run.sheet.verdict : null,
    perStep: per,
  };
}

/** The run against the deck's story as it is now: where each step is (`located`: now = its key
 *  now or null when gone; changed = it or a neighbour changed since), `unchecked` = the steps of
 *  the route now that no record of this run covers (skipped, or added since), `stale` (the
 *  story changed — a change of the slides alone does not count), `sheetChanged`. */
function view(run, text) {
  const model = story.parseDeckStory(norm(text));
  const located = run.steps.map((t) => {
    const i = model.steps.findIndex((x) => x.key === t.key);
    if (i < 0) return { key: t.key, now: null, changed: true };
    const s = model.steps[i];
    return { key: t.key, now: s.key, n: s.n, changed: stepHash(model, i) !== t.h };
  });
  const covered = new Set(located.filter((l, i) => l.now && run.records[run.steps[i].key]).map((l) => l.now));
  const unchecked = model.steps.filter((s) => !covered.has(s.key)).map((s) => s.key);
  const missing = run.steps.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.key);
  return {
    ...run,
    metrics: metrics(run),
    located,
    stale: storyHash(model) !== run.storyHash,
    ...(run.withSheet ? { sheetChanged: sheetHash(model) !== run.sheetHash } : {}),
    ...(!run.withSheet && hasSheet(model) ? { sheetChanged: true } : {}),
    changedSteps: located.filter((l) => l.changed).map((l) => l.key),
    unchecked,
    ...(missing.length ? { missing } : {}),
  };
}

function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: 'story', at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    status: run.status, ...(run.onlyChanged ? { onlyChanged: true } : {}),
    metrics: { steps: m.steps, recorded: m.recorded, sound: m.sound, weak: m.weak, broken: m.broken, short: m.short, ...(m.skipped ? { skipped: m.skipped } : {}), ...(m.soundShare != null ? { soundShare: m.soundShare } : {}), ...(m.sheet ? { sheet: m.sheet } : {}) },
    ...(run.overall ? { overall: run.overall.line } : {}),
  };
}

// ---- the records ------------------------------------------------------------------------------------
/** The runs of this check, newest first — only those made per step (a run of MDP ≤ 1.6 was
 *  per beat; the route it judged is gone, and its records are dropped with the next run). */
function runsOf(ai) {
  const c = ai && ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  return Array.isArray(c.story) ? c.story.filter((r) => isObj(r) && r.kind === 'story' && isStepRun(r)) : [];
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
  'You check this deck\'s STORY itself — not its slides. The story is the route the deck takes through its knowledge graphs: on the meta page the TAGS (@tag: what the deck does with each node — ゴール = where the talk arrives, 含める = taught here, おさらい = known already, reviewed briefly, 既知 = assumed known, not explained; any other kind is the deck\'s own, its meaning in brackets) and the story sheet (@story: whatever the author writes there — the opening scene, the audience\'s questions along the way, the conclusion said first, the deeper point), on the slides the STEPS in order (@step: one knowledge node each, numbered in the deck\'s order — the route connects them; a step may be the deck\'s own words, a point no graph holds), dashed side paths off a step and branches off the route.',
  '1. get_story {path} — the tags, the sheet, every step with its node, the side paths and branches, `earlier` (what the decks before this one in its folder — the lectures before — did with each node: what this audience met there), `relations` (the graphs\' relations among the nodes the story touches, with their names and directions) and MDP\'s analysis (ids no graph has, goals never reached, a node visited twice in a row …). Take the analysis into account; do not repeat it as an issue unless you have more to say. MDP reads no meaning into a relation: what one says (前提 = needed before, an example of, contains …) is for you to read — a step that uses a node before what a relation says it needs, and that the sheet does not assume, is yours to find; what counts as an error is the folder\'s guides\'.',
  '2. get_knowledge {path: <each graph>} — what the nodes the route visits mean (their summary and content, their level) and how they relate.',
  '3. Who listens: get_slide_plan {path} names the audience personas the deck is for; get_persona (or get_audience {deck}) says who they are — what they already know, where they stumble, how much they can hold. Read the folder\'s guides that fit (bootstrap lists the slide skills and paradigms; a paradigm\'s story.md, review.md …): what a good story is for this kind of deck is theirs.',
  '4. Walk the route as that audience, step by step, in order, without looking ahead and without the slides (read_deck is not needed); judge the steps of `steps` that are neither `carried` (the last check\'s record kept) nor `skipped` (not asked for) — but read those too, for the chain. For each step judge: chain (does this node follow from the previous one for this audience — a relation between them, or a question the sheet names that leads on?), prerequisite (is everything this node needs, by the graph\'s relations, visited before or assumed known — and known by THIS audience?), knowledge (is this node right at this point: not too large a step, not a detour, the right level of detail?), order (would another order be easier to follow?), side (do its side paths and the branches off it serve the route?).',
  '5. The sheet and the tags: does the route reach its goals and take in what is tagged 含める / おさらい; is what is tagged 既知 really known by this audience — by what it brings, by the decks before this one (`earlier`) and by the steps before the one that needs it; do the questions the sheet names lead from one step to the next; do the conclusion said first and the deeper point (when the sheet has them) hold along the route.',
  '6. Record with record_story_check {path, run, sheet: {verdict, line, issues, suggestion}, steps: [{step, verdict, line, issues, suggestion}]} every few steps (the person watches them arrive; a step is named by its number or its key): verdict sound (it holds) | weak (it holds, but the audience will stumble) | broken (the chain breaks here); line = ONE short sentence, the gist (about 40 full-width characters); issues = what does not hold, each starting with its aspect (chain, prerequisite, knowledge, order, side; for the sheet: goal, assumed, question, conclusion, punchline, scene) and a few words after a colon ("prerequisite: #se comes before #var"); suggestion = what to change in the story — a step added, removed or moved, a node replaced, a line of the sheet (Markdown; formulas as \\(…\\), never Unicode).',
  '7. End with overall {line: one sentence on the story as a whole, retelling: the story in three sentences as this audience would retell it afterwards} and done: true.',
  'Do not change the deck or its story — the person (or the next step of a strategy) decides. Write in the language of the deck.',
];
function instructionsOf(run) {
  return {
    procedure: PROCEDURE.join('\n'),
    steps: run.steps.map((t) => ({ step: t.n, key: t.key, node: t.entry, ...(t.carried ? { carried: true } : {}), ...(t.skipped ? { skipped: 'not asked this time' } : {}), ...(run.records[t.key] && !t.carried ? { recorded: true } : {}) })),
    sheet: !run.withSheet ? 'none (the deck has no story sheet and no tags)' : run.sheet && run.sheet.carried ? 'carried from the last check (nothing in the story changed)' : run.sheetSkipped ? 'not judged this time (only some steps are checked)' : 'judge it too (`sheet`)',
  };
}

module.exports = {
  KEEP, VERDICTS, ASPECTS, SHEET_ASPECTS, newRun, record, metrics, view, summary, runsOf, findRun, putRun, removeRun,
  instructionsOf, storyHash, stepHash,
};

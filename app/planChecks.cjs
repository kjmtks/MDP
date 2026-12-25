'use strict';
// PLAN CHECKS — does the slide plan fit the audience and the time? (2026-12-25; the author:
// 「タグ付け→ストーリー（経路）の設計→スライド計画（補足や演習などの追加，1つのノードをどのくらいの
// 丁寧さで解説するか，何枚使うかの設計も含む）というながれを考えている」). The check of the plan
// stage of the flow 知識グラフ → タグ付け → 道筋 → スライド計画 → スライド (app/storyFlow.cjs).
//
// A step's PLAN (app/story.cjs, `<!-- @plan 丁寧，3 枚，8 分` + `- 演習: …（2 分）` lines, right after
// its @step) says how carefully its node is explained (軽く / ふつう / 丁寧), how many slides it
// takes (0 = it shares a slide), its minutes, and what is added (演習, 補足, 小テスト, 予想 …); the
// meta page's @plan gives the deck's budget. An AI judges each step's plan — or the lack of one
// (then the depth its tags suggest) — against the audience personas, the folder's paradigms (what
// 軽く, ふつう and 丁寧 mean there) and the budget, and records per step whether it fits (fits |
// more | less | rethink), why, and a proposal (a plan to write instead), the budget's verdict and
// an overall line. MDP counts. A proposal can be applied as it is (patch_story setPlan).
//
// Pure: a run lives in the deck's records (`ai` → `checks.plan`, newest first); the service
// (app/aiService.cjs, area `planChecks`) reads and writes them, the MCP tools are
// start_plan_check / record_plan_check / get_plan_checks (app/storyTools.cjs).

const story = require('./story.cjs');
const { deckHash, lineWidth, LINE_MAX } = require('./personaChecks.cjs');
const { pickSteps, stepOf } = require('./slideChecks.cjs');

const KEEP = 8;
const VERDICTS = ['fits', 'more', 'less', 'rethink'];
const VERDICT_ALIAS = {
  ok: 'fits', yes: 'fits', good: 'fits', fine: 'fits', fit: 'fits', right: 'fits', sound: 'fits', met: 'fits',
  thin: 'more', short: 'more', under: 'more', light: 'more', little: 'more', few: 'more', 'too little': 'more', 'too light': 'more', increase: 'more',
  heavy: 'less', long: 'less', over: 'less', much: 'less', many: 'less', 'too much': 'less', 'too many': 'less', reduce: 'less', cut: 'less',
  wrong: 'rethink', other: 'rethink', change: 'rethink', different: 'rethink', off: 'rethink', broken: 'rethink',
};
const BUDGET_VERDICTS = ['fits', 'over', 'under'];
const BUDGET_ALIAS = { ok: 'fits', fine: 'fits', yes: 'fits', fit: 'fits', long: 'over', more: 'over', too_long: 'over', short: 'under', less: 'under', too_short: 'under' };
/** What a plan is judged on. */
const ASPECTS = ['depth', 'slides', 'time', 'extras', 'order'];
const ISSUES_MAX = 8;

const norm = (t) => String(t == null ? '' : t).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const r3 = (x) => Math.round(x * 1000) / 1000;
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const strList = (v, max) => (v == null ? [] : (Array.isArray(v) ? v : [v])).map(oneLine).filter(Boolean).slice(0, max);

// ---- what a check depends on: the plans, the steps' nodes and their tags ------------------------
const markOf = (model, x) => (x ? model.text.slice(x.start, x.end) : '');
function nodeTagsOf(model, s) {
  if (!model._tagsByNode) model._tagsByNode = story.tagsByNode(model);
  return (model._tagsByNode.get(story.entryKey(s.entry)) || []).map((t) => t.name + (t.note ? `（${t.note}）` : ''));
}
/** A step's plan is judged with its node and its tags (what is suggested), and with the
 *  deck's budget (the share of the time it takes). */
const stepHash = (model, s) => deckHash(JSON.stringify([s.entry.raw, markOf(model, s.planDir), nodeTagsOf(model, s), markOf(model, model.deckPlan)]));
/** The whole plan: the deck's and every step's, the route's order. */
const planHash = (model) => deckHash(JSON.stringify([markOf(model, model.deckPlan), model.steps.map((s) => [s.entry.raw, markOf(model, s.planDir), nodeTagsOf(model, s)])]));

/** A plan as the check keeps it ({depth, slides, minutes, note, extras}) or null. */
const planOf = (s) => (s && s.plan ? story.planOut(s.plan) : null);

/** A proposal made regular: what setPlan writes — {depth, slides, minutes, note, extras}. */
function proposalOf(p, warnings, what) {
  if (p == null) return null;
  if (typeof p === 'string') {
    const parsed = story.parsePlanBody(p);
    const out = story.planOut(parsed);
    if (!out) { warnings.push(`${what}: the proposal "${oneLine(p).slice(0, 60)}" says no depth, count, minutes or extra — not kept`); return null; }
    delete out.noRoute;
    return out;
  }
  if (!isObj(p)) { warnings.push(`${what}: the proposal is not a plan — not kept`); return null; }
  const out = {};
  if (p.depth != null && p.depth !== '') {
    const d = String(p.depth).trim();
    const k = story.DEPTHS.includes(d) ? d : story.parsePlanBody(d).depth;
    if (k) out.depth = k; else warnings.push(`${what}: proposal depth "${d}" is none of 軽く / ふつう / 丁寧 (light / normal / careful) — left out`);
  }
  for (const f of ['slides', 'minutes']) {
    if (p[f] == null || p[f] === '') continue;
    const n = Number(String(p[f]).replace(/[^\d.]/g, ''));
    if (Number.isFinite(n) && n >= 0) out[f] = f === 'slides' ? Math.round(n) : Math.round(n * 10) / 10;
    else warnings.push(`${what}: proposal ${f} "${p[f]}" is no number — left out`);
  }
  if (p.note) out.note = oneLine(p.note);
  if (p.extras != null) {
    const list = Array.isArray(p.extras) ? p.extras : [p.extras];
    out.extras = list.map((x) => {
      if (typeof x === 'string') { const r = story.parsePlanBody(`\n- ${x}`).extras[0]; return r || null; }
      if (!isObj(x)) return null;
      const text = oneLine(x.text);
      const label = oneLine(x.label);
      if (!text && !label) return null;
      const m = Number(x.minutes);
      return { label, text, ...(Number.isFinite(m) && m > 0 ? { minutes: m } : {}) };
    }).filter(Boolean);
  }
  return Object.keys(out).length ? out : null;
}

// ---- a new run -------------------------------------------------------------------------------------
/**
 * A run of the plan check. Every step of the route is in it (a step without a plan too: its
 * plan is the default its tags suggest); `steps` = which to read now (default all); the others
 * keep what the newest plan check (`previous`) recorded when their plan, node and tags have not
 * changed since (`carried`), else they are `skipped`. `onlyChanged`: of those to read, an
 * unchanged step keeps its record too. The budget is judged whenever the whole plan is read.
 */
function newRun({ deck, text, steps, by, job, lang, onlyChanged, previous, now = new Date() }) {
  const model = story.parseDeckStory(norm(text));
  if (model.noRoute) throw new Error('This deck has no route (its meta page\'s @plan says 道筋なし): its slides follow the tags, and there is no step to plan. Check the tags (start_tag_check) and then the slides (start_slide_check).');
  if (!model.steps.length) throw new Error('This deck has no route yet: no @step to plan. Draw the route first (patch_story addStep), then plan its steps (patch_story setPlan) and check the plan.');
  const subset = !(steps == null || steps === '' || (Array.isArray(steps) && !steps.length));
  const chosen = new Set(pickSteps(model.steps, steps));
  const L = lang === 'en' || lang === 'ja' ? lang : model.lang;
  const targets = model.steps.map((s) => {
    const p = planOf(s);
    const sug = story.suggestedDepth(story.tagsByNode(model).get(story.entryKey(s.entry)) || []);
    return {
      key: s.key, n: s.n, entry: s.entry.raw, slide: s.slide, tags: nodeTagsOf(model, s), h: stepHash(model, s),
      ...(p ? { plan: p } : {}), ...(!p || !p.depth ? (sug ? { suggestedDepth: sug } : {}) : {}),
      ...(chosen.has(s) ? {} : { notAsked: true }),
    };
  });
  const deckPlan = model.deckPlan ? story.planOut(model.deckPlan.plan) : null;
  const run = {
    id: `plc-${stamp(now)}-${rand()}`, kind: 'plan', at: now.toISOString(), deck, by: by || 'ai',
    ...(job ? { job: String(job) } : {}), lang: L === 'en' ? 'en' : 'ja',
    deckHash: deckHash(text), planHash: planHash(model),
    status: 'running', ...(onlyChanged ? { onlyChanged: true } : {}), ...(subset ? { subset: true } : {}),
    ...(deckPlan ? { deckPlan } : {}),
    steps: targets, records: {}, budget: null, budgetAsked: !subset, overall: null,
  };
  const prev = previous && previous.kind === 'plan' && Array.isArray(previous.steps) ? previous : null;
  for (const t of targets) {
    const asked = !t.notAsked;
    delete t.notAsked;
    if (asked && !onlyChanged) continue;
    const old = prev && prev.steps.find((x) => x.key === t.key);
    const rec = old && prev.records && prev.records[old.key];
    if (old && rec && old.h === t.h) { run.records[t.key] = { ...rec, carried: true }; t.carried = true; }
    else if (!asked) t.skipped = true;
  }
  if (prev && prev.budget && prev.planHash === run.planHash && (onlyChanged || subset)) { run.budget = { ...prev.budget, carried: true }; run.budgetAsked = false; }
  if (complete(run)) { run.status = 'done'; if (prev && prev.overall && prev.planHash === run.planHash) run.overall = { ...prev.overall, carried: true }; }
  return run;
}
const complete = (run) => run.steps.every((t) => t.skipped || run.records[t.key]) && (!run.budgetAsked || !!run.budget);

// ---- recording -------------------------------------------------------------------------------------
function verdictOf(v, list = VERDICTS, alias = VERDICT_ALIAS) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (list.includes(s)) return s;
  return alias[s.replace(/\s+/g, ' ')] || alias[s.replace(/\s+/g, '_')] || null;
}
const entriesOf = (input) => { const v = input.steps; return Array.isArray(v) ? v : v ? [v] : []; };
const refOf = (e) => (e.step != null ? e.step : e.key != null ? e.key : e.id);

/**
 * One batch: `steps` = [{step, verdict, line, issues, proposal ({depth, slides, minutes,
 * extras} or a plan's text), suggestion}], `budget` = {verdict fits | over | under, line,
 * suggestion}, `overall` {line, minutes?}, `done`.
 */
function record(run, input, now = new Date()) {
  const errors = [];
  const warnings = [];
  let recorded = 0;
  for (const e of entriesOf(input)) {
    if (!isObj(e)) { errors.push('an entry is not an object'); continue; }
    const ref = refOf(e);
    const t = stepOf(run.steps, ref);
    if (!t) { errors.push(`step "${ref}" is not one this check reads (${run.steps.map((x) => `${x.n} ${x.key}`).join(', ')})`); continue; }
    const verdict = verdictOf(e.verdict);
    if (!verdict) { errors.push(`step ${t.n}: verdict is fits, more, less or rethink — not "${e.verdict}"`); continue; }
    const line = oneLine(e.line);
    if (!line) { errors.push(`step ${t.n}: give a line (one short sentence, the gist)`); continue; }
    if (lineWidth(line) > LINE_MAX * 1.5) warnings.push(`step ${t.n}: the line is long (${Math.round(lineWidth(line))} wide; about ${LINE_MAX} is meant) — kept`);
    const issues = strList(e.issues, ISSUES_MAX);
    if (verdict !== 'fits' && !issues.length) warnings.push(`step ${t.n}: ${verdict} without "issues" — say what does not fit`);
    const proposal = proposalOf(e.proposal, warnings, `step ${t.n}`);
    if (verdict !== 'fits' && !proposal) warnings.push(`step ${t.n}: ${verdict} without a "proposal" — give the plan to write instead`);
    const suggestion = String(e.suggestion == null ? '' : e.suggestion).trim();
    run.records[t.key] = { verdict, line, ...(issues.length ? { issues } : {}), ...(proposal ? { proposal } : {}), ...(suggestion ? { suggestion } : {}) };
    delete t.carried;
    delete t.skipped;
    recorded++;
  }
  if (input.budget != null) {
    const b = typeof input.budget === 'string' ? { verdict: input.budget } : input.budget;
    const verdict = isObj(b) ? verdictOf(b.verdict, BUDGET_VERDICTS, BUDGET_ALIAS) : null;
    if (!verdict) errors.push(`budget: verdict is fits, over or under — not "${isObj(b) ? b.verdict : b}"`);
    else {
      const line = oneLine(b.line);
      const suggestion = String(b.suggestion == null ? '' : b.suggestion).trim();
      run.budget = { verdict, ...(line ? { line } : {}), ...(suggestion ? { suggestion } : {}) };
      run.budgetAsked = false;
      recorded++;
    }
  }
  if (input.overall != null) {
    const o = typeof input.overall === 'string' ? { line: input.overall } : input.overall;
    const line = oneLine(o && o.line);
    const m = Number(o && o.minutes);
    if (line) run.overall = { line, ...(Number.isFinite(m) && m > 0 ? { minutes: m } : {}), ...(o.summary ? { summary: String(o.summary).trim().slice(0, 1600) } : {}) };
    else warnings.push('overall without a line — not kept');
  }
  const left = run.steps.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.n);
  const budgetLeft = run.budgetAsked && !run.budget;
  if (input.done) {
    if (left.length) warnings.push(`done, but step(s) ${story.numsText(left)} were not recorded`);
    if (budgetLeft) warnings.push('done, but the budget was not judged');
    if (!run.overall) warnings.push('done without "overall"');
    run.status = 'done';
  } else if (!left.length && !budgetLeft && run.overall) run.status = 'done';
  run.updatedAt = now.toISOString();
  return { recorded, ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), missing: left, ...(budgetLeft ? { budgetLeft: true } : {}), runStatus: run.status };
}

// ---- numbers -----------------------------------------------------------------------------------------
function metrics(run) {
  const per = run.steps.map((t) => {
    const r = run.records[t.key];
    return { key: t.key, n: t.n, entry: t.entry, verdict: r ? r.verdict : null, ...(r && r.proposal ? { proposal: true } : {}), ...(r && r.carried ? { carried: true } : {}), ...(t.skipped && !r ? { skipped: true } : {}) };
  });
  const recorded = per.filter((p) => p.verdict).length;
  const count = (v) => per.filter((p) => p.verdict === v).length;
  const fits = count('fits');
  return {
    steps: per.length, recorded, fits, more: count('more'), less: count('less'), rethink: count('rethink'), short: per.length ? count('more') + count('less') + count('rethink') : 0,
    skipped: per.filter((p) => p.skipped).length,
    ...(per.length && recorded ? { fitShare: r3(fits / per.length) } : {}),
    budget: run.budget ? run.budget.verdict : null,
    perStep: per,
  };
}

function view(run, text) {
  const model = story.parseDeckStory(norm(text));
  const located = run.steps.map((t) => {
    const s = model.steps.find((x) => x.key === t.key);
    if (!s) return { key: t.key, now: null, changed: true };
    return { key: t.key, now: s.key, n: s.n, changed: stepHash(model, s) !== t.h };
  });
  const covered = new Set(located.filter((l) => l.now && run.records[l.key]).map((l) => l.now));
  const unchecked = model.steps.filter((s) => !covered.has(s.key)).map((s) => s.key);
  const left = run.steps.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.key);
  return {
    ...run,
    metrics: metrics(run),
    located,
    stale: planHash(model) !== run.planHash,
    changedSteps: located.filter((l) => l.changed).map((l) => l.key),
    unchecked,
    ...(left.length ? { missing: left } : {}),
  };
}

function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: 'plan', at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    status: run.status, ...(run.onlyChanged ? { onlyChanged: true } : {}),
    metrics: { steps: m.steps, recorded: m.recorded, fits: m.fits, more: m.more, less: m.less, rethink: m.rethink, short: m.short, ...(m.skipped ? { skipped: m.skipped } : {}), ...(m.fitShare != null ? { fitShare: m.fitShare } : {}), ...(m.budget ? { budget: m.budget } : {}) },
    ...(run.overall ? { overall: run.overall.line } : {}),
  };
}

// ---- the records ------------------------------------------------------------------------------------------
function runsOf(ai) {
  const c = ai && ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  return Array.isArray(c.plan) ? c.plan.filter((r) => isObj(r) && r.kind === 'plan' && Array.isArray(r.steps)) : [];
}
function findRun(ai, id) { return runsOf(ai).find((r) => r.id === id) || null; }
function putRun(ai, run) {
  const c = ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  ai.checks = { ...c, plan: [run, ...runsOf(ai).filter((r) => r.id !== run.id)].slice(0, KEEP) };
  return ai;
}
function removeRun(ai, id) {
  const before = runsOf(ai);
  const next = before.filter((r) => r.id !== id);
  ai.checks = { ...(ai.checks && typeof ai.checks === 'object' ? ai.checks : {}), plan: next };
  return next.length < before.length;
}

// ---- what the AI is told -----------------------------------------------------------------------------------
const PROCEDURE = [
  'You check this deck\'s SLIDE PLAN — how each step of its route is to be given, before (or apart from) its slides. A step\'s plan (<!-- @plan … --> right after its @step) says how carefully its node is explained (軽く / ふつう / 丁寧 — light / normal / careful), how many slides it takes in all (0 = it shares a slide with the next step), its minutes, and what is added (- 演習: …, - 補足: …, - 小テスト: …, - 予想: …, each with its minutes); the meta page\'s @plan gives the deck\'s budget (its minutes). A step without a plan is given at the depth its tags suggest (ゴール → 丁寧, 含める → ふつう, おさらい / 既知 → 軽く: `suggestedDepth`).',
  '1. get_story {path} — the steps with their plans, slides and tags, the deck\'s budget and the totals (`plan`), `earlier` (what the decks before this one covered), MDP\'s analysis (a plan that belongs to no step, more minutes than the budget, a step with fewer or more slides than planned). get_slide_plan {path} — the audience and presenter personas; get_persona — who they are.',
  '2. Read the folder\'s guides that fit (bootstrap lists the slide skills and paradigms; get_paradigm): what 軽く, ふつう and 丁寧 mean for this kind of deck, how many slides and minutes a point takes there, when an exercise or a prediction is wanted. get_knowledge for what each node is (its content: how much there is to explain).',
  '3. For each step of `steps` that is neither `carried` nor `skipped`, judge its plan for this audience: depth (is the care right for what the node is and what this audience knows — a goal given 軽く, a known node given 丁寧?), slides (enough for the depth, not more), time (minutes for the slides and the extras), extras (an exercise, a prediction, a supplement where this audience needs one, none where it only costs time), order (would the plan fit better at another step). verdict fits | more (it needs more care, slides or time) | less (it takes more than it needs) | rethink (another kind of plan: an exercise instead of an explanation, a step merged with another …).',
  '4. The budget: do the steps\' minutes (with the extras) fit the deck\'s budget — fits | over | under; when the deck has none, judge against the time its kind of deck usually has (the guides\') and say it.',
  '5. Record with record_plan_check {path, run, steps: [{step, verdict, line, issues, proposal, suggestion}], budget: {verdict, line, suggestion}} every few steps: line = ONE short sentence, the gist (about 40 full-width characters); issues = each starting with its aspect (depth, slides, time, extras, order) and a few words after a colon; proposal = the plan to write instead, {depth, slides, minutes, extras: [{label, text, minutes}]} (the person can apply it as it is); suggestion = what else to change (Markdown; formulas as \\(…\\)).',
  '6. End with overall {line: one sentence on the plan as a whole, minutes: the total you expect} and done: true.',
  'Do not change the deck or its plan — the person (or the next step of a strategy) decides. Write in the language of the deck.',
];
function instructionsOf(run) {
  return {
    procedure: PROCEDURE.join('\n'),
    ...(run.deckPlan ? { deckPlan: run.deckPlan } : {}),
    steps: run.steps.map((t) => ({
      step: t.n, key: t.key, node: t.entry, ...(t.tags.length ? { tags: t.tags } : {}), plan: t.plan || 'none',
      ...(t.suggestedDepth ? { suggestedDepth: t.suggestedDepth } : {}),
      ...(t.carried ? { carried: true } : {}), ...(t.skipped ? { skipped: 'not asked this time' } : {}), ...(run.records[t.key] && !t.carried ? { recorded: true } : {}),
    })),
    budget: run.budgetAsked ? 'judge it too (`budget`)' : run.budget && run.budget.carried ? 'carried from the last check (nothing in the plan changed)' : 'not judged this time',
  };
}

module.exports = {
  KEEP, VERDICTS, BUDGET_VERDICTS, ASPECTS, newRun, record, metrics, view, summary, runsOf, findRun, putRun, removeRun,
  instructionsOf, planHash, proposalOf,
};

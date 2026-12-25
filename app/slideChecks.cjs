'use strict';
// SLIDE CHECKS — do the slides carry the story? (2026-12-20; the author's flow:
// 「知識グラフの作り込み(MCP経由でAIを適宜使いながら)→今回のスライドで採用するストーリーの経路や
// 関連を経路を引く(MCPも)→スライド作成(MCP経由でAIが。あるいは、作られたスライドがストーリーを
// 満たすか？をチェック)→試行錯誤(ペルソナ、ストラテジーも活用しつつ)を流れとしたい。」)
// The third of the three checks of that flow: ① the knowledge check (is the graph right and
// whole? app/knowledgeChecks.cjs) ② the story check (does the route hold for its audience?
// app/storyChecks.cjs) ③ this one.
//
// The route is a row of numbered STEPS, one knowledge node each (2026-12-25, app/story.cjs).
// An AI reads each step's slides against its node — what the knowledge graph says the node is —,
// the step before it (does the audience see why this comes next?) and what the story sheet says
// about that point of the talk (the audience's question, the insight), and records per step
// whether the slides carry it (met / partly / unmet), what is missing, what the slides do that the
// route does not say (drift) and what to change. MDP counts. A step that has no slide yet
// (a skeleton) is recorded as unmet by MDP itself.
//
// The slide plan and the tags (2026-12-25, app/story.cjs): a step's plan (@plan — how carefully
// its node is explained, how many slides, minutes, what is added) and its node's tags go with it,
// and the slides are read against them too (aspect `plan`). A deck WITHOUT a route (tags only: the
// meta page's @plan says 道筋なし, or no @step at all) is checked per TAGGED NODE instead: do the
// slides treat each node as it is tagged (a goal reached, a 含める node taught, an おさらい node
// recalled briefly, a 既知 node used without explaining it)? Its units are the nodes (`units:
// 'nodes'`), each read against the whole deck.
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
/** What a step's slides are judged on, in the order a reader meets it. */
const ASPECTS = ['knowledge', 'transition', 'question', 'insight', 'plan', 'order'];
const LIST_MAX = { missing: 12, drift: 8 };

const norm = (t) => String(t == null ? '' : t).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const r3 = (x) => Math.round(x * 1000) / 1000;
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();

/** The text a step's check depends on: its slides as written (its own mark and plan included). */
function stepHash(model, s) {
  return blockHash(s.slides.map((x) => (model.blocks[x] ? model.blocks[x].text : '')).join('\n---\n'));
}
/** A tagged node's check (a deck without a route) depends on every slide and on its tags. */
function nodeUnitHash(model, t) {
  return blockHash(`${JSON.stringify(t.tags)}\n${model.blocks.slice(1).map((b) => b.text).join('\n---\n')}`);
}
/** The node's tags as said to the reader ("ゴール", "既知（前回）"). */
function tagsOf(model, entry) {
  if (!model._tagsByNode) model._tagsByNode = story.tagsByNode(model);
  return (model._tagsByNode.get(story.entryKey(entry)) || []).map((t) => t.name + (t.note ? `（${t.note}）` : ''));
}
/** Whether the deck is checked per tagged node: no route (道筋なし, or no step) but tags. */
const byNodes = (model) => (model.noRoute || !model.steps.length) && model.tags.kinds.some((k) => k.entries.length);
/** The units of a deck without a route: its tagged nodes, each once, numbered. */
function nodeUnits(model) {
  const out = [];
  for (const k of model.tags.kinds) {
    for (const e of k.entries) {
      const key = story.entryKey(e);
      if (out.some((x) => x.key === key)) continue;
      out.push({ key, n: out.length + 1, entry: e.raw, tags: tagsOf(model, e) });
    }
  }
  return out;
}

/** The step a reference names among `steps` (each {n, key}): its number, its key ("#id",
 *  "#id~2", "local:words"), or its node ("#id", "#id（note）", the deck's words = its first
 *  visit). null when none. */
function stepOf(steps, ref) {
  if (ref == null || ref === '') return null;
  const s = String(typeof ref === 'object' ? (ref.key || ref.step || ref.ref || '') : ref).trim();
  if (/^\d+$/.test(s)) return steps.find((x) => x.n === Number(s)) || null;
  const exact = steps.find((x) => x.key === s);
  if (exact) return exact;
  if (s.startsWith('local:')) return null;
  const key = story.entryKey(story.parseEntry(s));
  return steps.find((x) => x.key === key) || null;
}

/** Which steps `want` names: numbers, keys, nodes, "2-5, 7" (default: all). */
function pickSteps(steps, want) {
  if (want == null || want === '' || (Array.isArray(want) && !want.length)) return steps;
  const items = Array.isArray(want) ? want : String(want).split(/[,、，]+|\s+(?=\d)/).map((x) => x.trim()).filter(Boolean);
  const picked = new Set();
  for (const it of items) {
    const s = String(it).trim();
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(s);
    if (range) { for (let k = Number(range[1]); k <= Number(range[2]); k++) { const b = steps.find((x) => x.n === k); if (b) picked.add(b); } continue; }
    const b = stepOf(steps, s);
    if (!b) throw new Error(`No step "${s}" in this deck's story (${story.STEP_REF}).`);
    picked.add(b);
  }
  return steps.filter((b) => picked.has(b));
}

/** A skeleton step's record: MDP writes it (there is nothing to read). */
const skeletonRecord = (lang) => ({ verdict: 'unmet', line: lang === 'en' ? 'No slides yet.' : 'まだスライドがない．', missing: ['slides'], auto: true });

/** A run made before the route was steps (MDP ≤ 1.6: per beat) — not shown, not carried. */
const isStepRun = (r) => !!r && typeof r === 'object' && Array.isArray(r.steps);

// ---- a new run ---------------------------------------------------------------------------------
/**
 * A run of the slide check, before anything is recorded. Every step of the route is in it;
 * `steps` = which to read now (default all) — the others keep what the deck's newest slide
 * check (`previous`) recorded when their slides have not changed since (`carried`), else they
 * are `skipped` (not checked). `onlyChanged`: of those to read, a step whose slides have not
 * changed since keeps its record too. A run thus always says where every step stands.
 */
function newRun({ deck, text, steps, beats, by, job, lang, onlyChanged, previous, now = new Date() }) {
  const model = story.parseDeckStory(norm(text));
  const nodesMode = byNodes(model);
  if (!model.steps.length && !nodesMode) {
    throw new Error('This deck has no story yet: no @step marks the route and no @tag says what it does with each node. Tag the nodes (patch_story tag) and draw the route (patch_story addStep — a step without slides gets an empty slide to fill), then check the slides against it (start_slide_check).');
  }
  const L = lang === 'en' || lang === 'ja' ? lang : model.lang;
  let targets;
  let chosenCount;
  if (nodesMode) {
    // no route: one unit per tagged node, each read against the whole deck
    const units = nodeUnits(model);
    const last = model.blocks.length - 1;
    const want = steps != null ? steps : beats;
    const chosen = new Set(want == null || want === '' || (Array.isArray(want) && !want.length) ? units : pickSteps(units, want));
    chosenCount = chosen.size;
    const empty = model.blocks.slice(1).every((b) => story.isSkeleton(b.text));
    targets = units.map((t) => ({
      key: t.key, n: t.n, entry: t.entry, node: true, tags: t.tags, from: last ? 1 : 0, to: last, h: nodeUnitHash(model, t),
      ...(empty ? { skeleton: true } : {}), ...(chosen.has(t) ? {} : { notAsked: true }),
    }));
  } else {
    const chosen = new Set(pickSteps(model.steps, steps != null ? steps : beats));
    chosenCount = chosen.size;
    targets = model.steps.map((s) => {
      const plan = s.plan ? story.planOut(s.plan) : null;
      const tags = tagsOf(model, s.entry);
      return {
        key: s.key, n: s.n, entry: s.entry.raw,
        from: s.slide, to: story.lastSlideOf(s), h: stepHash(model, s),
        ...(plan ? { plan } : {}), ...(tags.length ? { tags } : {}),
        ...(s.slides.every((x) => story.isSkeleton(model.blocks[x].text)) ? { skeleton: true } : {}),
        ...(chosen.has(s) ? {} : { notAsked: true }),
      };
    });
  }
  const run = {
    id: `slc-${stamp(now)}-${rand()}`, kind: 'slides', at: now.toISOString(), deck, by: by || 'ai',
    ...(job ? { job: String(job) } : {}), lang: L === 'en' ? 'en' : 'ja',
    deckHash: deckHash(text), status: 'running', ...(onlyChanged ? { onlyChanged: true } : {}),
    ...(nodesMode ? { units: 'nodes' } : {}),
    ...(chosenCount < targets.length ? { subset: true } : {}),
    steps: targets, records: {}, overall: null,
  };
  const prev = isStepRun(previous) && previous.kind === 'slides' && (previous.units || 'steps') === (run.units || 'steps') ? previous : null;
  for (const t of targets) {
    const asked = !t.notAsked;
    delete t.notAsked;
    if (t.skeleton) { run.records[t.key] = skeletonRecord(run.lang); continue; }   // MDP reads it
    if (asked && !onlyChanged) continue;                                           // to read
    const old = prev && prev.steps.find((x) => x.key === t.key);
    const rec = old && prev.records && prev.records[old.key];
    if (old && rec && old.h === t.h && !rec.auto) { run.records[t.key] = { ...rec, carried: true }; t.carried = true; }
    else if (!asked) t.skipped = true;
  }
  if (complete(run)) run.status = 'done';
  return run;
}
/** Every step to read has its record (a skipped one is not to read). */
const complete = (run) => run.steps.every((t) => t.skipped || run.records[t.key]);

// ---- recording -----------------------------------------------------------------------------------
function verdictOf(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (VERDICTS.includes(s)) return s;
  if (VERDICT_ALIAS[s]) return VERDICT_ALIAS[s];
  return null;
}
const strList = (v, max) => (v == null ? [] : (Array.isArray(v) ? v : [v])).map(oneLine).filter(Boolean).slice(0, max);
/** The entries of a batch: `steps` (or `beats`, as MDP ≤ 1.6 named them). */
const entriesOf = (input) => { const v = input.steps != null ? input.steps : input.nodes != null ? input.nodes : input.beats; return Array.isArray(v) ? v : v ? [v] : []; };
const refOf = (e) => (e.step != null ? e.step : e.node != null ? e.node : e.beat != null ? e.beat : e.key != null ? e.key : e.id);
/** How a unit is named in a message: its step's number, or its node (a deck without a route). */
const unitName = (t) => (t.node ? `node ${t.key}` : `step ${t.n}`);

/**
 * One batch of results: `steps` = [{step (number, key or node), verdict, line, missing, drift,
 * suggestion}], `overall` {line}, `done`. A step recorded again replaces its record.
 */
function record(run, input) {
  const errors = [];
  const warnings = [];
  let recorded = 0;
  for (const e of entriesOf(input)) {
    if (!e || typeof e !== 'object') { errors.push('an entry is not an object'); continue; }
    const key = refOf(e);
    const t = stepOf(run.steps, key);
    if (!t) { errors.push(`${run.units === 'nodes' ? 'node' : 'step'} "${key}" is not one this check reads (${run.steps.map((x) => `${x.n} ${x.key}`).join(', ')})`); continue; }
    if (t.skeleton) { warnings.push(`${unitName(t)} has no slides yet — MDP recorded it as unmet`); continue; }
    delete t.skipped;
    const verdict = verdictOf(e.verdict);
    if (!verdict) { errors.push(`${unitName(t)}: verdict is met, partly or unmet — not "${e.verdict}"`); continue; }
    const line = oneLine(e.line);
    if (!line) { errors.push(`${unitName(t)}: give a line (one short sentence, the gist)`); continue; }
    if (lineWidth(line) > LINE_MAX * 1.5) warnings.push(`${unitName(t)}: the line is long (${Math.round(lineWidth(line))} wide; about ${LINE_MAX} is meant) — kept`);
    const missing = strList(e.missing, LIST_MAX.missing);
    const drift = strList(e.drift, LIST_MAX.drift);
    if (verdict !== 'met' && !missing.length && !drift.length) warnings.push(`${unitName(t)}: ${verdict} without "missing" or "drift" — say what is not carried`);
    const suggestion = String(e.suggestion == null ? '' : e.suggestion).trim();
    // a deck without a route: the slides where the node is treated
    const where = t.node && e.slides != null ? (Array.isArray(e.slides) ? e.slides : String(e.slides).split(/[,、，\s]+/)).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 30) : [];
    run.records[t.key] = { verdict, line, ...(missing.length ? { missing } : {}), ...(drift.length ? { drift } : {}), ...(suggestion ? { suggestion } : {}), ...(where.length ? { slides: where } : {}) };
    delete t.carried;
    recorded++;
  }
  if (input.overall != null) {
    const o = typeof input.overall === 'string' ? { line: input.overall } : input.overall;
    const line = oneLine(o && o.line);
    if (line) run.overall = { line, ...(o.summary ? { summary: String(o.summary).trim() } : {}) };
    else warnings.push('overall without a line — not kept');
  }
  const missingSteps = run.steps.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.n);
  if (input.done) {
    if (missingSteps.length) warnings.push(run.units === 'nodes' ? `done, but ${missingSteps.length} node(s) were not recorded` : `done, but step(s) ${story.numsText(missingSteps)} were not recorded`);
    if (!run.overall) warnings.push('done without "overall"');
    run.status = 'done';
  } else if (!missingSteps.length && run.overall) run.status = 'done';
  run.updatedAt = new Date().toISOString();
  return { recorded, ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), missing: missingSteps, runStatus: run.status };
}

// ---- numbers --------------------------------------------------------------------------------------
function metrics(run) {
  const per = run.steps.map((t) => {
    const r = run.records[t.key];
    return { key: t.key, n: t.n, entry: t.entry, verdict: r ? r.verdict : null, ...(r && r.carried ? { carried: true } : {}), ...(r && r.auto ? { auto: true } : {}), ...(t.skipped && !r ? { skipped: true } : {}) };
  });
  const recorded = per.filter((p) => p.verdict).length;
  const count = (v) => per.filter((p) => p.verdict === v).length;
  const met = count('met');
  return {
    ...(run.units === 'nodes' ? { units: 'nodes' } : {}),
    steps: per.length, recorded, met, partly: count('partly'), unmet: count('unmet'), short: count('partly') + count('unmet'),
    skeletons: run.steps.filter((t) => t.skeleton).length, skipped: per.filter((p) => p.skipped).length,
    ...(recorded ? { metShare: r3(met / per.length) } : {}),
    perStep: per,
  };
}

/** The run against the deck as it is now: where each step is (`located`: now = its key now or
 *  null when gone; changed = its slides changed since), `stale` (the deck changed),
 *  `unchecked` = the steps of the route now that no record of this run covers (skipped, or
 *  added since). */
function view(run, text) {
  const model = story.parseDeckStory(norm(text));
  const nodesNow = run.units === 'nodes' ? nodeUnits(model) : null;
  const located = run.steps.map((t) => {
    if (nodesNow) {
      const x = nodesNow.find((y) => y.key === t.key);
      if (!x) return { key: t.key, now: null, changed: true };
      return { key: t.key, now: x.key, n: x.n, changed: nodeUnitHash(model, x) !== t.h };
    }
    const s = model.steps.find((x) => x.key === t.key);
    if (!s) return { key: t.key, now: null, changed: true };
    return { key: t.key, now: s.key, n: s.n, from: s.slide, to: story.lastSlideOf(s), changed: stepHash(model, s) !== t.h };
  });
  const missing = run.steps.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.key);
  const covered = new Set(located.filter((l, i) => l.now && run.records[run.steps[i].key]).map((l) => l.now));
  // a check of the other kind (per step / per node) than the deck needs now covers nothing
  const unitsNow = byNodes(model) ? 'nodes' : 'steps';
  const unchecked = unitsNow !== (run.units || 'steps') ? (unitsNow === 'nodes' ? nodeUnits(model) : model.steps).map((s) => s.key)
    : (nodesNow || model.steps).filter((s) => !covered.has(s.key)).map((s) => s.key);
  return {
    ...run,
    metrics: metrics(run),
    located,
    stale: deckHash(text) !== run.deckHash,
    changedSteps: located.filter((l) => l.changed).map((l) => l.key),
    unchecked,
    ...(unitsNow !== (run.units || 'steps') ? { otherUnits: unitsNow } : {}),
    ...(missing.length ? { missing } : {}),
  };
}

function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: 'slides', ...(run.units === 'nodes' ? { units: 'nodes' } : {}), at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    status: run.status, ...(run.onlyChanged ? { onlyChanged: true } : {}),
    metrics: { steps: m.steps, recorded: m.recorded, met: m.met, partly: m.partly, unmet: m.unmet, short: m.short, ...(m.skipped ? { skipped: m.skipped } : {}), ...(m.metShare != null ? { metShare: m.metShare } : {}) },
    ...(run.overall ? { overall: run.overall.line } : {}),
  };
}

// ---- the records ------------------------------------------------------------------------------------
/** The runs of this check, newest first — only those made per step (a run of MDP ≤ 1.6 was
 *  per beat; the route it judged is gone, and its records are dropped with the next run). */
function runsOf(ai) {
  const c = ai && ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  return Array.isArray(c.slides) ? c.slides.filter(isStepRun) : [];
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
  'You check whether this deck\'s SLIDES carry its STORY. The story is the route the deck takes through its knowledge graphs: on the meta page the story sheet (@story — its goals, what is assumed known, and the author\'s notes: the audience\'s questions, the insights, the conclusion), on the slides the STEPS (@step — one knowledge node each, numbered in the deck\'s order: the route connects them). A step runs from its slide to the slide before the next step.',
  '1. get_story {path} — the sheet, every step with its node and its slides; get_knowledge {path} — what each node is (its summary and content) and how the nodes relate.',
  '2. For each step of `steps` to read (the ones marked `skeleton` have no slides yet — MDP has recorded them; `carried` ones keep the last check\'s record; `skipped` ones were not asked for), read its slides as the audience meets them: read_deck {path, slides: [from … to], story: false} (the story\'s marks left out — get_story gave the route), get_narration for the lines as spoken, render_slide_image when a figure or the layout matters. Judge as its audience would, from what is on the screen and said in the script:',
  '   - knowledge: is the step\'s node taught (or, when the sheet assumes it known, recalled) there as the knowledge graph says it is?',
  '   - transition: does the audience see why this node comes after the previous step\'s — the relation between the two, or the question that leads on?',
  '   - question: when the sheet names the audience\'s question at this point, do the slides raise it before they answer it?',
  '   - insight: when the sheet names what should land here, can the audience reach it from what is shown and said?',
  '   - plan: when the step has a plan (`plan`: how carefully — light / normal / careful —, how many slides, minutes, what is added: an exercise, a prediction …) or its node has tags (`tags`: ゴール, 含める, おさらい, 既知 …), do the slides follow them — the care, the count, the extras planned; a 既知 node used without explaining it, an おさらい node only recalled?',
  '3. Record per step: verdict met (the slides carry the step) | partly (some of it) | unmet (the slides do something else); line = ONE short sentence, the gist (about 40 full-width characters); missing = what is not carried, each starting with knowledge, transition, question, insight or plan (a few words after a colon when they help: "transition: why the variance comes next is never said", "plan: the exercise planned is not there"); drift = what the slides do that the route does not say (another question, knowledge off the route, much more than planned) — the person decides whether the story or the slides change; suggestion = what to change, the slides, the plan or the route (Markdown; formulas as \\(…\\), never Unicode).',
  '4. record_slide_check {path, run, steps: [{step, verdict, line, missing, drift, suggestion}]} every few steps (the person watches the results arrive; a step is named by its number or its key), and at the end overall {line: one sentence on how well the slides carry the story} with done: true.',
  'Do not change the deck or its story — the person (or the next step of a strategy) decides. Write in the language of the deck.',
];
// a deck without a route (tags only): per tagged node, against the whole deck
const NODE_PROCEDURE = [
  'You check whether this deck\'s SLIDES treat each knowledge node as its TAGS say. This deck has no route (its meta page\'s @plan says 道筋なし, or it has no @step): its story is the tags alone — ゴール (where the talk arrives), 含める (taught here), おさらい (known already, recalled briefly), 既知 (assumed known: used, not explained) and kinds of the deck\'s own (their meaning in brackets).',
  '1. get_story {path} — the tags and the goals, `earlier` (what the decks before this one covered); get_knowledge {path} — what each node is (its summary and content) and how the nodes relate.',
  '2. Read the whole deck as its audience meets it: read_deck {path, story: false}, get_narration for the lines as spoken, render_slide_image when a figure or the layout matters. Then judge, for each node of `nodes` to read (`carried` ones keep the last check\'s record; `skipped` ones were not asked for):',
  '   - ゴール: does the talk arrive there — can the audience say it at the end?',
  '   - 含める: is it taught as the knowledge graph says it is, at a point where what it needs is already there?',
  '   - おさらい: is it recalled briefly where it is used, without a lesson of its own?',
  '   - 既知: is it used without explaining it — and not explained at length after all?',
  '3. Record per node: verdict met | partly | unmet; line = ONE short sentence, the gist (about 40 full-width characters); slides = the slides where it is treated (numbers); missing = what is not done as tagged, each starting with knowledge, order or plan and a few words after a colon; drift = what the slides do with it that the tags do not say (a 既知 node explained at length, a 含める node only named); suggestion = what to change (Markdown; formulas as \\(…\\)).',
  '4. record_slide_check {path, run, steps: [{node, verdict, line, slides, missing, drift, suggestion}]} every few nodes, and at the end overall {line: one sentence on how well the slides follow the tags} with done: true.',
  'Do not change the deck or its tags — the person (or the next step of a strategy) decides. Write in the language of the deck.',
];
function instructionsOf(run) {
  if (run.units === 'nodes') {
    return {
      procedure: NODE_PROCEDURE.join('\n'),
      nodes: run.steps.map((t) => ({ n: t.n, node: t.key, tags: t.tags || [], ...(t.skeleton ? { skeleton: 'the deck has no slides yet' } : {}), ...(t.carried ? { carried: true } : {}), ...(t.skipped ? { skipped: 'not asked this time' } : {}), ...(run.records[t.key] && !t.carried && !t.skeleton ? { recorded: true } : {}) })),
    };
  }
  return {
    procedure: PROCEDURE.join('\n'),
    steps: run.steps.map((t) => ({ step: t.n, key: t.key, node: t.entry, slides: t.from === t.to ? [t.from] : [t.from, t.to], ...(t.plan ? { plan: t.plan } : {}), ...(t.tags ? { tags: t.tags } : {}), ...(t.skeleton ? { skeleton: true } : {}), ...(t.carried ? { carried: true } : {}), ...(t.skipped ? { skipped: 'not asked this time' } : {}), ...(run.records[t.key] && !t.carried && !t.skeleton ? { recorded: true } : {}) })),
  };
}

module.exports = {
  KEEP, VERDICTS, ASPECTS, newRun, record, metrics, view, summary, runsOf, findRun, putRun, removeRun,
  instructionsOf, pickSteps, stepOf, stepHash, isStepRun, byNodes, nodeUnits,
};

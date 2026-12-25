'use strict';
// Where a deck stands on the author's four steps (2026-12-20: 「知識グラフの作り込み(MCP経由で
// AIを適宜使いながら)→今回のスライドで採用するストーリーの経路や関連を経路を引く(MCPも)→スライド
// 作成(MCP経由でAIが。あるいは、作られたスライドがストーリーを満たすか？をチェック)→試行錯誤
// (ペルソナ、ストラテジーも活用しつつ)を流れとしたい。」):
//   ① knowledge — the knowledge graphs the deck routes through (@knowledge), and the
//                 knowledge check: is each graph right and whole? (app/knowledgeChecks.cjs)
//   ② route     — the story: the sheet (goals, assumed, the author's notes) and the steps (@step:
//                 one knowledge node each, numbered in the deck's order), side paths, and the
//                 story check: does the route hold for its audience? (app/storyChecks.cjs)
//   ③ slides    — every step has its slides, and they carry it (the slide check, app/slideChecks.cjs)
//   ④ iterate   — trial and error with the personas' checks and the strategies
// Each of ① ② ③ is made, then checked (the author, 2026-12-20: 「先に、知識グラフとストーリーの
// チェックを実装しよう」): a phase is done when its check is done, covers everything as it is now
// and found nothing to fix.
// SIX phases since 2026-12-25 (the author: 「タグ付け→ストーリー（経路）の設計→スライド計画（補足や
// 演習などの追加，1つのノードをどのくらいの丁寧さで解説するか，何枚使うかの設計も含む）というながれ」):
//   knowledge → tags (@tag: what the deck does with each node; the tag check, app/tagChecks.cjs)
//   → route → plan (@plan: each step's care, slides, minutes, extras; the plan check,
//   app/planChecks.cjs) → slides → iterate.
// A deck may go without a route (the meta page's @plan says 道筋なし): route and plan are then
// `skipped`, and the slides are checked against the tags, node by node.
// Pure: the caller passes what it read. The same answer for the Story panel (its step bar)
// and for an AI (get_story → `flow`). States: todo (nothing yet), doing (begun, or done
// but not checked), warn (something to fix), done, skipped (left out by the deck's choice).
// iterate is never done: it goes on while the person wants.

const PHASES = ['knowledge', 'tags', 'route', 'plan', 'slides', 'iterate'];

const NEXT_TEXT = {
  knowledge: 'Build up the knowledge graph first — what the deck needs, as nodes (content, sources, a level) and relations named in words: get_knowledge / patch_knowledge (a new graph: create: true, then patch_story setKnowledgeFiles attaches it); fix what its check reports as errors. A graph read through a git link cannot be changed here: its errors go to the people who keep it.',
  'knowledge.check': 'Check the knowledge graph: start_knowledge_check {path: <the deck>} — an AI reads each graph whole (content, missing knowledge, links, granularity, sources) and records findings, with the patch_knowledge operations that fix them.',
  'knowledge.fix': 'Fix what the knowledge check found (its major findings first): apply a finding\'s operations (record_knowledge_check {apply: [n]}) or change the graph with patch_knowledge and mark it applied; dismiss what you judge wrong. Then check again.',
  route: 'Draw the route on the graph: the story sheet (goals, what is assumed known, the audience\'s questions and what should land) and the steps — one knowledge node each, in the order the talk visits them, numbered by the slides\' order — patch_story (addStep; a step without slides gets an empty slide to fill), then analyze_story and fix its errors.',
  'route.convert': 'This deck\'s story is in the old form (@beat: several nodes and fields per beat). Convert it: patch_story {op: "convertBeats"} — each beat becomes one @step per node where it was, its fields go into the story sheet.',
  tags: 'Tag the knowledge nodes: say on the meta page what this deck does with each — patch_story {op: "tag", kind: "ゴール" | "含める" | "おさらい" | "既知" (or a kind of the deck\'s own, with its meaning: defineTag), node | entries} (where the talk arrives, what is taught here, what is known and only recalled, what is assumed known). What is known to this audience depends on the lectures before this one: get_story → `earlier` says what the decks before it covered.',
  'tags.fromRoute': 'This deck has a route but no tags yet: patch_story {op: "routeToTags"} tags every graph node the route visits 含める (the goals and what is assumed known in the sheet are tags already); then adjust them — ゴール, おさらい, 既知 — and check them.',
  'tags.check': 'Check the tags: start_tag_check — an AI reads them against the audience personas, the graphs and the decks before this one (is a 既知 node really known? does a goal need a node no tag names?) and records per node whether its tag is right.',
  'tags.fix': 'Fix what the tag check found (a node tagged wrongly — its `kind` says which kind fits —, a node the goals need that no tag names — `missing`) with patch_story tag / untag, then check again with start_tag_check {onlyChanged: true}.',
  'route.check': 'Check the story itself, before (or apart from) the slides: start_story_check — an AI walks the route as its audience, step by step, and records whether each step holds (sound / weak / broken) and whether the sheet\'s goals are reached.',
  'route.fix': 'Mend the steps the story check found weak or broken (its issues and suggestions: a step added, moved, removed or replaced, a line of the sheet) with patch_story, then check again with start_story_check {onlyChanged: true}.',
  plan: 'Plan the slides step by step: patch_story {op: "setPlan", step, depth: 軽く | ふつう | 丁寧, slides, minutes, extras: ["演習: …（2 分）", …]} — how carefully each node is explained, how many slides it takes (0 = it shares a slide), its minutes and what is added (an exercise, a supplement, a quiz, a prediction); the deck\'s budget: {op: "setDeckPlan", minutes}. A step without a plan takes the depth its tags suggest (ゴール → 丁寧, 含める → ふつう, おさらい / 既知 → 軽く).',
  'plan.check': 'Check the plan: start_plan_check — an AI judges each step\'s plan against the audience, the folder\'s paradigms and the budget, and records whether it fits, with a proposal where it does not.',
  'plan.fix': 'Fix what the plan check found: write its proposals (patch_story setPlan — a proposal is a plan as it is) or change the plan otherwise, then check again with start_plan_check {onlyChanged: true}.',
  'slides.make': 'Make the slides step by step: patch_story setStepSlides writes a step\'s slides (its mark stays on the first; as many as its plan says); a step still marked skeleton has none yet. To fill them by hand: patch_story {op: "realizePlan"} prepares the empty slides each step\'s plan asks for.',
  'slides.makeNodes': 'This deck has no route: write its slides so that they treat each node as it is tagged (a goal reached, a 含める node taught, an おさらい node recalled, a 既知 node used without explaining it) — write_deck / patch_deck.',
  'slides.check': 'Check whether the slides carry the story: start_slide_check (each step\'s slides against its node, the step before it, its plan and what the sheet says about that point; a deck without a route: each tagged node against the whole deck).',
  'slides.fix': 'Fix the steps the slide check found short (its missing / drift / suggestion), then check again with start_slide_check {onlyChanged: true}.',
  iterate: 'Try it on the personas and iterate: start_persona_check (audience, presenter), a strategy (start_strategy), the review loop.',
};

const slimCheck = (v) => (v ? {
  id: v.id, at: v.at, status: v.status, ...(v.stale ? { stale: true } : {}),
  ...(v.metrics && v.metrics.cells ? { cells: v.metrics.cells, met: v.metrics.met, metShare: v.metrics.metShare, weightedMet: v.metrics.weightedMet } : {}),
  ...(v.metrics && v.metrics.mastery != null ? { mastery: v.metrics.mastery } : {}),
} : null);

/**
 * `input` = {
 *   view        storyService.view(...) result: {view: storyView, knowledge: [kgSummary]}
 *   knowledgeChecks  [{path, check: knowledgeChecks.view(the graph's newest check) | null}]
 *               — one per readable graph
 *   tagCheck    tagChecks.view(the newest tag check) | null
 *   storyCheck  storyChecks.view(the newest story check) | null
 *   planCheck   planChecks.view(the newest plan check) | null
 *   slideCheck  slideChecks.view(the newest slide check) | null
 *   audience / presenter   personaChecks.view(the newest check of the kind) | null
 *   strategy    strategy.runSummary(the newest run) | null
 * }
 */
function flowStatus(input = {}) {
  const sv = (input.view && input.view.view) || { steps: [], branches: [], analysis: { summary: {} } };
  const s = (sv.analysis && sv.analysis.summary) || {};
  const kgs = (input.view && input.view.knowledge) || [];
  const ok = kgs.filter((k) => k.ok);

  // ① the knowledge graphs, and their check
  const nodes = ok.reduce((a, k) => a + (k.nodes || 0), 0);
  const edges = ok.reduce((a, k) => a + (k.edges || 0), 0);
  const unreadable = kgs.length - ok.length;
  // a graph read through a git link is kept up in its repository (changed in a clone of it and
  // pushed): MDP may check it, but it does not hold step ① up here — nor a graph MDP has no place
  // to keep checks for (noChecks: the workspace itself is in its git working copy)
  const kcAll = (input.knowledgeChecks || []).filter((x) => x && x.path);
  const kc = kcAll.filter((x) => !x.readOnly && !x.noChecks);
  const kcDone = kc.filter((x) => x.check && x.check.status === 'done');
  const kcFresh = kcDone.filter((x) => !x.check.stale);
  const sum = (list, key) => list.reduce((a, x) => a + ((x.check.metrics && x.check.metrics[key]) || 0), 0);
  const kcheck = kc.length || kcAll.length ? {
    graphs: kc.length, checked: kcDone.length, fresh: kcFresh.length, ...(kcAll.length > kc.length ? { notHere: kcAll.length - kc.length } : {}),
    running: kc.filter((x) => x.check && x.check.status === 'running').length,
    open: sum(kcDone, 'open'), major: sum(kcDone, 'major'),
    ...(kcDone.length ? { at: kcDone.map((x) => x.check.at).sort().pop() } : {}),
  } : null;
  // the graphs' own errors — of the graphs that can be fixed here
  const fixedElsewhere = new Set(kgs.filter((k) => k.readOnly).map((k) => k.written || k.path));
  const kgErrors = ((sv.analysis && sv.analysis.findings) || [])
    .filter((f) => f.level === 'error' && f.code.startsWith('kg-') && f.code !== 'kg-unreadable' && !fixedElsewhere.has(f.params && f.params.graph)).length;
  let kState;
  let kNext;
  if (!kgs.length) { kState = 'todo'; kNext = 'knowledge'; }
  else if (unreadable || kgErrors) { kState = 'warn'; kNext = 'knowledge'; }
  else if (!nodes) { kState = 'doing'; kNext = 'knowledge'; }
  else if (kc.length && (!kcheck || kcheck.fresh < kc.length)) { kState = 'doing'; kNext = 'knowledge.check'; }
  else if (kcheck && kcheck.major) { kState = 'warn'; kNext = 'knowledge.fix'; }
  else { kState = 'done'; kNext = null; }
  const knowledge = {
    key: 'knowledge', state: kState,
    graphs: ok.length, nodes, edges, unreadable, kgErrors, kgWarnings: s.kgWarnings || 0, visited: s.visited || 0, check: kcheck,
  };

  const steps = sv.steps || [];
  const findings = (sv.analysis && sv.analysis.findings) || [];
  const noRoute = !!sv.noRoute;

  // the tags, and the tag check
  const tagged = s.tagged || 0;
  const tc = input.tagCheck || null;
  const tcm = tc && tc.metrics ? tc.metrics : null;
  const tcheck = tc ? {
    id: tc.id, at: tc.at, status: tc.status, nodes: tcm.nodes, recorded: tcm.recorded, right: tcm.right, doubtful: tcm.doubtful, wrong: tcm.wrong,
    missing: (tc.missingNow || []).length, ...(tcm.rightShare != null ? { rightShare: tcm.rightShare } : {}),
    ...(tc.stale ? { stale: true } : {}), changed: (tc.changedNodes || []).length, unchecked: (tc.unchecked || []).length,
  } : null;
  const tagProblems = findings.filter((f) => (f.code === 'tag-malformed' || f.code === 'tag-conflict') && f.level !== 'info').length;
  let tState;
  let tNext;
  // a route over graph nodes gives tags at once (routeToTags; the deck's own words get none)
  const routedGraph = steps.some((x) => x.entry && x.entry.ref);
  if (!tagged) { tState = 'todo'; tNext = routedGraph && !noRoute && !sv.oldBeats ? 'tags.fromRoute' : 'tags'; }
  else if (tagProblems) { tState = 'warn'; tNext = 'tags'; }
  else if (!tcheck || tcheck.status !== 'done' || tcheck.changed || tcheck.unchecked) { tState = 'doing'; tNext = 'tags.check'; }
  else if (tcheck.doubtful || tcheck.wrong || tcheck.missing) { tState = 'warn'; tNext = 'tags.fix'; }
  else { tState = 'done'; tNext = null; }
  const tags = {
    key: 'tags', state: tState, tagged, counts: s.tagCounts || {}, kinds: s.tagKinds || 0, problems: tagProblems, check: tcheck,
  };

  // the route, and the story check
  const goals = s.goals || 0;
  const stc = input.storyCheck || null;
  const stm = stc && stc.metrics ? stc.metrics : null;
  const rcheck = stc ? {
    id: stc.id, at: stc.at, status: stc.status, steps: stm.steps, recorded: stm.recorded, sound: stm.sound, weak: stm.weak, broken: stm.broken,
    ...(stm.soundShare != null ? { soundShare: stm.soundShare } : {}), ...(stm.sheet ? { sheet: stm.sheet } : {}),
    ...(stc.stale ? { stale: true } : {}),
    changed: (stc.changedSteps || []).length + (stc.sheetChanged ? 1 : 0), unchecked: (stc.unchecked || []).length,
  } : null;
  let rState;
  let rNext;
  if (noRoute) { rState = 'skipped'; rNext = null; }
  else if (sv.oldBeats) { rState = 'warn'; rNext = 'route.convert'; }
  else if (!steps.length) { rState = sv.sheet ? 'doing' : 'todo'; rNext = 'route'; }
  else if (s.errors) { rState = 'warn'; rNext = 'route'; }
  else if (!rcheck || rcheck.status !== 'done' || rcheck.changed || rcheck.unchecked) { rState = 'doing'; rNext = 'route.check'; }
  else if (rcheck.weak || rcheck.broken || rcheck.sheet === 'weak' || rcheck.sheet === 'broken') { rState = 'warn'; rNext = 'route.fix'; }
  else { rState = 'done'; rNext = null; }
  const route = {
    key: 'route', state: rState,
    steps: steps.length, branches: (sv.branches || []).length, sheet: !!sv.sheet, ...(sv.oldBeats ? { oldBeats: sv.oldBeats } : {}), ...(noRoute ? { noRoute: true } : {}),
    errors: s.errors || 0, warnings: s.warnings || 0, goals, goalsReached: s.goalsReached || 0, inNoStep: s.slidesInNoStep || 0,
    check: rcheck,
  };

  // the slide plan, and the plan check
  const planned = steps.filter((x) => x.plan).length;
  const pv = sv.plan || {};
  const pc = input.planCheck || null;
  const pcm = pc && pc.metrics ? pc.metrics : null;
  const pcheck = pc ? {
    id: pc.id, at: pc.at, status: pc.status, steps: pcm.steps, recorded: pcm.recorded, fits: pcm.fits, more: pcm.more, less: pcm.less, rethink: pcm.rethink,
    ...(pcm.fitShare != null ? { fitShare: pcm.fitShare } : {}), ...(pcm.budget ? { budget: pcm.budget } : {}),
    ...(pc.stale ? { stale: true } : {}), changed: (pc.changedSteps || []).length, unchecked: (pc.unchecked || []).length,
  } : null;
  const planProblems = findings.filter((f) => (f.code === 'plan-misplaced' || f.code === 'plan-dup' || f.code === 'plan-over-budget') && f.level !== 'info').length;
  let pState;
  let pNext;
  if (noRoute) { pState = 'skipped'; pNext = null; }
  else if (!steps.length || (!planned && pv.budget == null && !pcheck)) { pState = 'todo'; pNext = 'plan'; }
  else if (planProblems) { pState = 'warn'; pNext = 'plan'; }
  else if (!pcheck || pcheck.status !== 'done' || pcheck.changed || pcheck.unchecked) { pState = 'doing'; pNext = 'plan.check'; }
  else if (pcheck.more || pcheck.less || pcheck.rethink || pcheck.budget === 'over' || pcheck.budget === 'under') { pState = 'warn'; pNext = 'plan.fix'; }
  else { pState = 'done'; pNext = null; }
  const plan = {
    key: 'plan', state: pState, steps: steps.length, planned, slides: pv.slides || 0, minutes: pv.minutes || 0,
    ...(pv.budget != null ? { budget: pv.budget } : {}), ...(pv.over ? { over: true } : {}), problems: planProblems, check: pcheck,
  };

  // the slides: made, and carrying the story (the slide check) — per tagged node without a route
  const skeletons = steps.filter((b) => b.skeleton).length;
  const sc = input.slideCheck || null;
  const scm = sc && sc.metrics ? sc.metrics : null;
  const check = sc ? {
    id: sc.id, at: sc.at, status: sc.status, ...(sc.units === 'nodes' ? { units: 'nodes' } : {}), steps: scm.steps, recorded: scm.recorded, met: scm.met, partly: scm.partly, unmet: scm.unmet,
    ...(scm.metShare != null ? { metShare: scm.metShare } : {}),
    ...(sc.stale ? { stale: true } : {}), changed: (sc.changedSteps || []).length, unchecked: (sc.unchecked || []).length,
  } : null;
  const byNodes = noRoute || (!steps.length && tagged > 0);
  let slidesState;
  let slidesNext;
  if (byNodes) {
    if (!(s.contentSlides || 0)) { slidesState = 'todo'; slidesNext = 'slides.makeNodes'; }
    else if (!check || check.units !== 'nodes' || check.status !== 'done' || check.changed || check.unchecked) { slidesState = 'doing'; slidesNext = 'slides.check'; }
    else if (check.partly || check.unmet) { slidesState = 'warn'; slidesNext = 'slides.fix'; }
    else { slidesState = 'done'; slidesNext = null; }
  } else if (!steps.length || skeletons === steps.length) { slidesState = 'todo'; slidesNext = 'slides.make'; }
  else if (skeletons) { slidesState = 'doing'; slidesNext = 'slides.make'; }
  else if (!check || check.units === 'nodes' || check.status !== 'done' || check.changed || check.unchecked) { slidesState = 'doing'; slidesNext = 'slides.check'; }
  else if (check.partly || check.unmet) { slidesState = 'warn'; slidesNext = 'slides.fix'; }
  else { slidesState = 'done'; slidesNext = null; }
  const slides = {
    key: 'slides', state: slidesState, steps: steps.length, skeletons, contentSlides: s.contentSlides || 0, ...(byNodes ? { units: 'nodes', nodes: tagged } : {}), check,
  };

  // trial and error
  const audience = slimCheck(input.audience);
  const presenter = slimCheck(input.presenter);
  const st = input.strategy || null;
  const strategy = st ? { id: st.id, title: st.title, status: st.status, round: st.round, ...(st.current ? { current: st.current } : {}) } : null;
  const iterate = {
    key: 'iterate', state: audience || presenter || strategy ? 'doing' : 'todo', audience, presenter, strategy,
  };

  const phases = [knowledge, tags, route, plan, slides, iterate];
  // the next step: the first that is neither done nor left out (a warn first of all in its place)
  let next = 'iterate';
  let nextKey = 'iterate';
  const nextOf = { knowledge: kNext, tags: tNext, route: rNext, plan: pNext, slides: slidesNext };
  for (const p of phases.slice(0, 5)) {
    if (p.state === 'done' || p.state === 'skipped') continue;
    next = p.key;
    nextKey = nextOf[p.key] || p.key;
    break;
  }
  // a deck in the old form is converted before anything else (the step operations wait for it)
  if (rNext === 'route.convert' && next !== 'knowledge') { next = 'route'; nextKey = 'route.convert'; }
  return { phases, next, nextKey, nextText: NEXT_TEXT[nextKey] || NEXT_TEXT[next] };
}

module.exports = { PHASES, NEXT_TEXT, flowStatus };

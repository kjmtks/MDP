'use strict';
// Where a deck stands on the author's four steps (2026-12-20: 「知識グラフの作り込み(MCP経由で
// AIを適宜使いながら)→今回のスライドで採用するストーリーの経路や関連を経路を引く(MCPも)→スライド
// 作成(MCP経由でAIが。あるいは、作られたスライドがストーリーを満たすか？をチェック)→試行錯誤
// (ペルソナ、ストラテジーも活用しつつ)を流れとしたい。」):
//   ① knowledge — the knowledge graphs the deck routes through (@knowledge), and the
//                 knowledge check: is each graph right and whole? (app/knowledgeChecks.cjs)
//   ② route     — the story: the sheet (goals, assumed) and the beats (@beat), side paths,
//                 and the story check: does the route hold for its audience? (app/storyChecks.cjs)
//   ③ slides    — every beat has its slides, and they carry it (the slide check, app/slideChecks.cjs)
//   ④ iterate   — trial and error with the personas' checks and the strategies
// Each of ① ② ③ is made, then checked (the author, 2026-12-20: 「先に、知識グラフとストーリーの
// チェックを実装しよう」): a phase is done when its check is done, covers everything as it is now
// and found nothing to fix.
// Pure: the caller passes what it read. The same answer for the Story panel (its step bar)
// and for an AI (get_story → `flow`). States: todo (nothing yet), doing (begun, or done
// but not checked), warn (something to fix), done. ④ is never done: it goes on while the
// person wants.

const PHASES = ['knowledge', 'route', 'slides', 'iterate'];

const NEXT_TEXT = {
  knowledge: 'Build up the knowledge graph first — what the deck needs, as nodes (content, sources, a level) and relations named in words: get_knowledge / patch_knowledge (a new graph: create: true, then patch_story setKnowledgeFiles attaches it); fix what its check reports as errors. A graph read through a git link cannot be changed here: its errors go to the people who keep it.',
  'knowledge.check': 'Check the knowledge graph: start_knowledge_check {path: <the deck>} — an AI reads each graph whole (content, missing knowledge, links, granularity, sources) and records findings, with the patch_knowledge operations that fix them.',
  'knowledge.fix': 'Fix what the knowledge check found (its major findings first): apply a finding\'s operations (record_knowledge_check {apply: [n]}) or change the graph with patch_knowledge and mark it applied; dismiss what you judge wrong. Then check again.',
  route: 'Draw the route on the graph: the story sheet (goals, what is assumed known) and a beat per stretch of slides with the knowledge it visits, the audience\'s question, the insight and the link — patch_story (addBeat; a beat without slides gets an empty slide to fill), then analyze_story and fix its errors.',
  'route.check': 'Check the story itself, before (or apart from) the slides: start_story_check — an AI walks the route as its audience, beat by beat, and records whether each beat holds (sound / weak / broken) and whether the sheet\'s goals are reached.',
  'route.fix': 'Mend the beats the story check found weak or broken (its issues and suggestions) with patch_story, then check again with start_story_check {onlyChanged: true}.',
  'slides.make': 'Make the slides beat by beat: patch_story setBeatSlides writes a beat\'s slides (its mark stays on the first); a beat still marked skeleton has none yet.',
  'slides.check': 'Check whether the slides carry the story: start_slide_check (each beat\'s slides against its knowledge, question, device, insight and link).',
  'slides.fix': 'Fix the beats the slide check found short (its missing / drift / suggestion), then check again with start_slide_check {onlyChanged: true}.',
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
 *   storyCheck  storyChecks.view(the newest story check) | null
 *   slideCheck  slideChecks.view(the newest slide check) | null
 *   audience / presenter   personaChecks.view(the newest check of the kind) | null
 *   strategy    strategy.runSummary(the newest run) | null
 * }
 */
function flowStatus(input = {}) {
  const sv = (input.view && input.view.view) || { beats: [], branches: [], analysis: { summary: {} } };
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

  // ② the route, and the story check
  const beats = sv.beats || [];
  const goals = s.goals || 0;
  const stc = input.storyCheck || null;
  const stm = stc && stc.metrics ? stc.metrics : null;
  const rcheck = stc ? {
    id: stc.id, at: stc.at, status: stc.status, beats: stm.beats, recorded: stm.recorded, sound: stm.sound, weak: stm.weak, broken: stm.broken,
    ...(stm.soundShare != null ? { soundShare: stm.soundShare } : {}), ...(stm.sheet ? { sheet: stm.sheet } : {}),
    ...(stc.stale ? { stale: true } : {}),
    changed: (stc.changedBeats || []).length + (stc.sheetChanged ? 1 : 0), unchecked: (stc.unchecked || []).length,
  } : null;
  let rState;
  let rNext;
  if (!beats.length) { rState = sv.sheet ? 'doing' : 'todo'; rNext = 'route'; }
  else if (s.errors) { rState = 'warn'; rNext = 'route'; }
  else if (!rcheck || rcheck.status !== 'done' || rcheck.changed || rcheck.unchecked) { rState = 'doing'; rNext = 'route.check'; }
  else if (rcheck.weak || rcheck.broken || rcheck.sheet === 'weak' || rcheck.sheet === 'broken') { rState = 'warn'; rNext = 'route.fix'; }
  else { rState = 'done'; rNext = null; }
  const route = {
    key: 'route', state: rState,
    beats: beats.length, branches: (sv.branches || []).length, sheet: !!sv.sheet,
    errors: s.errors || 0, warnings: s.warnings || 0, goals, goalsReached: s.goalsReached || 0, inNoBeat: s.slidesInNoBeat || 0,
    check: rcheck,
  };

  // ③ the slides: made, and carrying the story (the slide check)
  const skeletons = beats.filter((b) => b.skeleton).length;
  const sc = input.slideCheck || null;
  const scm = sc && sc.metrics ? sc.metrics : null;
  const check = sc ? {
    id: sc.id, at: sc.at, status: sc.status, beats: scm.beats, recorded: scm.recorded, met: scm.met, partly: scm.partly, unmet: scm.unmet,
    ...(scm.metShare != null ? { metShare: scm.metShare } : {}),
    ...(sc.stale ? { stale: true } : {}), changed: (sc.changedBeats || []).length, unchecked: (sc.unchecked || []).length,
  } : null;
  let slidesState;
  let slidesNext;
  if (!beats.length || skeletons === beats.length) { slidesState = 'todo'; slidesNext = 'slides.make'; }
  else if (skeletons) { slidesState = 'doing'; slidesNext = 'slides.make'; }
  else if (!check || check.status !== 'done' || check.changed || check.unchecked) { slidesState = 'doing'; slidesNext = 'slides.check'; }
  else if (check.partly || check.unmet) { slidesState = 'warn'; slidesNext = 'slides.fix'; }
  else { slidesState = 'done'; slidesNext = null; }
  const slides = {
    key: 'slides', state: slidesState, beats: beats.length, skeletons, contentSlides: s.contentSlides || 0, check,
  };

  // ④ trial and error
  const audience = slimCheck(input.audience);
  const presenter = slimCheck(input.presenter);
  const st = input.strategy || null;
  const strategy = st ? { id: st.id, title: st.title, status: st.status, round: st.round, ...(st.current ? { current: st.current } : {}) } : null;
  const iterate = {
    key: 'iterate', state: audience || presenter || strategy ? 'doing' : 'todo', audience, presenter, strategy,
  };

  const phases = [knowledge, route, slides, iterate];
  // the next step: the first that is not done (a warn first of all in its place)
  let next = 'iterate';
  let nextKey = 'iterate';
  const nextOf = { knowledge: kNext, route: rNext, slides: slidesNext };
  for (const p of phases.slice(0, 3)) {
    if (p.state === 'done') continue;
    next = p.key;
    nextKey = nextOf[p.key] || p.key;
    break;
  }
  return { phases, next, nextKey, nextText: NEXT_TEXT[nextKey] || NEXT_TEXT[next] };
}

module.exports = { PHASES, NEXT_TEXT, flowStatus };

'use strict';
// Generation strategies (2026-12-17, the author: 「AIでスライドを生成する場合の戦略を設計
// できるようにする … MCPにより生成ストラテジの提案もできるようにしたいし，ユーザーによる
// 設計・調整もしたい．再利用もしたいので， .mdp/strategy のようなところに保管もしたい」).
//
// A strategy is a graph of STEPS — what an AI does to make or improve a deck (build the
// story graph, make the slides, an audience / presenter check, a review round, a deck
// check, ask the person) — and BRANCHES on numbers ("audience above target, weighted,
// ≥ 80 % — else back to the story, at most 3 times"). Files: `<cdir>/strategy/<name>.json`,
// cascading like the other assets (a nearer .mdp's file of the same name replaces a
// parent's, and a built-in). MDP keeps a run's state (`<deck minus .md>.ai.json` →
// `strategy.runs`), decides every branch from numbers IT computes (the persona checks'
// metrics, the knowledge / story / slide checks' counts, the story's analysis, the review's
// counts) and counts the loops; the AI does
// one step at a time (start_strategy → finish_strategy_step → …). The instructions are
// procedure only: what makes a story, a slide or a check good comes from the folder's
// skills, paradigms and personas, which they tell the AI to read.
//
// Pure: no files here (app/aiService.cjs reads and writes them).

const STRATEGY_DIR = 'strategy';
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;
const ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.?!-]{0,39}$/u;
const KEEP_RUNS = 10;
const MAX_STEPS = 60;           // steps in a strategy
const MAX_HISTORY = 240;        // entries in a run — one that goes on longer has failed
const MAX_LOOPS = 20;
const NOTE_MAX = 2000;

// The kinds of step. `check` = the kind of check run it makes (its numbers feed the
// branches); `work` = the AI does it. The author's flow (2026-12-20) makes and checks each of
// the knowledge graph, the story and the slides: knowledge → knowledgeCheck, story →
// storyCheck, generate → slideCheck; since 2026-12-25 also the tags (tags → tagCheck) and the
// slide plan (plan → planCheck).
const TYPES = {
  knowledge: { label: 'Knowledge graph', work: true, help: 'Build up the knowledge graphs the deck routes through: the nodes it needs (content, sources, a level) and the relations between them, named in words.' },
  knowledgeCheck: { label: 'Knowledge check', work: true, check: 'knowledge', help: 'An AI checks the knowledge graphs themselves: wrong content, missing knowledge, links, granularity, sources.' },
  tags: { label: 'Tags', work: true, help: 'Tag the knowledge nodes: what the deck does with each — where it arrives (ゴール), what it teaches (含める), what it only recalls (おさらい), what it assumes known (既知) —, reflecting the checks\' results and the lectures before.' },
  tagCheck: { label: 'Tag check', work: true, check: 'tags', help: 'An AI reads the tags against the audience, the graphs and the decks before this one: is each tag right, does a goal need a node no tag names.' },
  story: { label: 'Story', work: true, help: 'Build or revise the deck\'s story (its route through the knowledge graphs), reflecting the checks\' results.' },
  storyCheck: { label: 'Story check', work: true, check: 'story', help: 'An AI walks the story as its audience, without the slides: does each step of the route hold (does it follow from the step before, is what it needs visited or known), are the goals reached.' },
  plan: { label: 'Slide plan', work: true, help: 'Plan each step of the route: how carefully its node is explained, how many slides and minutes it takes, what is added (an exercise, a supplement, a prediction), within the deck\'s budget.' },
  planCheck: { label: 'Plan check', work: true, check: 'plan', help: 'An AI judges each step\'s plan against the audience, the folder\'s paradigms and the budget, with a proposal where it does not fit.' },
  generate: { label: 'Make the slides', work: true, help: 'Make or revise the slides so that they follow the story and its plan.' },
  slideCheck: { label: 'Slide check', work: true, check: 'slides', help: 'Do the slides carry the story: for each step, its node, why it comes after the step before, and what the story sheet says about that point.' },
  audienceCheck: { label: 'Audience check', work: true, check: 'audience', help: 'Each audience persona the deck is for predicts how it takes each slide.' },
  presenterCheck: { label: 'Presenter check', work: true, check: 'presenter', help: 'The presenter persona: can they give each slide comfortably, and what must they learn first.' },
  review: { label: 'Review round', work: true, help: 'One round of the reviewer and the reviser (the review findings on the slides).' },
  deckCheck: { label: 'Deck check', work: true, help: 'check_deck, and fix what it reports.' },
  ask: { label: 'Ask the person', work: true, help: 'A question only the person can answer; the run waits for the answer.' },
  branch: { label: 'Branch', help: 'Go one way or the other on a number MDP computes; `maxLoops` limits how often it may send the run back.' },
  done: { label: 'Done', help: 'The end: the AI reports to the person.' },
};
const TYPE_BY_LC = Object.fromEntries(Object.keys(TYPES).map((t) => [t.toLowerCase(), t]));
// what a knowledge / story / generate step reflects (`use`), and what each reflects when it
// does not say
const USE_KINDS = ['knowledgeCheck', 'tagCheck', 'storyCheck', 'planCheck', 'slideCheck', 'audienceCheck', 'presenterCheck', 'review', 'ask'];
const DEFAULT_USES = {
  knowledge: ['knowledgeCheck', 'ask'],
  tags: ['tagCheck', 'audienceCheck', 'ask'],
  story: ['tagCheck', 'storyCheck', 'slideCheck', 'audienceCheck', 'presenterCheck', 'ask'],
  plan: ['planCheck', 'slideCheck', 'audienceCheck', 'presenterCheck', 'ask'],
  generate: ['planCheck', 'slideCheck', 'audienceCheck', 'presenterCheck', 'ask'],
};
const DEFAULT_USE = DEFAULT_USES.story;
const USES_STEP = Object.keys(DEFAULT_USES);

// The numbers a branch can test. share = 0–1 (a value written as 80 is read as 80 %).
const METRICS = {
  'audience.weightedMet': { label: 'Audience: above target, weighted by the targets', unit: 'share', source: 'audience', key: 'weightedMet' },
  'audience.metShare': { label: 'Audience: slide × persona above target', unit: 'share', source: 'audience', key: 'metShare' },
  'audience.meanShortfall': { label: 'Audience: mean shortfall (points)', unit: 'points', source: 'audience', key: 'meanShortfall' },
  // the mean over slides × personas — NOT the satisfaction with the whole talk, which a reader
  // judges on its own at the end (personaChecks: overall; 2026-12-23)
  'audience.mean': { label: 'Audience: mean of the slides\' predicted satisfaction', unit: 'points', source: 'audience', key: 'mean' },
  'presenter.metShare': { label: 'Presenter: slides comfortable (≥ target)', unit: 'share', source: 'presenter', key: 'metShare' },
  'presenter.weightedMet': { label: 'Presenter: comfortable, weighted by the targets', unit: 'share', source: 'presenter', key: 'weightedMet' },
  'presenter.mastery': { label: 'Presenter: mean mastery', unit: 'points', source: 'presenter', key: 'mastery' },
  'presenter.lowMastery': { label: 'Presenter: slides below ready (mastery < 60)', unit: 'count', source: 'presenter', key: 'lowMastery' },
  // the three checks of the author's flow: `check` is the kind of check run a metric reads
  'knowledgeCheck.open': { label: 'Knowledge check: open findings', unit: 'count', source: 'knowledgeCheck', check: 'knowledge', key: 'open' },
  'knowledgeCheck.major': { label: 'Knowledge check: open major findings', unit: 'count', source: 'knowledgeCheck', check: 'knowledge', key: 'major' },
  'tagCheck.rightShare': { label: 'Tag check: tagged nodes whose tag is right', unit: 'share', source: 'tagCheck', check: 'tags', key: 'rightShare' },
  'tagCheck.toFix': { label: 'Tag check: wrong tags and nodes the goals need that no tag names', unit: 'count', source: 'tagCheck', check: 'tags', key: 'toFix' },
  'tagCheck.short': { label: 'Tag check: tags doubtful or wrong', unit: 'count', source: 'tagCheck', check: 'tags', key: 'short' },
  'tagCheck.missing': { label: 'Tag check: nodes the goals need that no tag names', unit: 'count', source: 'tagCheck', check: 'tags', key: 'missing' },
  'storyCheck.soundShare': { label: 'Story check: steps that hold', unit: 'share', source: 'storyCheck', check: 'story', key: 'soundShare' },
  'storyCheck.short': { label: 'Story check: steps that are weak or broken', unit: 'count', source: 'storyCheck', check: 'story', key: 'short' },
  'storyCheck.broken': { label: 'Story check: steps where the chain breaks', unit: 'count', source: 'storyCheck', check: 'story', key: 'broken' },
  'planCheck.fitShare': { label: 'Plan check: steps whose plan fits', unit: 'share', source: 'planCheck', check: 'plan', key: 'fitShare' },
  'planCheck.short': { label: 'Plan check: steps whose plan needs more, less or another kind', unit: 'count', source: 'planCheck', check: 'plan', key: 'short' },
  'slideCheck.metShare': { label: 'Slide check: steps whose slides carry them', unit: 'share', source: 'slideCheck', check: 'slides', key: 'metShare' },
  'slideCheck.short': { label: 'Slide check: steps not fully carried (partly or unmet)', unit: 'count', source: 'slideCheck', check: 'slides', key: 'short' },
  'slideCheck.unmet': { label: 'Slide check: steps not carried (no slides yet, or slides that do something else)', unit: 'count', source: 'slideCheck', check: 'slides', key: 'unmet' },
  'story.errors': { label: 'Story: errors in its analysis', unit: 'count', source: 'story', key: 'errors' },
  'story.warnings': { label: 'Story: warnings in its analysis', unit: 'count', source: 'story', key: 'warnings' },
  'review.open': { label: 'Review: open findings', unit: 'count', source: 'review', key: 'open' },
  'review.major': { label: 'Review: open major findings', unit: 'count', source: 'review', key: 'major' },
  // what a review loop still has to fix: open major / minor findings and the person's comments,
  // not questions and not those the person put off ("later") — the skills' stop rule
  'review.toFix': { label: 'Review: open major or minor findings to fix (not questions, not "later")', unit: 'count', source: 'review', key: 'toFix' },
};
const METRIC_ALIASES = {
  'audience.met': 'audience.metShare', 'audience.weighted': 'audience.weightedMet', 'audience.shortfall': 'audience.meanShortfall',
  'presenter.met': 'presenter.metShare', 'presenter.comfort': 'presenter.metShare', 'presenter.weighted': 'presenter.weightedMet',
  'knowledgeCheck.findings': 'knowledgeCheck.open', 'storyCheck.sound': 'storyCheck.soundShare', 'storyCheck.holds': 'storyCheck.soundShare',
  'slideCheck.met': 'slideCheck.metShare', 'story.carried': 'slideCheck.metShare', 'slides.carried': 'slideCheck.metShare',
  'tagCheck.right': 'tagCheck.rightShare', 'tags.right': 'tagCheck.rightShare', 'planCheck.fits': 'planCheck.fitShare', 'plan.fits': 'planCheck.fitShare',
};
const OPS = {
  '>=': (a, b) => a >= b - 1e-9,
  '>': (a, b) => a > b + 1e-9,
  '<=': (a, b) => a <= b + 1e-9,
  '<': (a, b) => a < b - 1e-9,
  '==': (a, b) => Math.abs(a - b) <= 1e-9,
  '!=': (a, b) => Math.abs(a - b) > 1e-9,
};

// The built-in strategies (a folder's file of the same name replaces one). The first is
// the author's own example of 2026-12-17.
const BUILTINS = {
  標準: {
    version: 1,
    title: '標準',
    description: 'ストーリーグラフ → スライド → 聴衆チェック（重み付きで 8 割に届くまで，3 回まで戻る）→ 発表者チェック（8 割に届かなければ，両方のチェックを反映してもう一度直す）→ 完了',
    steps: [
      { id: 'story', type: 'story', next: 'gen' },
      { id: 'gen', type: 'generate', next: 'aud' },
      { id: 'aud', type: 'audienceCheck', next: 'aud?' },
      { id: 'aud?', type: 'branch', if: { metric: 'audience.weightedMet', op: '>=', value: 0.8 }, then: 'pres', else: 'story', maxLoops: 3, onLimit: 'pres' },
      { id: 'pres', type: 'presenterCheck', next: 'pres?' },
      { id: 'pres?', type: 'branch', if: { metric: 'presenter.metShare', op: '>=', value: 0.8 }, then: 'done', else: 'story2' },
      { id: 'story2', type: 'story', use: ['presenterCheck', 'audienceCheck'], next: 'gen2' },
      { id: 'gen2', type: 'generate', next: 'done' },
      { id: 'done', type: 'done' },
    ],
  },
  // 2026-12-20, the author: 知識グラフの作り込み → ストーリーの経路を引く → スライド作成
  // （作られたスライドがストーリーを満たすか？をチェック）→ 試行錯誤（ペルソナ、ストラテジー）;
  // then 「先に、知識グラフとストーリーのチェックを実装しよう」: each is made, then checked;
  // 2026-12-25: タグ付け → ストーリー（経路）の設計 → スライド計画, each checked too
  知識グラフから: {
    version: 1,
    title: '知識グラフから',
    description: '知識グラフ → そのチェック（大きな指摘がなくなるまで，2 回まで直す）→ タグ付け → そのチェック（誤ったタグと足りないノードがなくなるまで，2 回まで直す）→ 道筋（ストーリー）→ そのチェック（8 割のステップが成り立つまで，2 回まで直す）→ スライド計画 → そのチェック（8 割のステップの計画が合うまで，2 回まで直す）→ スライド → スライドが道筋を満たすか（8 割に届くまで，2 回まで作り直す）→ 聴衆チェック（重み付きで 8 割に届くまで，3 回まで道筋に戻る）→ 発表者チェック（8 割に届かなければ，チェックを反映してもう一度直す）→ 完了',
    steps: [
      { id: 'kg', type: 'knowledge', next: 'kc' },
      { id: 'kc', type: 'knowledgeCheck', next: 'kc?' },
      { id: 'kc?', type: 'branch', if: { metric: 'knowledgeCheck.major', op: '<=', value: 0 }, then: 'tags', else: 'kg', maxLoops: 2, onLimit: 'tags' },
      { id: 'tags', type: 'tags', next: 'tgc' },
      { id: 'tgc', type: 'tagCheck', next: 'tgc?' },
      { id: 'tgc?', type: 'branch', if: { metric: 'tagCheck.toFix', op: '<=', value: 0 }, then: 'story', else: 'tags', maxLoops: 2, onLimit: 'story' },
      { id: 'story', type: 'story', next: 'stc' },
      { id: 'stc', type: 'storyCheck', next: 'stc?' },
      { id: 'stc?', type: 'branch', if: { metric: 'storyCheck.soundShare', op: '>=', value: 0.8 }, then: 'plan', else: 'story', maxLoops: 2, onLimit: 'plan' },
      { id: 'plan', type: 'plan', next: 'plc' },
      { id: 'plc', type: 'planCheck', next: 'plc?' },
      { id: 'plc?', type: 'branch', if: { metric: 'planCheck.fitShare', op: '>=', value: 0.8 }, then: 'gen', else: 'plan', maxLoops: 2, onLimit: 'gen' },
      { id: 'gen', type: 'generate', next: 'slc' },
      { id: 'slc', type: 'slideCheck', next: 'slc?' },
      { id: 'slc?', type: 'branch', if: { metric: 'slideCheck.metShare', op: '>=', value: 0.8 }, then: 'aud', else: 'gen', maxLoops: 2, onLimit: 'aud' },
      { id: 'aud', type: 'audienceCheck', next: 'aud?' },
      { id: 'aud?', type: 'branch', if: { metric: 'audience.weightedMet', op: '>=', value: 0.8 }, then: 'pres', else: 'story', maxLoops: 3, onLimit: 'pres' },
      { id: 'pres', type: 'presenterCheck', next: 'pres?' },
      { id: 'pres?', type: 'branch', if: { metric: 'presenter.metShare', op: '>=', value: 0.8 }, then: 'done', else: 'story2' },
      { id: 'story2', type: 'story', use: ['presenterCheck', 'audienceCheck', 'slideCheck'], next: 'gen2' },
      { id: 'gen2', type: 'generate', next: 'done' },
      { id: 'done', type: 'done' },
    ],
  },
  チェックだけ: {
    version: 1,
    title: 'チェックだけ',
    description: 'デッキは変えずに，聴衆チェックと発表者チェックだけを行う',
    steps: [
      { id: 'aud', type: 'audienceCheck', next: 'pres' },
      { id: 'pres', type: 'presenterCheck', next: 'done' },
      { id: 'done', type: 'done' },
    ],
  },
};

const lc = (s) => String(s == null ? '' : s).toLowerCase();
const str = (v) => (v == null ? '' : String(v)).trim();
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const clone = (x) => JSON.parse(JSON.stringify(x));

function checkName(name) {
  const n = str(name).replace(/\.json$/i, '');
  if (!NAME_RE.test(n)) throw new Error(`"${n}" is not a strategy name — letters and digits (any script), then also _ . - ; at most 64 characters, no spaces.`);
  return n;
}

const metricOf = (name) => {
  const n = str(name);
  return METRICS[n] ? n : METRIC_ALIASES[n] || null;
};
const formatValue = (metric, v) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const m = METRICS[metric];
  if (m && m.unit === 'share') return `${Math.round(v * 1000) / 10} %`;
  return String(Math.round(v * 10) / 10);
};
const condText = (c) => (c ? `${c.metric} ${c.op} ${formatValue(c.metric, c.value)}` : '');

// ---- reading a definition -------------------------------------------------------------

/** A definition (an object or its JSON text) made regular, with what is wrong in it:
 *  {def, problems: [{level: error|warn, step?, text}]}. `def` is null only for a text
 *  that is not a JSON object. Fields MDP does not know are kept. */
function normalizeDef(raw, name) {
  const problems = [];
  const err = (text, step) => problems.push({ level: 'error', ...(step ? { step } : {}), text });
  const warn = (text, step) => problems.push({ level: 'warn', ...(step ? { step } : {}), text });
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (e) { return { def: null, problems: [{ level: 'error', text: `Not JSON: ${e.message}` }] }; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { def: null, problems: [{ level: 'error', text: 'A strategy is a JSON object with "steps".' }] };
  const def = { ...obj, version: 1 };
  if (obj.version != null && Number(obj.version) !== 1) warn(`version ${obj.version} — this MDP reads version 1`);
  def.title = str(obj.title || obj.name || name) || name;
  delete def.name;
  if (obj.description != null) def.description = str(obj.description);
  if (obj.by != null) def.by = str(obj.by);
  const rawSteps = Array.isArray(obj.steps) ? obj.steps : [];
  if (!rawSteps.length) err('No steps.');
  if (rawSteps.length > MAX_STEPS) err(`${rawSteps.length} steps — at most ${MAX_STEPS}.`);
  const seen = new Set();
  def.steps = rawSteps.slice(0, MAX_STEPS).map((s, i) => {
    const step = s && typeof s === 'object' && !Array.isArray(s) ? { ...s } : {};
    step.id = str(step.id) || `step${i + 1}`;
    if (!ID_RE.test(step.id)) err(`"${step.id}" is not a step id — letters and digits, then also _ . ? ! - (at most 40).`, step.id);
    if (seen.has(lc(step.id))) err(`Two steps are called "${step.id}".`, step.id);
    seen.add(lc(step.id));
    const type = TYPE_BY_LC[lc(str(step.type))];
    if (!type) err(`Unknown type "${str(step.type)}" — one of ${Object.keys(TYPES).join(', ')}.`, step.id);
    step.type = type || str(step.type);
    for (const k of ['next', 'then', 'else', 'onLimit', 'label', 'note', 'question']) {
      if (step[k] == null || str(step[k]) === '') delete step[k];
      else step[k] = str(step[k]);
    }
    if (step.note && step.note.length > NOTE_MAX) { step.note = step.note.slice(0, NOTE_MAX); warn(`The note is longer than ${NOTE_MAX} characters — cut.`, step.id); }
    if (step.use != null) {
      const list = (Array.isArray(step.use) ? step.use : String(step.use).split(/[,\s]+/)).map(str).filter(Boolean);
      const known = list.map((u) => USE_KINDS.find((k) => lc(k) === lc(u)) || null);
      list.forEach((u, j) => { if (!known[j]) warn(`"use" names "${u}" — one of ${USE_KINDS.join(', ')}.`, step.id); });
      step.use = [...new Set(known.filter(Boolean))];
      if (type && !USES_STEP.includes(type)) warn('"use" only matters on a knowledge, story or generate step.', step.id);
    }
    if (step.personas != null) {
      step.personas = (Array.isArray(step.personas) ? step.personas : String(step.personas).split(/[,、，]+/)).map(str).filter(Boolean);
      if (!step.personas.length) delete step.personas;
    }
    if (step.onlyChanged != null) step.onlyChanged = step.onlyChanged === true || step.onlyChanged === 'true';
    if (type === 'branch') {
      const c = step.if && typeof step.if === 'object' ? step.if : {};
      const metric = metricOf(c.metric);
      if (!metric) err(`The branch tests "${str(c.metric)}" — one of ${Object.keys(METRICS).join(', ')}.`, step.id);
      const op = str(c.op || '>=');
      if (!OPS[op]) err(`Unknown comparison "${op}" — one of ${Object.keys(OPS).join(' ')}.`, step.id);
      let value = typeof c.value === 'string' ? Number(c.value.replace(/%\s*$/, '')) : Number(c.value);
      const percent = typeof c.value === 'string' && /%\s*$/.test(c.value);
      if (!Number.isFinite(value)) { err('The branch needs a number to compare with ("value").', step.id); value = 0; }
      if (metric && METRICS[metric].unit === 'share' && (percent || value > 1)) value /= 100;
      step.if = { metric: metric || str(c.metric), op: OPS[op] ? op : '>=', value };
      if (!step.then) err('The branch needs "then" (where to go when the test holds).', step.id);
      if (!step.else) err('The branch needs "else".', step.id);
      if (step.maxLoops != null) {
        const n = Number(step.maxLoops);
        if (!Number.isInteger(n) || n < 0 || n > MAX_LOOPS) { err(`"maxLoops" must be a whole number 0–${MAX_LOOPS}.`, step.id); delete step.maxLoops; } else step.maxLoops = n;
      }
      delete step.next;
    } else {
      for (const k of ['if', 'then', 'else', 'maxLoops', 'onLimit']) if (step[k] != null) { warn(`"${k}" belongs to a branch.`, step.id); delete step[k]; }
    }
    if (type === 'ask' && !step.question) err('An "ask" step needs the "question" to ask the person.', step.id);
    if (type === 'done' && step.next) { warn('A done step goes nowhere — "next" dropped.', step.id); delete step.next; }
    return step;
  });
  problems.push(...validate(def));
  return { def, problems: dedupe(problems) };
}
const dedupe = (list) => { const s = new Set(); return list.filter((p) => { const k = `${p.level}|${p.step || ''}|${p.text}`; if (s.has(k)) return false; s.add(k); return true; }); };

const stepById = (def, id) => (def && def.steps || []).find((s) => s.id === id) || null;
/** Where a work step goes next: its `next`, else the step written after it. */
function nextOf(def, step) {
  if (!step || step.type === 'branch' || step.type === 'done') return null;
  if (step.next) return step.next;
  const i = def.steps.indexOf(step);
  return i >= 0 && i + 1 < def.steps.length ? def.steps[i + 1].id : null;
}
/** Every arrow of the graph: next (solid), then / else (a branch's), limit (where a
 *  branch goes once it has sent the run back maxLoops times). */
function edgesOf(def) {
  const out = [];
  for (const s of (def && def.steps) || []) {
    if (s.type === 'branch') {
      if (s.then) out.push({ from: s.id, to: s.then, kind: 'then', label: condText(s.if) });
      if (s.else) out.push({ from: s.id, to: s.else, kind: 'else', label: s.maxLoops != null ? `else · at most ${s.maxLoops}×` : 'else' });
      if (s.onLimit && s.maxLoops != null && s.onLimit !== s.then && s.onLimit !== s.else) out.push({ from: s.id, to: s.onLimit, kind: 'limit', label: `after ${s.maxLoops}×` });
    } else {
      const n = nextOf(def, s);
      if (n) out.push({ from: s.id, to: n, kind: 'next', ...(s.next ? {} : { implicit: true }) });
    }
  }
  return out;
}

/** What is wrong with a regular definition (normalizeDef's): arrows to nowhere, a step
 *  that is never reached, no way to the end, a loop with no limit, a branch with no
 *  numbers before it. */
function validate(def) {
  const problems = [];
  const steps = (def && def.steps) || [];
  if (!steps.length) return [{ level: 'error', text: 'No steps.' }];
  const ids = new Set(steps.map((s) => s.id));
  const edges = edgesOf(def);
  for (const e of edges) if (!ids.has(e.to)) problems.push({ level: 'error', step: e.from, text: `"${e.from}" goes to "${e.to}", which is no step.` });
  for (const s of steps) {
    if (s.type !== 'branch' && s.type !== 'done' && !nextOf(def, s)) problems.push({ level: 'error', step: s.id, text: `"${s.id}" is the last step but not a done step — say where it goes ("next").` });
    if (s.type === 'branch' && s.onLimit && !ids.has(s.onLimit)) problems.push({ level: 'error', step: s.id, text: `"${s.id}" goes to "${s.onLimit}" after its loops, which is no step.` });
  }
  const out = new Map(steps.map((s) => [s.id, []]));
  const inn = new Map(steps.map((s) => [s.id, []]));
  for (const e of edges) if (ids.has(e.to)) { out.get(e.from).push(e.to); inn.get(e.to).push(e.from); }
  // reached from the start
  const start = steps[0].id;
  const reached = new Set([start]);
  const queue = [start];
  while (queue.length) { const id = queue.shift(); for (const t of out.get(id) || []) if (!reached.has(t)) { reached.add(t); queue.push(t); } }
  for (const s of steps) if (!reached.has(s.id)) problems.push({ level: 'warn', step: s.id, text: `"${s.id}" is never reached from the start ("${start}").` });
  if (!steps.some((s) => s.type === 'done' && reached.has(s.id))) problems.push({ level: 'error', text: 'There is no done step reached from the start.' });
  if (steps[0].type === 'branch') problems.push({ level: 'warn', step: start, text: 'The first step is a branch — it has no numbers yet (it takes "else").' });
  // a loop must go through a branch with a limit (Tarjan's strongly connected parts)
  let index = 0;
  const idx = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];
  const strong = (v) => {
    idx.set(v, index); low.set(v, index); index++;
    stack.push(v); onStack.add(v);
    for (const w of out.get(v) || []) {
      if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
      sccs.push(comp);
    }
  };
  for (const s of steps) if (!idx.has(s.id)) strong(s.id);
  for (const comp of sccs) {
    const loop = comp.length > 1 || (out.get(comp[0]) || []).includes(comp[0]);
    if (!loop) continue;
    const limited = comp.some((id) => { const s = stepById(def, id); return s && s.type === 'branch' && s.maxLoops != null; });
    if (!limited) {
      const order = steps.map((s) => s.id).filter((id) => comp.includes(id));
      // pointed at the branch that sends the run back (where maxLoops goes)
      const branchId = order.find((id) => { const st = stepById(def, id); return st && st.type === 'branch'; });
      problems.push({ level: 'error', step: branchId || order[0], text: `Steps ${order.join(' → ')} go round with no limit — give the branch that sends the run back "maxLoops".` });
    }
  }
  // a branch on a check's numbers needs that check before it
  const CHECK_STEP = { audience: 'audienceCheck', presenter: 'presenterCheck', knowledgeCheck: 'knowledgeCheck', tagCheck: 'tagCheck', storyCheck: 'storyCheck', planCheck: 'planCheck', slideCheck: 'slideCheck' };
  for (const s of steps.filter((x) => x.type === 'branch' && METRICS[x.if && x.if.metric])) {
    const want = CHECK_STEP[METRICS[s.if.metric].source];
    if (!want) continue;
    const before = new Set();
    const q = [...(inn.get(s.id) || [])];
    while (q.length) { const id = q.shift(); if (before.has(id)) continue; before.add(id); q.push(...(inn.get(id) || [])); }
    if (![...before].some((id) => (stepById(def, id) || {}).type === want)) problems.push({ level: 'warn', step: s.id, text: `No ${TYPES[want].label.toLowerCase()} comes before "${s.id}" — it will have no numbers and take "else".` });
  }
  return problems;
}

const errorsOf = (problems) => problems.filter((p) => p.level === 'error');

/** The built-ins as regular definitions. */
function builtins() {
  return Object.entries(BUILTINS).map(([name, raw]) => {
    const { def, problems } = normalizeDef(clone(raw), name);
    return { name, builtin: true, def, problems };
  });
}

/** A file's text for a definition: 2-space JSON, the fields in a readable order. */
function serialize(def) {
  const head = { version: 1, title: def.title, ...(def.description ? { description: def.description } : {}), ...(def.by ? { by: def.by } : {}) };
  const rest = Object.fromEntries(Object.entries(def).filter(([k]) => !['version', 'title', 'description', 'by', 'steps', 'name'].includes(k)));
  const order = ['id', 'type', 'label', 'if', 'then', 'else', 'maxLoops', 'onLimit', 'next', 'question', 'use', 'personas', 'onlyChanged', 'note'];
  const steps = def.steps.map((s) => {
    const o = {};
    for (const k of order) if (s[k] != null) o[k] = s[k];
    for (const [k, v] of Object.entries(s)) if (!(k in o)) o[k] = v;
    return o;
  });
  return `${JSON.stringify({ ...head, ...rest, steps }, null, 2)}\n`;
}

// ---- a run ------------------------------------------------------------------------------

/** The numbers a branch tests, from the run itself (the newest check of each kind this run
 *  made) and from `live` (the story's analysis, the review's counts — read by the caller
 *  just before). Returns {value, from} or null when there is none. */
function metricValue(metric, run, live = {}) {
  const m = METRICS[metric];
  if (!m) return null;
  const checkKind = m.check || (m.source === 'audience' || m.source === 'presenter' ? m.source : null);
  if (checkKind) {
    const h = [...(run.history || [])].reverse().find((x) => x.kind === 'step' && x.check && x.check.kind === checkKind);
    if (!h) return null;
    const raw = h.check.metrics ? h.check.metrics[m.key] : null;
    const value = Array.isArray(raw) ? raw.length : raw;
    return Number.isFinite(value) ? { value, from: `${checkKind} check ${h.check.id}` } : null;
  }
  const src = live[m.source];
  if (!src || !Number.isFinite(src[m.key])) return null;
  return { value: src[m.key], from: m.source === 'story' ? 'the story graph now' : 'the review now' };
}

function newRun(def, { name, from, deck, by, job, lang, brief, now = new Date() }) {
  const errors = errorsOf(validate(def));
  if (errors.length) throw new Error(`The strategy "${name}" cannot run: ${errors.map((e) => e.text).join(' ')}`);
  return {
    id: `st-${stamp(now)}-${rand()}`,
    strategy: name, title: def.title || name, from: from || 'built-in',
    def: clone(def), deck, by: by || 'ai', ...(job ? { job: String(job) } : {}),
    lang: lang === 'en' ? 'en' : 'ja', ...(brief ? { brief: String(brief).slice(0, 4000) } : {}),
    status: 'running', startedAt: now.toISOString(),
    current: null, stepStartedAt: null, round: 1,
    history: [], visits: {}, backs: {},
  };
}

/** Enter step `id`: branches are decided at once (their decisions logged), a done step
 *  ends the run. Returns the decisions made. */
function enter(run, id, live, now = new Date()) {
  const decisions = [];
  let target = id;
  for (let guard = 0; guard < 64; guard++) {
    const step = stepById(run.def, target);
    if (!step) throw new Error(`The strategy has no step "${target}".`);
    if (step.type !== 'branch') {
      const back = (run.visits[step.id] || 0) > 0;
      run.visits[step.id] = (run.visits[step.id] || 0) + 1;
      run.current = step.id;
      run.stepStartedAt = now.toISOString();
      if (step.type === 'done') {
        run.status = 'done';
        run.endedAt = now.toISOString();
        run.history.push({ kind: 'end', step: step.id, at: run.endedAt, round: run.round });
      }
      return { decisions, back };
    }
    run.visits[step.id] = (run.visits[step.id] || 0) + 1;
    const mv = metricValue(step.if.metric, run, live);
    const result = mv ? OPS[step.if.op](mv.value, step.if.value) : null;
    let took = result ? 'then' : 'else';
    let to = result ? step.then : step.else;
    const goesBack = (run.visits[to] || 0) > 0;
    if (goesBack && step.maxLoops != null && (run.backs[step.id] || 0) >= step.maxLoops) {
      took = 'limit';
      to = step.onLimit || (result ? step.else : step.then);
    }
    const back = (run.visits[to] || 0) > 0;
    if (back) {
      run.backs[step.id] = (run.backs[step.id] || 0) + (took === 'limit' ? 0 : 1);
      run.round += 1;
    }
    const d = {
      kind: 'branch', step: step.id, at: now.toISOString(), round: run.round - (back ? 1 : 0),
      metric: step.if.metric, op: step.if.op, target: step.if.value,
      value: mv ? mv.value : null, ...(mv ? { from: mv.from } : { note: 'no numbers yet' }),
      result, took, to, ...(back ? { back: true, loops: run.backs[step.id] || 0, ...(step.maxLoops != null ? { maxLoops: step.maxLoops } : {}) } : {}),
    };
    run.history.push(d);
    decisions.push(d);
    target = to;
  }
  throw new Error('The strategy\'s branches go round without a step in between.');
}

/** Start: enter the first step. */
function start(run, live, now = new Date()) {
  if (run.current) throw new Error('This run has started already.');
  return enter(run, run.def.steps[0].id, live, now);
}

/** The AI finished the current step. `input` = {summary, answer?, check? (the check run's
 *  {id, kind, status, metrics} — the caller finds it)}. Records it and goes on; returns
 *  the decisions of the branches passed. */
function finish(run, input, live, now = new Date()) {
  if (run.status !== 'running') throw Object.assign(new Error(`This run is ${run.status} — start a new one.`), { status: 409 });
  const step = stepById(run.def, run.current);
  if (!step) throw new Error('This run is at no step.');
  if (input.step && str(input.step) !== step.id) throw Object.assign(new Error(`The run is at step "${step.id}" (${TYPES[step.type].label}), not "${input.step}" — get_strategy_run says what it asks.`), { status: 409 });
  const summary = str(input.summary);
  const t = TYPES[step.type];
  if (t.check) {
    const how = {
      knowledge: 'start_knowledge_check, each graph\'s findings recorded',
      story: 'start_story_check, every step recorded',
      slides: 'start_slide_check, every step recorded',
    }[t.check] || `start_persona_check kind "${t.check}", every persona recorded`;
    if (!input.check) throw new Error(`Step "${step.id}" is ${t.label.toLowerCase()}: run it first (${how}), then finish the step.`);
  } else if (step.type === 'ask') {
    if (!str(input.answer)) throw new Error(`Step "${step.id}" asks the person: "${step.question}" — give their \`answer\`.`);
  } else if (step.type !== 'done' && !summary) {
    throw new Error(`Give \`summary\`: what you did in step "${step.id}" (1–4 lines; the person reads it in MDP).`);
  }
  run.history.push({
    kind: 'step', step: step.id, type: step.type, round: run.round,
    startedAt: run.stepStartedAt, endedAt: now.toISOString(),
    ...(summary ? { summary: summary.slice(0, 2000) } : {}),
    ...(input.answer ? { answer: str(input.answer).slice(0, 2000) } : {}),
    ...(input.check ? { check: { id: input.check.id, kind: input.check.kind, status: input.check.status, metrics: input.check.metrics } } : {}),
    ...(input.by ? { by: input.by } : {}),
  });
  if (run.history.length > MAX_HISTORY) {
    run.status = 'failed';
    run.endedAt = now.toISOString();
    run.error = `More than ${MAX_HISTORY} steps — the strategy did not end.`;
    return { decisions: [] };
  }
  const next = nextOf(run.def, step);
  if (!next) {
    run.status = 'done';
    run.endedAt = now.toISOString();
    return { decisions: [] };
  }
  run.updatedAt = now.toISOString();
  return enter(run, next, live, now);
}

function stop(run, reason, by, now = new Date()) {
  if (run.status !== 'running') return false;
  run.status = 'stopped';
  run.endedAt = now.toISOString();
  run.history.push({ kind: 'stopped', at: run.endedAt, round: run.round, ...(reason ? { reason: str(reason).slice(0, 500) } : {}), ...(by ? { by } : {}) });
  return true;
}

/** The numbers of a run, round by round (for the monitor): every check it made and every
 *  branch it decided. */
function trendOf(run) {
  const checks = [];
  const branches = [];
  for (const h of run.history || []) {
    if (h.kind === 'step' && h.check) checks.push({ round: h.round, kind: h.check.kind, id: h.check.id, metrics: h.check.metrics || {} });
    if (h.kind === 'branch') branches.push({ round: h.round, step: h.step, metric: h.metric, value: h.value, target: h.target, op: h.op, took: h.took, to: h.to, ...(h.back ? { back: true } : {}) });
  }
  return { checks, branches };
}

/** One line per step for the person (and the AI's final report). */
function runLines(run) {
  const lines = [];
  for (const h of run.history || []) {
    if (h.kind === 'step') {
      const t = TYPES[h.type] ? TYPES[h.type].label : h.type;
      if (h.check) {
        const m = h.check.metrics || {};
        if (h.check.kind === 'knowledge') lines.push(`round ${h.round} · ${t}: ${m.graphs ? `${m.findings} finding${m.findings === 1 ? '' : 's'} in ${m.graphs} graph${m.graphs === 1 ? '' : 's'}, ${m.open} open (${m.major} major)` : 'no graph checked'}`);
        else if (h.check.kind === 'tags') lines.push(`round ${h.round} · ${t}: ${m.nodes ? `${m.right} of ${m.nodes} tags right (${formatValue('tagCheck.rightShare', m.rightShare)})${m.wrong ? `, ${m.wrong} wrong` : ''}${m.missing ? `, ${m.missing} node${m.missing === 1 ? '' : 's'} missing` : ''}` : 'nothing recorded'}`);
        else if (h.check.kind === 'plan') lines.push(`round ${h.round} · ${t}: ${m.steps ? `${m.fits} of ${m.steps} step plans fit (${formatValue('planCheck.fitShare', m.fitShare)})${m.budget && m.budget !== 'fits' ? `; the budget: ${m.budget}` : ''}` : 'nothing recorded'}`);
        else if (h.check.kind === 'story') lines.push(`round ${h.round} · ${t}: ${m.steps ? `${m.sound} of ${m.steps} steps hold (${formatValue('storyCheck.soundShare', m.soundShare)})${m.broken ? `, ${m.broken} broken` : ''}${m.sheet ? `; the sheet ${m.sheet}` : ''}` : 'nothing recorded'}`);
        else if (h.check.kind === 'slides') lines.push(`round ${h.round} · ${t}: ${m.steps ? `${m.met} of ${m.steps} steps carried (${formatValue('slideCheck.metShare', m.metShare)})${m.unmet ? `, ${m.unmet} not` : ''}` : 'nothing recorded'}`);
        else {
          lines.push(h.check.kind === 'audience'
            ? `round ${h.round} · ${t}: ${m.cells ? `${m.met} of ${m.cells} above target, weighted ${formatValue('audience.weightedMet', m.weightedMet)}` : 'nothing recorded'}`
            : `round ${h.round} · ${t}: ${m.cells ? `comfortable ${m.met} of ${m.cells}` : 'nothing recorded'}${m.mastery != null ? `, mastery ${m.mastery}` : ''}`);
        }
      } else lines.push(`round ${h.round} · ${t}${h.answer ? ` — answer: ${h.answer}` : h.summary ? ` — ${h.summary.split('\n')[0]}` : ''}`);
    } else if (h.kind === 'branch') {
      lines.push(`round ${h.round} · ${h.step}: ${h.metric} = ${formatValue(h.metric, h.value)} ${h.result == null ? '(no numbers)' : h.result ? `${h.op} ${formatValue(h.metric, h.target)}` : `not ${h.op} ${formatValue(h.metric, h.target)}`} → ${h.to}${h.back ? ` (back, ${h.loops}${h.maxLoops != null ? ` of ${h.maxLoops}` : ''})` : ''}${h.took === 'limit' ? ' (the loop limit)' : ''}`);
    } else if (h.kind === 'stopped') lines.push(`stopped${h.reason ? `: ${h.reason}` : ''}`);
    else if (h.kind === 'end') lines.push(`done (round ${h.round})`);
  }
  return lines;
}

/** A run for the panel and the MCP answers. */
function runView(run) {
  const step = stepById(run.def, run.current);
  return {
    ...run,
    edges: edgesOf(run.def),
    ...(step ? { currentStep: { id: step.id, type: step.type, label: step.label || TYPES[step.type].label } } : {}),
    trend: trendOf(run),
    lines: runLines(run),
  };
}
function runSummary(run) {
  const step = stepById(run.def, run.current);
  const last = [...(run.history || [])].reverse().find((h) => h.kind === 'step');
  return {
    id: run.id, strategy: run.strategy, title: run.title, status: run.status, round: run.round,
    startedAt: run.startedAt, ...(run.endedAt ? { endedAt: run.endedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    ...(step && run.status === 'running' ? { current: { id: step.id, type: step.type, label: step.label || TYPES[step.type].label } } : {}),
    steps: (run.history || []).filter((h) => h.kind === 'step').length,
    ...(last && last.check ? { lastCheck: { kind: last.check.kind, metrics: last.check.metrics } } : {}),
    ...(run.error ? { error: run.error } : {}),
  };
}

// The runs kept in a deck's .ai.json: {strategy: {runs: [newest first]}}.
function runsOf(ai) { const s = ai && ai.strategy; return Array.isArray(s && s.runs) ? s.runs : []; }
function putRun(ai, run) {
  const runs = runsOf(ai).filter((r) => r.id !== run.id);
  runs.unshift(run);
  ai.strategy = { ...(ai.strategy || {}), runs: runs.slice(0, KEEP_RUNS) };
}
function findRun(ai, id) { return runsOf(ai).find((r) => r.id === id) || null; }

// ---- what the AI is told ----------------------------------------------------------------

const cut = (s, n) => { const t = str(s).replace(/\s+/g, ' '); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** The results a knowledge / story / generate step reflects, as Markdown. `knowledgeCheck` =
 *  [{path, view}] (knowledgeChecks.view of each graph's newest check); `storyCheck` /
 *  `slideCheck` = their views (steps placed in the deck as it is now); `audience` /
 *  `presenter` = persona check views (slide numbers as the deck is now); `review` = open
 *  findings [{slide, severity, aspect, text}]; `answers` = [{question, answer}]. */
function feedbackOf({ knowledgeCheck, tagCheck, storyCheck, planCheck, slideCheck, audience, presenter, review, answers } = {}) {
  const parts = [];
  for (const g of knowledgeCheck || []) {
    const v = g.view;
    if (!v || !v.metrics) continue;
    const m = v.metrics;
    const lines = [`### Knowledge check ${v.id} of ${g.path}: ${m.findings} finding${m.findings === 1 ? '' : 's'}, ${m.open} open (${m.major} major)${v.status !== 'done' ? ' — not finished' : ''}${v.stale ? ' — the graph changed since' : ''}`];
    const sev = { major: 0, minor: 1, nit: 2 };
    const open = (v.findings || []).filter((x) => x.status === 'open').sort((a, b) => (sev[a.severity] ?? 3) - (sev[b.severity] ?? 3));
    for (const x of open.slice(0, 16)) {
      const about = [...(x.nodes || []).map((id) => `#${id}`), ...(x.edge ? [`${x.edge.source} → ${x.edge.target}`] : [])].join(', ');
      lines.push(`- finding ${x.i} [${x.severity}, ${x.kind}]${about ? ` ${about}` : ''}: ${cut(x.line, 100)}${x.suggestion ? ` — suggestion: ${cut(x.suggestion, 200)}` : ''}${x.ops && x.ops.length ? ` (its operations apply with record_knowledge_check {path: "${g.path}", run: "${v.id}", apply: [${x.i}]})` : ''}${x.changed ? ' (its nodes changed since)' : ''}`);
    }
    if (open.length > 16) lines.push(`- … ${open.length - 16} more (get_knowledge_checks {path: "${g.path}", run: "${v.id}"})`);
    parts.push(lines.join('\n'));
  }
  if (tagCheck && tagCheck.metrics) {
    const m = tagCheck.metrics;
    const lines = [`### Tag check ${tagCheck.id}: ${m.recorded ? `${m.right} of ${m.nodes} tags right (${formatValue('tagCheck.rightShare', m.rightShare)}), ${m.doubtful} doubtful, ${m.wrong} wrong` : 'nothing recorded'}${m.missing ? `; ${m.missing} node${m.missing === 1 ? '' : 's'} the goals need that no tag names` : ''}${tagCheck.stale ? ' — the tags changed since' : ''}`];
    const short = (tagCheck.nodes || []).filter((t) => { const r = (tagCheck.records || {})[t.key]; return r && r.verdict !== 'right'; });
    if (short.length) lines.push('Tags that do not hold:');
    for (const t of short.slice(0, 16)) {
      const r = tagCheck.records[t.key];
      const bits = [r.kind ? `should be: ${r.kind}` : '', r.issues && r.issues.length ? `issues: ${r.issues.map((x) => cut(x, 80)).join('; ')}` : '', r.suggestion ? `suggestion: ${cut(r.suggestion, 200)}` : ''].filter(Boolean);
      lines.push(`- ${t.key} (${(t.tags || []).join(', ')}): ${r.verdict} — ${cut(r.line, 80)}${bits.length ? `; ${bits.join('; ')}` : ''}`);
    }
    if (short.length > 16) lines.push(`- … ${short.length - 16} more (get_tag_checks {path, run: "${tagCheck.id}"})`);
    const miss = (tagCheck.missing || []).filter((x) => !(tagCheck.missingNow) || tagCheck.missingNow.includes(x.key));
    if (miss.length) lines.push('Nodes to tag:', ...miss.slice(0, 16).map((x) => `- ${x.entry}${x.kind ? ` → ${x.kind}` : ''}${x.why ? `: ${cut(x.why, 140)}` : ''}`));
    parts.push(lines.join('\n'));
  }
  if (planCheck && planCheck.metrics) {
    const m = planCheck.metrics;
    const lines = [`### Plan check ${planCheck.id}: ${m.recorded ? `${m.fits} of ${m.steps} step plans fit (${formatValue('planCheck.fitShare', m.fitShare)}), ${m.more} need more, ${m.less} less, ${m.rethink} another kind` : 'nothing recorded'}${m.budget ? `; the budget: ${m.budget}` : ''}${planCheck.stale ? ' — the plan changed since; steps are numbered as they are NOW' : ''}`];
    if (planCheck.budget && planCheck.budget.verdict !== 'fits') lines.push(`- the budget: ${planCheck.budget.verdict}${planCheck.budget.line ? ` — ${cut(planCheck.budget.line, 100)}` : ''}${planCheck.budget.suggestion ? `; suggestion: ${cut(planCheck.budget.suggestion, 200)}` : ''}`);
    const loc = new Map((planCheck.located || []).map((l) => [l.key, l]));
    const short = (planCheck.steps || []).filter((b) => { const r = (planCheck.records || {})[b.key]; return r && r.verdict !== 'fits'; });
    if (short.length) lines.push('Steps whose plan does not fit:');
    for (const b of short.slice(0, 16)) {
      const r = planCheck.records[b.key];
      const l = loc.get(b.key);
      const where = l && l.now ? `step ${l.n} (${b.entry})` : `the step of ${b.entry} (no longer on the route)`;
      const p = r.proposal;
      const prop = p ? [p.depth, p.slides != null ? `${p.slides} slides` : '', p.minutes != null ? `${p.minutes} min` : '', ...(p.extras || []).map((x) => `${x.label ? `${x.label}: ` : ''}${x.text}`)].filter(Boolean).join(', ') : '';
      const bits = [r.issues && r.issues.length ? `issues: ${r.issues.map((x) => cut(x, 80)).join('; ')}` : '', prop ? `proposal (patch_story setPlan): ${cut(prop, 200)}` : '', r.suggestion ? `suggestion: ${cut(r.suggestion, 200)}` : ''].filter(Boolean);
      lines.push(`- ${where}: ${r.verdict} — ${cut(r.line, 80)}${bits.length ? `; ${bits.join('; ')}` : ''}`);
    }
    if (short.length > 16) lines.push(`- … ${short.length - 16} more (get_plan_checks {path, run: "${planCheck.id}"})`);
    parts.push(lines.join('\n'));
  }
  if (storyCheck && storyCheck.metrics) {
    const m = storyCheck.metrics;
    const lines = [`### Story check ${storyCheck.id}: ${m.recorded ? `${m.sound} of ${m.steps} steps hold (${formatValue('storyCheck.soundShare', m.soundShare)}), ${m.weak} weak, ${m.broken} broken` : 'nothing recorded'}${storyCheck.stale ? ' — the story changed since; steps are numbered as they are NOW' : ''}`];
    if (storyCheck.sheet && storyCheck.sheet.verdict !== 'sound') {
      const sh = storyCheck.sheet;
      lines.push(`- the sheet: ${sh.verdict} — ${cut(sh.line, 100)}${sh.issues && sh.issues.length ? `; issues: ${sh.issues.map((x) => cut(x, 80)).join('; ')}` : ''}${sh.suggestion ? `; suggestion: ${cut(sh.suggestion, 200)}` : ''}`);
    }
    const loc = new Map((storyCheck.located || []).map((l) => [l.key, l]));
    const short = (storyCheck.steps || []).filter((b) => { const r = (storyCheck.records || {})[b.key]; return r && r.verdict !== 'sound'; });
    if (short.length) lines.push('Steps that do not hold:');
    for (const b of short.slice(0, 16)) {
      const r = storyCheck.records[b.key];
      const l = loc.get(b.key);
      const where = l && l.now ? `step ${l.n} (${b.entry})` : `the step of ${b.entry} (no longer on the route)`;
      const bits = [r.issues && r.issues.length ? `issues: ${r.issues.map((x) => cut(x, 80)).join('; ')}` : '', r.suggestion ? `suggestion: ${cut(r.suggestion, 200)}` : ''].filter(Boolean);
      lines.push(`- ${where}: ${r.verdict} — ${cut(r.line, 80)}${bits.length ? `; ${bits.join('; ')}` : ''}`);
    }
    if (short.length > 16) lines.push(`- … ${short.length - 16} more (get_story_checks {path, run: "${storyCheck.id}"})`);
    if (storyCheck.overall && storyCheck.overall.retelling) lines.push(`As the audience would retell it: ${cut(storyCheck.overall.retelling, 400)}`);
    parts.push(lines.join('\n'));
  }
  if (slideCheck && slideCheck.metrics) {
    const m = slideCheck.metrics;
    const lines = [`### Slide check ${slideCheck.id}: ${m.recorded ? `${m.met} of ${m.steps} steps carried by their slides (${formatValue('slideCheck.metShare', m.metShare)})` : 'nothing recorded'}${slideCheck.stale ? ' — the deck changed since; steps are numbered as they are NOW' : ''}`];
    const loc = new Map((slideCheck.located || []).map((l) => [l.key, l]));
    const short = (slideCheck.steps || []).filter((b) => { const r = (slideCheck.records || {})[b.key]; return r && r.verdict !== 'met'; });
    const byNodes = slideCheck.units === 'nodes';
    if (short.length) lines.push(byNodes ? 'Nodes the slides do not treat as tagged:' : 'Steps whose slides do not carry them:');
    for (const b of short.slice(0, 16)) {
      const r = slideCheck.records[b.key];
      const l = loc.get(b.key);
      const where = byNodes ? `${b.key} (${(b.tags || []).join(', ')}${r.slides && r.slides.length ? `; slides ${r.slides.join(', ')}` : ''})`
        : l && l.now ? `step ${l.n} (${b.entry}; slides ${l.from}${l.to !== l.from ? `–${l.to}` : ''})` : `the step of ${b.entry} (no longer on the route)`;
      const bits = [r.missing && r.missing.length ? `missing: ${r.missing.map((x) => cut(x, 80)).join('; ')}` : '', r.drift && r.drift.length ? `drift: ${r.drift.map((x) => cut(x, 80)).join('; ')}` : '', r.suggestion ? `suggestion: ${cut(r.suggestion, 200)}` : ''].filter(Boolean);
      lines.push(`- ${where}: ${r.verdict} — ${cut(r.line, 80)}${bits.length ? `; ${bits.join('; ')}` : ''}`);
    }
    if (short.length > 16) lines.push(`- … ${short.length - 16} more (get_slide_checks {path, run: "${slideCheck.id}"})`);
    parts.push(lines.join('\n'));
  }
  const nowOf = (v, n) => { const l = (v.located || []).find((x) => x.slide === n); return l ? l.now : n; };
  const headOf = (v, n) => { const t = (v.targets || []).find((x) => x.slide === n); return t && t.heading ? ` 「${cut(t.heading, 40)}」` : ''; };
  const rec = (v, name, n) => { const p = v.personas && v.personas[name]; return p ? (p.slides || []).find((s) => s.slide === n) : null; };
  if (audience && audience.metrics) {
    const m = audience.metrics;
    const lines = [`### Audience check ${audience.id}: ${m.cells ? `${m.met} of ${m.cells} slide × persona above target (${formatValue('audience.metShare', m.metShare)}), weighted ${formatValue('audience.weightedMet', m.weightedMet)}, mean shortfall ${m.meanShortfall}` : 'nothing recorded'}${audience.stale ? ' — the deck changed since; the numbers below are where those slides are NOW' : ''}`];
    const short = (m.perSlide || []).filter((s) => s.short.length).sort((a, b) => b.short[0].shortfall - a.short[0].shortfall);
    if (short.length) lines.push('Slides below their target (slide numbers as the deck is now):');
    for (const s of short.slice(0, 14)) {
      const now = nowOf(audience, s.slide);
      const who = s.short.map((x) => {
        const r = rec(audience, x.name, s.slide);
        return `${x.name} ${x.value} / ${x.target}${r && r.line ? ` 「${cut(r.line, 60)}」` : ''}${r && r.suggestion ? ` — suggestion: ${cut(r.suggestion, 140)}` : ''}`;
      });
      lines.push(`- slide ${now == null ? `${s.slide} (gone now)` : now}${headOf(audience, s.slide)}: ${who.join('; ')}`);
    }
    if (short.length > 14) lines.push(`- … ${short.length - 14} more (get_persona_checks {path, run: "${audience.id}"})`);
    const overall = Object.entries(audience.personas || {}).filter(([, p]) => p.overall).map(([n, p]) => `${n} ${p.overall.predicted ?? ''} 「${cut(p.overall.line, 60)}」`);
    if (overall.length) lines.push(`Overall: ${overall.join('; ')}`);
    lines.push(`(Every opinion in full: get_persona_checks {path, run: "${audience.id}"}.)`);
    parts.push(lines.join('\n'));
  }
  if (presenter && presenter.metrics) {
    const m = presenter.metrics;
    const lines = [`### Presenter check ${presenter.id}: ${m.cells ? `comfortable on ${m.met} of ${m.cells} slides (${formatValue('presenter.metShare', m.metShare)})` : 'nothing recorded'}${m.mastery != null ? `, mean mastery ${m.mastery}` : ''}${m.prepMinutes != null ? `, preparation ≈ ${m.prepMinutes} min` : ''}`];
    const names = Object.keys(presenter.personas || {});
    const rows = [];
    for (const t of presenter.targets || []) {
      for (const n of names) {
        const r = rec(presenter, n, t.slide);
        if (!r) continue;
        const target = t.presenter ? t.presenter.target : 80;
        if (r.comfort >= target && r.mastery >= 60) continue;
        const now = nowOf(presenter, t.slide);
        const extra = [
          r.toLearn && r.toLearn.length ? `to learn: ${r.toLearn.map((x) => cut(x.topic, 40)).join(', ')}` : '',
          r.scriptFit && r.scriptFit.length ? `hard to say: ${r.scriptFit.map((x) => `「${cut(x.line, 30)}」${x.rewrite ? ` → 「${cut(x.rewrite, 30)}」` : ''}`).join(', ')}` : '',
        ].filter(Boolean).join('; ');
        rows.push(`- slide ${now == null ? `${t.slide} (gone now)` : now}${t.heading ? ` 「${cut(t.heading, 40)}」` : ''}: ${n} comfort ${r.comfort} / ${target}, mastery ${r.mastery}${r.line ? ` 「${cut(r.line, 60)}」` : ''}${extra ? `; ${extra}` : ''}`);
      }
    }
    if (rows.length) lines.push('Slides the presenter is not ready for:', ...rows.slice(0, 14));
    parts.push(lines.join('\n'));
  }
  if (review && review.length) {
    const sev = { major: 0, minor: 1, nit: 2 };
    const items = [...review].sort((a, b) => (sev[a.severity] ?? 3) - (sev[b.severity] ?? 3));
    parts.push(['### Open review findings', ...items.slice(0, 10).map((x) => `- slide ${x.slide ?? '?'} [${x.severity || ''}${x.aspect ? `, ${x.aspect}` : ''}]: ${cut(x.text, 200)}`), ...(items.length > 10 ? [`- … ${items.length - 10} more (get_review)`] : [])].join('\n'));
  }
  if (answers && answers.length) parts.push(['### The person\'s answers', ...answers.map((a) => `- ${cut(a.question, 160)} — ${cut(a.answer, 400)}`)].join('\n'));
  return parts.join('\n\n');
}

const BEFORE = 'What is GOOD is not in these steps: the folder\'s slide skills and paradigms say it (bootstrap lists them; get_skill / get_paradigm), and the deck\'s plan says whom each page is for (get_slide_plan; get_persona tells who they are). Read the ones that fit before you write.';

/** The instructions for one step of a run (procedure only). `ctx` = {deck, job, feedback}. */
function stepInstructions(run, step, ctx = {}) {
  const deck = ctx.deck || run.deck;
  const fin = (extra) => `finish_strategy_step {path: "${deck}", run: "${run.id}", step: "${step.id}"${extra}}`;
  const brief = run.brief ? `The person's request for this deck: ${run.brief}` : '';
  const head = `Strategy "${run.title}", round ${run.round} — step "${step.id}": ${step.label || TYPES[step.type].label}.`;
  const note = step.note ? `The strategy says for this step: ${step.note}` : '';
  const fb = ctx.feedback ? `Reflect these results (the person's strategy asks this step to use them):\n\n${ctx.feedback}` : '';
  let body;
  switch (step.type) {
    case 'knowledge':
      body = [
        `1. get_story {path: "${deck}"} — the knowledge graphs the deck names (@knowledge on its meta page) and its route (the steps); get_knowledge {path: "${deck}"} — every node of those graphs (kind, summary, content, sources) and their links.`,
        `2. ${BEFORE}`,
        `3. ${ctx.feedback ? 'Change the graphs so that they answer the results below: apply the findings whose operations fit (record_knowledge_check {path: <the graph>, run, apply: [n]} applies them and marks them applied), make the other changes with patch_knowledge and mark them applied (record_knowledge_check {decisions: [{finding: n, status: "applied"}]}); dismiss a finding you judge wrong, with the reason as its note (status "dismissed").' : 'Build up the graphs for what this deck needs: the nodes — each with its kind, a one-line summary, its content (Markdown; formulas in TeX) and its sources — and the relations between them, named in free words as the graph already names them (前提 where one must be understood before the other). Reuse a node that is there (by its id) instead of adding a twin; a graph is shared by the decks of its subject. No graph yet: create one (patch_knowledge {path: "<folder>/<subject>.kg.json", create: true, ops}; where to keep it: the folder\'s paradigms may say, else beside the decks of that subject) and attach it to the deck (patch_story setKnowledgeFiles).'}`,
        '4. Do not write slides or steps in this step.',
        `5. ${fin(', summary: "the graph(s), nodes and links added or changed, 1–4 lines"')}.`,
      ];
      break;
    case 'knowledgeCheck': {
      const args = [`path: "${deck}"`, ...(ctx.job ? [`job: "${ctx.job}"`] : [])].join(', ');
      body = [
        `1. start_knowledge_check {${args}} — one run per graph the deck names — and follow what it returns for each: read the graph whole, record the findings with record_knowledge_check {path: <the graph>, run, findings}, end each run with overall and done: true. Do not change the graphs in this step.`,
        `2. ${fin(', check: "<the run ids, comma-separated>"')} — MDP reads the numbers from the checks and decides the next step.`,
      ];
      break;
    }
    case 'tags':
      body = [
        `1. get_story {path: "${deck}"} — the tags (\`tags\`), the goals, \`earlier\` (what the decks before this one covered — what is known to this audience depends on it) and the analysis; get_knowledge {path: "${deck}"} — the nodes of its graphs and their relations.`,
        `2. ${BEFORE}`,
        `3. ${ctx.feedback ? 'Change the TAGS so that they answer the results below: a node tagged wrongly gets the kind the check names, a node the goals need that no tag names gets one, a doubtful one is made sure of (the persona, the decks before).' : 'Tag the nodes: where the talk arrives (ゴール), what it teaches (含める), what is known and only recalled (おさらい), what is assumed known (既知 — known to THIS audience, by what it brings or from the lectures before: `earlier`); a kind of the deck\'s own with its meaning where those four do not say it (defineTag). A deck with a route and no tags: routeToTags first, then adjust.'} Write them with patch_story (tag {kind, node | entries, note?, replace?}, untag, setTags, defineTag).`,
        '4. Do not write steps or slides in this step.',
        `5. ${fin(', summary: "the tags added or changed, 1–4 lines"')}.`,
      ];
      break;
    case 'tagCheck': {
      const args = [`path: "${deck}"`, ...(ctx.job ? [`job: "${ctx.job}"`] : []), ...(step.onlyChanged ? ['onlyChanged: true'] : [])].join(', ');
      body = [
        `1. start_tag_check {${args}} and follow what it returns: read the tags against the audience, the graphs and the decks before this one; record with record_tag_check (the missing nodes too), and end with overall and done: true. Do not change the deck in this step.`,
        `2. ${fin(', check: "<the tag check\'s run id>"')} — MDP reads the numbers from the check and decides the next step.`,
      ];
      break;
    }
    case 'plan':
      body = [
        `1. get_story {path: "${deck}"} — the steps with their plans, slides and tags, the deck\'s budget and the totals (\`plan\`); get_slide_plan {path: "${deck}"} — whom each page is for.`,
        `2. ${BEFORE} The paradigms say what 軽く, ふつう and 丁寧 mean for this kind of deck and how long a point takes.`,
        `3. ${ctx.feedback ? 'Change the PLAN so that it answers the results below: a plan check\'s proposal can be written as it is; where a persona fell short, more care, an example or an exercise at that step; keep within the budget.' : 'Plan each step: how carefully its node is explained (軽く / ふつう / 丁寧 — the tags suggest one: ゴール → 丁寧, 含める → ふつう, おさらい / 既知 → 軽く), how many slides in all (0 = it shares a slide), its minutes, what is added (演習, 補足, 小テスト, 予想 …, each with its minutes); the deck\'s budget on the meta page.'} Write it with patch_story (setPlan {step, depth, slides, minutes, extras}, setDeckPlan {minutes}).`,
        '4. Do not write slides in this step.',
        `5. ${fin(', summary: "the plan in brief: steps planned, slides and minutes in all, 1–4 lines"')}.`,
      ];
      break;
    case 'planCheck': {
      const args = [`path: "${deck}"`, ...(ctx.job ? [`job: "${ctx.job}"`] : []), ...(step.onlyChanged ? ['onlyChanged: true'] : [])].join(', ');
      body = [
        `1. start_plan_check {${args}} and follow what it returns: judge each step\'s plan against the audience, the paradigms and the budget; record with record_plan_check (the budget too, a proposal where a plan does not fit), and end with overall and done: true. Do not change the deck in this step.`,
        `2. ${fin(', check: "<the plan check\'s run id>"')} — MDP reads the numbers from the check and decides the next step.`,
      ];
      break;
    }
    case 'storyCheck': {
      const args = [`path: "${deck}"`, ...(ctx.job ? [`job: "${ctx.job}"`] : []), ...(step.onlyChanged ? ['onlyChanged: true'] : [])].join(', ');
      body = [
        `1. start_story_check {${args}} and follow what it returns: walk the story as its audience, step by step, without the slides; record with record_story_check (the sheet too), and end with overall and done: true. Do not change the deck in this step.`,
        `2. ${fin(', check: "<the story check\'s run id>"')} — MDP reads the numbers from the check and decides the next step.`,
      ];
      break;
    }
    case 'slideCheck': {
      const args = [`path: "${deck}"`, ...(ctx.job ? [`job: "${ctx.job}"`] : []), ...(step.onlyChanged ? ['onlyChanged: true'] : [])].join(', ');
      body = [
        `1. start_slide_check {${args}} and follow what it returns: read each step\'s slides against its node, the step before it and what the sheet says, record with record_slide_check, and end with done: true. Do not change the deck in this step.`,
        `2. ${fin(', check: "<the slide check\'s run id>"')} — MDP reads the numbers from the check and decides the next step.`,
      ];
      break;
    }
    case 'story':
      body = [
        `1. get_story {path: "${deck}"} — the story as it is and its notation (none yet → you write it first; read_deck shows the slides there are; get_knowledge the graphs it routes through).`,
        `2. ${BEFORE}`,
        `3. ${ctx.feedback ? 'Change the STORY so that it answers the results below: the steps the story check found weak or broken (their issues: a step added, moved, removed or replaced by another node), what each persona lacked where it fell short (a question before an abstraction, an example, a reminder at the point of use, a split, an order that builds up), and what the presenter cannot yet give. The slides change in the next step — here the story.' : 'Build or improve the story: the knowledge it needs (in the graphs — patch_knowledge), the audience\'s questions along the way (the sheet), and the route — one step per node, in the order the talk visits them, taking in every node tagged ゴール, 含める and おさらい (a 既知 node needs no step); side paths and branches where they help.'}`,
        '4. Write it with patch_story (keep the author\'s wording of the sheet); analyze_story and fix its errors.',
        `5. ${fin(', summary: "what you changed in the story, 1–4 lines"')}.`,
      ];
      break;
    case 'generate':
      body = [
        `1. snapshot_deck {path: "${deck}"} first — the person compares with it (Review → Changes).`,
        `2. get_story {path: "${deck}"}: follow its route — each step's node (get_knowledge for its content) and its slides; a step whose slides are still empty needs them.`,
        `3. ${BEFORE}`,
        `4. Make or revise the slides step by step (patch_story setStepSlides writes a step's slides anew — its mark and its plan stay on its first slide; replace_slide / patch_deck / edit_slides for smaller changes; write_deck only for a deck that does not exist yet): as its plan says (@plan: the care, the number of slides, the extras — an exercise, a prediction …) and as its node is tagged; every content slide on a step of the route (patch_story addStep / setStepSlide when slides are added or moved); keep the plan's directives (@audience, @presenter-persona, @paradigm, @plan); write the scripts when the deck has scripts. A deck without a route (its @plan says 道筋なし): its slides treat each node as it is tagged.${ctx.feedback ? ' Where a result below names a slide, a step or a node, change THAT one.' : ''}`,
        '5. check_deck and fix its errors; save_deck.',
        `6. ${fin(', summary: "what you made or changed, 1–4 lines"')}.`,
      ];
      break;
    case 'audienceCheck':
    case 'presenterCheck': {
      const kind = TYPES[step.type].check;
      const args = [`path: "${deck}"`, `kind: "${kind}"`, ...(ctx.job ? [`job: "${ctx.job}"`] : []), ...(step.personas ? [`personas: ${JSON.stringify(step.personas)}`] : []), ...(step.onlyChanged ? ['onlyChanged: true'] : [])].join(', ');
      body = [
        `1. start_persona_check {${args}} and follow what it returns: each persona reads on its own (the subagent ${kind === 'audience' ? 'mdp-audience-persona' : 'mdp-presenter-coach'} when you have it) and records with record_persona_check. Do not change the deck in this step.`,
        `2. When every persona is done: ${fin(', check: "<the check\'s run id>"')} — MDP reads the numbers from the check and decides the next step.`,
      ];
      break;
    }
    case 'review':
      body = [
        '1. One review round: a reviewer reads the deck as its audience and records findings (add_review); then a reviser resolves them (patch_deck, replace_slide …, resolve_review) — the subagents mdp-lecture-reviewer and mdp-lecture-reviser when you have them. The folder\'s review instructions (a skill\'s review.md) say what to look for and how to fix; the person\'s own comments (get_review, by "human") come first.',
        '2. save_deck.',
        `3. ${fin(', summary: "findings raised, fixed, left"')}.`,
      ];
      break;
    case 'deckCheck':
      body = [
        `1. check_deck {path: "${deck}"} and fix what it reports (errors first; warnings where they matter). Keep the content as it is otherwise.`,
        '2. save_deck.',
        `3. ${fin(', summary: "what you fixed and what is left"')}.`,
      ];
      break;
    case 'ask':
      body = [
        `1. Ask the person, in one short message: ${step.question} — then wait for the answer (in MDP's own runner: end your turn without finish_ai_job; MDP shows your question and sends the answer back. In a chat: ask there).`,
        `2. ${fin(', answer: "their answer"')}.`,
      ];
      break;
    case 'done':
      body = [
        `The strategy has ended (round ${run.round}). Report to the person: what was made, how the numbers went (the lines below; get_strategy_run {path: "${deck}", run: "${run.id}"} has everything) and what is left for them. save_deck if the deck has unsaved changes.`,
      ];
      break;
    default:
      body = [`(Unknown step type "${step.type}".)`];
  }
  return [head, brief, note, body.join('\n'), fb].filter(Boolean).join('\n\n');
}

/** Which results a knowledge / story / generate step reflects: its `use`, else its type's
 *  default (a check step reflects nothing). */
function usesOf(step) {
  if (!DEFAULT_USES[step.type]) return [];
  return Array.isArray(step.use) && step.use.length ? step.use : DEFAULT_USES[step.type];
}
/** The newest check of `kind` this run made (its history entry), or null. */
function lastCheckOf(run, kind) {
  return [...(run.history || [])].reverse().find((h) => h.kind === 'step' && h.check && h.check.kind === kind) || null;
}

module.exports = {
  STRATEGY_DIR, NAME_RE, ID_RE, KEEP_RUNS, MAX_STEPS, MAX_LOOPS, TYPES, USE_KINDS, DEFAULT_USE, DEFAULT_USES, METRICS, METRIC_ALIASES, OPS, BUILTINS,
  checkName, metricOf, formatValue, condText, normalizeDef, validate, errorsOf, nextOf, edgesOf, stepById, builtins, serialize,
  metricValue, newRun, start, finish, stop, enter, trendOf, runLines, runView, runSummary, runsOf, putRun, findRun,
  feedbackOf, stepInstructions, usesOf, lastCheckOf,
};

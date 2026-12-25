// Generation strategies as the renderer sees them (app/strategy.cjs, read and written
// through the service's area 'strategy'). The renderer never checks a definition itself:
// every edit of the draft goes through op 'check', which gives back the definition made
// regular, its problems and its arrows.
import { N_, t } from '../../../i18n';

export type StepType = 'knowledge' | 'knowledgeCheck' | 'story' | 'storyCheck' | 'generate' | 'slideCheck' | 'audienceCheck' | 'presenterCheck' | 'review' | 'deckCheck' | 'ask' | 'branch' | 'done';
export type UseKind = 'knowledgeCheck' | 'storyCheck' | 'slideCheck' | 'audienceCheck' | 'presenterCheck' | 'review' | 'ask';
/** The kinds of check a run records: ① the knowledge check, ② the story check, ③ the slide
 *  check, and the persona checks. */
export type CheckKind = 'knowledge' | 'story' | 'slides' | 'audience' | 'presenter';
/** The checks that steps of these types reflect when the step names none (`use`). */
export type DefaultUses = Partial<Record<string, UseKind[]>>;
export type CmpOp = '>=' | '>' | '<=' | '<' | '==' | '!=';

export interface StrategyStep {
  id: string;
  type: StepType | string;
  label?: string;
  note?: string;
  next?: string;
  use?: UseKind[];
  personas?: string[];
  onlyChanged?: boolean;
  question?: string;
  if?: { metric: string; op: CmpOp; value: number };
  then?: string;
  else?: string;
  maxLoops?: number;
  onLimit?: string;
  [k: string]: unknown;
}

export interface StrategyDef {
  version: 1;
  title: string;
  description?: string;
  by?: string;
  steps: StrategyStep[];
  [k: string]: unknown;
}

export interface StrategyProblem { level: 'error' | 'warn'; step?: string; text: string }
export interface StrategyEdge { from: string; to: string; kind: 'next' | 'then' | 'else' | 'limit'; label?: string; implicit?: boolean }

export interface StrategyBrief {
  name: string;
  title: string;
  description?: string;
  by?: string;
  builtin?: boolean;
  path?: string;
  configDir?: string;
  overrides?: string;
  steps: number;
  errors: number;
  warnings: number;
}
export interface StrategyFull extends StrategyBrief {
  def: StrategyDef | null;
  problems: StrategyProblem[];
  edges: StrategyEdge[];
  text?: string | null;
  backup?: string;
  created?: boolean;
}
export interface StrategyCheck { def: StrategyDef | null; problems: StrategyProblem[]; edges: StrategyEdge[] }

export interface StrategyMeta {
  types: Record<string, { label: string; help: string; check?: CheckKind }>;
  metrics: Record<string, { label: string; unit: 'share' | 'points' | 'count' }>;
  ops: CmpOp[];
  useKinds: UseKind[];
  defaultUse: UseKind[];
  /** Per step type (knowledge, story, generate): the checks it reflects by default. */
  defaultUses?: DefaultUses;
  maxLoops: number;
}

// ---- runs ---------------------------------------------------------------------------
export interface CheckSnapshot {
  cells?: number; planned?: number; met?: number; metShare?: number; weightedMet?: number; meanShortfall?: number; mean?: number; mastery?: number | null; lowMastery?: number[]; prepMinutes?: number;
  /** the story check and the slide check count steps (a run recorded before the route was made
   *  of steps counted beats) */
  steps?: number; beats?: number; recorded?: number; partly?: number; unmet?: number; short?: number;
  sound?: number; weak?: number; broken?: number; soundShare?: number;
  /** the knowledge check counts findings */
  graphs?: number; findings?: number; open?: number; major?: number;
}
export type RunHistoryEntry =
  | { kind: 'step'; step: string; type: string; round: number; startedAt: string; endedAt: string; summary?: string; answer?: string; check?: { id: string; kind: CheckKind; status: string; metrics: CheckSnapshot }; by?: string }
  | { kind: 'branch'; step: string; at: string; round: number; metric: string; op: CmpOp; target: number; value: number | null; from?: string; note?: string; result: boolean | null; took: 'then' | 'else' | 'limit'; to: string; back?: boolean; loops?: number; maxLoops?: number }
  | { kind: 'end'; step: string; at: string; round: number }
  | { kind: 'stopped'; at: string; round: number; reason?: string; by?: string };

export type RunStatus = 'running' | 'done' | 'stopped' | 'failed';
export interface StrategyRunSummary {
  id: string;
  strategy: string;
  title: string;
  status: RunStatus;
  round: number;
  startedAt: string;
  endedAt?: string;
  by: string;
  job?: string;
  current?: { id: string; type: string; label: string };
  steps: number;
  lastCheck?: { kind: CheckKind; metrics: CheckSnapshot };
  error?: string;
  orphaned?: boolean;
  jobStatus?: string;
}
export interface StrategyRunView {
  id: string;
  strategy: string;
  title: string;
  from: string;
  def: StrategyDef;
  deck: string;
  by: string;
  job?: string;
  brief?: string;
  status: RunStatus;
  startedAt: string;
  endedAt?: string;
  current: string | null;
  stepStartedAt?: string;
  round: number;
  history: RunHistoryEntry[];
  visits: Record<string, number>;
  edges: StrategyEdge[];
  currentStep?: { id: string; type: string; label: string };
  trend: {
    checks: { round: number; kind: CheckKind; id: string; metrics: CheckSnapshot }[];
    branches: { round: number; step: string; metric: string; value: number | null; target: number; op: CmpOp; took: string; to: string; back?: boolean }[];
  };
  lines: string[];
  error?: string;
  orphaned?: boolean;
  jobStatus?: string;
}
export interface StrategyRuns { deck: string; aiPath: string; runs: StrategyRunSummary[]; current: StrategyRunView | null; problem?: string }

// ---- how a step looks -----------------------------------------------------------------
/** Each type's colour band (one family per kind of work; the branch and the end are
 *  neutral). Text never takes these colours. */
export const TYPE_COLORS: Record<string, string> = {
  knowledge: '#9333ea',
  knowledgeCheck: '#a855f7',
  story: '#7c3aed',
  storyCheck: '#6366f1',
  generate: '#2563eb',
  slideCheck: '#4f46e5',
  audienceCheck: '#0891b2',
  presenterCheck: '#059669',
  review: '#d97706',
  deckCheck: '#64748b',
  ask: '#db2777',
  branch: '#94a3b8',
  done: '#475569',
};
export const TYPE_ORDER: StepType[] = ['knowledge', 'knowledgeCheck', 'story', 'storyCheck', 'generate', 'slideCheck', 'audienceCheck', 'presenterCheck', 'review', 'deckCheck', 'ask', 'branch', 'done'];

/** The checks a step reflects: its own `use`, else its type's default. */
export function usesOf(meta: StrategyMeta | null | undefined, s: { type: string; use?: UseKind[] }): UseKind[] {
  if (Array.isArray(s.use)) return s.use;
  return meta?.defaultUses?.[s.type] || (s.type === 'story' || s.type === 'generate' ? meta?.defaultUse || [] : []);
}
/** The step types that reflect checks (`use`). */
export const USES_TYPES = ['knowledge', 'story', 'generate'];

/** A number as its unit says (a share as %). */
export function fmtMetric(unit: string | undefined, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (unit === 'share') return `${Math.round(v * 1000) / 10} %`;
  return String(Math.round(v * 10) / 10);
}

// ---- the service's words in the UI's language -------------------------------------------
/** The names and help of the step types and the metrics, as the service sends them (op
 *  'meta', in English): marked here for the dictionary, shown through t().
 *  KEEP IN STEP with TYPES and METRICS in app/strategy.cjs. */
export const META_WORDS = [
  N_('Knowledge graph'), N_('Build up the knowledge graphs the deck routes through: the nodes it needs (content, sources, a level) and the relations between them, named in words.'),
  N_('Knowledge check'), N_('An AI checks the knowledge graphs themselves: wrong content, missing knowledge, links, granularity, sources.'),
  N_('Story'), N_('Build or revise the deck\'s story (its route through the knowledge graphs), reflecting the checks\' results.'),
  N_('Story check'), N_('An AI walks the story as its audience, without the slides: does each step of the route hold (does it follow from the step before, is what it needs visited or known), are the goals reached.'),
  N_('Make the slides'), N_('Make or revise the slides so that they follow the story.'),
  N_('Slide check'), N_('Do the slides carry the story: for each step, its node, why it comes after the step before, and what the story sheet says about that point.'),
  N_('Audience check'), N_('Each audience persona the deck is for predicts how it takes each slide.'),
  N_('Presenter check'), N_('The presenter persona: can they give each slide comfortably, and what must they learn first.'),
  N_('Review round'), N_('One round of the reviewer and the reviser (the review findings on the slides).'),
  N_('Deck check'), N_('check_deck, and fix what it reports.'),
  N_('Ask the person'), N_('A question only the person can answer; the run waits for the answer.'),
  N_('Branch'), N_('Go one way or the other on a number MDP computes; `maxLoops` limits how often it may send the run back.'),
  N_('Done'), N_('The end: the AI reports to the person.'),
  N_('Audience: above target, weighted by the targets'),
  N_('Audience: slide × persona above target'),
  N_('Audience: mean shortfall (points)'),
  N_('Audience: mean of the slides\' predicted satisfaction'),
  N_('Presenter: slides comfortable (≥ target)'),
  N_('Presenter: comfortable, weighted by the targets'),
  N_('Presenter: mean mastery'),
  N_('Presenter: slides below ready (mastery < 60)'),
  N_('Knowledge check: open findings'),
  N_('Knowledge check: open major findings'),
  N_('Story check: steps that hold'),
  N_('Story check: steps that are weak or broken'),
  N_('Story check: steps where the chain breaks'),
  N_('Slide check: steps whose slides carry them'),
  N_('Slide check: steps not fully carried (partly or unmet)'),
  N_('Slide check: steps not carried (no slides yet, or slides that do something else)'),
  N_('Story: errors in its analysis'),
  N_('Story: warnings in its analysis'),
  N_('Review: open findings'),
  N_('Review: open major findings'),
  N_('Review: open major or minor findings to fix (not questions, not "later")'),
];

/** A step type's name in the UI's language (its id while the service's words are not in). */
export function typeName(meta: StrategyMeta | null | undefined, type: string): string {
  const l = meta?.types[type]?.label;
  return l ? t(l) : type;
}

/** A step's name: its own label, else its type's name. The service fills a step without a
 *  label with its type's English name — that one is shown as the type's name too. */
export function stepLabel(meta: StrategyMeta | null | undefined, s: { type: string; label?: string }): string {
  const own = s.label && s.label !== meta?.types[s.type]?.label ? s.label : '';
  return own || typeName(meta, s.type);
}

/** A metric's name in the UI's language (its id while the service's words are not in). */
export function metricName(meta: StrategyMeta | null | undefined, metric: string): string {
  const l = meta?.metrics[metric]?.label;
  return l ? t(l) : metric;
}

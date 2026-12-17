// Generation strategies as the renderer sees them (app/strategy.cjs, read and written
// through the service's area 'strategy'). The renderer never checks a definition itself:
// every edit of the draft goes through op 'check', which gives back the definition made
// regular, its problems and its arrows.
import { N_, t } from '../../../i18n';

export type StepType = 'story' | 'generate' | 'audienceCheck' | 'presenterCheck' | 'review' | 'deckCheck' | 'ask' | 'branch' | 'done';
export type UseKind = 'audienceCheck' | 'presenterCheck' | 'review' | 'ask';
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
  types: Record<string, { label: string; help: string; check?: 'audience' | 'presenter' }>;
  metrics: Record<string, { label: string; unit: 'share' | 'points' | 'count' }>;
  ops: CmpOp[];
  useKinds: UseKind[];
  defaultUse: UseKind[];
  maxLoops: number;
}

// ---- runs ---------------------------------------------------------------------------
export interface CheckSnapshot { cells?: number; planned?: number; met?: number; metShare?: number; weightedMet?: number; meanShortfall?: number; mean?: number; mastery?: number | null; lowMastery?: number[]; prepMinutes?: number }
export type RunHistoryEntry =
  | { kind: 'step'; step: string; type: string; round: number; startedAt: string; endedAt: string; summary?: string; answer?: string; check?: { id: string; kind: 'audience' | 'presenter'; status: string; metrics: CheckSnapshot }; by?: string }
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
  lastCheck?: { kind: 'audience' | 'presenter'; metrics: CheckSnapshot };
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
    checks: { round: number; kind: 'audience' | 'presenter'; id: string; metrics: CheckSnapshot }[];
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
  story: '#7c3aed',
  generate: '#2563eb',
  audienceCheck: '#0891b2',
  presenterCheck: '#059669',
  review: '#d97706',
  deckCheck: '#64748b',
  ask: '#db2777',
  branch: '#94a3b8',
  done: '#475569',
};
export const TYPE_ORDER: StepType[] = ['story', 'generate', 'audienceCheck', 'presenterCheck', 'review', 'deckCheck', 'ask', 'branch', 'done'];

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
  N_('Story graph'), N_('Build or revise the story graph (the deck\'s flow file), reflecting the checks\' results.'),
  N_('Make the slides'), N_('Make or revise the slides so that they follow the story graph.'),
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
  N_('Audience: mean predicted satisfaction'),
  N_('Presenter: slides comfortable (≥ target)'),
  N_('Presenter: comfortable, weighted by the targets'),
  N_('Presenter: mean mastery'),
  N_('Presenter: slides below ready (mastery < 60)'),
  N_('Story graph: errors in its analysis'),
  N_('Story graph: warnings in its analysis'),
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

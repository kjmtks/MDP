// Generation strategies as the renderer sees them (app/strategy.cjs, read and written
// through the service's area 'strategy'). The renderer never checks a definition itself:
// every edit of the draft goes through op 'check', which gives back the definition made
// regular, its problems and its arrows.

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

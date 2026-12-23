// The persona checks as app/personaChecks.cjs gives them (the service's area `checks`):
// a run = one check of a deck by its audience personas or its presenter, kept in
// `<deck>.ai.json`. Slide numbers are the deck's as it was when the run was made;
// `located` says where each one is now.
import { N_ } from '../../../i18n';

export type CheckKind = 'audience' | 'presenter';
export type RunStatus = 'running' | 'done';
export type PersonaStatus = 'pending' | 'running' | 'done';

export interface CheckTarget {
  slide: number;
  id?: string;
  heading: string;
  page?: number | null;
  cover?: boolean;
  carried?: boolean;
  /** an `onlyChanged` run read this unchanged slide again: the earlier numbers per persona */
  control?: Record<string, { predicted?: number; comfort?: number; mastery?: number }>;
  audience?: { name: string; target: number }[];
  presenter?: { name: string; target: number };
}

/** One anchor of a scale: what a number means. */
export interface ScaleAnchor { value: number; words: string }

/** How far the control slides of an `onlyChanged` run moved although they had not changed
 *  (audience: satisfaction; presenter: comfort, with mastery beside it). */
export interface CheckDrift {
  slides: number[];
  cells: number;
  mean?: number;
  max?: number;
  items: { slide: number; name: string; before: number; after: number; diff: number; masteryBefore?: number; masteryAfter?: number }[];
}

export interface ToLearn { topic: string; explain?: string; source?: string }
export interface LikelyQuestion { q: string; a?: string }
export interface ScriptFit { line: string; why?: string; rewrite?: string }

/** What a persona says AT a place of the slide — pinned there on the preview.
 *  audience: question | stuck | comment | praise; presenter: question (one they cannot
 *  answer yet) | hard | unsure | comment. `target` = a focus target (#name, 「words」,
 *  item:…), `quote` = the words there as shown. */
export interface Remark { kind: string; line: string; target?: string; quote?: string; detail?: string }

export interface CheckRecord {
  slide: number;
  line: string;
  at?: { slide: number; id?: string; heading?: string };
  carried?: boolean;
  unplanned?: boolean;
  // audience
  predicted?: number;
  opinion?: string;
  tags?: string[];
  suggestion?: string;
  // presenter
  comfort?: number;
  mastery?: number;
  toLearn?: ToLearn[];
  questions?: LikelyQuestion[];
  scriptFit?: ScriptFit[];
  note?: string;
  remarks?: Remark[];
}

export interface CheckOverall {
  line: string;
  predicted?: number;
  retelling?: string;
  comfort?: number;
  mastery?: number;
  prepMinutes?: number;
  summary?: string;
}

export interface Agg { cells: number; met?: number; metShare?: number; weightedMet?: number; meanShortfall?: number; mean?: number }

export interface CheckMetrics extends Agg {
  planned: number;
  recorded: number;
  perPersona: Record<string, Agg & { planned: number; status: PersonaStatus; overall?: CheckOverall }>;
  perSlide: { slide: number; recorded: number; planned: number; met: boolean; short: { name: string; target: number; value: number; shortfall: number }[] }[];
  mastery?: number | null;
  lowMastery?: number[];
  briefing?: { items: number; understood: number; progress: number | null };
  prepMinutes?: number;
  drift?: CheckDrift | null;
}

export interface CheckRunView {
  id: string;
  kind: CheckKind;
  at: string;
  updatedAt?: string;
  deck: string;
  by: string;
  job?: string;
  lang: 'ja' | 'en';
  status: RunStatus;
  onlyChanged?: boolean;
  targets: CheckTarget[];
  personas: Record<string, { status: PersonaStatus; slides: CheckRecord[]; overall: CheckOverall | null }>;
  understood?: Record<string, boolean>;
  metrics: CheckMetrics;
  located: { slide: number; now: number | null; changed: boolean }[];
  stale: boolean;
  changedSlides: number[];
  missing?: Record<string, number[]>;
  /** the hashes the run compares slides by (2 = as the audience meets them, for an audience check) */
  hv?: number;
  /** the scale each persona was judged on — `own` = the measures its file defines */
  scales?: Record<string, { predicted?: ScaleAnchor[]; overall?: ScaleAnchor[]; comfort?: ScaleAnchor[]; mastery?: ScaleAnchor[]; own: string[] }>;
}

export interface CheckRunSummary {
  id: string;
  kind: CheckKind;
  at: string;
  updatedAt?: string;
  by: string;
  job?: string;
  status: RunStatus;
  onlyChanged?: boolean;
  slides: number;
  personas: { name: string; status: PersonaStatus; recorded: number; planned: number }[];
  metrics: { cells: number; planned: number; met?: number; metShare?: number; weightedMet?: number; meanShortfall?: number; mean?: number; mastery?: number | null; briefing?: CheckMetrics['briefing']; prepMinutes?: number; drift?: { mean?: number; max?: number; cells: number } };
}

export interface CheckList {
  deck: string;
  aiPath: string;
  runs: { audience: CheckRunSummary[]; presenter: CheckRunSummary[] };
  latest: { audience: CheckRunView | null; presenter: CheckRunView | null };
  problem?: string;
}

export interface CheckMark { slide: number; changed?: boolean; short: { name: string; target: number; value: number; shortfall: number; color?: string }[] }
/** One remark as the preview pins it (op `marks`): its slide as the deck is NOW, the
 *  check it is from, the persona's face, and that slide's numbers for the persona. */
export interface SlideRemark extends Remark {
  slide: number;
  changed?: boolean;
  carried?: boolean;
  check: CheckKind;
  run: string;
  persona: string;
  i: number;
  color?: string;
  title?: string;
  iconPath?: string;
  value?: number;
  comfort?: number;
  mastery?: number;
  goal?: number;
}
export interface CheckMarks { deck: string; run: string | null; presenterRun?: string; at?: string; status?: RunStatus; stale?: boolean; marks: CheckMark[]; remarks?: SlideRemark[] }

/** The words and the sign of each kind of remark. */
export const REMARK_KIND: Record<CheckKind, Record<string, { label: string; glyph: string }>> = {
  audience: {
    question: { label: N_('question'), glyph: '?' },
    stuck: { label: N_('lost here'), glyph: '!' },
    comment: { label: N_('comment'), glyph: '…' },
    praise: { label: N_('worked for them'), glyph: '✓' },
  },
  presenter: {
    question: { label: N_('a question they cannot answer yet'), glyph: '?' },
    hard: { label: N_('hard to say'), glyph: '!' },
    unsure: { label: N_('not sure it is right'), glyph: '~' },
    comment: { label: N_('comment'), glyph: '…' },
  },
};
export const remarkKey = (r: Pick<SlideRemark, 'run' | 'persona' | 'slide' | 'i'>) => `${r.run}|${r.persona}|${r.slide}|${r.i}`;
export const remarkKind = (check: CheckKind, kind: string) => REMARK_KIND[check][kind] || REMARK_KIND[check].comment;

/** `<persona>|<slide>|learn:<i>` / `…|q:<i>` — the keys the briefing's ticks use
 *  (app/personaChecks.cjs `briefingKeys`). */
export const briefingKey = (persona: string, slide: number, kind: 'learn' | 'q', i: number) => `${persona.toLowerCase()}|${slide}|${kind}:${i}`;

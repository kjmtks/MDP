// The story of a deck as app/storyService.cjs returns it (storyCompute IPC / POST
// /api/story): the deck's @story / @beat / @branch read against the knowledge graphs it
// names (.kg.json). The renderer never parses a story or a graph itself — app/story.cjs
// and app/knowledge.cjs are the one implementation; these are only the shapes.

/** An entry of a beat's knowledge, a side path, the goals or what is assumed known:
 *  `#id` (a graph node) or the deck's own words. */
export interface StoryEntry {
  /** `#id` or `local:<words>` — the map node it is. */
  key: string;
  ref: string | null;
  name: string;
  note: string;
  raw: string;
  label: string;
  /** The graph it is in (null: the deck's own words, or an id no graph has). */
  kg: string | null;
  known: boolean;
  malformed?: boolean;
}
export interface StoryField { label: string; value: string; role: string | null }
export interface StorySidePath { path: StoryEntry[]; label: string; raw: string }
export interface StoryBeat {
  id: string;
  /** Its place on the route (1-based). */
  n: number;
  title: string;
  explicitId: boolean;
  kind: string;
  /** The slide it is written on, and every slide it runs over (1-based, the tools'). */
  slide: number;
  slides: number[];
  pages: number[];
  knowledge: StoryEntry[];
  fields: StoryField[];
  sidePaths: StorySidePath[];
  notes: string[];
  /** Its slides have nothing but the beat yet. */
  skeleton: boolean;
}
export interface StoryBranch {
  id: string; n: number; title: string; explicitId: boolean;
  slide: number; slides: number[]; pages: number[];
  from: string; purpose: string; knowledge: StoryEntry[]; fields: StoryField[];
}
export interface StorySlide { slide: number; id: string; page: number | null; heading: string; hidden: boolean; cover: boolean; beat: string | null; branch: string | null }
export interface MapNode {
  key: string;
  ref: string | null;
  local: boolean;
  /** `#id` the graphs do not have. */
  missing?: boolean;
  kg: string | null;
  label: string;
  kind: string;
  summary: string;
  content: string;
  sources: string;
  x?: number;
  y?: number;
  /** The beats (their n) that visit it. */
  visits: number[];
  sideOf: (number | string)[];
  assumed: boolean;
  goal: boolean;
}
export type MapEdge =
  | { type: 'kg'; source: string; target: string; relation: string; prereq: boolean; kg: string }
  | { type: 'route'; source: string; target: string; beat: number; from: number; step: number }
  | { type: 'side'; source: string; target: string; beat?: number; branch?: string; path?: number; label?: string };
export interface StoryFinding {
  level: 'error' | 'warn' | 'info';
  code: string;
  params: Record<string, string | number>;
  text: string;
  /** beat ids */
  beats: string[];
  /** map keys (#id / local:words) */
  nodes: string[];
  slides: number[];
}
export interface StorySummary {
  beats: number; branches: number; contentSlides: number; slidesInBeats: number; slidesInNoBeat: number;
  knowledgeFiles: number; kgNodes: number; visited: number; local: number; assumed: number;
  goals: number; goalsReached: number; errors: number; warnings: number; notes: number;
}
export interface StoryView {
  lang: 'ja' | 'en';
  /** The graphs' paths as the deck writes them. */
  knowledge: string[];
  sheet: { text: string; goals: StoryEntry[]; assumed: StoryEntry[] } | null;
  beats: StoryBeat[];
  branches: StoryBranch[];
  slides: StorySlide[];
  map: { nodes: MapNode[]; edges: MapEdge[] };
  analysis: { summary: StorySummary; findings: StoryFinding[] };
}
export interface StoryKgInfo { written: string; path: string; ok: boolean; error?: string; label?: string; nodes?: number; edges?: number; problems?: string[] }
export type StoryPositions = Record<string, { x: number; y: number }>;

export interface StoryViewResult {
  deck: string;
  deckTitle: string;
  view: StoryView;
  knowledge: StoryKgInfo[];
  /** The graphs read now (pass them back as `known`). */
  kgTexts: Record<string, string>;
  /** The map's layout of the deck's own entries (`local:<words>`). */
  positions: StoryPositions;
  /** The deck's story is still in its retired flow file. */
  legacyFlow?: { path: string; steps: number };
}
export interface StoryApplyResult extends Partial<Omit<StoryViewResult, 'deck'>> {
  deck: string;
  before: string;
  text: string;
  changed: boolean;
  edit: { from: number; to: number; insert: string };
  created: string[];
  report?: { beats: number; newSlides: number; branches: number; stepsWithoutSlides: string[] };
}
export interface KgApplyResult { path: string; conflict?: boolean; created?: boolean; before?: string; text: string; changed?: boolean; ids?: string[]; renamed?: { from: string; to: string }[] }
/** What the review's readiness check and the presenter read (storyCompute `summary`). */
export interface PresenterBeat { n: number; title: string; kind: string; from: number; to: number; question: string; insight: string; link: string }
export interface StorySummaryResult { deck: string; beats: PresenterBeat[]; check: { beats: number; errors: number; warnings: number; inNoBeat: number; legacyFlow: boolean }; kgTexts: Record<string, string> }

/** What is selected in the Story panel: a node of the map (its key: `#id` or
 *  `local:<words>`), a beat or a branch of the deck, a link of a knowledge graph. */
export type StorySel =
  | { kind: 'node'; key: string }
  | { kind: 'beat'; id: string }
  | { kind: 'branch'; id: string }
  | { kind: 'link'; kg: string; source: string; target: string; relation: string }
  | null;

export type StoryOp =
  | { op: 'addBeat'; title: string; id?: string; kind?: string; knowledge?: string[]; fields?: Record<string, string>; slide?: number; after?: string | null }
  | { op: 'setBeat'; id: string; title?: string; kind?: string; knowledge?: string[]; fields?: Record<string, string | null>; sidePaths?: { path: string[]; label?: string }[]; newId?: string }
  | { op: 'removeBeat'; id: string }
  | { op: 'setBeatSlide'; id: string; slide: number }
  | { op: 'moveBeat'; id: string; after: string | null }
  | { op: 'visit'; beat: string; entry: string; index?: number }
  | { op: 'unvisit'; beat: string; key: string }
  | { op: 'addSidePath'; beat: string; path: string[]; label?: string }
  | { op: 'removeSidePath'; beat: string; index: number }
  | { op: 'addBranch'; title: string; from?: string; purpose?: string; knowledge?: string[]; slide?: number; after?: string | null }
  | { op: 'setBranch'; id: string; title?: string; from?: string; purpose?: string; knowledge?: string[] }
  | { op: 'removeBranch'; id: string }
  | { op: 'setSheet'; text: string }
  | { op: 'setSheetField'; field: 'goal' | 'assumed'; entries: string[] }
  | { op: 'setKnowledgeFiles'; paths: string[] }
  | { op: 'renameRef'; from: string; to: string }
  | { op: 'promote'; name: string; to: string }
  | { op: 'importFlow'; replace?: boolean }
  | { op: 'clearStory' };

export type KgOp =
  | { op: 'addNode'; label: string; id?: string; kind?: string; summary?: string; content?: string; sources?: string; x?: number; y?: number }
  | { op: 'setNode'; id: string; label?: string; kind?: string; summary?: string; content?: string; sources?: string; newId?: string }
  | { op: 'removeNode'; id: string }
  | { op: 'addEdge'; source: string; target: string; relation?: string }
  | { op: 'setEdge'; source: string; target: string; relation?: string; newRelation?: string; newSource?: string; newTarget?: string }
  | { op: 'removeEdge'; source: string; target: string; relation?: string }
  | { op: 'moveNodes'; positions: Record<string, { x: number; y: number } | null> }
  | { op: 'setGraph'; label?: string; description?: string; lang?: string };

export type StoryRequest =
  | { fn: 'view'; deckPath: string; deckText?: string; known?: Record<string, string>; positions?: StoryPositions; legacy?: boolean }
  | { fn: 'summary'; deckPath: string; deckText?: string; known?: Record<string, string>; legacy?: boolean }
  | { fn: 'apply'; deckPath: string; ops: StoryOp[]; deckText?: string; known?: Record<string, string>; positions?: StoryPositions }
  | { fn: 'retireFlow'; deckPath: string }
  | { fn: 'positions'; deckPath: string; positions: Record<string, { x: number; y: number } | null>; replace?: boolean }
  | { fn: 'kgApply'; path: string; ops: KgOp[]; expect?: string; create?: boolean; label?: string; lang?: string }
  | { fn: 'kgWrite'; path: string; text: string; expect: string }
  | { fn: 'kgRelative'; deckPath: string; path: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type StoryResult = any;

/** Colours for the kinds people often write (a kind is free words; others are grey). */
const KIND_COLORS: [RegExp, string][] = [
  [/^(問い|question)/i, '#e0912f'],
  [/^(主張|claim)/i, '#3b82c4'],
  [/^(説明|explanation)/i, '#5b8f9e'],
  [/^(例|具体例|example)/i, '#3f9c5a'],
  [/^(定義|definition)/i, '#8a6cc4'],
  [/^(定理|命題|性質|theorem|proposition|property)/i, '#7a5fb0'],
  [/^(結論|まとめ|conclusion|summary)/i, '#c4473b'],
  [/^(手法|方法|アルゴリズム|method|algorithm)/i, '#2f8f86'],
  [/^(概念|concept)/i, '#5b78b0'],
  [/^(補足|余談|aside)/i, '#8d8d8d'],
];
export const KIND_NONE_COLOR = '#9aa3ad';
export const kindColor = (kind: string | null | undefined) => {
  const k = String(kind || '').trim();
  if (!k) return KIND_NONE_COLOR;
  for (const [re, c] of KIND_COLORS) if (re.test(k)) return c;
  return KIND_NONE_COLOR;
};

/** The beat fields the presenter and the review read, in the inspector's order. */
export const BEAT_FIELDS: { role: string; ja: string; en: string }[] = [
  { role: 'question', ja: '問い', en: 'question' },
  { role: 'device', ja: '仕掛け', en: 'device' },
  { role: 'insight', ja: '腹落ち', en: 'insight' },
  { role: 'link', ja: 'つなぎ', en: 'link' },
  { role: 'time', ja: '時間', en: 'time' },
];
export const fieldOf = (b: { fields: StoryField[] }, role: string) => b.fields.find((f) => f.role === role)?.value || '';

/** The smallest edit turning `a` into `b` (≡ app/story.cjs diffEdit). */
export function diffEdit(a: string, b: string): { from: number; to: number; insert: string } {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

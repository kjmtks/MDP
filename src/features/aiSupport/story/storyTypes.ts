// The story graph as app/storyService.cjs returns it (storyCompute IPC / POST /api/story).
// The renderer never parses or edits a flow itself — app/story.cjs is the one
// implementation; these are only the shapes it answers with.

export type StoryKind = 'question' | 'claim' | 'explanation' | 'example' | 'definition' | 'conclusion' | 'aside' | 'other' | '';

export interface StoryNodeSlide { id: string; slide: number | null; page: number | null; heading: string }
export interface StoryArrow { to: string; label?: string }
export interface StoryNode {
  id: string;
  /** Its place in the file (1-based). */
  n: number;
  /** The number the author wrote (`3`, `2b`), '' when none. */
  num: string;
  title: string;
  kind: StoryKind;
  kindLabel: string;
  explicitId: boolean;
  slides: StoryNodeSlide[];
  fields: Record<string, string>;
  next: string[];
  related: StoryArrow[];
  /** 1-based line of its heading in the flow file. */
  line: number;
}
export interface StoryEdge { from: string; to: string; type: 'main' | 'related'; label?: string; implicit?: boolean }
export interface StorySlide { slide: number; id: string; page: number | null; heading: string; hidden: boolean; cover: boolean; node: string | null; named: boolean }
export interface StoryFinding { level: 'error' | 'warn' | 'info'; code: string; text: string; nodes: string[]; slides: number[] }
export interface StorySummary {
  nodes: number;
  edges: { main: number; related: number };
  implicitMain: boolean;
  starts: number;
  ends: number;
  branches: number;
  merges: number;
  cycles: number;
  mainLine: string[];
  singleLine: boolean;
  coveredSlides: number;
  contentSlides: number;
  errors: number;
  warnings: number;
  notes: number;
}
export interface StoryView {
  title: string;
  lang: 'ja' | 'en';
  explicitMain: boolean;
  nodes: StoryNode[];
  edges: StoryEdge[];
  slides: StorySlide[];
  analysis: { summary: StorySummary; findings: StoryFinding[] };
}
export type StoryPositions = Record<string, { x: number; y: number }>;

export interface StoryResult {
  deck: string;
  flowPath: string;
  exists: boolean;
  /** The flow file's text (LF). */
  text: string;
  deckTitle?: string;
  view: StoryView;
  positions?: StoryPositions;
  created?: string[];
  /** edit / write: the text before (undo). */
  before?: string;
  changed?: boolean;
  /** write: the file changed meanwhile — nothing written. */
  conflict?: boolean;
}

export type StoryOp =
  | { op: 'addNode'; title: string; kind?: StoryKind; slides?: string[]; fields?: Record<string, string>; after?: string | null; next?: (string | StoryArrow)[]; related?: StoryArrow[]; from?: { id: string; type?: 'main' | 'related'; label?: string }[]; id?: string; splice?: boolean }
  | { op: 'removeNode'; id: string; bridge?: boolean }
  | { op: 'setNode'; id: string; title?: string; kind?: StoryKind; slides?: string[]; fields?: Record<string, string | null> }
  | { op: 'addEdge' | 'removeEdge'; from: string; to: string; type: 'main' | 'related'; label?: string }
  | { op: 'setEdge'; from: string; to: string; type: 'main' | 'related'; label?: string; newType?: 'main' | 'related' }
  | { op: 'moveNode'; id: string; after: string | null; relink?: boolean }
  | { op: 'setTitle'; title: string };

export type StoryRequest =
  | { fn: 'view'; deckPath: string; deckText?: string; flowText?: string; exists?: boolean }
  | { fn: 'edit'; deckPath: string; ops: StoryOp[]; deckText?: string; title?: string }
  | { fn: 'write'; deckPath: string; text: string; expect: string; deckText?: string }
  | { fn: 'positions'; deckPath: string; positions: Record<string, { x: number; y: number } | null>; replace?: boolean };

/** The kinds, in the menu's order, with the label a Japanese / an English file uses. */
export const STORY_KINDS: { key: Exclude<StoryKind, '' | 'other'>; ja: string; en: string; color: string }[] = [
  { key: 'question', ja: '問い', en: 'Question', color: '#e0912f' },
  { key: 'claim', ja: '主張', en: 'Claim', color: '#3b82c4' },
  { key: 'explanation', ja: '説明', en: 'Explanation', color: '#5b8f9e' },
  { key: 'example', ja: '例', en: 'Example', color: '#3f9c5a' },
  { key: 'definition', ja: '定義', en: 'Definition', color: '#8a6cc4' },
  { key: 'conclusion', ja: '結論', en: 'Conclusion', color: '#c4473b' },
  { key: 'aside', ja: '補足', en: 'Aside', color: '#8d8d8d' },
];
export const kindInfo = (k: StoryKind) => STORY_KINDS.find((x) => x.key === k);
export const KIND_NONE_COLOR = '#9aa3ad';

/** The fields the app reads (presenter, review) — in this order in the inspector. */
export const STORY_FIELDS_JA = ['学生の問い', '仕掛け', '腹落ち', 'つなぎ', '時間'];
export const STORY_FIELDS_EN = ['question', 'device', 'lands', 'link', 'time'];
/** The audience's question, whichever label the file uses (≡ app/story.cjs QUESTION_LABEL). */
export const QUESTION_LABEL = /^(学生の問い|聴衆の問い|問い|question|student'?s question|audience'?s question)$/i;
export const questionOf = (n: StoryNode) => {
  const k = Object.keys(n.fields).find((x) => QUESTION_LABEL.test(x));
  return k ? n.fields[k] : '';
};

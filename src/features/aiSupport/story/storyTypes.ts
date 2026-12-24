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
  /** Written as this old id, which the graph keeps as an alias of `ref` (renamed since). */
  renamedFrom?: string;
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
  /** Its level in the graph: 1 = the trunk, more = finer detail (the deck's own words: 1). */
  level: number;
  /** 既存 (known in the field) / 独自 (the lab's own), when the graph says. */
  origin?: string;
  tags?: string[];
  /** Its former ids (a node renamed keeps them: decks that name one still find it). */
  aliases?: string[];
  /** The map key of the node whose frame it is drawn in (`group` in the graph). */
  group?: string;
  /** A frame written that the map cannot use (no such node, itself, a cycle of frames): the id as written. */
  groupBad?: string;
  /** Its look, where it differs from the default (a box, a solid border, the kind's colour). */
  style?: KgStyle;
  summary: string;
  content: string;
  sources: string;
  /** Its pages (the format's `urls`), one a line: an https:// URL, wiki:path, repo:ns/name/path or [name](any of them). */
  urls: string;
  /** Its pages as shown (knowledge.cjs urlLinks): only an https:// one opens (`href`). */
  links?: KgUrlLink[];
  x?: number;
  y?: number;
  /** The beats (their n) that visit it. */
  visits: number[];
  sideOf: (number | string)[];
  assumed: boolean;
  goal: boolean;
}
/** A node's page as the map shows it: its words (the [name] or the address), the address to open
 *  (https:// only — `wiki:` and `repo:` name pages of the service the graph comes from), its form
 *  and the item as written. */
export interface KgUrlLink { text: string; href?: string; kind: 'http' | 'wiki' | 'repo' | 'bad'; item: string }
export type MapEdge =
  | { type: 'kg'; source: string; target: string; relation: string; line: KgLine; head: KgHead; note?: string; origin?: string; tags?: string[]; kg: string }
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
/** How a relation is drawn — its look only (the author: what it means is its words). */
export type KgLine = 'solid' | 'dashed' | 'dotted' | 'thick';
export type KgHead = 'end' | 'both' | 'none';
/** A node's look (the format's `style`; ≡ app/kgFormat.cjs COLORS / SHAPES): its colour (none =
 *  the kind's), its shape and its border (a line's look). */
export const KG_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'] as const;
export type KgColor = (typeof KG_COLORS)[number];
export const KG_SHAPES = ['box', 'round', 'ellipse', 'hexagon'] as const;
export type KgShape = (typeof KG_SHAPES)[number];
/** The colours as the portal draws them (kgraph.py COLOR_HEX: the line's): a swatch's. */
export const KG_COLOR_HEX: Record<KgColor, string> = {
  red: '#a63a32', orange: '#b45d1c', yellow: '#8a6d00', green: '#2f7a53', teal: '#1f7a78', blue: '#2d5694', purple: '#6e4f9c', pink: '#9c2f70', gray: '#5f6368',
};
export interface KgStyle { color?: KgColor; shape?: KgShape; border?: KgLine }
/** A change of a node's look: the fields given are laid over it ('' or null = back to the default). */
export interface KgStyleEdit { color?: KgColor | '' | null; shape?: KgShape | '' | null; border?: KgLine | '' | null }
export interface StoryKgInfo {
  written: string; path: string; ok: boolean; error?: string; label?: string; nodes?: number; edges?: number; problems?: string[];
  /** The deepest level its nodes have (1: no levels). */
  levels?: number;
  /** The view the graph opens with (the portal's start view): the map starts at its level. */
  startView?: { name: string; level: number | null; open: string[] } | null;
  /** Why it cannot be written here (a git link's graph: changed in a clone of its repository). */
  readOnly?: string;
  /** Its page on its host's web pages (a graph read through a git link). */
  web?: string;
  /** The git working copy it is kept in (a clone: committed and pushed with one's git tool). */
  inGit?: string;
  /** Where MDP keeps its knowledge checks: a graph kept in git — outside its repository. */
  checksAt?: string;
  /** Why MDP keeps no knowledge check for it (the workspace itself is in its working copy). */
  noChecks?: string;
}

// ---- the author's four steps (app/storyFlow.cjs) and their checks: the knowledge check
// (app/knowledgeChecks.cjs), the story check (app/storyChecks.cjs), the slide check
// (app/slideChecks.cjs) ----
export type FlowState = 'todo' | 'doing' | 'warn' | 'done';
export interface FlowCheckSlim { id: string; at: string; status: string; stale?: boolean; cells?: number; met?: number; metShare?: number; weightedMet?: number; mastery?: number | null }
export interface FlowPhaseKnowledge {
  key: 'knowledge'; state: FlowState; graphs: number; nodes: number; edges: number; unreadable: number; kgErrors: number; kgWarnings: number; visited: number;
  /** The graphs' newest knowledge checks together: `fresh` = done and the graph unchanged since. */
  check: { graphs: number; checked: number; fresh: number; running: number; open: number; major: number; at?: string } | null;
}
export interface FlowPhaseRoute {
  key: 'route'; state: FlowState; beats: number; branches: number; sheet: boolean; errors: number; warnings: number; goals: number; goalsReached: number; inNoBeat: number;
  check: { id: string; at: string; status: string; beats: number; recorded: number; sound: number; weak: number; broken: number; soundShare?: number; sheet?: StoryVerdict; stale?: boolean; changed: number; unchecked: number } | null;
}
export interface FlowPhaseSlides {
  key: 'slides'; state: FlowState; beats: number; skeletons: number; contentSlides: number;
  check: { id: string; at: string; status: string; beats: number; recorded: number; met: number; partly: number; unmet: number; metShare?: number; stale?: boolean; changed: number; unchecked: number } | null;
}
export interface FlowPhaseIterate {
  key: 'iterate'; state: FlowState;
  audience: FlowCheckSlim | null; presenter: FlowCheckSlim | null;
  strategy: { id: string; title: string; status: string; round: number; current?: string } | null;
}
export type FlowPhase = FlowPhaseKnowledge | FlowPhaseRoute | FlowPhaseSlides | FlowPhaseIterate;
export interface StoryFlow {
  phases: [FlowPhaseKnowledge, FlowPhaseRoute, FlowPhaseSlides, FlowPhaseIterate];
  next: FlowPhase['key'];
  nextKey: string;
  nextText: string;
}
/** ② The story check: the route walked as its audience, without the slides. */
export type StoryVerdict = 'sound' | 'weak' | 'broken';
export interface StoryCheckRecord { verdict: StoryVerdict; line: string; issues?: string[]; suggestion?: string; carried?: boolean }
export interface StoryCheckView {
  id: string; kind: 'story'; at: string; updatedAt?: string; by?: string; job?: string; status: 'running' | 'done';
  beats: { id: string; n: number; title: string; carried?: boolean; skipped?: boolean }[];
  records: Record<string, StoryCheckRecord>;
  /** The story sheet's verdict (null: none recorded; the deck may have no sheet — `withSheet`). */
  sheet: (StoryCheckRecord & { carried?: boolean }) | null;
  withSheet: boolean;
  overall: { line: string; retelling?: string } | null;
  metrics: { beats: number; recorded: number; sound: number; weak: number; broken: number; short: number; skipped: number; soundShare?: number; sheet: StoryVerdict | null };
  /** Where each checked beat is now: `now` = its id now (null: gone), `changed` = its story changed since. */
  located: { id: string; now: string | null; n?: number; changed: boolean }[];
  stale: boolean;
  sheetChanged: boolean;
  changedBeats: string[];
  /** Beats of the story now that this check has no verdict for (not asked, or added since). */
  unchecked: string[];
  missing?: string[];
}
/** ③ The slide check: does each beat's stretch of slides carry it. */
export type SlideVerdict = 'met' | 'partly' | 'unmet';
export interface SlideCheckRecord { verdict: SlideVerdict; line: string; missing?: string[]; drift?: string[]; suggestion?: string; carried?: boolean; auto?: boolean }
export interface SlideCheckView {
  id: string; kind: 'slides'; at: string; updatedAt?: string; by?: string; job?: string; status: 'running' | 'done';
  beats: { id: string; n: number; title: string; explicitId?: boolean; from: number; to: number; skeleton?: boolean; carried?: boolean; skipped?: boolean }[];
  records: Record<string, SlideCheckRecord>;
  overall: { line: string } | null;
  metrics: { beats: number; recorded: number; met: number; partly: number; unmet: number; short: number; skeletons: number; skipped: number; metShare?: number };
  /** Where each checked beat is now: `now` = its id now (null: gone), `changed` = its slides changed since. */
  located: { id: string; now: string | null; n?: number; from?: number; to?: number; changed: boolean }[];
  stale: boolean;
  changedBeats: string[];
  unchecked: string[];
  missing?: string[];
}
/** ① The knowledge check: a graph read whole by an AI; its runs live in the graph file. */
export type KgFindingKind = 'content' | 'missing' | 'relation' | 'granularity' | 'duplicate' | 'source' | 'notation' | 'other';
export interface KgFinding {
  /** Its number in the run (1-based). */
  i: number;
  kind: KgFindingKind;
  severity: 'major' | 'minor' | 'nit';
  line: string;
  nodes?: string[];
  edge?: { source: string; target: string; relation?: string };
  detail?: string;
  suggestion?: string;
  /** The graph operations that make the fix (applied with one click). */
  ops?: KgOp[];
  status: 'open' | 'applied' | 'dismissed';
  note?: string;
  decidedBy?: string;
  decidedAt?: string;
  /** A node it names changed since the check / every node it names is gone. */
  changed?: boolean;
  gone?: boolean;
}
export interface KnowledgeCheckView {
  id: string; kind: 'knowledge'; at: string; updatedAt?: string; by?: string; job?: string; status: 'running' | 'done';
  deck?: string; goals?: string[];
  nodes: number; edges: number;
  findings: KgFinding[];
  overall: { line: string; summary?: string } | null;
  metrics: { findings: number; open: number; major: number; minor: number; nit: number; applied: number; dismissed: number; withOps: number };
  /** The graph changed since the check. */
  stale: boolean;
  changedNodes: string[];
  newNodes: string[];
}
export interface KnowledgeChecksOfGraph {
  path: string; written: string; label: string;
  runs: { id: string; at: string; status: string; metrics: { findings: number; open: number; major: number } }[];
  check: KnowledgeCheckView | null;
  /** Read through a git link: its findings are fixed in a clone of its repository and pushed. */
  readOnly?: string;
  web?: string;
  /** A graph kept in git: where MDP keeps its checks, outside the repository. */
  checksAt?: string;
  /** Why MDP keeps no knowledge check for it. */
  noChecks?: string;
}
/** A slide (as it is now) where the newest audience check found personas below their target. */
export interface AudienceShort { slide: number; short: { name: string; target: number; value: number; shortfall: number }[]; changed?: boolean }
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
  /** Where the deck stands on the four steps: knowledge graph → route → slides → trial and error. */
  flow?: StoryFlow;
  /** The newest check of each graph the deck names (① — kept in the graphs). */
  knowledgeChecks?: KnowledgeChecksOfGraph[];
  /** The newest story check (②), its beats placed in the story as it is now. */
  storyCheck?: StoryCheckView | null;
  /** The newest slide check (③), its beats placed in the deck as it is now. */
  slideCheck?: SlideCheckView | null;
  audienceShort?: AudienceShort[];
  /** Graphs read through a git link with a newer commit than the deck last saw, and the
   *  nodes the story names that changed since (app/kgSeen.cjs). */
  kgChanges?: KgChangesOfGraph[];
  /** A graph shown alone (a .kg.json opened in the editor; `deck` is ''): its path and what is
   *  said of its text (storyCompute `graph`). */
  graph?: string;
  graphInfo?: GraphInfo;
}
/** A graph's own fields and the state of its text (storyCompute `graph`). */
export interface GraphInfo {
  ok: boolean;
  error?: string;
  label: string;
  description: string;
  lang: string;
  /** The text is in the canonical layout (the portal's): a change rewrites only what changed. */
  canonical: boolean;
  /** What a write would lose: nothing is changed then. */
  unwritable?: string[];
  problems: string[];
}
/** A change of a graph's TEXT (kgEdit, kgCheckEdit): the edit for the editor, nothing written. */
export interface KgTextChange {
  path: string;
  before: string;
  text: string;
  changed: boolean;
  /** null: nothing to change in the text (a graph kept in git: a check's decision went into its side file). */
  edit: { from: number; to: number; insert: string } | null;
  /** A graph kept in git: where MDP keeps its knowledge checks (written by this change too). */
  checksAt?: string;
  ids?: string[];
  renamed?: { from: string; to: string }[];
  warnings?: string[];
  rewritten?: string;
  check?: KnowledgeCheckView;
}
/** What changed in one node the story names, since the commit the deck last saw. */
export interface KgNodeChange {
  id: string;
  label: string;
  what: ('removed' | 'id' | 'name' | 'summary' | 'content' | 'level' | 'relations')[];
  idWas?: string;
  nameWas?: string;
  level?: { from: number; to: number };
  added?: { source: string; target: string; relation: string }[];
  removed?: { source: string; target: string; relation: string }[];
}
export interface KgChangesOfGraph {
  path: string;
  written: string;
  label: string;
  seen: { commit: string; short?: string; at?: number };
  now: { commit: string; short?: string };
  changes: KgNodeChange[];
  web?: string;
}
/** A knowledge check's finding decided or applied in the panel: the graph's text before and after (the panel's undo). */
export interface KgCheckChangeResult { path: string; before: string; text: string; changed: boolean; ids?: string[]; check: KnowledgeCheckView }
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
  | { op: 'setBeatSlides'; beat: string; slides: string[] }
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
  | { op: 'addNode'; label: string; id?: string; kind?: string; level?: number | null; summary?: string; content?: string; sources?: string; urls?: string; origin?: string; tags?: string[]; group?: string | null; style?: KgStyleEdit | null; x?: number; y?: number }
  | { op: 'setNode'; id: string; label?: string; kind?: string; level?: number | null; summary?: string; content?: string; sources?: string; urls?: string; origin?: string; tags?: string[]; group?: string | null; style?: KgStyleEdit | null; newId?: string }
  | { op: 'removeNode'; id: string }
  | { op: 'addEdge'; source: string; target: string; relation?: string; line?: KgLine; head?: KgHead; note?: string }
  | { op: 'setEdge'; source: string; target: string; relation?: string; newRelation?: string; newSource?: string; newTarget?: string; line?: KgLine; head?: KgHead; origin?: string; tags?: string[]; note?: string }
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
  | { fn: 'kgRelative'; deckPath: string; path: string }
  | { fn: 'kgChecks'; path: string; run?: string }
  | { fn: 'kgCheckDecide'; path: string; run: string; finding: number; status: KgFinding['status']; note?: string }
  | { fn: 'kgCheckApply'; path: string; run: string; finding: number }
  | { fn: 'kgSeen'; deckPath: string; path?: string; deckText?: string }
  // a .kg.json opened in the editor: computed on its text, nothing written
  | { fn: 'graph'; path: string; text?: string }
  | { fn: 'kgEdit'; path: string; text: string; ops: KgOp[] }
  | { fn: 'kgCheckEdit'; path: string; text: string; run: string; finding: number; act: 'apply' | 'dismissed' | 'open'; note?: string };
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

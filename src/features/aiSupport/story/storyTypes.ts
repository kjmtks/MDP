// The story of a deck as app/storyService.cjs returns it (storyCompute IPC / POST
// /api/story): the deck's @story / @step / @branch read against the knowledge graphs it
// names (.kg.json). The renderer never parses a story or a graph itself — app/story.cjs
// and app/knowledge.cjs are the one implementation; these are only the shapes.

/** A step's node, an entry of a side path or a branch, the goals or what is assumed known:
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
/** A STEP of the route: ONE node (`<!-- @step: #id -->` on a slide), numbered in the deck's
 *  order; it runs from its slide to the slide before the next step's. */
export interface StoryStep {
  /** `#id`, `local:<words>`; `~k` for the k-th visit of a node (`#var~2`). */
  key: string;
  /** Its number on the route (1-based, as the deck is now). */
  n: number;
  entry: StoryEntry;
  /** Which visit of its node it is (1, 2 …). */
  visit: number;
  /** The slide it is written on, and every slide it runs over (1-based, the tools'). */
  slide: number;
  slides: number[];
  pages: number[];
  sidePaths: StorySidePath[];
  /** Its slides have nothing but the story's marks yet. */
  skeleton: boolean;
  /** Lines of its mark nothing reads (a field of the old form): shown, to be moved to the sheet. */
  extra?: { label: string; value: string }[];
  notes?: string[];
  /** Its mark names several nodes (read as several steps). */
  several?: boolean;
  /** Its slide holds the marks of other steps too. */
  shared?: boolean;
  /** The old form: the @beat it is read from (convertBeats rewrites it). */
  beat?: { id: string; n: number; title: string; kind: string; fields: StoryField[] };
  /** What the deck's tags say of its node (ゴール, 含める …). */
  deckTags?: DeckTag[];
  /** Its plan (<!-- @plan … --> right after its mark): how carefully, how many slides, minutes, extras. */
  plan?: StoryPlan | null;
  /** How many slides it has now (0: it shares its slide with the next mark). */
  slideCount?: number;
  /** The depth its tags suggest when its plan says none. */
  suggestedDepth?: PlanDepth;
  /** The slide its plan is written on. */
  planSlide?: number;
}
/** A tag of the deck on a node: a built-in kind (goal, include, review, known) or the deck's own. */
export interface DeckTag {
  /** goal | include | review | known — or the deck's own kind's name. */
  kind: string;
  builtin: TagKind | null;
  /** As shown: the deck's own words for the kind, else the built-in name in the deck's language. */
  name: string;
  note: string;
  /** Read from the story sheet's `- ゴール:` / `- 前提:` line (moved into @tag lines by the first tag edit). */
  fromSheet?: boolean;
}
export const TAG_KINDS = ['goal', 'include', 'review', 'known'] as const;
export type TagKind = (typeof TAG_KINDS)[number];
export type PlanDepth = 'light' | 'normal' | 'careful';
export const PLAN_DEPTHS: PlanDepth[] = ['light', 'normal', 'careful'];
/** A step's plan or the deck's (planOut in app/story.cjs). */
export interface StoryPlan {
  depth: PlanDepth | null;
  slides: number | null;
  minutes: number | null;
  note: string;
  extras: { label: string; text: string; minutes: number | null }[];
  /** The deck's plan only: 道筋なし — the deck goes without a route (its slides follow the tags). */
  noRoute?: boolean;
}
/** A kind of the deck's tags with its nodes. */
export interface DeckTagKind {
  key: string;
  builtin: TagKind | null;
  name: string;
  /** The kind's name as written ('' for a built-in kind written by its default name). */
  written: string;
  /** The meaning the deck gives it (a kind of its own: in brackets). */
  meaning: string;
  builtinMeaning?: string;
  count: number;
  entries: (StoryEntry & { fromSheet?: boolean })[];
}
export interface StoryBranch {
  id: string; n: number; title: string; explicitId: boolean;
  slide: number; slides: number[]; pages: number[];
  /** `から` as written; `fromStep` = the step it goes off from (its number now). */
  from: string; fromStep: number | null; purpose: string; knowledge: StoryEntry[]; fields: StoryField[];
}
export interface StorySlide {
  slide: number; id: string; page: number | null; heading: string; hidden: boolean; cover: boolean;
  /** The step it is in (its key, its number), the numbers of the steps that start on it, its branch. */
  step: string | null; stepN: number | null; starts: number[]; branch: string | null;
}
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
  /** The steps (their numbers) that visit it. */
  visits: number[];
  sideOf: (number | string)[];
  assumed: boolean;
  goal: boolean;
  /** What the deck's tags say of it. */
  deckTags?: DeckTag[];
  /** What the decks before this one in its folder did with it (`deck` = an index of view.earlier.decks):
   *  step, side, branch, goal, include, review, known. */
  earlier?: { deck: number; how: string[] }[];
}
/** A node's page as the map shows it: its words (the [name] or the address), the address to open
 *  (https:// only — `wiki:` and `repo:` name pages of the service the graph comes from), its form
 *  and the item as written. */
export interface KgUrlLink { text: string; href?: string; kind: 'http' | 'wiki' | 'repo' | 'bad'; item: string }
export type MapEdge =
  | { type: 'kg'; source: string; target: string; relation: string; line: KgLine; head: KgHead; note?: string; origin?: string; tags?: string[]; kg: string }
  | { type: 'route'; source: string; target: string; step: number; from: number }
  | { type: 'side'; source: string; target: string; step?: number; branch?: string; path?: number; label?: string };
export interface StoryFinding {
  level: 'error' | 'warn' | 'info';
  code: string;
  params: Record<string, string | number>;
  text: string;
  /** step keys */
  steps: string[];
  /** map keys (#id / local:words) */
  nodes: string[];
  slides: number[];
}
export interface StorySummary {
  steps: number; branches: number; contentSlides: number; slidesInSteps: number; slidesInNoStep: number;
  knowledgeFiles: number; kgNodes: number; visited: number; local: number; assumed: number;
  goals: number; goalsReached: number; oldBeats: number; errors: number; warnings: number; notes: number;
  kgErrors: number; kgWarnings: number; kgNotes: number;
  /** The tags: the nodes tagged, the kinds, the nodes per kind. */
  tagged?: number; tagKinds?: number; tagCounts?: Record<string, number>;
  noRoute?: boolean;
  /** The plan: the steps planned, their slides and minutes, the deck's budget (minutes). */
  planned?: number; plannedSlides?: number; plannedMinutes?: number; budget?: number | null;
}
export interface StoryView {
  lang: 'ja' | 'en';
  /** The graphs' paths as the deck writes them. */
  knowledge: string[];
  sheet: { text: string; goals: StoryEntry[]; assumed: StoryEntry[]; tagLines?: boolean } | null;
  /** The goals and what is assumed known: the tags ゴール / 既知 (the sheet's lines among them). */
  goals?: StoryEntry[];
  assumed?: StoryEntry[];
  /** The deck's tags (on its meta page: <!-- @tag ゴール: #id -->). */
  tags?: { kinds: DeckTagKind[]; nodes: number };
  /** The deck's plan (its meta page's @plan: the budget) and the steps' plans together. */
  plan?: { deck: StoryPlan | null; steps: number; slides: number; minutes: number; budget: number | null; over: boolean };
  /** The deck goes without a route (its meta page's @plan says 道筋なし). */
  noRoute?: boolean;
  /** The decks before this one in its folder that name one of its graphs (the lectures before). */
  earlier?: { decks: { path: string; title: string }[]; note?: string };
  steps: StoryStep[];
  branches: StoryBranch[];
  slides: StorySlide[];
  /** The @beat marks still in the deck (the old form, read as steps; convertBeats rewrites them). */
  oldBeats?: number;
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

// ---- the six stages of making a deck (app/storyFlow.cjs) and their checks: the knowledge check
// (app/knowledgeChecks.cjs), the tag check (app/tagChecks.cjs), the story check
// (app/storyChecks.cjs), the plan check (app/planChecks.cjs), the slide check (app/slideChecks.cjs) ----
/** `skipped`: left out by the deck's choice (a deck without a route has no route and no plan). */
export type FlowState = 'todo' | 'doing' | 'warn' | 'done' | 'skipped';
export interface FlowCheckSlim { id: string; at: string; status: string; stale?: boolean; cells?: number; met?: number; metShare?: number; weightedMet?: number; mastery?: number | null }
export interface FlowPhaseKnowledge {
  key: 'knowledge'; state: FlowState; graphs: number; nodes: number; edges: number; unreadable: number; kgErrors: number; kgWarnings: number; visited: number;
  /** The graphs' newest knowledge checks together: `fresh` = done and the graph unchanged since. */
  check: { graphs: number; checked: number; fresh: number; running: number; open: number; major: number; at?: string } | null;
}
export interface FlowPhaseTags {
  key: 'tags'; state: FlowState; tagged: number; counts: Record<string, number>; kinds: number; problems: number;
  check: { id: string; at: string; status: string; nodes: number; recorded: number; right: number; doubtful: number; wrong: number; missing: number; rightShare?: number; stale?: boolean; changed: number; unchecked: number } | null;
}
export interface FlowPhaseRoute {
  key: 'route'; state: FlowState; steps: number; branches: number; sheet: boolean; oldBeats?: number; noRoute?: boolean; errors: number; warnings: number; goals: number; goalsReached: number; inNoStep: number;
  check: { id: string; at: string; status: string; steps: number; recorded: number; sound: number; weak: number; broken: number; soundShare?: number; sheet?: StoryVerdict; stale?: boolean; changed: number; unchecked: number } | null;
}
export interface FlowPhasePlan {
  key: 'plan'; state: FlowState; steps: number; planned: number; slides: number; minutes: number; budget?: number; over?: boolean; problems: number;
  check: { id: string; at: string; status: string; steps: number; recorded: number; fits: number; more: number; less: number; rethink: number; fitShare?: number; budget?: PlanBudgetVerdict; stale?: boolean; changed: number; unchecked: number } | null;
}
export interface FlowPhaseSlides {
  /** `units: 'nodes'`: a deck without a route — its slides are checked against its tagged nodes. */
  key: 'slides'; state: FlowState; steps: number; skeletons: number; contentSlides: number; units?: 'nodes'; nodes?: number;
  check: { id: string; at: string; status: string; units?: 'nodes'; steps: number; recorded: number; met: number; partly: number; unmet: number; metShare?: number; stale?: boolean; changed: number; unchecked: number } | null;
}
export interface FlowPhaseIterate {
  key: 'iterate'; state: FlowState;
  audience: FlowCheckSlim | null; presenter: FlowCheckSlim | null;
  strategy: { id: string; title: string; status: string; round: number; current?: string } | null;
}
export type FlowPhase = FlowPhaseKnowledge | FlowPhaseTags | FlowPhaseRoute | FlowPhasePlan | FlowPhaseSlides | FlowPhaseIterate;
export interface StoryFlow {
  phases: [FlowPhaseKnowledge, FlowPhaseTags, FlowPhaseRoute, FlowPhasePlan, FlowPhaseSlides, FlowPhaseIterate];
  next: FlowPhase['key'];
  nextKey: string;
  nextText: string;
}
/** ② The story check: the route walked as its audience, without the slides. */
export type StoryVerdict = 'sound' | 'weak' | 'broken';
export interface StoryCheckRecord { verdict: StoryVerdict; line: string; issues?: string[]; suggestion?: string; carried?: boolean }
export interface StoryCheckView {
  id: string; kind: 'story'; at: string; updatedAt?: string; by?: string; job?: string; status: 'running' | 'done';
  /** The steps it judged, by their keys then (`entry` = the node as written). */
  steps: { key: string; n: number; entry: string; carried?: boolean; skipped?: boolean }[];
  /** By step key (as the check knew it). */
  records: Record<string, StoryCheckRecord>;
  /** The story sheet's verdict (null: none recorded; the deck may have no sheet — `withSheet`). */
  sheet: (StoryCheckRecord & { carried?: boolean }) | null;
  withSheet: boolean;
  overall: { line: string; retelling?: string } | null;
  metrics: { steps: number; recorded: number; sound: number; weak: number; broken: number; short: number; skipped: number; soundShare?: number; sheet: StoryVerdict | null };
  /** Where each checked step is now: `now` = its key now (null: gone), `changed` = the route around it changed since. */
  located: { key: string; now: string | null; n?: number; changed: boolean }[];
  stale: boolean;
  sheetChanged: boolean;
  changedSteps: string[];
  /** Steps of the route now that this check has no verdict for (not asked, or added since). */
  unchecked: string[];
  missing?: string[];
}
/** The tag check: is each tag right for the audience (and the lectures before), and what do the goals need that no tag names. */
export type TagVerdict = 'right' | 'doubtful' | 'wrong';
export interface TagCheckRecord { verdict: TagVerdict; line: string; issues?: string[]; kind?: string; suggestion?: string; carried?: boolean }
export interface TagCheckView {
  id: string; kind: 'tags'; at: string; updatedAt?: string; by?: string; job?: string; status: 'running' | 'done';
  /** The tagged nodes it read (`tags` = their tags then, as shown). */
  nodes: { key: string; n: number; entry: string; tags: string[]; carried?: boolean; skipped?: boolean }[];
  records: Record<string, TagCheckRecord>;
  /** What the goals need that no tag names: with the kind it should get and why. */
  missing: { key: string; entry: string; kind?: string; why?: string; carried?: boolean }[];
  overall: { line: string; summary?: string } | null;
  metrics: { nodes: number; recorded: number; right: number; doubtful: number; wrong: number; short: number; missing: number; toFix: number; skipped: number; rightShare?: number };
  located: { key: string; now: string | null; tags?: string[]; changed: boolean }[];
  stale: boolean;
  changedNodes: string[];
  unchecked: string[];
  /** Of `missing`, the nodes that still have no tag. */
  missingNow: string[];
  left?: string[];
}
/** The plan check: does each step's plan fit the audience, the paradigms and the budget. */
export type PlanVerdict = 'fits' | 'more' | 'less' | 'rethink';
export type PlanBudgetVerdict = 'fits' | 'over' | 'under';
export interface PlanCheckRecord { verdict: PlanVerdict; line: string; issues?: string[]; proposal?: Omit<StoryPlan, 'noRoute'>; suggestion?: string; carried?: boolean }
export interface PlanCheckView {
  id: string; kind: 'plan'; at: string; updatedAt?: string; by?: string; job?: string; status: 'running' | 'done';
  deckPlan?: StoryPlan;
  steps: { key: string; n: number; entry: string; slide: number; tags: string[]; plan?: StoryPlan; suggestedDepth?: PlanDepth; carried?: boolean; skipped?: boolean }[];
  records: Record<string, PlanCheckRecord>;
  budget: { verdict: PlanBudgetVerdict; line?: string; suggestion?: string; carried?: boolean } | null;
  overall: { line: string; minutes?: number } | null;
  metrics: { steps: number; recorded: number; fits: number; more: number; less: number; rethink: number; short: number; skipped: number; fitShare?: number; budget: PlanBudgetVerdict | null };
  located: { key: string; now: string | null; n?: number; changed: boolean }[];
  stale: boolean;
  changedSteps: string[];
  unchecked: string[];
  missing?: string[];
}
/** ③ The slide check: does each step's stretch of slides carry it. */
export type SlideVerdict = 'met' | 'partly' | 'unmet';
export interface SlideCheckRecord { verdict: SlideVerdict; line: string; missing?: string[]; drift?: string[]; suggestion?: string; carried?: boolean; auto?: boolean }
export interface SlideCheckView {
  id: string; kind: 'slides'; at: string; updatedAt?: string; by?: string; job?: string; status: 'running' | 'done';
  /** 'nodes': a deck without a route — `steps` are its tagged nodes (their keys are the nodes'). */
  units?: 'nodes';
  /** The deck has the other units now (a route drawn since, or taken away). */
  otherUnits?: 'nodes' | 'steps';
  steps: { key: string; n: number; entry: string; from: number; to: number; skeleton?: boolean; carried?: boolean; skipped?: boolean }[];
  records: Record<string, SlideCheckRecord>;
  overall: { line: string } | null;
  metrics: { steps: number; recorded: number; met: number; partly: number; unmet: number; short: number; skeletons: number; skipped: number; metShare?: number };
  /** Where each checked step is now: `now` = its key now (null: gone), `changed` = its slides changed since. */
  located: { key: string; now: string | null; n?: number; from?: number; to?: number; changed: boolean }[];
  stale: boolean;
  changedSteps: string[];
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
  /** The newest tag check, its nodes placed in the deck's tags as they are now. */
  tagCheck?: TagCheckView | null;
  /** The newest story check (②), its steps placed in the story as it is now. */
  storyCheck?: StoryCheckView | null;
  /** The newest plan check, its steps placed in the route as it is now. */
  planCheck?: PlanCheckView | null;
  /** The newest slide check (③), its steps placed in the deck as it is now. */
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
  /** importFlow: what came in; convertBeats: {beats, steps, recorded, branches}; routeToTags; realizePlan. */
  report?: {
    beats?: number; steps?: number; recorded?: number; newSlides?: number; branches?: number; stepsWithoutSlides?: string[];
    routeToTags?: { included: number; steps: number };
    realized?: { added: { step: string; n: number; added: number; slides: { from: number; to: number } }[]; skipped: { step: string; n: number; why: string }[] };
  };
  /** setStepSlides: what was written per step. */
  written?: { step: string; n: number; slides: { from: number; to: number }; replaced: number }[];
}
export interface KgApplyResult { path: string; conflict?: boolean; created?: boolean; before?: string; text: string; changed?: boolean; ids?: string[]; renamed?: { from: string; to: string }[] }
/** What the review's readiness check and the presenter read (storyCompute `summary`): every
 *  step with the slides it runs over — its node's name and one line from the graph. */
export interface PresenterStep { n: number; key: string; label: string; note: string; summary: string; from: number; to: number; plan?: StoryPlan | null; tags?: string[] }
export interface StorySummaryResult { deck: string; steps: PresenterStep[]; check: { steps: number; errors: number; warnings: number; inNoStep: number; oldBeats?: number; legacyFlow: boolean; tagged?: number; noRoute?: boolean }; kgTexts: Record<string, string> }

/** What is selected in the Story panel: a node of the map (its key: `#id` or
 *  `local:<words>`), a step (its key) or a branch of the deck, a link of a knowledge graph. */
export type StorySel =
  | { kind: 'node'; key: string }
  | { kind: 'step'; key: string }
  | { kind: 'branch'; id: string }
  | { kind: 'link'; kg: string; source: string; target: string; relation: string }
  | null;

export type StoryOp =
  // a step is named by its number, its key (#id, #id~2, local:words) or its node
  | { op: 'addStep'; entry: string; sidePaths?: { path: string[]; label?: string }[]; slide?: number; after?: string | number | null; sameSlide?: boolean }
  | { op: 'setStep'; step: string | number; entry?: string; sidePaths?: { path: string[]; label?: string }[] }
  | { op: 'removeStep'; step: string | number }
  | { op: 'moveStep'; step: string | number; after: string | number | null }
  | { op: 'setStepSlide'; step: string | number; slide: number }
  | { op: 'setStepSlides'; step: string | number; slides: string[] }
  | { op: 'addSidePath'; step: string | number; path: string[]; label?: string }
  | { op: 'removeSidePath'; step: string | number; index: number }
  | { op: 'addBranch'; title: string; from?: string | number; purpose?: string; knowledge?: string[]; slide?: number; after?: string | number | null }
  | { op: 'setBranch'; id: string; title?: string; from?: string | number | null; purpose?: string; knowledge?: string[] }
  | { op: 'removeBranch'; id: string }
  | { op: 'setSheet'; text: string }
  | { op: 'setSheetField'; field: 'goal' | 'assumed'; entries: string[] }
  | { op: 'setKnowledgeFiles'; paths: string[] }
  | { op: 'renameRef'; from: string; to: string }
  | { op: 'promote'; name: string; to: string }
  | { op: 'importFlow'; replace?: boolean }
  | { op: 'convertBeats' }
  | { op: 'clearStory' }
  // the tags (on the meta page): a kind is a built-in one's name (ゴール, 含める, おさらい, 既知 —
  // or goal / include / review / known) or the deck's own
  | { op: 'tag'; kind: string; node?: string | string[]; entries?: string[]; note?: string; meaning?: string; replace?: boolean }
  | { op: 'untag'; node?: string | string[]; entries?: string[]; kind?: string }
  | { op: 'setTags'; kind: string; entries: string[]; meaning?: string }
  | { op: 'defineTag'; kind: string; meaning?: string; rename?: string }
  | { op: 'removeTagKind'; kind: string }
  | { op: 'routeToTags' }
  // the plan: a step's (right after its mark) and the deck's (the budget; route: false = 道筋なし)
  | { op: 'setPlan'; step: string | number; depth?: PlanDepth | string | null; slides?: number | null; minutes?: number | null; note?: string; extras?: ({ label: string; text: string; minutes?: number | null } | string)[] }
  | { op: 'setDeckPlan'; minutes?: number | null; slides?: number | null; note?: string; route?: boolean }
  | { op: 'realizePlan'; steps?: (string | number)[] };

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
  // the knowledge graphs inside the git links a deck's folders can see (the .mdp chain)
  | { fn: 'kgOffer'; dirs: string[] }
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

export const fieldOf = (b: { fields: StoryField[] }, role: string) => b.fields.find((f) => f.role === role)?.value || '';

/** The smallest edit turning `a` into `b` (≡ app/story.cjs diffEdit). */
export function diffEdit(a: string, b: string): { from: number; to: number; insert: string } {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

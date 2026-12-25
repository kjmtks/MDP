// What app/aiService.cjs returns about personas, slide paradigms and a deck's plan
// (the renderer never parses them itself — app/personas.cjs, app/deckPlan.cjs).

export type PersonaKind = 'audience' | 'presenter';

export interface Persona {
  kind: PersonaKind;
  name: string;            // the file name — what directives and tools use
  title: string;           // the shown name
  summary: string;
  color: string;           // #rrggbb (the silhouette's)
  colorAuto?: boolean;     // not set in the file: chosen by the name
  icon: string | null;     // the icon's file, from the persona's folder
  iconPath?: string;       // workspace path of the icon
  target: number | null;   // what a deck should exceed for them by default (null = 80)
  primary: boolean;
  body: string;
  sections: { heading: string; text: string }[];
  path: string;
  /** where it comes from: 'deck' (the deck's @personas) or a `.mdp` of the chain */
  from?: string;
  configDir?: string;      // the `.mdp` it is in (none for one the deck's @personas names elsewhere)
  source?: string;         // the deck's @personas entry that brought it
  /** 'file' = a persona file `<name>.persona.md`; 'folder' = in an older kind's folder
   *  (audience-persona/, presenter-persona/); 'legacy' = in the old audience/ folder */
  layout?: 'file' | 'folder' | 'legacy';
  overrides?: string;      // the `from` of the persona of the same name it replaces
  legacy?: boolean;        // in the old `audience/` folder
  readOnly?: string;       // why it cannot be changed here (inside a git link)
  web?: string;            // its page on the repository's host
  /** an older folder's copy of it changed after this persona file was made from it */
  oldCopy?: { path: string; changed: string; note: string };
  problem?: string;
  text?: string;           // the whole file (get)
  /** the scales the file defines itself (`## 満足度の尺度` …): measure → anchors */
  scales?: Partial<Record<ScaleMeasure, { value: number; words: string }[]>>;
  /** the template's sections still empty or a placeholder */
  incomplete?: { section: string; why: 'empty' | 'placeholder'; text?: string }[];
  /** (get) the scale each measure is judged on: its own, else MDP's default (with the
   *  section MDP would write for it) */
  scaleInfo?: { measure: ScaleMeasure; own: boolean; anchors: { value: number; words: string }[]; heading: string; section?: string }[];
}

/** What a persona check measures: an audience persona's satisfaction with each slide and
 *  with the talk as a whole (judged on its own, never a mean of the slides'), a presenter's
 *  comfort and mastery. */
export type ScaleMeasure = 'satisfaction' | 'overall' | 'comfort' | 'mastery';

/** One entry of a deck's `<!-- @personas … -->` and what it brought. */
export interface PersonaSource {
  entry: string;           // as written
  path?: string;           // workspace path ('' = the root)
  type?: 'file' | 'folder';
  personas?: { name: string; kind: PersonaKind }[];
  /** personas of a name an earlier entry brought already: not used (the first counts) */
  shadowed?: { name: string; kind: PersonaKind; path: string; first: string }[];
  readOnly?: string;
  truncated?: boolean;
  problem?: string;
}

export interface PersonaList {
  chain: string[];
  audience: Persona[];
  presenter: Persona[];
  defaults: { audience: string[]; presenter: string[] };
  legacy: { name: string; path: string; configDir: string }[];
  /** personas in effect that are in an older folder of their `.mdp` (what migrate copies) */
  oldFolders?: { name: string; kind: PersonaKind; path: string; configDir: string }[];
  deck?: string;
  sources?: PersonaSource[];
  sourcesWritten?: boolean;
  problems?: { slide?: number; message: string }[];
}

/** A persona library read through a git link that the deck's folders can see (app/aiService.cjs
 *  personas offer): its folders and the personas in each — what a deck's @personas may name. */
export interface LibraryPersona {
  name: string;
  kind: PersonaKind;
  title: string;
  summary: string;
  color: string;
  primary: boolean;
  path: string;
  iconPath?: string;
  target?: number;
  problem?: string;
}
export interface LibraryFolder { path: string; rel: string; personas: LibraryPersona[] }
export interface PersonaLibrary {
  link: string;            // the link file's workspace path (…/<name>.mdpgitrepos)
  name: string;
  place: string;           // the folder it is in ('' = the workspace root)
  web?: string;
  readOnly?: string;
  folders?: LibraryFolder[];
  truncated?: boolean;
  error?: string;
}

export interface Paradigm {
  name: string;
  title?: string;
  description: string;
  always: boolean;
  path: string;
  dir: string;
  configDir: string;
  files?: string[];
  problem?: string;
  checklist: number;
  body?: string;
  text?: string;
  /** the skill it was moved from still has files changed after the move (an older MDP wrote them) */
  oldSkillChanged?: { skill: string; changed: string[]; note: string };
  /** read through this git link (`<cdir>/paradigm/<x>.mdpgitrepos`): read only */
  link?: string;
  readOnly?: string;
  web?: string;
}

export interface PlanTarget { name: string; target: number; targetFrom?: 'persona' }
export interface PlanSlide {
  slide: number;
  page?: number;
  id?: string;
  heading: string;
  hidden?: boolean;
  cover?: boolean;
  own: { audience?: 'none' | { name: string; value: number | null }[]; presenter?: 'none' | { name: string; value: number | null }; paradigms?: 'none' | string[] };
  audience: PlanTarget[];
  audienceFrom: 'slide' | 'deck' | 'default' | 'none';
  presenter: PlanTarget | null;
  presenterFrom: 'slide' | 'deck' | 'default' | 'none';
  paradigms: string[];
  paradigmsFrom: 'slide' | 'deck' | 'default' | 'none';
}
export interface PlanView {
  deck: {
    audience: null | 'none' | { name: string; value: number | null }[];
    presenter: null | 'none' | { name: string; value: number | null };
    paradigms: null | 'none' | string[];
    effective: { audience: PlanTarget[]; presenter: PlanTarget | null; paradigms: string[]; from: { audience: string; presenter: string; paradigms: string } };
  };
  always: string[];
  slides: PlanSlide[];
  problems: { slide: number; message: string }[];
  personas: { audience: Persona[]; presenter: Persona[]; defaults: { audience: string[]; presenter: string[] }; sources: PersonaSource[]; sourcesWritten: boolean; problems?: { slide?: number; message: string }[] };
  /** what a deck may name in @paradigm: the folders' slide paradigms, and their slide skills
   *  that are not `always` (`kind: 'skill'`) */
  paradigms: { name: string; description: string; always: boolean; configDir: string; path: string; kind?: 'paradigm' | 'skill'; link?: string }[];
}

/** A change of one page's plan: undefined = leave, null = inherit, 'none', or the value. */
export interface PlanChange {
  audience?: null | 'none' | { name: string; value?: number | null }[];
  presenter?: null | 'none' | { name: string; value?: number | null };
  paradigms?: null | 'none' | string[];
}
export interface PlanSetResult { text: string; changed: boolean; edit: { from: number; to: number; insert: string } | null }

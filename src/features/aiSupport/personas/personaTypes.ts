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
  icon: string | null;     // file name in the persona's folder
  iconPath?: string;       // workspace path of the icon
  target: number | null;   // what a deck should exceed for them by default (null = 80)
  primary: boolean;
  body: string;
  sections: { heading: string; text: string }[];
  path: string;
  configDir: string;
  overrides?: string;      // the configDir of the persona of the same name it replaces
  legacy?: boolean;        // in the old `audience/` folder
  problem?: string;
  text?: string;           // the whole file (get)
}

export interface PersonaList {
  chain: string[];
  audience: Persona[];
  presenter: Persona[];
  defaults: { audience: string[]; presenter: string[] };
  legacy: { name: string; path: string; configDir: string }[];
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
  personas: { audience: Persona[]; presenter: Persona[]; defaults: { audience: string[]; presenter: string[] } };
  paradigms: { name: string; description: string; always: boolean; configDir: string; path: string }[];
}

/** A change of one page's plan: undefined = leave, null = inherit, 'none', or the value. */
export interface PlanChange {
  audience?: null | 'none' | { name: string; value?: number | null }[];
  presenter?: null | 'none' | { name: string; value?: number | null };
  paradigms?: null | 'none' | string[];
}
export interface PlanSetResult { text: string; changed: boolean; edit: { from: number; to: number; insert: string } | null }

// The app's display language (2026-12-17, the author: 「多言語化対応をしたい．いまは一貫して英語だけども，
// 日本語ローカライズデータをいれて，設定から言語を変えられるように．」).
//
// The ENGLISH text is the key (gettext style): `t('Save')` shows 'Save' in English and the
// dictionary's entry in another language — a string without an entry stays English, so nothing
// is ever blank. Dictionaries: `locales/<lang>/*.json` (flat maps English → translation, one file
// per area of the app, merged), loaded when the language is chosen. `node scripts/i18n-check.cjs`
// lists the keys without a translation and the translations whose {placeholders} or <0> tags differ.
//
//   t('Saved {name}', { name })          placeholders {word}; a name not given stays as written
//   tc('verb', 'Open')                   the same English for two meanings: a context (no entry
//                                        `verb\u0004Open` → the plain 'Open' entry)
//   tFor(lang, 'Zoom In')                t() inside a useMemo / useCallback body, `lang` = useLang()
//                                        (so the hook lists it and recomputes on a change)
//   tRich('Press <0>Ctrl+S</0> to save', { 0: <kbd /> })   parts drawn by elements
//   N_('Appearance')                     marks a MODULE-LEVEL string for the dictionary; translate
//                                        it where it is shown: t(item.label)
//   useLang()                            a component that shows translated text re-renders when the
//                                        language changes (call it once at the top)
//
// The setting ('auto' | 'en' | 'ja') is kept per computer in localStorage `mdp.lang` — read
// synchronously at start (no flash of English), shared by every window of the app (the presenter
// and output windows follow by the `storage` event). 'auto' = the system's language.
import { cloneElement, isValidElement, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';

export type Lang = 'en' | 'ja';
export type LangSetting = 'auto' | Lang;

/** The languages, each named in itself (a person who cannot read the current one finds theirs). */
export const LANGUAGES: { id: Lang; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'ja', name: '日本語' },
];

const STORE_KEY = 'mdp.lang';
const SETTINGS: LangSetting[] = ['auto', 'en', 'ja'];

type Dict = Record<string, string>;
const parts = import.meta.glob('./locales/*/*.json', { import: 'default' }) as Record<string, () => Promise<Dict>>;
const loaded: Partial<Record<Lang, Dict>> = { en: {} };

let setting: LangSetting = readSetting();
let current: Lang = 'en';
let dict: Dict = {};
const listeners = new Set<() => void>();

function readSetting(): LangSetting {
  try {
    const v = localStorage.getItem(STORE_KEY) as LangSetting | null;
    if (v && SETTINGS.includes(v)) return v;
  } catch { /* no storage */ }
  return 'auto';
}

/** The system's language as one MDP has (else English). */
export function systemLang(): Lang {
  try {
    const list = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const l of list) {
      const p = String(l || '').toLowerCase().split('-')[0];
      if (LANGUAGES.some((x) => x.id === p)) return p as Lang;
    }
  } catch { /* no navigator */ }
  return 'en';
}

const resolve = (s: LangSetting): Lang => (s === 'auto' ? systemLang() : s);

async function load(lang: Lang): Promise<Dict> {
  if (loaded[lang]) return loaded[lang]!;
  const mine = Object.keys(parts).filter((p) => p.startsWith(`./locales/${lang}/`)).sort();
  let d: Dict = {};
  try {
    const all = await Promise.all(mine.map((p) => parts[p]()));
    d = Object.assign({}, ...all);
  } catch (e) { console.warn(`[MDP] the ${lang} dictionary could not be loaded`, e); }
  loaded[lang] = d;
  return d;
}

function announce(lang: Lang) {
  try { document.documentElement.lang = lang; } catch { /* no document */ }
  // The Electron main process words its own dialogs (save / open) in this language.
  try { (window as unknown as { electronAPI?: { setUiLanguage?: (l: string) => void } }).electronAPI?.setUiLanguage?.(lang); } catch { /* web */ }
  for (const fn of listeners) fn();
}

async function apply(s: LangSetting) {
  setting = s;
  const lang = resolve(s);
  const d = await load(lang);
  // A later choice made while this one loaded wins.
  if (resolve(setting) !== lang) return;
  current = lang;
  dict = d;
  announce(lang);
}

/** Before the first render: the saved language and its dictionary. */
export async function initI18n(): Promise<void> {
  await apply(readSetting());
  window.addEventListener('storage', (e) => {
    if (e.key === STORE_KEY || e.key === null) void apply(readSetting());
  });
  window.addEventListener('languagechange', () => { if (setting === 'auto') void apply('auto'); });
}

/** The setting as chosen ('auto' follows the system). */
export function getLangSetting(): LangSetting { return setting; }
/** The language the app is shown in now. */
export function getLang(): Lang { return current; }

/** Choose the language — saved on this computer, every window follows. */
export async function setLangSetting(s: LangSetting): Promise<void> {
  if (!SETTINGS.includes(s)) return;
  try { localStorage.setItem(STORE_KEY, s); } catch { /* no storage */ }
  await apply(s);
}

function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

/** The language now; the component re-renders when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

/** The setting now ('auto' | 'en' | 'ja'); re-renders when it changes. */
export function useLangSetting(): LangSetting {
  return useSyncExternalStore(subscribe, getLangSetting, getLangSetting);
}

const has = Object.prototype.hasOwnProperty;

function fill(s: string, vars?: Record<string, unknown>): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (has.call(vars, k) ? String(vars[k] ?? '') : m));
}

/** The text in the app's language; `{name}` placeholders filled from `vars`. */
export function t(text: string, vars?: Record<string, unknown>): string {
  const s = current === 'en' ? text : (dict[text] || text);
  return fill(s, vars);
}

/** The same as t — for a scope where `t` names something else. */
export const translate = t;

/** t() inside a useMemo / useCallback body: pass the language from useLang(), so the hook
 *  lists it among its dependencies and computes the text again when the language changes. */
export function tFor(lang: Lang, text: string, vars?: Record<string, unknown>): string {
  void lang;
  return t(text, vars);
}

/** t with a context, for the same English used in two senses ('Open' a file / 'Open' items). */
export function tc(context: string, text: string, vars?: Record<string, unknown>): string {
  const s = current === 'en' ? text : (dict[`${context}\u0004${text}`] || dict[text] || text);
  return fill(s, vars);
}

/** Marks a string for the dictionary without translating it (a module-level constant). */
export function N_<T extends string>(text: T): T { return text; }

/** A translated text whose parts are drawn by elements: `<0>…</0>` wraps its words in
 *  `els[0]` (its props kept, the words as children), `<1/>` puts `els[1]` there. */
export function tRich(text: string, els: Record<string | number, ReactElement>, vars?: Record<string, unknown>): ReactNode {
  return rich(t(text, vars), els, { n: 0 });
}

function rich(s: string, els: Record<string | number, ReactElement>, key: { n: number }): ReactNode {
  const out: ReactNode[] = [];
  const re = /<(\d+)\s*\/>|<(\d+)>([\s\S]*?)<\/\2>/g;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > at) out.push(s.slice(at, m.index));
    const id = m[1] ?? m[2];
    const el = els[id];
    if (el && isValidElement(el)) {
      out.push(m[1] != null
        ? cloneElement(el, { key: `r${key.n++}` })
        : cloneElement(el, { key: `r${key.n++}` }, rich(m[3], els, key)));
    } else {
      out.push(m[1] != null ? '' : m[3]);
    }
    at = re.lastIndex;
  }
  if (at < s.length) out.push(s.slice(at));
  if (out.length === 0) return '';
  return out.length === 1 ? out[0] : out;
}

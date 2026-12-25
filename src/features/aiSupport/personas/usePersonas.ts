import { useEffect, useState } from 'react';
import { AI_CHANGED_EVENT } from '../aiEvents';
import { GIT_LINK_CHANGED_EVENT } from '../../fileTree/gitLinkPaths';
import { listPersonas, listParadigms, listPersonaLibraries } from './personaApi';
import type { PersonaList, Paradigm, PersonaLibrary } from './personaTypes';

// a persona file anywhere, a `.mdp`'s personas/ (an icon too) and the older folders
export const PERSONA_RE = /\.persona\.md$|(^|\/)\.mdp\/(personas|audience-persona|presenter-persona|audience)\//;
const PARADIGM_RE = /(^|\/)\.mdp\/paradigm\//;

/** A counter bumped whenever the AI panels' files may have changed (an AI's write, a
 *  panel's own, the window coming back to the front) — for reloads and icon URLs. */
export function useAiChangeVersion(match?: RegExp): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const onChange = (e: Event) => {
      const paths: string[] = ((e as CustomEvent).detail?.paths) || [];
      if (!match || !paths.length || paths.some((p) => match.test(p))) setN((x) => x + 1);
    };
    const onFocus = () => setN((x) => x + 1);
    window.addEventListener(AI_CHANGED_EVENT, onChange);
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener(AI_CHANGED_EVENT, onChange); window.removeEventListener('focus', onFocus); };
  }, [match]);
  return n;
}

/** A deck's `<!-- @personas … -->` as written on its meta page — a key that changes when
 *  they do (app/personas.cjs reads them; this only notices a change). */
export function personaSourcesKey(text: string | null | undefined): string {
  if (!text) return '';
  // the meta page only: up to the first slide break (a search that stops there — never a
  // pass over the whole deck on every render)
  const sep = /\r?\n---[ \t]*\r?\n/.exec(text);
  const meta = sep ? text.slice(0, sep.index) : text;
  if (meta.indexOf('@personas') < 0) return '';
  return (meta.match(/<!--[ \t]*@personas(?=[\s:]|-->)[\s\S]*?-->/g) || []).join('\n');
}

/** The personas of a `.mdp` chain (root → nearest) — and, with `deck`, the persona files the
 *  deck's @personas names (`deckText` = the editor's text, read when its @personas change) —,
 *  read again when they change. */
export function usePersonaList(dirs: string[], deck?: string | null, deckText?: (() => string | null) | null): { list: PersonaList | null; error: string | null; version: number } {
  const chainKey = dirs.join('\n');
  const srcKey = deck ? personaSourcesKey(deckText ? deckText() : null) : '';
  const key = chainKey ? `${chainKey}\u0000${deck || ''}\u0000${srcKey}` : '';
  const version = useAiChangeVersion(PERSONA_RE);
  const [state, setState] = useState<{ key: string; version: number; list: PersonaList | null; error: string | null }>({ key: '', version: -1, list: null, error: null });
  useEffect(() => {
    if (!chainKey) return undefined;
    let live = true;
    const text = deck && deckText ? deckText() : null;
    listPersonas(chainKey.split('\n'), deck ? { path: deck, ...(text != null ? { text } : {}) } : null)
      .then((list) => { if (live) setState({ key, version, list, error: null }); })
      .catch((e) => { if (live) setState({ key, version, list: null, error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [key, chainKey, deck, deckText, version]);
  const fresh = state.key === key;
  // While only the deck's @personas changed (a tick in the panel's picker), the last list stays
  // until the new one is read: the panel must not empty itself (and lose its open picker) meanwhile.
  const keep = !fresh && state.list != null && !!chainKey && state.key.startsWith(`${chainKey}\u0000${deck || ''}\u0000`);
  return { list: fresh || keep ? state.list : null, error: fresh ? state.error : null, version };
}

/** The persona libraries (git links) a chain's folders can see, read again when a link shows a
 *  new commit or a persona may have changed. `on` = load them at all (the picker is open). */
export function usePersonaLibraries(dirs: string[], on: boolean): { libraries: PersonaLibrary[] | null; error: string | null } {
  const key = on ? dirs.join('\n') : '';
  const version = useAiChangeVersion(PERSONA_RE);
  const [linkVersion, setLinkVersion] = useState(0);
  useEffect(() => {
    const bump = () => setLinkVersion((n) => n + 1);
    window.addEventListener(GIT_LINK_CHANGED_EVENT, bump);
    return () => window.removeEventListener(GIT_LINK_CHANGED_EVENT, bump);
  }, []);
  const [state, setState] = useState<{ key: string; libraries: PersonaLibrary[] | null; error: string | null }>({ key: '', libraries: null, error: null });
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    listPersonaLibraries(key.split('\n'))
      .then((libraries) => { if (live) setState({ key, libraries, error: null }); })
      .catch((e) => { if (live) setState({ key, libraries: [], error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [key, version, linkVersion]);
  return state.key === key ? { libraries: state.libraries, error: state.error } : { libraries: null, error: null };
}

/** The slide paradigms of a chain, read again when they change. */
export function useParadigmList(dirs: string[]): { paradigms: Paradigm[] | null; version: number } {
  const key = dirs.join('\n');
  const version = useAiChangeVersion(PARADIGM_RE);
  const [state, setState] = useState<{ key: string; paradigms: Paradigm[] | null }>({ key: '', paradigms: null });
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    listParadigms(key.split('\n'), undefined, true).then((paradigms) => { if (live) setState({ key, paradigms }); }, () => { if (live) setState({ key, paradigms: [] }); });
    return () => { live = false; };
  }, [key, version]);
  return { paradigms: state.key === key ? state.paradigms : null, version };
}

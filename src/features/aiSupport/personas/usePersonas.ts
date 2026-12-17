import { useEffect, useState } from 'react';
import { AI_CHANGED_EVENT } from '../aiEvents';
import { listPersonas, listParadigms } from './personaApi';
import type { PersonaList, Paradigm } from './personaTypes';

const PERSONA_RE = /\/\.mdp\/(audience-persona|presenter-persona|audience)\/|^\.mdp\/(audience-persona|presenter-persona|audience)\//;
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

/** The personas of a `.mdp` chain (root → nearest), read again when they change. */
export function usePersonaList(dirs: string[]): { list: PersonaList | null; error: string | null; version: number } {
  const key = dirs.join('\n');
  const version = useAiChangeVersion(PERSONA_RE);
  const [state, setState] = useState<{ key: string; version: number; list: PersonaList | null; error: string | null }>({ key: '', version: -1, list: null, error: null });
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    listPersonas(key.split('\n'))
      .then((list) => { if (live) setState({ key, version, list, error: null }); })
      .catch((e) => { if (live) setState({ key, version, list: null, error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [key, version]);
  const fresh = state.key === key;
  return { list: fresh ? state.list : null, error: fresh ? state.error : null, version };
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

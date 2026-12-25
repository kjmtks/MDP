import { apiClient } from '../../../api/apiClient';
import type { PersonaList, Paradigm, PersonaLibrary } from './personaTypes';
import type { PersonasForAI, ParadigmForAI } from '../../ai/slideSpecPrompt';

/** The personas a deck can use: its folders' (`dirs`, the `.mdp` chain) and, with `deck`, the
 *  persona files its @personas names (`text` = the editor's text; else its file is read). */
export const listPersonas = (dirs: string[], deck?: { path: string; text?: string } | null) =>
  apiClient.aiCompute<PersonaList>({ area: 'personas', op: 'list', dirs, ...(deck && deck.path ? { deck: deck.path, text: deck.text } : {}) });
/** The persona libraries inside the git links the chain's folders can see (the workspace root,
 *  each `.mdp`, each `.mdp`'s folder) — for the picker of a deck's @personas. */
export const listPersonaLibraries = (dirs: string[]) =>
  apiClient.aiCompute<{ libraries: PersonaLibrary[] }>({ area: 'personas', op: 'offer', dirs }).then((r) => r.libraries);
/** `moved`: also say which old skill copies changed after they became these paradigms (a listing of each). */
export const listParadigms = (dirs: string[], withBody?: boolean | 'all', moved?: boolean) =>
  apiClient.aiCompute<{ paradigms: Paradigm[] }>({ area: 'paradigms', op: 'list', dirs, withBody, ...(moved ? { moved: true } : {}) }).then((r) => r.paradigms);

/** The folder's personas and slide paradigms for the slide spec (`inline` = a copied
 *  prompt: every paradigm in full). Nothing (not an error) when they cannot be read. */
export async function specExtrasFor(dirs: string[], inline = false, deck?: { path: string; text?: string } | null): Promise<{ personas?: PersonasForAI; paradigms: ParadigmForAI[] }> {
  const [list, paradigms] = await Promise.all([
    listPersonas(dirs, deck).catch(() => null),
    listParadigms(dirs, inline ? 'all' : true).catch(() => [] as Paradigm[]),
  ]);
  const slim = (p: PersonaList['audience'][number]) => ({ name: p.name, title: p.title, summary: p.summary, body: p.body, target: p.target, primary: p.primary, ...(p.from === 'deck' ? { fromDeck: true } : {}) });
  return {
    personas: list && (list.audience.length || list.presenter.length)
      ? { audience: list.audience.map(slim), presenter: list.presenter.map(slim), defaults: list.defaults, ...(list.sources && list.sources.length ? { sources: list.sources.map((x) => x.entry) } : {}) }
      : undefined,
    paradigms: paradigms.map((p) => ({ name: p.name, description: p.description, always: p.always, body: p.body })),
  };
}

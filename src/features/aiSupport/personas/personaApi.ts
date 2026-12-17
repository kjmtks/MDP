import { apiClient } from '../../../api/apiClient';
import type { PersonaList, Paradigm } from './personaTypes';
import type { PersonasForAI, ParadigmForAI } from '../../ai/slideSpecPrompt';

export const listPersonas = (dirs: string[]) => apiClient.aiCompute<PersonaList>({ area: 'personas', op: 'list', dirs });
/** `moved`: also say which old skill copies changed after they became these paradigms (a listing of each). */
export const listParadigms = (dirs: string[], withBody?: boolean | 'all', moved?: boolean) =>
  apiClient.aiCompute<{ paradigms: Paradigm[] }>({ area: 'paradigms', op: 'list', dirs, withBody, ...(moved ? { moved: true } : {}) }).then((r) => r.paradigms);

/** The folder's personas and slide paradigms for the slide spec (`inline` = a copied
 *  prompt: every paradigm in full). Nothing (not an error) when they cannot be read. */
export async function specExtrasFor(dirs: string[], inline = false): Promise<{ personas?: PersonasForAI; paradigms: ParadigmForAI[] }> {
  const [list, paradigms] = await Promise.all([
    listPersonas(dirs).catch(() => null),
    listParadigms(dirs, inline ? 'all' : true).catch(() => [] as Paradigm[]),
  ]);
  const slim = (p: PersonaList['audience'][number]) => ({ name: p.name, title: p.title, summary: p.summary, body: p.body, target: p.target, primary: p.primary });
  return {
    personas: list && (list.audience.length || list.presenter.length)
      ? { audience: list.audience.map(slim), presenter: list.presenter.map(slim), defaults: list.defaults }
      : undefined,
    paradigms: paradigms.map((p) => ({ name: p.name, description: p.description, always: p.always, body: p.body })),
  };
}

import { apiClient } from '../../api/apiClient';
import { contentPath, parseContent, type MdpContent } from './mdpContent';
import { t } from '../../i18n';

/** Change some fields of `<configDir>/content.json` and keep the rest: the file is
 *  read as it is on disk NOW, `edit` changes only its own fields, and it is written
 *  back. Two screens write this file — Configure (.mdp) the presentation's fields
 *  (modules, author, fonts), the AI Folder panel the AI's (aiNotes,
 *  styleProfile) — and an MCP tool writes the style profile; before 2026-12-17 the
 *  dialog wrote its whole state, so a field it did not know was dropped. A file that
 *  cannot be read but exists (a NAS share offline) is never written over. */
export async function patchContentFile(configDir: string, edit: (c: MdpContent) => void): Promise<MdpContent> {
  const path = contentPath(configDir);
  let c: MdpContent = {};
  try {
    c = parseContent(await apiClient.readFileText(path));
  } catch (e) {
    const [st] = await apiClient.statFiles([path]).catch(() => [{ path, exists: true }]);
    if (st?.exists) throw new Error(t('{path} could not be read — not written over ({error})', { path, error: (e as Error)?.message || e }));
    c = {};
  }
  edit(c);
  const out: MdpContent = { version: c.version || 1, ...c };
  await apiClient.saveFile(path, JSON.stringify(out, null, 2));
  window.dispatchEvent(new CustomEvent('mdp-content-changed'));
  return out;
}

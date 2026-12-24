// Paths of git links (`.mdpgitrepos`, app/gitLink.cjs): a link is shown as a folder whose
// path keeps the file's name (`知識.mdpgitrepos/統計.kg.json`), and everything in it is
// read-only — it is changed in a clone of the repository, committed and pushed with one's own
// git tool (MDP is not a git client: a link always shows its branch's newest commit).

import { t } from '../../i18n';

export const GITLINK_RE = /\.mdpgitrepos$/i;

/** What a git link's problem says to the person: the shared server's refusals in the UI's own
 *  words; any other problem as the server words it. */
export function gitProblemText(p: { code: string; message: string }): string {
  if (p.code === 'denied') return t('The portal that keeps this repository does not let you read it. Ask its owner for access, or check the address.');
  if (p.code === 'not-public') return t('This server reads the repositories of the portal it is set up for as you, and other repositories only when they are public over HTTPS.');
  return p.message;
}

/** A git link now shows another commit (detail {url, branch, commit}): the tree lists it
 *  again, the open files in it are read again, the panels read its graphs again. */
export const GIT_LINK_CHANGED_EVENT = 'mdp-git-link-changed';
export function announceGitLinkChanged(d: { url: string; branch: string; commit?: string }): void {
  window.dispatchEvent(new CustomEvent(GIT_LINK_CHANGED_EVENT, { detail: d }));
}

/** Is this path INSIDE a git link (not the link file itself)? */
export const isInGitLink = (path: string | null | undefined): boolean =>
  !!path && /\.mdpgitrepos\//i.test(path);

/** The git link a path is in (the link's own path), or null. */
export function gitLinkRootOf(path: string | null | undefined): string | null {
  if (!path) return null;
  const m = /^(.*?\.mdpgitrepos)(\/|$)/i.exec(path);
  return m ? m[1] : null;
}

/** A short form of a commit time for the tree: the date, and the time when it is today. */
export function commitWhen(time: number | undefined, lang: string): string {
  if (!time) return '';
  const d = new Date(time); // ms (app/gitClient.cjs parseCommit)
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  try {
    return sameDay
      ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(lang, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return d.toISOString().slice(0, sameDay ? 16 : 10).replace('T', ' ');
  }
}

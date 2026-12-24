import type { ReactNode } from 'react';

export interface SnippetItem {
  label: string;
  text: string;
  description?: string;
  icon?: string;
}

export interface SnippetsCategory {
  category: string;
  items: SnippetItem[];
}

export interface FileNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  isBinary?: boolean;
  children?: FileNode[];
  isSpecial?: boolean;
  isVirtual?: boolean;
  // Set by the backend on a directory that contains a `.mdpignore` file: the
  // directory and everything beneath it is excluded from the workspace slide
  // search, while staying browsable in the tree and usable as image/link targets.
  slideIgnored?: boolean;
  // A `.mdpignore` directory the backend did NOT walk: shown but not expandable,
  // and its subtree is absent from the tree (excluded from search / `.mdp` scope).
  sealed?: boolean;
  // A `.mdplink` file presented as a directory: its children are the linked
  // target's contents (a local path or an SSH remote dir). `linkType` is
  // 'local' | 'ssh'; `linkError` is set when the target could not be read.
  // 'git' = a `.mdpgitrepos`: a READ-ONLY link to a branch of a git repository
  // (app/gitLink.cjs) — `git` says which commit it shows; every node in it is readOnly.
  isLink?: boolean;
  linkType?: 'local' | 'ssh' | 'git';
  linkError?: string;
  git?: GitLinkInfo;
  // What the user can act on when a link could not be read (trust a host key, enter a
  // passphrase or a password) — app/sshTunnel.cjs / app/gitClient.cjs problems.
  linkProblem?: LinkProblem;
  // A deferred node (an SSH link or a remote subdirectory) whose children are not
  // loaded yet — they're fetched on demand when the node is first expanded.
  lazy?: boolean;
  // No local filesystem path (an SSH link, or anything beneath one) — used to hide
  // "Reveal in Explorer", which can only reveal local paths.
  remote?: boolean;
  // Shared mode: a folder this user may read but not write — e.g. a deployment-wide
  // root `.mdp` (see app/webspaces.cjs) that only its maintainers change.
  readOnly?: boolean;
}

/** A problem the person can act on (app/sshTunnel.cjs, app/gitClient.cjs): `code` is stable,
 *  `message` is shown as it is. */
export interface LinkProblem {
  code: string;               // hostkey-unknown | hostkey-mismatch | no-secret | auth | key | connect | forward | config | no-branch | server | not-found | …
  message: string;
  role?: 'git' | 'bastion' | 'link';
  host?: string;
  port?: number;
  user?: string;
  fingerprint?: string;
  keyType?: string;
  expected?: string;
  need?: 'password' | 'passphrase';
  keyPath?: string;
  wrong?: boolean;
  branches?: string[];
}

/** A git link's state (app/gitLink.cjs infoOf). */
export interface GitLinkInfo {
  url: string;
  display: string;
  branch: string;
  path?: string;
  /** The page of the link's folder (or of a file in it) on the host's web pages, when MDP knows
   *  them: GitHub, GitLab, Bitbucket, Codeberg, or the link's own `web` field. */
  web?: string;
  /** The page of the commit shown (hosts of a known kind only). */
  commitUrl?: string;
  /** `git clone --branch … <url>`: the way to change what the link shows (a clone, pushed with
   *  one's git tool). Left out on the shared server, which reads only public repositories. */
  clone?: string;
  commit?: string;
  short?: string;
  subject?: string;
  time?: number;
  author?: string;
  checkedAt?: number;
  fetchedAt?: number;
  offline?: boolean;
  problem?: LinkProblem;
  inFileSecrets?: string[];
  jump?: string;              // the bastion (user@host[:port]) — the per-computer "connect directly" switch skips it
  error?: string;
}

export interface TabPanelProps {
  children?: ReactNode;
  index: number;
  value: number;
  noScroll?: boolean;
}

// 'markdown' = slide deck source (.slide.md) rendered as slides; 'doc' = a plain
// markdown file (.md/.markdown) rendered as a scrollable document; 'pdf' = a PDF
// rendered in the preview pane. 'kgraph' is the PREVIEW's only (a tab never has it): a
// knowledge graph (.kg.json, a 'text' tab in the editor) drawn as its map.
export type FileType = 'markdown' | 'doc' | 'image' | 'pdf' | 'video' | 'text' | 'binary' | 'limit-exceeded' | 'kgraph';

export interface SnippetItem {
  label: string;
  text: string;
  description?: string;
  icon?: string;
  isCustom?: boolean;
  isModule?: boolean;
}

export interface ThemeOption {
  name: string;
  fileName: string;
  path: string;
  isCustom: boolean;
}

export const getCustomItemStyle = (isCustom?: boolean) => ({
  color: isCustom ? '#3b82f6' : 'inherit',
  fontWeight: isCustom ? 'bold' : 'normal',
});
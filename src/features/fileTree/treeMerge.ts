import type { FileNode } from '../../types';

// Re-reading the file tree WITHOUT throwing away what was loaded (2026-12-17; the
// author: "in a tree reached over SSH, stop reloading the tree every time a file is
// put or anything is done — it feels heavy and it flickers").
//
// A full listing (getFileTree) never walks a folder behind an SSH `.mdplink`: such a
// folder comes back `lazy`, without children. Every refresh used to REPLACE the tree
// with that listing, so each open SSH folder closed and was listed again level by
// level (one SFTP round trip per level, each level only after its parent), the deck's
// `.mdp` scope behind the link vanished for a moment — its modules were cleared and
// registered again (the preview flickered), its fonts and the search index's decks
// were read again.
//
// Now a listing is MERGED into the tree: a folder the old tree had listed keeps its
// contents, and every node that did not change is the OLD object — a listing that
// changed nothing leaves the tree identical (no render at all). A folder behind a
// link is listed again only where something changed in it (`relistTargets`), when it
// is opened after a while, or on the explorer's Refresh — and that listing is put in
// place by `replaceChildren` (its own loaded subfolders kept, nothing collapses).

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Same fields (children aside) — `undefined` and missing alike. */
function sameFields(a: FileNode, b: FileNode): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete('children');
  for (const k of keys) {
    const va = (a as unknown as Record<string, unknown>)[k];
    const vb = (b as unknown as Record<string, unknown>)[k];
    if (va !== vb && !(va == null && vb == null)) return false;
  }
  return true;
}

/** Was this folder listed (its children are real), and listed without an error? */
export const isListed = (n: FileNode | undefined | null): boolean =>
  !!n && n.type === 'directory' && !n.lazy && !n.linkError && !n.sealed && Array.isArray(n.children);

function mergeNode(old: FileNode | undefined, fresh: FileNode): FileNode {
  if (!old || old.type !== fresh.type) return fresh;
  let node = fresh;
  if (fresh.type === 'directory') {
    if (fresh.lazy && isListed(old)) {
      // the listing did not walk it (behind an SSH link) — keep what was loaded
      const { lazy: _lazy, ...rest } = fresh;
      void _lazy;
      node = { ...rest, children: old.children };
      if (hasOwn(old, 'linkError') && old.linkError) node.linkError = old.linkError;
    } else if (fresh.children || old.children) {
      const kids = mergeTree(old.children, fresh.children || []);
      node = kids === fresh.children ? fresh : { ...fresh, children: kids };
    }
  }
  return sameFields(old, node) && (node.children === old.children) ? old : node;
}

/** `fresh` with what `prev` had loaded kept; the old objects wherever nothing changed
 *  (the old ARRAY when the whole level is unchanged). */
export function mergeTree(prev: FileNode[] | undefined, fresh: FileNode[]): FileNode[] {
  const old = new Map((prev || []).map((n) => [n.path, n]));
  let same = !!prev && prev.length === fresh.length;
  const out = fresh.map((f, i) => {
    const m = mergeNode(old.get(f.path), f);
    if (same && prev![i] !== m) same = false;
    return m;
  });
  return same ? prev! : out;
}

/** The node at `path` ('' = none: the root is the array itself). */
export function findNode(tree: FileNode[], path: string): FileNode | null {
  if (!path) return null;
  let nodes: FileNode[] | undefined = tree;
  while (nodes) {
    const hit: FileNode | undefined = nodes.find((n) => n.path === path || path.startsWith(`${n.path}/`));
    if (!hit) return null;
    if (hit.path === path) return hit;
    nodes = hit.children;
  }
  return null;
}

/** `dirPath`'s children replaced by a fresh listing of that folder, merged (its
 *  listed subfolders keep their contents); the same tree when nothing changed.
 *  `dirPath` '' = the root level. */
export function replaceChildren(tree: FileNode[], dirPath: string, fresh: FileNode[]): FileNode[] {
  if (!dirPath) return mergeTree(tree, fresh);
  let changed = false;
  const walk = (nodes: FileNode[]): FileNode[] => {
    let touched = false;
    const out = nodes.map((n) => {
      if (n.path === dirPath) {
        if (n.type !== 'directory') return n;
        const kids = mergeTree(n.children, fresh);
        if (kids === n.children && !n.lazy && !n.linkError) return n;
        touched = true;
        const { lazy: _l, linkError: _e, ...rest } = n;
        void _l; void _e;
        return { ...rest, children: kids };
      }
      if (n.children && dirPath.startsWith(`${n.path}/`)) {
        const kids = walk(n.children);
        if (kids !== n.children) { touched = true; return { ...n, children: kids }; }
      }
      return n;
    });
    if (touched) changed = true;
    return touched ? out : nodes;
  };
  const out = walk(tree);
  return changed ? out : tree;
}

/** The tree with the node at `path` replaced by `fn(node)` (the same tree when `fn` returns
 *  the node itself or no node is there). */
export function patchNode(tree: FileNode[], path: string, fn: (n: FileNode) => FileNode): FileNode[] {
  let changed = false;
  const walk = (nodes: FileNode[]): FileNode[] => {
    let touched = false;
    const out = nodes.map((n) => {
      if (n.path === path) { const m = fn(n); if (m !== n) touched = true; return m; }
      if (n.children && path.startsWith(`${n.path}/`)) {
        const kids = walk(n.children);
        if (kids !== n.children) { touched = true; return { ...n, children: kids }; }
      }
      return n;
    });
    if (touched) changed = true;
    return touched ? out : nodes;
  };
  const out = walk(tree);
  return changed ? out : tree;
}

/** Every listed folder behind an SSH link (the explorer's Refresh lists them again). */
export function listedRemoteDirs(tree: FileNode[]): string[] {
  const out: string[] = [];
  const walk = (nodes: FileNode[]) => {
    for (const n of nodes) {
      if (n.type !== 'directory') continue;
      if (n.remote && isListed(n)) out.push(n.path);
      if (n.children && !n.lazy) walk(n.children);
    }
  };
  walk(tree);
  return out;
}

const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/** What to list again after `paths` changed (created, written, renamed — both
 *  names —, moved, deleted): for each, the nearest folder the tree has on its way.
 *  A listed folder behind an SSH link → `remote` (that folder alone is listed); a
 *  local one → `local` (the full listing covers it — local folders are cheap); one
 *  not listed yet → nothing (it is listed when opened). */
export function relistTargets(tree: FileNode[], paths: string[]): { remote: string[]; local: boolean } {
  const remote = new Set<string>();
  let local = false;
  for (const raw of paths) {
    const p = String(raw || '').replace(/^\/+|\/+$/g, '');
    if (!p) { local = true; continue; }
    let dir = parentOf(p);
    for (;;) {
      if (!dir) { local = true; break; }
      const node = findNode(tree, dir);
      if (node && node.type === 'directory') {
        if (node.remote) { if (isListed(node)) remote.add(node.path); }
        else if (!node.lazy) local = true;
        break;
      }
      dir = parentOf(dir);
    }
  }
  // (a parent's listing does not list its subfolders' contents: each one is kept)
  return { remote: [...remote], local };
}

/** Does a change to these paths alter what a slide shows (a picture, a stylesheet,
 *  a font, a video…)? Then the slides are drawn again with fresh asset URLs; a deck,
 *  a flow, a review, a skill, a glossary or a link does not need that. */
export const SLIDE_ASSET_RE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg|css|woff2?|ttf|otf|mp4|webm|mov|m4v|mp3|m4a|wav|ogg|oga|vtt|pdf|csv|tsv|html?)$/i;
export const touchesSlideAssets = (paths: string[]): boolean => paths.some((p) => SLIDE_ASSET_RE.test(p));

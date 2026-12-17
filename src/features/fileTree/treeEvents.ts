// "These files changed — show them in the tree": EditorPage lists again only the
// folders they are in (useFileManager.refreshTree). Without paths the full listing
// only — nothing behind an SSH link is listed again —, so pass the paths.
export const REFRESH_TREE_EVENT = 'mdp-refresh-tree';
/** A screen wrote these files: an open tab without unsaved edits reloads them
 *  (EditorPage → useFileManager.syncTabsWithDisk). `{ paths }` */
export const SYNC_TABS_EVENT = 'mdp-sync-tabs';

export function refreshTreeFor(paths?: string[]): void {
  window.dispatchEvent(new CustomEvent(REFRESH_TREE_EVENT, { detail: { paths: paths && paths.length ? paths : undefined } }));
}

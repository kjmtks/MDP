import { useEffect, useRef } from 'react';
import { apiClient } from '../../../api/apiClient';
import { syncOfficialCatalog, fetchCatalog, catalogLocalPath, assetHash, isBinaryAsset } from '../syncService';
import type { FileNode } from '../../../types';
import { MDP_DIR } from '../../workspace/specialFolders';
import { reportError, notify, confirmDialog } from '../../../components/error/errorReporter';
import { t, useLang } from '../../../i18n';

// Versions the user chose NOT to update, as `{ 'modules/x.mdpmod.xml': hash }`.
// Kept in the workspace so a deliberately customised asset stops asking, while a
// NEWER official version (different hash) asks again.
const SKIP_FILE = '.mdp/.asset-update-skip.json';

// "This workspace doesn't want the official assets at all" (written when the
// user declines the FIRST-TIME setup). It sits at the workspace ROOT, not under
// `.mdp/`, because it predates that folder.
const IGNORE_FILE = '.mdp_sync_ignored';

const loadSkippedStale = async (): Promise<Record<string, string>> => {
  try {
    const raw = await apiClient.readFileText(SKIP_FILE);
    const obj = JSON.parse(raw);
    return (obj && typeof obj === 'object') ? obj as Record<string, string> : {};
  } catch { return {}; }
};

const saveSkippedStale = async (map: Record<string, string>): Promise<void> => {
  try { await apiClient.saveFile(SKIP_FILE, JSON.stringify(map, null, 2)); }
  catch (e) { console.error('Failed to record skipped asset updates', e); }
};

export function useCatalogSync(
  fileTree: FileNode[],
  onManualRefresh: () => void
) {
  useLang();
  const hasPrompted = useRef(false);

  useEffect(() => {
    if (!fileTree || fileTree.length === 0 || hasPrompted.current) return;

    const checkAndPromptSync = async () => {
      try {
        // ASK THE SERVER, not the tree — for the same reason as the asset check
        // below: under `rootListing: "spaces-only"` the tree never shows the
        // root space's own files, so this sentinel was invisible and a
        // workspace that had opted out was asked again on every reload.
        let isIgnored = false;
        try { await apiClient.readFileText(IGNORE_FILE); isIgnored = true; }
        catch { /* no sentinel: this workspace has not opted out */ }
        if (isIgnored) return;

        // Only run the network check once per session.
        hasPrompted.current = true;

        // A root `.mdp` shared by a whole deployment and read-only for this user
        // (app/webspaces.cjs) is kept current by its maintainers: offering to
        // download into it would only end in a failed write.
        if (fileTree.some((n) => n.name === MDP_DIR && n.type === 'directory' && n.readOnly)) return;

        // Compare the official catalog against local files and prompt when any
        // asset is missing — including newly added themes/templates, even if
        // other special folders (e.g. .modules) already exist.
        let catalog;
        try {
          catalog = await fetchCatalog();
        } catch (e) {
          console.error('Failed to fetch official catalog', e);
          return;
        }

        // ASK THE SERVER, don't trust the tree. In shared (multi-user) mode the
        // workspace root can be configured not to list its own files at all
        // (`rootListing: "spaces-only"` — the roots shown are `@homes`,
        // `@personal`, … while assets are written to the ROOT space). The tree
        // then never contains `.mdp/...`, so every asset looked "missing" on
        // every reload even right after a successful download (2026-09-24).
        // Reading each file answers both questions (present? current?) and is
        // correct in every mode; we already read the present ones to hash them.
        const wanted: Array<{ local: string; remote: string; hash: string }> = [];
        // Binary assets (fonts, megabytes each) are checked by existence + size via
        // a stat — reading them back on every workspace load just to hash them
        // would be wasteful (and slow over an SSH link).
        const binaries: Array<{ local: string; remote: string; size?: number }> = [];
        for (const [category, items] of Object.entries(catalog)) {
          for (const item of items) {
            const local = catalogLocalPath(category, item);
            if (isBinaryAsset(item.path)) binaries.push({ local, remote: item.path, size: item.size });
            else wanted.push({ local, remote: item.path, hash: item.hash || '' });
          }
        }

        const missing: string[] = [];
        // Present locally, but no longer the official content: the catalog carries
        // each file's hash, so a stale copy is detectable. This is the case that
        // used to be invisible — e.g. a module predating a new capability, whose
        // slides then silently do nothing.
        const stale: string[] = [];
        // A few at a time: a workspace can be a `.mdplink` over SFTP, where a
        // hundred simultaneous reads would be rude. This runs in the background —
        // nothing waits on it but the prompt.
        const skipped = await loadSkippedStale();
        const present: Array<{ local: string; remote: string; hash: string }> = [];
        for (let i = 0; i < wanted.length; i += 8) {
          await Promise.all(wanted.slice(i, i + 8).map(async (f) => {
            let text: string;
            try { text = await apiClient.readFileText(f.local); }
            catch { missing.push(f.remote); return; }
            if (!f.hash) return;                 // no hash to compare against
            present.push(f);
            if (skipped[f.remote] === f.hash) return;   // deliberately kept
            if (assetHash(text) !== f.hash) stale.push(f.remote);
          }));
        }
        if (binaries.length) {
          try {
            const stats = await apiClient.statFiles(binaries.map((b) => b.local));
            binaries.forEach((b, k) => {
              const st = stats[k];
              if (!st || !st.exists) { missing.push(b.remote); return; }
              if (!b.size || st.size === b.size) return;
              // A declined update is remembered by the official file's size.
              present.push({ local: b.local, remote: b.remote, hash: `size:${b.size}` });
              if (skipped[b.remote] !== `size:${b.size}`) stale.push(b.remote);
            });
          } catch { /* backend without statFiles — skip the binary check */ }
        }

        if (missing.length === 0 && stale.length === 0) return;

        const lines: string[] = [
          missing.length && stale.length
            ? t('Official MDP assets: {missing} missing and {stale} out of date.', { missing: missing.length, stale: stale.length })
            : missing.length
              ? t('Official MDP assets: {n} missing.', { n: missing.length })
              : t('Official MDP assets: {n} out of date.', { n: stale.length }),
        ];
        if (stale.length) {
          const names = stale.slice(0, 6).map((p) => p.split('/').pop()).join(', ');
          lines.push(stale.length > 6
            ? t('Out of date: {names}, +{more} more', { names, more: stale.length - 6 })
            : t('Out of date: {names}', { names }));
        }
        lines.push(t('Download the latest modules, themes, fonts, templates and snippets?'));
        lines.push(t('Local edits to these files WILL be overwritten.'));
        const wantsToSync = await confirmDialog(
          lines.join('\n'),
          { title: t('Update Official Assets'), confirmText: t('Update'), cancelText: t('Not now') }
        );

        if (wantsToSync) {
          try {
            await syncOfficialCatalog();
            notify(t('MDP official assets setup completed successfully.'));
            onManualRefresh();
          } catch (err) {
            reportError(t('Sync failed. Please check your network connection.'), { detail: err });
          }
        } else if (missing.length) {
          // Declining the FIRST-TIME setup means this workspace doesn't want
          // official assets at all — unchanged behaviour.
          try {
            await apiClient.saveFile(IGNORE_FILE, '');
            onManualRefresh();
          } catch (e) {
            console.error('Failed to create ignore file', e);
          }
        } else {
          // Declining an UPDATE is not a rejection of official assets: the copy is
          // probably customised on purpose. Remember these exact versions so the
          // prompt stays quiet until the official file changes again.
          await saveSkippedStale({ ...skipped, ...Object.fromEntries(
            present.filter((f) => stale.includes(f.remote)).map((f) => [f.remote, f.hash]),
          ) });
        }
      } catch (e) {
        console.error('Error in useCatalogSync:', e);
      }
    };

    checkAndPromptSync();
  }, [fileTree, onManualRefresh]);
}

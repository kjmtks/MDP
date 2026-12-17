import React, { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography, Box, CircularProgress, Stack, TextField } from '@mui/material';
import CloudDownloadIcon from '@mui/icons-material/CloudDownload';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { apiClient } from '../../../api/apiClient';
import { reportError, notify } from '../../../components/error/errorReporter';
import { loadedModules } from '../../modules/moduleManager';
import { type MdpContent, parseContent, contentPath } from '../../workspace/mdpContent';
import { patchContentFile } from '../../workspace/contentFile';
import { FontsSection } from '../../fonts/FontsSection';
import { GlossarySection } from '../../glossary/GlossarySection';
import { resolveMdpConfigDirs } from '../../workspace/mdpScope';
import { syncOfficialCatalog } from '../../catalog/syncService';
import { showAiPanel } from '../../../pages/EditorPage/dock/dockShared';
import type { FileNode } from '../../../types';
import { t, tRich, useLang } from '../../../i18n';

interface Props {
  open: boolean;
  // The `.mdp` directory being configured (e.g. '.mdp' or 'alice/.mdp').
  configDir: string | null;
  // The workspace tree (for resolving this `.mdp`'s cascade chain).
  fileTree: FileNode[];
  onClose: () => void;
  // Open a workspace file in the editor (e.g. a skill's SKILL.md); closes the dialog.
  onOpenFile?: (path: string) => void;
}

const rowSx = {
  display: 'flex', alignItems: 'center', gap: 1.25, px: 1.5, py: 0.75, cursor: 'pointer',
  borderBottom: '1px solid var(--app-border-subtle)',
};

const authorFieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.85rem' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-disabled)' },
  '& .MuiInputLabel-root.Mui-focused': { color: 'var(--app-accent)' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
};

// Configure a single `.mdp` for the PRESENTATION tool: which modules are enabled for
// the decks beneath it, the author profile, fonts, glossaries (the narrator's
// readings), the official assets. The folder's AI settings (slide skills, personas,
// AI instructions, writing style, the copied AI prompt) are in the AI Folder panel
// (2026-12-17). Choices are written to `<configDir>/content.json` and cascade
// (nearest `.mdp` wins) — only this dialog's own fields: the file is read again and
// the AI's fields kept (patchContentFile). Read-only-aware: a save that fails (e.g. a
// NAS share you don't own) is reported and the dialog stays open.
export const ConfigureMdpDialog: React.FC<Props> = ({ open, configDir, fileTree, onClose, onOpenFile }) => {
  useLang();
  const [content, setContent] = useState<MdpContent>({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);

  // Folder that OWNS this `.mdp` ('' = workspace root) and its full cascade chain.
  const ownerDir = (configDir || '').replace(/\/?\.mdp$/, '');
  const chain = useMemo(
    () => (configDir ? resolveMdpConfigDirs(fileTree, `${ownerDir ? ownerDir + '/' : ''}_probe`) : []),
    [configDir, fileTree, ownerDir],
  );

  // Download the official assets INTO this `.mdp` (internet required). The sync
  // events refresh the editor's tree/modules/themes automatically.
  const syncHere = async () => {
    if (syncBusy) return;
    setSyncBusy(true);
    try {
      await syncOfficialCatalog(ownerDir ? `${ownerDir}/` : '');
      notify(t('Official assets downloaded into {configDir}.', { configDir }));
    } catch {
      reportError(t('Download failed — check your internet connection.'));
    } finally {
      setSyncBusy(false);
    }
  };

  // The modules currently registered (the active scope) — the togglable set.
  const modules = useMemo(
    () => Object.values(loadedModules).map((m) => m.config).sort((a, b) => a.name.localeCompare(b.name)),
    // re-evaluate each open (the registry is mutable)
    [open],
  );

  useEffect(() => {
    if (!open || !configDir) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try { const text = await apiClient.readFileText(contentPath(configDir)); if (!cancelled) setContent(parseContent(text)); }
      catch { if (!cancelled) setContent({}); }     // no content.json yet
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [open, configDir]);

  // A module is "enabled here" unless this `.mdp` explicitly disables it.
  const enabledHere = (name: string) => content.modules?.[name] !== false;
  const toggle = (name: string, enabled: boolean) => {
    setContent((prev) => {
      const mods = { ...(prev.modules || {}) };
      if (enabled) delete mods[name];   // back to inherit (default enabled)
      else mods[name] = false;          // disabled for this folder's subtree
      return { ...prev, modules: mods };
    });
  };

  const setAuthorField = (k: 'name' | 'affiliation' | 'email', v: string) =>
    setContent((prev) => ({ ...prev, author: { ...(prev.author || {}), [k]: v } }));

  const save = async () => {
    if (!configDir || busy) return;
    setBusy(true);
    try {
      const mods = content.modules || {};
      const author = Object.fromEntries(Object.entries(content.author || {}).filter(([, v]) => String(v || '').trim()));
      // Keep '' (= "theme's own font") — only absent keys mean "inherit".
      const fonts = Object.fromEntries(Object.entries(content.fonts || {}).filter(([, v]) => typeof v === 'string'));
      // Only this dialog's fields; the rest of the file (the AI's) stays as it is on disk.
      await patchContentFile(configDir, (c) => {
        c.modules = Object.fromEntries(Object.entries(mods).filter(([, v]) => v === false));
        if (Object.keys(author).length) c.author = author; else delete c.author;
        if (Object.keys(fonts).length) c.fonts = fonts; else delete c.fonts;
      });
      notify(t('Saved .mdp configuration.'));
      onClose();
    } catch (e) {
      reportError(t('Could not save — this .mdp may be read-only (e.g. a NAS share you don’t own).'), { detail: e });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm"
      slotProps={{ paper: { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-secondary)' } } }}>
      <DialogTitle>{tRich('Configure <0>{configDir}</0>', { 0: <code style={{ fontSize: '0.85em' }} /> }, { configDir })}</DialogTitle>
      <DialogContent>
        <Typography sx={{ fontSize: '0.78rem', color: 'var(--app-text-disabled)', mb: 1.5 }}>
          {tRich('Enable or disable modules for the decks beneath this folder. Choices cascade — a nearer <0>.mdp</0> overrides a further one. Unchecked = its <1><!-- @name --></1> directives render as nothing and it offers no snippets.', { 0: <code />, 1: <code /> })}
        </Typography>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress size={22} sx={{ color: 'var(--app-accent)' }} /></Box>
        ) : (
          <Box sx={{ border: '1px solid var(--app-border)', borderRadius: 1.5, overflow: 'hidden', bgcolor: 'var(--app-bg-elevated)' }}>
            {modules.length === 0 && <Typography sx={{ px: 1.5, py: 1.25, color: 'var(--app-text-disabled)' }}>{t('No modules loaded in this scope.')}</Typography>}
            {modules.map((m) => (
              <Box component="label" key={m.name} sx={rowSx}>
                <input type="checkbox" checked={enabledHere(m.name)} onChange={(e) => toggle(m.name, e.target.checked)} />
                <span style={{ fontWeight: 600, color: 'var(--app-text-strong)', minWidth: 110 }}>{m.name}</span>
                <span style={{ fontSize: '0.72rem', color: 'var(--app-text-disabled)', textTransform: 'uppercase', minWidth: 44 }}>{m.type}</span>
                <span style={{ fontSize: '0.8rem', color: 'var(--app-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.description}</span>
              </Box>
            ))}
          </Box>
        )}

        <Typography sx={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--app-text-strong)', mt: 2, mb: 0.5 }}>{t('Author profile (this folder)')}</Typography>
        <Typography sx={{ fontSize: '0.72rem', color: 'var(--app-text-disabled)', mb: 1 }}>
          {tRich('Pre-fills <0>@presenter / @affiliation / @contact</0> on decks created under this folder. Empty fields inherit from the parent <1>.mdp</1>, then the app-wide profile (Settings → Author profile).', { 0: <code />, 1: <code /> })}
        </Typography>
        <Stack direction="row" spacing={1}>
          <TextField label={t('Name')} size="small" value={content.author?.name || ''} onChange={(e) => setAuthorField('name', e.target.value)} sx={{ ...authorFieldSx, flex: 1 }} />
          <TextField label={t('Affiliation')} size="small" value={content.author?.affiliation || ''} onChange={(e) => setAuthorField('affiliation', e.target.value)} sx={{ ...authorFieldSx, flex: 1 }} />
          <TextField label={t('Email')} size="small" value={content.author?.email || ''} onChange={(e) => setAuthorField('email', e.target.value)} sx={{ ...authorFieldSx, flex: 1 }} />
        </Stack>

        {configDir && !loading && (
          <FontsSection
            configDir={configDir}
            chain={chain.length ? chain : [configDir]}
            ownerDir={ownerDir}
            value={content.fonts || {}}
            onChange={(fonts) => setContent((prev) => ({ ...prev, fonts }))}
          />
        )}

        {configDir && !loading && (
          <GlossarySection
            configDir={configDir}
            chain={chain.length ? chain : [configDir]}
            onOpenFile={onOpenFile}
          />
        )}

        <Box sx={{ mt: 2, p: 1.25, border: '1px dashed var(--app-border-strong)', borderRadius: 1.5, display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <AutoAwesomeOutlinedIcon fontSize="small" sx={{ color: 'var(--app-text-muted)' }} />
          <Typography sx={{ fontSize: '0.75rem', color: 'var(--app-text-disabled)', flex: 1 }}>
            {tRich('Working with an AI? This folder\'s slide skills and paradigms, AI instructions, writing style and the copied AI prompt are in the <0>AI Folder</0> panel, its personas in the <1>Personas</1> panel (the preview toolbar\'s ✦ button, or View → Panels).', { 0: <b />, 1: <b /> })}
          </Typography>
          <Button size="small" onClick={() => { onClose(); showAiPanel('aiFolder', { configDir }); }} sx={{ textTransform: 'none', flexShrink: 0 }}>{t('Open')}</Button>
        </Box>
      </DialogContent>
      <DialogContent sx={{ pt: 0 }}>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
          <Button size="small" variant="outlined" startIcon={syncBusy ? <CircularProgress size={14} sx={{ color: 'var(--app-accent)' }} /> : <CloudDownloadIcon fontSize="small" />}
            onClick={syncHere} disabled={syncBusy}
            sx={{ textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-strong)' }}>
            {t('Get official assets into this folder')}
          </Button>
        </Stack>
        <Typography sx={{ fontSize: '0.72rem', color: 'var(--app-text-disabled)', mt: 1 }}>
          {tRich('The download writes modules/themes/fonts/templates/snippets into this <0>.mdp</0> (internet required).', { 0: <code /> })}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ color: 'var(--app-text-muted)', textTransform: 'none' }}>{t('Cancel')}</Button>
        <Button variant="contained" onClick={save} disabled={busy || loading} sx={{ textTransform: 'none', bgcolor: 'var(--app-accent)' }}>{busy ? t('Saving…') : t('Save')}</Button>
      </DialogActions>
    </Dialog>
  );
};

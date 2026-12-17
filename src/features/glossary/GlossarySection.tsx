import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { apiClient } from '../../api/apiClient';
import { notify, reportError } from '../../components/error/errorReporter';
import type { GlossaryFile } from './glossary';
import { GlossaryTermsEditor } from './GlossaryTermsEditor';
import { refreshTreeFor } from '../fileTree/treeEvents';
import { t, tRich, useLang } from '../../i18n';

// "Glossaries (this folder)" in the Configure (.mdp) dialog: how the narrator reads a
// field's terms (`glossary/<name>.md`, a table of 用語 | 読み) — every deck beneath
// this folder reads them so, without a ruby in its script. Lists the cascade,
// creates one from a template, edits its terms in a table (GlossaryTermsEditor; a
// parent's read-only), opens one in the editor, removes one. Everything writes
// immediately (glossaries are files, not dialog content).

interface Props {
  configDir: string;                 // the `.mdp` being configured
  chain: string[];                   // its cascade chain (root→nearest, ending with configDir)
  onOpenFile?: (path: string) => void;
}

const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.85rem' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-disabled)' },
  '& .MuiInputLabel-root.Mui-focused': { color: 'var(--app-accent)' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
};
const hintSx = { fontSize: '0.72rem', color: 'var(--app-text-disabled)' };
const linkBtnSx = { textTransform: 'none' as const, minWidth: 0, color: 'var(--app-text-muted)' };

const GLOSSARY_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;
const slug = (s: string) => s.trim().replace(/\.md$/i, '').replace(/[\s/\\]+/g, '-').replace(/[^\p{L}\p{N}_.-]/gu, '');

/** A new glossary: frontmatter, how to write it, an empty table. */
const glossaryTemplate = (name: string): string => [
  '---',
  `description: ${name} の用語の読み`,
  'lang: ja',
  '---',
  '',
  `# ${name}`,
  '',
  '読み上げで用語をどう読むかの表です．ここにある用語は，台本にルビ（`[[SHAP|シャップ]]`）を書かなくても',
  'この読みで読まれます（台本に書いたルビが優先）．このフォルダの下のデッキすべてに効きます．',
  '',
  '```',
  '| SHAP | シャップ | 説明手法 |',
  '| Shapley値 | シャプレーち | |',
  '```',
  '',
  '| 用語 | 読み | メモ |',
  '|---|---|---|',
  '',
].join('\n');

export const GlossarySection: React.FC<Props> = ({ configDir, chain, onOpenFile }) => {
  useLang();
  const [files, setFiles] = useState<GlossaryFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const chainKey = chain.join('\n');

  useEffect(() => {
    let cancelled = false;
    apiClient.getGlossaries(chainKey.split('\n'))
      .then((list) => { if (!cancelled) setFiles(list || []); })
      .catch((e) => { console.error('Failed to list glossaries', e); if (!cancelled) setFiles([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [chainKey, epoch]);
  const reload = useCallback(() => setEpoch((e) => e + 1), []);
  const changed = (path?: string) => {
    refreshTreeFor(path ? [path] : undefined);
    window.dispatchEvent(new CustomEvent('mdp-glossary-changed'));
  };

  // The same term read differently by two glossaries of one language (the nearer wins).
  const conflicts = useMemo(() => {
    const seen = new Map<string, { reading: string; from: string }>();
    const out: string[] = [];
    for (const f of files) for (const t of f.terms) {
      const key = `${(f.lang || '').toLowerCase().split(/[-_]/)[0]}\u0000${t.term}`;
      const prev = seen.get(key);
      if (prev && prev.reading !== t.reading) out.push(`${t.term}: ${prev.from} 「${prev.reading}」 → ${f.name} 「${t.reading}」`);
      seen.set(key, { reading: t.reading, from: f.name });
    }
    return out;
  }, [files]);

  const create = async () => {
    if (draft === null || busy) return;
    const name = slug(draft);
    if (!GLOSSARY_NAME_RE.test(name)) { reportError(t('Give the glossary a name (letters, digits, - _ .).')); return; }
    if (files.some((f) => f.configDir === configDir && f.name.toLowerCase() === name.toLowerCase())) {
      reportError(t('This folder already has a glossary "{name}".', { name }), { severity: 'warning' });
      return;
    }
    const path = `${configDir}/glossary/${name}.md`;
    setBusy(true);
    try {
      await apiClient.saveFile(path, glossaryTemplate(name));
      notify(t('Created the glossary "{name}" — add its terms below.', { name }));
      setDraft(null);
      reload();
      changed(path);
      setEditing(path);
    } catch (e) {
      reportError(t('Could not create the glossary — this .mdp may be read-only.'), { detail: e });
    } finally { setBusy(false); }
  };

  const remove = async (f: GlossaryFile) => {
    if (busy) return;
    if (!window.confirm(t('Delete the glossary "{name}" ({path})? Its {length} term(s) will be read as written again.', { name: f.name, path: f.path, length: f.terms.length }))) return;
    setBusy(true);
    try {
      await apiClient.deleteFiles([f.path]);
      reload();
      changed(f.path);
    } catch (e) {
      reportError(t('Could not delete the glossary — this .mdp may be read-only.'), { detail: e });
    } finally { setBusy(false); }
  };

  return (
    <>
      <Typography sx={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--app-text-strong)', mt: 2, mb: 0.5 }}>{t('Glossaries (this folder)')}</Typography>
      <Typography sx={{ ...hintSx, mb: 1 }}>
        {tRich('How the narrator reads your field\'s terms (<0>SHAP → シャップ</0>) — one file per field,<1> glossary/<name>.md</1>, a table of <2>用語 | 読み</2>. Every deck beneath this folder reads them so in the auto-play, the videos and the rehearsal, with no ruby in its script (a ruby written there still wins). Glossaries cascade like the other <3>.mdp</3> assets: a nearer folder\'s glossary of the same name replaces a parent\'s, and on a term the nearer one wins. Edit the terms here (<4>Edit terms</4>), or while writing a script: select a word and use the editor\'s <5>Add to glossary…</5> (Ctrl+Alt+Y). An AI can add terms through MCP (<6>patch_glossary</6>).', { 0: <em />, 1: <code />, 2: <code />, 3: <code />, 4: <em />, 5: <em />, 6: <code /> })}
      </Typography>

      <Box sx={{ border: '1px solid var(--app-border)', borderRadius: 1.5, overflow: 'hidden', bgcolor: 'var(--app-bg-elevated)' }}>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 1.5 }}><CircularProgress size={18} sx={{ color: 'var(--app-accent)' }} /></Box>
        ) : files.length === 0 ? (
          <Typography sx={{ px: 1.5, py: 1.25, color: 'var(--app-text-disabled)', fontSize: '0.8rem' }}>
            {t('No glossaries yet — every reading comes from the TTS engine or a ruby in the script.')}
          </Typography>
        ) : files.map((f) => {
          const mine = f.configDir === configDir;
          return (
            <Box key={f.path} sx={{ px: 1.5, py: 0.75, borderBottom: '1px solid var(--app-border-subtle)' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                <span style={{ fontWeight: 600, color: 'var(--app-text-strong)', minWidth: 120 }}>{f.name}</span>
                <span style={{ flex: 1, fontSize: '0.72rem', color: 'var(--app-text-disabled)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.terms.length === 1
                    ? t('{where} — {n} term', { where: mine ? t('this folder') : t('from {configDir}', { configDir: f.configDir }), n: f.terms.length })
                    : t('{where} — {n} terms', { where: mine ? t('this folder') : t('from {configDir}', { configDir: f.configDir }), n: f.terms.length })}
                  {' · '}
                  {f.lang
                    ? (f.langInferred ? t('for {lang} lines (from its readings)', { lang: f.lang }) : t('for {lang} lines', { lang: f.lang }))
                    : t('every language')}
                </span>
                <Button size="small" onClick={() => setEditing((x) => (x === f.path ? null : f.path))} sx={linkBtnSx} className="mdp-glossary-edit">
                  {editing === f.path ? t('Close') : (mine ? t('Edit terms') : t('View terms'))}
                </Button>
                {onOpenFile && <Button size="small" onClick={() => onOpenFile(f.path)} sx={linkBtnSx}>{t('Open')}</Button>}
                {mine && <Button size="small" onClick={() => remove(f)} disabled={busy} sx={linkBtnSx}>{t('Remove')}</Button>}
              </Box>
              {(f.description || f.problems.length > 0) && (
                <Typography sx={{ ...hintSx, mt: 0.25 }}>
                  {f.description}
                  {f.problems.length > 0 && (
                    <span style={{ color: 'var(--app-danger, #e57373)' }}>{f.description ? ' — ' : ''}{f.problems.slice(0, 3).join('; ')}{f.problems.length > 3 ? ` (+${f.problems.length - 3})` : ''}</span>
                  )}
                </Typography>
              )}
              {editing === f.path && <GlossaryTermsEditor key={`${f.path}:${epoch}`} file={f} editable={mine} onSaved={() => reload()} />}
            </Box>
          );
        })}
      </Box>
      {conflicts.length > 0 && (
        <Typography sx={{ ...hintSx, mt: 0.5, color: 'var(--app-warning, #d4a017)' }}>
          {conflicts.length > 4
            ? t('Read differently by two glossaries (the later one wins): {list} (+{more})', { list: conflicts.slice(0, 4).join(' · '), more: conflicts.length - 4 })
            : t('Read differently by two glossaries (the later one wins): {list}', { list: conflicts.join(' · ') })}
        </Typography>
      )}

      {draft !== null ? (
        <Box sx={{ mt: 1, p: 1.25, border: '1px solid var(--app-border-strong)', borderRadius: 1.5, bgcolor: 'var(--app-bg-elevated)' }}>
          <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center' }}>
            <TextField label={t('Glossary name (a field: machine-learning, 統計…)')} size="small" value={draft} autoFocus
              onChange={(e) => setDraft(e.target.value)}
              helperText={draft && slug(draft) !== draft ? t('saved as “{name}.md”', { name: slug(draft) }) : ' '}
              sx={{ ...fieldSx, flex: 1, '& .MuiFormHelperText-root': { color: 'var(--app-text-disabled)', m: 0 } }} />
          </Stack>
          <Stack direction="row" spacing={1}>
            <Button size="small" variant="contained" onClick={create} disabled={busy || !slug(draft)}
              sx={{ textTransform: 'none', bgcolor: 'var(--app-accent)' }}>
              {t('Create')}
            </Button>
            <Button size="small" onClick={() => setDraft(null)} sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }}>{t('Cancel')}</Button>
          </Stack>
        </Box>
      ) : (
        <Button size="small" variant="outlined" disabled={busy} onClick={() => setDraft('')}
          startIcon={<AddIcon fontSize="small" />}
          sx={{ mt: 1, textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-strong)' }}>
          {t('New glossary…')}
        </Button>
      )}
    </>
  );
};

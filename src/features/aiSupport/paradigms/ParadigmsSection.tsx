import React, { useState } from 'react';
import { Button, Checkbox, CircularProgress, FormControlLabel, IconButton, TextField, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { apiClient } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { setFrontmatterScalar } from '../../skills/skillTemplates';
import { announceAiChange } from '../aiEvents';
import { useParadigmList } from '../personas/usePersonas';
import type { Paradigm } from '../personas/personaTypes';
import { readOnlyWhy } from '../story/storyText';
import { gitLinkName } from '../../skills/skillTemplates';
import { t, tRich, useLang } from '../../../i18n';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.82rem' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-muted)', fontSize: '0.8rem' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
};
const linkBtn = { textTransform: 'none' as const, minWidth: 0, color: 'var(--app-text-muted)', fontSize: 12, whiteSpace: 'nowrap' as const, flexShrink: 0 };

/** "Slide paradigms (this folder)" in the AI Folder panel: the ways of making slides
 *  (a lecture's, a conference talk's, a derivation's…) that a deck assigns to its
 *  pages with `<!-- @paradigm a, b -->` — several per page, the meta page's for the
 *  whole deck; `always` ones apply everywhere. `paradigm/<name>/PARADIGM.md` + its
 *  reference files, in a `.mdp`, cascading like skills (nearest wins by name). */
export const ParadigmsSection: React.FC<{ configDir: string; chain: string[]; onOpenFile?: (path: string) => void }> = ({ configDir, chain, onOpenFile }) => {
  useLang();
  const { paradigms } = useParadigmList(chain);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ name: string; description: string; always: boolean } | null>(null);

  const create = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const p = await apiClient.aiCompute<Paradigm>({ area: 'paradigms', op: 'create', name: draft.name, cdir: configDir, description: draft.description, always: draft.always });
      announceAiChange([p.path]);
      notify(t('Created the slide paradigm "{name}" — write its rules in the editor.', { name: p.name }));
      setDraft(null);
      onOpenFile?.(p.path);
    } catch (e) { reportError(t('Could not create the paradigm.'), { detail: e }); } finally { setBusy(false); }
  };
  const setAlways = async (p: Paradigm, always: boolean) => {
    setBusy(true);
    try {
      const cur = await apiClient.aiCompute<Paradigm & { text: string }>({ area: 'paradigms', op: 'get', path: p.path });
      await apiClient.aiCompute({ area: 'paradigms', op: 'save', path: p.path, text: setFrontmatterScalar(cur.text, 'always', always) });
      announceAiChange([p.path]);
    } catch (e) { reportError(t('Could not change the paradigm.'), { detail: e }); } finally { setBusy(false); }
  };
  const remove = async (p: Paradigm) => {
    if (!window.confirm(t('Delete the slide paradigm "{name}" ({dir})? Its files are kept in .mdp/mcp-backups.', { name: p.name, dir: p.dir }))) return;
    setBusy(true);
    try {
      await apiClient.aiCompute({ area: 'paradigms', op: 'remove', path: p.path });
      announceAiChange([p.dir]);
    } catch (e) { reportError(t('Could not delete the paradigm.'), { detail: e }); } finally { setBusy(false); }
  };

  return (
    <div data-section="paradigms">
      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>{t('Slide paradigms (this folder)')}</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 6 }}>
        {tRich('Ways of making slides — a lecture\'s, a talk\'s, a derivation\'s — that a deck gives its pages (<0><!-- @paradigm name, name --></0>; the meta page\'s for the whole deck; the Slide Plan panel sets them). <1>Always</1> applies one to every page. An AI reads a page\'s paradigms before writing it and checks it against their checklists. A nearer <2>.mdp</2>\'s paradigm replaces a parent\'s of the same name, and a skill of the same name is hidden by it.', { 0: <code />, 1: <em />, 2: <code /> })}
      </div>
      {!paradigms ? <CircularProgress size={16} /> : !paradigms.length ? (
        <div className="mdp-ai-muted" style={{ fontSize: 12.5 }}>{t('No slide paradigms yet.')}</div>
      ) : (
        <div className="mdp-ai-card" style={{ padding: 0 }}>
          {paradigms.map((p) => {
            // one read through a git link is read only: no "always" switch, no Remove
            const mine = p.configDir === configDir && !p.link;
            return (
              <div key={p.path} style={{ padding: '5px 9px', borderBottom: '1px solid var(--app-border-subtle)' }} data-paradigm={p.name}>
                <div className="mdp-ai-row" style={{ gap: 8 }}>
                  <span style={{ fontWeight: 700, minWidth: 110, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {p.name}
                    {p.link && <Tooltip title={t('Read only here: {why}', { why: readOnlyWhy(p.readOnly || '') })}><LockOutlinedIcon sx={{ fontSize: 13 }} data-chip="read-only" /></Tooltip>}
                  </span>
                  {mine ? (
                    <label className="mdp-ai-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}>
                      <input type="checkbox" checked={p.always} disabled={busy} onChange={(e) => void setAlways(p, e.target.checked)} data-act="always" /> {t('always')}
                    </label>
                  ) : <span className="mdp-ai-hint">{p.always ? t('always') : ''}</span>}
                  <span className="mdp-ai-hint" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {[
                      p.link ? t('from the git link {name}', { name: gitLinkName(p.link) }) : '',
                      mine ? t('this folder') : p.link && p.configDir === configDir ? '' : t('from {configDir}', { configDir: p.configDir }),
                      p.checklist ? (p.checklist > 1 ? t('{n} checklist items', { n: p.checklist }) : t('{n} checklist item', { n: p.checklist })) : '',
                      p.files && p.files.length ? (p.files.length > 1 ? t('{n} files', { n: p.files.length }) : t('{n} file', { n: p.files.length })) : '',
                    ].filter(Boolean).join(' — ')}
                  </span>
                  {onOpenFile && <Button size="small" onClick={() => onOpenFile(p.path)} sx={linkBtn}>{t('Open')}</Button>}
                  {p.web && <Tooltip title={t('Open on the web')}><IconButton size="small" component="a" href={p.web} target="_blank" rel="noopener noreferrer" aria-label={t('Open on the web')} sx={{ color: 'var(--app-text-muted)' }} data-act="web"><OpenInNewIcon sx={{ fontSize: 15 }} /></IconButton></Tooltip>}
                  {mine && <Button size="small" disabled={busy} onClick={() => void remove(p)} sx={linkBtn}>{t('Remove')}</Button>}
                </div>
                <div className="mdp-ai-hint" style={{ color: p.problem || !p.description ? 'var(--app-danger, #e57373)' : undefined }}>
                  {p.problem || p.description || t('No description — an AI cannot tell what it is for. Add one to the frontmatter.')}
                </div>
                {p.oldSkillChanged && (
                  <div className="mdp-ai-hint" data-old-skill-changed={p.name} style={{ color: 'var(--app-warning, #f0ad4e)' }} title={p.oldSkillChanged.note}>
                    {t('⚠ Moved from the skill {skill}, which changed after the move ({files}) — an older MDP still writes there; those changes are not in effect here until they are taken over.', { skill: p.oldSkillChanged.skill, files: p.oldSkillChanged.changed.join(', ') })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {draft ? (
        <div className="mdp-ai-card" style={{ marginTop: 8 }}>
          <TextField size="small" fullWidth label={t('Name (folder: letters, digits, - _ .)')} value={draft.name} autoFocus
            onChange={(e) => setDraft({ ...draft, name: e.target.value.trim() })} error={!!draft.name && !NAME_RE.test(draft.name)} sx={fieldSx} inputProps={{ 'data-field': 'name' }} />
          <TextField size="small" fullWidth label={t('What it is for (one line)')} value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })} sx={{ ...fieldSx, mt: 1 }} placeholder="例: 導出のスライド — 式を 1 行ずつ追うときの作り方" inputProps={{ 'data-field': 'description' }} />
          <FormControlLabel sx={{ mt: 0.5, '& .MuiFormControlLabel-label': { fontSize: 12.5 } }}
            control={<Checkbox size="small" checked={draft.always} onChange={(e) => setDraft({ ...draft, always: e.target.checked })} />}
            label={t('Always (every page of every deck beneath this folder)')} />
          <div className="mdp-ai-row" style={{ marginTop: 4 }}>
            <Button size="small" variant="contained" disabled={busy || !NAME_RE.test(draft.name)} onClick={() => void create()} sx={{ textTransform: 'none' }} data-act="create">{t('Create & open')}</Button>
            <Button size="small" onClick={() => setDraft(null)} sx={{ textTransform: 'none' }}>{t('Cancel')}</Button>
          </div>
        </div>
      ) : (
        <Button size="small" variant="outlined" disabled={busy} startIcon={<AddIcon fontSize="small" />} onClick={() => setDraft({ name: '', description: '', always: false })}
          sx={{ mt: 1, textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-strong)' }} data-act="new-paradigm">
          {t('New slide paradigm…')}
        </Button>
      )}
    </div>
  );
};

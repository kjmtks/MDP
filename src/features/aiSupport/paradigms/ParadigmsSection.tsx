import React, { useState } from 'react';
import { Button, Checkbox, CircularProgress, FormControlLabel, TextField } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { apiClient } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { setFrontmatterScalar } from '../../skills/skillTemplates';
import { announceAiChange } from '../aiEvents';
import { useParadigmList } from '../personas/usePersonas';
import type { Paradigm } from '../personas/personaTypes';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.82rem' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-muted)', fontSize: '0.8rem' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
};
const linkBtn = { textTransform: 'none' as const, minWidth: 0, color: 'var(--app-text-muted)', fontSize: 12 };

/** "Slide paradigms (this folder)" in the AI Folder panel: the ways of making slides
 *  (a lecture's, a conference talk's, a derivation's…) that a deck assigns to its
 *  pages with `<!-- @paradigm a, b -->` — several per page, the meta page's for the
 *  whole deck; `always` ones apply everywhere. `paradigm/<name>/PARADIGM.md` + its
 *  reference files, in a `.mdp`, cascading like skills (nearest wins by name). */
export const ParadigmsSection: React.FC<{ configDir: string; chain: string[]; onOpenFile?: (path: string) => void }> = ({ configDir, chain, onOpenFile }) => {
  const { paradigms } = useParadigmList(chain);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ name: string; description: string; always: boolean } | null>(null);

  const create = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const p = await apiClient.aiCompute<Paradigm>({ area: 'paradigms', op: 'create', name: draft.name, cdir: configDir, description: draft.description, always: draft.always });
      announceAiChange([p.path]);
      notify(`Created the slide paradigm "${p.name}" — write its rules in the editor.`);
      setDraft(null);
      onOpenFile?.(p.path);
    } catch (e) { reportError('Could not create the paradigm.', { detail: e }); } finally { setBusy(false); }
  };
  const setAlways = async (p: Paradigm, always: boolean) => {
    setBusy(true);
    try {
      const cur = await apiClient.aiCompute<Paradigm & { text: string }>({ area: 'paradigms', op: 'get', path: p.path });
      await apiClient.aiCompute({ area: 'paradigms', op: 'save', path: p.path, text: setFrontmatterScalar(cur.text, 'always', always) });
      announceAiChange([p.path]);
    } catch (e) { reportError('Could not change the paradigm.', { detail: e }); } finally { setBusy(false); }
  };
  const remove = async (p: Paradigm) => {
    if (!window.confirm(`Delete the slide paradigm "${p.name}" (${p.dir})? Its files are kept in .mdp/mcp-backups.`)) return;
    setBusy(true);
    try {
      await apiClient.aiCompute({ area: 'paradigms', op: 'remove', path: p.path });
      announceAiChange([p.dir]);
    } catch (e) { reportError('Could not delete the paradigm.', { detail: e }); } finally { setBusy(false); }
  };

  return (
    <div data-section="paradigms">
      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>Slide paradigms (this folder)</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 6 }}>
        Ways of making slides — a lecture&apos;s, a talk&apos;s, a derivation&apos;s — that a deck gives its pages
        (<code>&lt;!-- @paradigm name, name --&gt;</code>; the meta page&apos;s for the whole deck; the Slide Plan panel
        sets them). <em>Always</em> applies one to every page. An AI reads a page&apos;s paradigms before writing it and checks
        it against their checklists. A nearer <code>.mdp</code>&apos;s paradigm replaces a parent&apos;s of the same name, and a
        skill of the same name is hidden by it.
      </div>
      {!paradigms ? <CircularProgress size={16} /> : !paradigms.length ? (
        <div className="mdp-ai-muted" style={{ fontSize: 12.5 }}>No slide paradigms yet.</div>
      ) : (
        <div className="mdp-ai-card" style={{ padding: 0 }}>
          {paradigms.map((p) => {
            const mine = p.configDir === configDir;
            return (
              <div key={p.path} style={{ padding: '5px 9px', borderBottom: '1px solid var(--app-border-subtle)' }} data-paradigm={p.name}>
                <div className="mdp-ai-row" style={{ gap: 8 }}>
                  <span style={{ fontWeight: 700, minWidth: 110 }}>{p.name}</span>
                  {mine ? (
                    <label className="mdp-ai-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}>
                      <input type="checkbox" checked={p.always} disabled={busy} onChange={(e) => void setAlways(p, e.target.checked)} data-act="always" /> always
                    </label>
                  ) : <span className="mdp-ai-hint">{p.always ? 'always' : ''}</span>}
                  <span className="mdp-ai-hint" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {mine ? 'this folder' : `from ${p.configDir}`}{p.checklist ? ` — ${p.checklist} checklist item${p.checklist > 1 ? 's' : ''}` : ''}
                    {p.files && p.files.length ? ` — ${p.files.length} file${p.files.length > 1 ? 's' : ''}` : ''}
                  </span>
                  {onOpenFile && <Button size="small" onClick={() => onOpenFile(p.path)} sx={linkBtn}>Open</Button>}
                  {mine && <Button size="small" disabled={busy} onClick={() => void remove(p)} sx={linkBtn}>Remove</Button>}
                </div>
                <div className="mdp-ai-hint" style={{ color: p.problem || !p.description ? 'var(--app-danger, #e57373)' : undefined }}>
                  {p.problem || p.description || 'No description — an AI cannot tell what it is for. Add one to the frontmatter.'}
                </div>
                {p.oldSkillChanged && (
                  <div className="mdp-ai-hint" data-old-skill-changed={p.name} style={{ color: 'var(--app-warning, #f0ad4e)' }} title={p.oldSkillChanged.note}>
                    ⚠ Moved from the skill {p.oldSkillChanged.skill}, which changed after the move ({p.oldSkillChanged.changed.join(', ')}) — an older MDP still writes there; those changes are not in effect here until they are taken over.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {draft ? (
        <div className="mdp-ai-card" style={{ marginTop: 8 }}>
          <TextField size="small" fullWidth label="Name (folder: letters, digits, - _ .)" value={draft.name} autoFocus
            onChange={(e) => setDraft({ ...draft, name: e.target.value.trim() })} error={!!draft.name && !NAME_RE.test(draft.name)} sx={fieldSx} inputProps={{ 'data-field': 'name' }} />
          <TextField size="small" fullWidth label="What it is for (one line)" value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })} sx={{ ...fieldSx, mt: 1 }} placeholder="例: 導出のスライド — 式を 1 行ずつ追うときの作り方" inputProps={{ 'data-field': 'description' }} />
          <FormControlLabel sx={{ mt: 0.5, '& .MuiFormControlLabel-label': { fontSize: 12.5 } }}
            control={<Checkbox size="small" checked={draft.always} onChange={(e) => setDraft({ ...draft, always: e.target.checked })} />}
            label="Always (every page of every deck beneath this folder)" />
          <div className="mdp-ai-row" style={{ marginTop: 4 }}>
            <Button size="small" variant="contained" disabled={busy || !NAME_RE.test(draft.name)} onClick={() => void create()} sx={{ textTransform: 'none' }} data-act="create">Create &amp; open</Button>
            <Button size="small" onClick={() => setDraft(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
          </div>
        </div>
      ) : (
        <Button size="small" variant="outlined" disabled={busy} startIcon={<AddIcon fontSize="small" />} onClick={() => setDraft({ name: '', description: '', always: false })}
          sx={{ mt: 1, textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-strong)' }} data-act="new-paradigm">
          New slide paradigm…
        </Button>
      )}
    </div>
  );
};

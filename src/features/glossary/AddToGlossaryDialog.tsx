import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, TextField, Tooltip } from '@mui/material';
import VolumeUpOutlinedIcon from '@mui/icons-material/VolumeUpOutlined';
import RecordVoiceOverOutlinedIcon from '@mui/icons-material/RecordVoiceOverOutlined';
import { apiClient } from '../../api/apiClient';
import { notify, reportError } from '../../components/error/errorReporter';
import type { GlossaryFile } from './glossary';
import { ADD_TO_GLOSSARY_EVENT, type GlossaryPick } from './glossaryPick';
import { speakPlain } from './glossarySpeak';
import { refreshTreeFor } from '../fileTree/treeEvents';
import { N_, t, tRich, useLang } from '../../i18n';

// The editor's "Add to glossary…" (editor.addToGlossary): a term picked in the script —
// the selection, the ruby at the caret — written into a glossary of the deck's folder
// chain (or a new one in its nearest .mdp), so every deck there reads it so; a ruby it
// came from can go from the script (the glossary reads it now). The default glossary:
// the one that already has the term, else the nearest.

const NEW = '\u0000new';
const BAD = /[[\]|\n]/;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;
const slug = (s: string) => s.trim().replace(/\.md$/i, '').replace(/[\s/\\]+/g, '-').replace(/[^\p{L}\p{N}_.-]/gu, '');
const folderName = (cdir: string) => slug(cdir.replace(/\/?\.mdp$/, '').split('/').pop() || '') || 'terms';

export const AddToGlossaryDialog: React.FC<{ chain: string[]; onReplace: (from: number, to: number, expect: string, text: string) => boolean }> = ({ chain, onReplace }) => {
  useLang();
  const [pick, setPick] = useState<GlossaryPick | null>(null);
  const [files, setFiles] = useState<GlossaryFile[]>([]);
  const [target, setTarget] = useState('');
  const [newName, setNewName] = useState('');
  const [term, setTerm] = useState('');
  const [reading, setReading] = useState('');
  const [note, setNote] = useState('');
  const [dropRuby, setDropRuby] = useState(true);
  const [busy, setBusy] = useState(false);
  const chainRef = useRef(chain);
  useEffect(() => { chainRef.current = chain; }, [chain]);
  const nearest = chain.length ? chain[chain.length - 1] : '.mdp';

  useEffect(() => {
    const onPick = (e: Event) => {
      const d = (e as CustomEvent<GlossaryPick>).detail;
      if (d && d.formula) {
        reportError(t('A glossary does not read inside a formula — keep its reading in the script as a ruby.'), { severity: 'warning' });
        return;
      }
      const dirs = chainRef.current;
      setPick(d || { term: '', reading: '', ruby: null, formula: false });
      setTerm(d?.term || '');
      setReading(d?.reading || '');
      setNote('');
      setDropRuby(!!d?.ruby);
      setNewName(folderName(dirs.length ? dirs[dirs.length - 1] : '.mdp'));
      setFiles([]);
      setTarget(NEW);
      apiClient.getGlossaries(dirs).then((list) => {
        const all = list || [];
        setFiles(all);
        const has = [...all].reverse().find((f) => f.terms.some((t) => t.term === (d?.term || '')));
        setTarget(has ? has.path : all.length ? all[all.length - 1].path : NEW);
      }, () => { setFiles([]); setTarget(NEW); });
    };
    window.addEventListener(ADD_TO_GLOSSARY_EVENT, onPick);
    return () => window.removeEventListener(ADD_TO_GLOSSARY_EVENT, onPick);
  }, []);

  const chosen = files.find((f) => f.path === target) || null;
  const now = chosen?.terms.find((t) => t.term === term.trim()) || null;
  // a glossary nearer than the chosen one that reads the term otherwise wins
  const overriding = useMemo(() => {
    const i = files.findIndex((f) => f.path === target);
    const later = target === NEW ? [] : files.slice(i + 1);
    return later.find((f) => f.terms.some((t) => t.term === term.trim() && t.reading !== reading.trim())) || null;
  }, [files, target, term, reading]);
  // what is still missing, as the whole sentence shown beside the buttons ('' = ready)
  const problem = !term.trim() ? N_('Needs a term.') : !reading.trim() ? N_('Needs its reading.') : BAD.test(term) || BAD.test(reading) ? N_('Needs no [ ] or | in a term or a reading.') : target === NEW && !NAME_RE.test(slug(newName)) ? N_('Needs a name for the new glossary.') : '';

  const close = () => { if (!busy) setPick(null); };
  const add = async () => {
    if (!pick || busy || problem) return;
    const path = target === NEW ? `${nearest}/glossary/${slug(newName)}.md` : target;
    setBusy(true);
    try {
      const r = await apiClient.glossaryEdit({ path, set: [{ term: term.trim(), reading: reading.trim(), ...(note.trim() ? { note: note.trim() } : {}) }], create: target === NEW });
      let dropped = false;
      if (pick.ruby && dropRuby) dropped = onReplace(pick.ruby.from, pick.ruby.to, pick.ruby.text, pick.term);
      const said = { term: term.trim(), reading: reading.trim(), name: r.glossary.name };
      const rubyLeft = !dropped && !!pick.ruby && dropRuby;
      notify(r.updated
        ? (dropped ? t('「{term}」 → 「{reading}」 changed in the glossary "{name}", the ruby removed from the script.', said)
          : rubyLeft ? t('「{term}」 → 「{reading}」 changed in the glossary "{name}" (the script changed meanwhile: the ruby was left).', said)
          : t('「{term}」 → 「{reading}」 changed in the glossary "{name}".', said))
        : (dropped ? t('「{term}」 → 「{reading}」 added to the glossary "{name}", the ruby removed from the script.', said)
          : rubyLeft ? t('「{term}」 → 「{reading}」 added to the glossary "{name}" (the script changed meanwhile: the ruby was left).', said)
          : t('「{term}」 → 「{reading}」 added to the glossary "{name}".', said)));
      window.dispatchEvent(new CustomEvent('mdp-glossary-changed'));
      refreshTreeFor([r.glossary?.path || path]);
      setPick(null);
    } catch (e) {
      reportError(t('Could not add the term to the glossary.'), { detail: e });
    } finally { setBusy(false); }
  };
  const lang = chosen?.lang || '';

  return (
    <Dialog open={!!pick} onClose={close} maxWidth="sm" fullWidth className="mdp-add-glossary">
      <DialogTitle sx={{ pb: 1 }}>{t('Add to glossary')}</DialogTitle>
      <DialogContent>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 4 }}>
          <TextField size="small" label={t('Term (as written in the script)')} value={term} onChange={(e) => setTerm(e.target.value)} autoFocus={!pick?.term} sx={{ flex: 1 }} inputProps={{ 'aria-label': t('term') }} />
          <Tooltip title={t('Listen: the term as the narrator reads it written (no glossary)')}>
            <span><IconButton disabled={!term.trim()} onClick={() => speakPlain(term, lang)} className="mdp-glossary-say-term"><RecordVoiceOverOutlinedIcon fontSize="small" /></IconButton></span>
          </Tooltip>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 12 }}>
          <TextField size="small" label={t('Reading (what the narrator says)')} value={reading} onChange={(e) => setReading(e.target.value)} autoFocus={!!pick?.term && !pick?.reading}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} sx={{ flex: 1 }} inputProps={{ 'aria-label': t('reading') }}
            helperText={now ? t('This glossary reads it 「{reading}」 now — this changes it', { reading: now.reading }) : ' '} />
          <Tooltip title={t('Listen: the reading')}>
            <span><IconButton disabled={!reading.trim()} onClick={() => speakPlain(reading, lang)} className="mdp-glossary-say-reading"><VolumeUpOutlinedIcon fontSize="small" /></IconButton></span>
          </Tooltip>
        </div>
        <TextField size="small" label={t('Note (optional, for people)')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth sx={{ mt: 1 }} />
        <TextField size="small" select label={t('Glossary')} value={target} onChange={(e) => setTarget(e.target.value)} fullWidth sx={{ mt: 2 }} inputProps={{ 'aria-label': t('glossary') }}>
          {files.map((f) => (
            <MenuItem key={f.path} value={f.path}>
              {f.terms.length === 1
                ? t('{name} — {where} · {n} term', { name: f.name, where: f.configDir === nearest ? t('this folder') : t('from {configDir}', { configDir: f.configDir }), n: f.terms.length })
                : t('{name} — {where} · {n} terms', { name: f.name, where: f.configDir === nearest ? t('this folder') : t('from {configDir}', { configDir: f.configDir }), n: f.terms.length })}
            </MenuItem>
          ))}
          <MenuItem value={NEW}>{t('New glossary in {nearest}…', { nearest })}</MenuItem>
        </TextField>
        {target === NEW && (
          <TextField size="small" label={t('Name of the new glossary (a field: 統計, machine-learning…)')} value={newName} onChange={(e) => setNewName(e.target.value)} fullWidth sx={{ mt: 1 }}
            helperText={newName && slug(newName) !== newName ? t('saved as “{name}.md”', { name: slug(newName) }) : `${nearest}/glossary/${slug(newName) || '…'}.md`} />
        )}
        {overriding && (
          <div style={{ fontSize: 12, color: 'var(--app-warning, #d4a017)', marginTop: 6 }}>
            {t('The nearer glossary "{name}" reads it otherwise, and wins in this folder.', { name: overriding.name })}
          </div>
        )}
        {pick?.ruby && (
          <FormControlLabel sx={{ mt: 1 }} control={<Checkbox size="small" checked={dropRuby} onChange={(e) => setDropRuby(e.target.checked)} />}
            label={<span style={{ fontSize: 13 }}>{tRich('Remove this ruby from the script — the glossary reads it now (<0>{text}</0> → <1>{term}</1>)', { 0: <code />, 1: <code /> }, { text: pick.ruby.text, term: pick.term })}</span>} />
        )}
        <div style={{ fontSize: 12, color: 'var(--app-text-muted)', marginTop: 8 }}>
          {t('Every deck under the glossary\'s folder reads the term so in the narration (auto-play, videos, rehearsal); captions and slides keep it as written. A ruby written in a script still wins.')}
        </div>
      </DialogContent>
      <DialogActions>
        {problem && <span style={{ fontSize: 12, color: 'var(--app-text-muted)', marginRight: 'auto', paddingLeft: 16 }}>{t(problem)}</span>}
        <Button onClick={close} disabled={busy} sx={{ textTransform: 'none' }}>{t('Cancel')}</Button>
        <Button variant="contained" onClick={() => void add()} disabled={busy || !!problem} className="mdp-add-glossary-ok" sx={{ textTransform: 'none' }}>{t('Add')}</Button>
      </DialogActions>
    </Dialog>
  );
};

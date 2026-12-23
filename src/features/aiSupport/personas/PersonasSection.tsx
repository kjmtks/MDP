import React, { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, CircularProgress, FormControlLabel, IconButton, MenuItem, TextField, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { apiClient } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { announceAiChange } from '../aiEvents';
import { requestAiJob } from '../jobs/aiJobRequest';
import { PersonaAvatar } from './PersonaAvatar';
import { usePersonaList } from './usePersonas';
import type { Persona, PersonaKind, PersonaList, ScaleMeasure } from './personaTypes';
import './personas.css';
import { N_, t, tRich, translate, useLang } from '../../../i18n';

// the default avatars' colours (app/personas.cjs PALETTE)
const PALETTE = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#4d7c0f', '#9333ea', '#0f766e'];
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;
const KIND_LABEL: Record<PersonaKind, string> = { audience: N_('Audience'), presenter: N_('Presenter') };
// what a persona check measures (app/personaScales.cjs) — the Checks panel's words
const MEASURE_LABEL: Record<ScaleMeasure, string> = { satisfaction: N_('Satisfaction'), overall: N_('Overall satisfaction'), comfort: N_('Comfort'), mastery: N_('Mastery') };
const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.82rem' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-muted)', fontSize: '0.8rem' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
  '& .MuiFormHelperText-root': { color: 'var(--app-text-muted)', mx: 0, fontSize: '0.72rem' },
};
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const folderOf = (cdir: string) => cdir.replace(/\/?\.mdp$/, '') || t('(workspace)');
const hasJapanese = (s: string) => /[぀-ヿ一-鿿]/.test(s);

/** The Personas panel: the audience personas (who the decks are for) and presenter
 *  personas (who gives them) of the previewed deck's folder chain — each a Markdown
 *  file in a `.mdp` (app/personas.cjs), a nearer `.mdp`'s file of the same name
 *  replacing a parent's. A row opens its editor: shown name, one-line summary, colour,
 *  icon, the target a deck should exceed for them, whether it is in a deck's default,
 *  and its text. `focus` = a persona another screen asked to show. */
export const PersonasSection: React.FC<{ focus?: { kind: PersonaKind; name: string } | null }> = ({ focus }) => {
  useLang();
  const ai = usePreview().aiSupport;
  const chain = ai?.scopeDirs || [];
  const { list, error, version } = usePersonaList(chain);
  const [kind, setKind] = useState<PersonaKind>('audience');
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // a persona asked for by another screen (the Slide Plan's header) — once it is listed
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus && list) {
    setSeenFocus(focus);
    const hit = focus ? list[focus.kind].find((x) => x.name === focus.name) : null;
    if (hit) { setKind(focus!.kind); setOpenPath(hit.path); }
  }

  if (!chain.length) {
    return <div className="mdp-ai-pad mdp-ai-muted">{t('Preview a deck to see the personas of its folder.')}</div>;
  }
  if (openPath) {
    return <PersonaEditor path={openPath} version={version} chain={chain} onBack={() => setOpenPath(null)} onOpen={setOpenPath} />;
  }
  const items = list ? list[kind] : [];
  const defaults = list ? new Set(list.defaults[kind].map((n) => n.toLowerCase())) : new Set<string>();
  const newLabel = kind === 'audience' ? t('New audience persona') : t('New presenter persona');
  const noneEls = { 0: <button type="button" className="mdp-ai-link" onClick={() => setCreating(true)} />, 1: <code /> };
  return (
    <div className="mdp-ai-pad mdp-persona-panel">
      <div className="mdp-persona-tabs" role="tablist">
        {(['audience', 'presenter'] as PersonaKind[]).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} className={`mdp-persona-tab${kind === k ? ' on' : ''}`} onClick={() => setKind(k)} data-kind={k}>
            {t(KIND_LABEL[k])} {list ? <span className="mdp-persona-count">{list[k].length}</span> : null}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <Tooltip title={newLabel}><IconButton size="small" onClick={() => setCreating(true)} aria-label={newLabel} data-act="new"><AddIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>
      </div>
      <div className="mdp-ai-hint" style={{ margin: '4px 0 8px' }}>
        {kind === 'audience'
          ? t('Who the decks are for. A deck picks them per slide, with the satisfaction it should exceed for each (Slide Plan).')
          : t('Who gives the decks. A slide names one, with the comfort it should give them (Slide Plan).')}
        {' '}{tRich('From {chain} — a nearer <0>.mdp</0>\'s persona replaces one of the same name.', { 0: <code /> }, { chain: chain.join(' → ') })}
      </div>
      {error && <div className="mdp-ai-hint" style={{ color: 'var(--app-danger, #d32f2f)' }}>{error}</div>}
      {!list && !error && <CircularProgress size={16} />}
      {list && kind === 'audience' && list.legacy.length > 0 && <LegacyNotice list={list} />}
      {list && !items.length && (
        <div className="mdp-ai-muted" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
          {kind === 'audience'
            ? tRich('No audience personas yet. <0>Make one</0>, or ask an AI (MCP <1>write_persona</1>).', noneEls)
            : tRich('No presenter personas yet. <0>Make one</0>, or ask an AI (MCP <1>write_persona</1>).', noneEls)}
        </div>
      )}
      <div className="mdp-persona-list">
        {items.map((x) => (
          <button key={x.path} type="button" className="mdp-persona-row" onClick={() => setOpenPath(x.path)} data-persona={x.name}>
            <PersonaAvatar persona={x} size={34} version={version} />
            <span className="mdp-persona-row-text">
              <span className="mdp-persona-row-name">
                {x.title}
                {defaults.has(x.name.toLowerCase()) && <span className="mdp-ai-chip" title={kind === 'audience' ? t('In a deck\'s default audience') : t('A deck\'s default presenter')}>{t('default')}</span>}
                {x.legacy && <span className="mdp-ai-chip" title={t('In the old audience/ folder')}>{t('old folder')}</span>}
                {x.scales && Object.keys(x.scales).length > 0 && (
                  <span className="mdp-ai-chip" data-chip="own-scale" title={t('Judged on its own scale (a scale section in its file)')}>{t('own scale')}</span>
                )}
                {x.incomplete && x.incomplete.length > 0 && (
                  <span className="mdp-ai-chip warn" data-chip="to-fill" title={t('Sections still to fill: {sections}', { sections: x.incomplete.map((s) => s.section).join(', ') })}>{t('to fill')}</span>
                )}
                {x.problem && <span className="mdp-ai-chip warn" title={x.problem}>!</span>}
              </span>
              <span className="mdp-persona-row-sum">{x.summary || <em>{t('no summary')}</em>}</span>
              <span className="mdp-persona-row-meta">
                {[
                  folderOf(x.configDir),
                  x.overrides ? t('replaces {folder}\'s', { folder: folderOf(x.overrides) }) : '',
                  t('target {n}', { n: x.target ?? 80 }),
                ].filter(Boolean).join(' · ')}
              </span>
            </span>
          </button>
        ))}
      </div>
      {creating && list && (
        <NewPersona kind={kind} list={list} chain={chain} onClose={() => setCreating(false)} onMade={(path) => { setCreating(false); setOpenPath(path); }} />
      )}
    </div>
  );
};

/** The old `audience/` folder: read as audience personas; one button copies them over. */
const LegacyNotice: React.FC<{ list: PersonaList }> = ({ list }) => {
  useLang();
  const [busy, setBusy] = useState(false);
  const dirs = [...new Set(list.legacy.map((l) => l.configDir))];
  const run = async () => {
    setBusy(true);
    try {
      const paths: string[] = [];
      for (const cdir of dirs) {
        const r = await apiClient.aiCompute<{ copied: { to: string }[] }>({ area: 'personas', op: 'migrate', cdir });
        paths.push(...r.copied.map((c) => c.to));
      }
      announceAiChange(paths);
      notify(t('Copied {n} persona(s) to audience-persona/. The old files stay for older MDP versions.', { n: paths.length }));
    } catch (e) { reportError(t('Could not copy the personas.'), { detail: e }); } finally { setBusy(false); }
  };
  return (
    <div className="mdp-ai-card" style={{ marginBottom: 8, fontSize: 12.5, lineHeight: 1.55 }}>
      {tRich('{n} persona(s) are in the old <0>audience/</0> folder ({dirs}). They are read as audience personas; to edit them here, copy them to <1>audience-persona/</1> (the old files are kept).', { 0: <code />, 1: <code /> }, { n: list.legacy.length, dirs: dirs.join(', ') })}
      <div style={{ marginTop: 6 }}>
        <Button size="small" variant="outlined" disabled={busy} onClick={() => void run()} sx={{ textTransform: 'none' }} data-act="migrate">
          {busy ? t('Copying…') : t('Copy to audience-persona/')}
        </Button>
      </div>
    </div>
  );
};

const NewPersona: React.FC<{ kind: PersonaKind; list: PersonaList; chain: string[]; onClose: () => void; onMade: (path: string) => void }> = ({ kind, list, chain, onClose, onMade }) => {
  // where personas of this kind already live, else the deck's nearest .mdp
  useLang();
  const home = [...chain].reverse().find((c) => list[kind].some((x) => x.configDir === c)) || chain[chain.length - 1];
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [cdir, setCdir] = useState(home);
  const [primary, setPrimary] = useState(false);
  const [busy, setBusy] = useState(false);
  const bad = name && !NAME_RE.test(name);
  const make = async () => {
    setBusy(true);
    try {
      const p = await apiClient.aiCompute<Persona>({ area: 'personas', op: 'create', kind, name, cdir, summary, primary });
      announceAiChange([p.path]);
      onMade(p.path);
    } catch (e) { reportError(t('Could not make the persona.'), { detail: e }); setBusy(false); }
  };
  return (
    <div className="mdp-ai-card mdp-persona-new">
      <div className="mdp-ai-section-title">{kind === 'audience' ? t('New audience persona') : t('New presenter persona')}</div>
      <TextField size="small" fullWidth label={t('Name (the file name)')} value={name} onChange={(e) => setName(e.target.value.trim())} sx={{ ...fieldSx, mt: 1 }}
        error={!!bad} helperText={bad ? t('Letters and digits (any script), then _ . - ; no spaces') : t('e.g. {example}', { example: kind === 'audience' ? '香川太郎' : '兒島' })} inputProps={{ 'data-field': 'name' }} />
      <TextField size="small" fullWidth label={t('Summary (one line)')} value={summary} onChange={(e) => setSummary(e.target.value)} sx={{ ...fieldSx, mt: 1 }}
        placeholder={kind === 'audience' ? '香川大学創造工学部情報コース 2 年前期・まじめ' : '大学教員・学部の授業担当．やさしめ，おもしろめ'} inputProps={{ 'data-field': 'summary' }} />
      <TextField select size="small" fullWidth label={t('In')} value={cdir} onChange={(e) => setCdir(e.target.value)} sx={{ ...fieldSx, mt: 1 }}>
        {chain.map((c) => <MenuItem key={c} value={c} sx={{ fontSize: 12.5 }}>{c}</MenuItem>)}
      </TextField>
      <FormControlLabel sx={{ mt: 0.5, '& .MuiFormControlLabel-label': { fontSize: 12.5 } }}
        control={<Checkbox size="small" checked={primary} onChange={(e) => setPrimary(e.target.checked)} />}
        label={kind === 'audience' ? t('In a deck\'s default audience') : t('A deck\'s default presenter')} />
      <div className="mdp-ai-row" style={{ marginTop: 4 }}>
        <Button size="small" variant="contained" disabled={!name || !!bad || busy} onClick={() => void make()} sx={{ textTransform: 'none' }} data-act="create">{t('Make')}</Button>
        <Button size="small" onClick={onClose} sx={{ textTransform: 'none' }}>{t('Cancel')}</Button>
      </div>
    </div>
  );
};

interface Draft { title: string; summary: string; color: string; target: string; primary: boolean; body: string }
const draftOf = (p: Persona): Draft => ({ title: p.title === p.name ? '' : p.title, summary: p.summary, color: p.color, target: p.target == null ? '' : String(p.target), primary: p.primary, body: p.body });

/** One persona's editor. Saved as a whole (fields + text) and only over the file as it
 *  was opened — a change made meanwhile (an AI, another window) is never overwritten. */
const PersonaEditor: React.FC<{ path: string; version: number; chain: string[]; onBack: () => void; onOpen: (path: string) => void }> = ({ path, version, chain, onBack, onOpen }) => {
  useLang();
  const ai = usePreview().aiSupport;
  const [loaded, setLoaded] = useState<{ path: string; version: number; persona: Persona } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = !!(loaded && draft && JSON.stringify(draft) !== JSON.stringify(draftOf(loaded.persona)));
  // read it; again when it changes on disk — unless the person is editing it
  useEffect(() => {
    if (loaded && loaded.path === path && (loaded.version === version || dirty)) return undefined;
    let live = true;
    apiClient.aiCompute<Persona>({ area: 'personas', op: 'get', path })
      .then((persona) => { if (live) { setLoaded({ path, version, persona }); setDraft(draftOf(persona)); setErr(null); } })
      .catch((e) => { if (live) setErr(errText(e)); });
    return () => { live = false; };
  }, [path, version, loaded, dirty]);

  if (err && !loaded) return <div className="mdp-ai-pad"><Back onBack={onBack} /><div className="mdp-ai-hint">{err}</div></div>;
  if (!loaded || !draft || loaded.path !== path) return <div className="mdp-ai-pad"><Back onBack={onBack} /><CircularProgress size={16} /></div>;
  const p = loaded.persona;
  const nearest = chain[chain.length - 1];
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const after = (np: Persona) => { setLoaded({ path, version, persona: np }); setDraft(draftOf(np)); announceAiChange([path]); };

  const save = async () => {
    setBusy(true);
    try {
      const t = draft.target.trim();
      const np = await apiClient.aiCompute<Persona>({
        area: 'personas', op: 'saveParts', path, expect: p.text,
        fields: { name: draft.title.trim() || null, summary: draft.summary.trim() || null, color: draft.color, target: t === '' ? null : Number(t), primary: draft.primary },
        body: draft.body,
      });
      after(np);
      notify(translate('Saved the persona.'));
    } catch (e) {
      reportError(/changed on disk/.test(errText(e)) ? t('The persona was changed meanwhile (an AI or another window). Revert to see it, then make your change again.') : t('Could not save the persona.'), { detail: e });
    } finally { setBusy(false); }
  };
  const icon = async (req: Record<string, unknown>) => {
    setBusy(true);
    try {
      const np = await apiClient.aiCompute<Persona>({ area: 'personas', op: 'icon', path, ...req });
      setLoaded({ path, version, persona: np });
      setDraft((d) => (d ? { ...d, color: np.color } : d));
      announceAiChange([path, ...(np.iconPath ? [np.iconPath] : [])]);
    } catch (e) { reportError(t('Could not change the icon.'), { detail: e }); } finally { setBusy(false); }
  };
  const pickImage = (file: File | undefined) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => void icon({ base64: String(r.result || '') });
    r.readAsDataURL(file);
  };
  const remove = async () => {
    const ask = p.kind === 'audience'
      ? t('Delete the audience persona "{title}"? A copy is kept in .mdp/mcp-backups.', { title: p.title })
      : t('Delete the presenter persona "{title}"? A copy is kept in .mdp/mcp-backups.', { title: p.title });
    if (!window.confirm(ask)) return;
    setBusy(true);
    try {
      const r = await apiClient.aiCompute<{ deleted: string[] }>({ area: 'personas', op: 'remove', path });
      announceAiChange(r.deleted);
      onBack();
    } catch (e) { reportError(t('Could not delete the persona.'), { detail: e }); setBusy(false); }
  };
  const copyHere = async () => {
    setBusy(true);
    try {
      const np = await apiClient.aiCompute<Persona>({ area: 'personas', op: 'create', kind: p.kind, name: p.name, cdir: nearest, text: p.text });
      announceAiChange([np.path]);
      onOpen(np.path);
    } catch (e) { reportError(t('Could not copy the persona.'), { detail: e }); } finally { setBusy(false); }
  };
  // an AI job (app/aiJobKinds.cjs `personaIcon`): the confirmation first
  const askIcon = () => {
    const ja = hasJapanese(`${p.title}${p.summary}${p.body}`);
    requestAiJob({
      kind: 'personaIcon',
      title: t('Draw {name}\'s icon', { name: p.title || p.name }),
      params: { file: p.path, name: p.name, kind: p.kind, color: p.color },
      // `what`: shown in the confirmation only (the AI gets the job's kind and params)
      what: [
        p.kind === 'audience'
          ? t('Reads the audience persona {name} and draws a bust in {color} as a small SVG — no text, no script (MDP checks it before saving).', { name: p.title || p.name, color: p.color })
          : t('Reads the presenter persona {name} and draws a bust in {color} as a small SVG — no text, no script (MDP checks it before saving).', { name: p.title || p.name, color: p.color }),
        t('Replaces the silhouette (Silhouette puts it back).'),
      ],
      lang: ja ? 'ja' : 'en',
    });
  };
  const legacy = !!p.legacy;
  return (
    <div className="mdp-ai-pad mdp-persona-editor" data-persona-path={path}>
      <Back onBack={onBack} />
      <div className="mdp-persona-head">
        <PersonaAvatar persona={{ ...p, color: draft.color }} size={56} version={version} />
        <div style={{ minWidth: 0 }}>
          <div className="mdp-persona-head-name">{draft.title || p.name}</div>
          <div className="mdp-ai-hint">{p.kind === 'audience' ? t('Audience persona') : t('Presenter persona')} · <code>{p.path}</code>{p.overrides ? <> {t('(replaces {folder}\'s)', { folder: folderOf(p.overrides) })}</> : null}</div>
        </div>
      </div>
      {legacy && <div className="mdp-ai-card" style={{ fontSize: 12.5, margin: '6px 0' }}>{tRich('In the old <0>audience/</0> folder — copy it to <1>audience-persona/</1> (the Personas list) to edit it here.', { 0: <code />, 1: <code /> })}</div>}
      {p.problem && <div className="mdp-ai-hint" style={{ color: 'var(--app-warning, #b26a00)' }}>{p.problem}</div>}
      {p.incomplete && p.incomplete.length > 0 && (
        <div className="mdp-ai-card mdp-persona-incomplete" style={{ fontSize: 12.5, margin: '6px 0' }}>
          {t('Sections still to fill: {sections}. Until they are written, a check knows this persona mostly by what they cannot do.', { sections: p.incomplete.map((s) => s.section).join(', ') })}
        </div>
      )}
      <fieldset disabled={legacy || busy} className="mdp-persona-fields">
        <TextField size="small" fullWidth label={t('Shown name')} placeholder={p.name} value={draft.title} onChange={(e) => set({ title: e.target.value })} sx={{ ...fieldSx, mt: 1 }} inputProps={{ 'data-field': 'title' }} />
        <TextField size="small" fullWidth label={t('Summary (one line)')} value={draft.summary} onChange={(e) => set({ summary: e.target.value })} sx={{ ...fieldSx, mt: 1 }} inputProps={{ 'data-field': 'summary' }} />
        <div className="mdp-persona-colors" aria-label={t('Colour')}>
          {PALETTE.map((c) => (
            <button key={c} type="button" className={`mdp-persona-swatch${draft.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => set({ color: c })} aria-label={c} />
          ))}
          <input type="color" value={draft.color} onChange={(e) => set({ color: e.target.value.toLowerCase() })} aria-label={t('Another colour')} className="mdp-persona-colorpick" />
        </div>
        <div className="mdp-ai-row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          <Button size="small" variant="outlined" onClick={() => fileRef.current?.click()} sx={{ textTransform: 'none' }} data-act="image">{t('Icon image…')}</Button>
          {p.icon && <Button size="small" onClick={() => void icon({ clear: true })} sx={{ textTransform: 'none' }} data-act="silhouette">{t('Use the silhouette')}</Button>}
          <Button size="small" onClick={askIcon} sx={{ textTransform: 'none' }} data-act="ask-icon">{t('Ask an AI to draw one…')}</Button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden onChange={(e) => { pickImage(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <div className="mdp-ai-row" style={{ gap: 10, marginTop: 8, alignItems: 'center' }}>
          <TextField size="small" type="number" label={p.kind === 'audience' ? t('Target satisfaction') : t('Target comfort')} value={draft.target} placeholder="80"
            onChange={(e) => set({ target: e.target.value })} sx={{ ...fieldSx, width: 150 }} inputProps={{ min: 0, max: 100, 'data-field': 'target' }}
            helperText={t('to exceed · default 80')} />
          <FormControlLabel sx={{ '& .MuiFormControlLabel-label': { fontSize: 12.5 } }}
            control={<Checkbox size="small" checked={draft.primary} onChange={(e) => set({ primary: e.target.checked })} />}
            label={p.kind === 'audience' ? t('In a deck\'s default audience') : t('A deck\'s default presenter')} />
        </div>
        <ScaleBox persona={p} body={draft.body} onAdd={(section) => set({ body: withSection(draft.body, section) })} />
        <div className="mdp-ai-section-title" style={{ marginTop: 10 }}>{t('Who they are (Markdown)')}</div>
        <TextField multiline minRows={10} maxRows={30} fullWidth size="small" value={draft.body} onChange={(e) => set({ body: e.target.value })}
          sx={{ ...fieldSx, '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.8rem', fontFamily: 'var(--app-font-mono, monospace)', lineHeight: 1.5 } }} inputProps={{ 'data-field': 'body' }} />
      </fieldset>
      <div className="mdp-ai-row" style={{ marginTop: 8, gap: 6, flexWrap: 'wrap' }}>
        <Button size="small" variant="contained" disabled={!dirty || busy || legacy} onClick={() => void save()} sx={{ textTransform: 'none' }} data-act="save">{busy ? t('Saving…') : t('Save')}</Button>
        <Button size="small" disabled={!dirty || busy} onClick={() => setDraft(draftOf(p))} sx={{ textTransform: 'none' }}>{t('Revert')}</Button>
        <div style={{ flex: 1 }} />
        {p.configDir !== nearest && !legacy && (
          <Tooltip title={t('A copy in {nearest} replaces this one for the decks beneath it', { nearest })}>
            <Button size="small" onClick={() => void copyHere()} sx={{ textTransform: 'none' }}>{t('Copy to {folder}', { folder: folderOf(nearest) })}</Button>
          </Tooltip>
        )}
        <Button size="small" onClick={() => ai?.openFile(path)} sx={{ textTransform: 'none' }}>{t('Open file')}</Button>
        <Button size="small" color="error" disabled={busy} onClick={() => void remove()} sx={{ textTransform: 'none' }} data-act="delete">{t('Delete')}</Button>
      </div>
    </div>
  );
};

/** A section appended to a persona's text, a blank line before it. */
const withSection = (body: string, section: string) => `${body.replace(/\s+$/, '')}\n\n${section.replace(/\s+$/, '')}\n`;

/** The scales a check judges this persona on (app/personaScales.cjs): its own — a section
 *  「## 満足度の尺度」 (presenter 「## 話しやすさの尺度」, 「## 習熟度の尺度」) in its text —, else
 *  MDP's default, which one button writes into the text to be made the persona's own. As
 *  the file is saved: a scale edited in the text shows here after Save. */
const ScaleBox: React.FC<{ persona: Persona; body: string; onAdd: (section: string) => void }> = ({ persona, body, onAdd }) => {
  useLang();
  const info = persona.scaleInfo || [];
  if (!info.length) return null;
  return (
    <div className="mdp-persona-scales" data-scales>
      <div className="mdp-ai-section-title" style={{ marginTop: 10 }}>{t('Scale')}</div>
      <div className="mdp-ai-hint">{persona.kind === 'audience'
        ? t('What the numbers of a check mean for this persona; the target above is on this scale.')
        : t('What the numbers of a check mean for this presenter; the target above is a comfort on this scale.')}</div>
      {info.map((s) => {
        const written = body.includes(`## ${s.heading}`);
        return (
          <div key={s.measure} className="mdp-persona-scale" data-measure={s.measure} data-own={s.own ? '1' : '0'}>
            <div className="mdp-persona-scale-head">
              <span className="mdp-persona-scale-name">{t(MEASURE_LABEL[s.measure])}</span>
              <span className="mdp-ai-chip">{s.own ? t('this persona\'s') : t('MDP\'s default')}</span>
              {!s.own && s.section && (
                written
                  ? <span className="mdp-ai-hint">{t('In the text — save to use it')}</span>
                  : (
                    <Tooltip title={t('Writes this scale into the text below as a section of its own, to be adjusted for this persona and saved')}>
                      <Button size="small" onClick={() => onAdd(s.section!)} sx={{ textTransform: 'none', py: 0 }} data-act="add-scale">{t('Make it this persona\'s')}</Button>
                    </Tooltip>
                  )
              )}
            </div>
            <ul className="mdp-persona-scale-anchors">
              {s.anchors.map((a) => <li key={a.value}><b>{a.value}</b> {a.words}</li>)}
            </ul>
          </div>
        );
      })}
    </div>
  );
};

const Back: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  useLang();
  return (
    <button type="button" className="mdp-ai-link mdp-persona-back" onClick={onBack} data-act="back"><ArrowBackIcon sx={{ fontSize: 14, verticalAlign: '-2px' }} /> {t('Personas')}</button>
  );
};

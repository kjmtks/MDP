import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Autocomplete, Button, Checkbox, CircularProgress, FormControlLabel, IconButton, MenuItem, TextField, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { apiClient } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { announceAiChange } from '../aiEvents';
import { requestAiJob } from '../jobs/aiJobRequest';
import { PersonaAvatar } from './PersonaAvatar';
import { usePersonaLibraries, usePersonaList } from './usePersonas';
import type { Persona, PersonaKind, PersonaList, PersonaSource, PlanSetResult, ScaleMeasure } from './personaTypes';
import type { FileNode } from '../../../types';
import { readOnlyWhy } from '../story/storyText';
import './personas.css';
import { N_, t, tc, tRich, translate, useLang } from '../../../i18n';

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
const folderOf = (cdir: string | undefined) => (cdir || '').replace(/\/?\.mdp$/, '') || t('(workspace)');
const PERSONA_FILE_RE = /\.persona\.md$/i;

/** Where a persona comes from, in words: the deck's @personas entry, or its folder. */
const originOf = (x: Persona) => (x.from === 'deck' ? t('this deck: {entry}', { entry: x.source || '' }) : folderOf(x.configDir));

/** The workspace's persona files and the folders that hold them, as far as the file tree has
 *  them (a folder behind a link is listed once it was opened), and its git links (a persona
 *  library in a repository) — what the deck's @personas may name. Folders end in "/". */
function personaCandidates(tree: FileNode[]): string[] {
  const out = new Set<string>();
  const walk = (nodes: FileNode[] | undefined) => {
    for (const n of nodes || []) {
      if (n.type === 'file' && PERSONA_FILE_RE.test(n.name)) {
        out.add(n.path);
        const dir = n.path.split('/').slice(0, -1).join('/');
        if (dir) out.add(`${dir}/`);
      } else if (n.type === 'directory') {
        if (n.linkType === 'git') out.add(`${n.path}/`);
        walk(n.children);
      }
    }
  };
  walk(tree);
  return [...out].sort();
}
const hasJapanese = (s: string) => /[぀-ヿ一-鿿]/.test(s);

/** The Personas panel: the audience personas (who the decks are for) and presenter
 *  personas (who gives them) the previewed deck can use — persona files (`<name>.persona.md`,
 *  anywhere; a git repository's through a git link, read only) its meta page names with
 *  `@personas`, and the folders' `.mdp` (personas/, the older folders); the deck's own replace
 *  a folder's of the same name, a nearer `.mdp`'s a parent's (app/personas.cjs). A row opens
 *  its editor: kind, shown name, one-line summary, colour, icon, the target a deck should
 *  exceed for them, whether it is in a deck's default, and its text. `focus` = a persona
 *  another screen asked to show. */
export const PersonasSection: React.FC<{ focus?: { kind: PersonaKind; name: string } | null }> = ({ focus }) => {
  useLang();
  const ai = usePreview().aiSupport;
  const chain = ai?.scopeDirs || [];
  const deck = ai?.deckPath || null;
  const { list, error, version } = usePersonaList(chain, deck, ai?.deckText);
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
  // grouped by where they come from: the deck's own (in the order its @personas names them),
  // then the folders' .mdp, the nearest first
  const groupRank = (x: Persona) => {
    if (x.from === 'deck') return (list?.sources || []).findIndex((s) => s.entry === x.source);
    const i = chain.indexOf(x.configDir || '');
    return 1000 + (chain.length - i);
  };
  const items = list ? [...list[kind]].sort((a, b) => groupRank(a) - groupRank(b)) : [];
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
        {' '}{deck
          ? tRich('From the persona files this deck names (<0>@personas</0>) and from {chain} — the deck\'s own replace a folder\'s of the same name, a nearer <1>.mdp</1>\'s a parent\'s.', { 0: <code />, 1: <code /> }, { chain: chain.join(' → ') })
          : tRich('From {chain} — a nearer <0>.mdp</0>\'s persona replaces one of the same name.', { 0: <code /> }, { chain: chain.join(' → ') })}
      </div>
      {error && <div className="mdp-ai-hint" style={{ color: 'var(--app-danger, #d32f2f)' }}>{error}</div>}
      {!list && !error && <CircularProgress size={16} />}
      {list && deck && <SourcesBox deck={deck} list={list} />}
      {list && (list.oldFolders || []).length > 0 && <OldFoldersNotice list={list} />}
      {list && !items.length && (
        <div className="mdp-ai-muted" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
          {kind === 'audience'
            ? tRich('No audience personas yet. <0>Make one</0>, or ask an AI (MCP <1>write_persona</1>).', noneEls)
            : tRich('No presenter personas yet. <0>Make one</0>, or ask an AI (MCP <1>write_persona</1>).', noneEls)}
        </div>
      )}
      <div className="mdp-persona-list">
        {items.map((x, i) => (
          <React.Fragment key={x.path}>
          {(i === 0 || originOf(items[i - 1]) !== originOf(x)) && (
            <div className="mdp-persona-group" data-group={x.from === 'deck' ? 'deck' : 'folder'}>
              {x.from === 'deck' ? t('This deck names: {entry}', { entry: x.source || '' }) : t('Folder {folder}', { folder: folderOf(x.configDir) })}
            </div>
          )}
          <button type="button" className="mdp-persona-row" onClick={() => setOpenPath(x.path)} data-persona={x.name}>
            <PersonaAvatar persona={x} size={34} version={version} />
            <span className="mdp-persona-row-text">
              <span className="mdp-persona-row-name">
                {x.title}
                {defaults.has(x.name.toLowerCase()) && <span className="mdp-ai-chip" title={kind === 'audience' ? t('In a deck\'s default audience') : t('A deck\'s default presenter')}>{t('default')}</span>}
                {x.readOnly && <Tooltip title={t('Read only here: {why}', { why: readOnlyWhy(x.readOnly) })}><LockOutlinedIcon className="mdp-persona-lock" sx={{ fontSize: 14 }} data-chip="read-only" /></Tooltip>}
                {x.legacy && <span className="mdp-ai-chip" title={t('In the old audience/ folder')}>{t('old folder')}</span>}
                {!x.legacy && x.layout === 'folder' && <span className="mdp-ai-chip" data-chip="older-folder" title={t('In an older folder of its .mdp (audience-persona/, presenter-persona/) — "Copy to .mdp/personas/" makes it a persona file')}>{t('older folder')}</span>}
                {x.oldCopy && <span className="mdp-ai-chip warn" data-chip="old-copy" title={x.oldCopy.note}>{t('old copy changed')}</span>}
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
                  x.from === 'deck' ? x.path : folderOf(x.configDir),
                  x.overrides ? t('replaces {folder}\'s', { folder: x.overrides === 'deck' ? t('the deck') : folderOf(x.overrides) }) : '',
                  t('target {n}', { n: x.target ?? 80 }),
                ].filter(Boolean).join(' · ')}
              </span>
            </span>
          </button>
          </React.Fragment>
        ))}
      </div>
      {creating && list && (
        <NewPersona kind={kind} list={list} chain={chain} onClose={() => setCreating(false)} onMade={(path) => { setCreating(false); setOpenPath(path); }} />
      )}
    </div>
  );
};

/** Personas in the older folders of their `.mdp` (audience-persona/, presenter-persona/,
 *  audience/): one button copies them into `.mdp/personas/` as persona files. */
const OldFoldersNotice: React.FC<{ list: PersonaList }> = ({ list }) => {
  useLang();
  const [busy, setBusy] = useState(false);
  const old = list.oldFolders || [];
  const dirs = [...new Set(old.map((l) => l.configDir))];
  const run = async () => {
    setBusy(true);
    try {
      const paths: string[] = [];
      for (const cdir of dirs) {
        const r = await apiClient.aiCompute<{ copied: { to: string }[] }>({ area: 'personas', op: 'migrate', cdir });
        paths.push(...r.copied.map((c) => c.to));
      }
      announceAiChange(paths);
      notify(t('Copied {n} persona(s) to .mdp/personas/ as persona files. The old files stay for older MDP versions.', { n: paths.length }));
    } catch (e) { reportError(t('Could not copy the personas.'), { detail: e }); } finally { setBusy(false); }
  };
  return (
    <div className="mdp-ai-card" style={{ marginBottom: 8, fontSize: 12.5, lineHeight: 1.55 }} data-notice="older-folders">
      {tRich('{n} persona(s) are in the older folders of {dirs} (<0>audience-persona/</0>, <1>presenter-persona/</1>, <2>audience/</2>). Copy them to <3>.mdp/personas/</3> as persona files (<4>name.persona.md</4>, each saying its kind) — the old files are kept for an older MDP.', { 0: <code />, 1: <code />, 2: <code />, 3: <code />, 4: <code /> }, { n: old.length, dirs: dirs.join(', ') })}
      <div style={{ marginTop: 6 }}>
        <Button size="small" variant="outlined" disabled={busy} onClick={() => void run()} sx={{ textTransform: 'none' }} data-act="migrate">
          {busy ? t('Copying…') : t('Copy to .mdp/personas/')}
        </Button>
      </div>
    </div>
  );
};

/** The deck's own personas: the persona files and folders its meta page names with
 *  `<!-- @personas … -->` (app/personas.cjs) — each entry with what it brought. Add one (a file
 *  or a folder; a git link is a folder too), or take one away: one change of the deck in the
 *  editor (Ctrl+Z takes it back). The persona LIBRARIES the deck's folders can see — git links at
 *  the workspace root, in a `.mdp` of its chain or beside one (2026-12-25) — are offered with a
 *  tick per folder and per persona (`LibraryPicker`). */
const SourcesBox: React.FC<{ deck: string; list: PersonaList }> = ({ deck, list }) => {
  useLang();
  const ai = usePreview().aiSupport;
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [value, setValue] = useState('');
  const tree = ai?.fileTree;
  const candidates = useMemo(() => personaCandidates(tree || []), [tree]);
  const sources = list.sources || [];
  // what the deck's @personas itself gets wrong (an entry not found, two personas of one name)
  const problems = (list.problems || []).filter((x) => !x.slide && /^@personas\b/.test(x.message)).map((x) => x.message);
  const change = async (req: { add?: { path: string; folder: boolean }[]; remove?: string[] }) => {
    const text = ai?.deckText();
    if (text == null) { notify(t('Open the deck in the editor to change its personas.')); return false; }
    try {
      const r = await apiClient.aiCompute<PlanSetResult>({ area: 'plan', op: 'sources', deck, text, ...req });
      if (!r.changed || !r.edit) return true;
      if (!ai?.applyDeckEdit(text, r.edit)) { notify(t('The deck changed meanwhile — try again.')); return false; }
      return true;
    } catch (e) { reportError(t('Could not change the deck\'s personas.'), { detail: e }); return false; }
  };
  const add = async () => {
    const v = value.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!v) return;
    const folder = !PERSONA_FILE_RE.test(v);
    if (/\.md$/i.test(v) && folder) { notify(t('A persona file is named <name>.persona.md — or give a folder of them.')); return; }
    if (await change({ add: [{ path: v.replace(/\/+$/, ''), folder }] })) { setValue(''); setAdding(false); }
  };
  const actions = (
    <span className="mdp-ai-row" style={{ gap: 10, flexWrap: 'wrap' }}>
      <button type="button" className="mdp-ai-link" onClick={() => setPicking((x) => !x)} data-act="pick-library" aria-expanded={picking}>
        {picking ? t('Hide the persona libraries') : t('Choose from the persona libraries…')}
      </button>
      {!adding && <button type="button" className="mdp-ai-link" onClick={() => setAdding(true)} data-act="add-source">{t('Add a persona file or folder…')}</button>}
    </span>
  );
  const adder = adding && (
    <div className="mdp-ai-row" style={{ gap: 6, marginTop: 6, alignItems: 'flex-start' }}>
      <Autocomplete freeSolo size="small" options={candidates} inputValue={value} onInputChange={(_, v) => setValue(v)} sx={{ flex: 1 }}
        renderInput={(params) => (
          <TextField {...params} label={t('A persona file or a folder of them')} placeholder="../聴衆/" sx={fieldSx}
            helperText={t('A workspace path (a folder ends in /; a git link is a folder). Written from the deck\'s folder.')}
            inputProps={{ ...params.inputProps, 'data-field': 'source' }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void add(); } }} />
        )} />
      <Button size="small" variant="contained" disabled={!value.trim()} onClick={() => void add()} sx={{ textTransform: 'none', mt: 0.3 }} data-act="add-source-ok">{t('Add')}</Button>
      <Button size="small" onClick={() => { setAdding(false); setValue(''); }} sx={{ textTransform: 'none', mt: 0.3 }}>{t('Cancel')}</Button>
    </div>
  );
  // The picker keeps its place in the tree whether or not the deck names anything yet: the first
  // folder ticked must not remount it (its list would be read again and its open folders closed).
  return (
    <div className={sources.length ? 'mdp-ai-card mdp-persona-sources' : 'mdp-persona-sources empty'} data-sources={sources.length}>
      {!sources.length ? (
        <>
          <span className="mdp-ai-hint">{tRich('This deck names no persona files (<0>@personas</0>).', { 0: <code /> })}</span>
          {' '}{actions}
        </>
      ) : (
        <>
        <div className="mdp-ai-section-title">{tRich('This deck\'s personas (<0>@personas</0>)', { 0: <code /> })}</div>
        {sources.map((s) => (
          <div key={s.entry} className={`mdp-persona-source${s.problem ? ' bad' : ''}`} data-source={s.entry}>
            <div className="mdp-persona-source-head">
              <code className="mdp-persona-source-entry">{s.entry}</code>
              {s.readOnly && <Tooltip title={t('Read only here: {why}', { why: readOnlyWhy(s.readOnly) })}><LockOutlinedIcon sx={{ fontSize: 13 }} className="mdp-persona-lock" /></Tooltip>}
              <div style={{ flex: 1 }} />
              <Tooltip title={t('Take it out of the deck\'s @personas (the files stay)')}>
                <IconButton size="small" onClick={() => void change({ remove: [s.entry] })} aria-label={t('Take {entry} out', { entry: s.entry })} data-act="remove-source"><CloseIcon sx={{ fontSize: 14 }} /></IconButton>
              </Tooltip>
            </div>
            <div className="mdp-ai-hint mdp-persona-source-names">
              {s.problem ? s.problem : (s.personas || []).map((x) => x.name).join(tc('list separator', ', ')) || t('none')}
            </div>
          </div>
        ))}
        {problems.map((m) => <div key={m} className="mdp-ai-hint mdp-persona-source-problem" data-part="sources-problem">⚠ {m}</div>)}
        <div style={{ marginTop: 4 }}>{actions}</div>
        </>
      )}
      {adder}
      {picking && <LibraryPicker chain={list.chain} sources={sources} change={change} />}
    </div>
  );
};

/** The persona libraries (git links — a KJPortal project's persona library, a repository of
 *  persona files) the deck's folders can see, each folder and each persona with a tick: a
 *  folder ticked = the folder entry (every persona in it, those added later too), a persona
 *  ticked = its file. A persona inside a ticked folder comes with it. A name two ticked entries
 *  both bring is marked: the first entry's counts. */
const LibraryPicker: React.FC<{
  chain: string[];
  sources: PersonaSource[];
  change: (req: { add?: { path: string; folder: boolean }[]; remove?: string[] }) => Promise<boolean>;
}> = ({ chain, sources, change }) => {
  useLang();
  const { libraries, error } = usePersonaLibraries(chain, true);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const entryAt = (path: string) => sources.find((s) => s.path === path) || null;
  // a persona of a name two of the deck's entries bring: the one used (`first`) and the one not
  const twiceOf = new Map<string, 'used' | 'unused'>();
  for (const s of sources) for (const x of s.shadowed || []) { twiceOf.set(x.path, 'unused'); if (!twiceOf.has(x.first)) twiceOf.set(x.first, 'used'); }
  const toggle = async (path: string, folder: boolean, on: boolean, inside: string[] = []) => {
    if (busy) return;
    setBusy(true);
    try {
      if (on) {
        // a folder ticked takes the place of its personas' own entries (they come with it)
        const covered = folder ? sources.filter((s) => s.type === 'file' && s.path != null && inside.includes(s.path)).map((s) => s.entry) : [];
        await change({ add: [{ path, folder }], ...(covered.length ? { remove: covered } : {}) });
      } else {
        const s = entryAt(path);
        if (s) await change({ remove: [s.entry] });
      }
    } finally { setBusy(false); }
  };
  if (!libraries) return <div className="mdp-persona-libs" data-part="persona-libraries"><CircularProgress size={14} /></div>;
  const usable = libraries.filter((l) => l.folders && l.folders.length);
  return (
    <div className="mdp-persona-libs" data-part="persona-libraries">
      {error && <div className="mdp-ai-hint" style={{ color: 'var(--app-danger, #d32f2f)' }}>{error}</div>}
      {!usable.length && !libraries.some((l) => l.error) && (
        <div className="mdp-ai-hint">
          {tRich('No persona library here. A git link (<0>name.mdpgitrepos</0>) to a repository of persona files — a KJPortal project\'s persona library — at the workspace root or in a <1>.mdp</1> is offered here.', { 0: <code />, 1: <code /> })}
        </div>
      )}
      {libraries.filter((l) => l.error).map((l) => (
        <div key={l.link} className="mdp-ai-hint" style={{ color: 'var(--app-warning, #b26a00)' }} data-library={l.link}>
          {t('{name}: cannot be read now — {error}', { name: l.name, error: l.error || '' })}
        </div>
      ))}
      {usable.map((l) => (
        <div key={l.link} className="mdp-persona-lib" data-library={l.link}>
          <div className="mdp-persona-lib-head">
            <LockOutlinedIcon sx={{ fontSize: 13 }} className="mdp-persona-lock" />
            <span className="mdp-persona-lib-name" title={l.link}>{l.name}</span>
            <span className="mdp-ai-muted mdp-persona-lib-place" title={l.link}>{l.place ? l.link : t('the workspace root')}</span>
            <div style={{ flex: 1 }} />
            {l.web && <a className="mdp-ai-link" href={l.web} target="_blank" rel="noopener noreferrer">{t('Open on the web')}</a>}
          </div>
          {(l.folders || []).map((f) => {
            const folderEntry = entryAt(f.path);
            const shown = open.has(f.path);
            const label = f.rel || t('(the repository\'s root)');
            const inside = f.personas.map((x) => x.path);
            const audience = f.personas.filter((x) => x.kind === 'audience').length;
            const presenter = f.personas.length - audience;
            return (
              <div key={f.path} className="mdp-persona-lib-folder" data-folder={f.rel}>
                <div className="mdp-persona-lib-row">
                  <Checkbox size="small" sx={{ p: 0.25 }} checked={!!folderEntry} disabled={busy}
                    onChange={(e) => void toggle(f.path, true, e.target.checked, inside)}
                    inputProps={{ 'aria-label': t('Use the folder {folder}', { folder: label }), ...({ 'data-act': 'pick-folder' } as Record<string, string>) }} />
                  <button type="button" className="mdp-persona-lib-toggle" onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n; })} aria-expanded={shown} data-act="open-folder">
                    <span aria-hidden>{shown ? '▾' : '▸'}</span> <span className="mdp-persona-lib-folder-name">{label}</span>
                  </button>
                  <span className="mdp-ai-muted">
                    {[audience ? t('{n} audience', { n: audience }) : '', presenter ? t('{n} presenter', { n: presenter }) : ''].filter(Boolean).join(' · ')}
                  </span>
                </div>
                {shown && f.personas.map((x) => {
                  const fileEntry = entryAt(x.path);
                  const viaFolder = !!folderEntry;
                  const twice = twiceOf.get(x.path);
                  return (
                    <div key={x.path} className="mdp-persona-lib-persona" data-persona={x.name}>
                      <Tooltip title={viaFolder ? t('Comes with the folder') : ''}>
                        <span>
                          <Checkbox size="small" sx={{ p: 0.25 }} checked={viaFolder || !!fileEntry} disabled={busy || viaFolder}
                            onChange={(e) => void toggle(x.path, false, e.target.checked)}
                            inputProps={{ 'aria-label': t('Use {name}', { name: x.title || x.name }), ...({ 'data-act': 'pick-persona' } as Record<string, string>) }} />
                        </span>
                      </Tooltip>
                      <PersonaAvatar persona={x} size={20} />
                      <span className="mdp-persona-lib-persona-text">
                        <span className="mdp-persona-lib-persona-name">
                          {x.title || x.name}
                          <span className="mdp-ai-chip">{t(KIND_LABEL[x.kind])}</span>
                          {x.primary && <span className="mdp-ai-chip" title={t('In a deck\'s default when the deck names it')}>{t('primary')}</span>}
                          {twice && (
                            <span className="mdp-ai-chip warn" data-chip="twice" data-used={twice}
                              title={twice === 'used' ? t('Two of the deck\'s entries bring a persona of this name — this one counts (the first).') : t('Two of the deck\'s entries bring a persona of this name — this one is not used (the first counts).')}>
                              {twice === 'used' ? t('twice · used') : t('twice · not used')}
                            </span>
                          )}
                        </span>
                        <span className="mdp-ai-hint">{x.summary || ''}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })}
          {l.truncated && <div className="mdp-ai-hint">{t('Only the first part of this library is listed.')}</div>}
        </div>
      ))}
    </div>
  );
};

const NewPersona: React.FC<{ kind: PersonaKind; list: PersonaList; chain: string[]; onClose: () => void; onMade: (path: string) => void }> = ({ kind, list, chain, onClose, onMade }) => {
  // a persona file: in a folder the deck's @personas names (one that can be written), else
  // in .mdp/personas/ of the nearest .mdp where personas of this kind live, else the nearest
  useLang();
  const deckFolders = (list.sources || []).filter((x) => x.type === 'folder' && x.path != null && !x.readOnly && !x.problem).map((x) => x.path as string);
  const mdpHome = [...chain].reverse().find((c) => list[kind].some((x) => x.configDir === c && x.from !== 'deck')) || chain[chain.length - 1];
  const places = [...new Set([...deckFolders, ...[...chain].reverse().map((c) => `${c}/personas`)])];
  const home = deckFolders[0] ?? `${mdpHome}/personas`;
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [place, setPlace] = useState(home);
  const [primary, setPrimary] = useState(false);
  const [busy, setBusy] = useState(false);
  const bad = name && !NAME_RE.test(name);
  const make = async () => {
    setBusy(true);
    try {
      const p = await apiClient.aiCompute<Persona>({ area: 'personas', op: 'create', kind, name, place, summary, primary });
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
      <TextField select size="small" fullWidth label={t('In')} value={place} onChange={(e) => setPlace(e.target.value)} sx={{ ...fieldSx, mt: 1 }}
        helperText={t('As {file}', { file: `${name || (kind === 'audience' ? '香川太郎' : '兒島')}.persona.md` })} inputProps={{ 'data-field': 'place' }}>
        {places.map((c) => <MenuItem key={c} value={c} sx={{ fontSize: 12.5 }}>{deckFolders.includes(c) ? t('{folder} (this deck\'s @personas)', { folder: c || t('(workspace)') }) : c}</MenuItem>)}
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

interface Draft { kind: PersonaKind; title: string; summary: string; color: string; target: string; primary: boolean; body: string }
const draftOf = (p: Persona): Draft => ({ kind: p.kind, title: p.title === p.name ? '' : p.title, summary: p.summary, color: p.color, target: p.target == null ? '' : String(p.target), primary: p.primary, body: p.body });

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
        fields: { ...(p.layout === 'file' ? { kind: draft.kind } : {}), name: draft.title.trim() || null, summary: draft.summary.trim() || null, color: draft.color, target: t === '' ? null : Number(t), primary: draft.primary },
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
  const readOnly = !!p.readOnly;
  const locked = legacy || readOnly;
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
      {legacy && <div className="mdp-ai-card" style={{ fontSize: 12.5, margin: '6px 0' }}>{tRich('In the old <0>audience/</0> folder — copy it to <1>.mdp/personas/</1> (the Personas list) to edit it here.', { 0: <code />, 1: <code /> })}</div>}
      {readOnly && (
        <div className="mdp-ai-card mdp-persona-readonly" style={{ fontSize: 12.5, margin: '6px 0', lineHeight: 1.55 }} data-notice="read-only">
          <LockOutlinedIcon sx={{ fontSize: 14, verticalAlign: '-2px', mr: 0.5 }} />
          {t('Read only here: {why}.', { why: readOnlyWhy(p.readOnly || '') })} {t('To change it, edit a clone of the repository and push it — or copy it into this workspace and change the copy.')}
          {p.web && <> {' '}<a href={p.web} target="_blank" rel="noopener noreferrer" className="mdp-ai-link" data-act="web">{t('Open on the web')}</a></>}
        </div>
      )}
      {p.oldCopy && <div className="mdp-ai-hint" style={{ color: 'var(--app-warning, #b26a00)' }} data-notice="old-copy">{p.oldCopy.note}</div>}
      {p.problem && <div className="mdp-ai-hint" style={{ color: 'var(--app-warning, #b26a00)' }}>{p.problem}</div>}
      {p.incomplete && p.incomplete.length > 0 && (
        <div className="mdp-ai-card mdp-persona-incomplete" style={{ fontSize: 12.5, margin: '6px 0' }}>
          {t('Sections still to fill: {sections}. Until they are written, a check knows this persona mostly by what they cannot do.', { sections: p.incomplete.map((s) => s.section).join(', ') })}
        </div>
      )}
      <fieldset disabled={locked || busy} className="mdp-persona-fields">
        {p.layout === 'file' && (
          <TextField select size="small" fullWidth label={t('Kind')} value={draft.kind} onChange={(e) => set({ kind: e.target.value as PersonaKind })} sx={{ ...fieldSx, mt: 1 }}
            helperText={t('A persona file says its kind (kind:)')} inputProps={{ 'data-field': 'kind' }}>
            <MenuItem value="audience" sx={{ fontSize: 12.5 }}>{t('Audience — who a deck is for')}</MenuItem>
            <MenuItem value="presenter" sx={{ fontSize: 12.5 }}>{t('Presenter — who gives it')}</MenuItem>
          </TextField>
        )}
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
        <Button size="small" variant="contained" disabled={!dirty || busy || locked} onClick={() => void save()} sx={{ textTransform: 'none' }} data-act="save">{busy ? t('Saving…') : t('Save')}</Button>
        <Button size="small" disabled={!dirty || busy} onClick={() => setDraft(draftOf(p))} sx={{ textTransform: 'none' }}>{t('Revert')}</Button>
        <div style={{ flex: 1 }} />
        {(p.configDir !== nearest || readOnly) && !legacy && (
          <Tooltip title={p.from === 'deck' || !p.configDir
            ? t('A copy in {nearest}/personas/ to change; this deck still uses the file its @personas names until that is changed', { nearest })
            : t('A copy in {nearest} replaces this one for the decks beneath it', { nearest })}>
            <Button size="small" onClick={() => void copyHere()} sx={{ textTransform: 'none' }} data-act="copy-here">{t('Copy to {folder}', { folder: folderOf(nearest) })}</Button>
          </Tooltip>
        )}
        <Button size="small" onClick={() => ai?.openFile(path)} sx={{ textTransform: 'none' }}>{t('Open file')}</Button>
        <Button size="small" color="error" disabled={busy || readOnly} onClick={() => void remove()} sx={{ textTransform: 'none' }} data-act="delete">{t('Delete')}</Button>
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

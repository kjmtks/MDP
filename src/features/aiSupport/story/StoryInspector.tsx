import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, MenuItem, Select, TextField, Tooltip } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { RichText } from '../../review/RichText';
import { apiClient } from '../../../api/apiClient';
import type {
  KgApplyResult, KgOp, MapEdge, MapNode, StoryApplyResult, StoryBeat, StoryBranch, StoryEntry, StoryFinding, StoryOp, StorySel, StoryView, StoryViewResult,
} from './storyTypes';
import { BEAT_FIELDS, fieldOf, kindColor } from './storyTypes';
import { FIELD_NAMES, QUICK_KINDS, QUICK_NODE_KINDS, beatName, entryRaw, findingText, pageLabel, pagesLabel, parseSidePath } from './storyText';
import { storyFieldSx as sx, storyMenuPaper, storySelectSx as selectSx } from './storyStyles';
import { SlidePicture } from './SlidePicture';
import { t, tRich, useLang } from '../../../i18n';

export interface StoryInspectorProps {
  res: StoryViewResult;
  view: StoryView;
  sel: StorySel;
  /** The preview's slide (1-based) and its beat. */
  currentSlide: number | null;
  currentBeat: string | null;
  busy: boolean;
  apply(ops: StoryOp[], label: string): Promise<StoryApplyResult | null>;
  applyKg(path: string, ops: KgOp[], label: string, opts?: { create?: boolean; graphLabel?: string; lang?: string }): Promise<KgApplyResult | null>;
  onSelect(sel: StorySel): void;
  onGoto(slide: number): void;
  /** These map nodes in sight. */
  onShow(keys: string[]): void;
  onFinding(f: StoryFinding): void;
  onOpenFile(path: string): void;
  /** Every knowledge graph of the workspace (paths) — to attach one. */
  kgFiles: string[];
  /** Changes when a beat or a node was just made: its title is put in edit. */
  titleFocus: number;
  /** The panel is narrow: the analysis is listed here (there is no list under the map). */
  narrow?: boolean;
}

/** The last "put the title in edit" request carried out — an inspector made again later
 *  must not take the focus again. */
let focusedToken = 0;
const menuProps = { slotProps: { paper: { sx: { ...storyMenuPaper.sx, maxHeight: 320 } } } };
const baseName = (p: string) => p.split('/').pop() || p;
type KgEdge = Extract<MapEdge, { type: 'kg' }>;

/** A text written when it loses the focus. One line: Enter writes. `lines`: Enter is a
 *  new line, Ctrl+Enter writes. Esc puts the value back. */
const FieldEdit: React.FC<{ value: string; onCommit(v: string): void; multiline?: boolean; lines?: boolean; placeholder?: string; autoFocusToken?: number; label?: string; minRows?: number; disabled?: boolean }> = ({ value, onCommit, multiline = true, lines = false, placeholder, autoFocusToken, label, minRows = 1, disabled }) => {
  const [v, setV] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setV(value); }
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!autoFocusToken || autoFocusToken <= focusedToken) return;
    const el = ref.current;
    if (el) { focusedToken = autoFocusToken; el.focus(); el.select?.(); }
  }, [autoFocusToken]);
  const norm = (s: string) => (lines ? s.replace(/\s+$/, '') : s.replace(/\s*\n\s*/g, ' ').trim());
  const commit = () => { if (norm(v) !== norm(value)) onCommit(norm(v)); };
  return (
    <TextField
      inputRef={ref} size="small" fullWidth multiline={multiline || lines} minRows={minRows} maxRows={lines ? 14 : 6} value={v} placeholder={placeholder} disabled={disabled}
      inputProps={{ 'aria-label': label }}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && (lines ? (e.ctrlKey || e.metaKey) : !e.shiftKey)) { e.preventDefault(); (e.target as HTMLElement).blur(); }
        if (e.key === 'Escape') { setV(value); setTimeout(() => (e.target as HTMLElement).blur(), 0); }
        e.stopPropagation();
      }}
      sx={sx}
    />
  );
};

/** An input that adds an entry — `#id` of a graph's node (offered as you type) or the
 *  deck's own words. */
const EntryAdder: React.FC<{ view: StoryView; placeholder: string; onAdd(entry: string): void; disabled?: boolean; listId: string }> = ({ view, placeholder, onAdd, disabled, listId }) => {
  useLang();
  const [v, setV] = useState('');
  const options = useMemo(() => view.map.nodes.filter((n) => n.ref && !n.missing), [view]);
  const add = () => {
    const s = v.trim();
    if (!s) return;
    // a node's name typed without its # is the node
    const byLabel = !s.startsWith('#') ? options.find((n) => n.label === s) : null;
    onAdd(byLabel ? `#${byLabel.ref}` : s);
    setV('');
  };
  return (
    <div className="mdp-story-adder">
      <input
        list={listId} value={v} placeholder={placeholder} disabled={disabled} aria-label={placeholder}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } if (e.key === 'Escape') setV(''); e.stopPropagation(); }}
      />
      <datalist id={listId}>
        {options.map((n) => <option key={n.key} value={`#${n.ref}`}>{n.label}</option>)}
      </datalist>
      <button type="button" className="mdp-ai-link" disabled={disabled || !v.trim()} onClick={add}>{t('Add')}</button>
    </div>
  );
};

/** Entries as chips: a click selects the node on the map, × takes it out. */
const EntryChips: React.FC<{ entries: StoryEntry[]; onPick(key: string): void; onRemove?(e: StoryEntry): void; disabled?: boolean }> = ({ entries, onPick, onRemove, disabled }) => {
  useLang();
  if (!entries.length) return <div className="mdp-ai-muted">{t('(none)')}</div>;
  return (
    <div className="mdp-story-chips">
      {entries.map((e, i) => {
        const cls = e.malformed || (e.ref && !e.known) ? 'bad' : !e.ref ? 'local' : '';
        const title = e.malformed
          ? t('Not an id: letters, digits, _ . - only')
          : e.ref && !e.known
            ? t('No knowledge graph of the deck has #{id}', { id: e.ref })
            : !e.ref ? t('The deck\'s own words (in no knowledge graph)') : `#${e.ref}${e.kg ? ` · ${baseName(e.kg)}` : ''}`;
        return (
          <span key={`${e.key}-${i}`} className={`mdp-story-chip ${cls}`} title={title}>
            <button type="button" className="go" onClick={() => onPick(e.key)}>{e.label || e.name || e.raw}{e.note ? <span className="note">（{e.note}）</span> : null}</button>
            {onRemove && <button type="button" disabled={disabled} onClick={() => onRemove(e)} aria-label={t('Remove')}>×</button>}
          </span>
        );
      })}
    </div>
  );
};

const SlidePics: React.FC<{ slides: number[]; view: StoryView; currentSlide: number | null; onGoto(s: number): void }> = ({ slides, view, currentSlide, onGoto }) => {
  useLang();
  if (!slides.length) return null;
  return (
    <div className="mdp-story-pics">
      {slides.slice(0, 4).map((s) => (
        <button key={s} type="button" className={`mdp-story-picbtn${s === currentSlide ? ' cur' : ''}`} onClick={() => onGoto(s)} title={t('Show it in the preview')}>
          <SlidePicture slide={s} width={240} />
          <span className="mdp-story-picbtn-cap">{pageLabel(view, s)} — {view.slides[s - 1]?.heading || t('(no heading)')}</span>
        </button>
      ))}
      {slides.length > 4 && <div className="mdp-ai-muted">{t('+{n} more', { n: slides.length - 4 })}</div>}
    </div>
  );
};

const Label: React.FC<{ children: React.ReactNode; right?: React.ReactNode }> = ({ children, right }) => (
  <div className="mdp-story-insp-label"><span style={{ flex: 1 }}>{children}</span>{right}</div>
);

/** A delete button that asks once more in place. */
const DeleteButton: React.FC<{ label: string; confirm: string; onDelete(): void; disabled?: boolean }> = ({ label, confirm, onDelete, disabled }) => {
  useLang();
  const [ask, setAsk] = useState(false);
  if (ask) {
    return (
      <div className="mdp-story-confirm">
        <span>{confirm}</span>
        <div className="mdp-story-row">
          <Button size="small" color="error" variant="contained" disableElevation sx={{ textTransform: 'none' }} onClick={() => { setAsk(false); onDelete(); }}>{t('Delete')}</Button>
          <Button size="small" sx={{ textTransform: 'none' }} onClick={() => setAsk(false)}>{t('Cancel')}</Button>
        </div>
      </div>
    );
  }
  return (
    <Button size="small" color="error" disabled={disabled} startIcon={<DeleteOutlineIcon sx={{ fontSize: 16 }} />} sx={{ textTransform: 'none', mt: 1.5 }} onClick={() => setAsk(true)}>{label}</Button>
  );
};

export const StoryInspector: React.FC<StoryInspectorProps> = (p) => {
  const { view, sel } = p;
  if (sel?.kind === 'beat') { const b = view.beats.find((x) => x.id === sel.id); if (b) return <BeatInspector {...p} beat={b} key={b.id} />; }
  if (sel?.kind === 'branch') { const x = view.branches.find((y) => y.id === sel.id); if (x) return <BranchInspector {...p} branch={x} key={x.id} />; }
  if (sel?.kind === 'node') { const n = view.map.nodes.find((x) => x.key === sel.key); if (n) return <NodeInspector {...p} node={n} key={n.key} />; }
  if (sel?.kind === 'link') {
    const e = view.map.edges.find((x) => x.type === 'kg' && x.kg === sel.kg && x.source === `#${sel.source}` && x.target === `#${sel.target}` && x.relation === sel.relation) as KgEdge | undefined;
    if (e) return <LinkInspector {...p} link={sel} key={`${sel.kg}|${sel.source}|${sel.target}|${sel.relation}`} />;
  }
  return <Overview {...p} />;
};

// ---- the overview: the story sheet, the goals, the graphs, the analysis -------------------

const Overview: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const { res, view, apply, busy } = p;
  const s = view.analysis.summary;
  const sheet = view.sheet;
  const big = view.analysis.findings.filter((f) => f.level !== 'info');
  const notes = p.narrow ? view.analysis.findings.filter((f) => f.level === 'info') : [];
  const setEntries = (field: 'goal' | 'assumed', list: string[]) => void apply([{ op: 'setSheetField', field, entries: list }], field === 'goal' ? t('goals') : t('assumed known'));
  const goals = sheet?.goals || [];
  const assumed = sheet?.assumed || [];
  const pick = (k: string) => { p.onSelect({ kind: 'node', key: k }); p.onShow([k]); };
  return (
    <div className="mdp-story-insp" data-part="overview">
      <div className="mdp-story-insp-head"><span className="t">{res.deckTitle || baseName(res.deck)}</span></div>
      <div className="mdp-ai-muted">
        {[
          s.beats === 1 ? t('{n} beat', { n: s.beats }) : t('{n} beats', { n: s.beats }),
          s.branches ? (s.branches === 1 ? t('{n} branch', { n: s.branches }) : t('{n} branches', { n: s.branches })) : '',
          s.kgNodes ? t('knowledge on the route: {visited} of {all}', { visited: s.visited, all: s.kgNodes }) : '',
          s.local ? t('{n} in no graph', { n: s.local }) : '',
        ].filter(Boolean).join(' · ')}
        {s.goals > 0 && <><br />{t('Goals reached: {reached} of {all}', { reached: s.goalsReached, all: s.goals })}</>}
        {s.slidesInNoBeat > 0 && <><br />{t('Slides in no beat: {n}', { n: s.slidesInNoBeat })}</>}
      </div>

      <Label>{t('Story sheet')}</Label>
      <FieldEdit
        value={sheet?.text || ''} lines minRows={3} disabled={busy}
        placeholder={t('What this deck is for, its opening scene, the conclusion said first, the deeper point kept for the end… (Ctrl+Enter writes)')}
        label={t('Story sheet')}
        onCommit={(v) => void apply([{ op: 'setSheet', text: v }], t('story sheet'))}
      />

      <Label>{t('Goals')}</Label>
      <EntryChips entries={goals} disabled={busy} onPick={pick}
        onRemove={(e) => setEntries('goal', goals.filter((x) => x !== e).map((x) => x.raw))} />
      <EntryAdder view={view} listId="mdp-story-goal-list" disabled={busy} placeholder={t('A goal: #id or words')} onAdd={(e) => setEntries('goal', [...goals.map((x) => x.raw), e])} />

      <Label>{t('Assumed known')}</Label>
      <div className="mdp-ai-hint">{t('Known before this deck (an earlier lecture…): the route need not visit it. Write why in brackets: #var（前回の授業）.')}</div>
      <EntryChips entries={assumed} disabled={busy} onPick={pick}
        onRemove={(e) => setEntries('assumed', assumed.filter((x) => x !== e).map((x) => x.raw))} />
      <EntryAdder view={view} listId="mdp-story-assumed-list" disabled={busy} placeholder={t('Assumed known: #id or words')} onAdd={(e) => setEntries('assumed', [...assumed.map((x) => x.raw), e])} />

      <Graphs {...p} />

      {(big.length > 0 || notes.length > 0) && (
        <div data-part="analysis">
          <Label>{p.narrow ? t('Analysis') : t('To look at')}</Label>
          {(p.narrow ? [...big, ...notes] : big.slice(0, 6)).map((f, i) => (
            <div key={i} className="mdp-story-finding" style={{ cursor: 'pointer' }} onClick={() => p.onFinding(f)} data-code={f.code}>
              <span className={`lv ${f.level}`}>{f.level === 'error' ? '✗' : f.level === 'warn' ? '⚠' : 'i'}</span><span>{findingText(f)}</span>
            </div>
          ))}
        </div>
      )}
      {p.narrow ? <details className="mdp-story-howto"><summary className="mdp-story-insp-label">{t('How to')}</summary><Tips /></details> : <><Label>{t('How to')}</Label><Tips /></>}
    </div>
  );
};

/** The knowledge graphs the deck names: open, detach, attach another, make a new one. */
const Graphs: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const { res, view, apply, busy } = p;
  const [adding, setAdding] = useState<'' | 'attach' | 'new'>('');
  const attached = new Set(res.knowledge.map((k) => k.path));
  const candidates = p.kgFiles.filter((f) => !attached.has(f));
  const [pick, setPick] = useState('');
  const deckDir = res.deck.split('/').slice(0, -1).join('/');
  const [newPath, setNewPath] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const written = view.knowledge;
  const attach = async (path: string) => {
    const rel = await apiClient.storyCompute<{ path: string }>({ fn: 'kgRelative', deckPath: res.deck, path });
    const r = await apply([{ op: 'setKnowledgeFiles', paths: [...written, rel.path] }], t('attach a knowledge graph'));
    if (r) setAdding('');
  };
  const create = async () => {
    let path = newPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!path) return;
    if (!/\.kg\.json$/i.test(path)) path = `${path.replace(/\.json$/i, '')}.kg.json`;
    const r = await p.applyKg(path, [], t('new knowledge graph'), { create: true, graphLabel: newLabel.trim() || undefined, lang: view.lang });
    if (!r) return;
    await attach(r.path || path);
    setNewPath('');
    setNewLabel('');
  };
  return (
    <div data-part="graphs">
      <Label>{t('Knowledge graphs')}</Label>
      {!res.knowledge.length && <div className="mdp-ai-hint">{t('A knowledge graph (*.kg.json, anywhere in the workspace) holds the field\'s knowledge and how it hangs together; decks draw their routes through it. Attach one, or make a new one.')}</div>}
      {res.knowledge.map((k, i) => (
        <div key={k.path} className="mdp-story-kg" data-kg={k.path}>
          <div className="mdp-story-kg-head">
            <span className="t" title={k.path}>{k.label || baseName(k.path)}</span>
            <button type="button" className="mdp-ai-link" onClick={() => p.onOpenFile(k.path)}>{t('Open')}</button>
            <button type="button" className="mdp-ai-link" disabled={busy} onClick={() => void apply([{ op: 'setKnowledgeFiles', paths: written.filter((_, j) => j !== i) }], t('detach a knowledge graph'))}>{t('Detach')}</button>
          </div>
          <div className="mdp-ai-muted">{k.ok ? `${k.written} · ${t('{nodes} nodes, {edges} links', { nodes: k.nodes ?? 0, edges: k.edges ?? 0 })}` : `${k.written} · ${k.error || t('cannot be read')}`}</div>
          {(k.problems || []).map((pr, j) => <div key={j} className="mdp-story-kg-problem">{pr}</div>)}
        </div>
      ))}
      <div className="mdp-story-row">
        <button type="button" className={`mdp-story-toggle${adding === 'attach' ? ' on' : ''}`} disabled={busy || !candidates.length}
          onClick={() => { setAdding(adding === 'attach' ? '' : 'attach'); setPick(candidates[0] || ''); }}
          title={candidates.length ? '' : t('No other knowledge graph in the workspace')} data-act="kg-attach">{t('Attach…')}</button>
        <button type="button" className={`mdp-story-toggle${adding === 'new' ? ' on' : ''}`} disabled={busy}
          onClick={() => { setAdding(adding === 'new' ? '' : 'new'); if (!newPath) setNewPath(`${deckDir ? `${deckDir}/` : ''}${view.lang === 'en' ? 'knowledge' : '知識'}.kg.json`); }} data-act="kg-new">{t('New graph…')}</button>
      </div>
      {adding === 'attach' && candidates.length > 0 && (
        <div className="mdp-story-form">
          <Select size="small" fullWidth value={pick} onChange={(e) => setPick(String(e.target.value))} sx={selectSx} MenuProps={menuProps} inputProps={{ 'aria-label': t('Knowledge graph') }}>
            {candidates.map((c) => <MenuItem key={c} value={c} sx={{ fontSize: 12.5 }}>{c}</MenuItem>)}
          </Select>
          <Button size="small" variant="contained" disableElevation disabled={busy || !pick} sx={{ textTransform: 'none', mt: 0.5 }} onClick={() => void attach(pick)}>{t('Attach')}</Button>
        </div>
      )}
      {adding === 'new' && (
        <div className="mdp-story-form">
          <TextField size="small" fullWidth value={newPath} onChange={(e) => setNewPath(e.target.value)} sx={sx} inputProps={{ 'aria-label': t('Where (workspace path)') }} placeholder={t('Where (workspace path)')} onKeyDown={(e) => e.stopPropagation()} />
          <TextField size="small" fullWidth value={newLabel} onChange={(e) => setNewLabel(e.target.value)} sx={{ ...sx, mt: 0.5 }} inputProps={{ 'aria-label': t('Its name') }} placeholder={t('Its name (e.g. the course or the field)')} onKeyDown={(e) => e.stopPropagation()} />
          <div className="mdp-ai-hint">{t('Put a graph where every deck that uses it can name it — a course\'s folder, a field\'s folder.')}</div>
          <Button size="small" variant="contained" disableElevation disabled={busy || !newPath.trim()} sx={{ textTransform: 'none', mt: 0.5 }} onClick={() => void create()} data-act="kg-create">{t('Make and attach')}</Button>
        </div>
      )}
    </div>
  );
};

const Tips: React.FC = () => {
  useLang();
  return (
    <ul className="mdp-story-tips">
      <li>{t('The map: the knowledge graphs\' nodes and links; the thick line is this deck\'s route through them, numbered by beat; dashed lines are side paths and branches.')}</li>
      <li>{tRich('Double-click the map: a new node in the graph · drag a node\'s right dot to another node: a link · to an empty place: a new linked node · <0>Delete</0> · <0>Ctrl+Z</0>', { 0: <kbd /> })}</li>
      <li>{t('A beat is written in the deck (<!-- @beat: … -->) and runs to the next beat; its knowledge is the route\'s stops.')}</li>
      <li>{t('An AI edits the same story with get_story / patch_story and the graphs with get_knowledge / patch_knowledge.')}</li>
    </ul>
  );
};

// ---- a beat ------------------------------------------------------------------------------

const BeatInspector: React.FC<StoryInspectorProps & { beat: StoryBeat }> = (p) => {
  useLang();
  const { beat: b, view, apply, busy } = p;
  const lang = view.lang;
  const [sideText, setSideText] = useState('');
  const set = (patch: Omit<Extract<StoryOp, { op: 'setBeat' }>, 'op' | 'id'>, label: string) => void apply([{ op: 'setBeat', id: b.id, ...patch }], label);
  const known = new Set(BEAT_FIELDS.map((f) => f.role));
  const others = b.fields.filter((f) => !f.role || (!known.has(f.role) && !['knowledge', 'kind', 'branch'].includes(f.role)));
  const cur = p.currentSlide;
  const canStartHere = cur != null && cur !== b.slide && !view.beats.some((x) => x.slide === cur) && !view.branches.some((x) => x.slide === cur);
  const addSide = () => {
    const sp = parseSidePath(sideText);
    if (!sp) return;
    void apply([{ op: 'addSidePath', beat: b.id, path: sp.path, label: sp.label || undefined }], t('side path'));
    setSideText('');
  };
  const placeholder: Record<string, string> = {
    question: t('What the audience wants to know here'),
    device: t('How it is shown (an example, a prediction…)'),
    insight: t('What they come to hold'),
    link: t('The question it leaves for the next beat'),
    time: t('e.g. 3 min'),
  };
  return (
    <div className="mdp-story-insp" data-part="beat" data-beat={b.id}>
      <div className="mdp-story-insp-head" style={{ '--kind': kindColor(b.kind) } as React.CSSProperties}>
        <span className="mdp-story-badge">{b.n}</span>
        <span className="t">{b.title || t('(untitled)')}</span>
      </div>
      <FieldEdit value={b.title} multiline={false} label={t('Title')} placeholder={t('What this beat is about')} autoFocusToken={p.titleFocus} disabled={busy}
        onCommit={(v) => set({ title: v }, t('title'))} />
      <Label>{t('Kind')}</Label>
      <div className="mdp-story-kinds">
        {QUICK_KINDS[lang].map((k) => (
          <button key={k} type="button" className={b.kind === k ? 'on' : ''} style={{ '--kind': kindColor(k) } as React.CSSProperties} disabled={busy}
            onClick={() => set({ kind: b.kind === k ? '' : k }, t('kind'))}>{k}</button>
        ))}
      </div>
      {b.kind && !QUICK_KINDS[lang].includes(b.kind) && <div className="mdp-ai-muted" style={{ marginTop: 3 }}>{b.kind}</div>}
      <Label right={canStartHere ? <button type="button" className="mdp-ai-link" disabled={busy} onClick={() => void apply([{ op: 'setBeatSlide', id: b.id, slide: cur }], t('move the beat'))}>{t('Start it at {page}', { page: pageLabel(view, cur) })}</button> : null}>
        {t('Slides')}{b.slides.length ? ` · ${pagesLabel(view, b.slides)}` : ''}
      </Label>
      {b.skeleton && <div className="mdp-ai-hint">{t('No slide made yet — only the beat is there.')}</div>}
      <div className="mdp-story-chips">
        {b.slides.map((s) => (
          <button key={s} type="button" className={`mdp-story-page${s === cur ? ' cur' : ''}`} data-peek-slide={s} data-peek-caption={`${pageLabel(view, s)} — ${view.slides[s - 1]?.heading || t('(no heading)')}`} onClick={() => p.onGoto(s)}>{pageLabel(view, s)}</button>
        ))}
      </div>

      <Label>{t('Knowledge (the route\'s stops)')}</Label>
      <EntryChips entries={b.knowledge} disabled={busy} onPick={(k) => { p.onSelect({ kind: 'node', key: k }); p.onShow([k]); }}
        onRemove={(e) => void apply([{ op: 'unvisit', beat: b.id, key: e.key }], t('remove from the beat'))} />
      <EntryAdder view={view} listId={`mdp-story-k-${b.id}`} disabled={busy} placeholder={t('#id of a node, or the deck\'s own words')} onAdd={(e) => void apply([{ op: 'visit', beat: b.id, entry: e }], t('add to the beat'))} />

      {BEAT_FIELDS.map((f) => (
        <React.Fragment key={f.role}>
          <Label>{t(FIELD_NAMES[f.role])} <span className="mdp-story-field-key">{lang === 'en' ? f.en : f.ja}</span></Label>
          <FieldEdit value={fieldOf(b, f.role)} multiline={f.role !== 'time'} disabled={busy} label={t(FIELD_NAMES[f.role])} placeholder={placeholder[f.role]}
            onCommit={(v) => set({ fields: { [f.role]: v } }, t(FIELD_NAMES[f.role]))} />
        </React.Fragment>
      ))}
      {others.map((f) => (
        <React.Fragment key={`o-${f.label}`}>
          <Label>{f.label}</Label>
          <FieldEdit value={f.value} disabled={busy} label={f.label} onCommit={(v) => set({ fields: { [f.label]: v } }, f.label)} />
        </React.Fragment>
      ))}

      <Label>{t('Side paths (dashed)')}</Label>
      {b.sidePaths.map((sp, i) => (
        <div key={i} className="mdp-story-arrow">
          <span className="sym side">⇢</span>
          <span className="to">{sp.path.map((e) => e.label || e.raw).join(' → ')}{sp.label ? <span className="lab">（{sp.label}）</span> : null}</span>
          <button type="button" className="x" disabled={busy} onClick={() => void apply([{ op: 'removeSidePath', beat: b.id, index: i }], t('remove a side path'))} aria-label={t('Remove')}>×</button>
        </div>
      ))}
      <div className="mdp-story-adder">
        <input value={sideText} placeholder={t('#a → #b（what it is for）')} aria-label={t('A side path')} disabled={busy} list={`mdp-story-k-${b.id}`}
          onChange={(e) => setSideText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addSide(); } e.stopPropagation(); }} />
        <button type="button" className="mdp-ai-link" disabled={busy || !parseSidePath(sideText)} onClick={addSide}>{t('Add')}</button>
      </div>
      <div className="mdp-ai-hint">{t('Something to keep in mind off the route — a related topic, a later lecture — drawn dashed; no slide needed.')}</div>

      {b.notes.length > 0 && (<><Label>{t('Notes')}</Label><div className="mdp-ai-muted">{b.notes.map((n, i) => <div key={i}><RichText text={n} /></div>)}</div></>)}
      <Label>{t('On the slides')}</Label>
      <SlidePics slides={b.slides} view={view} currentSlide={cur} onGoto={p.onGoto} />
      <DeleteButton label={t('Remove the beat')} confirm={t('The beat goes; its slides stay (a slide that held only the beat goes too).')} disabled={busy}
        onDelete={() => { void apply([{ op: 'removeBeat', id: b.id }], t('remove {name}', { name: beatName(b) })); p.onSelect(null); }} />
    </div>
  );
};

// ---- a branch ----------------------------------------------------------------------------

const BranchInspector: React.FC<StoryInspectorProps & { branch: StoryBranch }> = (p) => {
  useLang();
  const { branch: x, view, apply, busy } = p;
  const set = (patch: Omit<Extract<StoryOp, { op: 'setBranch' }>, 'op' | 'id'>, label: string) => void apply([{ op: 'setBranch', id: x.id, ...patch }], label);
  return (
    <div className="mdp-story-insp" data-part="branch" data-branch={x.id}>
      <div className="mdp-story-insp-head"><span className="mdp-story-badge branch">⑂</span><span className="t">{x.title || t('(untitled)')}</span></div>
      <div className="mdp-ai-hint">{t('A branch: slides off the route (an aside, a backup slide, an exercise) — the route goes on without them.')}</div>
      <FieldEdit value={x.title} multiline={false} label={t('Title')} disabled={busy} autoFocusToken={p.titleFocus} onCommit={(v) => set({ title: v }, t('title'))} />
      <Label>{t('Goes off from')}</Label>
      <Select size="small" fullWidth value={x.from || ''} disabled={busy} onChange={(e) => set({ from: String(e.target.value) }, t('goes off from'))} sx={selectSx} MenuProps={menuProps} inputProps={{ 'aria-label': t('Goes off from') }} displayEmpty>
        <MenuItem value="" sx={{ fontSize: 12.5 }}><i>{t('(no beat)')}</i></MenuItem>
        {view.beats.map((b) => <MenuItem key={b.id} value={b.id} sx={{ fontSize: 12.5 }}>{beatName(b)}</MenuItem>)}
      </Select>
      <Label>{t('What it is for')}</Label>
      <FieldEdit value={x.purpose} disabled={busy} label={t('What it is for')} onCommit={(v) => set({ purpose: v }, t('what it is for'))} />
      <Label>{t('Knowledge')}</Label>
      <EntryChips entries={x.knowledge} disabled={busy} onPick={(k) => { p.onSelect({ kind: 'node', key: k }); p.onShow([k]); }}
        onRemove={(e) => set({ knowledge: x.knowledge.filter((y) => y !== e).map((y) => y.raw) }, t('knowledge'))} />
      <EntryAdder view={view} listId={`mdp-story-x-${x.id}`} disabled={busy} placeholder={t('#id of a node, or the deck\'s own words')} onAdd={(e) => set({ knowledge: [...x.knowledge.map((y) => y.raw), e] }, t('knowledge'))} />
      <Label>{t('Slides')}{x.slides.length ? ` · ${pagesLabel(view, x.slides)}` : ''}</Label>
      <SlidePics slides={x.slides} view={view} currentSlide={p.currentSlide} onGoto={p.onGoto} />
      <DeleteButton label={t('Remove the branch')} confirm={t('The branch mark goes; its slides stay.')} disabled={busy}
        onDelete={() => { void apply([{ op: 'removeBranch', id: x.id }], t('remove the branch')); p.onSelect(null); }} />
    </div>
  );
};

// ---- a node of the map ------------------------------------------------------------------

const NodeInspector: React.FC<StoryInspectorProps & { node: MapNode }> = (p) => {
  useLang();
  const { node: n, view, apply, applyKg, busy, res } = p;
  const beatsHere = view.beats.filter((b) => b.knowledge.some((e) => e.key === n.key));
  const sideHere = view.beats.filter((b) => !beatsHere.includes(b) && b.sidePaths.some((sp) => sp.path.some((e) => e.key === n.key)));
  const [toBeat, setToBeat] = useState<string>(p.currentBeat || '');
  const visitable = view.beats.filter((b) => !beatsHere.includes(b));
  const target = visitable.some((b) => b.id === toBeat) ? toBeat : (visitable.find((b) => b.id === p.currentBeat)?.id || visitable[0]?.id || '');
  const goals = view.sheet?.goals || [];
  const assumed = view.sheet?.assumed || [];
  const isGoal = goals.some((e) => e.key === n.key);
  const isAssumed = assumed.some((e) => e.key === n.key);
  const toggleSheet = (field: 'goal' | 'assumed', on: boolean) => {
    const list = field === 'goal' ? goals : assumed;
    const next = on ? [...list.map((e) => e.raw), entryRaw(n.key)] : list.filter((e) => e.key !== n.key).map((e) => e.raw);
    void apply([{ op: 'setSheetField', field, entries: next }], field === 'goal' ? t('goals') : t('assumed known'));
  };
  const kgs = res.knowledge.filter((k) => k.ok);
  const [intoKgRaw, setIntoKg] = useState('');
  const intoKg = kgs.some((k) => k.path === intoKgRaw) ? intoKgRaw : kgs[0]?.path || '';
  const links = view.map.edges.filter((e): e is KgEdge => e.type === 'kg' && (e.source === n.key || e.target === n.key));
  const labelOf = (k: string) => view.map.nodes.find((x) => x.key === k)?.label || entryRaw(k);
  const kgSet = (patch: Omit<Extract<KgOp, { op: 'setNode' }>, 'op' | 'id'>, label: string) => (n.kg && n.ref ? applyKg(n.kg, [{ op: 'setNode', id: n.ref, ...patch }], label) : Promise.resolve(null));
  const kgName = (path: string) => res.knowledge.find((k) => k.path === path)?.label || baseName(path);

  const route = (
    <>
      <Label>{t('On the route')}</Label>
      {!beatsHere.length && !sideHere.length && <div className="mdp-ai-muted">{t('No beat visits it.')}</div>}
      {beatsHere.map((b) => (
        <div key={b.id} className="mdp-story-arrow">
          <span className="sym route">{b.n}</span>
          <button type="button" className="to" onClick={() => p.onSelect({ kind: 'beat', id: b.id })}>{b.title || t('(untitled)')}<span className="lab"> · {pagesLabel(view, b.slides)}</span></button>
          <button type="button" className="x" disabled={busy} onClick={() => void apply([{ op: 'unvisit', beat: b.id, key: n.key }], t('remove from the beat'))} aria-label={t('Remove from the beat')}>×</button>
        </div>
      ))}
      {sideHere.map((b) => (
        <div key={`s-${b.id}`} className="mdp-story-arrow">
          <span className="sym side">⇢</span>
          <button type="button" className="to" onClick={() => p.onSelect({ kind: 'beat', id: b.id })}>{t('side path of beat {n}', { n: b.n })}</button>
        </div>
      ))}
      {visitable.length > 0 && (
        <div className="mdp-story-row">
          <Select size="small" value={target} disabled={busy} onChange={(e) => setToBeat(String(e.target.value))} sx={{ ...selectSx, flex: 1, minWidth: 0 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Beat') }}>
            {visitable.map((b) => <MenuItem key={b.id} value={b.id} sx={{ fontSize: 12.5 }}>{beatName(b)}{b.id === p.currentBeat ? ` ${t('(this slide)')}` : ''}</MenuItem>)}
          </Select>
          <Button size="small" variant="outlined" disabled={busy || !target} sx={{ textTransform: 'none', flexShrink: 0 }} data-act="visit"
            onClick={() => void apply([{ op: 'visit', beat: target, entry: entryRaw(n.key) }], t('add to the beat'))}>{t('Add to the beat')}</Button>
        </div>
      )}
      <div className="mdp-story-row" style={{ marginTop: 6 }}>
        <label className="mdp-story-check"><input type="checkbox" checked={isGoal} disabled={busy} onChange={(e) => toggleSheet('goal', e.target.checked)} /> {t('A goal of the story')}</label>
        <label className="mdp-story-check"><input type="checkbox" checked={isAssumed} disabled={busy} onChange={(e) => toggleSheet('assumed', e.target.checked)} /> {t('Assumed known')}</label>
      </div>
    </>
  );

  if (n.local || n.missing || !n.ref || !n.kg) {
    return (
      <div className="mdp-story-insp" data-part="node" data-key={n.key}>
        <div className="mdp-story-insp-head"><span className="t">{n.label || entryRaw(n.key)}</span></div>
        {n.local
          ? <div className="mdp-ai-hint">{t('The deck\'s own words — in no knowledge graph. Put it into a graph to use it in other decks too.')}</div>
          : <div className="mdp-story-kg-problem">{t('No knowledge graph of the deck has #{id}.', { id: n.ref || '' })}</div>}
        {kgs.length > 0 && (
          <div className="mdp-story-form">
            {kgs.length > 1 && (
              <Select size="small" fullWidth value={intoKg} onChange={(e) => setIntoKg(String(e.target.value))} sx={selectSx} MenuProps={menuProps} inputProps={{ 'aria-label': t('Knowledge graph') }}>
                {kgs.map((k) => <MenuItem key={k.path} value={k.path} sx={{ fontSize: 12.5 }}>{k.label || baseName(k.path)}</MenuItem>)}
              </Select>
            )}
            <Button size="small" variant="contained" disableElevation disabled={busy || !intoKg} sx={{ textTransform: 'none', mt: 0.5 }} data-act="promote"
              onClick={async () => {
                if (n.local) {
                  const r = await applyKg(intoKg, [{ op: 'addNode', label: n.label || entryRaw(n.key) }], t('put into the graph'));
                  const id = r?.ids?.[0];
                  if (id) { await apply([{ op: 'promote', name: entryRaw(n.key), to: id }], t('put into the graph')); p.onSelect({ kind: 'node', key: `#${id}` }); }
                } else if (n.ref) {
                  await applyKg(intoKg, [{ op: 'addNode', id: n.ref, label: n.ref }], t('make the node'));
                }
              }}>
              {n.local ? t('Put it into {graph}', { graph: kgName(intoKg) }) : t('Make #{id} in {graph}', { id: n.ref || '', graph: kgName(intoKg) })}
            </Button>
          </div>
        )}
        {!kgs.length && <div className="mdp-ai-hint">{t('Attach a knowledge graph first (the overview: click an empty place of the map).')}</div>}
        {route}
      </div>
    );
  }

  const kg = n.kg;
  const ref = n.ref;
  return (
    <div className="mdp-story-insp" data-part="node" data-key={n.key}>
      <div className="mdp-story-insp-head" style={{ '--kind': kindColor(n.kind) } as React.CSSProperties}>
        <span className="mdp-story-kindbar" />
        <span className="t">{n.label}</span>
      </div>
      <div className="mdp-ai-muted">#{ref} · <button type="button" className="mdp-ai-link" onClick={() => p.onOpenFile(kg)} title={kg}>{kgName(kg)}</button></div>
      <Label>{t('Name')}</Label>
      <FieldEdit value={n.label} multiline={false} disabled={busy} label={t('Name')} autoFocusToken={p.titleFocus} onCommit={(v) => { if (v) void kgSet({ label: v }, t('name')); }} />
      <Label>{t('Kind')}</Label>
      <div className="mdp-story-kinds">
        {QUICK_NODE_KINDS[view.lang].map((k) => (
          <button key={k} type="button" className={n.kind === k ? 'on' : ''} style={{ '--kind': kindColor(k) } as React.CSSProperties} disabled={busy} onClick={() => void kgSet({ kind: n.kind === k ? '' : k }, t('kind'))}>{k}</button>
        ))}
      </div>
      {n.kind && !QUICK_NODE_KINDS[view.lang].includes(n.kind) && <div className="mdp-ai-muted" style={{ marginTop: 3 }}>{n.kind}</div>}
      <Label>{t('In one line')}</Label>
      <FieldEdit value={n.summary} disabled={busy} label={t('In one line')} placeholder={t('What it is, in one line')} onCommit={(v) => void kgSet({ summary: v }, t('summary'))} />
      <Label>{t('Content')}</Label>
      <FieldEdit value={n.content} lines minRows={2} disabled={busy} label={t('Content')} placeholder={t('Definitions, formulas (TeX), examples… Markdown — Ctrl+Enter writes')} onCommit={(v) => void kgSet({ content: v }, t('content'))} />
      {n.content && <div className="mdp-story-preview"><RichText text={n.content} block /></div>}
      <Label>{t('Sources')}</Label>
      <FieldEdit value={n.sources} lines disabled={busy} label={t('Sources')} placeholder={t('A textbook\'s section, a paper, an earlier deck…')} onCommit={(v) => void kgSet({ sources: v }, t('sources'))} />
      {route}
      <Label>{t('Links in the graph')}</Label>
      {!links.length && <div className="mdp-ai-muted">{t('None — drag the node\'s right dot to another node.')}</div>}
      {links.map((e, i) => {
        const out = e.source === n.key;
        const other = out ? e.target : e.source;
        const s = e.source.replace(/^#/, '');
        const tg = e.target.replace(/^#/, '');
        return (
          <div key={i} className="mdp-story-arrow">
            <span className={`sym ${e.prereq ? 'pre' : 'kg'}`}>{out ? '→' : '←'}</span>
            <button type="button" className="to" onClick={() => p.onSelect({ kind: 'link', kg: e.kg, source: s, target: tg, relation: e.relation })}>
              {labelOf(other)}{e.relation ? <span className="lab">（{e.relation}）</span> : null}
            </button>
            <button type="button" className="x" disabled={busy} aria-label={t('Remove the link')}
              onClick={() => void applyKg(e.kg, [{ op: 'removeEdge', source: s, target: tg, relation: e.relation }], t('remove a link'))}>×</button>
          </div>
        );
      })}
      <Label>{t('Id')}</Label>
      <FieldEdit value={ref} multiline={false} disabled={busy} label={t('Id')}
        onCommit={async (v) => {
          if (!v || v === ref) return;
          const r = await kgSet({ newId: v }, t('rename'));
          if (!r || !r.changed) return;
          const named = beatsHere.length || sideHere.length || isGoal || isAssumed || view.branches.some((x) => x.knowledge.some((e) => e.key === n.key));
          if (named) await apply([{ op: 'renameRef', from: ref, to: v }], t('rename'));
          p.onSelect({ kind: 'node', key: `#${v}` });
        }} />
      <div className="mdp-ai-hint">{t('Renamed here, the deck follows; other decks that name #{id} do not.', { id: ref })}</div>
      <DeleteButton label={t('Delete the node from the graph')}
        confirm={beatsHere.length ? t('Beats {beats} visit it — they will name an id no graph has.', { beats: beatsHere.map((b) => b.n).join(', ') }) : t('The node and its links go from {graph}.', { graph: baseName(kg) })}
        disabled={busy}
        onDelete={() => { void applyKg(kg, [{ op: 'removeNode', id: ref }], t('delete {name}', { name: n.label })); p.onSelect(null); }} />
    </div>
  );
};

// ---- a link of a graph ----------------------------------------------------------------------

const LinkInspector: React.FC<StoryInspectorProps & { link: Extract<StorySel, { kind: 'link' }> }> = (p) => {
  useLang();
  const { link: l, view, applyKg, busy } = p;
  const labelOf = (k: string) => view.map.nodes.find((x) => x.key === k)?.label || k;
  return (
    <div className="mdp-story-insp" data-part="link">
      <div className="mdp-story-insp-head"><span className="t">{t('A link of the knowledge graph')}</span></div>
      <div className="mdp-story-arrow">
        <button type="button" className="to" onClick={() => p.onSelect({ kind: 'node', key: `#${l.source}` })}>{labelOf(`#${l.source}`)}</button>
        <span className="sym kg">→</span>
        <button type="button" className="to" onClick={() => p.onSelect({ kind: 'node', key: `#${l.target}` })}>{labelOf(`#${l.target}`)}</button>
      </div>
      <Label>{t('Relation')}</Label>
      <FieldEdit value={l.relation} multiline={false} disabled={busy} label={t('Relation')} placeholder={t('前提, 例, 一般化, 対比… (free words)')} autoFocusToken={p.titleFocus}
        onCommit={async (v) => {
          const r = await applyKg(l.kg, [{ op: 'setEdge', source: l.source, target: l.target, relation: l.relation, newRelation: v }], t('relation'));
          if (r) p.onSelect({ ...l, relation: v });
        }} />
      <div className="mdp-ai-hint">{t('A relation that begins with 前提 / prerequisite / requires / needs / depends on is a dependency: the analysis checks that the route visits it first.')}</div>
      <div className="mdp-story-row" style={{ marginTop: 8 }}>
        <Tooltip title={t('The link the other way round')}>
          <span><Button size="small" variant="outlined" disabled={busy} sx={{ textTransform: 'none' }}
            onClick={async () => {
              const r = await applyKg(l.kg, [{ op: 'setEdge', source: l.source, target: l.target, relation: l.relation, newSource: l.target, newTarget: l.source }], t('reverse the link'));
              if (r) p.onSelect({ ...l, source: l.target, target: l.source });
            }}>{t('Reverse')}</Button></span>
        </Tooltip>
      </div>
      <DeleteButton label={t('Delete the link')} confirm={t('The link goes from {graph}.', { graph: baseName(l.kg) })} disabled={busy}
        onDelete={() => { void applyKg(l.kg, [{ op: 'removeEdge', source: l.source, target: l.target, relation: l.relation }], t('remove a link')); p.onSelect(null); }} />
    </div>
  );
};

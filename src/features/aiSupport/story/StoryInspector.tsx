import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, MenuItem, Select, TextField, Tooltip } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { RichText } from '../../review/RichText';
import { apiClient } from '../../../api/apiClient';
import type {
  KgApplyResult, KgCheckChangeResult, KgFinding, KgHead, KgLine, KgOp, KgUrlLink, KnowledgeChecksOfGraph, MapEdge, MapNode, StoryApplyResult, StoryBeat, StoryBranch, StoryCheckRecord, StoryEntry, StoryFinding, StoryOp, StorySel, StoryView, StoryViewResult,
} from './storyTypes';
import { BEAT_FIELDS, KG_COLORS, KG_COLOR_HEX, KG_SHAPES, fieldOf, kindColor, type KgShape, type KgStyleEdit } from './storyTypes';
import { COLOR_NAMES, FIELD_NAMES, HEAD_NAMES, KG_KIND_NAMES, LINE_NAMES, ORIGIN_NAMES, QUICK_KINDS, SHAPE_NAMES, QUICK_NODE_KINDS, SEVERITY_NAMES, aspectText, beatName, entryRaw, findingText, noChecksWhy, pageLabel, pagesLabel, parseSidePath, readOnlyWhy, relationSuggestions, whenText } from './storyText';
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
  /** A node put on the route: a new beat that visits it (after the selected or last beat). */
  onRouteTo?(key: string): void;
  /** A knowledge check's finding applied (its operations) or decided — a graph change. */
  kgFinding(path: string, run: string, finding: number, act: 'apply' | 'dismissed' | 'open', label: string): Promise<KgCheckChangeResult | null>;
  /** One of the steps' actions (an AI job asks first) — by its key, as the steps bar runs it. */
  onAction?(key: string): void;
  /** One knowledge graph alone (a .kg.json opened in the editor): no deck — the overview is
   *  the graph's, a node has no route. */
  graphOnly?: boolean;
}

/** The last "put the title in edit" request carried out — an inspector made again later
 *  must not take the focus again. */
let focusedToken = 0;
const menuProps = { slotProps: { paper: { sx: { ...storyMenuPaper.sx, maxHeight: 320 } } } };
const baseName = (p: string) => p.split('/').pop() || p;
const roWhy = readOnlyWhy;
type KgEdge = Extract<MapEdge, { type: 'kg' }>;

/** A text written when it loses the focus. One line: Enter writes. `lines`: Enter is a
 *  new line, Ctrl+Enter writes. Esc puts the value back. */
const FieldEdit: React.FC<{ value: string; onCommit(v: string): void; multiline?: boolean; lines?: boolean; placeholder?: string; autoFocusToken?: number; label?: string; minRows?: number; disabled?: boolean; list?: string }> = ({ value, onCommit, multiline = true, lines = false, placeholder, autoFocusToken, label, minRows = 1, disabled, list }) => {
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
      inputProps={{ 'aria-label': label, ...(list ? { list } : {}) }}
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
const EntryChips: React.FC<{ entries: StoryEntry[]; onPick(key: string): void; onRemove?(e: StoryEntry): void; onRename?(e: StoryEntry): void; disabled?: boolean }> = ({ entries, onPick, onRemove, onRename, disabled }) => {
  useLang();
  if (!entries.length) return <div className="mdp-ai-muted">{t('(none)')}</div>;
  return (
    <div className="mdp-story-chips">
      {entries.map((e, i) => {
        const cls = e.malformed || (e.ref && !e.known) ? 'bad' : !e.ref ? 'local' : e.renamedFrom ? 'renamed' : '';
        const title = e.malformed
          ? t('Not an id: letters, digits, _ . - only')
          : e.ref && !e.known
            ? t('No knowledge graph of the deck has #{id}', { id: e.ref })
            : !e.ref ? t('The deck\'s own words (in no knowledge graph)')
              : e.renamedFrom ? t('Written #{old}: the node is called #{id} in its graph now — the old id still finds it', { old: e.renamedFrom, id: e.ref })
                : `#${e.ref}${e.kg ? ` · ${baseName(e.kg)}` : ''}`;
        return (
          <span key={`${e.key}-${i}`} className={`mdp-story-chip ${cls}`} title={title} data-renamed={e.renamedFrom || undefined}>
            <button type="button" className="go" onClick={() => onPick(e.key)}>{e.label || e.name || e.raw}{e.note ? <span className="note">（{e.note}）</span> : null}</button>
            {e.renamedFrom && onRename && (
              <button type="button" className="ren" disabled={disabled} onClick={() => onRename(e)} data-act="rename-ref"
                title={t('Write #{id} in the deck (everywhere it says #{old})', { id: e.ref || '', old: e.renamedFrom })} aria-label={t('Rename in the deck')}>✎</button>
            )}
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

/** A chip's ✎: the deck's #old written as the id its graph has now (patch_story renameRef —
 *  everywhere in the deck). */
const renameRef = (p: StoryInspectorProps) => (e: StoryEntry) => {
  if (!e.renamedFrom || !e.ref) return;
  void p.apply([{ op: 'renameRef', from: e.renamedFrom, to: e.ref }], t('rename'));
};

/** Why a graph cannot be changed here (a git link's), or ''. */
const readOnlyOf = (res: StoryViewResult, path: string | null | undefined) => (path && res.knowledge.find((k) => k.path === path)?.readOnly) || '';
const webOf = (res: StoryViewResult, path: string | null | undefined) => (path && res.knowledge.find((k) => k.path === path)?.web) || '';

/** A graph read through a git link: read only here, changed in a clone of its repository (and
 *  pushed with one's own git tool); its page on the host's web pages when MDP knows them. */
const KgReadOnly: React.FC<{ why: string; web?: string; part: string }> = ({ why, web, part }) => {
  useLang();
  return (
    <div className="mdp-story-kg-ro" data-part={`${part}-readonly`} title={why}>
      <span aria-hidden>🔒</span> {t('Read only here: {why}', { why: roWhy(why) })} {t('To change it, edit a clone of the repository and push it.')}
      {web && <> · <a className="mdp-ai-link" data-part={`${part}-web`} href={web} target="_blank" rel="noopener noreferrer">{t('Open on the web')}</a></>}
    </div>
  );
};

// ---- the checks: ① a knowledge check's findings, ② the story check's verdicts ------------

const SEV_ORDER: Record<string, number> = { major: 0, minor: 1, nit: 2 };
/** A graph operation in a few words (what Apply will do). */
function opText(op: KgOp, labelOf: (id: string) => string): string {
  switch (op.op) {
    case 'addNode': return t('add the node “{label}”', { label: op.label });
    case 'setNode': return t('change “{node}”', { node: labelOf(op.id) });
    case 'removeNode': return t('remove “{node}”', { node: labelOf(op.id) });
    case 'addEdge': return t('link {source} → {target}', { source: labelOf(op.source), target: labelOf(op.target) });
    case 'setEdge': return t('change the link {source} → {target}', { source: labelOf(op.source), target: labelOf(op.target) });
    case 'removeEdge': return t('remove the link {source} → {target}', { source: labelOf(op.source), target: labelOf(op.target) });
    case 'moveNodes': return t('move nodes');
    case 'setGraph': return t('change the graph\'s name or description');
    default: return String((op as { op?: string }).op || '');
  }
}

/** One finding of a knowledge check: what it says, and Apply (its operations) / Dismiss / Open again. */
const KgFindingRow: React.FC<{ f: KgFinding; path: string; run: string; ro?: boolean; p: StoryInspectorProps }> = ({ f, path, run, ro, p }) => {
  useLang();
  const { view, busy } = p;
  const ops = f.ops || [];
  // a node the finding's own operations add has no place on the map yet: its label from the operation
  const added = new Map(ops.filter((o) => o.op === 'addNode').map((o) => [(o as { id: string }).id, (o as { label?: string }).label || '']));
  const labelOf = (id: string) => view.map.nodes.find((n) => n.key === `#${id}`)?.label || added.get(id) || id;
  const applyTitle = ops.length ? `${t('Applies to the graph:')}\n${ops.map((o) => `· ${opText(o, labelOf)}`).join('\n')}` : '';
  return (
    <div className={`mdp-story-kgf ${f.severity} ${f.status}`} data-finding={f.i} data-status={f.status} data-severity={f.severity}>
      <div className="head">
        <span className={`sev ${f.severity}`}>{t(SEVERITY_NAMES[f.severity] || f.severity)}</span>
        <span className="kind">{t(KG_KIND_NAMES[f.kind] || f.kind)}</span>
        {f.changed && <span className="chg" title={t('A node it names changed since the check')}>✎</span>}
        <span style={{ flex: 1 }} />
        {f.status !== 'open' && <span className="st">{f.status === 'applied' ? t('applied') : t('dismissed')}</span>}
      </div>
      <div className="line">{f.line}</div>
      {((f.nodes && f.nodes.length > 0) || f.edge) && (
        <div className="about">
          {(f.nodes || []).map((id) => (
            <button key={id} type="button" className="mdp-story-chip-btn" onClick={() => { p.onSelect({ kind: 'node', key: `#${id}` }); p.onShow([`#${id}`]); }}>{labelOf(id)}</button>
          ))}
          {f.edge && <span className="edge">{labelOf(f.edge.source)} → {labelOf(f.edge.target)}{f.edge.relation ? `（${f.edge.relation}）` : ''}</span>}
        </div>
      )}
      {(f.detail || f.suggestion || f.note || ops.length > 0) && (
        <details className="more">
          <summary>{t('Details')}</summary>
          {f.detail && <div className="txt"><RichText text={f.detail} block /></div>}
          {f.suggestion && <div className="txt"><b>{t('Suggestion')}</b> <RichText text={f.suggestion} /></div>}
          {ops.length > 0 && <div className="txt"><b>{t('Apply does')}</b> {ops.map((o) => opText(o, labelOf)).join(' · ')}</div>}
          {f.note && <div className="txt"><b>{t('Note')}</b> {f.note}</div>}
        </details>
      )}
      <div className="acts">
        {f.status === 'open' && ops.length > 0 && !ro && (
          <Tooltip title={<span style={{ whiteSpace: 'pre-line' }}>{applyTitle}</span>}>
            <span><Button size="small" variant="outlined" disabled={busy} sx={{ textTransform: 'none', minWidth: 0, py: 0, px: 1 }} data-act="kgf-apply"
              onClick={() => void p.kgFinding(path, run, f.i, 'apply', t('apply a finding'))}>{t('Apply')}</Button></span>
          </Tooltip>
        )}
        {f.status === 'open' && (
          <Button size="small" disabled={busy} sx={{ textTransform: 'none', minWidth: 0, py: 0, px: 1 }} data-act="kgf-dismiss"
            onClick={() => void p.kgFinding(path, run, f.i, 'dismissed', t('dismiss a finding'))}>{t('Dismiss')}</Button>
        )}
        {f.status !== 'open' && (
          <Button size="small" disabled={busy} sx={{ textTransform: 'none', minWidth: 0, py: 0, px: 1 }} data-act="kgf-reopen"
            onClick={() => void p.kgFinding(path, run, f.i, 'open', t('open a finding again'))}>{t('Open again')}</Button>
        )}
      </div>
    </div>
  );
};

/** ① The newest knowledge check of one graph: when, its numbers, the findings still open. */
const KgCheckBox: React.FC<{ kc: KnowledgeChecksOfGraph; p: StoryInspectorProps }> = ({ kc, p }) => {
  useLang();
  const [showClosed, setShowClosed] = useState(false);
  const c = kc.check;
  // a graph kept in git: MDP keeps its checks outside the repository (said, with the file)
  const kept = kc.checksAt ? <div className="mdp-ai-muted" data-part="kg-checks-at" title={kc.checksAt}>{t('MDP keeps its checks outside the repository: {path}', { path: kc.checksAt })}</div> : null;
  if (kc.noChecks && !c) {
    return (
      <div className="mdp-story-kgcheck none" data-part="kg-check" data-state="no-checks">
        <span className="mdp-ai-muted">{t('MDP keeps no knowledge check for it: {why}.', { why: noChecksWhy(kc.noChecks) })}</span>
      </div>
    );
  }
  if (!c) {
    return (
      <div className="mdp-story-kgcheck none" data-part="kg-check" data-state="none">
        <span className="mdp-ai-muted">{t('Not checked yet.')}</span>
        {p.onAction && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('kg-check')} data-act="kg-check"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Check it with AI…')}</button>}
        {kept}
      </div>
    );
  }
  const open = c.findings.filter((f) => f.status === 'open').sort((a, b) => (SEV_ORDER[a.severity] ?? 3) - (SEV_ORDER[b.severity] ?? 3) || a.i - b.i);
  const closed = c.findings.filter((f) => f.status !== 'open');
  const m = c.metrics;
  const state = c.status === 'running' ? t('recording…') : open.length ? (m.major ? t('{open} open, {major} major', { open: m.open, major: m.major }) : t('{open} open', { open: m.open })) : t('nothing open');
  return (
    <div className={`mdp-story-kgcheck ${c.status}${m.major ? ' major' : ''}`} data-part="kg-check" data-run={c.id} data-state={c.status} data-stale={c.stale ? '1' : undefined}>
      <div className="head">
        <span>{t('Knowledge check {when}', { when: whenText(c.updatedAt || c.at) })} · {state}</span>
        {c.stale && <span className="stale" title={t('The graph changed after this check: check it again.')}>✎ {t('changed since')}</span>}
      </div>
      {c.overall?.line && <div className="line">「{c.overall.line}」</div>}
      {c.overall?.summary && <details className="more"><summary>{t('Summary')}</summary><div className="txt"><RichText text={c.overall.summary} block /></div></details>}
      {open.map((f) => <KgFindingRow key={f.i} f={f} path={kc.path} run={c.id} ro={!!kc.readOnly} p={p} />)}
      {closed.length > 0 && (
        <button type="button" className="mdp-ai-link" onClick={() => setShowClosed(!showClosed)} data-act="kg-closed">
          {showClosed ? t('Hide the applied and dismissed') : t('{n} applied or dismissed', { n: closed.length })}
        </button>
      )}
      {showClosed && closed.map((f) => <KgFindingRow key={f.i} f={f} path={kc.path} run={c.id} ro={!!kc.readOnly} p={p} />)}
      {p.onAction && c.status === 'done' && !kc.noChecks && (
        <div className="mdp-story-row">
          {open.length > 0 && !kc.readOnly && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('kg-fix')} data-act="kg-fix"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Fix them with AI…')}</button>}
          <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('kg-check')} data-act="kg-check"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Check again…')}</button>
        </div>
      )}
      {kc.readOnly && open.some((f) => (f.ops || []).length > 0) && <div className="mdp-ai-hint" data-part="kg-fix-in-clone">{t('Read only here: its findings are fixed in a clone of the repository and pushed.')}</div>}
      {kept}
    </div>
  );
};

const STORY_MARK: Record<string, string> = { sound: '✓', weak: '△', broken: '✗' };
/** ② A story check's verdict on a beat or on the story sheet. */
const StoryVerdictBox: React.FC<{ rec: StoryCheckRecord | null; what: 'beat' | 'sheet'; note?: string; running?: boolean }> = ({ rec, what, note, running }) => {
  useLang();
  const v = rec ? rec.verdict : 'none';
  const head = !rec
    ? (running ? t('Not judged yet (the story check is running)') : t('Not in the newest story check'))
    : what === 'sheet'
      ? (rec.verdict === 'sound' ? t('The story sheet holds') : rec.verdict === 'weak' ? t('The story sheet holds, with weak points') : t('The story sheet does not hold'))
      : (rec.verdict === 'sound' ? t('This beat holds in the story') : rec.verdict === 'weak' ? t('This beat holds, but the audience will stumble') : t('The story breaks at this beat'));
  return (
    <div className={`mdp-story-verdict story ${v}`} data-verdict={v} data-check="story">
      <div className="head"><span className="mk">{rec ? STORY_MARK[rec.verdict] : '○'}</span><span className="v">{head}</span></div>
      {rec?.line && <div className="line">「{rec.line}」</div>}
      {rec?.issues && rec.issues.length > 0 && <div className="row"><b>{t('Issues')}</b>{rec.issues.map((x, i) => <span key={i} className="chip">{aspectText(x)}</span>)}</div>}
      {rec?.suggestion && <div className="sug"><RichText text={rec.suggestion} /></div>}
      {note && <div className="when">{note}</div>}
    </div>
  );
};

/** ② The newest story check in the overview: its numbers, the sheet, the beats that do not hold. */
const StoryCheckBox: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const sc = p.res.storyCheck || null;
  const v = p.view;
  if (!v.beats.length) return null;
  if (!sc) {
    return (
      <div data-part="story-check" data-state="none">
        <Label>{t('Story check')}</Label>
        <div className="mdp-ai-muted">{t('Not checked yet — an AI walks the route as the audience, beat by beat, without the slides.')}</div>
        {p.onAction && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('story-check')} data-act="story-check"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Check the story with AI…')}</button>}
      </div>
    );
  }
  const m = sc.metrics;
  const nowOf = new Map(sc.located.filter((l) => l.now).map((l) => [l.id, l.now as string]));
  const short = sc.beats.filter((b) => sc.records[b.id] && sc.records[b.id].verdict !== 'sound' && nowOf.has(b.id));
  const notCovered = sc.changedBeats.length + sc.unchecked.length + (sc.sheetChanged ? 1 : 0);
  return (
    <div data-part="story-check" data-run={sc.id} data-state={sc.status}>
      <Label>{t('Story check')}</Label>
      <div className="mdp-ai-muted">
        {whenText(sc.updatedAt || sc.at)} · {sc.status === 'running' ? t('recording…') : t('{sound} of {beats} beats hold · {weak} weak · {broken} broken', { sound: m.sound, beats: m.beats, weak: m.weak, broken: m.broken })}
        {notCovered > 0 && <> · <span title={t('The story changed after this check: these beats were judged in an older form, or not at all.')}>✎ {t('{n} not covered', { n: notCovered })}</span></>}
      </div>
      {sc.withSheet && <StoryVerdictBox rec={sc.sheet} what="sheet" running={sc.status === 'running'} note={sc.sheetChanged ? t('the sheet changed since') : sc.sheet?.carried ? t('carried from the check before') : undefined} />}
      {sc.overall?.line && <div className="mdp-story-quote">「{sc.overall.line}」</div>}
      {sc.overall?.retelling && <div className="mdp-story-retelling"><b>{t('As the audience would retell it')}</b><RichText text={sc.overall.retelling} block /></div>}
      {short.map((b) => {
        const rec = sc.records[b.id];
        const id = nowOf.get(b.id) as string;
        const beat = v.beats.find((x) => x.id === id);
        return (
          <button key={b.id} type="button" className={`mdp-story-shortbeat ${rec.verdict}`} data-beat={id} onClick={() => p.onSelect({ kind: 'beat', id })}>
            <span className="mk">{STORY_MARK[rec.verdict]}</span><span className="n">{beat?.n ?? b.n}.</span><span className="ttl">{beat?.title || b.title}</span><span className="ln">{rec.line}</span>
          </button>
        );
      })}
      {p.onAction && sc.status === 'done' && (
        <div className="mdp-story-row">
          {short.length > 0 && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('route-fix')} data-act="route-fix"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Mend these beats with AI…')}</button>}
          <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.(notCovered ? 'story-check-changed' : 'story-check')} data-act="story-check-again"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{notCovered ? t('Check the changed beats again…') : t('Check again…')}</button>
        </div>
      )}
    </div>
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
  return p.graphOnly ? <GraphOverview {...p} /> : <Overview {...p} />;
};

// ---- one graph alone (a .kg.json opened in the editor): its name, description and language,
// where it is kept, its knowledge check, its findings

const LANG_NAMES: Record<string, string> = { ja: '日本語', en: 'English' };

const GraphOverview: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const { res, view, busy } = p;
  const k = res.knowledge[0];
  const info = res.graphInfo;
  const path = res.graph || k?.path || '';
  const ro = k?.readOnly || '';
  const off = busy || !!ro || !info?.ok;
  const big = view.analysis.findings.filter((f) => f.level !== 'info');
  const notes = view.analysis.findings.filter((f) => f.level === 'info');
  const set = (patch: { label?: string; description?: string; lang?: string }, label: string) => { void p.applyKg(path, [{ op: 'setGraph', ...patch }], label); };
  const kc = (res.knowledgeChecks || []).find((x) => x.path === path) || null;
  const lang = info?.lang || '';
  const counts = k?.ok
    ? [t('{nodes} nodes, {edges} links', { nodes: k.nodes ?? 0, edges: k.edges ?? 0 }), (k.levels ?? 1) > 1 ? t('{n} levels', { n: k.levels ?? 1 }) : ''].filter(Boolean).join(' · ')
    : '';
  return (
    <div className="mdp-story-insp" data-part="graph-overview">
      <div className="mdp-story-insp-head"><span className="t">{info?.label || baseName(path)}</span></div>
      <div className="mdp-ai-muted" title={path}>{baseName(path)}{counts ? ` · ${counts}` : ''}</div>
      {ro && <KgReadOnly why={ro} web={k?.web} part="kg" />}
      {!ro && k?.inGit && <div className="mdp-ai-hint" data-part="kg-ingit">{t('Kept in git ({repo}): a change here is a change of the working copy — commit and push it with your git tool. MDP keeps its knowledge checks outside the repository.', { repo: k.inGit })}</div>}
      <Label>{t('Name')}</Label>
      <FieldEdit value={info?.label || ''} multiline={false} disabled={off} label={t('Name')} onCommit={(v) => { if (v.trim() && v !== info?.label) set({ label: v.trim() }, t('name')); }} />
      <Label>{t('Description')}</Label>
      <FieldEdit value={info?.description || ''} lines minRows={2} disabled={off} label={t('Description')}
        placeholder={t('What the graph holds and for whom (Ctrl+Enter writes)')}
        onCommit={(v) => { if (v !== (info?.description || '')) set({ description: v }, t('description')); }} />
      <Label>{t('Language')}</Label>
      <Select size="small" value={lang} displayEmpty disabled={off} onChange={(e) => set({ lang: String(e.target.value) }, t('language'))}
        sx={{ ...selectSx, minWidth: 140 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Language') }} data-act="graph-lang">
        {!lang && <MenuItem value="" sx={{ fontSize: 12.5 }}><i>{t('(not said)')}</i></MenuItem>}
        {Object.keys(LANG_NAMES).map((l) => <MenuItem key={l} value={l} sx={{ fontSize: 12.5 }}>{LANG_NAMES[l]}</MenuItem>)}
        {lang && !LANG_NAMES[lang] && <MenuItem value={lang} sx={{ fontSize: 12.5 }}>{lang}</MenuItem>}
      </Select>
      <div className="mdp-ai-hint">{t('The language its nodes are written in: a new node is named in it.')}</div>
      {(k?.problems || []).map((pr, j) => <div key={j} className="mdp-story-kg-problem">{pr}</div>)}
      {info?.ok && !info.canonical && !ro && <div className="mdp-ai-hint" data-part="not-canonical">{t('The file is not in the canonical layout (the portal\'s): the first change made here rewrites it in that layout — a larger change, once.')}</div>}
      {info?.unwritable && info.unwritable.length > 0 && <div className="mdp-story-kg-problem" data-part="unwritable">{t('It cannot be changed here without losing something: {what}', { what: info.unwritable.join('; ') })}</div>}
      <div data-part="graphs">
        <Label>{t('Knowledge check')}</Label>
        {kc && <KgCheckBox kc={kc} p={p} />}
      </div>
      {(big.length > 0 || notes.length > 0) && (
        <div data-part="analysis">
          <Label>{t('To look at')}</Label>
          {[...big, ...notes].map((f, i) => (
            <div key={i} className="mdp-story-finding" style={{ cursor: 'pointer' }} onClick={() => p.onFinding(f)} data-code={f.code} data-level={f.level}>
              <span className={`lv ${f.level}`}>{f.level === 'error' ? '✗' : f.level === 'warn' ? '⚠' : 'i'}</span><span>{findingText(f)}</span>
            </div>
          ))}
        </div>
      )}
      {p.narrow ? <details className="mdp-story-howto"><summary className="mdp-story-insp-label">{t('How to')}</summary><GraphTips /></details> : <><Label>{t('How to')}</Label><GraphTips /></>}
    </div>
  );
};

const GraphTips: React.FC = () => {
  useLang();
  return (
    <ul className="mdp-story-tips">
      <li>{t('The map: every node of the graph and its relations, each relation in its own line and head, its words on it.')}</li>
      <li>{t('What the map shows: down to a level of the graph (1 = the trunk), or all. +N on a node shows the nodes it is linked to.')}</li>
      <li>{tRich('Double-click the map: a new node · drag a node\'s right dot to another node: a link · to an empty place: a new linked node · <0>Delete</0> · <0>Ctrl+Z</0>', { 0: <kbd /> })}</li>
      <li>{tRich('A change made here is a change of the file\'s text in the editor: <0>Ctrl+Z</0> takes it back, <0>Ctrl+S</0> saves the file.', { 0: <kbd /> })}</li>
      <li>{t('Decks name its nodes as #id in their story (@knowledge, @beat) and draw their routes through it in the Story panel; an AI reads and edits it with get_knowledge / patch_knowledge.')}</li>
    </ul>
  );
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
  const rename = renameRef(p);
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
      <EntryChips entries={goals} disabled={busy} onPick={pick} onRename={rename}
        onRemove={(e) => setEntries('goal', goals.filter((x) => x !== e).map((x) => x.raw))} />
      <EntryAdder view={view} listId="mdp-story-goal-list" disabled={busy} placeholder={t('A goal: #id or words')} onAdd={(e) => setEntries('goal', [...goals.map((x) => x.raw), e])} />

      <Label>{t('Assumed known')}</Label>
      <div className="mdp-ai-hint">{t('Known before this deck (an earlier lecture…): the route need not visit it. Write why in brackets: #var（前回の授業）.')}</div>
      <EntryChips entries={assumed} disabled={busy} onPick={pick} onRename={rename}
        onRemove={(e) => setEntries('assumed', assumed.filter((x) => x !== e).map((x) => x.raw))} />
      <EntryAdder view={view} listId="mdp-story-assumed-list" disabled={busy} placeholder={t('Assumed known: #id or words')} onAdd={(e) => setEntries('assumed', [...assumed.map((x) => x.raw), e])} />

      <Graphs {...p} />
      <StoryCheckBox {...p} />

      {(big.length > 0 || notes.length > 0) && (
        <div data-part="analysis">
          <Label>{p.narrow ? t('Analysis') : t('To look at')}</Label>
          {(p.narrow ? [...big, ...notes] : big.slice(0, 6)).map((f, i) => (
            <div key={i} className="mdp-story-finding" style={{ cursor: 'pointer' }} onClick={() => p.onFinding(f)} data-code={f.code} data-level={f.level}>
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
          <div className="mdp-ai-muted">{k.ok
            ? `${k.written} · ${t('{nodes} nodes, {edges} links', { nodes: k.nodes ?? 0, edges: k.edges ?? 0 })}${(k.levels ?? 1) > 1 ? ` · ${t('{n} levels', { n: k.levels ?? 1 })}` : ''}`
            : `${k.written} · ${k.error || t('cannot be read')}`}</div>
          {k.readOnly && <KgReadOnly why={k.readOnly} web={k.web} part="kg" />}
          {!k.readOnly && k.inGit && <div className="mdp-ai-hint" data-part="kg-ingit">{t('Kept in git ({repo}): a change here is a change of the working copy — commit and push it with your git tool. MDP keeps its knowledge checks outside the repository.', { repo: k.inGit })}</div>}
          {(k.problems || []).map((pr, j) => <div key={j} className="mdp-story-kg-problem">{pr}</div>)}
          {k.ok && <KgCheckBox kc={(res.knowledgeChecks || []).find((x) => x.path === k.path) || { path: k.path, written: k.written, label: k.label || '', runs: [], check: null, ...(k.readOnly ? { readOnly: k.readOnly } : {}), ...(k.web ? { web: k.web } : {}), ...(k.checksAt ? { checksAt: k.checksAt } : {}), ...(k.noChecks ? { noChecks: k.noChecks } : {}) }} p={p} />}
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
      <li>{t('The map: the knowledge graphs\' nodes and relations (faint, each with its own line and head); the thick line is this deck\'s route through them, numbered by beat; dashed lines are side paths and branches.')}</li>
      <li>{t('What the map shows: around the route, down to a level of the graphs (1 = the trunk), or all. +N on a node shows the nodes it is linked to.')}</li>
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
      <BeatCheck {...p} beat={b} />
      <div className="mdp-story-chips">
        {b.slides.map((s) => (
          <button key={s} type="button" className={`mdp-story-page${s === cur ? ' cur' : ''}`} data-peek-slide={s} data-peek-caption={`${pageLabel(view, s)} — ${view.slides[s - 1]?.heading || t('(no heading)')}`} onClick={() => p.onGoto(s)}>{pageLabel(view, s)}</button>
        ))}
      </div>

      <Label>{t('Knowledge (the route\'s stops)')}</Label>
      <EntryChips entries={b.knowledge} disabled={busy} onPick={(k) => { p.onSelect({ kind: 'node', key: k }); p.onShow([k]); }} onRename={renameRef(p)}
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

/** What the newest checks said of a beat: the story check (②, its place in the route: does
 *  it hold for the audience) and the slide check (③, its slides: do they carry it) — and who
 *  fell short on its slides in the newest audience check. */
const BeatCheck: React.FC<StoryInspectorProps & { beat: StoryBeat }> = (p) => {
  useLang();
  const { beat: b, res, view } = p;
  const stc = res.storyCheck || null;
  const sc = res.slideCheck || null;
  const sloc = stc ? stc.located.find((l) => l.now === b.id) : null;
  const srec = stc && sloc ? stc.records[sloc.id] || null : null;
  const loc = sc ? sc.located.find((l) => l.now === b.id) : null;
  const rec = sc && loc ? sc.records[loc.id] : null;
  const lows = (res.audienceShort || []).filter((x) => b.slides.includes(x.slide));
  if (!stc && !sc && !lows.length) return null;
  const storyNote = stc ? [
    t('Story check {when}', { when: whenText(stc.updatedAt || stc.at) }),
    sloc?.changed ? t('the story changed since') : '',
    srec?.carried ? t('carried from the check before') : '',
  ].filter(Boolean).join(' · ') : '';
  return (
    <div className="mdp-story-checkbox" data-part="beat-check">
      {stc && <StoryVerdictBox rec={srec} what="beat" running={stc.status === 'running'} note={storyNote} />}
      {sc && (
        <div className={`mdp-story-verdict ${rec ? rec.verdict : 'none'}`} data-verdict={rec ? rec.verdict : 'none'} data-check="slides">
          <div className="head">
            <span className="mk">{rec ? (rec.verdict === 'met' ? '✓' : rec.verdict === 'partly' ? '△' : '✗') : '○'}</span>
            <span className="v">{rec ? (rec.verdict === 'met' ? t('The slides carry this beat') : rec.verdict === 'partly' ? t('The slides carry part of this beat') : t('The slides do not carry this beat')) : sc.status === 'running' ? t('Not checked yet (the slide check is running)') : t('Not in the newest slide check')}</span>
          </div>
          {rec?.line && <div className="line">「{rec.line}」</div>}
          {rec?.missing && rec.missing.length > 0 && <div className="row"><b>{t('Missing')}</b>{rec.missing.map((m, i) => <span key={i} className="chip">{aspectText(m)}</span>)}</div>}
          {rec?.drift && rec.drift.length > 0 && <div className="row"><b>{t('Besides the beat')}</b><span>{rec.drift.join(' · ')}</span></div>}
          {rec?.suggestion && <div className="sug"><RichText text={rec.suggestion} /></div>}
          <div className="when">{t('Slide check {when}', { when: whenText(sc.updatedAt || sc.at) })}{loc?.changed ? ` · ${t('the slides changed since')}` : ''}{rec?.carried ? ` · ${t('carried from the check before')}` : ''}</div>
        </div>
      )}
      {lows.length > 0 && (
        <div className="mdp-story-lows" data-part="beat-lows">
          {lows.map((x) => (
            <div key={x.slide} className="row">
              <button type="button" className="mdp-story-page" onClick={() => p.onGoto(x.slide)}>{pageLabel(view, x.slide)}</button>
              <span>▼ {x.short.map((s) => `${s.name} ${s.value} / ${s.target}`).join(', ')}{x.changed ? ` (${t('changed since the check')})` : ''}</span>
            </div>
          ))}
        </div>
      )}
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
      <EntryChips entries={x.knowledge} disabled={busy} onPick={(k) => { p.onSelect({ kind: 'node', key: k }); p.onShow([k]); }} onRename={renameRef(p)}
        onRemove={(e) => set({ knowledge: x.knowledge.filter((y) => y !== e).map((y) => y.raw) }, t('knowledge'))} />
      <EntryAdder view={view} listId={`mdp-story-x-${x.id}`} disabled={busy} placeholder={t('#id of a node, or the deck\'s own words')} onAdd={(e) => set({ knowledge: [...x.knowledge.map((y) => y.raw), e] }, t('knowledge'))} />
      <Label>{t('Slides')}{x.slides.length ? ` · ${pagesLabel(view, x.slides)}` : ''}</Label>
      <SlidePics slides={x.slides} view={view} currentSlide={p.currentSlide} onGoto={p.onGoto} />
      <DeleteButton label={t('Remove the branch')} confirm={t('The branch mark goes; its slides stay.')} disabled={busy}
        onDelete={() => { void apply([{ op: 'removeBranch', id: x.id }], t('remove the branch')); p.onSelect(null); }} />
    </div>
  );
};

// ---- a node's frame and look ------------------------------------------------------------

type NodePatch = Omit<Extract<KgOp, { op: 'setNode' }>, 'op' | 'id'>;

/** A node's frame (`group`: the node whose frame it is drawn in) and its look (`style`: its
 *  colour, shape and border — ≡ the portal's editor). */
const NodeLook: React.FC<{ n: MapNode; view: StoryView; kg: string; off: boolean; kgSet(patch: NodePatch, label: string): unknown; applyKg: StoryInspectorProps['applyKg'] }> = ({ n, view, kg, off, kgSet, applyKg }) => {
  useLang();
  const [askKind, setAskKind] = useState(false);
  const inKg = view.map.nodes.filter((x) => x.kg === kg && x.ref && !x.missing);
  const byKey = new Map(inKg.map((x) => [x.key, x]));
  // a node it holds (its frame is this one, or a frame inside it) cannot be its frame
  const holds = (x: MapNode) => {
    const seen = new Set<string>();
    for (let g = x.group; g && !seen.has(g); g = byKey.get(g)?.group) {
      if (g === n.key) return true;
      seen.add(g);
    }
    return false;
  };
  const frames = inKg.filter((x) => x.key !== n.key && !holds(x)).sort((a, b) => (a.level || 1) - (b.level || 1) || a.label.localeCompare(b.label));
  const cur = n.group ? n.group.replace(/^#/, '') : n.groupBad || '';
  const style = n.style || {};
  const sameKind = n.kind ? inKg.filter((x) => x.key !== n.key && x.kind === n.kind) : [];
  const whole: KgStyleEdit = { color: style.color || '', shape: style.shape || '', border: style.border || '' };
  return (
    <>
      <Label>{t('Frame')}</Label>
      <Select size="small" fullWidth value={cur} displayEmpty disabled={off} onChange={(e) => void kgSet({ group: String(e.target.value) || null }, t('frame'))}
        sx={selectSx} MenuProps={menuProps} inputProps={{ 'aria-label': t('Frame') }} data-act="node-group">
        <MenuItem value="" sx={{ fontSize: 12.5 }}><i>{t('(in no frame)')}</i></MenuItem>
        {n.groupBad && <MenuItem value={n.groupBad} disabled sx={{ fontSize: 12.5 }}>⚠ #{n.groupBad}</MenuItem>}
        {frames.map((x) => (
          <MenuItem key={x.key} value={x.ref as string} sx={{ fontSize: 12.5 }}>{(x.level || 1) > 1 ? `${x.level} · ` : ''}<RichText text={x.label || (x.ref as string)} /></MenuItem>
        ))}
      </Select>
      <div className="mdp-ai-hint">{t('It is drawn inside the frame of that node (an upper node around the finer ones, say).')}</div>
      <Label>{t('Look')}</Label>
      <div className="mdp-story-swatches" role="radiogroup" aria-label={t('Colour')}>
        <button type="button" role="radio" aria-checked={!style.color} className={`none${!style.color ? ' on' : ''}`} style={{ '--sw': kindColor(n.kind) } as React.CSSProperties}
          disabled={off} title={t('The kind\'s colour')} data-color="" onClick={() => void kgSet({ style: { color: '' } }, t('colour'))} />
        {KG_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={style.color === c} className={style.color === c ? 'on' : ''} style={{ '--sw': KG_COLOR_HEX[c] } as React.CSSProperties}
            disabled={off} title={t(COLOR_NAMES[c])} data-color={c} onClick={() => void kgSet({ style: { color: c } }, t('colour'))} />
        ))}
      </div>
      <div className="mdp-story-row" style={{ marginTop: 6 }}>
        <label className="mdp-story-mini">
          <span>{t('Shape')}</span>
          <Select size="small" value={style.shape || 'box'} disabled={off} onChange={(e) => void kgSet({ style: { shape: String(e.target.value) as KgShape } }, t('shape'))}
            sx={{ ...selectSx, minWidth: 96 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Shape') }} data-act="node-shape">
            {KG_SHAPES.map((s) => <MenuItem key={s} value={s} sx={{ fontSize: 12.5 }}>{t(SHAPE_NAMES[s])}</MenuItem>)}
          </Select>
        </label>
        <label className="mdp-story-mini">
          <span>{t('Border')}</span>
          <Select size="small" value={style.border || 'solid'} disabled={off} onChange={(e) => void kgSet({ style: { border: String(e.target.value) as KgLine } }, t('border'))}
            sx={{ ...selectSx, minWidth: 96 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Border') }} data-act="node-border">
            {(Object.keys(LINE_NAMES) as KgLine[]).map((l) => <MenuItem key={l} value={l} sx={{ fontSize: 12.5 }}>{t(LINE_NAMES[l])}</MenuItem>)}
          </Select>
        </label>
      </div>
      {sameKind.length > 0 && !askKind && (
        <button type="button" className="mdp-ai-link" style={{ marginTop: 4 }} disabled={off} onClick={() => setAskKind(true)} data-act="look-kind">{t('Give this look to the nodes of the same kind')}</button>
      )}
      {askKind && (
        <div className="mdp-story-confirm" data-part="look-kind">
          <span>{sameKind.length === 1 ? t('Give this look to the other node of the kind “{kind}” too?', { kind: n.kind }) : t('Give this look to the {n} other nodes of the kind “{kind}” too?', { n: sameKind.length, kind: n.kind })}</span>
          <div className="mdp-story-row">
            <Button size="small" variant="contained" disableElevation sx={{ textTransform: 'none' }}
              onClick={() => { setAskKind(false); void applyKg(kg, sameKind.map((x) => ({ op: 'setNode' as const, id: x.ref as string, style: whole })), t('look')); }}>{t('Give it')}</Button>
            <Button size="small" sx={{ textTransform: 'none' }} onClick={() => setAskKind(false)}>{t('Cancel')}</Button>
          </div>
        </div>
      )}
    </>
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
  const kgs = res.knowledge.filter((k) => k.ok && !k.readOnly);
  const [intoKgRaw, setIntoKg] = useState('');
  const intoKg = kgs.some((k) => k.path === intoKgRaw) ? intoKgRaw : kgs[0]?.path || '';
  const links = view.map.edges.filter((e): e is KgEdge => e.type === 'kg' && (e.source === n.key || e.target === n.key));
  const labelOf = (k: string) => view.map.nodes.find((x) => x.key === k)?.label || entryRaw(k);
  const kgSet = (patch: Omit<Extract<KgOp, { op: 'setNode' }>, 'op' | 'id'>, label: string) => (n.kg && n.ref ? applyKg(n.kg, [{ op: 'setNode', id: n.ref, ...patch }], label) : Promise.resolve(null));
  const kgName = (path: string) => res.knowledge.find((k) => k.path === path)?.label || baseName(path);
  // the open findings of the graph's newest knowledge check that name this node (or a link of it)
  const nodeChecks = n.kg ? (res.knowledgeChecks || []).find((x) => x.path === n.kg && x.check) || null : null;
  const nodeFindings = nodeChecks?.check && n.ref
    ? nodeChecks.check.findings.filter((f) => f.status === 'open' && ((f.nodes || []).includes(n.ref as string) || (f.edge && (f.edge.source === n.ref || f.edge.target === n.ref))))
    : [];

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
      {p.onRouteTo && (
        <div className="mdp-story-row">
          <Button size="small" variant="outlined" disabled={busy} sx={{ textTransform: 'none' }} data-act="route-to"
            onClick={() => p.onRouteTo?.(n.key)}>{t('A new beat for it')}</Button>
          <span className="mdp-ai-muted" style={{ fontSize: 11.5 }}>{t('after {beat}', { beat: p.currentBeat ? beatName(view.beats.find((x) => x.id === p.currentBeat) || view.beats[view.beats.length - 1] || { n: 0, title: '' }) : view.beats.length ? beatName(view.beats[view.beats.length - 1]) : t('(the first beat)') })}</span>
        </div>
      )}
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
  const ro = readOnlyOf(res, kg);
  const off = busy || !!ro;
  const levels = Math.max(1, ...view.map.nodes.filter((x) => x.kg === kg).map((x) => x.level || 1));
  return (
    <div className="mdp-story-insp" data-part="node" data-key={n.key} data-readonly={ro ? '1' : undefined}>
      <div className="mdp-story-insp-head" style={{ '--kind': kindColor(n.kind) } as React.CSSProperties}>
        <span className="mdp-story-kindbar" />
        <span className="t">{n.label}</span>
      </div>
      <div className="mdp-ai-muted">#{ref} · <button type="button" className="mdp-ai-link" onClick={() => p.onOpenFile(kg)} title={kg}>{kgName(kg)}</button></div>
      {ro && <KgReadOnly why={ro} web={webOf(res, kg)} part="node" />}
      {n.aliases && n.aliases.length > 0 && <div className="mdp-ai-muted" data-part="aliases">{t('Former ids: {ids} (decks that name one still find it)', { ids: n.aliases.map((a) => `#${a}`).join(', ') })}</div>}
      {nodeChecks && nodeFindings.length > 0 && (
        <div className="mdp-story-kgcheck" data-part="node-findings">
          <div className="head"><span>{t('The knowledge check says')}</span></div>
          {nodeFindings.map((f) => <KgFindingRow key={f.i} f={f} path={nodeChecks.path} run={nodeChecks.check!.id} p={p} />)}
        </div>
      )}
      <Label>{t('Name')}</Label>
      <FieldEdit value={n.label} multiline={false} disabled={off} label={t('Name')} autoFocusToken={ro ? undefined : p.titleFocus} onCommit={(v) => { if (v) void kgSet({ label: v }, t('name')); }} />
      <Label>{t('Kind')}</Label>
      <div className="mdp-story-kinds">
        {QUICK_NODE_KINDS[view.lang].map((k) => (
          <button key={k} type="button" className={n.kind === k ? 'on' : ''} style={{ '--kind': kindColor(k) } as React.CSSProperties} disabled={off} onClick={() => void kgSet({ kind: n.kind === k ? '' : k }, t('kind'))}>{k}</button>
        ))}
      </div>
      {n.kind && !QUICK_NODE_KINDS[view.lang].includes(n.kind) && <div className="mdp-ai-muted" style={{ marginTop: 3 }}>{n.kind}</div>}
      <div className="mdp-story-row" style={{ marginTop: 6 }}>
        <label className="mdp-story-mini">
          <span>{t('Level')}</span>
          <Select size="small" value={String(n.level || 1)} disabled={off} onChange={(e) => void kgSet({ level: Number(e.target.value) === 1 ? null : Number(e.target.value) }, t('level'))}
            sx={{ ...selectSx, minWidth: 64 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Level') }} data-act="node-level">
            {Array.from({ length: Math.min(8, Math.max(levels, n.level || 1) + 1) }, (_, i) => i + 1).map((l) => (
              <MenuItem key={l} value={String(l)} sx={{ fontSize: 12.5 }}>{l === 1 ? t('1 (the trunk)') : String(l)}</MenuItem>
            ))}
          </Select>
        </label>
        <label className="mdp-story-mini">
          <span>{t('Origin')}</span>
          <Select size="small" value={n.origin || ''} disabled={off} displayEmpty onChange={(e) => void kgSet({ origin: String(e.target.value) }, t('origin'))}
            sx={{ ...selectSx, minWidth: 96 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Origin') }} data-act="node-origin">
            <MenuItem value="" sx={{ fontSize: 12.5 }}><i>{t('(not said)')}</i></MenuItem>
            {Object.keys(ORIGIN_NAMES).map((o) => <MenuItem key={o} value={o} sx={{ fontSize: 12.5 }}>{t(ORIGIN_NAMES[o])}</MenuItem>)}
          </Select>
        </label>
      </div>
      <div className="mdp-ai-hint">{t('Level 1 is the trunk of the field; a higher level is finer detail, shown when the map goes down to it.')}</div>
      <NodeLook n={n} view={view} kg={kg} off={off} kgSet={kgSet} applyKg={applyKg} />
      <Label>{t('In one line')}</Label>
      <FieldEdit value={n.summary} disabled={off} label={t('In one line')} placeholder={t('What it is, in one line')} onCommit={(v) => void kgSet({ summary: v }, t('summary'))} />
      <Label>{t('Content')}</Label>
      <FieldEdit value={n.content} lines minRows={2} disabled={off} label={t('Content')} placeholder={t('Definitions, formulas (TeX), examples… Markdown — Ctrl+Enter writes')} onCommit={(v) => void kgSet({ content: v }, t('content'))} />
      {n.content && <div className="mdp-story-preview"><RichText text={n.content} block /></div>}
      <Label>{t('Sources')}</Label>
      <FieldEdit value={n.sources} lines disabled={off} label={t('Sources')} placeholder={t('A textbook\'s section, a paper, an earlier deck… (one a line)')} onCommit={(v) => void kgSet({ sources: v }, t('sources'))} />
      <Label>{t('Pages (URLs)')}</Label>
      <FieldEdit value={n.urls || ''} lines disabled={off} label={t('Pages (URLs)')} placeholder={t('One a line: https://…, wiki:page, repo:namespace/name/path or [name](any of them) (Ctrl+Enter writes)')}
        onCommit={(v) => void kgSet({ urls: v }, t('pages'))} />
      <NodeLinks links={n.links} />
      <Label>{t('Tags')}</Label>
      <FieldEdit value={(n.tags || []).join(', ')} multiline={false} disabled={off} label={t('Tags')} placeholder={t('Words to find it by, comma-separated')}
        onCommit={(v) => void kgSet({ tags: v.split(/[,，、]/).map((x) => x.trim()).filter(Boolean) }, t('tags'))} />
      {!p.graphOnly && route}
      <Label>{t('Relations in the graph')}</Label>
      {!links.length && <div className="mdp-ai-muted">{ro ? t('None.') : t('None — drag the node\'s right dot to another node.')}</div>}
      {links.map((e, i) => {
        const out = e.source === n.key;
        const other = out ? e.target : e.source;
        const s = e.source.replace(/^#/, '');
        const tg = e.target.replace(/^#/, '');
        return (
          <div key={i} className="mdp-story-arrow">
            <span className={`sym kg ${e.line || 'solid'}`} title={`${t(LINE_NAMES[e.line || 'solid'])} · ${t(HEAD_NAMES[e.head || 'end'])}`}>{arrowSym(e.head || 'end', out)}</span>
            <button type="button" className="to" onClick={() => p.onSelect({ kind: 'link', kg: e.kg, source: s, target: tg, relation: e.relation })}>
              {labelOf(other)}{e.relation ? <span className="lab">（{e.relation}）</span> : <span className="lab unnamed">（{t('no name')}）</span>}
            </button>
            {!ro && (
              <button type="button" className="x" disabled={busy} aria-label={t('Remove the link')}
                onClick={() => void applyKg(e.kg, [{ op: 'removeEdge', source: s, target: tg, relation: e.relation }], t('remove a link'))}>×</button>
            )}
          </div>
        );
      })}
      <Label>{t('Id')}</Label>
      <FieldEdit value={ref} multiline={false} disabled={off} label={t('Id')}
        onCommit={async (v) => {
          if (!v || v === ref) return;
          const r = await kgSet({ newId: v }, t('rename'));
          if (!r || !r.changed) return;
          const named = beatsHere.length || sideHere.length || isGoal || isAssumed || view.branches.some((x) => x.knowledge.some((e) => e.key === n.key));
          if (named) await apply([{ op: 'renameRef', from: ref, to: v }], t('rename'));
          p.onSelect({ kind: 'node', key: `#${v}` });
        }} />
      <div className="mdp-ai-hint">{p.graphOnly
        ? t('The graph keeps #{id} as a former id: decks that name it still find it (and are told to rename it).', { id: ref })
        : t('Renamed here, the deck follows; the graph keeps #{id} as a former id, so other decks that name it still find it (and are told to rename it).', { id: ref })}</div>
      {!ro && (
        <DeleteButton label={t('Delete the node from the graph')}
          confirm={beatsHere.length ? t('Beats {beats} visit it — they will name an id no graph has.', { beats: beatsHere.map((b) => b.n).join(', ') }) : t('The node and its links go from {graph}.', { graph: baseName(kg) })}
          disabled={busy}
          onDelete={() => { void applyKg(kg, [{ op: 'removeNode', id: ref }], t('delete {name}', { name: n.label })); p.onSelect(null); }} />
      )}
    </div>
  );
};

/** A node's pages (the format's `urls`): a web address opens in the browser; `wiki:` and `repo:`
 *  name pages of the service the graph comes from, which MDP — tied to no host — shows as written. */
const NodeLinks: React.FC<{ links?: KgUrlLink[] }> = ({ links }) => {
  useLang();
  if (!links || !links.length) return null;
  return (
    <ul className="mdp-story-urls" data-part="urls">
      {links.map((l, i) => (
        <li key={i}>
          {l.href
            ? <a href={l.href} target="_blank" rel="noopener noreferrer" title={l.href}>{l.text}</a>
            : (
              <span className={`off ${l.kind}`}
                title={l.kind === 'bad'
                  ? t('Not in a form the graph takes: an https:// URL, wiki:page, repo:namespace/name/path or [name](any of them)')
                  : t('{item}: a page of the service the graph is kept on. MDP opens only web addresses (http://, https://).', { item: l.item })}>
                {l.kind !== 'bad' && <span className="kind">{l.kind}</span>}{l.text}
              </span>
            )}
        </li>
      ))}
    </ul>
  );
};

/** A relation's arrow as one sign, seen from the node: → / ← (one head), ↔ (both), — (none). */
const arrowSym = (head: KgHead, out: boolean) => (head === 'both' ? '↔' : head === 'none' ? '—' : out ? '→' : '←');

// ---- a link of a graph ----------------------------------------------------------------------

const LinkInspector: React.FC<StoryInspectorProps & { link: Extract<StorySel, { kind: 'link' }> }> = (p) => {
  useLang();
  const { link: l, view, applyKg, busy, res } = p;
  const labelOf = (k: string) => view.map.nodes.find((x) => x.key === k)?.label || k;
  const e = view.map.edges.find((x): x is KgEdge => x.type === 'kg' && x.kg === l.kg && x.source === `#${l.source}` && x.target === `#${l.target}` && x.relation === l.relation);
  const line: KgLine = e?.line || 'solid';
  const head: KgHead = e?.head || 'end';
  const ro = readOnlyOf(res, l.kg);
  const off = busy || !!ro;
  // the names to offer: this graph's (most used first, with the arrow they usually have), then the other graphs'
  const sugg = useMemo(() => relationSuggestions(view, l.kg), [view, l.kg]);
  const set = (patch: Omit<Extract<KgOp, { op: 'setEdge' }>, 'op' | 'source' | 'target' | 'relation'>, label: string) =>
    applyKg(l.kg, [{ op: 'setEdge', source: l.source, target: l.target, relation: l.relation, ...patch }], label);
  return (
    <div className="mdp-story-insp" data-part="link" data-readonly={ro ? '1' : undefined}>
      <div className="mdp-story-insp-head"><span className="t">{t('A relation of the knowledge graph')}</span></div>
      <div className="mdp-story-arrow">
        <button type="button" className="to" onClick={() => p.onSelect({ kind: 'node', key: `#${l.source}` })}>{labelOf(`#${l.source}`)}</button>
        <span className={`sym kg ${line}`}>{arrowSym(head, true)}</span>
        <button type="button" className="to" onClick={() => p.onSelect({ kind: 'node', key: `#${l.target}` })}>{labelOf(`#${l.target}`)}</button>
      </div>
      {ro && <KgReadOnly why={ro} web={webOf(res, l.kg)} part="link" />}
      <Label>{t('Relation')}</Label>
      <FieldEdit value={l.relation} multiline={false} disabled={off} label={t('Relation')} list="mdp-story-rel-list" placeholder={t('前提, 例, 一般化, 対比… (free words)')} autoFocusToken={ro ? undefined : p.titleFocus}
        onCommit={async (v) => {
          // a name the graph already uses: its usual arrow too, while this one still has the default
          const known = sugg.find((x) => x.name === v);
          const arrow = known && line === 'solid' && head === 'end' && (known.line !== line || known.head !== head) ? { line: known.line, head: known.head } : {};
          const r = await set({ newRelation: v, ...arrow }, t('relation'));
          if (r) p.onSelect({ ...l, relation: v });
        }} />
      <datalist id="mdp-story-rel-list">
        {sugg.map((x) => <option key={x.name} value={x.name}>{x.other ? t('in another graph') : `×${x.count}`}</option>)}
      </datalist>
      <div className="mdp-ai-hint">{t('Free words: what the relation means is what its words say — MDP reads no meaning into it; the AI\'s checks read the words. The names this graph already uses are offered as you type.')}</div>
      <div className="mdp-story-row" style={{ marginTop: 6 }}>
        <label className="mdp-story-mini">
          <span>{t('Line')}</span>
          <Select size="small" value={line} disabled={off} onChange={(ev) => void set({ line: ev.target.value as KgLine }, t('line'))}
            sx={{ ...selectSx, minWidth: 108 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Line') }} data-act="link-line">
            {(['solid', 'dashed', 'dotted', 'thick'] as KgLine[]).map((x) => (
              <MenuItem key={x} value={x} sx={{ fontSize: 12.5 }}><span className={`mdp-line-sample ${x}`} aria-hidden />{t(LINE_NAMES[x])}</MenuItem>
            ))}
          </Select>
        </label>
        <label className="mdp-story-mini">
          <span>{t('Head')}</span>
          <Select size="small" value={head} disabled={off} onChange={(ev) => void set({ head: ev.target.value as KgHead }, t('head'))}
            sx={{ ...selectSx, minWidth: 108 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Head') }} data-act="link-head">
            {(['end', 'both', 'none'] as KgHead[]).map((x) => (
              <MenuItem key={x} value={x} sx={{ fontSize: 12.5 }}><span className="mdp-head-sample" aria-hidden>{arrowSym(x, true)}</span>{t(HEAD_NAMES[x])}</MenuItem>
            ))}
          </Select>
        </label>
      </div>
      <div className="mdp-ai-hint">{t('The line and the head are its look only.')}</div>
      <div className="mdp-story-row" style={{ marginTop: 6 }}>
        <label className="mdp-story-mini">
          <span>{t('Origin')}</span>
          <Select size="small" value={e?.origin || ''} disabled={off} displayEmpty onChange={(ev) => void set({ origin: String(ev.target.value) }, t('origin'))}
            sx={{ ...selectSx, minWidth: 96 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Origin') }} data-act="link-origin">
            <MenuItem value="" sx={{ fontSize: 12.5 }}><i>{t('(not said)')}</i></MenuItem>
            {Object.keys(ORIGIN_NAMES).map((o) => <MenuItem key={o} value={o} sx={{ fontSize: 12.5 }}>{t(ORIGIN_NAMES[o])}</MenuItem>)}
          </Select>
        </label>
      </div>
      <Label>{t('Tags')}</Label>
      <FieldEdit value={(e?.tags || []).join(', ')} multiline={false} disabled={off} label={t('Tags')} placeholder={t('Words to find it by, comma-separated')}
        onCommit={(v) => void set({ tags: v.split(/[,，、]/).map((x) => x.trim()).filter(Boolean) }, t('tags'))} />
      <Label>{t('Note')}</Label>
      <FieldEdit value={e?.note || ''} disabled={off} label={t('Note')} placeholder={t('A word on this relation (optional)')} onCommit={(v) => void set({ note: v }, t('note'))} />
      {!ro && (
        <div className="mdp-story-row" style={{ marginTop: 8 }}>
          <Tooltip title={t('The relation the other way round')}>
            <span><Button size="small" variant="outlined" disabled={busy} sx={{ textTransform: 'none' }}
              onClick={async () => {
                const r = await set({ newSource: l.target, newTarget: l.source }, t('reverse the link'));
                if (r) p.onSelect({ ...l, source: l.target, target: l.source });
              }}>{t('Reverse')}</Button></span>
          </Tooltip>
        </div>
      )}
      {!ro && (
        <DeleteButton label={t('Delete the relation')} confirm={t('The relation goes from {graph}.', { graph: baseName(l.kg) })} disabled={busy}
          onDelete={() => { void applyKg(l.kg, [{ op: 'removeEdge', source: l.source, target: l.target, relation: l.relation }], t('remove a link')); p.onSelect(null); }} />
      )}
    </div>
  );
};

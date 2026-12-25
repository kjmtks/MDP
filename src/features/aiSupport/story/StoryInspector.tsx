import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, MenuItem, Select, TextField, Tooltip } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { RichText } from '../../review/RichText';
import { apiClient } from '../../../api/apiClient';
import type {
  KgApplyResult, KgCheckChangeResult, KgFinding, KgHead, KgLine, KgOp, KgUrlLink, KnowledgeChecksOfGraph, MapEdge, MapNode, StoryApplyResult, StoryBranch, StoryCheckRecord, StoryEntry, StoryFinding, StoryOp, StorySel, StoryStep, StoryView, StoryViewResult,
  TagKind,
} from './storyTypes';
import { KG_COLORS, KG_COLOR_HEX, KG_SHAPES, TAG_KINDS, kindColor, type KgShape, type KgStyleEdit } from './storyTypes';
import {
  BUDGET_VERDICT_NAMES, COLOR_NAMES, HEAD_NAMES, KG_KIND_NAMES, LINE_NAMES, ORIGIN_NAMES, PLAN_VERDICT_MARK, SHAPE_NAMES, QUICK_NODE_KINDS, SEVERITY_NAMES, TAG_KIND_MEANINGS, TAG_MARK, TAG_VERDICT_MARK, TAG_VERDICT_NAMES,
  aspectText, earlierHowText, entryRaw, findingText, noChecksWhy, pageLabel, pagesLabel, parseSidePath, readOnlyWhy, relationSuggestions, stepName, tagKindName, tagLabel, whenText,
} from './storyText';
import { BudgetField, PlanVerdict, StepPlanEditor } from './StepPlanEditor';
import { storyFieldSx as sx, storyMenuPaper, storySelectSx as selectSx } from './storyStyles';
import { SlidePicture } from './SlidePicture';
import { t, tRich, useLang } from '../../../i18n';

export interface StoryInspectorProps {
  res: StoryViewResult;
  view: StoryView;
  sel: StorySel;
  /** The preview's slide (1-based) and its step (its key). */
  currentSlide: number | null;
  currentStep: string | null;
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
  /** Changes when a step or a node was just made: its node / its name is put in edit. */
  titleFocus: number;
  /** The panel is narrow: the analysis is listed here (there is no list under the map). */
  narrow?: boolean;
  /** A node put on the route: a new step for it (after the selected or the last step). */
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
/** ② A story check's verdict on a step or on the story sheet. */
const StoryVerdictBox: React.FC<{ rec: StoryCheckRecord | null; what: 'step' | 'sheet'; note?: string; running?: boolean }> = ({ rec, what, note, running }) => {
  useLang();
  const v = rec ? rec.verdict : 'none';
  const head = !rec
    ? (running ? t('Not judged yet (the story check is running)') : t('Not in the newest story check'))
    : what === 'sheet'
      ? (rec.verdict === 'sound' ? t('The story sheet holds') : rec.verdict === 'weak' ? t('The story sheet holds, with weak points') : t('The story sheet does not hold'))
      : (rec.verdict === 'sound' ? t('This step holds in the story') : rec.verdict === 'weak' ? t('This step holds, but the audience will stumble') : t('The story breaks at this step'));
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

/** ② The newest story check in the overview: its numbers, the sheet, the steps that do not hold. */
const StoryCheckBox: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const sc = p.res.storyCheck || null;
  const v = p.view;
  if (!v.steps.length) return null;
  if (!sc) {
    return (
      <div data-part="story-check" data-state="none">
        <Label>{t('Story check')}</Label>
        <div className="mdp-ai-muted">{t('Not checked yet — an AI walks the route as the audience, step by step, without the slides.')}</div>
        {p.onAction && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('story-check')} data-act="story-check"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Check the story with AI…')}</button>}
      </div>
    );
  }
  const m = sc.metrics;
  const nowOf = new Map(sc.located.filter((l) => l.now).map((l) => [l.key, l.now as string]));
  const short = sc.steps.filter((s) => sc.records[s.key] && sc.records[s.key].verdict !== 'sound' && nowOf.has(s.key));
  const notCovered = sc.changedSteps.length + sc.unchecked.length + (sc.sheetChanged ? 1 : 0);
  return (
    <div data-part="story-check" data-run={sc.id} data-state={sc.status}>
      <Label>{t('Story check')}</Label>
      <div className="mdp-ai-muted">
        {whenText(sc.updatedAt || sc.at)} · {sc.status === 'running' ? t('recording…') : t('{sound} of {steps} steps hold · {weak} weak · {broken} broken', { sound: m.sound, steps: m.steps, weak: m.weak, broken: m.broken })}
        {notCovered > 0 && <> · <span title={t('The story changed after this check: these steps were judged in an older form, or not at all.')}>✎ {t('{n} not covered', { n: notCovered })}</span></>}
      </div>
      {sc.withSheet && <StoryVerdictBox rec={sc.sheet} what="sheet" running={sc.status === 'running'} note={sc.sheetChanged ? t('the sheet changed since') : sc.sheet?.carried ? t('carried from the check before') : undefined} />}
      {sc.overall?.line && <div className="mdp-story-quote">「{sc.overall.line}」</div>}
      {sc.overall?.retelling && <div className="mdp-story-retelling"><b>{t('As the audience would retell it')}</b><RichText text={sc.overall.retelling} block /></div>}
      {short.map((s) => {
        const rec = sc.records[s.key];
        const key = nowOf.get(s.key) as string;
        const step = v.steps.find((x) => x.key === key);
        return (
          <button key={s.key} type="button" className={`mdp-story-shortstep ${rec.verdict}`} data-step={key} onClick={() => p.onSelect({ kind: 'step', key })}>
            <span className="mk">{STORY_MARK[rec.verdict]}</span><span className="n">{step?.n ?? s.n}.</span><span className="ttl">{step ? step.entry.label : s.entry}</span><span className="ln">{rec.line}</span>
          </button>
        );
      })}
      {p.onAction && sc.status === 'done' && (
        <div className="mdp-story-row">
          {short.length > 0 && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('route-fix')} data-act="route-fix"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Mend the route there with AI…')}</button>}
          <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.(notCovered ? 'story-check-changed' : 'story-check')} data-act="story-check-again"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{notCovered ? t('Check the changed steps again…') : t('Check again…')}</button>
        </div>
      )}
    </div>
  );
};

// ---- the deck's tags (タグ付け): what the deck does with the graphs' nodes -----------------

type KindRow = { key: string; builtin: TagKind | null; name: string; meaning: string };
/** The kinds a node may get: the four built-in ones, then the deck's own. */
const kindRows = (view: StoryView): KindRow[] => [
  ...TAG_KINDS.map((b) => ({ key: b as string, builtin: b as TagKind | null, name: '', meaning: '' })),
  ...(view.tags?.kinds || []).filter((k) => !k.builtin).map((k) => ({ key: k.key, builtin: null, name: k.name, meaning: k.meaning })),
];
const kindTitle = (k: KindRow) => (k.builtin ? t(TAG_KIND_MEANINGS[k.builtin]) : k.meaning || k.name);
const kindMark = (b: TagKind | null) => (b ? TAG_MARK[b] : '#');

/** A small form: a kind of the deck's own — its name and what it means. */
const OwnKindForm: React.FC<{ busy: boolean; onMake(name: string, meaning: string): void; onCancel(): void; forNode?: string }> = ({ busy, onMake, onCancel, forNode }) => {
  useLang();
  const [name, setName] = useState('');
  const [meaning, setMeaning] = useState('');
  const ok = !!name.trim() && !!meaning.trim();
  const make = () => { if (ok) onMake(name.trim(), meaning.trim()); };
  return (
    <div className="mdp-story-form" data-part="own-kind" onKeyDown={(e) => e.stopPropagation()}>
      <TextField size="small" fullWidth autoFocus value={name} onChange={(e) => setName(e.target.value)} sx={sx} placeholder={t('Its name (e.g. 発展, 次回)')} inputProps={{ 'aria-label': t('Its name') }} />
      <TextField size="small" fullWidth value={meaning} onChange={(e) => setMeaning(e.target.value)} sx={{ ...sx, mt: 0.5 }} placeholder={t('What it means (e.g. touched on when there is time)')} inputProps={{ 'aria-label': t('What it means') }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); make(); } }} />
      <div className="mdp-story-row" style={{ marginTop: 4 }}>
        <Button size="small" variant="contained" disableElevation disabled={busy || !ok} sx={{ textTransform: 'none' }} onClick={make} data-act="own-kind-make">{forNode ? t('Make it and tag the node') : t('Make it')}</Button>
        <Button size="small" sx={{ textTransform: 'none' }} onClick={onCancel}>{t('Cancel')}</Button>
      </div>
    </div>
  );
};

/** The overview's tags: one row per kind (the four built-in ones always, then the deck's own) —
 *  its nodes as chips (× takes the tag away), "+" adds a node. */
const TagsBox: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const { view, apply, busy } = p;
  const [adding, setAdding] = useState<string | null>(null);
  const [own, setOwn] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const kinds = view.tags?.kinds || [];
  const rows = kindRows(view);
  const pick = (k: string) => { p.onSelect({ kind: 'node', key: k }); p.onShow([k]); };
  const rename = renameRef(p);
  const old = !!view.oldBeats;
  const fromSheet = kinds.some((k) => k.entries.some((e) => e.fromSheet));
  const tagged = view.tags?.nodes || 0;
  const canFromRoute = !tagged && view.steps.some((s) => !!s.entry.ref);
  return (
    <div data-part="tags">
      <Label right={p.onAction ? <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('tag-tool')} data-act="tags-on-map">🏷 {t('Tag the nodes on the map')}</button> : null}>{t('Tags')}</Label>
      <div className="mdp-ai-hint">{t('What this deck does with the graphs\' nodes: where it arrives, what it teaches, what it reviews briefly, what it takes as known — and kinds of its own. Known to the audience depends on the lectures before too.')}</div>
      {rows.map((k) => {
        const kv = kinds.find((x) => x.key === k.key);
        const entries = kv?.entries || [];
        const kindArg = k.builtin || k.name;
        return (
          <div key={k.key} className={`mdp-story-tagrow k-${k.builtin || 'own'}`} data-kind={k.key}>
            <div className="head" title={kindTitle(k)}>
              <span className="mk" aria-hidden>{kindMark(k.builtin)}</span>
              <span className="nm">{tagLabel(k)}</span>
              <span className="n">{entries.length}</span>
              {!k.builtin && k.meaning && <span className="mean">（{k.meaning}）</span>}
              <span style={{ flex: 1 }} />
              <button type="button" className="mdp-ai-link" disabled={busy} onClick={() => setAdding(adding === k.key ? null : k.key)} aria-label={t('Add a node to {tag}', { tag: tagLabel(k) })} data-act="tag-add">＋</button>
              {!k.builtin && (removing === k.key
                ? <><button type="button" className="mdp-ai-link danger" disabled={busy} onClick={() => { setRemoving(null); void apply([{ op: 'removeTagKind', kind: kindArg }], t('remove the kind {tag}', { tag: k.name })); }} data-act="kind-remove-yes">{t('Remove it and its tags')}</button><button type="button" className="mdp-ai-link" onClick={() => setRemoving(null)}>{t('Cancel')}</button></>
                : <button type="button" className="mdp-ai-link" disabled={busy} onClick={() => setRemoving(k.key)} aria-label={t('Remove the kind {tag}', { tag: k.name })} data-act="kind-remove">×</button>)}
            </div>
            {entries.length > 0 && (
              <EntryChips entries={entries} disabled={busy} onPick={pick} onRename={rename}
                onRemove={(e) => void apply([{ op: 'untag', node: e.raw, kind: kindArg }], t('take {tag} from {name}', { tag: tagLabel(k), name: e.label || e.raw }))} />
            )}
            {adding === k.key && (
              <EntryAdder view={view} listId={`mdp-story-tag-${k.key}`} disabled={busy} placeholder={t('{tag}: #id or words', { tag: tagLabel(k) })}
                onAdd={(e) => void apply([{ op: 'tag', kind: kindArg, node: e, ...(k.builtin ? { replace: true } : {}) }], t('tag {name} {tag}', { tag: tagLabel(k), name: e }))} />
            )}
          </div>
        );
      })}
      {own
        ? <OwnKindForm busy={busy} onCancel={() => setOwn(false)} onMake={(name, meaning) => { void apply([{ op: 'defineTag', kind: name, meaning }], t('a kind of tag: {name}', { name })).then((r) => { if (r) setOwn(false); }); }} />
        : <button type="button" className="mdp-ai-link" disabled={busy} onClick={() => setOwn(true)} data-act="own-kind">{t('A kind of the deck\'s own…')}</button>}
      {fromSheet && <div className="mdp-ai-hint" data-part="tags-from-sheet">{t('Read from the story sheet\'s ゴール / 前提 lines: the first tag changed here moves them into @tag lines.')}</div>}
      {canFromRoute && !old && p.onAction && (
        <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('route-to-tags')} data-act="route-to-tags">{t('Make tags from the route')}</button>
      )}
      <EarlierBox {...p} />
      <TagCheckBox {...p} />
    </div>
  );
};

/** The decks before this one in its folder that name one of its graphs (the lectures before): a
 *  tag check reads what they did with the same nodes. */
const EarlierBox: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const e = p.view.earlier;
  if (!e || (!e.decks.length && !e.note)) return null;
  return (
    <div data-part="earlier">
      <Label>{t('The lectures before')}</Label>
      {e.decks.map((d) => (
        <div key={d.path} className="mdp-story-earlier"><button type="button" className="mdp-ai-link" onClick={() => p.onOpenFile(d.path)} title={d.path}>{d.title || baseName(d.path)}</button></div>
      ))}
      {e.note && <div className="mdp-ai-muted">{e.note}</div>}
      <div className="mdp-ai-hint">{t('Decks before this one in its folder that use its graphs: what they taught or took as known is read with the tags (a node\'s inspector says what each did with it).')}</div>
    </div>
  );
};

/** The tag check in the overview: are the tags right for the audience and the lectures before,
 *  and what do the goals need that no tag names. */
const TagCheckBox: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const { res, view, apply, busy } = p;
  const tc0 = res.tagCheck || null;
  if (!(view.tags?.nodes)) return null;
  if (!tc0) {
    return (
      <div data-part="tag-check" data-state="none">
        <Label>{t('Tag check')}</Label>
        <div className="mdp-ai-muted">{t('Not checked yet — an AI judges each tag for the audience personas (and what the lectures before taught) and looks for what the goals need that no tag names.')}</div>
        {p.onAction && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('tag-check')} data-act="tag-check"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Check the tags with AI…')}</button>}
      </div>
    );
  }
  const m = tc0.metrics;
  const nowOf = new Map(tc0.located.filter((l) => l.now).map((l) => [l.key, l.now as string]));
  const short = tc0.nodes.filter((x) => tc0.records[x.key] && tc0.records[x.key].verdict !== 'right' && nowOf.has(x.key));
  const missing = tc0.missing.filter((x) => tc0.missingNow.includes(x.key));
  const notCovered = tc0.changedNodes.length + tc0.unchecked.length;
  const labelOf = (k: string) => view.map.nodes.find((x) => x.key === k)?.label || entryRaw(k);
  return (
    <div data-part="tag-check" data-run={tc0.id} data-state={tc0.status}>
      <Label>{t('Tag check')}</Label>
      <div className="mdp-ai-muted">
        {whenText(tc0.updatedAt || tc0.at)} · {tc0.status === 'running' ? t('recording…') : t('{right} of {nodes} tags right · {doubtful} doubtful · {wrong} wrong · {missing} missing', { right: m.right, nodes: m.nodes, doubtful: m.doubtful, wrong: m.wrong, missing: missing.length })}
        {notCovered > 0 && <> · <span title={t('The tags changed after this check: these nodes were judged with other tags, or not at all.')}>✎ {t('{n} not covered', { n: notCovered })}</span></>}
      </div>
      {tc0.overall?.line && <div className="mdp-story-quote">「{tc0.overall.line}」</div>}
      {short.map((x) => {
        const rec = tc0.records[x.key];
        const key = nowOf.get(x.key) as string;
        return (
          <button key={x.key} type="button" className={`mdp-story-shortstep ${rec.verdict}`} data-node={key} onClick={() => { p.onSelect({ kind: 'node', key }); p.onShow([key]); }}
            title={[t(TAG_VERDICT_NAMES[rec.verdict]), rec.suggestion || ''].filter(Boolean).join('\n')}>
            <span className="mk">{TAG_VERDICT_MARK[rec.verdict]}</span><span className="ttl">{labelOf(key)}</span><span className="ln">{rec.line}</span>
          </button>
        );
      })}
      {missing.length > 0 && (
        <div className="mdp-story-tagmissing" data-part="tag-missing">
          <b>{t('The goals need these, and no tag names them:')}</b>
          {missing.map((x) => {
            const b = (TAG_KINDS as readonly string[]).includes(x.kind || '') ? (x.kind as TagKind) : null;
            return (
              <div key={x.key} className="row">
                <button type="button" className="mdp-ai-link" onClick={() => { p.onSelect({ kind: 'node', key: x.key }); p.onShow([x.key]); }}>{labelOf(x.key)}</button>
                {x.why && <span className="mdp-ai-muted"> — {x.why}</span>}
                {(b || x.kind) && (
                  <button type="button" className="mdp-ai-link" disabled={busy} data-act="tag-missing"
                    onClick={() => void apply([{ op: 'tag', kind: b || (x.kind as string), node: entryRaw(x.key), ...(b ? { replace: true } : {}) }], t('tag {name} {tag}', { name: labelOf(x.key), tag: b ? tagKindName(b) : (x.kind as string) }))}>
                    {t('Tag it {tag}', { tag: b ? tagKindName(b) : (x.kind as string) })}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {p.onAction && tc0.status === 'done' && (
        <div className="mdp-story-row">
          {(short.length > 0 || missing.length > 0) && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('tags-fix')} data-act="tags-fix"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{short.length + missing.length === 1 ? t('Fix the tag found short with AI…') : t('Fix the {n} tags found short with AI…', { n: short.length + missing.length })}</button>}
          <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.(notCovered ? 'tag-check-changed' : 'tag-check')} data-act="tag-check-again"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{notCovered ? t('Check the changed tags again…') : t('Check again…')}</button>
        </div>
      )}
    </div>
  );
};

/** The overview's plan: the deck's time budget, the steps' plans together, a deck without a
 *  route, the Slide Plan panel. */
const PlanBox: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const { view, apply, busy } = p;
  const pl = view.plan;
  const steps = view.steps;
  const old = !!view.oldBeats;
  const toRealize = steps.filter((s) => s.plan?.slides != null && (s.plan.slides as number) > (s.slideCount ?? s.slides.length)).length;
  const budget = pl?.budget ?? null;
  return (
    <div data-part="plan">
      <Label right={p.onAction && !view.noRoute && steps.length > 0 ? <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('plan-open')} data-act="plan-open">{t('Open the slide plan')}</button> : null}>{t('Slide Plan')}</Label>
      {view.noRoute ? (
        <div className="mdp-ai-hint" data-part="no-route">
          {t('This deck goes without a route: its tags alone say what it does, and its slides are checked node by node against them.')}{' '}
          {p.onAction && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('route-again')} data-act="route-again">{t('Draw a route after all')}</button>}
        </div>
      ) : (
        <>
          {steps.length > 0 && pl && (
            <div className="mdp-ai-muted" data-part="plan-sum">
              {t('{planned} of {steps} steps planned', { planned: pl.steps, steps: steps.length })}
              {pl.slides > 0 && <> · {pl.slides === 1 ? t('1 slide') : t('{n} slides', { n: pl.slides })}</>}
              {pl.minutes > 0 && <> · {budget != null ? t('{minutes} of {budget} min', { minutes: Math.round(pl.minutes * 10) / 10, budget }) : t('{n} min', { n: Math.round(pl.minutes * 10) / 10 })}</>}
              {pl.over && <span className="mdp-story-over" title={t('The steps\' minutes are more than the deck\'s time')}> ⚠ {t('over the time')}</span>}
            </div>
          )}
          {!steps.length && !old && p.onAction && (
            <div className="mdp-ai-hint">{t('A plan is made step by step, once the route is drawn.')}{' '}
              <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('route-none')} data-act="route-none">{t('Go without a route (the slides follow the tags)')}</button>
            </div>
          )}
        </>
      )}
      <div className="mdp-story-row" style={{ alignItems: 'center' }}>
        <span className="mdp-ai-muted">{t('Time for the deck')}</span>
        <BudgetField value={budget} disabled={busy} onCommit={(v) => void apply([{ op: 'setDeckPlan', minutes: v }], t('time for the deck'))} />
        <span className="mdp-ai-muted">{t('min')}</span>
      </div>
      {toRealize > 0 && p.onAction && !view.noRoute && (
        <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('plan-realize')} data-act="plan-realize">{toRealize === 1 ? t('Prepare the slides the plan asks for (1 step)') : t('Prepare the slides the plan asks for ({n} steps)', { n: toRealize })}</button>
      )}
      {!view.noRoute && <PlanCheckBox {...p} />}
    </div>
  );
};

/** The plan check in the overview: does each step's plan fit the audience and the paradigms,
 *  and the whole the time. */
const PlanCheckBox: React.FC<StoryInspectorProps> = (p) => {
  useLang();
  const { res, view } = p;
  const pc = res.planCheck || null;
  if (!view.steps.length || !(view.plan?.steps)) return null;
  if (!pc) {
    return (
      <div data-part="plan-check" data-state="none">
        <Label>{t('Plan check')}</Label>
        <div className="mdp-ai-muted">{t('Not checked yet — an AI judges each step\'s care, slides and time for the audience and the paradigms, and the whole against the deck\'s time.')}</div>
        {p.onAction && <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('plan-check')} data-act="plan-check"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Check the plan with AI…')}</button>}
      </div>
    );
  }
  const m = pc.metrics;
  const nowOf = new Map(pc.located.filter((l) => l.now).map((l) => [l.key, l.now as string]));
  const short = pc.steps.filter((s) => pc.records[s.key] && pc.records[s.key].verdict !== 'fits' && nowOf.has(s.key));
  const notCovered = pc.changedSteps.length + pc.unchecked.length;
  return (
    <div data-part="plan-check" data-run={pc.id} data-state={pc.status}>
      <Label>{t('Plan check')}</Label>
      <div className="mdp-ai-muted">
        {whenText(pc.updatedAt || pc.at)} · {pc.status === 'running' ? t('recording…') : t('{fits} of {steps} plans fit · {more} want more · {less} less · {rethink} to rethink', { fits: m.fits, steps: m.steps, more: m.more, less: m.less, rethink: m.rethink })}
        {notCovered > 0 && <> · <span title={t('The plan changed after this check: these steps were judged with another plan, or not at all.')}>✎ {t('{n} not covered', { n: notCovered })}</span></>}
      </div>
      {pc.budget && (
        <div className={`mdp-story-verdict plan ${pc.budget.verdict === 'fits' ? 'fits' : 'more'}`} data-part="plan-budget-verdict" data-verdict={pc.budget.verdict}>
          <div className="head"><span className="mk">{pc.budget.verdict === 'fits' ? '✓' : pc.budget.verdict === 'over' ? '↑' : '↓'}</span><span className="v">{t(BUDGET_VERDICT_NAMES[pc.budget.verdict])}</span></div>
          {pc.budget.line && <div className="line">「{pc.budget.line}」</div>}
          {pc.budget.suggestion && <div className="sug"><RichText text={pc.budget.suggestion} /></div>}
        </div>
      )}
      {pc.overall?.line && <div className="mdp-story-quote">「{pc.overall.line}」</div>}
      {short.map((s) => {
        const rec = pc.records[s.key];
        const key = nowOf.get(s.key) as string;
        const step = view.steps.find((x) => x.key === key);
        return (
          <button key={s.key} type="button" className={`mdp-story-shortstep ${rec.verdict}`} data-step={key} onClick={() => p.onSelect({ kind: 'step', key })}>
            <span className="mk">{PLAN_VERDICT_MARK[rec.verdict]}</span><span className="n">{step?.n ?? s.n}.</span><span className="ttl">{step ? step.entry.label : s.entry}</span><span className="ln">{rec.line}</span>
          </button>
        );
      })}
      {p.onAction && pc.status === 'done' && (
        <div className="mdp-story-row">
          {(short.length > 0 || (pc.budget && pc.budget.verdict !== 'fits')) && (() => {
            const n = short.length + (pc.budget && pc.budget.verdict !== 'fits' ? 1 : 0);
            return <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('plan-fix')} data-act="plan-fix"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{n === 1 ? t('Change the plan where it does not fit with AI (1)…') : t('Change the plan where it does not fit with AI ({n})…', { n })}</button>;
          })()}
          <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.(notCovered ? 'plan-check-changed' : 'plan-check')} data-act="plan-check-again"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{notCovered ? t('Check the changed steps again…') : t('Check again…')}</button>
        </div>
      )}
    </div>
  );
};

/** A node's tags in this deck: the kinds to give or take, each tag's note (how it is meant here),
 *  a kind of the deck's own — what the route makes of them, and what the decks before did with it. */
const NodeTags: React.FC<StoryInspectorProps & { node: MapNode }> = (p) => {
  useLang();
  const { node: n, view, apply, busy } = p;
  const [own, setOwn] = useState(false);
  const tags = n.deckTags || [];
  const node = entryRaw(n.key);
  const name = n.label || node;
  const has = (key: string) => tags.some((x) => x.kind === key);
  const toggle = (k: KindRow) => {
    const kind = k.builtin || k.name;
    void apply([has(k.key) ? { op: 'untag', node, kind } : { op: 'tag', kind, node, ...(k.builtin ? { replace: true } : {}) }],
      has(k.key) ? t('take {tag} from {name}', { tag: tagLabel(k), name }) : t('tag {name} {tag}', { tag: tagLabel(k), name }));
  };
  const routed = view.steps.length > 0 && !view.noRoute;
  const visited = n.visits.length > 0;
  const known = tags.some((x) => x.builtin === 'known');
  const taught = tags.filter((x) => x.builtin === 'goal' || x.builtin === 'include' || x.builtin === 'review');
  const decks = view.earlier?.decks || [];
  const earlier = (n.earlier || []).filter((e) => decks[e.deck]);
  return (
    <div data-part="node-tags">
      <Label>{t('Tags in this deck')}</Label>
      <div className="mdp-story-tagpick" role="group" aria-label={t('Tags in this deck')}>
        {kindRows(view).map((k) => (
          <button key={k.key} type="button" className={`mdp-story-tagkind ${k.builtin ? `k-${k.builtin}` : 'k-own'}${has(k.key) ? ' on' : ''}`} aria-pressed={has(k.key)} disabled={busy} data-kind={k.key}
            title={kindTitle(k)} onClick={() => toggle(k)}>
            {k.builtin ? `${TAG_MARK[k.builtin]} ` : ''}{tagLabel(k)}
          </button>
        ))}
        {!own && <button type="button" className="mdp-ai-link" disabled={busy} onClick={() => setOwn(true)} data-act="node-own-kind">{t('A kind of the deck\'s own…')}</button>}
      </div>
      {own && (
        <OwnKindForm busy={busy} forNode={node} onCancel={() => setOwn(false)}
          onMake={(kname, meaning) => { void apply([{ op: 'tag', kind: kname, node, meaning }], t('tag {name} {tag}', { tag: kname, name })).then((r) => { if (r) setOwn(false); }); }} />
      )}
      {tags.map((tg) => (
        <div key={tg.kind} className={`mdp-story-tagnote k-${tg.builtin || 'own'}`} data-kind={tg.kind}>
          <span className="mk" aria-hidden>{kindMark(tg.builtin)}</span>
          <span className="nm">{tagLabel(tg)}</span>
          <div className="fld">
            <FieldEdit value={tg.note} multiline={false} disabled={busy} label={t('Note on {tag}', { tag: tagLabel(tg) })} placeholder={t('How it is meant here (e.g. 前回の授業)')}
              onCommit={(v) => void apply([{ op: 'tag', kind: tg.builtin || tg.name, node, note: v }], t('note on {tag}', { tag: tagLabel(tg) }))} />
          </div>
          {tg.fromSheet && <span className="mdp-ai-muted" title={t('Read from the story sheet\'s ゴール / 前提 lines: the first tag changed here moves them into @tag lines.')}>{t('from the sheet')}</span>}
        </div>
      ))}
      {routed && known && visited && (
        <div className="mdp-ai-hint" data-part="known-visited">
          {t('Tagged known, yet the route visits it (step {n}): review it then?', { n: n.visits.join(', ') })}{' '}
          <button type="button" className="mdp-ai-link" disabled={busy} data-act="make-review"
            onClick={() => void apply([{ op: 'tag', kind: 'review', node, replace: true }], t('tag {name} {tag}', { name, tag: tagKindName('review') }))}>{t('Make it review')}</button>
        </div>
      )}
      {routed && taught.length > 0 && !visited && (
        <div className="mdp-ai-hint" data-part="off-route">{t('Tagged {tag}, but on no step of the route', { tag: taught.map(tagLabel).join(', ') })}</div>
      )}
      {earlier.length > 0 && (
        <div data-part="node-earlier">
          <Label>{t('The lectures before')}</Label>
          {earlier.map((e) => (
            <div key={e.deck} className="mdp-story-earlier">
              <button type="button" className="mdp-ai-link" onClick={() => p.onOpenFile(decks[e.deck].path)} title={decks[e.deck].path}>{decks[e.deck].title || baseName(decks[e.deck].path)}</button>
              <span className="mdp-ai-muted">: {earlierHowText(e.how)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const StoryInspector: React.FC<StoryInspectorProps> = (p) => {
  const { view, sel } = p;
  if (sel?.kind === 'step') { const s = view.steps.find((x) => x.key === sel.key); if (s) return <StepInspector {...p} step={s} key={s.key} />; }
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
      <li>{t('Decks name its nodes as #id in their story (@knowledge, @step) and draw their routes through it in the Story panel; an AI reads and edits it with get_knowledge / patch_knowledge.')}</li>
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
  const tagged = view.tags?.nodes || 0;
  const pl = view.plan;
  return (
    <div className="mdp-story-insp" data-part="overview">
      <div className="mdp-story-insp-head"><span className="t">{res.deckTitle || baseName(res.deck)}</span></div>
      <div className="mdp-ai-muted">
        {[
          s.steps === 1 ? t('{n} step', { n: s.steps }) : t('{n} steps', { n: s.steps }),
          s.branches ? (s.branches === 1 ? t('{n} branch', { n: s.branches }) : t('{n} branches', { n: s.branches })) : '',
          s.kgNodes ? t('knowledge on the route: {visited} of {all}', { visited: s.visited, all: s.kgNodes }) : '',
          s.local ? t('{n} in no graph', { n: s.local }) : '',
        ].filter(Boolean).join(' · ')}
        {(tagged > 0 || view.noRoute) && <><br />{[
          tagged ? t('{n} node(s) tagged', { n: tagged }) : '',
          view.noRoute ? t('no route: tags only') : '',
          pl && pl.steps ? t('{planned} of {steps} steps planned', { planned: pl.steps, steps: s.steps }) : '',
        ].filter(Boolean).join(' · ')}</>}
        {s.goals > 0 && !view.noRoute && <><br />{t('Goals reached: {reached} of {all}', { reached: s.goalsReached, all: s.goals })}</>}
        {s.slidesInNoStep > 0 && <><br />{t('Slides on no step: {n}', { n: s.slidesInNoStep })}</>}
      </div>

      <Label>{t('Story sheet')}</Label>
      <FieldEdit
        value={sheet?.text || ''} lines minRows={3} disabled={busy}
        placeholder={t('What this deck is for, its opening scene, the audience\'s questions along the route and what should land, the conclusion said first, the deeper point kept for the end… (Ctrl+Enter writes)')}
        label={t('Story sheet')}
        onCommit={(v) => void apply([{ op: 'setSheet', text: v }], t('story sheet'))}
      />

      <Graphs {...p} />
      <TagsBox {...p} />
      <StoryCheckBox {...p} />
      <PlanBox {...p} />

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
            {candidates.map((c) => (
              <MenuItem key={c} value={c} sx={{ fontSize: 12.5 }} data-kg-candidate={c}>
                {c}{/\.mdpgitrepos(\/|$)/i.test(c) ? <span className="mdp-ai-muted" style={{ marginLeft: 6 }}>{t('read only (a git link)')}</span> : null}
              </MenuItem>
            ))}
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
      <li>{t('The map: the knowledge graphs\' nodes and relations (faint, each with its own line and head); the thick line is this deck\'s route through them, each node numbered by the steps that visit it; dashed lines are side paths and branches.')}</li>
      <li>{t('What the map shows: around the route, down to a level of the graphs (1 = the trunk), or all. +N on a node shows the nodes it is linked to.')}</li>
      <li>{tRich('Double-click the map: a new node in the graph · drag a node\'s right dot to another node: a link · to an empty place: a new linked node · <0>Delete</0> · <0>Ctrl+Z</0>', { 0: <kbd /> })}</li>
      <li>{t('A step is written on a slide (<!-- @step: #id -->): one node, numbered in the deck\'s order, running to the next step. The audience\'s questions and what should land go into the story sheet and the script.')}</li>
      <li>{t('An AI edits the same story with get_story / patch_story and the graphs with get_knowledge / patch_knowledge.')}</li>
    </ul>
  );
};

// ---- a step ------------------------------------------------------------------------------

/** The graphs' nodes offered while typing a node (`#id`, its name shown). */
const NodeOptions: React.FC<{ view: StoryView; id: string }> = ({ view, id }) => {
  const options = useMemo(() => view.map.nodes.filter((n) => n.ref && !n.missing), [view]);
  return <datalist id={id}>{options.map((n) => <option key={n.key} value={`#${n.ref}`}>{n.label}</option>)}</datalist>;
};

/** A node typed by its name (without #) is that node. */
const asEntry = (view: StoryView, s: string) => {
  const v = s.trim();
  if (!v || v.startsWith('#')) return v;
  const n = view.map.nodes.find((x) => x.ref && !x.missing && x.label === v);
  return n ? `#${n.ref}` : v;
};

const StepInspector: React.FC<StoryInspectorProps & { step: StoryStep }> = (p) => {
  useLang();
  const { step: s, view, apply, busy } = p;
  const [sideText, setSideText] = useState('');
  const old = !!view.oldBeats;
  const off = busy || old;
  const node = view.map.nodes.find((x) => x.key === s.entry.key) || null;
  const cur = p.currentSlide;
  const curSlide = cur != null ? view.slides[cur - 1] : null;
  const canStartHere = cur != null && cur !== s.slide && !!curSlide && !curSlide.cover && !view.branches.some((x) => x.slide === cur);
  const listId = `mdp-story-n-${s.n}`;
  const addSide = () => {
    const sp = parseSidePath(sideText);
    if (!sp) return;
    void apply([{ op: 'addSidePath', step: s.key, path: sp.path, label: sp.label || undefined }], t('side path'));
    setSideText('');
  };
  // the other steps that visit the same node (a node may be passed more than once)
  const again = view.steps.filter((x) => x.key !== s.key && x.entry.key === s.entry.key);
  const prev = view.steps[s.n - 2] || null;
  const next = view.steps[s.n] || null;
  const name = (x: StoryStep) => x.entry.label || x.entry.raw || t('(no node)');
  return (
    <div className="mdp-story-insp" data-part="step" data-step={s.key}>
      <div className={`mdp-story-insp-head${s.entry.ref ? '' : ' local'}`} style={{ '--kind': kindColor(node?.kind || '') } as React.CSSProperties}>
        <span className="mdp-story-badge">{s.n}</span>
        <span className="t">{name(s)}</span>
      </div>
      {old && <div className="mdp-ai-hint" data-part="step-old">{t('The deck still has its story in the old form (@beat): convert it to steps to change the route here.')}</div>}
      <div className="mdp-story-steps-near">
        {prev ? <button type="button" className="mdp-ai-link" onClick={() => p.onSelect({ kind: 'step', key: prev.key })} data-act="step-prev">← {prev.n}. {name(prev)}</button> : <span className="mdp-ai-muted">{t('(the first step)')}</span>}
        {next ? <button type="button" className="mdp-ai-link" onClick={() => p.onSelect({ kind: 'step', key: next.key })} data-act="step-next">{next.n}. {name(next)} →</button> : <span className="mdp-ai-muted">{t('(the last step)')}</span>}
      </div>

      <Label>{t('Node')}</Label>
      <EntryChips entries={[s.entry]} disabled={off} onPick={(k) => { p.onSelect({ kind: 'node', key: k }); p.onShow([k]); }} onRename={renameRef(p)} />
      <FieldEdit value={s.entry.raw} multiline={false} disabled={off} label={t('Node')} list={listId} autoFocusToken={p.titleFocus}
        placeholder={t('#id of a node, or the deck\'s own words (Enter writes)')}
        onCommit={(v) => { const e = asEntry(view, v); if (e && e !== s.entry.raw) void apply([{ op: 'setStep', step: s.key, entry: e }], t('node')); }} />
      <NodeOptions view={view} id={listId} />
      <div className="mdp-ai-hint">{s.entry.ref
        ? t('One node of a knowledge graph a step — a note in brackets says how it is taken here: #var（再訪）.')
        : t('The deck\'s own words, in no knowledge graph (drawn in a dotted box). Put them into a graph from the node\'s inspector to use them in other decks too.')}</div>
      {node?.summary && <div className="mdp-story-preview" data-part="step-summary"><RichText text={node.summary} /></div>}
      {again.length > 0 && (
        <div className="mdp-ai-muted" data-part="step-again">
          {t('The route passes this node again:')}{' '}
          {again.map((x) => <button key={x.key} type="button" className="mdp-ai-link" onClick={() => p.onSelect({ kind: 'step', key: x.key })}>{t('step {n}', { n: x.n })}</button>)}
        </div>
      )}
      {(s.deckTags || []).length > 0 && (
        <div className="mdp-story-tagline" data-part="step-tags">
          <span className="mdp-ai-muted">{t('Its node\'s tags:')}</span>
          {(s.deckTags || []).map((tg) => (
            <span key={tg.kind} className={`mdp-story-tagkind small on ${tg.builtin ? `k-${tg.builtin}` : 'k-own'}`} title={tg.note || (tg.builtin ? t(TAG_KIND_MEANINGS[tg.builtin]) : '')}>
              {tg.builtin ? `${TAG_MARK[tg.builtin]} ` : ''}{tagLabel(tg)}{tg.note ? `（${tg.note}）` : ''}
            </span>
          ))}
        </div>
      )}

      {!old && !view.noRoute && (
        <div data-part="step-plan-box">
          <Label right={p.onAction ? <button type="button" className="mdp-ai-link" onClick={() => p.onAction?.('plan-open')} data-act="plan-open-step">{t('The whole plan')}</button> : null}>{t('Plan')}</Label>
          <StepPlanEditor step={s} lang={view.lang} busy={busy} apply={apply} />
          <PlanVerdict check={p.res.planCheck} step={s} busy={busy} apply={apply} />
        </div>
      )}

      <Label right={canStartHere && !old ? <button type="button" className="mdp-ai-link" disabled={busy} data-act="step-here" onClick={() => void apply([{ op: 'setStepSlide', step: s.key, slide: cur as number }], t('move the step'))}>{t('Start it at {page}', { page: pageLabel(view, cur) })}</button> : null}>
        {t('Slides')}{s.slides.length ? ` · ${pagesLabel(view, s.slides)}` : ''}
      </Label>
      {s.skeleton && <div className="mdp-ai-hint">{t('No slide made yet — only the step is there.')}</div>}
      {s.shared && <div className="mdp-ai-hint">{t('Other steps start on the same slide: it shows them together.')}</div>}
      <StepCheck {...p} step={s} />
      <div className="mdp-story-chips">
        {s.slides.map((x) => (
          <button key={x} type="button" className={`mdp-story-page${x === cur ? ' cur' : ''}`} data-peek-slide={x} data-peek-caption={`${pageLabel(view, x)} — ${view.slides[x - 1]?.heading || t('(no heading)')}`} onClick={() => p.onGoto(x)}>{pageLabel(view, x)}</button>
        ))}
      </div>

      <Label>{t('Side paths (dashed)')}</Label>
      {s.sidePaths.map((sp, i) => (
        <div key={i} className="mdp-story-arrow">
          <span className="sym side">⇢</span>
          <span className="to">{sp.path.map((e) => e.label || e.raw).join(' → ')}{sp.label ? <span className="lab">（{sp.label}）</span> : null}</span>
          <button type="button" className="x" disabled={off} onClick={() => void apply([{ op: 'removeSidePath', step: s.key, index: i }], t('remove a side path'))} aria-label={t('Remove')}>×</button>
        </div>
      ))}
      <div className="mdp-story-adder">
        <input value={sideText} placeholder={t('#b（what it is for） — off this step\'s node; #a → #b goes on through #a')} aria-label={t('A side path')} disabled={off} list={listId}
          onChange={(e) => setSideText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addSide(); } e.stopPropagation(); }} />
        <button type="button" className="mdp-ai-link" disabled={off || !parseSidePath(sideText)} onClick={addSide}>{t('Add')}</button>
      </div>
      <div className="mdp-ai-hint">{t('Something to keep in mind off the route — a related topic, a later lecture — drawn dashed; no slide needed.')}</div>

      {s.beat && (
        <>
          <Label>{t('From the old beat')}</Label>
          <div className="mdp-ai-muted" data-part="step-beat">
            {s.beat.n}. {s.beat.title || t('(untitled)')}{s.beat.kind ? ` · ${s.beat.kind}` : ''}
            {s.beat.fields.filter((f) => f.value && f.role !== 'knowledge' && f.role !== 'branch' && f.role !== 'kind').map((f, i) => (
              <div key={i}><b>{f.label}:</b> <RichText text={f.value} /></div>
            ))}
          </div>
          <div className="mdp-ai-hint">{t('Converting to steps keeps these words in the story sheet.')}</div>
        </>
      )}
      {s.extra && s.extra.length > 0 && (
        <>
          <Label>{t('Other lines of the mark')}</Label>
          <div className="mdp-ai-muted" data-part="step-extra">
            {s.extra.map((f, i) => <div key={i}><b>{f.label}:</b> <RichText text={f.value} /></div>)}
          </div>
          <div className="mdp-ai-hint">{t('A step holds only its node and its side paths: write the audience\'s question and what should land into the story sheet or the script.')}</div>
        </>
      )}
      {s.notes && s.notes.length > 0 && (<><Label>{t('Notes')}</Label><div className="mdp-ai-muted">{s.notes.map((n, i) => <div key={i}><RichText text={n} /></div>)}</div></>)}
      <Label>{t('On the slides')}</Label>
      <SlidePics slides={s.slides} view={view} currentSlide={cur} onGoto={p.onGoto} />
      {p.onAction && !old && (
        <button type="button" className="mdp-ai-link" style={{ marginTop: 6 }} onClick={() => p.onAction?.('gen-step')} data-act="gen-step">
          <span className="mdp-story-ai-mark" aria-hidden>✦</span>{s.skeleton ? t('Make the slides of step {n} with AI…', { n: s.n }) : t('Remake the slides of step {n} with AI…', { n: s.n })}
        </button>
      )}
      {!old && (
        <DeleteButton label={t('Remove the step')} confirm={t('The step goes; its slides stay (a slide that held only the step goes too).')} disabled={busy}
          onDelete={() => { void apply([{ op: 'removeStep', step: s.key }], t('remove {name}', { name: stepName(s) })); p.onSelect(null); }} />
      )}
    </div>
  );
};

/** What the newest checks said of a step: the story check (②, its place in the route: does
 *  it hold for the audience) and the slide check (③, its slides: do they carry it) — and who
 *  fell short on its slides in the newest audience check. */
const StepCheck: React.FC<StoryInspectorProps & { step: StoryStep }> = (p) => {
  useLang();
  const { step: s, res, view } = p;
  const stc = res.storyCheck || null;
  const sc = res.slideCheck || null;
  const sloc = stc ? stc.located.find((l) => l.now === s.key) : null;
  const srec = stc && sloc ? stc.records[sloc.key] || null : null;
  const loc = sc ? sc.located.find((l) => l.now === s.key) : null;
  const rec = sc && loc ? sc.records[loc.key] : null;
  const lows = (res.audienceShort || []).filter((x) => s.slides.includes(x.slide));
  if (!stc && !sc && !lows.length) return null;
  const storyNote = stc ? [
    t('Story check {when}', { when: whenText(stc.updatedAt || stc.at) }),
    sloc?.changed ? t('the route changed here since') : '',
    srec?.carried ? t('carried from the check before') : '',
  ].filter(Boolean).join(' · ') : '';
  return (
    <div className="mdp-story-checkbox" data-part="step-check">
      {stc && <StoryVerdictBox rec={srec} what="step" running={stc.status === 'running'} note={storyNote} />}
      {sc && (
        <div className={`mdp-story-verdict ${rec ? rec.verdict : 'none'}`} data-verdict={rec ? rec.verdict : 'none'} data-check="slides">
          <div className="head">
            <span className="mk">{rec ? (rec.verdict === 'met' ? '✓' : rec.verdict === 'partly' ? '△' : '✗') : '○'}</span>
            <span className="v">{rec ? (rec.verdict === 'met' ? t('The slides carry this step') : rec.verdict === 'partly' ? t('The slides carry part of this step') : t('The slides do not carry this step')) : sc.status === 'running' ? t('Not checked yet (the slide check is running)') : t('Not in the newest slide check')}</span>
          </div>
          {rec?.line && <div className="line">「{rec.line}」</div>}
          {rec?.missing && rec.missing.length > 0 && <div className="row"><b>{t('Missing')}</b>{rec.missing.map((m, i) => <span key={i} className="chip">{aspectText(m)}</span>)}</div>}
          {rec?.drift && rec.drift.length > 0 && <div className="row"><b>{t('Besides the step')}</b><span>{rec.drift.join(' · ')}</span></div>}
          {rec?.suggestion && <div className="sug"><RichText text={rec.suggestion} /></div>}
          <div className="when">{t('Slide check {when}', { when: whenText(sc.updatedAt || sc.at) })}{loc?.changed ? ` · ${t('the slides changed since')}` : ''}{rec?.carried ? ` · ${t('carried from the check before')}` : ''}</div>
        </div>
      )}
      {lows.length > 0 && (
        <div className="mdp-story-lows" data-part="step-lows">
          {lows.map((x) => (
            <div key={x.slide} className="row">
              <button type="button" className="mdp-story-page" onClick={() => p.onGoto(x.slide)}>{pageLabel(view, x.slide)}</button>
              <span>▼ {x.short.map((y) => `${y.name} ${y.value} / ${y.target}`).join(', ')}{x.changed ? ` (${t('changed since the check')})` : ''}</span>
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
      <Select size="small" fullWidth value={x.fromStep != null && view.steps[x.fromStep - 1] ? view.steps[x.fromStep - 1].key : ''} disabled={busy || !!view.oldBeats}
        onChange={(e) => set({ from: String(e.target.value) || null }, t('goes off from'))} sx={selectSx} MenuProps={menuProps} inputProps={{ 'aria-label': t('Goes off from') }} displayEmpty>
        <MenuItem value="" sx={{ fontSize: 12.5 }}><i>{x.from && x.fromStep == null ? `⚠ ${x.from}` : t('(no step)')}</i></MenuItem>
        {view.steps.map((s) => <MenuItem key={s.key} value={s.key} sx={{ fontSize: 12.5 }}>{stepName(s)}</MenuItem>)}
      </Select>
      <div className="mdp-ai-hint">{t('Written as the step\'s node (- から: #id): it stays right when steps are added or moved.')}</div>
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
  const stepsHere = view.steps.filter((s) => s.entry.key === n.key);
  const sideHere = view.steps.filter((s) => !stepsHere.includes(s) && s.sidePaths.some((sp) => sp.path.some((e) => e.key === n.key)));
  const [toStep, setToStep] = useState<string>(p.currentStep || '');
  // a side path to it may go off any step that is not itself on it (nor already points at it)
  const sideable = view.steps.filter((s) => s.entry.key !== n.key && !sideHere.includes(s));
  const target = sideable.some((s) => s.key === toStep) ? toStep : (sideable.find((s) => s.key === p.currentStep)?.key || sideable[0]?.key || '');
  const old = !!view.oldBeats;
  const after = p.currentStep ? view.steps.find((x) => x.key === p.currentStep) || null : view.steps[view.steps.length - 1] || null;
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
      {!stepsHere.length && !sideHere.length && <div className="mdp-ai-muted">{t('No step visits it.')}</div>}
      {stepsHere.map((s) => (
        <div key={s.key} className="mdp-story-arrow">
          <span className="sym route">{s.n}</span>
          <button type="button" className="to" onClick={() => p.onSelect({ kind: 'step', key: s.key })}>{t('step {n}', { n: s.n })}{s.entry.note ? <span className="lab">（{s.entry.note}）</span> : null}<span className="lab"> · {pagesLabel(view, s.slides)}</span></button>
        </div>
      ))}
      {sideHere.map((s) => (
        <div key={`s-${s.key}`} className="mdp-story-arrow">
          <span className="sym side">⇢</span>
          <button type="button" className="to" onClick={() => p.onSelect({ kind: 'step', key: s.key })}>{t('side path of step {n}', { n: s.n })}</button>
        </div>
      ))}
      {p.onRouteTo && !old && (
        <div className="mdp-story-row">
          <Button size="small" variant="outlined" disabled={busy} sx={{ textTransform: 'none' }} data-act="route-to"
            onClick={() => p.onRouteTo?.(n.key)}>{stepsHere.length ? t('A step for it again') : t('A new step for it')}</Button>
          <span className="mdp-ai-muted" style={{ fontSize: 11.5 }}>{after ? t('after {step}', { step: stepName(after) }) : t('(the first step)')}</span>
        </div>
      )}
      {sideable.length > 0 && !old && (
        <div className="mdp-story-row">
          <Select size="small" value={target} disabled={busy} onChange={(e) => setToStep(String(e.target.value))} sx={{ ...selectSx, flex: 1, minWidth: 0 }} MenuProps={menuProps} inputProps={{ 'aria-label': t('Step') }}>
            {sideable.map((s) => <MenuItem key={s.key} value={s.key} sx={{ fontSize: 12.5 }}>{stepName(s)}{s.key === p.currentStep ? ` ${t('(this slide)')}` : ''}</MenuItem>)}
          </Select>
          <Button size="small" variant="outlined" disabled={busy || !target} sx={{ textTransform: 'none', flexShrink: 0 }} data-act="side-to"
            title={t('A dashed side path from that step\'s node to this one: kept in mind there, no slide of its own')}
            onClick={() => void apply([{ op: 'addSidePath', step: target, path: [entryRaw(n.key)] }], t('side path'))}>{t('Keep it in mind there')}</Button>
        </div>
      )}
      <NodeTags {...p} node={n} />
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
      <Label>{t('Keywords')}</Label>
      <FieldEdit value={(n.tags || []).join(', ')} multiline={false} disabled={off} label={t('Keywords')} placeholder={t('Words to find it by, comma-separated')}
        onCommit={(v) => void kgSet({ tags: v.split(/[,，、]/).map((x) => x.trim()).filter(Boolean) }, t('keywords'))} />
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
          const named = stepsHere.length || sideHere.length || (n.deckTags || []).length || n.goal || n.assumed || view.branches.some((x) => x.knowledge.some((e) => e.key === n.key));
          if (named) await apply([{ op: 'renameRef', from: ref, to: v }], t('rename'));
          p.onSelect({ kind: 'node', key: `#${v}` });
        }} />
      <div className="mdp-ai-hint">{p.graphOnly
        ? t('The graph keeps #{id} as a former id: decks that name it still find it (and are told to rename it).', { id: ref })
        : t('Renamed here, the deck follows; the graph keeps #{id} as a former id, so other decks that name it still find it (and are told to rename it).', { id: ref })}</div>
      {!ro && (
        <DeleteButton label={t('Delete the node from the graph')}
          confirm={stepsHere.length ? t('Steps {steps} visit it — they will name an id no graph has.', { steps: stepsHere.map((s) => s.n).join(', ') }) : t('The node and its links go from {graph}.', { graph: baseName(kg) })}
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
      <Label>{t('Keywords')}</Label>
      <FieldEdit value={(e?.tags || []).join(', ')} multiline={false} disabled={off} label={t('Keywords')} placeholder={t('Words to find it by, comma-separated')}
        onCommit={(v) => void set({ tags: v.split(/[,，、]/).map((x) => x.trim()).filter(Boolean) }, t('keywords'))} />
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

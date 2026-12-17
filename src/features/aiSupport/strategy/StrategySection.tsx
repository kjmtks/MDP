import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton, ListSubheader, Menu, MenuItem, Popover, Select, TextField, Tooltip } from '@mui/material';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import RestoreOutlinedIcon from '@mui/icons-material/RestoreOutlined';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { requestAiJob, langOf } from '../jobs/aiJobRequest';
import { JOB_KIND_MINUTES } from '../jobs/jobTypes';
import { storyFieldSx, storyMenuPaper, storySelectSx } from '../story/storyStyles';
import { strategyApi, useStrategy, useStrategyList, useStrategyMeta, useStrategyRuns } from './useStrategies';
import { StrategyInspector } from './StrategyInspector';
import { RunRecord } from './StrategyRunView';
import type { ArrowHandle, StrategyGraphHandle } from './StrategyGraph';
import type { StepType, StrategyBrief, StrategyDef, StrategyEdge, StrategyProblem, StrategyRunSummary } from './strategyTypes';
import { TYPE_COLORS, TYPE_ORDER } from './strategyTypes';
import { addStep, blankStrategy, connect, removeStep, takenArrows } from './strategyEdit';
import './strategy.css';

const StrategyGraph = lazy(() => import('./StrategyGraph'));

const MODE_KEY = 'mdp.strategy.mode';
const NAME_KEY = 'mdp.strategy.name';
const WIDE = 760;
const readLs = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const writeLs = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
const isField = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]');
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const baseName = (p: string) => p.split('/').pop() || p;
const when = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const menuPaper = { slotProps: { paper: { sx: { ...storyMenuPaper.sx, maxHeight: 420 } } } };
const STATUS_TEXT: Record<string, string> = { running: 'running', done: 'done', stopped: 'stopped', failed: 'failed' };

type Draft = { key: string; def: StrategyDef; base: string | null; dirty: boolean; undo: StrategyDef[]; redo: StrategyDef[] };

/** The Strategy panel: a folder's generation strategies (`.mdp/strategy/*.json` and the
 *  built-in ones) as flowcharts to design, and the runs on the previewed deck to follow —
 *  the step it is at lit, the way it went, the numbers by round. A run is asked of an AI
 *  as a job (the confirmation says what, how long, where); MDP keeps its state and decides
 *  its branches. `max` = the panel's maximize switch. */
export const StrategySection: React.FC<{ max?: { on: boolean; toggle: () => void } }> = ({ max }) => {
  const p = usePreview();
  const ai = p.aiSupport;
  const chain = useMemo(() => ai?.scopeDirs || [], [ai?.scopeDirs]);
  const nearest = chain.at(-1) || '.mdp';
  const deck = ai?.deckPath || null;
  const meta = useStrategyMeta();
  const { list, error: listError } = useStrategyList(chain);

  const [message, setMessage] = useState<{ level: 'error' | 'info'; text: string } | null>(null);
  const [mode, setModeState] = useState<'design' | 'runs'>(() => (readLs(MODE_KEY, 'design') === 'runs' ? 'runs' : 'design'));
  // a passing word of the other mode goes with it (an error stays until OK)
  const setMode = (m: 'design' | 'runs') => { setModeState(m); writeLs(MODE_KEY, m); setMessage((x) => (x?.level === 'info' ? null : x)); };
  const [nameRaw, setNameState] = useState<string | null>(() => readLs(NAME_KEY, '') || null);
  const setName = (n: string | null) => { setNameState(n); writeLs(NAME_KEY, n || ''); };
  // the one asked for, else the folder's first, else the first built-in
  const name = useMemo(() => {
    if (!list) return nameRaw;
    if (nameRaw && list.some((s) => s.name === nameRaw)) return nameRaw;
    return list[0]?.name || null;
  }, [list, nameRaw]);
  const info: StrategyBrief | null = list?.find((s) => s.name === name) || null;
  const { full, error: fullError } = useStrategy(chain, name);
  const readOnly = !!full?.builtin;

  // ---- the draft (what the editor shows; saved by the person) -------------------------
  const loadedKey = full ? `${full.name}\n${full.path || 'built-in'}\n${full.text ?? JSON.stringify(full.def)}` : '';
  const [draft, setDraft] = useState<Draft | null>(null);
  const [diskChanged, setDiskChanged] = useState(false);
  // the file as loaded: the draft follows it while the person has changed nothing
  const [seenKey, setSeenKey] = useState('');
  if (full && full.def && seenKey !== loadedKey) {
    const sameStrategy = draft && seenKey.split('\n')[1] === loadedKey.split('\n')[1] && seenKey.split('\n')[0] === loadedKey.split('\n')[0];
    setSeenKey(loadedKey);
    if (draft && draft.dirty && sameStrategy) setDiskChanged(true);
    else { setDraft({ key: loadedKey, def: full.def, base: full.text ?? null, dirty: false, undo: [], redo: [] }); setDiskChanged(false); }
  }
  const def = draft?.def || full?.def || null;

  const change = useCallback((next: StrategyDef) => {
    setDraft((d) => (d && next !== d.def ? { ...d, def: next, dirty: true, undo: [...d.undo, d.def].slice(-80), redo: [] } : d));
  }, []);
  const undo = useCallback(() => setDraft((d) => (d && d.undo.length ? { ...d, def: d.undo.at(-1)!, undo: d.undo.slice(0, -1), redo: [...d.redo, d.def], dirty: true } : d)), []);
  const redo = useCallback(() => setDraft((d) => (d && d.redo.length ? { ...d, def: d.redo.at(-1)!, redo: d.redo.slice(0, -1), undo: [...d.undo, d.def], dirty: true } : d)), []);
  const revert = () => { if (full?.def) { setDraft({ key: loadedKey, def: full.def, base: full.text ?? null, dirty: false, undo: [], redo: [] }); setDiskChanged(false); } };

  // the draft checked by MDP (the one place that knows the rules)
  const [checked, setChecked] = useState<{ name: string; def: StrategyDef; problems: StrategyProblem[]; edges: StrategyEdge[] } | null>(null);
  useEffect(() => {
    if (!def || !name) return undefined;
    let live = true;
    const t = window.setTimeout(() => {
      strategyApi.check(def, name).then((r) => { if (live) setChecked({ name, def, problems: r.problems, edges: r.edges }); }).catch(() => {});
    }, 120);
    return () => { live = false; window.clearTimeout(t); };
  }, [def, name]);
  const fresh = checked && checked.def === def ? checked : null;
  const pending = draft?.dirty && checked && checked.name === name ? checked : null;
  const problems = useMemo(() => fresh?.problems ?? pending?.problems ?? full?.problems ?? [], [fresh, pending, full]);
  const edges = useMemo(() => fresh?.edges ?? pending?.edges ?? full?.edges ?? [], [fresh, pending, full]);
  const flags = useMemo(() => {
    const out: Record<string, 'error' | 'warn'> = {};
    for (const pr of problems) if (pr.step && out[pr.step] !== 'error') out[pr.step] = pr.level;
    return out;
  }, [problems]);
  const errors = problems.filter((x) => x.level === 'error').length;
  const warnings = problems.filter((x) => x.level === 'warn').length;

  // ---- selection, keys --------------------------------------------------------------
  const [selRaw, setSel] = useState<string | null>(null);
  const sel = def && selRaw && def.steps.some((s) => s.id === selRaw) ? selRaw : null;
  const [selFor, setSelFor] = useState(name);
  if (selFor !== name) { setSelFor(name); setSel(null); }
  const graphRef = useRef<StrategyGraphHandle | null>(null);
  const [wide, setWide] = useState(false);
  const roRef = useRef<ResizeObserver | null>(null);
  const rootEl = useRef<HTMLDivElement | null>(null);
  const rootRef = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    rootEl.current = el;
    if (!el) return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= WIDE));
    ro.observe(el);
    roRef.current = ro;
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!e.currentTarget.contains(e.target as Node) || isField(e.target) || mode !== 'design' || readOnly || !def) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
    // the step's node goes with it: the keys stay with the panel (Ctrl+Z next)
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); change(removeStep(def, sel)); setSel(null); rootEl.current?.focus({ preventScroll: true }); return; }
    if (e.key === 'Escape') setSel(null);
  };

  // ---- a new step: the kinds at the point asked ---------------------------------------
  const [newAt, setNewAt] = useState<{ x: number; y: number; from?: { id: string; handle: ArrowHandle } } | null>(null);
  const addOf = (type: StepType) => {
    if (!def || !newAt) return;
    const r = addStep(def, type, newAt.from);
    change(r.def);
    setSel(r.id);
    setNewAt(null);
  };

  // ---- save, new, copy, delete --------------------------------------------------------
  const [busy, setBusy] = useState(false);
  // a note of what was done goes by itself; a problem stays until it is read
  useEffect(() => {
    if (message?.level !== 'info') return undefined;
    const tm = window.setTimeout(() => setMessage((m) => (m === message ? null : m)), 6000);
    return () => window.clearTimeout(tm);
  }, [message]);
  const save = async () => {
    if (!full?.path || !draft) return;
    setBusy(true); setMessage(null);
    try {
      await strategyApi.save(full.path, draft.def, draft.base);
      setDraft((d) => (d ? { ...d, dirty: false } : d));
      setDiskChanged(false);
      setMessage({ level: 'info', text: `Saved ${full.path}.` });
    } catch (e) {
      setMessage({ level: 'error', text: errText(e) });
    } finally { setBusy(false); }
  };
  const [newOpen, setNewOpen] = useState<HTMLElement | null>(null);
  const [newName, setNewName] = useState('');
  const create = async () => {
    const n = newName.trim();
    if (!n) return;
    setBusy(true); setMessage(null);
    try {
      await strategyApi.save(`${nearest}/strategy/${n}.json`, blankStrategy(n), null, true);
      setName(n); setNewOpen(null); setNewName(''); setMode('design');
    } catch (e) { setMessage({ level: 'error', text: errText(e) }); } finally { setBusy(false); }
  };
  const copyHere = async () => {
    if (!name) return;
    setBusy(true); setMessage(null);
    try {
      const r = await strategyApi.copy(chain, name, nearest);
      setMessage({ level: 'info', text: `Copied to ${r.path} — this folder's copy is the one used here now.` });
    } catch (e) { setMessage({ level: 'error', text: errText(e) }); } finally { setBusy(false); }
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = async () => {
    if (!full?.path) return;
    setBusy(true); setMessage(null); setConfirmDelete(false);
    try {
      const r = await strategyApi.remove(full.path);
      setMessage({ level: 'info', text: `Deleted (a copy is kept in ${r.backup}).` });
      setName(null);
    } catch (e) { setMessage({ level: 'error', text: errText(e) }); } finally { setBusy(false); }
  };
  const proposeWithAi = () => {
    const ja = !!list?.some((s) => langOf(s.title) === 'ja');
    requestAiJob({
      kind: 'custom', freePrompt: true, deck,
      title: 'Propose a strategy',
      what: ['An AI designs a generation strategy for this folder and saves it as a proposal (shown here as an AI proposal until you save it).'],
      minutes: [2, 8],
      params: {
        prompt: ja
          ? `このフォルダの生成ストラテジを提案して，write_strategy で ${nearest} に保存してください（by: "ai"）。\nlist_strategies と get_strategy で既存のもの（組み込みの「標準」など）を確かめ，フォルダのスライドスキル，ペルソナ，パラダイムを読んでから，ステップと分岐（チェックの数値，戻る回数の上限）を決めてください。\n`
          : `Propose a generation strategy for this folder and save it with write_strategy in ${nearest} (by: "ai").\nLook at the existing ones first (list_strategies, get_strategy — the built-in ones too), read the folder's slide skills, personas and paradigms, then choose the steps and the branches (the checks' numbers, how often a loop may go back).\n`,
      },
    });
  };

  // ---- runs on the previewed deck -----------------------------------------------------
  const [runIdRaw, setRunId] = useState<string | null>(null);
  const [runFor, setRunFor] = useState(deck);
  if (runFor !== deck) { setRunFor(deck); setRunId(null); }
  const { runs } = useStrategyRuns(deck, runIdRaw);
  const runList: StrategyRunSummary[] = runs?.runs || [];
  const running = runList.find((r) => r.status === 'running') || null;
  const run = runs?.current || null;
  const runOverlay = useMemo(() => (run ? {
    current: run.status === 'running' ? run.current : null,
    visits: run.visits || {},
    taken: takenArrows(run.history, run.status === 'running' ? run.current : null),
    status: run.status,
  } : null), [run]);
  const [confirmStop, setConfirmStop] = useState(false);
  const stopRun = async () => {
    if (!deck || !run) return;
    setConfirmStop(false);
    try { await strategyApi.stopRun(deck, run.id, runs?.aiPath); } catch (e) { setMessage({ level: 'error', text: errText(e) }); }
  };
  const removeRun = async () => {
    if (!deck || !run) return;
    try { await strategyApi.removeRun(deck, run.id, runs?.aiPath); setRunId(null); } catch (e) { setMessage({ level: 'error', text: errText(e) }); }
  };

  // ---- run on this deck -----------------------------------------------------------------
  const [runOpen, setRunOpen] = useState<HTMLElement | null>(null);
  const [runBrief, setRunBrief] = useState('');
  const ask = (how: 'new' | 'replace' | 'continue') => {
    if (!deck) return;
    const strategyName = how === 'continue' && running ? running.strategy : name;
    if (!strategyName) return;
    const text = ai?.deckText?.() || '';
    const what = how === 'continue' && running
      ? [`Continues the run of “${running.title}” on ${baseName(deck)} where it is (round ${running.round}${running.current ? `, ${running.current.label}` : ''}).`]
      : [
        `Runs the strategy “${info?.title || strategyName}” on ${baseName(deck)}, one step at a time: MDP keeps the run, decides each branch from the checks' numbers and counts the loops.`,
        ...(how === 'replace' && running ? [`Stops the run of “${running.title}” that is in progress first.`] : []),
        'The steps that change the deck snapshot it first; you can follow it here (Runs) and stop it at any time.',
      ];
    requestAiJob({
      kind: 'strategyRun',
      title: `Strategy: ${how === 'continue' && running ? running.title : info?.title || strategyName} — ${baseName(deck)}`,
      deck,
      params: {
        strategy: strategyName,
        ...(how !== 'continue' && runBrief.trim() ? { brief: runBrief.trim() } : {}),
        ...(how === 'replace' ? { replace: true } : {}),
        ...(how === 'continue' && running ? { continueRun: running.id } : {}),
      },
      what,
      minutes: JOB_KIND_MINUTES.strategyRun,
      lang: langOf(`${runBrief}${text.slice(0, 4000)}`),
    });
    setRunOpen(null);
  };

  // ---- drawing ------------------------------------------------------------------------------
  const folderOnes = (list || []).filter((s) => !s.builtin);
  const builtins = (list || []).filter((s) => s.builtin);
  const strategyItem = (s: StrategyBrief) => (
    <MenuItem key={s.name} value={s.name} sx={{ fontSize: 12.5, gap: 1 }} data-strategy={s.name}>
      <span>{s.title}</span>
      {s.title !== s.name && <span className="mdp-strat-muted" style={{ fontSize: 11 }}>{s.name}</span>}
      {s.by === 'ai' && <span className="mdp-strat-chip ai">AI proposal</span>}
      {s.overrides && <span className="mdp-strat-muted" style={{ fontSize: 11 }}>replaces {s.overrides === 'built-in' ? 'the built-in' : `${s.overrides}'s`}</span>}
      {s.errors > 0 && <span className="mdp-strat-chip bad">✗ {s.errors}</span>}
    </MenuItem>
  );
  const iconSx = { color: 'var(--app-text-muted)', '&.Mui-disabled': { color: 'var(--app-text-disabled)' } };
  const graphPane = (content: React.ReactNode) => (
    <div className="mdp-strat-graph">
      <Suspense fallback={<div className="mdp-strat-empty">Loading the flowchart…</div>}>{content}</Suspense>
    </div>
  );

  let body: React.ReactNode;
  if (!list && !listError) body = <div className="mdp-strat-empty">Reading the strategies…</div>;
  else if (listError) body = <div className="mdp-strat-empty">Could not read the strategies: {listError}</div>;
  else if (mode === 'design') {
    body = !def
      ? <div className="mdp-strat-empty">{fullError ? `Could not read “${name}”: ${fullError}` : 'Reading…'}</div>
      : (
        <div className={`mdp-strat-body${wide ? ' wide' : ''}`}>
          {graphPane(
            <StrategyGraph
              ref={graphRef}
              viewKey={`design\u0001${name}`}
              def={def}
              edges={edges}
              meta={meta}
              sel={sel}
              flags={flags}
              editable={!readOnly}
              onSelect={setSel}
              onConnect={(from, to, h) => change(connect(def, from, to, h))}
              onNewAt={(at, from) => { if (!readOnly) setNewAt({ ...at, from }); }}
            />,
          )}
          <div className="mdp-strat-side">
            {readOnly && (
              <div className="mdp-strat-note-box">
                Built into MDP — <b>Copy to this folder</b> to change it there (a folder's copy of the same name is used instead of it).
              </div>
            )}
            {info?.by === 'ai' && !draft?.dirty && (
              <div className="mdp-strat-note-box ai">An AI's proposal. Look it over; <b>Save</b> makes it yours.</div>
            )}
            <StrategyInspector def={def} meta={meta} sel={sel} problems={problems} readOnly={readOnly} onChange={(d) => change(d)} onSelect={setSel} />
          </div>
        </div>
      );
  } else {
    body = !deck
      ? <div className="mdp-strat-empty">Preview a deck to see the strategy runs on it.</div>
      : !runs
        ? <div className="mdp-strat-empty">Reading the runs…</div>
        : !run
          ? (
            <div className="mdp-strat-empty">
              <h4>No strategy has run on {baseName(deck)} yet</h4>
              Choose a strategy in <b>Design</b> and <b>Run on this deck…</b> — an AI then works through it one step at a time, and you can follow it here.
            </div>
          )
          : (
            <div className={`mdp-strat-body${wide ? ' wide' : ''}`}>
              {graphPane(
                <StrategyGraph
                  viewKey={`run\u0001${run.id}`}
                  def={run.def}
                  edges={run.edges}
                  meta={meta}
                  sel={null}
                  flags={{}}
                  editable={false}
                  run={runOverlay}
                  onSelect={() => {}}
                />,
              )}
              <div className="mdp-strat-side">
                {run.orphaned && (
                  <div className="mdp-strat-banner" data-strat-banner="orphaned">
                    The AI job that ran it has {run.jobStatus === 'gone' ? 'gone' : `ended (${run.jobStatus})`}, but the run still says it is going.
                    <Button size="small" onClick={() => void stopRun()} sx={{ textTransform: 'none' }}>Stop it</Button>
                    <Button size="small" onClick={(e) => setRunOpen(e.currentTarget)} sx={{ textTransform: 'none' }}>Continue it with a new job…</Button>
                  </div>
                )}
                {run.error && <div className="mdp-strat-banner bad">{run.error}</div>}
                <RunRecord run={run} meta={meta} />
              </div>
            </div>
          );
  }

  return (
    <div className="mdp-strat" ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} data-strat-mode={mode}
      onPointerDown={(e) => { if (!isField(e.target) && !(e.target as HTMLElement).closest?.('button, [tabindex]:not(.mdp-strat)')) rootEl.current?.focus({ preventScroll: true }); }}>
      <div className="mdp-strat-bar">
        <div className="mdp-strat-seg" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'design'} className={mode === 'design' ? 'on' : ''} onClick={() => setMode('design')} data-strat-tab="design">Design</button>
          <button type="button" role="tab" aria-selected={mode === 'runs'} className={mode === 'runs' ? 'on' : ''} onClick={() => setMode('runs')} data-strat-tab="runs">
            Runs{runList.length ? ` (${runList.length})` : ''}{running && <span className="mdp-strat-live" title="A run is going" />}
          </button>
        </div>
        {mode === 'design' ? (
          <>
            <Select size="small" value={list && name ? name : ''} displayEmpty MenuProps={menuPaper} sx={{ ...storySelectSx, minWidth: 150, maxWidth: 260 }}
              inputProps={{ 'aria-label': 'Strategy' }} data-strat-select
              onChange={(e) => { if (draft?.dirty && !window.confirm('Leave the changes unsaved?')) return; setName(String(e.target.value)); }}
              renderValue={() => (info ? info.title : '—')}>
              {folderOnes.length > 0 && <ListSubheader sx={{ fontSize: 11, lineHeight: 2, bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-muted)' }}>This folder</ListSubheader>}
              {folderOnes.map(strategyItem)}
              <ListSubheader sx={{ fontSize: 11, lineHeight: 2, bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-muted)' }}>Built into MDP</ListSubheader>
              {builtins.map(strategyItem)}
            </Select>
            {info?.by === 'ai' && <span className="mdp-strat-chip ai" title="Written by an AI (write_strategy); saving it here makes it yours">AI proposal</span>}
            {readOnly && <span className="mdp-strat-chip">built-in</span>}
            {!readOnly && info?.configDir && info.configDir !== nearest && <span className="mdp-strat-chip" title={`Lives in ${info.configDir}`}>from {info.configDir}</span>}
            {(errors > 0 || warnings > 0) && (
              <Tooltip title={<ProblemTip problems={problems} />}>
                <span className={`mdp-strat-chip ${errors ? 'bad' : 'warn'}`} data-strat-problems={`${errors}/${warnings}`}>{errors ? `✗ ${errors}` : ''}{errors && warnings ? ' · ' : ''}{warnings ? `⚠ ${warnings}` : ''}</span>
              </Tooltip>
            )}
            {draft?.dirty && <span className="mdp-strat-chip edited">edited</span>}
            <span style={{ flex: 1 }} />
            {!readOnly && (
              <>
                <Tooltip title="Undo (Ctrl+Z)"><span><IconButton size="small" disabled={!draft?.undo.length} onClick={undo} sx={iconSx}><UndoIcon sx={{ fontSize: 17 }} /></IconButton></span></Tooltip>
                <Tooltip title="Redo (Ctrl+Y)"><span><IconButton size="small" disabled={!draft?.redo.length} onClick={redo} sx={iconSx}><RedoIcon sx={{ fontSize: 17 }} /></IconButton></span></Tooltip>
                <Tooltip title="Save — yours from now on"><span><IconButton size="small" aria-label="Save" data-act="strategy-save" disabled={busy || !(draft?.dirty || info?.by === 'ai')} onClick={() => void save()} sx={iconSx}><SaveOutlinedIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
                <Tooltip title="Put back as saved"><span><IconButton size="small" aria-label="Revert" disabled={!draft?.dirty} onClick={revert} sx={iconSx}><RestoreOutlinedIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
              </>
            )}
            <Tooltip title="Center the flowchart"><IconButton size="small" onClick={() => graphRef.current?.fit()} sx={iconSx}><MyLocationIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
            <Tooltip title="New strategy in this folder"><IconButton size="small" aria-label="New strategy" data-act="strategy-new" onClick={(e) => setNewOpen(e.currentTarget)} sx={iconSx}><AddIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>
            {(readOnly || (info?.configDir && info.configDir !== nearest)) && (
              <Tooltip title={`Copy to this folder (${nearest}) — to change it there`}><span><IconButton size="small" aria-label="Copy to this folder" data-act="strategy-copy" disabled={busy} onClick={() => void copyHere()} sx={iconSx}><ContentCopyOutlinedIcon sx={{ fontSize: 16 }} /></IconButton></span></Tooltip>
            )}
            {!readOnly && full?.path && (confirmDelete
              ? <span className="mdp-strat-confirm">Delete {name}? <Button size="small" color="error" onClick={() => void remove()} sx={{ textTransform: 'none', minWidth: 0 }} data-act="strategy-delete-yes">Delete</Button><Button size="small" onClick={() => setConfirmDelete(false)} sx={{ textTransform: 'none', minWidth: 0 }}>Keep</Button></span>
              : <Tooltip title="Delete this strategy (a copy is kept in .mdp/mcp-backups)"><IconButton size="small" aria-label="Delete strategy" data-act="strategy-delete" onClick={() => setConfirmDelete(true)} sx={iconSx}><DeleteOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>)}
            <Tooltip title="Ask an AI to propose a strategy for this folder…"><IconButton size="small" aria-label="Propose with AI" data-act="strategy-propose" onClick={proposeWithAi} sx={iconSx}><AutoAwesomeOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
          </>
        ) : (
          <>
            <Select size="small" value={run ? run.id : ''} displayEmpty MenuProps={menuPaper} sx={{ ...storySelectSx, minWidth: 180, maxWidth: 340 }}
              inputProps={{ 'aria-label': 'Run' }} disabled={!runList.length}
              onChange={(e) => setRunId(String(e.target.value) || null)}
              renderValue={() => (run ? `${when(run.startedAt)} · ${run.title}` : 'no runs')}>
              {runList.map((r) => (
                <MenuItem key={r.id} value={r.id} sx={{ fontSize: 12.5, gap: 1 }}>
                  <span>{when(r.startedAt)}</span><span>{r.title}</span>
                  <span className={`mdp-strat-state ${r.status}`}>{STATUS_TEXT[r.status] || r.status}</span>
                  <span className="mdp-strat-muted" style={{ fontSize: 11 }}>round {r.round}</span>
                </MenuItem>
              ))}
            </Select>
            {run && <span className={`mdp-strat-state ${run.status}`} data-strat-state={run.status}>{STATUS_TEXT[run.status] || run.status}{run.status === 'running' ? ` · round ${run.round}${run.currentStep ? ` · ${run.currentStep.label}` : ''}` : ` · ${run.round} round${run.round === 1 ? '' : 's'}`}</span>}
            <span style={{ flex: 1 }} />
            {run && run.status === 'running' && (confirmStop
              ? <span className="mdp-strat-confirm">Stop the run? <Button size="small" color="error" onClick={() => void stopRun()} sx={{ textTransform: 'none', minWidth: 0 }} data-act="strategy-stop-yes">Stop</Button><Button size="small" onClick={() => setConfirmStop(false)} sx={{ textTransform: 'none', minWidth: 0 }}>Go on</Button></span>
              : <Tooltip title="Stop the run (the AI is told at its next step; what it made stays)"><IconButton size="small" aria-label="Stop the run" data-act="strategy-stop" onClick={() => setConfirmStop(true)} sx={iconSx}><StopCircleOutlinedIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>)}
            {run && run.status !== 'running' && (
              <Tooltip title="Remove this run's record (the deck is not touched)"><IconButton size="small" aria-label="Remove the run" data-act="strategy-run-remove" onClick={() => void removeRun()} sx={iconSx}><DeleteOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
            )}
          </>
        )}
        <Button size="small" variant="outlined" startIcon={<PlayArrowOutlinedIcon sx={{ fontSize: 16 }} />} disabled={!deck || (mode === 'design' && (!name || errors > 0 || !!draft?.dirty))}
          onClick={(e) => setRunOpen(e.currentTarget)} data-act="strategy-run"
          sx={{ textTransform: 'none', fontSize: 12, py: 0.1, borderColor: 'var(--app-border-strong)', color: 'var(--app-text-secondary)' }}>
          {running ? 'Run…' : 'Run on this deck…'}
        </Button>
        {max && (
          <Tooltip title={max.on ? 'Back to the dock' : 'Maximize'}><IconButton size="small" onClick={max.toggle} sx={iconSx}>{max.on ? <CloseFullscreenIcon sx={{ fontSize: 16 }} /> : <OpenInFullIcon sx={{ fontSize: 16 }} />}</IconButton></Tooltip>
        )}
      </div>
      {diskChanged && (
        <div className="mdp-strat-banner" data-strat-banner="disk">
          The strategy file changed on disk while you were editing it.
          <Button size="small" onClick={revert} sx={{ textTransform: 'none' }}>Take the file's version</Button>
          <span className="mdp-strat-muted">or keep editing (saving will be refused until you take it)</span>
        </div>
      )}
      {/* a message floats over the chart: one that comes and goes must not resize it (the
          view would jump under the pointer) */}
      <div className="mdp-strat-stage">
        {message && (
          <div className={`mdp-strat-banner mdp-strat-toast ${message.level === 'error' ? 'bad' : 'info'}`} data-strat-message={message.level} role={message.level === 'error' ? 'alert' : 'status'}>
            {message.text}
            <Button size="small" onClick={() => setMessage(null)} sx={{ textTransform: 'none', minWidth: 0 }}>OK</Button>
          </div>
        )}
        {body}
      </div>

      <Menu open={!!newAt} onClose={() => setNewAt(null)} anchorReference="anchorPosition" anchorPosition={newAt ? { top: newAt.y, left: newAt.x } : undefined}
        transitionDuration={0} {...menuPaper}>
        <ListSubheader sx={{ fontSize: 11, lineHeight: 2, bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-muted)' }}>{newAt?.from ? `A step after ${newAt.from.id}` : 'A new step'}</ListSubheader>
        {TYPE_ORDER.map((t) => (
          <MenuItem key={t} onClick={() => addOf(t)} sx={{ fontSize: 12.5 }} data-new-type={t}>
            <span className="mdp-strat-dot" style={{ background: TYPE_COLORS[t] }} />{meta?.types[t]?.label || t}
          </MenuItem>
        ))}
      </Menu>

      <Popover open={!!newOpen} anchorEl={newOpen} onClose={() => setNewOpen(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { ...storyMenuPaper.sx, p: 1.5, width: 300 } } }}>
        <div className="mdp-strat-pop-title">New strategy in {nearest}</div>
        <TextField size="small" fullWidth autoFocus value={newName} placeholder="name (letters, digits, _ . -)" sx={storyFieldSx}
          slotProps={{ htmlInput: { 'aria-label': 'New strategy name' } }}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void create(); e.stopPropagation(); }} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 }}>
          <Button size="small" onClick={() => setNewOpen(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
          <Button size="small" variant="contained" disabled={!newName.trim() || busy} onClick={() => void create()} sx={{ textTransform: 'none' }} data-act="strategy-create">Create</Button>
        </div>
      </Popover>

      <Popover open={!!runOpen} anchorEl={runOpen} onClose={() => setRunOpen(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { ...storyMenuPaper.sx, p: 1.5, width: 360 } } }}>
        <div className="mdp-strat-pop" data-strat-pop="run">
          <div className="mdp-strat-pop-title">{deck ? `Run on ${baseName(deck)}` : 'Run'}</div>
          {running ? (
            <>
              <div className="mdp-strat-pop-text">
                A run of <b>{running.title}</b> is in progress (round {running.round}{running.current ? `, ${running.current.label}` : ''}{running.orphaned ? `; its job has ${running.jobStatus === 'gone' ? 'gone' : 'ended'}` : ''}).
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                <Button size="small" variant="contained" onClick={() => ask('continue')} sx={{ textTransform: 'none' }} data-act="strategy-continue">Continue it…</Button>
                {name && <Button size="small" onClick={() => ask('replace')} sx={{ textTransform: 'none' }} data-act="strategy-replace">Stop it and start “{info?.title || name}” anew…</Button>}
              </div>
            </>
          ) : (
            <>
              <div className="mdp-strat-pop-text">
                <b>{info?.title || name}</b> — an AI works through it step by step; MDP decides the branches from the checks' numbers.
              </div>
              <TextField size="small" fullWidth multiline minRows={2} maxRows={6} value={runBrief} placeholder="What do you want from it? (optional — for a new deck: topic, audience, length)" sx={{ ...storyFieldSx, mt: 1 }}
                slotProps={{ htmlInput: { 'aria-label': 'What you want from the run' } }}
                onChange={(e) => setRunBrief(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 }}>
                <Button size="small" onClick={() => setRunOpen(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
                <Button size="small" variant="contained" disabled={!name || errors > 0} onClick={() => ask('new')} sx={{ textTransform: 'none' }} data-act="strategy-start">Continue…</Button>
              </div>
            </>
          )}
        </div>
      </Popover>
    </div>
  );
};

const ProblemTip: React.FC<{ problems: StrategyProblem[] }> = ({ problems }) => (
  <div style={{ maxWidth: 360 }}>
    {problems.slice(0, 8).map((p, i) => <div key={i}>{p.level === 'error' ? '✗' : '⚠'} {p.step ? `${p.step}: ` : ''}{p.text}</div>)}
    {problems.length > 8 && <div>… {problems.length - 8} more</div>}
  </div>
);

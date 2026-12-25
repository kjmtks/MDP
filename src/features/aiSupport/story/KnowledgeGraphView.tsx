// A knowledge graph opened in the editor (a .kg.json), drawn in the PREVIEW as its map — the
// Story's map and inspector without a deck (the author, 2026-12-24: 「.kg.jsonファイルを開くと，
// そのナレッジグラフの表示と編集ができるようになるべき」; until then a graph could be seen and
// changed only through a deck that names it). Every node and relation of the graph; a node's or
// a relation's inspector; the graph's name, description and language, its own findings and its
// knowledge check. A change made here is computed on the EDITOR's text by MDP's model
// (storyCompute kgEdit / kgCheckEdit, app/storyService.cjs) and put into the editor as ONE
// change: the editor's undo takes it back, Ctrl+S saves it. Nothing is written here.
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton, Menu, MenuItem, Tooltip } from '@mui/material';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { apiClient } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import type { KgGraphShared } from '../../../pages/EditorPage/dock/DockContext';
import { StoryInspector } from './StoryInspector';
import type { StoryMapHandle } from './StoryMap';
import type { KgApplyResult, KgCheckChangeResult, KgOp, KgTextChange, StoryApplyResult, StoryFinding, StorySel, StoryViewResult } from './storyTypes';
import { findingText, noChecksWhy, readOnlyWhy } from './storyText';
import { storyMenuPaper } from './storyStyles';
import { requestAiJob } from '../jobs/aiJobRequest';
import { maxLevel, shownKeys, type MapScope } from './mapScope';
import './story.css';
import { t, useLang } from '../../../i18n';

const StoryMap = lazy(() => import('./StoryMap'));

const LINKS_KEY = 'mdp.story.links';
const FIND_KEY = 'mdp.story.findings';
const WIDE = 700;
const readLs = (k: string, d: string | null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const writeLs = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
const isField = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]');
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method 'storyCompute': (Error: )?/, '');
const noStory = async (): Promise<StoryApplyResult | null> => null;
const noGoto = () => {};

type TextRequest =
  | { fn: 'kgEdit'; ops: KgOp[] }
  | { fn: 'kgCheckEdit'; run: string; finding: number; act: 'apply' | 'dismissed' | 'open' };

export const KnowledgeGraphView: React.FC<{ kg: KgGraphShared }> = ({ kg }) => {
  useLang();
  const path = kg.path;
  const kgRef = useRef(kg);
  useEffect(() => { kgRef.current = kg; }, [kg]);

  // ---- the graph's view, from the editor's text (a moment behind it; at once after a change made here)
  const [res, setRes] = useState<StoryViewResult | null>(null);
  const [error, setError] = useState('');
  const [textError, setTextError] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = useRef<{ path: string; text: string } | null>(null);
  const seq = useRef(0);
  const load = useCallback(async (text: string) => {
    const n = ++seq.current;
    try {
      const r = await apiClient.storyCompute<StoryViewResult>({ fn: 'graph', path, text });
      if (n !== seq.current) return;
      loaded.current = { path, text };
      setError('');
      if (r.graphInfo && !r.graphInfo.ok) {
        // a text being typed may not be a graph for a moment: the last good map stays
        setTextError(r.graphInfo.error || 'not a knowledge graph');
        setRes((prev) => (prev && prev.graph === path ? prev : r));
      } else {
        setTextError('');
        setRes(r);
      }
    } catch (e) {
      if (n === seq.current) setError(msgOf(e));
    }
  }, [path]);
  useEffect(() => {
    const l = loaded.current;
    if (l && l.path === path && l.text === kg.text) return;
    void load(kg.text);
  }, [path, kg.text, load]);

  const cur = res && res.graph === path ? res : null;
  const view = cur ? cur.view : null;
  const k0 = cur ? cur.knowledge[0] : null;
  const ro = (k0 && k0.readOnly) || '';
  const lang = view?.lang === 'en' ? 'en' : 'ja';

  // ---- what is selected, what the map shows
  const [selRaw, setSelState] = useState<StorySel>(null);
  const sel: StorySel = useMemo(() => {
    if (!selRaw || !view) return null;
    if (selRaw.kind === 'node') return view.map.nodes.some((n) => n.key === selRaw.key) ? selRaw : null;
    if (selRaw.kind === 'link') return view.map.edges.some((e) => e.type === 'kg' && e.source === `#${selRaw.source}` && e.target === `#${selRaw.target}` && e.relation === selRaw.relation) ? selRaw : null;
    return null;
  }, [selRaw, view]);
  const [focus, setFocus] = useState<StoryFinding | null>(null);
  const setSel = useCallback((s: StorySel) => { setSelState(s); if (!s) setFocus(null); }, []);
  const [titleFocus, setTitleFocus] = useState(0);
  const [scopeSet, setScopeSet] = useState<MapScope | null>(null);
  const [openedSet, setOpenedSet] = useState<string[] | null>(null);
  // another graph opened: nothing of the last one stays
  const [forPath, setForPath] = useState(path);
  if (forPath !== path) { setForPath(path); setSelState(null); setFocus(null); setScopeSet(null); setOpenedSet(null); }
  const levels = view ? maxLevel(view) : 1;
  const startLevel = k0 && k0.ok && k0.startView?.level != null ? k0.startView.level : null;
  // the person's choice, else the level the graph opens with (its start view, as the portal), else all
  const scope: MapScope = scopeSet != null
    ? (typeof scopeSet === 'number' && scopeSet >= levels ? 'all' : scopeSet)
    : startLevel != null && startLevel < levels ? startLevel : 'all';
  const opened = useMemo<string[]>(() => openedSet ?? (k0 && k0.ok && k0.startView ? k0.startView.open.map((id) => `#${id}`) : []), [openedSet, k0]);
  const toggleOpen = useCallback((key: string) => {
    setOpenedSet(opened.includes(key) ? opened.filter((x) => x !== key) : [...opened, key]);
  }, [opened]);
  const shownCount = useMemo(() => (view ? shownKeys(view, scope, opened).size : 0), [view, scope, opened]);
  const [showLinks, setShowLinksState] = useState(() => readLs(LINKS_KEY, '1') !== '0');
  const setShowLinks = (v: boolean) => { setShowLinksState(v); writeLs(LINKS_KEY, v ? '1' : '0'); };
  const [findOpen, setFindOpenState] = useState(() => readLs(FIND_KEY, '1') !== '0');
  const setFindOpen = (v: boolean) => { setFindOpenState(v); writeLs(FIND_KEY, v ? '1' : '0'); };
  const mapRef = useRef<StoryMapHandle | null>(null);
  const showNodes = useCallback((keys: string[]) => { if (keys.length) setTimeout(() => mapRef.current?.show(keys), 30); }, []);
  const [wide, setWide] = useState(false);
  const roRef = useRef<ResizeObserver | null>(null);
  const rootRef = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    const obs = new ResizeObserver(() => setWide(el.clientWidth >= WIDE));
    obs.observe(el);
    roRef.current = obs;
  }, []);

  // ---- a change: computed on the editor's text NOW, put into the editor as one change
  const change = useCallback(async (req: TextRequest): Promise<KgTextChange | null> => {
    const ed = kgRef.current;
    if (ed.locked) { reportError(t('{why} — the graph was not changed.', { why: ed.locked }), { severity: 'warning' }); return null; }
    const text = ed.current();
    if (text == null) { reportError(t('Open the graph in the editor to change it.'), { severity: 'warning' }); return null; }
    setBusy(true);
    try {
      const r = await apiClient.storyCompute<KgTextChange>({ ...req, path, text });
      if (r.changed && r.edit) {
        if (!ed.apply(text, r.edit)) {
          reportError(t('The text changed meanwhile — nothing was changed; try again.'), { severity: 'warning' });
          return null;
        }
        if (r.rewritten) notify(t('The file is now in the canonical layout (the portal\'s): this first change rewrote it whole.'), { severity: 'info' });
        void load(r.text);
      } else if (r.checksAt) {
        // a graph kept in git: the check changed in its side file, the text did not
        void load(text);
      }
      return r;
    } catch (e) {
      reportError(t('Knowledge graph: {message}', { message: msgOf(e) }), { severity: 'warning' });
      return null;
    } finally { setBusy(false); }
  }, [path, load]);
  const applyKg = useCallback(async (_p: string, ops: KgOp[]): Promise<KgApplyResult | null> => {
    if (!ops.length) return null;
    const r = await change({ fn: 'kgEdit', ops });
    return r ? { path: r.path, before: r.before, text: r.text, changed: r.changed, ids: r.ids, renamed: r.renamed } : null;
  }, [change]);
  const kgFinding = useCallback(async (_p: string, run: string, finding: number, act: 'apply' | 'dismissed' | 'open'): Promise<KgCheckChangeResult | null> => {
    const r = await change({ fn: 'kgCheckEdit', run, finding, act });
    return r && r.check ? { path: r.path, before: r.before, text: r.text, changed: r.changed, ids: r.ids, check: r.check } : null;
  }, [change]);
  /** The editor's undo / redo — the map follows at once. */
  const undo = useCallback((redo: boolean) => {
    const ed = kgRef.current;
    if (ed.locked) return;
    ed.undo(redo);
    const text = ed.current();
    if (text != null) void load(text);
  }, [load]);

  const addNode = useCallback(async (pos?: { x: number; y: number }, fromKey?: string) => {
    if (!view) return;
    if (ro) { reportError(t('This knowledge graph is read only here ({why}) — change it where it is kept.', { why: ro }), { severity: 'warning' }); return; }
    const from = fromKey ? view.map.nodes.find((n) => n.key === fromKey) : null;
    // a neutral id: one made from the placeholder name would outlive the name
    const taken = new Set(view.map.nodes.flatMap((n) => [n.ref || '', ...(n.aliases || [])]));
    let k = 1;
    while (taken.has(`n${k}`)) k++;
    const id = `n${k}`;
    const r = await change({ fn: 'kgEdit', ops: [
      { op: 'addNode', id, label: lang === 'en' ? 'New node' : '新しい知識', ...(pos ? { x: Math.round(pos.x), y: Math.round(pos.y) } : {}) },
      ...(from?.ref ? [{ op: 'addEdge' as const, source: from.ref, target: id, relation: '' }] : []),
    ] });
    if (!r) return;
    setSel({ kind: 'node', key: `#${id}` });
    setTitleFocus(Date.now());
  }, [view, ro, change, lang, setSel]);
  const link = useCallback(async (sourceKey: string, targetKey: string) => {
    if (!view || ro) return;
    const a = view.map.nodes.find((n) => n.key === sourceKey);
    const b = view.map.nodes.find((n) => n.key === targetKey);
    if (!a?.ref || !b?.ref) return;
    const r = await change({ fn: 'kgEdit', ops: [{ op: 'addEdge', source: a.ref, target: b.ref, relation: '' }] });
    if (!r) return;
    setSel({ kind: 'link', kg: path, source: a.ref, target: b.ref, relation: '' });
    setTitleFocus(Date.now());
  }, [view, ro, change, path, setSel]);
  const deleteSel = useCallback(() => {
    if (!sel || !view || ro) return;
    if (sel.kind === 'link') void change({ fn: 'kgEdit', ops: [{ op: 'removeEdge', source: sel.source, target: sel.target, relation: sel.relation }] });
    else if (sel.kind === 'node') {
      const n = view.map.nodes.find((x) => x.key === sel.key);
      if (!n?.ref) return;
      void change({ fn: 'kgEdit', ops: [{ op: 'removeNode', id: n.ref }] });
    } else return;
    setSel(null);
  }, [sel, view, ro, change, setSel]);
  /** Every node laid out again (the places in the graph's start view forgotten). */
  const relayout = useCallback(async () => {
    if (!view || ro) return;
    const pos: Record<string, null> = {};
    for (const n of view.map.nodes) if (n.ref && n.x != null) pos[n.ref] = null;
    if (Object.keys(pos).length) await change({ fn: 'kgEdit', ops: [{ op: 'moveNodes', positions: pos }] });
    setTimeout(() => mapRef.current?.fit(), 80);
  }, [view, ro, change]);
  const onMoved = useCallback((moved: Record<string, { x: number; y: number }>) => {
    if (!view || ro) return;
    const positions: Record<string, { x: number; y: number }> = {};
    for (const [key, p] of Object.entries(moved)) {
      const n = view.map.nodes.find((x) => x.key === key);
      if (n?.ref) positions[n.ref] = { x: Math.round(p.x), y: Math.round(p.y) };
    }
    if (Object.keys(positions).length) void change({ fn: 'kgEdit', ops: [{ op: 'moveNodes', positions }] });
  }, [view, ro, change]);
  const pickFinding = useCallback((f: StoryFinding) => {
    if (focus === f) { setFocus(null); return; }
    setFocus(f.nodes.length ? f : null);
    if (f.nodes[0]) setSelState({ kind: 'node', key: f.nodes[0] });
    if (f.nodes.length) showNodes(f.nodes);
  }, [focus, showNodes]);

  // ---- AI jobs on this graph: the file is saved first (the AI reads and writes it on disk)
  const [aiMenu, setAiMenu] = useState<HTMLElement | null>(null);
  const kc = cur ? (cur.knowledgeChecks || []).find((x) => x.path === path) || null : null;
  const openFindings = kc?.check && kc.check.status === 'done' ? kc.check.metrics.open : 0;
  // a graph MDP keeps no check for (the workspace itself is in its working copy); one read only
  // here (a git link's) is checked, but its findings are fixed in a clone of its repository
  const noChecks = kc?.noChecks || '';
  const askAi = async (what: 'check' | 'fix') => {
    setAiMenu(null);
    const ed = kgRef.current;
    if (ed.modified && !(await ed.save())) { reportError(t('Save the graph first: the AI reads and writes the file.'), { severity: 'warning' }); return; }
    const name = path.split('/').pop() || path;
    if (what === 'check') {
      requestAiJob({
        kind: 'knowledgeCheck', title: t('Check the knowledge graph: {name}', { name }), deck: path, params: { graph: path }, lang,
        what: [
          t('An AI reads the knowledge graph {name} whole: wrong or unclear content, knowledge it lacks, wrong or missing links, nodes too coarse or too fine, twins, missing sources.', { name }),
          t('Changes nothing: the findings show in the overview, with the graph operations that fix them (Apply).'),
        ],
      });
    } else {
      requestAiJob({
        kind: 'knowledgeBuild', title: t('Fix what the knowledge check found: {name}', { name }), deck: path, params: { fix: true }, lang,
        what: [
          t('Applies or makes the changes the knowledge check found ({n} open), dismisses what it judges wrong with the reason, then checks the graph again.', { n: openFindings }),
          t('It writes the file on disk; the previous version is kept in .mdp/mcp-backups.'),
        ],
      });
    }
  };
  const onAction = (key: string) => {
    if (key === 'kg-check') void askAi('check');
    else if (key === 'kg-fix') void askAi('fix');
  };

  // keys: only those meant for this view (a menu's keys come through React's tree too)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!e.currentTarget.contains(e.target as Node) || isField(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); undo(false); return; }
    if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); undo(true); return; }
    if (mod && key === 's') { e.preventDefault(); void kgRef.current.save(); return; }
    if (mod) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { if (sel) { e.preventDefault(); deleteSel(); } return; }
    if (e.key === 'Escape') { setSel(null); return; }
    if (e.key === 'F2' && sel) { e.preventDefault(); setTitleFocus(Date.now()); }
  };

  if (!cur || !view) {
    return error
      ? <div className="mdp-story-empty" data-kg-view={path}><h4>{t('The knowledge graph could not be read')}</h4><div className="mdp-ai-muted">{error}</div><Button size="small" onClick={() => void load(kgRef.current.current() ?? kg.text)} sx={{ mt: 1, textTransform: 'none' }}>{t('Try again')}</Button></div>
      : <div className="mdp-story-loading" data-kg-view={path}>{t('Reading the knowledge graph…')}</div>;
  }
  const v = view;
  const unreadable = !cur.graphInfo?.ok;
  const editable = !ro && !kg.locked && !unreadable && !textError;
  const findings = v.analysis.findings;
  const errors = findings.filter((f) => f.level === 'error').length;
  const warns = findings.filter((f) => f.level === 'warn').length;
  const sumClass = errors ? 'error' : warns ? 'warn' : 'ok';
  const sumText = errors ? `✗ ${errors}${warns ? ` · ⚠ ${warns}` : ''}` : warns ? `⚠ ${warns}` : '✓';
  const mapEmpty = !v.map.nodes.length;
  const title = cur.graphInfo?.label || path.split('/').pop() || path;

  const bar = (
    <div className="mdp-story-bar">
      <span className="mdp-kg-title" title={path}>{title}</span>
      {kg.modified && (
        <Tooltip title={t('Changes made here are in the editor, not yet in the file (Ctrl+S saves it)')}>
          <button type="button" className="mdp-kg-unsaved" onClick={() => void kg.save()} data-act="save">{t('Not saved')}</button>
        </Tooltip>
      )}
      <Tooltip title={t('Undo in the editor (Ctrl+Z)')}>
        <span><IconButton size="small" disabled={busy || !!kg.locked} onClick={() => undo(false)} aria-label={t('Undo')} data-act="undo"><UndoIcon sx={{ fontSize: 17 }} /></IconButton></span>
      </Tooltip>
      <Tooltip title={t('Redo in the editor (Ctrl+Y)')}>
        <span><IconButton size="small" disabled={busy || !!kg.locked} onClick={() => undo(true)} aria-label={t('Redo')} data-act="redo"><RedoIcon sx={{ fontSize: 17 }} /></IconButton></span>
      </Tooltip>
      <Tooltip title={t('Lay the map out again (forgets where the nodes were put)')}>
        <span><IconButton size="small" disabled={mapEmpty || busy || !editable} onClick={() => void relayout()} aria-label={t('Auto layout')} data-act="layout"><AccountTreeOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></span>
      </Tooltip>
      <select className="mdp-story-scope" value={typeof scope === 'number' ? `level:${scope}` : 'all'} onChange={(e) => { const m = /^level:(\d+)$/.exec(e.target.value); setScopeSet(m ? Number(m[1]) : 'all'); }} disabled={mapEmpty || levels <= 1}
        title={t('What the map shows of the graph: {shown} of {all} nodes now. +N on a node shows what it is linked to.', { shown: shownCount, all: v.map.nodes.length })}
        aria-label={t('What the map shows')} data-act="scope">
        {Array.from({ length: Math.max(0, levels - 1) }, (_, i) => i + 1).map((l) => (
          <option key={l} value={`level:${l}`}>{l === 1 ? t('Level 1 (the trunk)') : t('Down to level {n}', { n: l })}</option>
        ))}
        <option value="all">{levels > 1 ? t('All levels') : t('Whole graph')}</option>
      </select>
      {shownCount < v.map.nodes.length && <span className="mdp-story-count" data-part="shown">{shownCount}/{v.map.nodes.length}</span>}
      <button type="button" className={`mdp-story-toggle${showLinks ? ' on' : ''}`} onClick={() => setShowLinks(!showLinks)} aria-pressed={showLinks} title={t('Show the graph\'s relations')} data-act="links">{t('Links')}</button>
      <div style={{ flex: 1 }} />
      <button type="button" className={`mdp-story-sum ${sumClass}`} onClick={() => setFindOpen(!findOpen)} title={t('The graph\'s own findings — show / hide the list')} data-act="analysis">{sumText}</button>
      <Tooltip title={t('Ask an AI about this knowledge graph')}>
        <IconButton size="small" onClick={(e) => setAiMenu(e.currentTarget)} aria-label={t('Ask AI')} data-act="ai"><AutoAwesomeOutlinedIcon sx={{ fontSize: 17 }} /></IconButton>
      </Tooltip>
      <Menu anchorEl={aiMenu} open={!!aiMenu} onClose={() => setAiMenu(null)} slotProps={{ paper: storyMenuPaper }}>
        <MenuItem dense disabled={!!noChecks || unreadable} onClick={() => void askAi('check')} data-act="ai-check">
          <span className="mdp-story-ai-mark" aria-hidden>✦</span>{kc?.check ? t('Check the knowledge graph again…') : t('Check the knowledge graph…')}
        </MenuItem>
        <MenuItem dense disabled={!!noChecks || !!ro || unreadable || !openFindings} onClick={() => void askAi('fix')} data-act="ai-fix">
          <span className="mdp-story-ai-mark" aria-hidden>✦</span>{openFindings === 1 ? t('Fix the open finding with AI…') : t('Fix the {n} open findings with AI…', { n: openFindings })}
        </MenuItem>
        {noChecks && <MenuItem dense disabled><span className="mdp-ai-muted" style={{ whiteSpace: 'normal', maxWidth: 320 }}>{t('MDP keeps no knowledge check for it: {why}.', { why: noChecksWhy(noChecks) })}</span></MenuItem>}
        {!noChecks && ro && <MenuItem dense disabled><span className="mdp-ai-muted" style={{ whiteSpace: 'normal', maxWidth: 320 }}>{t('Read only here: its findings are fixed in a clone of the repository and pushed.')}</span></MenuItem>}
      </Menu>
    </div>
  );

  const banners = (
    <>
      {ro && (
        <div className="mdp-story-banner muted" data-banner="readonly">
          <span><span aria-hidden>🔒</span> {t('Read only here: {why}', { why: readOnlyWhy(ro) })} {t('To change it, edit a clone of the repository and push it.')}</span>
          {k0?.web && <a className="mdp-ai-link" href={k0.web} target="_blank" rel="noopener noreferrer" data-act="web">{t('Open on the web')}</a>}
        </div>
      )}
      {!ro && kg.locked && <div className="mdp-story-banner" data-banner="locked"><span>{t('{why} — the graph cannot be changed here now.', { why: kg.locked })}</span></div>}
      {textError && (
        <div className="mdp-story-banner" data-banner="text">
          <span>{unreadable
            ? t('The text in the editor is not a knowledge graph ({error}) — fix it in the editor.', { error: textError })
            : t('The text in the editor is not a knowledge graph as it stands ({error}): the map shows it as it last was, and waits for the text to be fixed.', { error: textError })}</span>
        </div>
      )}
    </>
  );

  return (
    <div className={`mdp-story mdp-kg-view${wide ? '' : ' mdp-story-narrow'}`} ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} data-kg-view={path}>
      {bar}
      {banners}
      <div className="mdp-story-main">
        <div className="mdp-story-canvas" data-view="map">
          {!mapEmpty && (
            <Suspense fallback={<div className="mdp-story-loading">{t('Loading the map…')}</div>}>
              <StoryMap
                ref={mapRef}
                deck={path}
                view={v}
                sel={sel}
                currentStep={null}
                focus={focus ? focus.nodes : null}
                scope={scope}
                opened={opened}
                onToggleOpen={toggleOpen}
                showLinks={showLinks}
                wide={wide}
                canAdd={editable}
                writableKgs={editable ? [path] : []}
                graphOnly
                onSelect={(s) => setSel(s)}
                knowledgeChecks={cur.knowledgeChecks}
                onGoto={noGoto}
                onAddNode={(pos, from) => void addNode(pos, from)}
                onLink={(s, tg) => void link(s, tg)}
                onMoved={onMoved}
              />
            </Suspense>
          )}
          {mapEmpty && !unreadable && (
            <div className="mdp-story-overlay">
              <div>{editable ? t('The knowledge graph is empty: double-click here to add the first node.') : t('The knowledge graph has no node yet.')}</div>
              {editable && <Button size="small" variant="outlined" sx={{ textTransform: 'none', mt: 1 }} onClick={() => void addNode()} data-act="first-node">{t('Add a node')}</Button>}
            </div>
          )}
          {wide && !mapEmpty && <div className="mdp-story-hint">{editable ? t('Double-click: a new node · drag a node\'s right dot: a link · Delete · Ctrl+Z · Ctrl+S saves') : t('Click a node or a link to see it')}</div>}
        </div>
        <div className="mdp-story-side">
          <StoryInspector
            res={cur} view={v} sel={sel} currentSlide={null} currentStep={null} busy={busy || !editable}
            apply={noStory} applyKg={applyKg} onSelect={setSel} onGoto={noGoto} onShow={showNodes} onFinding={pickFinding}
            onOpenFile={(p) => kg.openFile(p)} kgFiles={[]} titleFocus={titleFocus} narrow={!wide}
            kgFinding={kgFinding} onAction={onAction} graphOnly
          />
        </div>
      </div>
      {wide && findOpen && findings.length > 0 && (
        <div className="mdp-story-findings" data-part="findings">
          <div className="mdp-story-findings-head">
            <span>{errors
              ? t('Analysis — {errors} error(s), {warns} warning(s), {notes} note(s)', { errors, warns, notes: findings.length - errors - warns })
              : t('Analysis — {warns} warning(s), {notes} note(s)', { warns, notes: findings.length - errors - warns })}</span>
            <span style={{ flex: 1 }} />
            <button type="button" className="mdp-ai-link" onClick={() => setFindOpen(false)}>{t('hide')}</button>
          </div>
          {findings.map((f, i) => (
            <div key={`${f.code}-${i}`} className={`mdp-story-finding${focus === f ? ' on' : ''}`} onClick={() => pickFinding(f)} data-code={f.code} data-level={f.level}>
              <span className={`lv ${f.level}`}>{f.level === 'error' ? '✗' : f.level === 'warn' ? '⚠' : 'i'}</span>
              <span>{findingText(f)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default KnowledgeGraphView;

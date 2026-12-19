import React, { Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react';
import { Button, IconButton, ListSubheader, Menu, MenuItem, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import type { FileNode } from '../../../types';
import { reportError } from '../../../components/error/errorReporter';
import { useStory } from './useStory';
import { StoryInspector } from './StoryInspector';
import { storyMenuPaper } from './storyStyles';
import { StoryList } from './StoryList';
import { useSlidePeek } from './useSlidePeek';
import type { StoryMapHandle } from './StoryMap';
import type { StoryFinding, StorySel, StoryView } from './storyTypes';
import { kindColor } from './storyTypes';
import { findingText, pageLabel, pagesLabel } from './storyText';
import { requestAiJob } from '../jobs/aiJobRequest';
import './story.css';
import { t, tc, tRich, useLang } from '../../../i18n';

const StoryMap = lazy(() => import('./StoryMap'));

const MODE_KEY = 'mdp.story.mode';
const LINKS_KEY = 'mdp.story.links';
const SCOPE_KEY = 'mdp.story.scope';
const FIND_KEY = 'mdp.story.findings';
const WIDE = 700;
/** Above this many nodes the map starts with only what is around the route. */
const BIG_MAP = 80;
const readLs = (k: string, d: string | null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const writeLs = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
const isField = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]');

const kgFilesOf = (tree: FileNode[] | undefined): string[] => {
  const out: string[] = [];
  const walk = (ns: FileNode[] | undefined) => { for (const n of ns || []) { if (n.type === 'file' && /\.kg\.json$/i.test(n.name)) out.push(n.path); else if (n.children) walk(n.children); } };
  walk(tree);
  return out.sort();
};

/** The Story panel: the deck's story as a route through its knowledge graphs. The map
 *  shows the graphs' nodes and links with the route drawn over them; the beats (where
 *  the deck's @beat marks are) run along under it; the inspector edits a beat, a node, a
 *  link or the story sheet. A story edit goes into the deck in the editor (saved with
 *  it), a graph edit into its .kg.json at once — undo / redo here go back through both.
 *  `max` = the panel's maximize switch. */
export const StorySection: React.FC<{ max?: { on: boolean; toggle: () => void } }> = ({ max }) => {
  useLang();
  const p = usePreview();
  const peek = useSlidePeek();
  const ai = p.aiSupport;
  const deckPath = ai?.deckPath || null;
  const st = useStory(ai, p.slides);
  const res = st.res;
  const view: StoryView | null = res?.view || null;

  const [mode, setModeState] = useState<'map' | 'list'>(() => (readLs(MODE_KEY, 'map') === 'list' ? 'list' : 'map'));
  const setMode = (m: 'map' | 'list') => { setModeState(m); writeLs(MODE_KEY, m); };
  const [showLinks, setShowLinksState] = useState(() => readLs(LINKS_KEY, '1') !== '0');
  const setShowLinks = (v: boolean) => { setShowLinksState(v); writeLs(LINKS_KEY, v ? '1' : '0'); };
  const [scopeSet, setScopeState] = useState<string | null>(() => readLs(SCOPE_KEY, null));
  const scopeAll = scopeSet ? scopeSet === 'all' : (view?.map.nodes.length ?? 0) <= BIG_MAP;
  const setScopeAll = (v: boolean) => { setScopeState(v ? 'all' : 'near'); writeLs(SCOPE_KEY, v ? 'all' : 'near'); };
  const [findOpen, setFindOpenState] = useState(() => readLs(FIND_KEY, '1') !== '0');
  const setFindOpen = (v: boolean) => { setFindOpenState(v); writeLs(FIND_KEY, v ? '1' : '0'); };

  const [selRaw, setSelState] = useState<StorySel>(null);
  // a beat / a node / a link gone (an undo, an AI's edit): nothing selected
  const sel: StorySel = useMemo(() => {
    if (!selRaw || !view) return null;
    if (selRaw.kind === 'beat') return view.beats.some((b) => b.id === selRaw.id) ? selRaw : null;
    if (selRaw.kind === 'branch') return view.branches.some((b) => b.id === selRaw.id) ? selRaw : null;
    if (selRaw.kind === 'node') return view.map.nodes.some((n) => n.key === selRaw.key) ? selRaw : null;
    return view.map.edges.some((e) => e.type === 'kg' && e.kg === selRaw.kg && e.source === `#${selRaw.source}` && e.target === `#${selRaw.target}` && e.relation === selRaw.relation) ? selRaw : null;
  }, [selRaw, view]);
  const [focus, setFocus] = useState<StoryFinding | null>(null);
  const [titleFocus, setTitleFocus] = useState(0);
  const mapRef = useRef<StoryMapHandle | null>(null);
  const [wide, setWide] = useState(false);
  // the section's width (the inspector beside the map or under it), from its root
  // element whenever that is (re)made
  const roRef = useRef<ResizeObserver | null>(null);
  const rootRef = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= WIDE));
    ro.observe(el);
    roRef.current = ro;
  }, []);
  const setSel = useCallback((s: StorySel) => { setSelState(s); if (!s) setFocus(null); }, []);
  const [selDeck, setSelDeck] = useState(deckPath);
  if (selDeck !== deckPath) { setSelDeck(deckPath); setSelState(null); setFocus(null); }

  const kgFiles = useMemo(() => kgFilesOf(ai?.fileTree), [ai?.fileTree]);
  const currentSlide = view && p.currentSlideIndex >= 0 && p.currentSlideIndex < view.slides.length ? p.currentSlideIndex + 1 : null;
  const currentBeat = currentSlide && view ? view.slides[currentSlide - 1]?.beat || null : null;
  const goto = useCallback((slide: number) => { p.gotoSlide?.(slide - 1); }, [p]);
  const editable = !!ai && (() => { try { return ai.deckText() != null; } catch { return false; } })();
  // what is written into the deck follows the deck's language
  const lang = view?.lang || 'ja';
  const { apply, applyKg, savePositions } = st;

  const showNodes = useCallback((keys: string[]) => { if (keys.length) setTimeout(() => mapRef.current?.show(keys), 30); }, []);
  const beatKeys = (id: string) => view?.beats.find((b) => b.id === id)?.knowledge.map((e) => e.key) || [];

  const addBeat = useCallback(async () => {
    if (!view) return;
    const title = lang === 'en' ? 'New beat' : '新しい段';
    const onCur = currentSlide != null && (view.beats.some((b) => b.slide === currentSlide) || view.branches.some((x) => x.slide === currentSlide));
    const cover = currentSlide != null && view.slides[currentSlide - 1]?.cover;
    const after = currentBeat ?? view.beats.at(-1)?.id;
    const op = currentSlide != null && !onCur && !cover
      ? { op: 'addBeat' as const, title, slide: currentSlide }
      : { op: 'addBeat' as const, title, ...(after ? { after } : {}) };
    const r = await apply([op], t('add a beat'));
    const id = r?.created?.[0];
    if (!id) return;
    setSel({ kind: 'beat', id });
    setTitleFocus(Date.now());
  }, [view, lang, currentSlide, currentBeat, apply, setSel]);

  /** The graph new nodes go into: the selected node's, else the first one readable. */
  const homeKg = useMemo(() => {
    if (!res) return null;
    const selNode = sel?.kind === 'node' ? view?.map.nodes.find((n) => n.key === sel.key) : null;
    if (selNode?.kg && res.knowledge.some((k) => k.ok && k.path === selNode.kg)) return selNode.kg;
    return res.knowledge.find((k) => k.ok)?.path || null;
  }, [res, sel, view]);

  const addNode = useCallback(async (pos?: { x: number; y: number }, fromKey?: string) => {
    if (!view) return;
    const from = fromKey ? view.map.nodes.find((n) => n.key === fromKey) : null;
    const kg = from?.kg || homeKg;
    if (!kg) { reportError(t('Attach a knowledge graph first (the overview: click an empty place of the map).'), { severity: 'warning' }); return; }
    // a neutral id: one made from the placeholder name would outlive the name
    const taken = new Set(view.map.nodes.map((n) => n.ref).filter(Boolean));
    let k = 1;
    while (taken.has(`n${k}`)) k++;
    const id = `n${k}`;
    const r = await applyKg(kg, [
      { op: 'addNode', id, label: lang === 'en' ? 'New node' : '新しい知識', ...(pos ? { x: Math.round(pos.x), y: Math.round(pos.y) } : {}) },
      ...(from?.ref ? [{ op: 'addEdge' as const, source: from.ref, target: id, relation: '' }] : []),
    ], t('add a node'));
    if (!r || r.conflict) return;
    setSel({ kind: 'node', key: `#${id}` });
    setTitleFocus(Date.now());
  }, [view, homeKg, applyKg, lang, setSel]);

  const link = useCallback(async (sourceKey: string, targetKey: string) => {
    if (!view) return;
    const a = view.map.nodes.find((n) => n.key === sourceKey);
    const b = view.map.nodes.find((n) => n.key === targetKey);
    if (!a?.ref || !b?.ref || !a.kg || !b.kg || a.missing || b.missing) { reportError(t('Only nodes of a knowledge graph can be linked — put the deck\'s own words into a graph first.'), { severity: 'warning' }); return; }
    if (a.kg !== b.kg) { reportError(t('The two nodes are in different knowledge graphs — a link joins nodes of one graph.'), { severity: 'warning' }); return; }
    const r = await applyKg(a.kg, [{ op: 'addEdge', source: a.ref, target: b.ref, relation: '' }], t('add a link'));
    if (!r || r.conflict) return;
    setSel({ kind: 'link', kg: a.kg, source: a.ref, target: b.ref, relation: '' });
    setTitleFocus(Date.now());
  }, [view, applyKg, setSel]);

  const deleteSel = useCallback(() => {
    if (!sel || !view) return;
    if (sel.kind === 'beat') { const b = view.beats.find((x) => x.id === sel.id); void apply([{ op: 'removeBeat', id: sel.id }], t('remove {name}', { name: b?.title || sel.id })); }
    else if (sel.kind === 'branch') void apply([{ op: 'removeBranch', id: sel.id }], t('remove the branch'));
    else if (sel.kind === 'link') void applyKg(sel.kg, [{ op: 'removeEdge', source: sel.source, target: sel.target, relation: sel.relation }], t('remove a link'));
    else {
      const n = view.map.nodes.find((x) => x.key === sel.key);
      if (!n?.ref || !n.kg || n.missing) return;
      void applyKg(n.kg, [{ op: 'removeNode', id: n.ref }], t('delete {name}', { name: n.label }));
    }
    setSel(null);
  }, [sel, view, apply, applyKg, setSel]);

  /** Every node laid out again: the graphs' places and the deck's own. */
  const relayout = useCallback(async () => {
    if (!view || !res) return;
    for (const k of res.knowledge) {
      if (!k.ok) continue;
      const pos: Record<string, null> = {};
      for (const n of view.map.nodes) if (n.kg === k.path && n.ref && n.x != null) pos[n.ref] = null;
      if (Object.keys(pos).length) await applyKg(k.path, [{ op: 'moveNodes', positions: pos }], t('lay out again'));
    }
    await savePositions({}, true);
    setTimeout(() => mapRef.current?.fit(), 80);
  }, [view, res, applyKg, savePositions]);

  const pickFinding = useCallback((f: StoryFinding) => {
    if (focus === f) { setFocus(null); return; }
    setFocus(f.nodes.length ? f : null);
    if (f.beats[0]) setSelState({ kind: 'beat', id: f.beats[0] });
    else if (f.nodes[0]) setSelState({ kind: 'node', key: f.nodes[0] });
    if (f.nodes.length) showNodes(f.nodes);
    if (f.slides.length) goto(f.slides[0]);
  }, [focus, goto, showNodes]);

  // the analysis: a list under the map (wide), the inspector's overview (narrow)
  const sideRef = useRef<HTMLDivElement | null>(null);
  const showAnalysis = () => {
    if (wide) { setFindOpen(!findOpen); return; }
    setSel(null);
    setTimeout(() => {
      const el = sideRef.current?.querySelector('[data-part="analysis"]') as HTMLElement | null;
      if (el && sideRef.current) sideRef.current.scrollTop = el.offsetTop - 6;
    }, 30);
  };

  // keys: only those meant for this section (a menu's keys come through React's tree too)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!e.currentTarget.contains(e.target as Node) || isField(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); void st.undo(); return; }
    if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); void st.redo(); return; }
    if (mod) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { if (sel) { e.preventDefault(); deleteSel(); } return; }
    if (e.key === 'Escape') { setSel(null); return; }
    if (e.key === 'F2' && sel) { e.preventDefault(); setTitleFocus(Date.now()); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') && view && sel?.kind === 'beat') {
      const i = view.beats.findIndex((b) => b.id === sel.id);
      const j = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? i + 1 : i - 1;
      const b = view.beats[j];
      if (b) { e.preventDefault(); setSel({ kind: 'beat', id: b.id }); showNodes(b.knowledge.map((x) => x.key)); }
    }
  };

  const [aiMenu, setAiMenu] = useState<HTMLElement | null>(null);
  // an AI job (app/aiJobKinds.cjs has the procedure): the confirmation says what, how
  // long and where it runs — claude -p here, or an AI client over MCP
  const askAi = (kind: 'build' | 'reorganize' | 'suggest') => {
    setAiMenu(null);
    if (!deckPath) return;
    const name = deckPath.split('/').pop() || deckPath;
    const JOB = {
      build: {
        kind: 'storyBuild', title: t('Build the story: {name}', { name }),
        what: [
          t('Reads {name} and writes its story into the deck: beats on its slides, each with the knowledge it visits, its question, takeaway and link.', { name }),
          t('Uses the knowledge graphs the deck names — or finds one in the workspace, or makes one beside the deck — and adds the nodes the route needs.'),
          t('Keeps the story sheet and the beats you wrote.'),
        ],
      },
      suggest: { kind: 'storySuggest', title: t('Suggest a better story: {name}', { name }), what: [t('Reads {name}, its story and its knowledge graphs and proposes a better route, with reasons.', { name }), t('Writes nothing: the proposal is the job\'s summary.')] },
      reorganize: { kind: 'storyReorganize', title: t('Reorganize the slides to the story: {name}', { name }), what: [t('Takes a snapshot of {name}, then reorders, merges and adds slides to follow the route, and saves the deck.', { name }), t('Compare with the snapshot in Review → Changes (Put back per slide).')] },
    }[kind];
    requestAiJob({ ...JOB, deck: deckPath, lang });
  };

  if (!ai?.deckPath) {
    return <div className="mdp-story-empty">{tRich('Preview a deck (<0>*.slide.md</0>) to see its story: the route it takes through the knowledge graphs, beat by beat — and what makes it hard to follow.', { 0: <code /> })}</div>;
  }
  if (!res || !view) {
    return st.error
      ? <div className="mdp-story-empty"><h4>{t('The story could not be read')}</h4><div className="mdp-ai-muted">{st.error}</div><Button size="small" onClick={() => void st.reload()} sx={{ mt: 1, textTransform: 'none' }}>{t('Try again')}</Button></div>
      : <div className="mdp-story-loading">{t('Reading the story…')}</div>;
  }
  const v = view;
  const findings = v.analysis.findings;
  const errors = findings.filter((f) => f.level === 'error').length;
  const warns = findings.filter((f) => f.level === 'warn').length;
  const sumClass = errors ? 'error' : warns ? 'warn' : 'ok';
  const sumText = errors ? `✗ ${errors}${warns ? ` · ⚠ ${warns}` : ''}` : warns ? `⚠ ${warns}` : '✓';
  const noStory = !v.beats.length && !v.branches.length;
  const canAdd = res.knowledge.some((k) => k.ok);
  const mapEmpty = !v.map.nodes.length;
  const beatById = new Map(v.beats.map((b) => [b.id, b]));

  const bar = (
    <div className="mdp-story-bar">
      <div className="mdp-story-seg" role="group" aria-label={t('View')}>
        <button type="button" className={mode === 'map' ? 'on' : ''} onClick={() => setMode('map')} aria-pressed={mode === 'map'}>{t('Map')}</button>
        <button type="button" className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')} aria-pressed={mode === 'list'}>{t('Beats')}</button>
      </div>
      <Tooltip title={t('Add a beat at the slide in the preview (or after its beat)')}>
        <span><IconButton size="small" disabled={st.busy || !editable} onClick={() => void addBeat()} aria-label={t('Add a beat')} data-act="add"><AddIcon sx={{ fontSize: 18 }} /></IconButton></span>
      </Tooltip>
      <Tooltip title={st.canUndo ? t('Undo: {canUndo} (Ctrl+Z)', { canUndo: st.canUndo }) : t('Nothing to undo')}>
        <span><IconButton size="small" disabled={!st.canUndo || st.busy} onClick={() => void st.undo()} aria-label={t('Undo')} data-act="undo"><UndoIcon sx={{ fontSize: 17 }} /></IconButton></span>
      </Tooltip>
      <Tooltip title={st.canRedo ? t('Redo: {canRedo} (Ctrl+Y)', { canRedo: st.canRedo }) : t('Nothing to redo')}>
        <span><IconButton size="small" disabled={!st.canRedo || st.busy} onClick={() => void st.redo()} aria-label={t('Redo')} data-act="redo"><RedoIcon sx={{ fontSize: 17 }} /></IconButton></span>
      </Tooltip>
      {mode === 'map' && (
        <>
          <Tooltip title={t('Lay the map out again (forgets where the nodes were put)')}>
            <span><IconButton size="small" disabled={mapEmpty || st.busy} onClick={() => void relayout()} aria-label={t('Auto layout')} data-act="layout"><AccountTreeOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></span>
          </Tooltip>
          <Tooltip title={t('The beat of the slide in the preview')}>
            <span><IconButton size="small" disabled={!currentBeat} onClick={() => { if (currentBeat) { setSel({ kind: 'beat', id: currentBeat }); showNodes(beatKeys(currentBeat)); } }} aria-label={t('Show the current slide\'s beat')}><MyLocationIcon sx={{ fontSize: 16 }} /></IconButton></span>
          </Tooltip>
          <button type="button" className={`mdp-story-toggle${scopeAll ? ' on' : ''}`} onClick={() => setScopeAll(!scopeAll)} aria-pressed={scopeAll} title={t('The whole graphs, or only what the route visits and what is next to it')} data-act="scope">{t('Whole graph')}</button>
          <button type="button" className={`mdp-story-toggle${showLinks ? ' on' : ''}`} onClick={() => setShowLinks(!showLinks)} aria-pressed={showLinks} title={t('Show the graphs\' links (the route is always drawn)')} data-act="links">{t('Links')}</button>
        </>
      )}
      <div style={{ flex: 1 }} />
      {!noStory && <button type="button" className={`mdp-story-sum ${sumClass}`} onClick={showAnalysis} title={wide ? t('The analysis of the story — show / hide the list') : t('The analysis of the story')} data-act="analysis">{sumText}</button>}
      <Tooltip title={t('Ask an AI about this story')}>
        <IconButton size="small" onClick={(e) => setAiMenu(e.currentTarget)} aria-label={t('Ask AI')} data-act="ai"><AutoAwesomeOutlinedIcon sx={{ fontSize: 17 }} /></IconButton>
      </Tooltip>
      {max && (
        <Tooltip title={max.on ? t('Back to the dock') : t('Maximize the Story panel')}>
          <IconButton size="small" onClick={max.toggle} aria-label={max.on ? t('Back to the dock') : t('Maximize')} className="mdp-story-max" data-act="max">
            {max.on ? <CloseFullscreenIcon sx={{ fontSize: 16 }} /> : <OpenInFullIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
      )}
      <Menu anchorEl={aiMenu} open={!!aiMenu} onClose={() => setAiMenu(null)} transitionDuration={0} slotProps={{ paper: storyMenuPaper }}>
        <ListSubheader sx={{ lineHeight: 1.5, py: 0.5, fontSize: 11.5, maxWidth: 300, whiteSpace: 'normal', bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>{t('An AI job — MDP asks first, then claude -p or your AI client does it (AI Jobs panel).')}</ListSubheader>
        <MenuItem dense onClick={() => askAi('build')} data-job="storyBuild">{t('Build the story from the slides…')}</MenuItem>
        <MenuItem dense onClick={() => askAi('suggest')} data-job="storySuggest">{t('Suggest improvements…')}</MenuItem>
        <MenuItem dense onClick={() => askAi('reorganize')} data-job="storyReorganize">{t('Reorganize the slides to the story…')}</MenuItem>
      </Menu>
    </div>
  );

  const banners = (
    <>
      {res.legacyFlow && (
        <div className="mdp-story-banner" data-banner="legacy">
          <span>{t('This deck\'s story is still in its old flow file ({path}, {n} steps). MDP now keeps the story in the deck.', { path: res.legacyFlow.path.split('/').pop() || res.legacyFlow.path, n: res.legacyFlow.steps })}</span>
          <Button size="small" variant="contained" disableElevation disabled={!editable || st.busy} sx={{ textTransform: 'none', flexShrink: 0 }} onClick={() => void st.importLegacy()} data-act="import">{t('Move it into the deck')}</Button>
        </div>
      )}
      {!editable && (
        <div className="mdp-story-banner muted" data-banner="open">
          <span>{t('To change the story, open the deck in the editor.')}</span>
          <Button size="small" sx={{ textTransform: 'none', flexShrink: 0 }} onClick={() => ai.openFile(deckPath!)}>{t('Open')}</Button>
        </div>
      )}
    </>
  );

  // the beats along the route, the branches where they stand: drag a beat to move it
  // (with its slides)
  const stops = [
    ...v.beats.map((b) => ({ kind: 'beat' as const, slide: b.slide, b })),
    ...v.branches.map((x) => ({ kind: 'branch' as const, slide: x.slide, x })),
  ].sort((a, b) => a.slide - b.slide);
  const strip = (
    <div className="mdp-story-strip" aria-label={t('The beats')} data-part="strip">
      {stops.map((s, si) => {
        const last = si === stops.length - 1 ? ' last' : '';
        if (s.kind === 'branch') {
          const x = s.x;
          const on = sel?.kind === 'branch' && sel.id === x.id;
          return (
            <button key={`x-${x.id}`} type="button" className={`mdp-story-stop branch${on ? ' sel' : ''}${last}`} data-branch={x.id}
              onClick={() => { setSel({ kind: 'branch', id: x.id }); showNodes(x.knowledge.map((e) => e.key)); }}
              onDoubleClick={() => goto(x.slide)} title={`${tc('story', 'Branch')}: ${x.title}${x.purpose ? ` — ${x.purpose}` : ''}`}>
              <span className="n">⑂</span><span className="ttl">{x.title || t('(untitled)')}</span>
            </button>
          );
        }
        const b = s.b;
        const on = sel?.kind === 'beat' && sel.id === b.id;
        return (
          <button key={b.id} type="button" draggable={editable}
            className={`mdp-story-stop${on ? ' sel' : ''}${b.id === currentBeat ? ' cur' : ''}${b.skeleton ? ' skel' : ''}${last}`}
            style={{ '--kind': kindColor(b.kind) } as React.CSSProperties} data-beat={b.id}
            onClick={() => { setSel({ kind: 'beat', id: b.id }); showNodes(b.knowledge.map((e) => e.key)); }}
            onDoubleClick={() => goto(b.slide)}
            onDragStart={(e) => { dragState.current = b.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.id); }}
            onDragOver={(e) => { if (dragState.current && dragState.current !== b.id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => {
              e.preventDefault();
              const id = dragState.current;
              dragState.current = null;
              if (!id || id === b.id) return;
              const from = v.beats.findIndex((x) => x.id === id);
              const to = v.beats.findIndex((x) => x.id === b.id);
              // dropped on a later beat: after it; on an earlier one: before it
              const after = to > from ? b.id : (to > 0 ? v.beats[to - 1].id : null);
              const moving = beatById.get(id);
              void apply([{ op: 'moveBeat', id, after }], t('move {name}', { name: moving?.title || id }));
            }}
            onDragEnd={() => { dragState.current = null; }}
            title={`${b.n}. ${b.title}${b.slides.length ? ` · ${pagesLabel(v, b.slides)}` : ''}`}>
            <span className="n">{b.n}</span>
            <span className="ttl">{b.title || t('(untitled)')}</span>
            {b.slides.length > 0 && <span className="pg">{pagesLabel(v, b.slides)}</span>}
          </button>
        );
      })}
      {editable && <button type="button" className="mdp-story-stop add" onClick={() => void addBeat()} disabled={st.busy} title={t('Add a beat at the slide in the preview (or after its beat)')} aria-label={t('Add a beat')}>＋</button>}
    </div>
  );

  // the slide ribbon: every slide coloured by its beat
  const ribbon: React.ReactNode[] = [];
  let prevOwner: string | null | undefined;
  for (const f of v.slides) {
    const owner = f.beat ? beatById.get(f.beat) : null;
    const ownerKey = f.beat || (f.branch ? `x:${f.branch}` : null);
    if (prevOwner !== undefined && ownerKey !== prevOwner) ribbon.push(<span key={`g${f.slide}`} className="mdp-story-rib-gap" />);
    prevOwner = ownerKey;
    const color = owner ? kindColor(owner.kind) : '#9aa3ad';
    const label = f.cover ? 'C' : f.hidden ? '·' : String(f.page ?? '');
    const isSel = (owner && sel?.kind === 'beat' && sel.id === owner.id) || (f.branch && sel?.kind === 'branch' && sel.id === f.branch);
    const cls = ['mdp-story-rib', owner ? '' : f.branch ? 'branch' : 'none', f.hidden ? 'hid' : '', f.slide === currentSlide ? 'cur' : '', isSel ? 'selnode' : ''].filter(Boolean).join(' ');
    const where = `${f.cover ? t('cover') : f.hidden ? t('hidden slide {slide}', { slide: f.slide }) : pageLabel(v, f.slide)} — ${f.heading || t('(no heading)')}`;
    const ownerText = owner ? `${owner.n}. ${owner.title}` : f.branch ? `${tc('story', 'Branch')}: ${v.branches.find((x) => x.id === f.branch)?.title || ''}` : t('in no beat');
    ribbon.push(
      <button key={f.slide} type="button" className={cls} style={{ '--kind': color } as React.CSSProperties} data-slide={f.slide}
        data-peek-slide={f.slide} data-peek-caption={`${where} · ${ownerText}`} aria-label={where}
        onClick={() => { goto(f.slide); if (owner) { setSel({ kind: 'beat', id: owner.id }); showNodes(owner.knowledge.map((e) => e.key)); } else if (f.branch) setSel({ kind: 'branch', id: f.branch }); }}>{label}</button>,
    );
  }

  const emptyOverlay = noStory && !res.legacyFlow ? (
    <div className="mdp-story-overlay" data-empty="1">
      <h4>{t('No story yet')}</h4>
      <div>{tRich('A story is the deck\'s route through its <0>knowledge graphs</0>: beats on its slides, each visiting the knowledge it explains, with the audience\'s question and what they take away. Knowledge only kept in mind (a related topic, a later lecture) goes on dashed side paths.', { 0: <b /> })}</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <Button size="small" variant="contained" disableElevation disabled={st.busy || !editable} sx={{ textTransform: 'none' }} onClick={() => void addBeat()} data-act="first">{t('Add the first beat')}</Button>
        <Button size="small" variant="outlined" sx={{ textTransform: 'none' }} onClick={() => askAi('build')} data-act="ask-build">{t('Ask an AI to build it…')}</Button>
      </div>
      {!res.knowledge.length && <div className="mdp-ai-hint" style={{ marginTop: 8 }}>{t('No knowledge graph yet: attach or make one in the overview at the side.')}</div>}
    </div>
  ) : null;

  const center = mode === 'map'
    ? (
      <div className="mdp-story-canvas" data-view="map">
        {!mapEmpty && (
          <Suspense fallback={<div className="mdp-story-loading">{t('Loading the map…')}</div>}>
            <StoryMap
              ref={mapRef}
              deck={res.deck}
              view={v}
              sel={sel}
              currentBeat={currentBeat}
              focus={focus ? focus.nodes : null}
              scopeAll={scopeAll}
              showLinks={showLinks}
              wide={wide}
              canAdd={canAdd}
              onSelect={setSel}
              onGoto={goto}
              onAddNode={(pos, from) => void addNode(pos, from)}
              onLink={(s, tg) => void link(s, tg)}
              onMoved={(pos) => void savePositions(pos)}
            />
          </Suspense>
        )}
        {mapEmpty && !emptyOverlay && (
          <div className="mdp-story-overlay">
            <div>{canAdd ? t('The knowledge graphs are empty: double-click here to add the first node.') : t('No knowledge on the map yet: give the beats their knowledge (#id of a graph\'s node, or the deck\'s own words), or attach a knowledge graph.')}</div>
            {canAdd && <Button size="small" variant="outlined" sx={{ textTransform: 'none', mt: 1 }} onClick={() => void addNode()} data-act="first-node">{t('Add a node')}</Button>}
          </div>
        )}
        {emptyOverlay}
        {wide && !mapEmpty && <div className="mdp-story-hint">{canAdd ? t('Double-click: a new node · drag a node\'s right dot: a link · click the route: its beat · Delete · Ctrl+Z') : t('Click the route: its beat · drag a node to move it')}</div>}
      </div>
    )
    : (
      <div className="mdp-story-canvas" data-view="list">
        {noStory ? emptyOverlay : (
          <StoryList view={v} sel={sel} currentBeat={currentBeat} currentSlide={currentSlide} busy={st.busy || !editable} apply={apply} onSelect={setSel} onGoto={goto} />
        )}
      </div>
    );

  return (
    <div className={`mdp-story${wide ? '' : ' mdp-story-narrow'}`} ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} data-deck={res.deck}
      onPointerOver={peek.onPointerOver} onPointerOut={peek.onPointerOut}>
      {bar}
      {banners}
      {peek.layer}
      <div className="mdp-story-main">
        {center}
        <div className="mdp-story-side" ref={sideRef}>
          <StoryInspector
            res={res} view={v} sel={sel} currentSlide={currentSlide} currentBeat={currentBeat} busy={st.busy || !editable}
            apply={apply} applyKg={applyKg} onSelect={setSel} onGoto={goto} onShow={showNodes} onFinding={pickFinding}
            onOpenFile={(path) => ai.openFile(path)} kgFiles={kgFiles} titleFocus={titleFocus} narrow={!wide}
          />
        </div>
      </div>
      {(v.beats.length > 0 || v.branches.length > 0) && strip}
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
            <div key={`${f.code}-${i}`} className={`mdp-story-finding${focus === f ? ' on' : ''}`} onClick={() => pickFinding(f)} data-code={f.code}>
              <span className={`lv ${f.level}`}>{f.level === 'error' ? '✗' : f.level === 'warn' ? '⚠' : 'i'}</span>
              <span>{findingText(f)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mdp-story-ribbon" aria-label={t('The slides and their beats')}>{ribbon}</div>
    </div>
  );
};

/** The beat being dragged along the strip (one at a time in the whole app). */
const dragState: { current: string | null } = { current: null };

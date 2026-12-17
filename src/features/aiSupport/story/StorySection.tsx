import React, { Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react';
import { Button, IconButton, ListSubheader, Menu, MenuItem, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { useStory } from './useStory';
import { StoryInspector } from './StoryInspector';
import { storyMenuPaper } from './storyStyles';
import { StoryList } from './StoryList';
import { useSlidePeek } from './useSlidePeek';
import type { StoryGraphHandle, StorySel } from './StoryGraph';
import type { StoryFinding, StoryView } from './storyTypes';
import { KIND_NONE_COLOR, kindInfo } from './storyTypes';
import { requestAiJob } from '../jobs/aiJobRequest';
import './story.css';

const StoryGraph = lazy(() => import('./StoryGraph'));

const MODE_KEY = 'mdp.story.mode';
const REL_KEY = 'mdp.story.relations';
const FIND_KEY = 'mdp.story.findings';
const WIDE = 700;
const readLs = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const writeLs = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
const isField = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]');

/** The Story panel: the deck's story graph (its flow file as a graph), to see, design
 *  and analyse the story — the main line solid, relations dashed, every node with its
 *  pages (a page under the pointer shows its slide). Everything is written to the flow
 *  file at once (undo / redo here). `max` = the panel's maximize switch. */
export const StorySection: React.FC<{ max?: { on: boolean; toggle: () => void } }> = ({ max }) => {
  const p = usePreview();
  const peek = useSlidePeek();
  const ai = p.aiSupport;
  const deckPath = ai?.deckPath || null;
  const facts = p.review?.facts;
  const slidesKey = useMemo(() => (facts || []).map((f) => `${f.slide}|${f.id}|${f.heading}|${f.hidden ? 1 : 0}|${f.cover ? 1 : 0}`).join('\n'), [facts]);
  const st = useStory(deckPath, ai?.deckText, slidesKey);
  const view: StoryView | null = st.res?.view || null;

  const [mode, setModeState] = useState<'graph' | 'list'>(() => (readLs(MODE_KEY, 'graph') === 'list' ? 'list' : 'graph'));
  const setMode = (m: 'graph' | 'list') => { setModeState(m); writeLs(MODE_KEY, m); };
  const [showRel, setShowRelState] = useState(() => readLs(REL_KEY, '1') !== '0');
  const setShowRel = (v: boolean) => { setShowRelState(v); writeLs(REL_KEY, v ? '1' : '0'); };
  const [findOpen, setFindOpenState] = useState(() => readLs(FIND_KEY, '1') !== '0');
  const setFindOpen = (v: boolean) => { setFindOpenState(v); writeLs(FIND_KEY, v ? '1' : '0'); };
  const [selRaw, setSelState] = useState<StorySel>(null);
  // a node / an arrow gone (an undo, an AI's edit): nothing selected
  const sel: StorySel = useMemo(() => {
    if (!selRaw || !view) return null;
    if (selRaw.kind === 'node') return view.nodes.some((n) => n.id === selRaw.id) ? selRaw : null;
    return view.edges.some((e) => e.from === selRaw.from && e.to === selRaw.to && e.type === selRaw.type) ? selRaw : null;
  }, [selRaw, view]);
  const [focus, setFocus] = useState<StoryFinding | null>(null);
  const [titleFocus, setTitleFocus] = useState(0);
  const graphRef = useRef<StoryGraphHandle | null>(null);
  const [wide, setWide] = useState(false);
  // the section's width (the inspector beside the graph or under it), from its root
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
  // another deck: nothing selected
  const [selDeck, setSelDeck] = useState(deckPath);
  if (selDeck !== deckPath) { setSelDeck(deckPath); setSelState(null); setFocus(null); }

  const currentSlide = view && p.currentSlideIndex >= 0 && p.currentSlideIndex < view.slides.length ? p.currentSlideIndex + 1 : null;
  const currentNode = currentSlide && view ? view.slides[currentSlide - 1]?.node || null : null;
  const goto = useCallback((slide: number) => { p.gotoSlide?.(slide - 1); }, [p]);
  const lang = view?.lang || 'ja';
  const newTitle = lang === 'en' ? 'New step' : '新しい段';

  const { apply, savePositions } = st;
  const addNode = useCallback(async (opts: { after?: string | null; pos?: { x: number; y: number }; from?: { id: string; type: 'main' | 'related' }; title?: string; kind?: 'question' }) => {
    // a neutral id (n5): one made from the placeholder title would outlive the title
    const taken = new Set(view?.nodes.map((n) => n.id) || []);
    let k = taken.size + 1;
    while (taken.has(`n${k}`)) k++;
    const r = await apply([{
      op: 'addNode', id: `n${k}`, title: opts.title || newTitle, ...(opts.kind ? { kind: opts.kind } : {}),
      after: opts.after ?? null,
      ...(opts.from ? { splice: false, from: [{ id: opts.from.id, type: opts.from.type }] } : {}),
    }], 'add node');
    const id = r?.created?.[0];
    if (!id) return;
    if (opts.pos) await savePositions({ [id]: opts.pos });
    setSel({ kind: 'node', id });
    setTitleFocus(Date.now());
  }, [apply, savePositions, newTitle, setSel, view]);

  const addAfterSelected = () => {
    if (!view) return;
    const after = sel?.kind === 'node' ? sel.id : (view.analysis.summary.mainLine.at(-1) ?? view.nodes.at(-1)?.id ?? null);
    void addNode({ after });
  };
  const deleteSel = useCallback(() => {
    if (!sel || !view) return;
    if (sel.kind === 'node') {
      const n = view.nodes.find((x) => x.id === sel.id);
      void apply([{ op: 'removeNode', id: sel.id }], `remove ${n?.title || sel.id}`);
    } else void apply([{ op: 'removeEdge', from: sel.from, to: sel.to, type: sel.type }], 'remove arrow');
    setSel(null);
  }, [sel, view, apply, setSel]);

  const pickFinding = useCallback((f: StoryFinding) => {
    if (focus === f) { setFocus(null); return; }
    setFocus(f.nodes.length ? f : null);
    if (f.nodes[0]) setSelState({ kind: 'node', id: f.nodes[0] });
    if (f.nodes.length) setTimeout(() => graphRef.current?.show(f.nodes), 30);
    if (f.slides.length) goto(f.slides[0]);
  }, [focus, goto]);

  // the analysis: a list under the graph (wide), the side's overview (narrow)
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
    if (e.key === 'F2' && sel?.kind === 'node') { e.preventDefault(); setTitleFocus(Date.now()); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && view && sel?.kind === 'node') {
      const e2 = view.edges.find((x) => x.type === 'main' && (e.key === 'ArrowDown' ? x.from === sel.id : x.to === sel.id));
      const to = e2 ? (e.key === 'ArrowDown' ? e2.to : e2.from) : null;
      if (to && view.nodes.some((n) => n.id === to)) { e.preventDefault(); setSel({ kind: 'node', id: to }); setTimeout(() => graphRef.current?.show([to]), 0); }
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
      build: { kind: 'storyBuild', title: `Build the story graph: ${name}`, what: [`Reads ${name} and writes its story graph — claims, questions, examples, definitions, the main line and the relations — into ${st.res?.flowPath || 'its flow file'}.`, 'Keeps the numbers and the story sheet you wrote.'] },
      suggest: { kind: 'storySuggest', title: `Suggest a better story: ${name}`, what: [`Reads ${name} and its story graph and proposes changes to nodes and arrows, with reasons.`, 'Writes nothing: the proposal is the job\'s summary.'] },
      reorganize: { kind: 'storyReorganize', title: `Reorganize the slides to the story: ${name}`, what: [`Takes a snapshot of ${name}, then reorders, merges and adds slides to follow the main line, and saves the deck.`, 'Compare with the snapshot in Review → Changes (Put back per slide).'] },
    }[kind];
    requestAiJob({ ...JOB, deck: deckPath, lang });
  };

  if (!ai?.deckPath) {
    return <div className="mdp-story-empty">Preview a deck (<code>*.slide.md</code>) to see its story: its points with their pages, the main line, the relations — and what makes it hard to follow.</div>;
  }
  if (!st.res) {
    return st.error
      ? <div className="mdp-story-empty"><h4>The story could not be read</h4><div className="mdp-ai-muted">{st.error}</div><Button size="small" onClick={() => void st.reload()} sx={{ mt: 1, textTransform: 'none' }}>Try again</Button></div>
      : <div className="mdp-story-loading">Reading the story…</div>;
  }
  const res = st.res;
  const v = res.view;
  const s = v.analysis.summary;
  const errors = v.analysis.findings.filter((f) => f.level === 'error').length;
  const warns = v.analysis.findings.filter((f) => f.level === 'warn').length;
  const sumClass = errors ? 'error' : warns ? 'warn' : 'ok';
  const sumText = errors ? `✗ ${errors}${warns ? ` · ⚠ ${warns}` : ''}` : warns ? `⚠ ${warns}` : (s.singleLine ? '✓ one main line' : '✓');
  const empty = !v.nodes.length;
  const byId = new Map(v.nodes.map((n) => [n.id, n]));

  const bar = (
    <div className="mdp-story-bar">
      <div className="mdp-story-seg" role="group" aria-label="View">
        <button type="button" className={mode === 'graph' ? 'on' : ''} onClick={() => setMode('graph')} aria-pressed={mode === 'graph'}>Graph</button>
        <button type="button" className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')} aria-pressed={mode === 'list'}>List</button>
      </div>
      <Tooltip title={sel?.kind === 'node' ? 'Add a node after the selected one (on the main line)' : 'Add a node at the end of the main line'}>
        <span><IconButton size="small" disabled={st.busy} onClick={addAfterSelected} aria-label="Add a node" data-act="add"><AddIcon sx={{ fontSize: 18 }} /></IconButton></span>
      </Tooltip>
      <Tooltip title={st.canUndo ? `Undo: ${st.canUndo} (Ctrl+Z)` : 'Nothing to undo'}>
        <span><IconButton size="small" disabled={!st.canUndo || st.busy} onClick={() => void st.undo()} aria-label="Undo" data-act="undo"><UndoIcon sx={{ fontSize: 17 }} /></IconButton></span>
      </Tooltip>
      <Tooltip title={st.canRedo ? `Redo: ${st.canRedo} (Ctrl+Y)` : 'Nothing to redo'}>
        <span><IconButton size="small" disabled={!st.canRedo || st.busy} onClick={() => void st.redo()} aria-label="Redo" data-act="redo"><RedoIcon sx={{ fontSize: 17 }} /></IconButton></span>
      </Tooltip>
      {mode === 'graph' && (
        <>
          <Tooltip title="Lay the graph out again (forgets where you moved the nodes)">
            <span><IconButton size="small" disabled={empty} onClick={() => { void savePositions({}, true); setTimeout(() => graphRef.current?.fit(), 60); }} aria-label="Auto layout" data-act="layout"><AccountTreeOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></span>
          </Tooltip>
          <Tooltip title="The node of the slide in the preview">
            <span><IconButton size="small" disabled={!currentNode} onClick={() => { if (currentNode) { setSel({ kind: 'node', id: currentNode }); graphRef.current?.show([currentNode]); } }} aria-label="Show the current slide's node"><MyLocationIcon sx={{ fontSize: 16 }} /></IconButton></span>
          </Tooltip>
          <button type="button" className={`mdp-story-toggle${showRel ? ' on' : ''}`} onClick={() => setShowRel(!showRel)} aria-pressed={showRel} title="Show the relations (dashed arrows)">⇢ relations</button>
        </>
      )}
      <div style={{ flex: 1 }} />
      {!empty && <button type="button" className={`mdp-story-sum ${sumClass}`} onClick={showAnalysis} title={wide ? 'The analysis of the story — show / hide the list' : 'The analysis of the story'} data-act="analysis">{sumText}</button>}
      <Tooltip title="Ask an AI about this story">
        <IconButton size="small" onClick={(e) => setAiMenu(e.currentTarget)} aria-label="Ask AI" data-act="ai"><AutoAwesomeOutlinedIcon sx={{ fontSize: 17 }} /></IconButton>
      </Tooltip>
      {res.exists && (
        <Tooltip title={`Open ${res.flowPath} in the editor`}>
          <IconButton size="small" onClick={() => ai.openFile(res.flowPath)} aria-label="Open the flow file"><DescriptionOutlinedIcon sx={{ fontSize: 17 }} /></IconButton>
        </Tooltip>
      )}
      {max && (
        <Tooltip title={max.on ? 'Back to the dock' : 'Maximize the Story panel'}>
          <IconButton size="small" onClick={max.toggle} aria-label={max.on ? 'Back to the dock' : 'Maximize'} className="mdp-story-max" data-act="max">
            {max.on ? <CloseFullscreenIcon sx={{ fontSize: 16 }} /> : <OpenInFullIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
      )}
      <Menu anchorEl={aiMenu} open={!!aiMenu} onClose={() => setAiMenu(null)} transitionDuration={0} slotProps={{ paper: storyMenuPaper }}>
        <ListSubheader sx={{ lineHeight: 1.5, py: 0.5, fontSize: 11.5, maxWidth: 300, whiteSpace: 'normal', bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>An AI job — MDP asks first, then claude -p or your AI client does it (AI Jobs panel).</ListSubheader>
        <MenuItem dense onClick={() => askAi('build')} data-job="storyBuild">Build the story from the slides…</MenuItem>
        <MenuItem dense onClick={() => askAi('suggest')} data-job="storySuggest">Suggest improvements…</MenuItem>
        <MenuItem dense onClick={() => askAi('reorganize')} data-job="storyReorganize">Reorganize the slides to the story…</MenuItem>
      </Menu>
    </div>
  );

  if (empty) {
    return (
      <div className="mdp-story" ref={rootRef} onPointerOver={peek.onPointerOver} onPointerOut={peek.onPointerOut}>
        {bar}
        {peek.layer}
        <div className="mdp-story-empty" data-empty="1">
          <h4>{res.exists ? 'The flow file has no steps yet' : 'No story yet'}</h4>
          <div>The story graph shows how the deck’s argument runs: its points (a question, a claim, an example…) as nodes with their pages, the <b>main line</b> as solid arrows, <b>relations</b> (a premise, a foreshadowing) as dashed ones — and what makes it hard to follow.</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <Button size="small" variant="contained" disableElevation disabled={st.busy} sx={{ textTransform: 'none' }}
              onClick={() => void addNode({ title: lang === 'en' ? 'The opening question' : '冒頭の問い', kind: 'question' })} data-act="first">Add the first node</Button>
            <Button size="small" variant="outlined" sx={{ textTransform: 'none' }} onClick={() => askAi('build')} data-act="ask-build">Ask an AI to build it…</Button>
          </div>
          <div className="mdp-ai-hint" style={{ marginTop: 10 }}>It is written to <code>{res.flowPath}</code> beside the deck — the lecture flow file, which an AI reads and writes with get_story / patch_story.</div>
        </div>
      </div>
    );
  }

  // the slide ribbon: every slide coloured by the node it belongs to
  const ribbon: React.ReactNode[] = [];
  let prevOwner: string | null | undefined;
  for (const f of v.slides) {
    if (prevOwner !== undefined && f.node !== prevOwner) ribbon.push(<span key={`g${f.slide}`} className="mdp-story-rib-gap" />);
    prevOwner = f.node;
    const owner = f.node ? byId.get(f.node) : null;
    const color = owner ? kindInfo(owner.kind)?.color || KIND_NONE_COLOR : KIND_NONE_COLOR;
    const label = f.cover ? 'C' : f.hidden ? '·' : String(f.page);
    const cls = ['mdp-story-rib', owner ? (f.named ? '' : 'inherited') : 'none', f.hidden ? 'hid' : '', f.slide === currentSlide ? 'cur' : '', owner && sel?.kind === 'node' && sel.id === owner.id ? 'selnode' : ''].filter(Boolean).join(' ');
    const where = `${f.cover ? 'cover' : f.hidden ? `hidden slide ${f.slide}` : `p.${f.page}`} — ${f.heading || '(no heading)'}${f.id ? ` #${f.id}` : ''}`;
    ribbon.push(
      <button key={f.slide} type="button" className={cls} style={{ '--kind': color } as React.CSSProperties} data-slide={f.slide}
        data-peek-slide={f.slide} data-peek-caption={`${where} · ${owner ? `${owner.num ? `${owner.num}. ` : ''}${owner.title}${f.named ? '' : ' (runs on from it)'}` : 'in no node'}`} aria-label={where}
        onClick={() => { goto(f.slide); if (owner) { setSel({ kind: 'node', id: owner.id }); graphRef.current?.show([owner.id]); } }}>{label}</button>,
    );
  }

  const graph = mode === 'graph'
    ? (
      <div className="mdp-story-canvas" data-view="graph">
        <Suspense fallback={<div className="mdp-story-loading">Loading the graph…</div>}>
          <StoryGraph
            ref={graphRef}
            deck={res.deck}
            view={v}
            positions={res.positions || {}}
            sel={sel}
            current={currentNode}
            currentSlide={currentSlide}
            showRelations={showRel}
            focus={focus ? focus.nodes : null}
            wide={wide}
            onSelect={(x) => { setSel(x); }}
            onGoto={goto}
            onAddAt={(pos, from) => void addNode({ pos, from, after: from?.id ?? null })}
            onConnect={(from, to, type) => void apply([{ op: 'addEdge', from, to, type }], type === 'main' ? 'main arrow' : 'relation').then((r) => { if (r) setSel({ kind: 'edge', from, to, type }); })}
            onMoved={(pos) => void savePositions(pos)}
          />
        </Suspense>
        {wide && <div className="mdp-story-hint">Double-click: a new node · drag a bottom dot: the main line · a side dot: a relation · Delete · Ctrl+Z</div>}
      </div>
    )
    : (
      <div className="mdp-story-canvas" data-view="list">
        <StoryList view={v} sel={sel} current={currentNode} busy={st.busy} apply={apply} onSelect={setSel} onGoto={goto} />
      </div>
    );

  const findings = v.analysis.findings;
  return (
    <div className={`mdp-story${wide ? '' : ' mdp-story-narrow'}`} ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} data-deck={res.deck}
      onPointerOver={peek.onPointerOver} onPointerOut={peek.onPointerOut}>
      {bar}
      {peek.layer}
      <div className="mdp-story-main">
        {graph}
        <div className="mdp-story-side" ref={sideRef}>
          <StoryInspector view={v} sel={sel} currentSlide={currentSlide} busy={st.busy} apply={apply} onSelect={setSel} onGoto={goto} onFinding={pickFinding} titleFocus={titleFocus} narrow={!wide} />
        </div>
      </div>
      {wide && findOpen && findings.length > 0 && (
        <div className="mdp-story-findings" data-part="findings">
          <div className="mdp-story-findings-head">
            <span>Analysis — {errors ? `${errors} error(s), ` : ''}{warns} warning(s), {findings.length - errors - warns} note(s)</span>
            <span style={{ flex: 1 }} />
            <button type="button" className="mdp-ai-link" onClick={() => setFindOpen(false)}>hide</button>
          </div>
          {findings.map((f, i) => (
            <div key={`${f.code}-${i}`} className={`mdp-story-finding${focus === f ? ' on' : ''}`} onClick={() => pickFinding(f)} data-code={f.code}>
              <span className={`lv ${f.level}`}>{f.level === 'error' ? '✗' : f.level === 'warn' ? '⚠' : 'i'}</span>
              <span>{f.text}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mdp-story-ribbon" aria-label="The slides and their nodes">{ribbon}</div>
    </div>
  );
};

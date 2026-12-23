import React, { Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react';
import { Button, IconButton, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import RouteIcon from '@mui/icons-material/Route';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import type { FileNode } from '../../../types';
import { reportError } from '../../../components/error/errorReporter';
import { useStory } from './useStory';
import { StoryInspector } from './StoryInspector';
import { StoryList } from './StoryList';
import { useSlidePeek } from './useSlidePeek';
import type { StoryMapHandle } from './StoryMap';
import type { SlideCheckRecord, StoryCheckRecord, StoryFinding, StorySel, StoryView } from './storyTypes';
import { kindColor } from './storyTypes';
import { entryRaw, findingText, pageLabel, pagesLabel } from './storyText';
import { requestAiJob } from '../jobs/aiJobRequest';
import { StoryAiMenu, StoryFlowBar } from './StoryFlowBar';
import { KgChangesBanner } from './KgChanges';
import type { StoryActions } from './storyActions';
import { showAiPanel } from '../../../pages/EditorPage/dock/dockShared';
import { maxLevel, parseScope, scopeText, shownKeys, type MapScope } from './mapScope';
import './story.css';
import { t, tc, tRich, useLang } from '../../../i18n';

const StoryMap = lazy(() => import('./StoryMap'));

const MODE_KEY = 'mdp.story.mode';
const LINKS_KEY = 'mdp.story.links';
const SCOPE_KEY = 'mdp.story.scope';
/** The nodes opened on each deck's map ({deck: ['#id', …]}; the last 40 decks). */
const OPEN_KEY = 'mdp.story.open';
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
  // what the map shows of the graphs: around the route, down to a level, all — the person's
  // choice (every deck), else the level the graph opens with (its start view), else all of a
  // small graph and what is around the route of a big one
  const [scopeSet, setScopeState] = useState<string | null>(() => readLs(SCOPE_KEY, null));
  const levels = view ? maxLevel(view) : 1;
  const startLevel = res?.knowledge.find((k) => k.ok && k.startView?.level != null)?.startView?.level ?? null;
  const stored = parseScope(scopeSet);
  const scope: MapScope = stored != null
    ? (typeof stored === 'number' && stored >= levels ? 'all' : stored)
    : startLevel != null && startLevel < levels ? startLevel : (view?.map.nodes.length ?? 0) <= BIG_MAP ? 'all' : 'near';
  const setScope = (v: MapScope) => { const x = scopeText(v); setScopeState(x); writeLs(SCOPE_KEY, x); };
  // the nodes opened ("+N"), per deck — at first those the graph's start view opens
  const [openAll, setOpenAll] = useState<Record<string, string[]>>(() => {
    try { const v = JSON.parse(readLs(OPEN_KEY, '{}') || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
  });
  const opened = useMemo<string[]>(() => {
    if (!deckPath) return [];
    const own = openAll[deckPath];
    if (Array.isArray(own)) return own;
    return (res?.knowledge || []).flatMap((k) => (k.ok && k.startView ? k.startView.open.map((id) => `#${id}`) : []));
  }, [deckPath, openAll, res]);
  const toggleOpen = useCallback((key: string) => {
    if (!deckPath) return;
    setOpenAll((prev) => {
      const cur = Array.isArray(prev[deckPath]) ? prev[deckPath] : opened;
      const next: Record<string, string[]> = { ...prev, [deckPath]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] };
      const decks = Object.keys(next);
      for (const d of decks.slice(0, Math.max(0, decks.length - 40))) delete next[d];
      writeLs(OPEN_KEY, JSON.stringify(next));
      return next;
    });
  }, [deckPath, opened]);
  const shownCount = useMemo(() => (view ? shownKeys(view, scope, opened).size : 0), [view, scope, opened]);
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
  // drawing the route: a click on a node of the map = a beat that visits it
  const [routeMode, setRouteMode] = useState(false);
  const [selDeck, setSelDeck] = useState(deckPath);
  if (selDeck !== deckPath) { setSelDeck(deckPath); setSelState(null); setFocus(null); setRouteMode(false); }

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

  /** A node put on the route: a new beat that visits it, after the selected beat (else the
   *  last) — or, `into` (Shift), the node added to the selected beat. A beat made here has
   *  no slide yet: an empty one is put after the beat before it (③ fills it). */
  const routeTo = useCallback(async (key: string, into = false) => {
    if (!view) return;
    const n = view.map.nodes.find((x) => x.key === key);
    if (!n) return;
    const entry = entryRaw(key);
    const selBeat = sel?.kind === 'beat' ? view.beats.find((b) => b.id === sel.id) : null;
    if (into && selBeat) {
      if (selBeat.knowledge.some((e) => e.key === key)) return;
      await apply([{ op: 'visit', beat: selBeat.id, entry }], t('add to the beat'));
      showNodes([key]);
      return;
    }
    const after = selBeat?.id ?? view.beats.at(-1)?.id;
    const r = await apply([{ op: 'addBeat', title: n.label || entry, knowledge: [entry], ...(after ? { after } : {}) }], t('add a beat'));
    const id = r?.created?.[0];
    if (id) setSel({ kind: 'beat', id });
  }, [view, sel, apply, setSel, showNodes]);

  const onMapSelect = useCallback((s: StorySel, how?: { shift?: boolean }) => {
    if (routeMode && s?.kind === 'node') { void routeTo(s.key, !!how?.shift); return; }
    setSel(s);
  }, [routeMode, routeTo, setSel]);

  /** The graph new nodes go into: the selected node's, else the first one that can be written. */
  const homeKg = useMemo(() => {
    if (!res) return null;
    const selNode = sel?.kind === 'node' ? view?.map.nodes.find((n) => n.key === sel.key) : null;
    if (selNode?.kg && res.knowledge.some((k) => k.ok && !k.readOnly && k.path === selNode.kg)) return selNode.kg;
    return res.knowledge.find((k) => k.ok && !k.readOnly)?.path || null;
  }, [res, sel, view]);
  /** Why a graph cannot be changed here (a git link's), or ''. */
  const readOnlyOf = useCallback((path: string | null | undefined) => (path && res?.knowledge.find((k) => k.path === path)?.readOnly) || '', [res]);
  const warnReadOnly = useCallback((path: string) => {
    reportError(t('This knowledge graph is read only here ({why}) — change it where it is kept.', { why: readOnlyOf(path) }), { severity: 'warning' });
  }, [readOnlyOf]);

  const addNode = useCallback(async (pos?: { x: number; y: number }, fromKey?: string) => {
    if (!view) return;
    const from = fromKey ? view.map.nodes.find((n) => n.key === fromKey) : null;
    if (from?.kg && readOnlyOf(from.kg)) { warnReadOnly(from.kg); return; }
    const kg = from?.kg || homeKg;
    if (!kg) {
      reportError(res?.knowledge.some((k) => k.ok)
        ? t('The knowledge graphs of this deck are read only here — attach or make one that can be written.')
        : t('Attach a knowledge graph first (the overview: click an empty place of the map).'), { severity: 'warning' });
      return;
    }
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
  }, [view, homeKg, applyKg, lang, setSel, readOnlyOf, warnReadOnly, res]);

  const link = useCallback(async (sourceKey: string, targetKey: string) => {
    if (!view) return;
    const a = view.map.nodes.find((n) => n.key === sourceKey);
    const b = view.map.nodes.find((n) => n.key === targetKey);
    if (!a?.ref || !b?.ref || !a.kg || !b.kg || a.missing || b.missing) { reportError(t('Only nodes of a knowledge graph can be linked — put the deck\'s own words into a graph first.'), { severity: 'warning' }); return; }
    if (a.kg !== b.kg) { reportError(t('The two nodes are in different knowledge graphs — a link joins nodes of one graph.'), { severity: 'warning' }); return; }
    if (readOnlyOf(a.kg)) { warnReadOnly(a.kg); return; }
    const r = await applyKg(a.kg, [{ op: 'addEdge', source: a.ref, target: b.ref, relation: '' }], t('add a link'));
    if (!r || r.conflict) return;
    setSel({ kind: 'link', kg: a.kg, source: a.ref, target: b.ref, relation: '' });
    setTitleFocus(Date.now());
  }, [view, applyKg, setSel, readOnlyOf, warnReadOnly]);

  const deleteSel = useCallback(() => {
    if (!sel || !view) return;
    if (sel.kind === 'beat') { const b = view.beats.find((x) => x.id === sel.id); void apply([{ op: 'removeBeat', id: sel.id }], t('remove {name}', { name: b?.title || sel.id })); }
    else if (sel.kind === 'branch') void apply([{ op: 'removeBranch', id: sel.id }], t('remove the branch'));
    else if (sel.kind === 'link') {
      if (readOnlyOf(sel.kg)) { warnReadOnly(sel.kg); return; }
      void applyKg(sel.kg, [{ op: 'removeEdge', source: sel.source, target: sel.target, relation: sel.relation }], t('remove a link'));
    } else {
      const n = view.map.nodes.find((x) => x.key === sel.key);
      if (!n?.ref || !n.kg || n.missing) return;
      if (readOnlyOf(n.kg)) { warnReadOnly(n.kg); return; }
      void applyKg(n.kg, [{ op: 'removeNode', id: n.ref }], t('delete {name}', { name: n.label }));
    }
    setSel(null);
  }, [sel, view, apply, applyKg, setSel, readOnlyOf, warnReadOnly]);

  /** Every node laid out again: the graphs' places and the deck's own. */
  const relayout = useCallback(async () => {
    if (!view || !res) return;
    for (const k of res.knowledge) {
      if (!k.ok || k.readOnly) continue;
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
    if (e.key === 'Escape') { if (routeMode) setRouteMode(false); else setSel(null); return; }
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
  const askAi = (kind: AskKind) => {
    setAiMenu(null);
    if (!deckPath) return;
    const name = deckPath.split('/').pop() || deckPath;
    const sc = res?.slideCheck || null;
    // the beats the newest slide check found short, by their ids now
    const short = sc ? sc.located.filter((l) => l.now && sc.records[l.id] && sc.records[l.id].verdict !== 'met').map((l) => l.now as string) : [];
    const stc = res?.storyCheck || null;
    // the beats the newest story check found weak or broken, by their ids now
    const weak = stc ? stc.located.filter((l) => l.now && stc.records[l.id] && stc.records[l.id].verdict !== 'sound').map((l) => l.now as string) : [];
    const kgOpen = (res?.knowledgeChecks || []).reduce((a, k) => a + (k.check && k.check.status === 'done' ? k.check.metrics.open : 0), 0);
    const selBeat = sel?.kind === 'beat' && view ? view.beats.find((b) => b.id === sel.id) : null;
    const JOB = {
      knowledge: {
        kind: 'knowledgeBuild', title: t('Build up the knowledge graph: {name}', { name }),
        what: [
          t('Reads {name} and the knowledge graphs it names (or finds one, or makes one where the decks of its subject can share it).', { name }),
          t('Adds the nodes the deck needs — each with its level, content and sources — and the relations between them, each named in words.'),
          t('Writes no slide and no beat.'),
        ],
      },
      kgCheck: {
        kind: 'knowledgeCheck', title: t('Check the knowledge graph: {name}', { name }),
        what: [
          t('An AI reads each knowledge graph {name} names, whole: wrong or unclear content, knowledge the deck\'s goals need that the graph lacks, wrong or missing links, nodes too coarse or too fine, twins, missing sources.', { name }),
          t('Changes nothing: the findings show under each graph in the overview, with the graph operations that fix them (Apply).'),
        ],
      },
      kgFix: {
        kind: 'knowledgeBuild', title: t('Fix what the knowledge check found: {name}', { name }), params: { fix: true },
        what: [
          t('Applies or makes the changes the knowledge check found ({n} open), dismisses what it judges wrong with the reason, then checks the graph again.', { n: kgOpen }),
          t('The previous version of a graph is kept in .mdp/mcp-backups; Undo here takes a change back.'),
        ],
      },
      storyCheck: {
        kind: 'storyCheck', title: t('Check the story: {name}', { name }),
        what: [
          t('An AI walks {name}\'s route as its audience, beat by beat, without the slides: does each beat pick up the question before it, is what it needs known by then, can the audience reach its insight, does it lead on — and does the route reach the sheet\'s goals.', { name }),
          t('Changes nothing: the verdicts show on the beats here.'),
        ],
      },
      storyCheckChanged: {
        kind: 'storyCheck', title: t('Check the changed beats of the story again: {name}', { name }), params: { onlyChanged: true },
        what: [
          t('Judges again only the beats of {name} whose story changed since the last story check (and their neighbours); the others keep their verdicts.', { name }),
          t('Changes nothing: the verdicts show on the beats here.'),
        ],
      },
      routeFix: {
        kind: 'storyRoute', title: t('Mend the story where it does not hold: {name}', { name }), params: { fix: true },
        what: [
          t('Mends the {n} beats the story check found weak or broken — their question, knowledge, insight, link or order — and the story sheet if it was found short; writes no slide content.', { n: weak.length }),
          t('Then checks the story again. Undo here takes the change back.'),
        ],
      },
      route: {
        kind: 'storyRoute', title: t('Draw the route: {name}', { name }),
        what: [
          t('Draws {name}\'s route on its knowledge graphs: the story sheet (goals, what the audience already knows) and a beat for each stretch of the talk, with its question, insight and link.', { name }),
          t('A beat with no slide yet gets an empty slide for step 3. Writes only the story\'s marks, no slide content.'),
        ],
      },
      generate: {
        kind: 'storyGenerate', title: t('Make the slides of the empty beats: {name}', { name }),
        what: [
          t('Takes a snapshot of {name}, then writes the slides of every beat that has none yet, from the beat and the knowledge it visits.', { name }),
          t('Then checks that the new slides carry the story. Compare with the snapshot in Review → Changes.'),
        ],
      },
      generateBeat: {
        kind: 'storyGenerate', title: t('Make the slides of beat {n}: {name}', { n: selBeat?.n ?? '', name }), params: { beats: selBeat ? [selBeat.id] : [] },
        what: [
          t('Takes a snapshot of {name}, then writes the slides of beat {n} ({title}) anew from the beat and the knowledge it visits.', { name, n: selBeat?.n ?? '', title: selBeat?.title || '' }),
          t('Compare with the snapshot in Review → Changes (Put back per slide).'),
        ],
      },
      fix: {
        kind: 'storyGenerate', title: t('Fix the beats found short: {name}', { name }), params: { beats: short, fix: true },
        what: [
          t('Takes a snapshot of {name}, then changes the slides of the {n} beats the slide check found short, by what the check says is missing.', { name, n: short.length }),
          t('Then checks those beats again. Compare with the snapshot in Review → Changes.'),
        ],
      },
      check: {
        kind: 'slideCheck', title: t('Check the slides against the story: {name}', { name }),
        what: [
          t('Reads each beat\'s slides of {name} as the audience meets them and says whether they carry the beat: its knowledge, question, device, insight and link.', { name }),
          t('Changes nothing: the result shows on the beats here.'),
        ],
      },
      checkChanged: {
        kind: 'slideCheck', title: t('Check the changed beats again: {name}', { name }), params: { onlyChanged: true },
        what: [
          t('Reads again only the beats of {name} whose slides changed since the last slide check; the others keep their result.', { name }),
          t('Changes nothing: the result shows on the beats here.'),
        ],
      },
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
    }[kind] as { kind: string; title: string; what: string[]; params?: Record<string, unknown> };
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
  const writableKgs = res.knowledge.filter((k) => k.ok && !k.readOnly).map((k) => k.path);
  const canAdd = writableKgs.length > 0;
  const mapEmpty = !v.map.nodes.length;
  const beatById = new Map(v.beats.map((b) => [b.id, b]));
  // the newest slide check and story check by the beats' ids now; the audience's shortfall by slide
  const sc = res.slideCheck || null;
  const checkOf = new Map<string, { rec: SlideCheckRecord | null; changed: boolean }>();
  if (sc) for (const l of sc.located) if (l.now) checkOf.set(l.now, { rec: sc.records[l.id] || null, changed: l.changed });
  const stc = res.storyCheck || null;
  const storyOf = new Map<string, { rec: StoryCheckRecord | null; changed: boolean }>();
  if (stc) for (const l of stc.located) if (l.now) storyOf.set(l.now, { rec: stc.records[l.id] || null, changed: l.changed });
  const shortAt = new Map((res.audienceShort || []).map((x) => [x.slide, x]));
  const shortBeats = sc ? sc.located.filter((l) => l.now && sc.records[l.id] && sc.records[l.id].verdict !== 'met').length : 0;
  const weakBeats = stc ? stc.located.filter((l) => l.now && stc.records[l.id] && stc.records[l.id].verdict !== 'sound').length : 0;
  const storyNotCovered = stc ? stc.changedBeats.length + stc.unchecked.length + (stc.sheetChanged ? 1 : 0) : 0;
  const kcs = (res.knowledgeChecks || []);
  const kgOpenNow = kcs.reduce((a, k) => a + (k.check && k.check.status === 'done' ? k.check.metrics.open : 0), 0);
  const kgReadable = res.knowledge.some((k) => k.ok);
  const skeletons = v.beats.filter((b) => b.skeleton).length;
  const selBeat = sel?.kind === 'beat' ? beatById.get(sel.id) || null : null;
  const routeAfter = routeMode ? (selBeat ? `${selBeat.n}. ${selBeat.title}` : v.beats.length ? `${v.beats[v.beats.length - 1].n}. ${v.beats[v.beats.length - 1].title}` : '') : '';
  const firstKg = res.knowledge.find((k) => k.ok) || null;
  const showGraphs = () => {
    setSel(null);
    setTimeout(() => {
      const el = sideRef.current?.querySelector('[data-part="graphs"]') as HTMLElement | null;
      if (el && sideRef.current) sideRef.current.scrollTop = el.offsetTop - 6;
    }, 30);
  };
  // what can be done at each of the four steps (the steps bar and the AI menu)
  const actions: StoryActions = {
    knowledge: [
      { key: 'kg-ai', ai: true, label: t('Build up the knowledge graph with AI…') },
      { key: 'kg-check', ai: true, label: kcs.some((k) => k.check) ? t('Check the knowledge graph again…') : t('Check the knowledge graph…'), disabled: !kgReadable },
      ...(kgOpenNow ? [{ key: 'kg-fix', ai: true, label: kgOpenNow === 1 ? t('Fix the open finding with AI…') : t('Fix the {n} open findings with AI…', { n: kgOpenNow }) }] : []),
      ...(firstKg ? [{ key: 'kg-open', label: t('Open {name}', { name: firstKg.label || firstKg.path.split('/').pop() || firstKg.path }) }] : []),
      { key: 'kg-attach', label: res.knowledge.length ? t('Attach or make another knowledge graph') : t('Attach or make a knowledge graph'), disabled: !editable },
    ],
    route: [
      { key: 'route-draw', label: routeMode ? t('Stop drawing the route') : t('Draw the route on the map'), disabled: mapEmpty || !editable },
      { key: 'beat-add', label: t('Add a beat at the slide in the preview'), disabled: !editable || st.busy },
      { key: 'route-ai', ai: true, label: t('Draw the route with AI…') },
      { key: 'story-check', ai: true, label: stc ? t('Check the story again…') : t('Check the story…'), disabled: !v.beats.length },
      ...(stc && storyNotCovered ? [{ key: 'story-check-changed', ai: true, label: t('Check the changed beats of the story again…') }] : []),
      ...(weakBeats ? [{ key: 'route-fix', ai: true, label: weakBeats === 1 ? t('Mend the beat that does not hold with AI…') : t('Mend the {n} beats that do not hold with AI…', { n: weakBeats }) }] : []),
      { key: 'story-build', ai: true, label: t('Build the story from the slides…') },
      { key: 'story-suggest', ai: true, label: t('Suggest improvements…'), disabled: noStory },
    ],
    slides: [
      ...(skeletons ? [{ key: 'gen-ai', ai: true, label: skeletons === 1 ? t('Make the slides of the empty beat with AI…') : t('Make the slides of the {n} empty beats with AI…', { n: skeletons }) }] : []),
      ...(shortBeats ? [{ key: 'fix-ai', ai: true, label: shortBeats === 1 ? t('Fix the beat found short with AI…') : t('Fix the {n} beats found short with AI…', { n: shortBeats }) }] : []),
      ...(sc && (sc.changedBeats.length || sc.unchecked.length) ? [{ key: 'check-changed', ai: true, label: t('Check the changed beats again…') }] : []),
      { key: 'check-ai', ai: true, label: sc ? t('Check the slides against the story again…') : t('Check the slides against the story…'), disabled: !v.beats.length },
      ...(selBeat ? [{ key: 'gen-beat', ai: true, label: t('Make the slides of beat {n} anew with AI…', { n: selBeat.n }) }] : []),
      { key: 'reorganize', ai: true, label: t('Reorganize the slides to the story…'), disabled: !v.beats.length },
    ],
    iterate: [
      { key: 'checks', label: t('Persona checks') },
      { key: 'strategy', label: t('Strategies') },
      { key: 'personas', label: t('Personas') },
      { key: 'review', label: t('Review') },
    ],
  };
  /** An action of the steps bar or the AI menu, by its key (only in event handlers). */
  const runAction = (key: string) => {
    switch (key) {
      case 'kg-ai': askAi('knowledge'); break;
      case 'kg-check': askAi('kgCheck'); break;
      case 'kg-fix': askAi('kgFix'); break;
      case 'story-check': askAi('storyCheck'); break;
      case 'story-check-changed': askAi('storyCheckChanged'); break;
      case 'route-fix': askAi('routeFix'); break;
      case 'kg-open': if (firstKg) ai.openFile(firstKg.path); break;
      case 'kg-attach': showGraphs(); break;
      case 'route-draw': setMode('map'); setRouteMode(!routeMode); break;
      case 'beat-add': void addBeat(); break;
      case 'route-ai': askAi('route'); break;
      case 'story-build': askAi('build'); break;
      case 'story-suggest': askAi('suggest'); break;
      case 'gen-ai': askAi('generate'); break;
      case 'fix-ai': askAi('fix'); break;
      case 'check-changed': askAi('checkChanged'); break;
      case 'check-ai': askAi('check'); break;
      case 'gen-beat': askAi('generateBeat'); break;
      case 'reorganize': askAi('reorganize'); break;
      case 'checks': case 'strategy': case 'personas': case 'review': showAiPanel(key); break;
      default: break;
    }
  };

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
          <Tooltip title={routeMode ? t('Stop drawing the route (Esc)') : t('Draw the route: click the nodes in the order of the talk — each becomes a beat (Shift+click: into the selected beat)')}>
            <span><IconButton size="small" disabled={mapEmpty || st.busy || !editable} onClick={() => setRouteMode(!routeMode)} aria-label={t('Draw the route')} aria-pressed={routeMode} className={routeMode ? 'mdp-story-btn-on' : ''} data-act="route"><RouteIcon sx={{ fontSize: 17 }} /></IconButton></span>
          </Tooltip>
          <Tooltip title={t('The beat of the slide in the preview')}>
            <span><IconButton size="small" disabled={!currentBeat} onClick={() => { if (currentBeat) { setSel({ kind: 'beat', id: currentBeat }); showNodes(beatKeys(currentBeat)); } }} aria-label={t('Show the current slide\'s beat')}><MyLocationIcon sx={{ fontSize: 16 }} /></IconButton></span>
          </Tooltip>
          <select className="mdp-story-scope" value={scopeText(scope)} onChange={(e) => setScope(parseScope(e.target.value) || 'all')} disabled={mapEmpty}
            title={t('What the map shows of the knowledge graphs: {shown} of {all} nodes now. The route\'s nodes are always shown; +N on a node shows what it is linked to.', { shown: shownCount, all: v.map.nodes.length })}
            aria-label={t('What the map shows')} data-act="scope">
            <option value="near">{t('Around the route')}</option>
            {Array.from({ length: Math.max(0, levels - 1) }, (_, i) => i + 1).map((l) => (
              <option key={l} value={`level:${l}`}>{l === 1 ? t('Level 1 (the trunk)') : t('Down to level {n}', { n: l })}</option>
            ))}
            <option value="all">{levels > 1 ? t('All levels') : t('Whole graph')}</option>
          </select>
          {shownCount < v.map.nodes.length && <span className="mdp-story-count" data-part="shown">{shownCount}/{v.map.nodes.length}</span>}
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
      <StoryAiMenu actions={actions} onAction={runAction} anchorEl={aiMenu} onClose={() => setAiMenu(null)} />
    </div>
  );

  const banners = (
    <>
      {res.kgChanges && res.kgChanges.length > 0 && (
        <KgChangesBanner
          changes={res.kgChanges} busy={st.busy}
          labelOf={(id) => v.map.nodes.find((n) => n.key === `#${id}`)?.label || `#${id}`}
          onSelect={(key) => { setSel({ kind: 'node', key }); showNodes([key]); }}
          onConfirm={(path) => void st.confirmKgChanges(path)}
        />
      )}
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
        // a beat the newest check does not cover (added since) shows as not judged
        const ck = checkOf.get(b.id) || (sc ? { rec: null, changed: false } : undefined);
        const sk = storyOf.get(b.id) || (stc ? { rec: null, changed: false } : undefined);
        const lows = b.slides.flatMap((x) => shortAt.get(x)?.short || []);
        const ckText = ck ? `${t('Slide check')}: ${ck.rec ? `${VERDICT_WORD(ck.rec.verdict)}${ck.rec.line ? ` — ${ck.rec.line}` : ''}${ck.changed ? ` (${t('changed since the check')})` : ''}` : t('not in the slide check')}` : '';
        const skText = sk ? `${t('Story check')}: ${sk.rec ? `${STORY_WORD(sk.rec.verdict)}${sk.rec.line ? ` — ${sk.rec.line}` : ''}${sk.changed ? ` (${t('changed since the check')})` : ''}` : t('not in the story check')}` : '';
        const lowText = lows.length ? t('Below target: {who}', { who: [...new Set(lows.map((x) => `${x.name} ${x.value}/${x.target}`))].join(', ') }) : '';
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
            title={[`${b.n}. ${b.title}${b.slides.length ? ` · ${pagesLabel(v, b.slides)}` : ''}`, skText, ckText, lowText].filter(Boolean).join('\n')}>
            <span className="n">{b.n}</span>
            {sk && <span className={`sk ${sk.rec?.verdict || 'none'}${sk.changed ? ' changed' : ''}`} data-story-verdict={sk.rec?.verdict || 'none'} aria-label={skText} />}
            {ck && <span className={`ck ${ck.rec?.verdict || 'none'}${ck.changed ? ' changed' : ''}`} data-verdict={ck.rec?.verdict || 'none'} aria-label={ckText}>{VERDICT_MARK[ck.rec?.verdict || 'none']}</span>}
            {lows.length > 0 && <span className="low" aria-label={lowText}>▼</span>}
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
              scope={scope}
              opened={opened}
              onToggleOpen={toggleOpen}
              showLinks={showLinks}
              wide={wide}
              canAdd={canAdd}
              writableKgs={writableKgs}
              onSelect={onMapSelect}
              routeMode={routeMode}
              knowledgeChecks={res.knowledgeChecks}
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
        {routeMode && !mapEmpty && (
          <div className="mdp-story-route-hint" data-part="route-hint">
            <span>{routeAfter
              ? t('Drawing the route: click a node — a new beat visits it after {beat}. Shift+click: into that beat.', { beat: routeAfter })
              : t('Drawing the route: click a node — the first beat visits it.')}</span>
            <button type="button" className="mdp-ai-link" onClick={() => setRouteMode(false)}>{t('Done (Esc)')}</button>
          </div>
        )}
        {wide && !mapEmpty && !routeMode && <div className="mdp-story-hint">{canAdd ? t('Double-click: a new node · drag a node\'s right dot: a link · click the route: its beat · Delete · Ctrl+Z') : t('Click the route: its beat · drag a node to move it')}</div>}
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
      {res.flow && <StoryFlowBar flow={res.flow} actions={actions} onAction={runAction} narrow={!wide} />}
      {banners}
      {peek.layer}
      <div className="mdp-story-main">
        {center}
        <div className="mdp-story-side" ref={sideRef}>
          <StoryInspector
            res={res} view={v} sel={sel} currentSlide={currentSlide} currentBeat={currentBeat} busy={st.busy || !editable}
            apply={apply} applyKg={applyKg} onSelect={setSel} onGoto={goto} onShow={showNodes} onFinding={pickFinding}
            onOpenFile={(path) => ai.openFile(path)} kgFiles={kgFiles} titleFocus={titleFocus} narrow={!wide}
            onRouteTo={(key) => void routeTo(key, false)} kgFinding={st.kgFinding} onAction={runAction}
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
            <div key={`${f.code}-${i}`} className={`mdp-story-finding${focus === f ? ' on' : ''}`} onClick={() => pickFinding(f)} data-code={f.code} data-level={f.level}>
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

type AskKind = 'build' | 'reorganize' | 'suggest' | 'knowledge' | 'kgCheck' | 'kgFix' | 'route' | 'storyCheck' | 'storyCheckChanged' | 'routeFix' | 'generate' | 'generateBeat' | 'fix' | 'check' | 'checkChanged';
const VERDICT_MARK: Record<string, string> = { met: '✓', partly: '△', unmet: '✗', none: '○' };
const STORY_WORD = (v: string) => (v === 'sound' ? t('the beat holds in the story') : v === 'weak' ? t('the beat holds, but the audience will stumble') : t('the story breaks at this beat'));
const VERDICT_WORD = (v: string) => (v === 'met' ? t('the slides carry it') : v === 'partly' ? t('the slides carry part of it') : t('the slides do not carry it'));

/** The beat being dragged along the strip (one at a time in the whole app). */
const dragState: { current: string | null } = { current: null };

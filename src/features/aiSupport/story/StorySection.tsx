import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Divider, IconButton, ListSubheader, Menu, MenuItem, TextField, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import RouteIcon from '@mui/icons-material/Route';
import LocalOfferOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import type { FileNode } from '../../../types';
import { apiClient } from '../../../api/apiClient';
import { GIT_LINK_CHANGED_EVENT } from '../../fileTree/gitLinkPaths';
import { notify, reportError } from '../../../components/error/errorReporter';
import { useStory } from './useStory';
import { StoryInspector } from './StoryInspector';
import { StoryList } from './StoryList';
import { useSlidePeek } from './useSlidePeek';
import type { StoryMapHandle } from './StoryMap';
import type { DeckTag, SlideCheckRecord, StoryCheckRecord, StoryFinding, StoryOp, StorySel, StoryStep, StoryView, TagKind } from './storyTypes';
import { kindColor, TAG_KINDS } from './storyTypes';
import { entryRaw, findingText, pageLabel, pagesLabel, stepName, TAG_KIND_MEANINGS, TAG_MARK, tagLabel, tagText } from './storyText';
import { storyFieldSx as newKindSx, storyMenuPaper } from './storyStyles';
import { planJobs } from './storyJobs';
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
const NO_FILES: string[] = [];

/** The knowledge graphs inside the git links the deck's folders can see — at the workspace
 *  root, in each `.mdp` of `dirs` and beside it (app/storyService.cjs kgOffer, 2026-12-25): the
 *  file tree lists a link's contents only once it is opened, so Attach would not offer them.
 *  Read again when a link shows a new commit. */
function useLinkedGraphs(dirs: string[]): string[] {
  const key = dirs.join('\n');
  const [v, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((n) => n + 1);
    window.addEventListener(GIT_LINK_CHANGED_EVENT, bump);
    return () => window.removeEventListener(GIT_LINK_CHANGED_EVENT, bump);
  }, []);
  const [state, setState] = useState<{ key: string; files: string[] }>({ key: '\u0000', files: NO_FILES });
  useEffect(() => {
    let live = true;
    apiClient.storyCompute<{ libraries: { files?: string[] }[] }>({ fn: 'kgOffer', dirs: key ? key.split('\n') : [] })
      .then((r) => { if (live) setState({ key, files: (r.libraries || []).flatMap((l) => l.files || []) }); })
      .catch(() => { if (live) setState({ key, files: NO_FILES }); });
    return () => { live = false; };
  }, [key, v]);
  return state.key === key ? state.files : NO_FILES;
}

/** The Story panel: the deck's story as a route through its knowledge graphs. The map
 *  shows the graphs' nodes and links with the route drawn over them — numbered steps, one
 *  node each, in the deck's order; the steps (where the deck's @step marks are) run along
 *  under it; the inspector edits a step, a node, a link or the story sheet. A story edit
 *  goes into the deck in the editor (saved with it), a graph edit into its .kg.json at
 *  once — undo / redo here go back through both. `max` = the panel's maximize switch. */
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
    : startLevel != null && startLevel < levels ? startLevel : (view?.map.nodes.length ?? 0) <= BIG_MAP ? 'all'
      // the tag stage (no route yet): around the tagged nodes
      : res?.flow?.next === 'tags' || !view?.steps.length ? 'tagged' : 'near';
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
  // a step / a node / a link gone (an undo, an AI's edit): nothing selected
  const sel: StorySel = useMemo(() => {
    if (!selRaw || !view) return null;
    if (selRaw.kind === 'step') return view.steps.some((s) => s.key === selRaw.key) ? selRaw : null;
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
  // drawing the route: a click on a node of the map = a new step for it
  const [routeMode, setRouteModeState] = useState(false);
  // the tag tool: a click on a node gives it the tool's kind of tag or takes it away (1–9 pick
  // the kind, Shift+drag tags every node in the box, Esc ends it)
  const [tagTool, setTagToolState] = useState<string | null>(null);
  const setRouteMode = (on: boolean) => { setRouteModeState(on); if (on) setTagToolState(null); };
  const setTagTool = (k: string | null) => { setTagToolState(k); if (k) setRouteModeState(false); };
  // a node right-clicked: the menu of its tags; a kind of the deck's own being named
  const [nodeMenu, setNodeMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [newKind, setNewKind] = useState<{ node: string | null; name: string; meaning: string } | null>(null);
  const [selDeck, setSelDeck] = useState(deckPath);
  if (selDeck !== deckPath) { setSelDeck(deckPath); setSelState(null); setFocus(null); setRouteModeState(false); setTagToolState(null); setNodeMenu(null); setNewKind(null); }

  const linkedGraphs = useLinkedGraphs(ai?.scopeDirs || NO_FILES);
  const kgFiles = useMemo(() => [...new Set([...kgFilesOf(ai?.fileTree), ...linkedGraphs])].sort(), [ai?.fileTree, linkedGraphs]);
  const currentSlide = view && p.currentSlideIndex >= 0 && p.currentSlideIndex < view.slides.length ? p.currentSlideIndex + 1 : null;
  const currentStep = currentSlide && view ? view.slides[currentSlide - 1]?.step || null : null;
  const goto = useCallback((slide: number) => { p.gotoSlide?.(slide - 1); }, [p]);
  const editable = !!ai && (() => { try { return ai.deckText() != null; } catch { return false; } })();
  // what is written into the deck follows the deck's language
  const lang = view?.lang || 'ja';
  const { apply, applyKg, savePositions } = st;

  const showNodes = useCallback((keys: string[]) => { if (keys.length) setTimeout(() => mapRef.current?.show(keys), 30); }, []);
  /** A step's node and the nodes of its side paths (map keys). */
  const stepNodes = (s: StoryStep) => [s.entry.key, ...s.sidePaths.flatMap((sp) => sp.path.map((e) => e.key))];
  const stepKeys = (key: string) => { const s = view?.steps.find((x) => x.key === key); return s ? stepNodes(s) : []; };

  /** A new step at the slide in the preview — a slide where no step or branch starts, not the
   *  cover — else on a new slide after the step there (else after the last). Its node is a
   *  placeholder: the inspector puts it in edit. */
  const addStep = useCallback(async () => {
    if (!view || view.oldBeats) return;
    const entry = lang === 'en' ? 'New step' : '新しいステップ';
    const cur = currentSlide != null ? view.slides[currentSlide - 1] : null;
    const taken = !!cur && (cur.starts.length > 0 || view.branches.some((x) => x.slide === cur.slide));
    const after = currentStep ?? view.steps.at(-1)?.key;
    const op = cur && !taken && !cur.cover
      ? { op: 'addStep' as const, entry, slide: cur.slide }
      : { op: 'addStep' as const, entry, ...(after ? { after } : {}) };
    const r = await apply([op], t('add a step'));
    const key = r?.created?.[0];
    if (!key) return;
    setSel({ kind: 'step', key });
    setTitleFocus(Date.now());
  }, [view, lang, currentSlide, currentStep, apply, setSel]);

  /** A node put on the route: a new step for it, after the selected step (else the last) — on
   *  a slide of its own (an empty one, ③ fills it), or, `same` (Shift), on the selected
   *  step's slide. */
  const routeTo = useCallback(async (key: string, same = false) => {
    if (!view || view.oldBeats) return;
    const n = view.map.nodes.find((x) => x.key === key);
    if (!n) return;
    const selStep = sel?.kind === 'step' ? view.steps.find((s) => s.key === sel.key) : null;
    const after = selStep?.key ?? view.steps.at(-1)?.key;
    const r = await apply([{ op: 'addStep', entry: entryRaw(key), ...(after ? { after, ...(same && selStep ? { sameSlide: true } : {}) } : {}) }], t('add a step'));
    const made = r?.created?.[0];
    if (made) setSel({ kind: 'step', key: made });
  }, [view, sel, apply, setSel]);

  /** The kinds of tags offered: the four built-in ones, then the deck's own (in its order). */
  const tagKinds = useMemo(() => [
    ...TAG_KINDS.map((b) => ({ key: b as string, builtin: b as TagKind | null, name: '', meaning: '' })),
    ...(view?.tags?.kinds || []).filter((k) => !k.builtin).map((k) => ({ key: k.key, builtin: null as TagKind | null, name: k.name, meaning: k.meaning })),
  ], [view]);
  const tagsOf = useCallback((key: string): DeckTag[] => view?.map.nodes.find((n) => n.key === key)?.deckTags || [], [view]);
  /** A node given a kind of tag, or the tag taken away when it has it. A built-in kind takes it out
   *  of the built-in kinds that say otherwise (taught / reviewed / assumed known). */
  const toggleTag = useCallback(async (key: string, kindKey: string) => {
    const k = tagKinds.find((x) => x.key === kindKey);
    if (!k || !view) return;
    const has = tagsOf(key).some((x) => x.kind === kindKey);
    const node = entryRaw(key);
    const kind = k.builtin || k.name;
    const name = view.map.nodes.find((n) => n.key === key)?.label || node;
    const op: StoryOp = has ? { op: 'untag', node, kind } : { op: 'tag', kind, node, ...(k.builtin ? { replace: true } : {}) };
    await apply([op], has ? t('take {tag} from {name}', { tag: tagLabel(k), name }) : t('tag {name} {tag}', { tag: tagLabel(k), name }));
  }, [tagKinds, view, tagsOf, apply]);
  /** Every node of a box (the tag tool's Shift+drag) given the tool's kind of tag. */
  const tagMany = useCallback(async (keys: string[]) => {
    const k = tagKinds.find((x) => x.key === tagTool);
    if (!k) return;
    const todo = keys.filter((key) => !tagsOf(key).some((x) => x.kind === k.key));
    if (!todo.length) return;
    await apply([{ op: 'tag', kind: k.builtin || k.name, entries: todo.map(entryRaw), ...(k.builtin ? { replace: true } : {}) }], t('tag {n} nodes {tag}', { n: todo.length, tag: tagLabel(k) }));
  }, [tagKinds, tagTool, tagsOf, apply]);
  /** A kind of the deck's own (its name and meaning), given at once to `node` when one is named. */
  const makeKind = useCallback(async (name: string, meaning: string, node: string | null) => {
    const nm = name.trim();
    if (!nm) return;
    const r = node
      ? await apply([{ op: 'tag', kind: nm, node: entryRaw(node), ...(meaning.trim() ? { meaning: meaning.trim() } : {}) }], t('tag {name} {tag}', { tag: nm, name: view?.map.nodes.find((n) => n.key === node)?.label || entryRaw(node) }))
      : await apply([{ op: 'defineTag', kind: nm, meaning: meaning.trim() }], t('a kind of tag: {name}', { name: nm }));
    if (!r) return;
    setNewKind(null);
    if (!node) { setTagToolState(nm); setRouteModeState(false); }
  }, [apply, view]);

  /** The old form (@beat) rewritten as steps (convertBeats): one mark per node a beat visited;
   *  the beats' other words go into the story sheet. */
  const convert = useCallback(async () => {
    const r = await apply([{ op: 'convertBeats' }], t('convert to steps'));
    if (r?.report) setSel(null);
  }, [apply, setSel]);

  const onMapSelect = useCallback((s: StorySel, how?: { shift?: boolean }) => {
    if (tagTool && s?.kind === 'node') { void toggleTag(s.key, tagTool); setSel(s); return; }
    if (routeMode && s?.kind === 'node') { void routeTo(s.key, !!how?.shift); return; }
    setSel(s);
  }, [routeMode, routeTo, setSel, tagTool, toggleTag]);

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
    if (sel.kind === 'step') {
      if (view.oldBeats) { reportError(t('Convert the old beats to steps first: the route can be changed here once it is written as steps.'), { severity: 'warning' }); return; }
      const s = view.steps.find((x) => x.key === sel.key);
      void apply([{ op: 'removeStep', step: sel.key }], t('remove {name}', { name: s ? stepName(s) : sel.key }));
    }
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
    if (f.steps[0]) setSelState({ kind: 'step', key: f.steps[0] });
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
    if (tagTool && /^[1-9]$/.test(e.key)) {
      const k = tagKinds[Number(e.key) - 1];
      if (k) { e.preventDefault(); setTagTool(k.key); }
      return;
    }
    if (e.key === 'Escape') { if (tagTool) setTagTool(null); else if (routeMode) setRouteMode(false); else setSel(null); return; }
    if (e.key === 'F2' && sel) { e.preventDefault(); setTitleFocus(Date.now()); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') && view && sel?.kind === 'step') {
      const i = view.steps.findIndex((s) => s.key === sel.key);
      const j = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? i + 1 : i - 1;
      const s = view.steps[j];
      if (s) { e.preventDefault(); setSel({ kind: 'step', key: s.key }); showNodes(stepNodes(s)); }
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
    // the steps the newest slide check found short, by their keys now
    const short = sc ? sc.located.filter((l) => l.now && sc.records[l.key] && sc.records[l.key].verdict !== 'met').map((l) => l.now as string) : [];
    const stc = res?.storyCheck || null;
    // the steps the newest story check found weak or broken, by their keys now
    const weak = stc ? stc.located.filter((l) => l.now && stc.records[l.key] && stc.records[l.key].verdict !== 'sound').map((l) => l.now as string) : [];
    const kgOpen = (res?.knowledgeChecks || []).reduce((a, k) => a + (k.check && k.check.status === 'done' ? k.check.metrics.open : 0), 0);
    const selStep = sel?.kind === 'step' && view ? view.steps.find((s) => s.key === sel.key) : null;
    const tgc = res?.tagCheck || null;
    const tagWrong = tgc ? tgc.located.filter((l) => l.now && tgc.records[l.key] && tgc.records[l.key].verdict !== 'right').length : 0;
    const tagMissing = tgc ? tgc.missingNow.length : 0;
    const plc = res?.planCheck || null;
    const planShort = plc ? plc.located.filter((l) => l.now && plc.records[l.key] && plc.records[l.key].verdict !== 'fits').length : 0;
    const JOB = {
      tags: {
        kind: 'storyTags', title: t('Tag the knowledge nodes: {name}', { name }),
        what: [
          t('Reads {name}, its knowledge graphs, its audience personas and the decks before it in its folder, and tags what the deck does with each node: where the talk arrives (goal), what it teaches (include), what it only recalls (review), what it assumes known (known).', { name }),
          t('Writes only the tags on the meta page — no route, no slide. Undo here takes them back.'),
        ],
      },
      tagsFix: {
        kind: 'storyTags', title: t('Fix the tags: {name}', { name }), params: { fix: true },
        what: [
          t('Changes the tags the tag check found doubtful or wrong ({wrong}) and tags the nodes it found missing ({missing}), then checks the tags again.', { wrong: tagWrong, missing: tagMissing }),
          t('Undo here takes the change back.'),
        ],
      },
      tagCheck: {
        kind: 'tagCheck', title: t('Check the tags: {name}', { name }),
        what: [
          t('An AI reads {name}\'s tags against its audience personas, its knowledge graphs and the decks before it in its folder: is a node tagged known really known to them, is one tagged include new to them, do the goals need a node no tag names?', { name }),
          t('Changes nothing: the verdicts show on the nodes here.'),
        ],
      },
      tagCheckChanged: {
        kind: 'tagCheck', title: t('Check the changed tags again: {name}', { name }), params: { onlyChanged: true },
        what: [
          t('Reads again only the nodes of {name} whose tags (or the goals) changed since the last tag check; the others keep their verdicts.', { name }),
          t('Changes nothing: the verdicts show on the nodes here.'),
        ],
      },
      ...planJobs(name, planShort),
      generateNodes: {
        kind: 'storyGenerate', title: t('Make the slides by the tags: {name}', { name }),
        what: [
          t('Takes a snapshot of {name}, then writes its slides so that each node is treated as it is tagged: a goal reached, a node to include taught, one to review recalled briefly, a known one used without explaining it.', { name }),
          t('Then checks that the slides do so. Compare with the snapshot in Review → Changes.'),
        ],
      },
      checkNodes: {
        kind: 'slideCheck', title: t('Check the slides against the tags: {name}', { name }),
        what: [
          t('Reads the slides of {name} as the audience meets them and says, for each tagged node, whether they treat it as tagged.', { name }),
          t('Changes nothing: the result shows on the nodes here.'),
        ],
      },
      knowledge: {
        kind: 'knowledgeBuild', title: t('Build up the knowledge graph: {name}', { name }),
        what: [
          t('Reads {name} and the knowledge graphs it names (or finds one, or makes one where the decks of its subject can share it).', { name }),
          t('Adds the nodes the deck needs — each with its level, content and sources — and the relations between them, each named in words.'),
          t('Writes no slide and no step of the route.'),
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
          t('An AI walks {name}\'s route as its audience, step by step, without the slides: does each node follow from the one before, is what it needs known by then (the graphs\' relations, the sheet\'s assumptions), is the order sound — and does the route reach the sheet\'s goals.', { name }),
          t('Changes nothing: the verdicts show on the steps here.'),
        ],
      },
      storyCheckChanged: {
        kind: 'storyCheck', title: t('Check the changed steps of the story again: {name}', { name }), params: { onlyChanged: true },
        what: [
          t('Judges again only the steps of {name} whose place in the route changed since the last story check (and their neighbours); the others keep their verdicts.', { name }),
          t('Changes nothing: the verdicts show on the steps here.'),
        ],
      },
      routeFix: {
        kind: 'storyRoute', title: t('Mend the story where it does not hold: {name}', { name }), params: { fix: true },
        what: [
          t('Mends the route where the story check found {n} steps weak or broken — a node, the order, a missing step, a side path — and the story sheet if it was found short; writes no slide content.', { n: weak.length }),
          t('Then checks the story again. Undo here takes the change back.'),
        ],
      },
      route: {
        kind: 'storyRoute', title: t('Draw the route: {name}', { name }),
        what: [
          t('Draws {name}\'s route on its knowledge graphs: the story sheet (goals, what the audience already knows, their questions and what should land) and a numbered step for each knowledge node the talk visits, in order.', { name }),
          t('A step with no slide yet gets an empty slide for ③. Writes only the story\'s marks, no slide content.'),
        ],
      },
      generate: {
        kind: 'storyGenerate', title: t('Make the slides of the empty steps: {name}', { name }),
        what: [
          t('Takes a snapshot of {name}, then writes the slides of every step that has none yet, from its knowledge node and the story sheet.', { name }),
          t('Then checks that the new slides carry the story. Compare with the snapshot in Review → Changes.'),
        ],
      },
      generateStep: {
        kind: 'storyGenerate', title: t('Make the slides of step {n}: {name}', { n: selStep?.n ?? '', name }), params: { steps: selStep ? [selStep.key] : [] },
        what: [
          t('Takes a snapshot of {name}, then writes the slides of step {n} ({node}) anew from its knowledge node and the story sheet.', { name, n: selStep?.n ?? '', node: selStep ? (selStep.entry.label || selStep.entry.raw) : '' }),
          t('Compare with the snapshot in Review → Changes (Put back per slide).'),
        ],
      },
      fix: {
        kind: 'storyGenerate', title: t('Fix the steps found short: {name}', { name }), params: { steps: short, fix: true },
        what: [
          t('Takes a snapshot of {name}, then changes the slides of the {n} steps the slide check found short, by what the check says is missing.', { name, n: short.length }),
          t('Then checks those steps again. Compare with the snapshot in Review → Changes.'),
        ],
      },
      check: {
        kind: 'slideCheck', title: t('Check the slides against the story: {name}', { name }),
        what: [
          t('Reads each step\'s slides of {name} as the audience meets them and says whether they carry the step: its knowledge, the way from the step before, and the question and insight the story sheet gives there.', { name }),
          t('Changes nothing: the result shows on the steps here.'),
        ],
      },
      checkChanged: {
        kind: 'slideCheck', title: t('Check the changed steps again: {name}', { name }), params: { onlyChanged: true },
        what: [
          t('Reads again only the steps of {name} whose slides changed since the last slide check; the others keep their result.', { name }),
          t('Changes nothing: the result shows on the steps here.'),
        ],
      },
      build: {
        kind: 'storyBuild', title: t('Build the story: {name}', { name }),
        what: [
          t('Reads {name} and writes its story into the deck: the story sheet, and a step on the slide where each knowledge node is taken up.', { name }),
          t('Uses the knowledge graphs the deck names — or finds one in the workspace, or makes one beside the deck — and adds the nodes the route needs.'),
          t('Keeps the story sheet and the steps you wrote.'),
        ],
      },
      suggest: { kind: 'storySuggest', title: t('Suggest a better story: {name}', { name }), what: [t('Reads {name}, its story and its knowledge graphs and proposes a better route, with reasons.', { name }), t('Writes nothing: the proposal is the job\'s summary.')] },
      reorganize: { kind: 'storyReorganize', title: t('Reorganize the slides to the story: {name}', { name }), what: [t('Takes a snapshot of {name}, then reorders, merges and adds slides to follow the route, and saves the deck.', { name }), t('Compare with the snapshot in Review → Changes (Put back per slide).')] },
    }[kind] as { kind: string; title: string; what: string[]; params?: Record<string, unknown> };
    requestAiJob({ ...JOB, deck: deckPath, lang });
  };

  if (!ai?.deckPath) {
    return <div className="mdp-story-empty">{tRich('Preview a deck (<0>*.slide.md</0>) to see its story: the route it takes through the knowledge graphs, step by step — and what makes it hard to follow.', { 0: <code /> })}</div>;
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
  const noStory = !v.steps.length && !v.branches.length;
  const oldForm = !!v.oldBeats;
  const writableKgs = res.knowledge.filter((k) => k.ok && !k.readOnly).map((k) => k.path);
  const canAdd = writableKgs.length > 0;
  const mapEmpty = !v.map.nodes.length;
  const stepByKey = new Map(v.steps.map((s) => [s.key, s]));
  const nodeOf = new Map(v.map.nodes.map((n) => [n.key, n]));
  /** A step's colour: its node's kind (the deck's own words: none). */
  const stepColor = (s: StoryStep) => kindColor(nodeOf.get(s.entry.key)?.kind || '');
  const nameOf = (s: StoryStep) => s.entry.label || s.entry.raw || t('(no node)');
  // the newest slide check and story check by the steps' keys now; the audience's shortfall by slide
  const sc = res.slideCheck || null;
  const checkOf = new Map<string, { rec: SlideCheckRecord | null; changed: boolean }>();
  if (sc) for (const l of sc.located) if (l.now) checkOf.set(l.now, { rec: sc.records[l.key] || null, changed: l.changed });
  const stc = res.storyCheck || null;
  const storyOf = new Map<string, { rec: StoryCheckRecord | null; changed: boolean }>();
  if (stc) for (const l of stc.located) if (l.now) storyOf.set(l.now, { rec: stc.records[l.key] || null, changed: l.changed });
  const shortAt = new Map((res.audienceShort || []).map((x) => [x.slide, x]));
  const shortSteps = sc ? sc.located.filter((l) => l.now && sc.records[l.key] && sc.records[l.key].verdict !== 'met').length : 0;
  const weakSteps = stc ? stc.located.filter((l) => l.now && stc.records[l.key] && stc.records[l.key].verdict !== 'sound').length : 0;
  const storyNotCovered = stc ? stc.changedSteps.length + stc.unchecked.length + (stc.sheetChanged ? 1 : 0) : 0;
  const kcs = (res.knowledgeChecks || []);
  const kgOpenNow = kcs.reduce((a, k) => a + (k.check && k.check.status === 'done' ? k.check.metrics.open : 0), 0);
  const kgReadable = res.knowledge.some((k) => k.ok);
  const skeletons = v.steps.filter((s) => s.skeleton).length;
  const selStep = sel?.kind === 'step' ? stepByKey.get(sel.key) || null : null;
  const routeAfter = routeMode ? (selStep ? stepName(selStep) : v.steps.length ? stepName(v.steps[v.steps.length - 1]) : '') : '';
  const firstKg = res.knowledge.find((k) => k.ok) || null;
  const noRoute = !!v.noRoute;
  const tagged = v.tags?.nodes || 0;
  // a deck without a route: its slides follow the tags, node by node (≡ app/storyFlow.cjs)
  const byNodes = noRoute || (!v.steps.length && tagged > 0);
  const routedGraph = v.steps.some((s) => !!s.entry.ref);
  const tgc = res.tagCheck || null;
  const tagShort = tgc ? tgc.located.filter((l) => l.now && tgc.records[l.key] && tgc.records[l.key].verdict !== 'right').length + tgc.missingNow.length : 0;
  const tagNotCovered = tgc ? tgc.changedNodes.length + tgc.unchecked.length : 0;
  const plc = res.planCheck || null;
  const planShort = plc ? plc.located.filter((l) => l.now && plc.records[l.key] && plc.records[l.key].verdict !== 'fits').length + (plc.budget && plc.budget.verdict !== 'fits' ? 1 : 0) : 0;
  const planNotCovered = plc ? plc.changedSteps.length + plc.unchecked.length : 0;
  // planned slides still missing (realizePlan adds them): a step whose plan wants more slides than it has
  const toRealize = v.steps.filter((s) => s.plan && s.plan.slides != null && s.slideCount != null && s.slideCount < s.plan.slides).length;
  const showGraphs = () => {
    setSel(null);
    setTimeout(() => {
      const el = sideRef.current?.querySelector('[data-part="graphs"]') as HTMLElement | null;
      if (el && sideRef.current) sideRef.current.scrollTop = el.offsetTop - 6;
    }, 30);
  };
  // what can be done at each stage (the bar of stages and the AI menu)
  const actions: StoryActions = {
    knowledge: [
      { key: 'kg-ai', ai: true, label: t('Build up the knowledge graph with AI…') },
      { key: 'kg-check', ai: true, label: kcs.some((k) => k.check) ? t('Check the knowledge graph again…') : t('Check the knowledge graph…'), disabled: !kgReadable },
      ...(kgOpenNow ? [{ key: 'kg-fix', ai: true, label: kgOpenNow === 1 ? t('Fix the open finding with AI…') : t('Fix the {n} open findings with AI…', { n: kgOpenNow }) }] : []),
      ...(firstKg ? [{ key: 'kg-open', label: t('Open {name}', { name: firstKg.label || firstKg.path.split('/').pop() || firstKg.path }) }] : []),
      { key: 'kg-attach', label: res.knowledge.length ? t('Attach or make another knowledge graph') : t('Attach or make a knowledge graph'), disabled: !editable },
    ],
    tags: [
      { key: 'tag-tool', label: tagTool ? t('Stop tagging on the map') : t('Tag the nodes on the map'), disabled: mapEmpty || !editable },
      ...(routedGraph && !tagged && !noRoute ? [{ key: 'route-to-tags', label: t('Make tags from the route'), disabled: !editable || st.busy || oldForm }] : []),
      { key: 'tags-ai', ai: true, label: t('Tag the nodes with AI…'), disabled: !kgReadable },
      { key: 'tag-check', ai: true, label: tgc ? t('Check the tags again…') : t('Check the tags…'), disabled: !tagged },
      ...(tgc && tagNotCovered ? [{ key: 'tag-check-changed', ai: true, label: t('Check the changed tags again…') }] : []),
      ...(tagShort ? [{ key: 'tags-fix', ai: true, label: tagShort === 1 ? t('Fix the tag found short with AI…') : t('Fix the {n} tags found short with AI…', { n: tagShort }) }] : []),
    ],
    route: [
      ...(noRoute ? [{ key: 'route-again', label: t('Draw a route after all'), disabled: !editable || st.busy }] : []),
      ...(!noRoute && !v.steps.length ? [{ key: 'route-none', label: t('Go without a route (the slides follow the tags)'), disabled: !editable || st.busy }] : []),
      ...(oldForm ? [{ key: 'route-convert', label: t('Convert the old beats to steps'), disabled: !editable || st.busy }] : []),
      { key: 'route-draw', label: routeMode ? t('Stop drawing the route') : t('Draw the route on the map'), disabled: mapEmpty || !editable || oldForm },
      { key: 'step-add', label: t('Add a step at the slide in the preview'), disabled: !editable || st.busy || oldForm },
      { key: 'route-ai', ai: true, label: t('Draw the route with AI…') },
      { key: 'story-check', ai: true, label: stc ? t('Check the story again…') : t('Check the story…'), disabled: !v.steps.length },
      ...(stc && storyNotCovered ? [{ key: 'story-check-changed', ai: true, label: t('Check the changed steps of the story again…') }] : []),
      ...(weakSteps ? [{ key: 'route-fix', ai: true, label: weakSteps === 1 ? t('Mend the route where one step does not hold with AI…') : t('Mend the route where {n} steps do not hold with AI…', { n: weakSteps }) }] : []),
      { key: 'story-build', ai: true, label: t('Build the story from the slides…') },
      { key: 'story-suggest', ai: true, label: t('Suggest improvements…'), disabled: noStory },
    ],
    plan: [
      { key: 'plan-open', label: t('Open the slide plan') },
      { key: 'plan-ai', ai: true, label: t('Plan the slides with AI…'), disabled: !v.steps.length || noRoute || oldForm },
      ...(toRealize ? [{ key: 'plan-realize', label: toRealize === 1 ? t('Prepare the slides the plan asks for (1 step)') : t('Prepare the slides the plan asks for ({n} steps)', { n: toRealize }), disabled: !editable || st.busy || oldForm }] : []),
      { key: 'plan-check', ai: true, label: plc ? t('Check the plan again…') : t('Check the plan…'), disabled: !v.steps.length || noRoute },
      ...(plc && planNotCovered ? [{ key: 'plan-check-changed', ai: true, label: t('Check the changed steps of the plan again…') }] : []),
      ...(planShort ? [{ key: 'plan-fix', ai: true, label: planShort === 1 ? t('Change the plan where it does not fit with AI (1)…') : t('Change the plan where it does not fit with AI ({n})…', { n: planShort }) }] : []),
    ],
    slides: [
      ...(skeletons ? [{ key: 'gen-ai', ai: true, label: skeletons === 1 ? t('Make the slides of the empty step with AI…') : t('Make the slides of the {n} empty steps with AI…', { n: skeletons }) }] : []),
      ...(byNodes && tagged && !skeletons ? [{ key: 'gen-ai', ai: true, label: t('Make the slides by the tags with AI…') }] : []),
      ...(shortSteps ? [{ key: 'fix-ai', ai: true, label: shortSteps === 1 ? t('Fix the step found short with AI…') : t('Fix the {n} steps found short with AI…', { n: shortSteps }) }] : []),
      ...(sc && (sc.changedSteps.length || sc.unchecked.length) ? [{ key: 'check-changed', ai: true, label: byNodes ? t('Check the changed nodes again…') : t('Check the changed steps again…') }] : []),
      byNodes
        ? { key: 'check-ai', ai: true, label: sc ? t('Check the slides against the tags again…') : t('Check the slides against the tags…'), disabled: !tagged }
        : { key: 'check-ai', ai: true, label: sc ? t('Check the slides against the story again…') : t('Check the slides against the story…'), disabled: !v.steps.length },
      ...(selStep ? [{ key: 'gen-step', ai: true, label: t('Make the slides of step {n} anew with AI…', { n: selStep.n }) }] : []),
      { key: 'reorganize', ai: true, label: t('Reorganize the slides to the story…'), disabled: !v.steps.length },
    ],
    iterate: [
      { key: 'checks', label: t('Persona checks') },
      { key: 'strategy', label: t('Strategies') },
      { key: 'personas', label: t('Personas') },
      { key: 'review', label: t('Review') },
    ],
  };
  /** An action of the bar of phases or the AI menu, by its key (only in event handlers). */
  const runAction = (key: string) => {
    switch (key) {
      case 'kg-ai': askAi('knowledge'); break;
      case 'tag-tool': setMode('map'); setTagTool(tagTool ? null : 'include'); break;
      case 'route-to-tags': void (async () => {
        const r = await apply([{ op: 'routeToTags' }], t('make tags from the route'));
        const n = r?.report?.routeToTags?.included;
        if (r && n != null) notify(n ? t('{n} node(s) of the route tagged include — adjust them on the map.', { n }) : t('Every node of the route has a tag already.'));
      })(); break;
      case 'tags-ai': askAi('tags'); break;
      case 'tag-check': askAi('tagCheck'); break;
      case 'tag-check-changed': askAi('tagCheckChanged'); break;
      case 'tags-fix': askAi('tagsFix'); break;
      case 'route-none': void apply([{ op: 'setDeckPlan', route: false }], t('go without a route')); break;
      case 'route-again': void apply([{ op: 'setDeckPlan', route: true }], t('draw a route after all')); break;
      case 'plan-open': showAiPanel('slidePlan'); break;
      case 'plan-ai': askAi('plan'); break;
      case 'plan-realize': void (async () => {
        const r = await apply([{ op: 'realizePlan' }], t('prepare the slides of the plan'));
        const z = r?.report?.realized;
        if (!r || !z) return;
        const added = z.added.reduce((a, x) => a + x.added, 0);
        notify(added ? t('{n} empty slide(s) added for the plan.', { n: added }) : t('Every step has the slides its plan asks for.'));
        // without a list of steps only those planning a number of slides are taken: a step is left
        // out only when it shares its slide with the next mark
        if (z.skipped.length) reportError(t('Not prepared: step(s) {steps} share a slide with the next step — give each a slide of its own first.', { steps: z.skipped.map((x) => x.n).join(', ') }), { severity: 'warning' });
      })(); break;
      case 'plan-check': askAi('planCheck'); break;
      case 'plan-check-changed': askAi('planCheckChanged'); break;
      case 'plan-fix': askAi('planFix'); break;
      case 'kg-check': askAi('kgCheck'); break;
      case 'kg-fix': askAi('kgFix'); break;
      case 'story-check': askAi('storyCheck'); break;
      case 'story-check-changed': askAi('storyCheckChanged'); break;
      case 'route-fix': askAi('routeFix'); break;
      case 'route-convert': void convert(); break;
      case 'kg-open': if (firstKg) ai.openFile(firstKg.path); break;
      case 'kg-attach': showGraphs(); break;
      case 'route-draw': setMode('map'); setRouteMode(!routeMode); break;
      case 'step-add': void addStep(); break;
      case 'route-ai': askAi('route'); break;
      case 'story-build': askAi('build'); break;
      case 'story-suggest': askAi('suggest'); break;
      case 'gen-ai': askAi(byNodes ? 'generateNodes' : 'generate'); break;
      case 'fix-ai': askAi('fix'); break;
      case 'check-changed': askAi('checkChanged'); break;
      case 'check-ai': askAi(byNodes ? 'checkNodes' : 'check'); break;
      case 'gen-step': askAi('generateStep'); break;
      case 'reorganize': askAi('reorganize'); break;
      case 'checks': case 'strategy': case 'personas': case 'review': showAiPanel(key); break;
      default: break;
    }
  };

  /** A node's right-click menu: the kinds of tags (✓ = it has it; a click gives or takes it). */
  const nodeMenuItems = (key: string): React.ReactNode[] => {
    const n = v.map.nodes.find((x) => x.key === key);
    const has = new Set(tagsOf(key).map((x) => x.kind));
    const close = () => setNodeMenu(null);
    const name = n?.label || entryRaw(key);
    return [
      <ListSubheader key="h" sx={{ lineHeight: 1.6, py: 0.4, fontSize: 11.5, bgcolor: 'transparent', color: 'var(--app-text-muted)', maxWidth: 280, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t('Tags of {name}', { name })}</ListSubheader>,
      ...tagKinds.map((k) => (
        <MenuItem key={k.key} dense disabled={st.busy} data-kind={k.key} onClick={() => { close(); void toggleTag(key, k.key); }}
          title={k.builtin ? t(TAG_KIND_MEANINGS[k.builtin]) : k.meaning}>
          <span className="mdp-story-menucheck" aria-hidden>{has.has(k.key) ? '✓' : ''}</span>{tagLabel(k)}
        </MenuItem>
      )),
      <Divider key="d" />,
      <MenuItem key="new" dense disabled={st.busy} data-act="menu-new-kind" onClick={() => { close(); setNewKind({ node: key, name: '', meaning: '' }); }}>{t('A kind of the deck\'s own…')}</MenuItem>,
      ...(has.size ? [
        <MenuItem key="none" dense disabled={st.busy} data-act="menu-untag" onClick={() => { close(); void apply([{ op: 'untag', node: entryRaw(key) }], t('take every tag from {name}', { name })); }}>{t('Take every tag away')}</MenuItem>,
      ] : []),
    ];
  };

  const bar = (
    <div className="mdp-story-bar">
      <div className="mdp-story-seg" role="group" aria-label={t('View')}>
        <button type="button" className={mode === 'map' ? 'on' : ''} onClick={() => setMode('map')} aria-pressed={mode === 'map'}>{t('Map')}</button>
        <button type="button" className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')} aria-pressed={mode === 'list'}>{t('Steps')}</button>
      </div>
      <Tooltip title={oldForm ? t('Convert the old beats to steps first') : t('Add a step at the slide in the preview (or after its step)')}>
        <span><IconButton size="small" disabled={st.busy || !editable || oldForm} onClick={() => void addStep()} aria-label={t('Add a step')} data-act="add"><AddIcon sx={{ fontSize: 18 }} /></IconButton></span>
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
          <Tooltip title={routeMode ? t('Stop drawing the route (Esc)') : t('Draw the route: click the nodes in the order of the talk — each becomes the next numbered step (Shift+click: on the selected step\'s slide)')}>
            <span><IconButton size="small" disabled={mapEmpty || st.busy || !editable || oldForm} onClick={() => setRouteMode(!routeMode)} aria-label={t('Draw the route')} aria-pressed={routeMode} className={routeMode ? 'mdp-story-btn-on' : ''} data-act="route"><RouteIcon sx={{ fontSize: 17 }} /></IconButton></span>
          </Tooltip>
          <Tooltip title={tagTool ? t('Stop tagging (Esc)') : t('Tag the nodes: click a node to give it a tag or take it away — 1–9 pick the kind, Shift+drag tags every node in a box')}>
            <span><IconButton size="small" disabled={mapEmpty || st.busy || !editable} onClick={() => setTagTool(tagTool ? null : 'include')} aria-label={t('Tag the nodes')} aria-pressed={!!tagTool} className={tagTool ? 'mdp-story-btn-on tag' : ''} data-act="tag-tool"><LocalOfferOutlinedIcon sx={{ fontSize: 16 }} /></IconButton></span>
          </Tooltip>
          <Tooltip title={t('The step of the slide in the preview')}>
            <span><IconButton size="small" disabled={!currentStep} onClick={() => { if (currentStep) { setSel({ kind: 'step', key: currentStep }); showNodes(stepKeys(currentStep)); } }} aria-label={t('Show the current slide\'s step')}><MyLocationIcon sx={{ fontSize: 16 }} /></IconButton></span>
          </Tooltip>
          <select className="mdp-story-scope" value={scopeText(scope)} onChange={(e) => setScope(parseScope(e.target.value) || 'all')} disabled={mapEmpty}
            title={t('What the map shows of the knowledge graphs: {shown} of {all} nodes now. The route\'s nodes are always shown; +N on a node shows what it is linked to.', { shown: shownCount, all: v.map.nodes.length })}
            aria-label={t('What the map shows')} data-act="scope">
            <option value="near">{t('Around the route')}</option>
            <option value="tagged">{t('Around the tagged nodes')}</option>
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
      <Menu open={!!nodeMenu} onClose={() => setNodeMenu(null)} anchorReference="anchorPosition" anchorPosition={nodeMenu ? { top: nodeMenu.y, left: nodeMenu.x } : undefined}
        transitionDuration={0} slotProps={{ paper: storyMenuPaper }}>
        {nodeMenu ? nodeMenuItems(nodeMenu.key) : []}
      </Menu>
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
      {oldForm && (
        <div className="mdp-story-banner" data-banner="old-beats">
          <span>{t('This deck\'s story is in the old form ({n} @beat marks). The route is now numbered steps, one knowledge node each; the audience\'s questions and what should land go into the story sheet. Converting writes a step for each node a beat visited and keeps the beats\' other words in the sheet.', { n: v.oldBeats ?? 0 })}</span>
          <Button size="small" variant="contained" disableElevation disabled={!editable || st.busy} sx={{ textTransform: 'none', flexShrink: 0 }} onClick={() => void convert()} data-act="convert">{t('Convert to steps')}</Button>
        </div>
      )}
      {res.legacyFlow && (
        <div className="mdp-story-banner" data-banner="legacy">
          <span>{t('This deck\'s story is still in its old flow file ({path}, {n} sections). MDP now keeps the story in the deck.', { path: res.legacyFlow.path.split('/').pop() || res.legacyFlow.path, n: res.legacyFlow.steps })}</span>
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

  // the steps along the route, the branches where they stand: drag a step to move it (with
  // its slides when it is alone on them)
  const stops = [
    ...v.steps.map((s) => ({ kind: 'step' as const, slide: s.slide, order: s.n, s })),
    ...v.branches.map((x) => ({ kind: 'branch' as const, slide: x.slide, order: 0, x })),
  ].sort((a, b) => a.slide - b.slide || a.order - b.order);
  const dragOn = editable && !oldForm;
  const strip = (
    <div className="mdp-story-strip" aria-label={t('The steps')} data-part="strip">
      {stops.map((item, si) => {
        const last = si === stops.length - 1 ? ' last' : '';
        if (item.kind === 'branch') {
          const x = item.x;
          const on = sel?.kind === 'branch' && sel.id === x.id;
          return (
            <button key={`x-${x.id}`} type="button" className={`mdp-story-stop branch${on ? ' sel' : ''}${last}`} data-branch={x.id}
              onClick={() => { setSel({ kind: 'branch', id: x.id }); showNodes(x.knowledge.map((e) => e.key)); }}
              onDoubleClick={() => goto(x.slide)} title={`${tc('story', 'Branch')}: ${x.title}${x.fromStep ? ` · ${t('from step {n}', { n: x.fromStep })}` : ''}${x.purpose ? ` — ${x.purpose}` : ''}`}>
              <span className="n">⑂</span><span className="ttl">{x.title || t('(untitled)')}</span>
            </button>
          );
        }
        const s = item.s;
        const on = sel?.kind === 'step' && sel.key === s.key;
        // a step the newest check does not cover (added since) shows as not judged
        const ck = checkOf.get(s.key) || (sc ? { rec: null, changed: false } : undefined);
        const sk = storyOf.get(s.key) || (stc ? { rec: null, changed: false } : undefined);
        const lows = s.slides.flatMap((x) => shortAt.get(x)?.short || []);
        const ckText = ck ? `${t('Slide check')}: ${ck.rec ? `${VERDICT_WORD(ck.rec.verdict)}${ck.rec.line ? ` — ${ck.rec.line}` : ''}${ck.changed ? ` (${t('changed since the check')})` : ''}` : t('not in the slide check')}` : '';
        const skText = sk ? `${t('Story check')}: ${sk.rec ? `${STORY_WORD(sk.rec.verdict)}${sk.rec.line ? ` — ${sk.rec.line}` : ''}${sk.changed ? ` (${t('changed since the check')})` : ''}` : t('not in the story check')}` : '';
        const lowText = lows.length ? t('Below target: {who}', { who: [...new Set(lows.map((x) => `${x.name} ${x.value}/${x.target}`))].join(', ') }) : '';
        const head = `${s.n}. ${nameOf(s)}${s.entry.ref ? ` (#${s.entry.ref})` : ` (${t('the deck\'s own words')})`}${s.slides.length ? ` · ${pagesLabel(v, s.slides)}` : ''}`;
        const tags = s.deckTags || [];
        const tagLine = tags.length ? t('Tags: {tags}', { tags: tags.map(tagText).join(tc('list separator', ', ')) }) : '';
        return (
          <button key={s.key} type="button" draggable={dragOn}
            className={`mdp-story-stop${on ? ' sel' : ''}${s.key === currentStep ? ' cur' : ''}${s.skeleton ? ' skel' : ''}${s.entry.ref ? '' : ' local'}${last}`}
            style={{ '--kind': stepColor(s) } as React.CSSProperties} data-step={s.key}
            onClick={() => { setSel({ kind: 'step', key: s.key }); showNodes(stepNodes(s)); }}
            onDoubleClick={() => goto(s.slide)}
            onDragStart={(e) => { if (!dragOn) return; dragState.current = s.key; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.key); }}
            onDragOver={(e) => { if (dragState.current && dragState.current !== s.key) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => {
              e.preventDefault();
              const key = dragState.current;
              dragState.current = null;
              if (!key || key === s.key) return;
              const from = v.steps.findIndex((x) => x.key === key);
              const to = v.steps.findIndex((x) => x.key === s.key);
              // dropped on a later step: after it; on an earlier one: before it
              const after = to > from ? s.key : (to > 0 ? v.steps[to - 1].key : null);
              const moving = stepByKey.get(key);
              void apply([{ op: 'moveStep', step: key, after }], t('move {name}', { name: moving ? stepName(moving) : key }));
            }}
            onDragEnd={() => { dragState.current = null; }}
            title={[head, tagLine, skText, ckText, lowText].filter(Boolean).join('\n')}>
            <span className="n">{s.n}</span>
            {sk && <span className={`sk ${sk.rec?.verdict || 'none'}${sk.changed ? ' changed' : ''}`} data-story-verdict={sk.rec?.verdict || 'none'} aria-label={skText} />}
            {ck && <span className={`ck ${ck.rec?.verdict || 'none'}${ck.changed ? ' changed' : ''}`} data-verdict={ck.rec?.verdict || 'none'} aria-label={ckText}>{VERDICT_MARK[ck.rec?.verdict || 'none']}</span>}
            {lows.length > 0 && <span className="low" aria-label={lowText}>▼</span>}
            <span className="ttl">{nameOf(s)}</span>
            {tags.length > 0 && <span className="tg" data-tags={tags.map((x) => x.kind).join(' ')}>{tags.map((x) => (x.builtin ? TAG_MARK[x.builtin] : '#')).join('')}</span>}
            {s.slides.length > 0 && <span className="pg">{pagesLabel(v, s.slides)}</span>}
          </button>
        );
      })}
      {editable && !oldForm && <button type="button" className="mdp-story-stop add" onClick={() => void addStep()} disabled={st.busy} title={t('Add a step at the slide in the preview (or after its step)')} aria-label={t('Add a step')}>＋</button>}
    </div>
  );

  // the slide ribbon: every slide coloured by its step's node
  const ribbon: React.ReactNode[] = [];
  let prevOwner: string | null | undefined;
  for (const f of v.slides) {
    const owner = f.step ? stepByKey.get(f.step) : null;
    const ownerKey = f.step || (f.branch ? `x:${f.branch}` : null);
    if (prevOwner !== undefined && ownerKey !== prevOwner) ribbon.push(<span key={`g${f.slide}`} className="mdp-story-rib-gap" />);
    prevOwner = ownerKey;
    const color = owner ? stepColor(owner) : '#9aa3ad';
    const label = f.cover ? 'C' : f.hidden ? '·' : String(f.page ?? '');
    const isSel = (owner && sel?.kind === 'step' && (sel.key === owner.key || f.starts.includes(stepByKey.get(sel.key)?.n ?? -1))) || (f.branch && sel?.kind === 'branch' && sel.id === f.branch);
    const cls = ['mdp-story-rib', owner ? '' : f.branch ? 'branch' : 'none', owner && !owner.entry.ref ? 'local' : '', f.hidden ? 'hid' : '', f.slide === currentSlide ? 'cur' : '', isSel ? 'selnode' : ''].filter(Boolean).join(' ');
    const where = `${f.cover ? t('cover') : f.hidden ? t('hidden slide {slide}', { slide: f.slide }) : pageLabel(v, f.slide)} — ${f.heading || t('(no heading)')}`;
    const here = f.starts.length > 1 ? f.starts.map((n) => v.steps[n - 1]).filter(Boolean) : owner ? [owner] : [];
    const ownerText = here.length ? here.map((s) => stepName(s)).join(' · ') : f.branch ? `${tc('story', 'Branch')}: ${v.branches.find((x) => x.id === f.branch)?.title || ''}` : t('on no step');
    ribbon.push(
      <button key={f.slide} type="button" className={cls} style={{ '--kind': color } as React.CSSProperties} data-slide={f.slide}
        data-peek-slide={f.slide} data-peek-caption={`${where} · ${ownerText}`} aria-label={where}
        onClick={() => { goto(f.slide); if (owner) { setSel({ kind: 'step', key: owner.key }); showNodes(stepNodes(owner)); } else if (f.branch) setSel({ kind: 'branch', id: f.branch }); }}>{label}</button>,
    );
  }

  const emptyOverlay = noStory && !res.legacyFlow ? (
    <div className="mdp-story-overlay" data-empty="1">
      <h4>{t('No story yet')}</h4>
      <div>{tRich('A story is the deck\'s route through its <0>knowledge graphs</0>: numbered steps, one knowledge node each, written on the slides where the talk takes the node up. Knowledge only kept in mind (a related topic, a later lecture) goes on dashed side paths; the audience\'s questions and what should land go into the story sheet.', { 0: <b /> })}</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <Button size="small" variant="contained" disableElevation disabled={st.busy || !editable} sx={{ textTransform: 'none' }} onClick={() => void addStep()} data-act="first">{t('Add the first step')}</Button>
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
              currentStep={currentStep}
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
              tagTool={tagTool}
              onTagMany={(keys) => void tagMany(keys)}
              onNodeMenu={editable ? (key, at) => setNodeMenu({ key, ...at }) : undefined}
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
            <div>{canAdd ? t('The knowledge graphs are empty: double-click here to add the first node.') : t('No knowledge on the map yet: give the steps their nodes (#id of a graph\'s node, or the deck\'s own words), or attach a knowledge graph.')}</div>
            {canAdd && <Button size="small" variant="outlined" sx={{ textTransform: 'none', mt: 1 }} onClick={() => void addNode()} data-act="first-node">{t('Add a node')}</Button>}
          </div>
        )}
        {emptyOverlay}
        {routeMode && !mapEmpty && (
          <div className="mdp-story-route-hint" data-part="route-hint">
            <span>{routeAfter
              ? t('Drawing the route: click a node — it becomes the next step, after {step}. Shift+click: on that step\'s slide.', { step: routeAfter })
              : t('Drawing the route: click a node — it becomes step 1.')}</span>
            <button type="button" className="mdp-ai-link" onClick={() => setRouteMode(false)}>{t('Done (Esc)')}</button>
          </div>
        )}
        {tagTool && !mapEmpty && (
          <div className="mdp-story-route-hint tag" data-part="tag-hint">
            <span>{t('Tagging: click a node to give it the tag or take it away · Shift+drag: every node in a box')}</span>
            <div className="mdp-story-tagkinds" role="radiogroup" aria-label={t('The kind of tag')}>
              {tagKinds.map((k, i) => (
                <button key={k.key} type="button" role="radio" aria-checked={tagTool === k.key} className={`mdp-story-tagkind ${k.builtin ? `k-${k.builtin}` : 'k-own'}${tagTool === k.key ? ' on' : ''}`}
                  data-kind={k.key} onClick={() => setTagTool(k.key)} title={k.builtin ? t(TAG_KIND_MEANINGS[k.builtin]) : k.meaning || k.name}>
                  {i < 9 && <kbd>{i + 1}</kbd>}{k.builtin === 'goal' || k.builtin === 'known' ? `${TAG_MARK[k.builtin]} ` : ''}{tagLabel(k)}
                </button>
              ))}
              <button type="button" className="mdp-ai-link" onClick={() => setNewKind({ node: null, name: '', meaning: '' })} data-act="new-kind">{t('A kind of the deck\'s own…')}</button>
            </div>
            <button type="button" className="mdp-ai-link" onClick={() => setTagTool(null)}>{t('Done (Esc)')}</button>
          </div>
        )}
        {newKind && (
          <div className="mdp-story-newkind" data-part="new-kind" onKeyDown={(e) => e.stopPropagation()}>
            <div className="head">{newKind.node ? t('A kind of the deck\'s own, for {name}', { name: v.map.nodes.find((n) => n.key === newKind.node)?.label || entryRaw(newKind.node) }) : t('A kind of the deck\'s own')}</div>
            <TextField size="small" fullWidth autoFocus value={newKind.name} placeholder={t('Its name (e.g. 発展, 次回)')} inputProps={{ 'aria-label': t('Its name') }}
              onChange={(e) => setNewKind({ ...newKind, name: e.target.value })} sx={newKindSx} />
            <TextField size="small" fullWidth value={newKind.meaning} placeholder={t('What it means (e.g. touched on when there is time)')} inputProps={{ 'aria-label': t('What it means') }}
              onChange={(e) => setNewKind({ ...newKind, meaning: e.target.value })} sx={{ ...newKindSx, mt: 0.5 }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && newKind.name.trim() && newKind.meaning.trim()) void makeKind(newKind.name, newKind.meaning, newKind.node); }} />
            <div className="mdp-story-row" style={{ marginTop: 6 }}>
              <Button size="small" variant="contained" disableElevation disabled={st.busy || !newKind.name.trim() || !newKind.meaning.trim()} sx={{ textTransform: 'none' }}
                onClick={() => void makeKind(newKind.name, newKind.meaning, newKind.node)} data-act="new-kind-make">{newKind.node ? t('Make it and tag the node') : t('Make it')}</Button>
              <Button size="small" sx={{ textTransform: 'none' }} onClick={() => setNewKind(null)}>{t('Cancel')}</Button>
            </div>
          </div>
        )}
        {wide && !mapEmpty && !routeMode && !tagTool && !(v.tags?.kinds || []).length && <div className="mdp-story-hint">{canAdd ? t('Double-click: a new node · drag a node\'s right dot: a link · click the route: its step · Delete · Ctrl+Z') : t('Click the route: its step · drag a node to move it')}</div>}
      </div>
    )
    : (
      <div className="mdp-story-canvas" data-view="list">
        {noStory ? emptyOverlay : (
          <StoryList view={v} sel={sel} currentStep={currentStep} currentSlide={currentSlide} busy={st.busy || !editable} apply={apply} onSelect={setSel} onGoto={goto} />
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
            res={res} view={v} sel={sel} currentSlide={currentSlide} currentStep={currentStep} busy={st.busy || !editable}
            apply={apply} applyKg={applyKg} onSelect={setSel} onGoto={goto} onShow={showNodes} onFinding={pickFinding}
            onOpenFile={(path) => ai.openFile(path)} kgFiles={kgFiles} titleFocus={titleFocus} narrow={!wide}
            onRouteTo={(key) => void routeTo(key, false)} kgFinding={st.kgFinding} onAction={runAction}
          />
        </div>
      </div>
      {(v.steps.length > 0 || v.branches.length > 0) && strip}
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
      <div className="mdp-story-ribbon" aria-label={t('The slides and their steps')}>{ribbon}</div>
    </div>
  );
};

type AskKind = 'build' | 'reorganize' | 'suggest' | 'knowledge' | 'kgCheck' | 'kgFix' | 'route' | 'storyCheck' | 'storyCheckChanged' | 'routeFix' | 'generate' | 'generateStep' | 'fix' | 'check' | 'checkChanged'
  | 'tags' | 'tagsFix' | 'tagCheck' | 'tagCheckChanged' | 'plan' | 'planFix' | 'planCheck' | 'planCheckChanged' | 'generateNodes' | 'checkNodes';
const VERDICT_MARK: Record<string, string> = { met: '✓', partly: '△', unmet: '✗', none: '○' };
const STORY_WORD = (v: string) => (v === 'sound' ? t('the step holds in the story') : v === 'weak' ? t('the step holds, but the audience will stumble') : t('the story breaks at this step'));
const VERDICT_WORD = (v: string) => (v === 'met' ? t('the slides carry it') : v === 'partly' ? t('the slides carry part of it') : t('the slides do not carry it'));

/** The step being dragged along the strip (one at a time in the whole app). */
const dragState: { current: string | null } = { current: null };

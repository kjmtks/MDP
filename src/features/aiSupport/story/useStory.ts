import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { REVIEW_CHANGED_EVENT } from '../../review/useDeckReview';
import { refreshTreeFor } from '../../fileTree/treeEvents';
import { notify, reportError } from '../../../components/error/errorReporter';
import { AI_CHANGED_EVENT } from '../aiEvents';
import type { AiSupportShared } from '../../../pages/EditorPage/dock/DockContext';
import type { KgApplyResult, KgCheckChangeResult, KgOp, StoryApplyResult, StoryOp, StoryPositions, StoryViewResult } from './storyTypes';
import { diffEdit } from './storyTypes';
import { t, useLang } from '../../../i18n';

type HistoryEntry =
  | { kind: 'deck'; before: string; after: string; label: string }
  | { kind: 'kg'; path: string; before: string; after: string; label: string };

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method 'storyCompute': (Error: )?/, '');

/** The previewed deck's story (app/storyService.cjs through storyCompute): its route
 *  through the knowledge graphs it names. Read when the deck changes, when an AI or
 *  another window writes the deck or a graph, when the window gets the focus back, and —
 *  a moment after, without reading the graphs again — when the deck's slides change.
 *  A story edit is computed by the service and applied to the EDITOR (one undo step
 *  there, saved with the deck); a graph edit is written to its .kg.json at once. The
 *  panel's own undo / redo goes back through both, never over a change made meanwhile. */
export function useStory(ai: AiSupportShared | undefined, slidesKey: unknown) {
  useLang();
  const deckPath = ai?.deckPath || null;
  const [res, setRes] = useState<StoryViewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState({ undo: '', redo: '' });
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const pathRef = useRef(deckPath);
  const aiRef = useRef(ai);
  useEffect(() => { aiRef.current = ai; }, [ai]);
  const known = useRef<Record<string, string>>({});
  const positions = useRef<StoryPositions | null>(null);
  const seq = useRef(0);
  const histChanged = useCallback(() => setHist({
    undo: undoRef.current.length ? undoRef.current[undoRef.current.length - 1].label : '',
    redo: redoRef.current.length ? redoRef.current[redoRef.current.length - 1].label : '',
  }), []);
  const editorText = (): string | null => {
    try { const v = aiRef.current?.deckText(); return typeof v === 'string' ? v : null; } catch { return null; }
  };

  /** `full` reads the graphs and the layout again; otherwise only the deck is read
   *  (the editor's text) against the graphs as they were. */
  const load = useCallback(async (full = true) => {
    const deck = pathRef.current;
    if (!deck) { setRes(null); setError(null); return; }
    const my = ++seq.current;
    try {
      const txt = editorText();
      const r = await apiClient.storyCompute<StoryViewResult>({
        fn: 'view', deckPath: deck, ...(txt != null ? { deckText: txt } : {}),
        ...(full ? {} : { known: known.current, ...(positions.current ? { positions: positions.current } : {}) }),
      });
      if (my !== seq.current || deck !== pathRef.current) return;
      known.current = { ...(full ? {} : known.current), ...(r.kgTexts || {}) };
      positions.current = r.positions || {};
      setRes(r);
      setError(null);
    } catch (e) {
      if (my !== seq.current) return;
      setError(msgOf(e));
    }
  }, []);

  // another deck: its own story, graphs and history
  const [shownDeck, setShownDeck] = useState(deckPath);
  if (shownDeck !== deckPath) { setShownDeck(deckPath); setRes(null); setError(null); setHist({ undo: '', redo: '' }); }
  useEffect(() => {
    pathRef.current = deckPath;
    undoRef.current = [];
    redoRef.current = [];
    known.current = {};
    positions.current = null;
    void load(true);
  }, [deckPath, load]);

  // written elsewhere (an AI's patch_story / patch_knowledge, a graph saved in the
  // editor), or the window back in front
  const resRef = useRef<StoryViewResult | null>(null);
  useEffect(() => { resRef.current = res; }, [res]);
  useEffect(() => {
    const mine = (paths: string[] | undefined, path?: string) => {
      const cur = resRef.current;
      const kgs = cur ? cur.knowledge.map((k) => k.path) : [];
      const list = [...(paths || []), ...(path ? [path] : [])];
      return !list.length || list.some((p) => p === pathRef.current || kgs.includes(p));
    };
    const onChanged = (e: Event) => {
      const d = (e as CustomEvent<{ path?: string; paths?: string[]; source?: string }>).detail || {};
      if (d.source === 'story') return;
      if (mine(d.paths, d.path)) void load(true);
    };
    const onSaved = (e: Event) => {
      const p = (e as CustomEvent<{ path?: string }>).detail?.path;
      if (p && /\.kg\.json$/i.test(p) && mine([p])) void load(true);
    };
    let last = 0;
    const onFocus = () => { if (Date.now() - last > 2000) { last = Date.now(); void load(true); } };
    // a git link at a new commit: the graphs read through one are read again
    const offGit = apiClient.onGitLinkChanged(() => {
      const cur = resRef.current;
      if (cur && cur.knowledge.some((k) => k.readOnly)) void load(true);
    });
    window.addEventListener(REVIEW_CHANGED_EVENT, onChanged);
    window.addEventListener(AI_CHANGED_EVENT, onChanged);
    window.addEventListener('mdp-file-saved', onSaved);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(REVIEW_CHANGED_EVENT, onChanged);
      window.removeEventListener(AI_CHANGED_EVENT, onChanged);
      window.removeEventListener('mdp-file-saved', onSaved);
      window.removeEventListener('focus', onFocus);
      offGit();
    };
  }, [load]);

  // the deck's slides changed (typing, an undo in the editor): the story again, a moment later
  const firstSlides = useRef(true);
  useEffect(() => {
    if (firstSlides.current) { firstSlides.current = false; return undefined; }
    const tm = setTimeout(() => { void load(false); }, 400);
    return () => clearTimeout(tm);
  }, [slidesKey, load]);

  const record = useCallback((e: HistoryEntry) => {
    undoRef.current.push(e);
    if (undoRef.current.length > 100) undoRef.current.shift();
    redoRef.current = [];
    histChanged();
  }, [histChanged]);

  /** Story operations, applied to the deck in the editor (one undo step there). */
  const apply = useCallback(async (ops: StoryOp[], label: string): Promise<StoryApplyResult | null> => {
    const deck = pathRef.current;
    const a = aiRef.current;
    if (!deck || !a || !ops.length) return null;
    const text = editorText();
    if (text == null) { reportError(t('Open the deck in the editor to change its story.'), { severity: 'warning' }); return null; }
    setBusy(true);
    seq.current++;
    try {
      const r = await apiClient.storyCompute<StoryApplyResult>({ fn: 'apply', deckPath: deck, ops, deckText: text, known: known.current, ...(positions.current ? { positions: positions.current } : {}) });
      if (deck !== pathRef.current) return null;
      if (!r.changed) return r;
      if (!a.applyDeckEdit(text, r.edit)) {
        reportError(t('The deck changed meanwhile — nothing was changed; try again.'), { severity: 'warning' });
        return null;
      }
      record({ kind: 'deck', before: r.before, after: r.text, label });
      known.current = { ...known.current, ...(r.kgTexts || {}) };
      const nv = r.view;
      if (nv) setRes((prev) => (prev ? { ...prev, view: nv, knowledge: r.knowledge || prev.knowledge } : prev));
      return r;
    } catch (e) {
      reportError(t('Story: {message}', { message: msgOf(e) }), { severity: 'warning' });
      return null;
    } finally { setBusy(false); }
  }, [record]);

  /** Operations on a knowledge graph — written to its file at once. */
  const applyKg = useCallback(async (path: string, ops: KgOp[], label: string, opts: { create?: boolean; graphLabel?: string; lang?: string; quiet?: boolean } = {}): Promise<KgApplyResult | null> => {
    if (!path || (!ops.length && !opts.create)) return null;
    setBusy(true);
    try {
      const r = await apiClient.storyCompute<KgApplyResult>({ fn: 'kgApply', path, ops, ...(opts.create ? { create: true, label: opts.graphLabel, lang: opts.lang } : {}) });
      if (r.changed && typeof r.before === 'string') {
        if (!opts.quiet) record({ kind: 'kg', path, before: r.before, after: r.text, label });
        known.current = { ...known.current, [path]: r.text };
        if (r.created) refreshTreeFor([path]);
      }
      void load(false);
      return r;
    } catch (e) {
      reportError(t('Knowledge graph: {message}', { message: msgOf(e) }), { severity: 'warning' });
      return null;
    } finally { setBusy(false); }
  }, [load, record]);

  /** A knowledge check's finding (① — the run is in the graph file): its operations applied
   *  and the finding marked applied, or the person's decision (dismissed / open again) — a
   *  change of the graph's file, one step of the panel's undo like a graph edit. */
  const kgFinding = useCallback(async (path: string, run: string, finding: number, act: 'apply' | 'dismissed' | 'open', label: string): Promise<KgCheckChangeResult | null> => {
    setBusy(true);
    try {
      const r = await apiClient.storyCompute<KgCheckChangeResult>(act === 'apply'
        ? { fn: 'kgCheckApply', path, run, finding }
        : { fn: 'kgCheckDecide', path, run, finding, status: act });
      if (r.changed && typeof r.before === 'string') {
        record({ kind: 'kg', path, before: r.before, after: r.text, label });
        known.current = { ...known.current, [path]: r.text };
      }
      void load(false);
      return r;
    } catch (e) {
      reportError(t('Knowledge graph: {message}', { message: msgOf(e) }), { severity: 'warning' });
      return null;
    } finally { setBusy(false); }
  }, [load, record]);

  const step = useCallback(async (dir: 'undo' | 'redo') => {
    const from = dir === 'undo' ? undoRef.current : redoRef.current;
    const to = dir === 'undo' ? redoRef.current : undoRef.current;
    const e = from.pop();
    const a = aiRef.current;
    if (!e || !a) return;
    const want = dir === 'undo' ? e.before : e.after;
    const have = dir === 'undo' ? e.after : e.before;
    const gone = () => {
      undoRef.current = [];
      redoRef.current = [];
      histChanged();
      reportError(t('Changed meanwhile — nothing was undone; the story shows it as it is now.'), { severity: 'warning' });
    };
    setBusy(true);
    try {
      if (e.kind === 'deck') {
        const text = editorText();
        if (text == null || text !== have || !a.applyDeckEdit(text, diffEdit(have, want))) { gone(); return; }
      } else {
        const r = await apiClient.storyCompute<KgApplyResult>({ fn: 'kgWrite', path: e.path, text: want, expect: have });
        if (r.conflict) { gone(); return; }
        known.current = { ...known.current, [e.path]: want };
      }
      to.push(e);
      histChanged();
      void load(false);
    } catch (err) {
      from.push(e);
      reportError(t('Story: {message}', { message: msgOf(err) }), { severity: 'warning' });
    } finally { setBusy(false); }
  }, [load, histChanged]);

  /** Where the person put nodes: a graph's node into its file, the deck's own entries —
   *  and a node of a graph that cannot be written here (a git link's) — into the deck's
   *  records (`replace` = the whole layout of those). */
  const savePositions = useCallback(async (moved: Record<string, { x: number; y: number } | null>, replace = false) => {
    const deck = pathRef.current;
    const cur = resRef.current;
    if (!deck || !cur) return;
    const local: Record<string, { x: number; y: number } | null> = {};
    const byKg = new Map<string, Record<string, { x: number; y: number } | null>>();
    const readOnly = new Set(cur.knowledge.filter((k) => k.readOnly).map((k) => k.path));
    for (const [key, p] of Object.entries(moved)) {
      const n = cur.view.map.nodes.find((x) => x.key === key);
      if (n && n.ref && n.kg && !readOnly.has(n.kg)) {
        const m = byKg.get(n.kg) || {};
        m[n.ref] = p ? { x: Math.round(p.x), y: Math.round(p.y) } : null;
        byKg.set(n.kg, m);
        // the graph's place from now on: a place the deck kept for it (once read only) goes
        if (cur.positions && cur.positions[key]) local[key] = null;
      } else local[key] = p;
    }
    try {
      for (const [path, pos] of byKg) await applyKg(path, [{ op: 'moveNodes', positions: pos }], t('move'), { quiet: true });
      if (Object.keys(local).length || replace) {
        const r = await apiClient.storyCompute<{ positions: StoryPositions }>({ fn: 'positions', deckPath: deck, positions: local, replace });
        positions.current = r.positions;
        setRes((prev) => (prev ? { ...prev, positions: r.positions } : prev));
      }
    } catch (e) {
      reportError(t('Story layout not saved: {message}', { message: msgOf(e) }), { severity: 'warning' });
    }
  }, [applyKg]);

  /** The retired flow file moved into the deck: the story written into the editor, the
   *  deck saved, then the file put away in .mdp/mcp-backups (never before the deck holds it). */
  const importLegacy = useCallback(async () => {
    const deck = pathRef.current;
    const a = aiRef.current;
    if (!deck || !a) return false;
    const r = await apply([{ op: 'importFlow' }], t('move the flow into the deck'));
    if (!r || !r.changed) return false;
    const saved = a.saveDeck ? await a.saveDeck() : false;
    if (!saved) {
      notify(t('The story is in the deck now — save the deck; the old flow file stays until then.'), { severity: 'info' });
      return true;
    }
    try {
      const done = await apiClient.storyCompute<{ retired: boolean; movedTo?: string; flow: string }>({ fn: 'retireFlow', deckPath: deck });
      if (done.retired) refreshTreeFor([done.flow]);
    } catch (e) {
      reportError(t('Story: {message}', { message: msgOf(e) }), { severity: 'warning' });
    }
    window.dispatchEvent(new CustomEvent(REVIEW_CHANGED_EVENT, { detail: { path: deck, source: 'story' } }));
    void load(true);
    return true;
  }, [apply, load]);

  /** 「確認した」: what the story names in a graph read through a git link (every one of the
   *  deck's, without `path`) taken as seen at the commit it is read from now. */
  const confirmKgChanges = useCallback(async (path?: string) => {
    const deck = pathRef.current;
    if (!deck) return;
    setBusy(true);
    try {
      const txt = editorText();
      await apiClient.storyCompute({ fn: 'kgSeen', deckPath: deck, ...(path ? { path } : {}), ...(txt != null ? { deckText: txt } : {}) });
      await load(true);
    } catch (e) {
      reportError(t('Story: {message}', { message: msgOf(e) }), { severity: 'warning' });
    } finally { setBusy(false); }
  }, [load]);

  return {
    res, error, busy,
    apply, applyKg, kgFinding, undo: () => step('undo'), redo: () => step('redo'), canUndo: hist.undo, canRedo: hist.redo,
    savePositions, importLegacy, confirmKgChanges, reload: () => load(true),
  };
}

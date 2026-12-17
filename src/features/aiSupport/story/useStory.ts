import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { REVIEW_CHANGED_EVENT } from '../../review/useDeckReview';
import { refreshTreeFor, SYNC_TABS_EVENT } from '../../fileTree/treeEvents';
import { reportError } from '../../../components/error/errorReporter';
import type { StoryOp, StoryPositions, StoryResult } from './storyTypes';
import { t, useLang } from '../../../i18n';

interface HistoryEntry { before: string; after: string; label: string }

/** The previewed deck's story graph (app/storyService.cjs through storyCompute): read
 *  when the deck changes, when its flow is written elsewhere (an AI's patch_story /
 *  write_flow, the editor saving it), when the window gets the focus back and — a
 *  moment after — when its slides change. Every edit is an operation on the file;
 *  undo / redo write the whole text back, never over a change made meanwhile. */
export function useStory(deckPath: string | null, deckText: (() => string | null) | undefined, slidesKey: unknown) {
  useLang();
  const [res, setRes] = useState<StoryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState({ undo: '', redo: '' });
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const pathRef = useRef(deckPath);
  const textRef = useRef(deckText);
  useEffect(() => { textRef.current = deckText; }, [deckText]);
  const seq = useRef(0);
  const histChanged = () => setHist({
    undo: undoRef.current.length ? undoRef.current[undoRef.current.length - 1].label : '',
    redo: redoRef.current.length ? redoRef.current[redoRef.current.length - 1].label : '',
  });
  const editorText = () => {
    try { const t = textRef.current ? textRef.current() : null; return typeof t === 'string' ? t : undefined; } catch { return undefined; }
  };

  const load = useCallback(async () => {
    const deck = pathRef.current;
    if (!deck) { setRes(null); setError(null); return; }
    const my = ++seq.current;
    try {
      const r = await apiClient.storyCompute({ fn: 'view', deckPath: deck, deckText: editorText() });
      if (my !== seq.current || deck !== pathRef.current) return;
      setRes(r);
      setError(null);
    } catch (e) {
      if (my !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // another deck: its own graph and history
  const [shownDeck, setShownDeck] = useState(deckPath);
  if (shownDeck !== deckPath) { setShownDeck(deckPath); setRes(null); setError(null); setHist({ undo: '', redo: '' }); }
  useEffect(() => {
    pathRef.current = deckPath;
    undoRef.current = [];
    redoRef.current = [];
    void load();
  }, [deckPath, load]);

  // written elsewhere, or the window back in front
  useEffect(() => {
    const onChanged = (e: Event) => {
      const d = (e as CustomEvent<{ path?: string; source?: string }>).detail || {};
      if (d.source === 'story') return;
      if (!d.path || d.path === pathRef.current) void load();
    };
    const onSaved = (e: Event) => {
      const p = (e as CustomEvent<{ path?: string }>).detail?.path;
      if (p && res && p === res.flowPath) void load();
    };
    let last = 0;
    const onFocus = () => { if (Date.now() - last > 2000) { last = Date.now(); void load(); } };
    window.addEventListener(REVIEW_CHANGED_EVENT, onChanged);
    window.addEventListener('mdp-file-saved', onSaved);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(REVIEW_CHANGED_EVENT, onChanged);
      window.removeEventListener('mdp-file-saved', onSaved);
      window.removeEventListener('focus', onFocus);
    };
  }, [load, res]);

  // the slides changed (an @id added, a slide moved): the same flow against the new
  // slides, a moment later — the flow and the layout are not read again (a flow behind
  // an SSH link is not fetched on every edit of the deck)
  const resRef = useRef<StoryResult | null>(null);
  useEffect(() => { resRef.current = res; }, [res]);
  const firstSlides = useRef(true);
  useEffect(() => {
    if (firstSlides.current) { firstSlides.current = false; return undefined; }
    const t = setTimeout(() => {
      const deck = pathRef.current;
      const cur = resRef.current;
      if (!deck || !cur || cur.deck !== deck) { void load(); return; }
      const my = ++seq.current;
      apiClient.storyCompute({ fn: 'view', deckPath: deck, deckText: editorText(), flowText: cur.text, exists: cur.exists })
        .then((r) => { if (my === seq.current && deck === pathRef.current) setRes((prev) => ({ ...r, positions: prev?.positions ?? r.positions })); })
        .catch(() => { /* the next full read puts it right */ });
    }, 500);
    return () => clearTimeout(t);
  }, [slidesKey, load]);

  // after a write: the open flow tab follows, the tree shows the file, the Review panel,
  // the presenter's flow step and the pins read it again
  const afterWrite = (r: StoryResult) => {
    window.dispatchEvent(new CustomEvent(SYNC_TABS_EVENT, { detail: { paths: [r.flowPath] } }));
    refreshTreeFor([r.flowPath]);
    window.dispatchEvent(new CustomEvent(REVIEW_CHANGED_EVENT, { detail: { path: r.deck, source: 'story' } }));
  };

  /** Apply operations; resolves to the result (null when it failed — said in a toast). */
  const apply = useCallback(async (ops: StoryOp[], label: string): Promise<StoryResult | null> => {
    const deck = pathRef.current;
    if (!deck || !ops.length) return null;
    setBusy(true);
    seq.current++;
    try {
      const r = await apiClient.storyCompute({ fn: 'edit', deckPath: deck, ops, deckText: editorText(), title: undefined });
      if (deck !== pathRef.current) return null;
      if (r.changed && typeof r.before === 'string') {
        undoRef.current.push({ before: r.before, after: r.text, label });
        if (undoRef.current.length > 100) undoRef.current.shift();
        redoRef.current = [];
        histChanged();
        afterWrite(r);
      }
      setRes((prev) => ({ ...r, positions: prev?.positions ?? r.positions }));
      setError(null);
      return r;
    } catch (e) {
      reportError(t('Story: {message}', { message: e instanceof Error ? e.message.replace(/^Error invoking remote method 'storyCompute': (Error: )?/, '') : String(e) }), { severity: 'warning' });
      return null;
    } finally { setBusy(false); }
  }, []);

  const step = useCallback(async (dir: 'undo' | 'redo') => {
    const deck = pathRef.current;
    const from = dir === 'undo' ? undoRef.current : redoRef.current;
    const to = dir === 'undo' ? redoRef.current : undoRef.current;
    const e = from.pop();
    if (!deck || !e) return;
    setBusy(true);
    seq.current++;
    try {
      const r = await apiClient.storyCompute(dir === 'undo'
        ? { fn: 'write', deckPath: deck, text: e.before, expect: e.after, deckText: editorText() }
        : { fn: 'write', deckPath: deck, text: e.after, expect: e.before, deckText: editorText() });
      if (r.conflict) {
        // changed meanwhile (the editor, an AI): the history no longer fits the file
        undoRef.current = [];
        redoRef.current = [];
        reportError(t('The flow file changed meanwhile — nothing was undone; the story shows the file as it is now.'), { severity: 'warning' });
      } else {
        to.push(e);
        afterWrite(r);
      }
      histChanged();
      setRes((prev) => ({ ...r, positions: prev?.positions ?? r.positions }));
    } catch (err) {
      from.push(e);
      reportError(t('Story: {message}', { message: err instanceof Error ? err.message : String(err) }), { severity: 'warning' });
    } finally { setBusy(false); }
  }, []);

  /** The person's layout (`.ai.json`): `replace` = the whole layout (auto layout = {}). */
  const savePositions = useCallback(async (positions: Record<string, { x: number; y: number } | null>, replace = false) => {
    const deck = pathRef.current;
    if (!deck) return;
    // shown at once; the file follows
    setRes((prev) => {
      if (!prev) return prev;
      const next: StoryPositions = replace ? {} : { ...(prev.positions || {}) };
      for (const [id, p] of Object.entries(positions)) { if (p) next[id] = { x: Math.round(p.x), y: Math.round(p.y) }; else delete next[id]; }
      return { ...prev, positions: next };
    });
    try {
      await apiClient.storyCompute({ fn: 'positions', deckPath: deck, positions, replace });
    } catch (e) {
      reportError(t('Story layout not saved: {message}', { message: e instanceof Error ? e.message : String(e) }), { severity: 'warning' });
    }
  }, []);

  return { res, error, busy, apply, undo: () => step('undo'), redo: () => step('redo'), canUndo: hist.undo, canRedo: hist.redo, savePositions, reload: load };
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '../../api/apiClient';
import type { FocusBox } from '../focus/focusTargets';
import {
  applyDecision, emptyReview, listItems, newComment, newId, parseReview, reviewPathFor,
  serializeReview, slideFacts, snapshotDirFor,
  type LocatedItem, type StoryCheck, type ReviewAspect, type ReviewDecision, type ReviewFile, type ReviewKind, type ReviewSeverity,
  type ReviewStatus, type SlideChange, type SlideFact,
} from './reviewModel';
import { t, translate, useLang } from '../../i18n';
import type { PresenterStep, StorySummaryResult } from '../aiSupport/story/storyTypes';

/** Bridge relay → the open deck's review was written by an MCP tool. */
export const REVIEW_CHANGED_EVENT = 'mdp-review-changed';
/** Show this item in the Review panel (a pin on the preview was clicked). */
export const REVIEW_FOCUS_EVENT = 'mdp-review-focus';
/** Show this item on the preview (its card in the Review panel was clicked): the
 *  preview goes to its slide and flashes what it points at, even with the pins off. */
export const REVIEW_SHOW_EVENT = 'mdp-review-show';

/** What the Review panel does to the deck (EditorPage): its text now — the editor's,
 *  null when the previewed deck is not the open tab —, a slide put back as it was in
 *  a snapshot (one undoable editor change), a file opened. */
export interface ReviewEdit {
  deckText: () => string | null;
  putBack: (c: SlideChange) => void;
  openFile: (path: string) => void;
}

/** A change the person makes to an item in the Review panel. */
export interface ReviewPatch { status?: ReviewStatus; reply?: string; rule?: boolean; decision?: ReviewDecision | null }

export interface CommentInput {
  text: string; target?: string; quote?: string; box?: FocusBox;
  aspect?: ReviewAspect; severity?: ReviewSeverity; kind?: ReviewKind; rule?: boolean;
}

export interface DeckReview {
  deckPath: string;
  file: ReviewFile;
  facts: SlideFact[];
  /** Every item located on the deck as it is now (the panel filters). */
  items: LocatedItem[];
  /** The deck's story (its @step marks, app/storyService.cjs `summary`): the steps the
   *  presenter shows and the check the AI review box reads. null = not read yet / none. */
  story: { steps: PresenterStep[]; check: StoryCheck } | null;
  /** The folder's audience and slide skills — what an AI review reads (the panel's
   *  "AI review" box checks them). */
  audience: { name: string; primary?: boolean; configDir: string }[];
  skills: string[];
  /** the folder's slide paradigms (a skill moved there is one) — guides of a review too */
  paradigms: string[];
  addComment: (index: number, c: CommentInput) => Promise<void>;
  update: (id: string, patch: ReviewPatch) => Promise<void>;
  remove: (id: string) => Promise<void>;
  takeSnapshot: (label: string, text: string) => Promise<void>;
  readSnapshot: (id: string) => Promise<string>;
  /** Which snapshots THIS computer has (by id; null = not known yet). A snapshot's text is
   *  kept under the workspace root's .mdp of the computer that took it, its entry in the
   *  review file beside the deck — shared when the deck is behind an SSH link, so another
   *  computer lists snapshots it does not have. */
  snapshotsHere: Record<string, boolean> | null;
  reload: () => void;
}

/** `code` of the error readSnapshot throws for a snapshot taken on another computer. */
export const SNAPSHOT_ELSEWHERE = 'snapshot-elsewhere';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Slide = any;
interface Loaded { deck: string; file: ReviewFile; audience: DeckReview['audience']; skills: string[]; paradigms: string[] }
const NO_DIRS: string[] = [];
const NO_PERSONAS: DeckReview['audience'] = [];

/** The review of the previewed deck: its findings (kept in the deck's records — read and
 *  written as `<deck>.review.json`), snapshots and story (the deck's @step marks) — read
 *  again when an MCP tool writes them (REVIEW_CHANGED_EVENT), when the window gets the
 *  focus back, and after every change made here (a read-modify-write, so an AI's findings
 *  written meanwhile are kept). The story also a moment after the slides change, from the
 *  editor's text (`deckText`, null when the deck is not the open tab). */
export function useDeckReview(deckPath: string | null, slides: Slide[], scopeDirs: string[] = NO_DIRS, deckText?: () => string | null): DeckReview | undefined {
  // What was read, and for which deck (another deck's review is never shown).
  useLang();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const pathRef = useRef(deckPath);
  useEffect(() => { pathRef.current = deckPath; }, [deckPath]);
  const scopeRef = useRef(scopeDirs);
  useEffect(() => { scopeRef.current = scopeDirs; }, [scopeDirs]);
  const textRef = useRef(deckText);
  useEffect(() => { textRef.current = deckText; }, [deckText]);

  // The story: `full` reads the knowledge graphs again and looks for a retired flow file;
  // otherwise the deck alone is read again (the graphs as they were).
  const [story, setStory] = useState<{ deck: string; sum: StorySummaryResult | null } | null>(null);
  const knownKg = useRef<Record<string, string>>({});
  const legacyRef = useRef(false);
  const storySeq = useRef(0);
  const loadStory = useCallback(async (full: boolean) => {
    const deck = pathRef.current;
    if (!deck) return;
    const my = ++storySeq.current;
    let txt: string | null = null;
    try { txt = textRef.current ? textRef.current() : null; } catch { txt = null; }
    try {
      const r = await apiClient.storyCompute<StorySummaryResult>({
        fn: 'summary', deckPath: deck, ...(txt != null ? { deckText: txt } : {}),
        ...(full ? {} : { known: knownKg.current, legacy: false }),
      });
      if (pathRef.current !== deck || my !== storySeq.current) return;
      knownKg.current = { ...(full ? {} : knownKg.current), ...(r.kgTexts || {}) };
      if (full) legacyRef.current = !!r.check.legacyFlow;
      else r.check.legacyFlow = legacyRef.current && !r.check.steps;
      setStory({ deck, sum: r });
    } catch {
      if (pathRef.current === deck && my === storySeq.current) setStory({ deck, sum: null });
    }
  }, []);

  const load = useCallback(async () => {
    const deck = pathRef.current;
    if (!deck) return;
    const dirs = scopeRef.current;
    void loadStory(true);
    const [rev, personas, skillList, paradigmList] = await Promise.all([
      apiClient.readFileText(reviewPathFor(deck)).then((t: string) => parseReview(t, deck), () => emptyReview(deck)),
      // the deck's own persona files (its @personas) when it names any, else the folder's
      apiClient.getAudience(dirs, { path: deck }).catch(() => []),
      apiClient.getSkills(dirs).catch(() => []),
      // a skill moved into a slide paradigm is a guide of the review too
      apiClient.aiCompute<{ paradigms: { name: string }[] }>({ area: 'paradigms', op: 'list', dirs }).then((r) => r.paradigms, () => [] as { name: string }[]),
    ]);
    if (pathRef.current !== deck) return;   // the deck changed meanwhile
    setLoaded({
      deck, file: rev,
      audience: personas.map((x) => ({ name: x.name, ...(x.primary ? { primary: true } : {}), configDir: x.configDir || '@personas' })),
      skills: skillList.map((x) => x.name),
      paradigms: paradigmList.map((x) => x.name),
    });
  }, [loadStory]);
  const current = loaded && loaded.deck === deckPath ? loaded : null;
  const file = current?.file || null;

  useEffect(() => { void load(); }, [deckPath, scopeDirs, load]);
  useEffect(() => {
    const onChanged = (e: Event) => {
      const p = (e as CustomEvent<{ path?: string }>).detail?.path;
      if (!p || p === pathRef.current) void load();
    };
    const onFocus = () => { void load(); };
    window.addEventListener(REVIEW_CHANGED_EVENT, onChanged);
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener(REVIEW_CHANGED_EVENT, onChanged); window.removeEventListener('focus', onFocus); };
  }, [load]);

  const facts = useMemo(() => slideFacts(['', ...slides.map((s: Slide) => String(s?.raw || ''))]), [slides]);
  // the slides changed (typing, an undo): the story again, a moment later
  const firstSlides = useRef(true);
  useEffect(() => {
    if (firstSlides.current) { firstSlides.current = false; return undefined; }
    const tm = setTimeout(() => { void loadStory(false); }, 600);
    return () => clearTimeout(tm);
  }, [slides, loadStory]);

  // Read the stored file again, change it, write it back.
  const mutate = useCallback(async (fn: (f: ReviewFile) => void) => {
    const deck = pathRef.current;
    if (!deck) return;
    let fresh: ReviewFile;
    try { fresh = parseReview(await apiClient.readFileText(reviewPathFor(deck)), deck); }
    catch { fresh = emptyReview(deck); }
    fn(fresh);
    await apiClient.saveFile(reviewPathFor(deck), serializeReview(fresh));
    if (pathRef.current === deck) setLoaded((l) => (l && l.deck === deck ? { ...l, file: fresh } : { deck, file: fresh, audience: [], skills: [], paradigms: [] }));
  }, []);

  const addComment = useCallback(async (index: number, c: CommentInput) => {
    const fact = facts[index];
    if (!fact) throw new Error(t('No such slide.'));
    const item = newComment(fact, c);
    await mutate((f) => { f.items.push(item); });
  }, [facts, mutate]);

  const update = useCallback(async (id: string, patch: ReviewPatch) => {
    await mutate((f) => {
      const it = f.items.find((x) => x.id === id);
      if (!it) return;
      const now = new Date().toISOString();
      if (patch.status) it.status = patch.status;
      if (patch.reply && patch.reply.trim()) it.thread.push({ by: 'human', text: patch.reply.trim(), at: now });
      if (patch.rule !== undefined) { if (patch.rule) it.rule = true; else delete it.rule; }
      if (patch.decision !== undefined) applyDecision(it, patch.decision, now);
      it.updatedAt = now;
    });
  }, [mutate]);

  const remove = useCallback(async (id: string) => {
    await mutate((f) => { f.items = f.items.filter((x) => x.id !== id); });
  }, [mutate]);

  // A snapshot taken here (the person's own checkpoint): the deck's text as it is.
  const takeSnapshot = useCallback(async (label: string, text: string) => {
    const deck = pathRef.current;
    if (!deck) return;
    const id = newId('s');
    const rel = `${snapshotDirFor(deck)}/${id}.txt`;
    await apiClient.saveFile(rel, text);
    const slidesCount = Math.max(0, facts.length);
    await mutate((f) => {
      f.snapshots.push({ id, label: label.trim().slice(0, 120), at: new Date().toISOString(), path: rel, slides: slidesCount, by: 'human' });
      if (f.snapshots.length > 20) f.snapshots.splice(0, f.snapshots.length - 20);
    });
  }, [facts.length, mutate]);

  const readSnapshot = useCallback(async (id: string) => {
    const snap = file?.snapshots.find((s) => s.id === id);
    if (!snap) throw new Error(translate('No such snapshot.'));
    let t: string;
    try { t = String(await apiClient.readFileText(snap.path)); }
    catch (e) {
      // 2026-12-17: the raw "Error invoking remote method 'readFileText': ENOENT …" was shown
      // on the author's second PC for a snapshot taken on the first
      if (!/ENOENT|no such file|not found|\b404\b/i.test(String((e as Error)?.message || e))) throw e;
      throw Object.assign(new Error(translate('This snapshot was taken on another computer — its text is kept there.')), { code: SNAPSHOT_ELSEWHERE });
    }
    return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t;
  }, [file]);

  // Which snapshots this computer has — asked once per list of snapshot files.
  const snapKey = file ? file.snapshots.map((s) => s.path).join('\n') : '';
  const [hereByPath, setHereByPath] = useState<{ key: string; here: Record<string, boolean> } | null>(null);
  useEffect(() => {
    if (!snapKey) return undefined;
    let alive = true;
    const paths = snapKey.split('\n');
    apiClient.statFiles(paths).then((r) => {
      if (!alive) return;
      const here: Record<string, boolean> = {};
      paths.forEach((p, i) => { here[p] = !!r[i]?.exists; });
      setHereByPath({ key: snapKey, here });
    }, () => {});
    return () => { alive = false; };
  }, [snapKey]);
  const snapshotsHere = useMemo(() => {
    if (!file || !hereByPath || hereByPath.key !== snapKey) return null;
    const m: Record<string, boolean> = {};
    for (const s of file.snapshots) m[s.id] = hereByPath.here[s.path] !== false;
    return m;
  }, [file, hereByPath, snapKey]);

  const items = useMemo(() => (file ? listItems(file, facts, 'all') : []), [file, facts]);
  const storyNow = story && story.deck === deckPath && story.sum ? story.sum : null;
  const storyOut = useMemo(() => (storyNow ? { steps: storyNow.steps, check: storyNow.check } : null), [storyNow]);

  const audience = current ? current.audience : NO_PERSONAS;
  const skills = current ? current.skills : NO_DIRS;
  const paradigms = current ? current.paradigms : NO_DIRS;
  return useMemo(() => (deckPath && file ? {
    deckPath, file, facts, items, story: storyOut, audience, skills, paradigms, addComment, update, remove, takeSnapshot, readSnapshot, snapshotsHere, reload: () => { void load(); },
  } : undefined), [deckPath, file, facts, items, storyOut, audience, skills, paradigms, addComment, update, remove, takeSnapshot, readSnapshot, snapshotsHere, load]);
}

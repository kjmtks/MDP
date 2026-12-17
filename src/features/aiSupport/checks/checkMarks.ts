import { useEffect, useState, useSyncExternalStore } from 'react';
import { apiClient } from '../../../api/apiClient';
import { useAiChangeVersion } from '../personas/usePersonas';
import type { CheckKind, CheckMark, CheckMarks, SlideRemark } from './checkTypes';

// The thumbnails' marks: the slides of the previewed deck that fall short of an
// audience persona's target in its newest check — and the preview's pins: what the
// personas of the newest audience and presenter checks say AT a place of a slide (app/
// aiService.cjs op `marks` — slide numbers as the deck is NOW, with the personas' faces).
// One small store: EditorPage loads it (useCheckMarksLoader), every thumbnail reads its
// own slide (useCheckMark), the preview its slide's remarks (useSlideRemarks).

/** A persona that speaks on the deck (the filter of the pins lists them). */
export interface RemarkPersona { check: CheckKind; persona: string; color?: string; title?: string; iconPath?: string; count: number }

interface State { deck: string | null; bySlide: Map<number, CheckMark>; remarks: Map<number, SlideRemark[]>; personas: RemarkPersona[] }
const EMPTY_REMARKS: SlideRemark[] = [];
let state: State = { deck: null, bySlide: new Map(), remarks: new Map(), personas: [] };
const listeners = new Set<() => void>();
function setMarks(m: CheckMarks | null) {
  const remarks = new Map<number, SlideRemark[]>();
  const who = new Map<string, RemarkPersona>();
  for (const r of (m && m.remarks) || []) {
    const l = remarks.get(r.slide);
    if (l) l.push(r); else remarks.set(r.slide, [r]);
    const k = `${r.check}|${r.persona.toLowerCase()}`;
    const p = who.get(k);
    if (p) p.count++;
    else who.set(k, { check: r.check, persona: r.persona, color: r.color, title: r.title, iconPath: r.iconPath, count: 1 });
  }
  const next: State = m
    ? { deck: m.deck, bySlide: new Map(m.marks.map((x) => [x.slide, x])), remarks, personas: [...who.values()] }
    : { deck: null, bySlide: new Map(), remarks: new Map(), personas: [] };
  // nothing to tell when nothing is marked before and after
  if (!state.bySlide.size && !next.bySlide.size && !state.remarks.size && !next.remarks.size && state.deck === next.deck) return;
  state = next;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => state;

/** The mark of one slide (MCP numbering: index + 1) of `deck`, or null. */
export function useCheckMark(deck: string | null, slide: number): CheckMark | null {
  const s = useSyncExternalStore(subscribe, snapshot);
  return deck && s.deck === deck ? s.bySlide.get(slide) || null : null;
}

/** The personas' remarks on one slide (MCP numbering) of `deck`. */
export function useSlideRemarks(deck: string | null, slide: number): SlideRemark[] {
  const s = useSyncExternalStore(subscribe, snapshot);
  return deck && s.deck === deck ? s.remarks.get(slide) || EMPTY_REMARKS : EMPTY_REMARKS;
}

/** The personas that have remarks on `deck` (newest checks), with how many. */
export function useRemarkPersonas(deck: string | null): RemarkPersona[] {
  const s = useSyncExternalStore(subscribe, snapshot);
  return deck && s.deck === deck ? s.personas : [];
}

/**
 * Loads the marks of the previewed deck: when the deck changes, when an `.ai.json` is
 * written (a check recorded), and — only for a deck that HAS a check — when it is parsed
 * again (a slide moved keeps its mark). A deck without checks costs one read.
 */
export function useCheckMarksLoader(deck: string | null, deckText: (() => string | null) | undefined, slides: unknown, chain: string[]): void {
  const version = useAiChangeVersion(/\.ai\.json$/);
  const [hasRun, setHasRun] = useState<string | null>(null);
  const chainKey = chain.join('\n');
  const parsed = hasRun && hasRun === deck ? slides : null;
  useEffect(() => {
    if (!deck) { setMarks(null); return undefined; }
    let live = true;
    const t = window.setTimeout(() => {
      apiClient.aiCompute<CheckMarks>({ area: 'checks', op: 'marks', deck, text: deckText?.() ?? undefined, dirs: chainKey ? chainKey.split('\n') : [] })
        .then((m) => { if (!live) return; setMarks(m); setHasRun(m.run || m.presenterRun ? deck : null); })
        .catch(() => { if (live) setMarks(null); });
    }, 600);
    return () => { live = false; window.clearTimeout(t); };
  }, [deck, deckText, chainKey, version, parsed]);
}

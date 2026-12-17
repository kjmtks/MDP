import { useSyncExternalStore } from 'react';

// What is pinned on the previewed slide (per computer; everything shown by default): the
// person's own comments, the AI review's findings, the audience personas' remarks and the
// presenter's — each on or off, and a persona hidden on its own (`hidden`: "check|name").
// The switches are in the preview's AI menu ("On the slide"); the Review panel's pin
// button turns the review's two together. A card clicked in the Review panel still
// flashes its place with the pins off. The preview only — never the slideshow or exports.
export interface SlideLayer { mine: boolean; ai: boolean; audience: boolean; presenter: boolean; hidden: string[] }

const KEY = 'mdp.preview.slideLayer';
const OLD_KEY = 'mdp.preview.reviewPins';   // before 2026-12-17: the review's pins on / off
const ALL_ON: SlideLayer = { mine: true, ai: true, audience: true, presenter: true, hidden: [] };

function read(): SlideLayer {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw) as Partial<SlideLayer>;
      return {
        mine: o.mine !== false, ai: o.ai !== false, audience: o.audience !== false, presenter: o.presenter !== false,
        hidden: Array.isArray(o.hidden) ? o.hidden.filter((x): x is string => typeof x === 'string') : [],
      };
    }
    if (localStorage.getItem(OLD_KEY) === '0') return { ...ALL_ON, mine: false, ai: false };
  } catch { /* the defaults */ }
  return ALL_ON;
}
let layer: SlideLayer = read();
let reviewOn = layer.mine || layer.ai;
const listeners = new Set<() => void>();
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export const personaKey = (check: string, persona: string) => `${check}|${persona.toLowerCase()}`;

export function slideLayer(): SlideLayer { return layer; }
export function setSlideLayer(patch: Partial<SlideLayer>) {
  const next = { ...layer, ...patch };
  if (next.mine === layer.mine && next.ai === layer.ai && next.audience === layer.audience && next.presenter === layer.presenter
    && next.hidden.join('\n') === layer.hidden.join('\n')) return;
  layer = next;
  reviewOn = layer.mine || layer.ai;
  try { localStorage.setItem(KEY, JSON.stringify(layer)); } catch { /* not remembered */ }
  listeners.forEach((l) => l());
}
/** One persona's remarks shown or hidden (the others as they are). */
export function setPersonaShown(check: string, persona: string, shown: boolean) {
  const k = personaKey(check, persona);
  const hidden = layer.hidden.filter((x) => x !== k);
  setSlideLayer({ hidden: shown ? hidden : [...hidden, k] });
}
export function useSlideLayer(): SlideLayer { return useSyncExternalStore(subscribe, slideLayer); }

// The review's pins as one switch (the Review panel's button)
export function reviewPinsShown(): boolean { return reviewOn; }
export function setReviewPinsShown(v: boolean) { setSlideLayer({ mine: v, ai: v }); }
export function useReviewPins(): boolean { return useSyncExternalStore(subscribe, reviewPinsShown); }

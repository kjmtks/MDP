// The Strategy editor's changes of a definition (pure; each returns a new definition).
// Whether the result is a valid strategy is NOT decided here: the panel sends every draft
// to the service's op 'check' (app/strategy.cjs normalizeDef + validate), the one place
// that knows the rules.
import type { StepType, StrategyDef, StrategyStep } from './strategyTypes';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const REFS = ['next', 'then', 'else', 'onLimit'] as const;

/** A step without `next` goes on to the step listed after it (app/strategy.cjs nextOf).
 *  Before the person changes the graph, every such arrow is written out — a step added,
 *  removed or moved in the list must not change where another one goes. */
export function materialize(def: StrategyDef): StrategyDef {
  const d = clone(def);
  d.steps.forEach((s, i) => {
    if (s.type === 'branch' || s.type === 'done' || s.next) return;
    const after = d.steps[i + 1];
    if (after) s.next = after.id;
  });
  return d;
}

/** A free id for a new step of `type` (aud, aud2, …). */
export function freeId(def: StrategyDef, type: string): string {
  const base = ({ knowledge: 'kg', knowledgeCheck: 'kc', story: 'story', storyCheck: 'stc', generate: 'gen', slideCheck: 'slc', audienceCheck: 'aud', presenterCheck: 'pres', review: 'review', deckCheck: 'deck', ask: 'ask', branch: 'if', done: 'done' } as Record<string, string>)[type] || 'step';
  const taken = new Set(def.steps.map((s) => s.id.toLowerCase()));
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) if (!taken.has(`${base}${k}`)) return `${base}${k}`;
}

/** A new step. `from` = the arrow that leads to it (the step and which of its arrows:
 *  next / then / else); the step that arrow pointed at before becomes the new step's
 *  next, so a step dropped on an arrow's way is spliced in. */
export function addStep(def: StrategyDef, type: StepType, from?: { id: string; handle: 'next' | 'then' | 'else' }): { def: StrategyDef; id: string } {
  const d = materialize(def);
  const id = freeId(d, type);
  const step: StrategyStep = { id, type };
  if (type === 'branch') step.if = { metric: 'audience.weightedMet', op: '>=', value: 0.8 };
  let at = d.steps.length;
  // before a final `done`, so the list reads in order
  const doneIdx = d.steps.findIndex((s) => s.type === 'done');
  if (doneIdx >= 0 && doneIdx === d.steps.length - 1) at = doneIdx;
  if (from) {
    const src = d.steps.find((s) => s.id === from.id);
    if (src) {
      const old = from.handle === 'next' ? src.next : from.handle === 'then' ? src.then : src.else;
      if (old && type !== 'done') {
        if (type === 'branch') step.then = old; else step.next = old;
      }
      if (from.handle === 'next') src.next = id; else if (from.handle === 'then') src.then = id; else src.else = id;
      at = d.steps.indexOf(src) + 1;
    }
  }
  d.steps.splice(at, 0, step);
  return { def: d, id };
}

/** An arrow from one step to another: a branch's first free side (then, else), else its
 *  `handle`; any other step's next. */
export function connect(def: StrategyDef, from: string, to: string, handle?: 'next' | 'then' | 'else'): StrategyDef {
  const d = materialize(def);
  const src = d.steps.find((s) => s.id === from);
  if (!src || from === to || src.type === 'done') return def;
  if (src.type === 'branch') {
    const side = handle === 'then' || handle === 'else' ? handle : !src.then ? 'then' : 'else';
    src[side] = to;
  } else src.next = to;
  return d;
}

/** A step taken out: every arrow to it goes on to where it went (a branch's then), or
 *  is dropped. */
export function removeStep(def: StrategyDef, id: string): StrategyDef {
  const d = materialize(def);
  const gone = d.steps.find((s) => s.id === id);
  if (!gone) return def;
  const onward = gone.type === 'branch' ? gone.then : gone.next;
  d.steps = d.steps.filter((s) => s.id !== id);
  for (const s of d.steps) {
    for (const k of REFS) {
      if (s[k] !== id) continue;
      if (onward && onward !== s.id) s[k] = onward; else delete s[k];
    }
  }
  return d;
}

/** A step renamed: every arrow to it follows. */
export function renameStep(def: StrategyDef, id: string, to: string): StrategyDef {
  const d = clone(def);
  const s0 = d.steps.find((s) => s.id === id);
  if (!s0 || !to || d.steps.some((s) => s.id === to)) return def;
  s0.id = to;
  for (const s of d.steps) for (const k of REFS) if (s[k] === id) s[k] = to;
  return d;
}

/** Another kind of step, keeping its id, label and note: a branch takes the step's next
 *  as its `then`; a branch made a step keeps its `then` as the next. */
export function setType(def: StrategyDef, id: string, type: StepType): StrategyDef {
  const d = materialize(def);
  const s = d.steps.find((x) => x.id === id);
  if (!s || s.type === type) return def;
  const was = s.type;
  s.type = type;
  if (type === 'branch') {
    if (s.next) s.then = s.next;
    delete s.next;
    if (!s.if) s.if = { metric: 'audience.weightedMet', op: '>=', value: 0.8 };
  } else if (was === 'branch') {
    if (s.then) s.next = s.then;
    for (const k of ['if', 'then', 'else', 'maxLoops', 'onLimit']) delete s[k];
  }
  if (type === 'done') delete s.next;
  if (type !== 'knowledge' && type !== 'story' && type !== 'generate') delete s.use;
  if (type !== 'audienceCheck' && type !== 'presenterCheck') delete s.personas;
  if (!['storyCheck', 'slideCheck', 'audienceCheck', 'presenterCheck'].includes(type)) delete s.onlyChanged;
  if (type !== 'ask') delete s.question;
  return d;
}

/** One field of a step set (undefined / '' = taken out). */
export function setField(def: StrategyDef, id: string, key: string, value: unknown): StrategyDef {
  const d = clone(def);
  const s = d.steps.find((x) => x.id === id);
  if (!s) return def;
  if (value === undefined || value === '' || (Array.isArray(value) && key === 'personas' && !value.length)) delete s[key];
  else s[key] = value as never;
  return d;
}

/** Move a step up or down in the list (the order the file lists them; where a step
 *  without `next` goes depends on it, so the arrows are written out first). */
export function moveStep(def: StrategyDef, id: string, dir: -1 | 1): StrategyDef {
  const d = materialize(def);
  const i = d.steps.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= d.steps.length) return def;
  [d.steps[i], d.steps[j]] = [d.steps[j], d.steps[i]];
  return d;
}

/** A blank strategy for "New". */
export function blankStrategy(title: string): StrategyDef {
  return {
    version: 1,
    title,
    steps: [
      { id: 'story', type: 'story', next: 'gen' },
      { id: 'gen', type: 'generate', next: 'aud' },
      { id: 'aud', type: 'audienceCheck', next: 'done' },
      { id: 'done', type: 'done' },
    ],
  };
}

/** The path a run took: each step it entered, in order, to the one it is at now (for
 *  the monitor's arrows: `from\u0001to` → how often). */
export function takenArrows(history: { kind: string; step?: string; to?: string }[], current?: string | null): Map<string, number> {
  const seq: string[] = [];
  for (const h of history) {
    if (h.kind === 'step' && h.step) seq.push(h.step);
    else if (h.kind === 'branch' && h.step) { seq.push(h.step); if (h.to) seq.push(h.to); }
    else if (h.kind === 'end' && h.step) seq.push(h.step);
  }
  if (current) seq.push(current);
  const out = new Map<string, number>();
  for (let i = 1; i < seq.length; i++) {
    if (seq[i - 1] === seq[i]) continue;
    const k = `${seq[i - 1]}\u0001${seq[i]}`;
    out.set(k, (out.get(k) || 0) + 1);
  }
  return out;
}

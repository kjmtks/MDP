// The words the Story panel shows for what app/story.cjs computed: the analysis's
// findings in the UI's language (their `text` is English for the AI), a step's name,
// a slide's place.
import { t, tc, N_ } from '../../../i18n';
import type { DeckTag, KgColor, KgHead, KgLine, KgShape, PlanDepth, StoryFinding, StoryPlan, StorySlide, StoryView, TagKind } from './storyTypes';

const P = (f: StoryFinding, k: string) => String(f.params?.[k] ?? '');
/** Where a reference is ("step 3", "branch 外れ値", "the story sheet" — the analysis's English,
 *  comma-separated) in the UI's words. */
const W = (f: StoryFinding) => P(f, 'where').split(/,\s*(?=step \d|branch |the story sheet)/).map((w) => {
  const s = /^step (\d+)$/.exec(w);
  if (s) return t('step {n}', { n: s[1] });
  const b = /^branch (.+)$/.exec(w);
  if (b) return t('branch {name}', { name: b[1] });
  return w === 'the story sheet' ? t('the story sheet') : w;
}).join(tc('list separator', ', '));
/** The graph a finding of a graph's own analysis is about, by its file name. */
const G = (f: StoryFinding) => { const g = P(f, 'graph'); return g.split('/').pop() || g; };

/** A finding as the person reads it — its params in the UI's sentence (the AI gets
 *  `text`, English). An unknown code keeps its English text. */
/** Why a graph cannot be changed here, in the UI's words (the service gives it in English, as it
 *  gives it to an AI): a git link's own reason is reworded, anything else is shown as given. */
export function readOnlyWhy(why: string): string {
  const m = /^a read-only link to (.+)$/.exec(why);
  return m ? t('a read-only link to {where}', { where: m[1] }) : why;
}

/** Why MDP keeps no knowledge check for a graph (app/mdplink.cjs kgChecksPlace), in the UI's words. */
export function noChecksWhy(why: string): string {
  return /^the workspace itself is in that git working copy/.test(why)
    ? t('the workspace itself is in that git working copy, so every place MDP could keep them would go into its history')
    : why;
}

export function findingText(f: StoryFinding): string {
  switch (f.code) {
    case 'kg-unreadable': return t('The knowledge graph {path} cannot be read: {error}', { path: P(f, 'path'), error: P(f, 'error') });
    case 'misplaced': return Number(f.params?.slide) === 0
      ? t('@{directive} belongs on a slide, not on the meta page — ignored', { directive: P(f, 'directive') })
      : t('@{directive} belongs on the meta page (it is on slide {slide}) — ignored', { directive: P(f, 'directive'), slide: P(f, 'slide') });
    case 'beats-old': return t('{count} @beat mark(s): the story\'s old form, read here as steps — "Convert to steps" rewrites it (one @step per node; the beats\' fields go into the story sheet)', { count: P(f, 'count') });
    case 'step-several': return t('The @step on slide {slide} names {count} nodes — one @step per node (read here as steps {steps})', { slide: P(f, 'slide'), count: P(f, 'count'), steps: P(f, 'steps') });
    case 'step-empty': return t('An @step on slide {slide} names no node — ignored', { slide: P(f, 'slide') });
    case 'step-fields': return t('Steps {steps} hold lines nothing reads ({labels}): a step names its node only — the audience\'s question, the takeaway and the like go into the story sheet or the script', { steps: P(f, 'steps'), labels: P(f, 'labels') });
    case 'branch-dup-id': return t('Two branches are called {{id}}', { id: P(f, 'id') });
    case 'ref-malformed': return t('"{entry}" ({where}) is no #id — an id is letters, digits, _ . - only', { entry: P(f, 'entry'), where: W(f) });
    case 'ref-no-kg': return t('#ids are used, but the deck names no knowledge graph — attach one in the overview (@knowledge on the meta page)');
    case 'ref-unknown': return t('#{ref} ({where}) is in no knowledge graph the deck names', { ref: P(f, 'ref'), where: W(f) });
    case 'ref-ambiguous': return t('#{ref} is in several graphs ({paths}) — the first is used', { ref: P(f, 'ref'), paths: P(f, 'paths') });
    case 'ref-renamed': return t('#{ref} ({where}) is called #{now} in its graph now — the old id still finds it; ✎ on the chip writes the new one', { ref: P(f, 'ref'), where: W(f), now: P(f, 'now') });
    case 'goal-branch-only': return t('The goal {goal} is reached only off the route (a branch or a side path) — the audience following the route never gets there', { goal: P(f, 'goal') });
    case 'goal-unvisited': return t('The route never reaches the goal {goal}', { goal: P(f, 'goal') });
    case 'step-repeat': return t('Steps {steps} both visit {node} one after the other — one step is enough', { steps: P(f, 'steps'), node: P(f, 'node') });
    case 'step-long': return t('Step {step} ({node}) runs over {count} slides — more than one node\'s worth?', { step: P(f, 'step'), node: P(f, 'node'), count: P(f, 'count') });
    case 'step-skeleton': return t('No slide made yet for steps {steps}', { steps: P(f, 'steps') });
    case 'before-first-step': return t('{pages}: before the first step — on no step of the route', { pages: P(f, 'pages') });
    case 'branch-from-unknown': return t('The branch {branch} goes off from "{from}", which no step visits', { branch: P(f, 'branch'), from: P(f, 'from') });
    case 'tag-malformed': return t('A @tag line cannot be read: "{line}" — write <!-- @tag KIND: #id, … --> (KIND: goal, include, review, known, or a word of the deck\'s own with its meaning in brackets)', { line: P(f, 'line') });
    case 'tag-dup': return t('{node} is tagged {tag} twice — once is enough', { node: P(f, 'node'), tag: P(f, 'tag') });
    case 'tag-conflict': return t('{node} is tagged {tags} — taught here, reviewed briefly and assumed known exclude one another: keep one', { node: P(f, 'node'), tags: P(f, 'tags') });
    case 'tag-unvisited': return t('{count} node(s) tagged {tag} on no step of the route ({nodes}) — add a step, or change the tag', { count: P(f, 'count'), tag: P(f, 'tag'), nodes: P(f, 'nodes') });
    case 'known-visited': return t('{node} is tagged known (assumed known), yet step(s) {steps} visit it — review, then?', { node: P(f, 'node'), steps: P(f, 'steps') });
    case 'known-untaught': return t('{count} node(s) tagged known ({nodes}) are covered by none of the {decks} deck(s) before this one — known from elsewhere (say where in its note), or review?', { count: P(f, 'count'), nodes: P(f, 'nodes'), decks: P(f, 'decks') });
    case 'taught-before': return t('{count} node(s) taught here were taught in a deck before this one already: {nodes} — review, or taught again on purpose?', { count: P(f, 'count'), nodes: P(f, 'nodes') });
    case 'route-off-steps': return t('The deck\'s plan says it has no route (no route), yet {count} step(s) are written — take "no route" out of the meta page\'s @plan, or the steps', { count: P(f, 'count') });
    case 'plan-dup': return Number(f.params?.slide) === 0
      ? t('The meta page has two @plan lines — the first is used')
      : t('A second @plan for step {step} (slide {slide}) — the first is used', { step: P(f, 'step'), slide: P(f, 'slide') });
    case 'plan-misplaced': return t('The @plan on slide {slide} belongs to no step — a step\'s plan goes right after its @step', { slide: P(f, 'slide') });
    case 'plan-slides-differ': return Number(f.params?.now) < Number(f.params?.planned)
      ? t('Step {step} ({node}): {planned} slide(s) planned, {now} now — "Prepare the slides the plan asks for" adds the empty ones still missing', { step: P(f, 'step'), node: P(f, 'node'), planned: P(f, 'planned'), now: P(f, 'now') })
      : t('Step {step} ({node}): {planned} slide(s) planned, {now} now', { step: P(f, 'step'), node: P(f, 'node'), planned: P(f, 'planned'), now: P(f, 'now') });
    case 'plan-over-budget': return t('The steps\' plans add up to {planned} min, over the deck\'s {budget} min', { planned: P(f, 'planned'), budget: P(f, 'budget') });
    default:
      // a local graph MDP writes, laid out the older way: MDP lays it out at its next write
      if (f.code === 'kg-layout' && f.params?.msg == null) {
        return P(f, 'details')
          ? t('{graph}: not in the current layout ({details}) — MDP lays the file out so the next time it writes it', { graph: G(f), details: P(f, 'details') })
          : t('{graph}: not in the current layout — MDP lays the file out so the next time it writes it', { graph: G(f) });
      }
      // a graph's own check (app/kgFormat.cjs check — the portal's): its words as the portal writes
      // them; a kind found more than three times comes once with the count
      if (f.code.startsWith('kg-') && f.params?.msg != null) {
        const n = Number(f.params?.count) || 0;
        return n > 1 ? `${G(f)}: ${P(f, 'msg')}${t(' ({n} more)', { n: n - 1 })}` : `${G(f)}: ${P(f, 'msg')}`;
      }
      return f.text;
  }
}

/** A relation's look and a node's origin in the UI's words (the file keeps the format's words). */
export const LINE_NAMES: Record<KgLine, string> = { solid: N_('solid line'), dashed: N_('dashed line'), dotted: N_('dotted line'), thick: N_('thick line') };
export const HEAD_NAMES: Record<KgHead, string> = { end: N_('head at the end'), both: N_('heads at both ends'), none: N_('no head') };
export const ORIGIN_NAMES: Record<string, string> = { '既存': N_('known in the field (既存)'), '独自': N_('our own (独自)') };
/** A node's look in the UI's words (the format's `style`). */
export const SHAPE_NAMES: Record<KgShape, string> = { box: N_('box'), round: N_('round box'), ellipse: N_('ellipse'), hexagon: N_('hexagon') };
export const COLOR_NAMES: Record<KgColor, string> = {
  red: N_('red'), orange: N_('orange'), yellow: N_('yellow'), green: N_('green'), teal: N_('teal'), blue: N_('blue'), purple: N_('purple'), pink: N_('pink'), gray: N_('gray'),
};

/** The relation names to offer for a relation of graph `kg`: its own names, most used
 *  first, each with the arrow it most often has — then the other graphs' names
 *  (≡ app/kgFormat.cjs relationStats / suggestRelations). */
export function relationSuggestions(view: StoryView, kg: string): { name: string; count: number; line: KgLine; head: KgHead; other?: boolean }[] {
  const stats = (keep: (e: { kg: string }) => boolean) => {
    const by = new Map<string, { name: string; count: number; arrows: Map<string, number> }>();
    for (const e of view.map.edges) {
      if (e.type !== 'kg' || !keep(e) || !e.relation) continue;
      if (!by.has(e.relation)) by.set(e.relation, { name: e.relation, count: 0, arrows: new Map() });
      const st = by.get(e.relation)!;
      st.count += 1;
      const a = `${e.line || 'solid'} ${e.head || 'end'}`;
      st.arrows.set(a, (st.arrows.get(a) || 0) + 1);
    }
    return [...by.values()].sort((x, y) => y.count - x.count).map((st) => {
      let best = 'solid end';
      let most = -1;
      for (const [a, c] of st.arrows) if (c > most) { best = a; most = c; }
      const [line, head] = best.split(' ') as [KgLine, KgHead];
      return { name: st.name, count: st.count, line, head };
    });
  };
  const own = stats((e) => e.kg === kg);
  const got = new Set(own.map((x) => x.name));
  const others = stats((e) => e.kg !== kg).filter((x) => !got.has(x.name)).map((x) => ({ ...x, other: true }));
  return [...own, ...others].slice(0, 40);
}

/** The kinds offered as quick choices for a node (a kind is free words). */
export const QUICK_NODE_KINDS: Record<'ja' | 'en', string[]> = {
  ja: ['概念', '定義', '定理', '手法', '例', '問い'],
  en: ['concept', 'definition', 'theorem', 'method', 'example', 'question'],
};

/** The old beats' fields (kept in the story sheet by the conversion) and the aspects named
 *  after them, in the UI. */
export const FIELD_NAMES: Record<string, string> = {
  question: N_('Question'),
  device: N_('Device'),
  insight: N_('Takeaway'),
  link: N_('Leads to'),
  time: N_('Time'),
};

/** "3. 標準誤差" — a step by its number and its node's name. */
export const stepName = (s: { n: number; entry: { label: string; raw?: string } }) => `${s.n}. ${s.entry.label || s.entry.raw || t('(no node)')}`;

/** "p.3" / "cover" / "s7" (a hidden slide) for a slide number (1-based). */
export function pageLabel(view: StoryView, slide: number): string {
  const f: StorySlide | undefined = view.slides[slide - 1];
  if (!f) return `s${slide}`;
  if (f.cover) return t('cover');
  if (f.hidden || f.page == null) return `s${slide}`;
  return `p.${f.page}`;
}

/** "p.3–5" for a run of slides. */
export function pagesLabel(view: StoryView, slides: number[]): string {
  if (!slides.length) return '';
  const a = pageLabel(view, slides[0]);
  if (slides.length === 1) return a;
  const b = pageLabel(view, slides[slides.length - 1]);
  if (a.startsWith('p.') && b.startsWith('p.')) return `${a}–${b.slice(2)}`;
  return `${a}–${b}`;
}

/** An entry as written in the deck: `#id` for a graph's node, else the deck's own words. */
export const entryRaw = (key: string) => (key.startsWith('local:') ? key.slice(6) : key);

/** A side path typed as `#a → #b（label）` / `a -> b (label)`: its entries and label. */
export function parseSidePath(s: string): { path: string[]; label: string } | null {
  let v = s.trim();
  let label = '';
  const m = /[（(]([^（）()]*)[）)]\s*$/.exec(v);
  if (m) { label = m[1].trim(); v = v.slice(0, m.index).trim(); }
  const path = v.split(/\s*(?:→|->|⇒|=>)\s*/).map((x) => x.trim()).filter(Boolean);
  return path.length ? { path, label } : null;
}

/** ① A knowledge check's finding: its kind and weight in the UI's words. */
export const KG_KIND_NAMES: Record<string, string> = {
  content: N_('content'),
  missing: N_('missing knowledge'),
  relation: N_('a link'),
  granularity: N_('granularity'),
  duplicate: N_('a twin'),
  source: N_('sources'),
  notation: N_('notation'),
  other: N_('other'),
};
export const SEVERITY_NAMES: Record<string, string> = { major: N_('major'), minor: N_('minor'), nit: N_('nit') };

/** What an issue (② the story check) or a missing part (③ the slide check) is about —
 *  written "aspect: words" — in the UI's words. */
const ASPECT_NAMES: Record<string, string> = {
  chain: N_('chain'),
  prerequisite: N_('prerequisites'),
  side: N_('side paths and branches'),
  transition: N_('the way from the step before'),
  question: FIELD_NAMES.question,
  knowledge: N_('knowledge'),
  device: FIELD_NAMES.device,
  insight: FIELD_NAMES.insight,
  link: FIELD_NAMES.link,
  order: N_('order'),
  time: FIELD_NAMES.time,
  slides: N_('Slides'),
  goal: N_('goal'),
  assumed: N_('assumed known'),
  conclusion: N_('the conclusion said first'),
  punchline: N_('the deeper point'),
  scene: N_('the opening scene'),
  // the tag check
  audience: N_('audience'),
  earlier: N_('the lectures before'),
  scope: N_('scope'),
  kind: N_('kind'),
  // the plan check
  depth: N_('care'),
  extras: N_('additions'),
  plan: N_('the plan'),
};
export function aspectText(s: string): string {
  const i = s.indexOf(':');
  const key = (i > 0 ? s.slice(0, i) : s).trim();
  const rest = i > 0 ? s.slice(i + 1).trim() : '';
  const word = ASPECT_NAMES[key.toLowerCase()] ? t(ASPECT_NAMES[key.toLowerCase()]) : key;
  const name = word.charAt(0).toUpperCase() + word.slice(1);
  return rest ? `${name}: ${rest}` : name;
}

// ---- the deck's tags and its plan -------------------------------------------------------------

/** A built-in kind of tag in the UI's words (a deck writes them in its own language: ゴール,
 *  含める, おさらい, 既知 — or goal, include, review, known). A context of their own: "Review" is
 *  also the panel's name (レビュー). */
export const tagKindName = (b: TagKind): string => (b === 'goal' ? tc('tag kind', 'Goal') : b === 'include' ? tc('tag kind', 'Include') : b === 'review' ? tc('tag kind', 'Review') : tc('tag kind', 'Known'));
export const TAG_KIND_MEANINGS: Record<TagKind, string> = {
  goal: N_('where the talk arrives — taught with care'),
  include: N_('taught in this deck'),
  review: N_('known already, reviewed briefly'),
  known: N_('assumed known — kept in mind, not explained'),
};
/** A kind's mark — the map draws a ring for the first three (double, solid, dashed); a known node gets no ring. */
export const TAG_MARK: Record<TagKind, string> = { goal: '◎', include: '○', review: '↺', known: '✓' };
/** A tag (or a kind) as the UI shows it: a built-in kind in the UI's words, the deck's own kind as written. */
export const tagLabel = (tg: { builtin: TagKind | null; name: string }) => (tg.builtin ? tagKindName(tg.builtin) : tg.name);
/** A tag on a node in a few words: its kind and its note. */
export const tagText = (tg: DeckTag) => `${tagLabel(tg)}${tg.note ? `（${tg.note}）` : ''}`;

/** How carefully a node is explained (a step's plan) in the UI's words; the dots show it at a glance. */
export const DEPTH_NAMES: Record<PlanDepth, string> = { light: N_('light'), normal: N_('normal'), careful: N_('careful') };
export const DEPTH_DOTS: Record<PlanDepth, string> = { light: '●○○', normal: '●●○', careful: '●●●' };
/** What a deck before this one did with a node (view.earlier): the UI's words. */
const EARLIER_HOW: Record<string, string> = {
  step: N_('on its route'), side: N_('on a side path'), branch: N_('in a branch'),
  goal: N_('as a goal'), include: N_('taught'), review: N_('reviewed'), known: N_('assumed known'),
};
export const earlierHowText = (how: string[]) => how.map((h) => (EARLIER_HOW[h] ? t(EARLIER_HOW[h]) : h)).join(tc('list separator', ', '));
const num = (n: number) => String(Math.round(n * 10) / 10);
/** A plan in a few words: "careful · 3 slides · 8 min · Exercise". */
export function planText(p: StoryPlan | null | undefined): string {
  if (!p) return '';
  return [
    p.depth ? t(DEPTH_NAMES[p.depth]) : '',
    p.slides != null ? (p.slides === 1 ? t('1 slide') : t('{n} slides', { n: p.slides })) : '',
    p.minutes != null ? t('{n} min', { n: num(p.minutes) }) : '',
    ...p.extras.map((x) => `${x.label || x.text}${x.minutes != null ? ` ${t('{n} min', { n: num(x.minutes) })}` : ''}`),
  ].filter(Boolean).join(' · ');
}
export const PLAN_VERDICT_MARK: Record<string, string> = { fits: '✓', more: '↑', less: '↓', rethink: '✗' };
export const PLAN_VERDICT_NAMES: Record<string, string> = {
  fits: N_('the plan fits'), more: N_('more is needed (more care, slides or time)'), less: N_('less is enough'), rethink: N_('the plan should be rethought'),
};
export const BUDGET_VERDICT_NAMES: Record<string, string> = { fits: N_('the plan fits the time'), over: N_('the plan is over the time'), under: N_('the plan leaves time over') };
export const TAG_VERDICT_MARK: Record<string, string> = { right: '✓', doubtful: '?', wrong: '✗' };
export const TAG_VERDICT_NAMES: Record<string, string> = { right: N_('the tag is right'), doubtful: N_('the tag may hold — make sure'), wrong: N_('the tag is wrong') };

/** "12/20 14:05" for a check's time. */
export const whenText = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

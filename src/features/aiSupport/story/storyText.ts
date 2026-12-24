// The words the Story panel shows for what app/story.cjs computed: the analysis's
// findings in the UI's language (their `text` is English for the AI), a beat's name,
// a slide's place.
import { t, N_ } from '../../../i18n';
import type { KgColor, KgHead, KgLine, KgShape, StoryFinding, StorySlide, StoryView } from './storyTypes';

const P = (f: StoryFinding, k: string) => String(f.params?.[k] ?? '');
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
    case 'beat-dup-id': return t('Two beats are called {{id}}', { id: P(f, 'id') });
    case 'ref-malformed': return t('"{entry}" ({where}) is no #id — an id is letters, digits, _ . - only', { entry: P(f, 'entry'), where: P(f, 'where') });
    case 'ref-no-kg': return t('#ids are used, but the deck names no knowledge graph — attach one in the overview (@knowledge on the meta page)');
    case 'ref-unknown': return t('#{ref} ({where}) is in no knowledge graph the deck names', { ref: P(f, 'ref'), where: P(f, 'where') });
    case 'ref-ambiguous': return t('#{ref} is in several graphs ({paths}) — the first is used', { ref: P(f, 'ref'), paths: P(f, 'paths') });
    case 'ref-renamed': return t('#{ref} ({where}) is called #{now} in its graph now — the old id still finds it; ✎ on the chip writes the new one', { ref: P(f, 'ref'), where: P(f, 'where'), now: P(f, 'now') });
    case 'goal-branch-only': return t('The goal {goal} is reached only off the route (a branch) — the audience following the route never gets there', { goal: P(f, 'goal') });
    case 'goal-unvisited': return t('The route never reaches the goal {goal}', { goal: P(f, 'goal') });
    case 'flat': return t('{count} beats in a row without the audience\'s question (beats {beats}) — what does the audience want to know there?', { count: P(f, 'count'), beats: P(f, 'beats') });
    case 'no-question': return t('No audience question (問い) on beats {beats}', { beats: P(f, 'beats') });
    case 'no-insight': return t('No insight (腹落ち) on beats {beats}', { beats: P(f, 'beats') });
    case 'no-link': return t('No link to the next beat (つなぎ) on beats {beats}', { beats: P(f, 'beats') });
    case 'beat-long': return t('Beat {beat} runs over {count} slides — one beat for several points?', { beat: P(f, 'beat'), count: P(f, 'count') });
    case 'beat-skeleton': return t('No slide made yet for beats {beats}', { beats: P(f, 'beats') });
    case 'before-first-beat': return t('{pages}: before the first beat — in no beat', { pages: P(f, 'pages') });
    case 'branch-from-unknown': return t('The branch {branch} goes off from "{from}", which is no beat', { branch: P(f, 'branch'), from: P(f, 'from') });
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

/** The kinds offered as quick choices (a kind is free words). */
export const QUICK_KINDS: Record<'ja' | 'en', string[]> = {
  ja: ['問い', '主張', '説明', '例', '定義', '結論', '補足'],
  en: ['question', 'claim', 'explanation', 'example', 'definition', 'conclusion', 'aside'],
};
export const QUICK_NODE_KINDS: Record<'ja' | 'en', string[]> = {
  ja: ['概念', '定義', '定理', '手法', '例', '問い'],
  en: ['concept', 'definition', 'theorem', 'method', 'example', 'question'],
};

/** The beat fields' names in the UI. */
export const FIELD_NAMES: Record<string, string> = {
  question: N_('Question'),
  device: N_('Device'),
  insight: N_('Takeaway'),
  link: N_('Leads to'),
  time: N_('Time'),
};

export const beatName = (b: { n: number; title: string }) => `${b.n}. ${b.title || t('(untitled)')}`;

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
};
export function aspectText(s: string): string {
  const i = s.indexOf(':');
  const key = (i > 0 ? s.slice(0, i) : s).trim();
  const rest = i > 0 ? s.slice(i + 1).trim() : '';
  const word = ASPECT_NAMES[key.toLowerCase()] ? t(ASPECT_NAMES[key.toLowerCase()]) : key;
  const name = word.charAt(0).toUpperCase() + word.slice(1);
  return rest ? `${name}: ${rest}` : name;
}

/** "12/20 14:05" for a check's time. */
export const whenText = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

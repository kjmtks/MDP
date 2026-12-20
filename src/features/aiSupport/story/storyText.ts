// The words the Story panel shows for what app/story.cjs computed: the analysis's
// findings in the UI's language (their `text` is English for the AI), a beat's name,
// a slide's place.
import { t, N_ } from '../../../i18n';
import type { StoryFinding, StorySlide, StoryView } from './storyTypes';

const P = (f: StoryFinding, k: string) => String(f.params?.[k] ?? '');
/** The graph a finding of a graph's own analysis is about, by its file name. */
const G = (f: StoryFinding) => { const g = P(f, 'graph'); return g.split('/').pop() || g; };

/** A finding as the person reads it — its params in the UI's sentence (the AI gets
 *  `text`, English). An unknown code keeps its English text. */
export function findingText(f: StoryFinding): string {
  switch (f.code) {
    case 'kg-unreadable': return t('The knowledge graph {path} cannot be read: {error}', { path: P(f, 'path'), error: P(f, 'error') });
    // the graphs' own analysis (app/knowledge.cjs analyzeKnowledge)
    case 'kg-edge-dangling': return t('{graph}: the link {source} → {target} names no node "{missing}"', { graph: G(f), source: P(f, 'source'), target: P(f, 'target'), missing: P(f, 'missing') });
    case 'kg-prereq-cycle': return t('{graph}: the prerequisites go round — {nodes}; something must come first', { graph: G(f), nodes: P(f, 'nodes') });
    case 'kg-isolated': return t('{graph}: linked to nothing — {nodes}', { graph: G(f), nodes: P(f, 'nodes') });
    case 'kg-no-material': return t('{graph}: no summary or content yet — {nodes}', { graph: G(f), nodes: P(f, 'nodes') });
    case 'kg-same-label': return t('{graph}: two nodes are called "{label}" ({ids})', { graph: G(f), label: P(f, 'label'), ids: P(f, 'ids') });
    case 'misplaced': return Number(f.params?.slide) === 0
      ? t('@{directive} belongs on a slide, not on the meta page — ignored', { directive: P(f, 'directive') })
      : t('@{directive} belongs on the meta page (it is on slide {slide}) — ignored', { directive: P(f, 'directive'), slide: P(f, 'slide') });
    case 'beat-dup-id': return t('Two beats are called {{id}}', { id: P(f, 'id') });
    case 'ref-malformed': return t('"{entry}" ({where}) is no #id — an id is letters, digits, _ . - only', { entry: P(f, 'entry'), where: P(f, 'where') });
    case 'ref-no-kg': return t('#ids are used, but the deck names no knowledge graph — attach one in the overview (@knowledge on the meta page)');
    case 'ref-unknown': return t('#{ref} ({where}) is in no knowledge graph the deck names', { ref: P(f, 'ref'), where: P(f, 'where') });
    case 'ref-ambiguous': return t('#{ref} is in several graphs ({paths}) — the first is used', { ref: P(f, 'ref'), paths: P(f, 'paths') });
    case 'prereq-later': return t('Beat {beat} uses {node} before what it needs, {need} (beat {later})', { beat: P(f, 'beat'), node: P(f, 'node'), need: P(f, 'need'), later: P(f, 'later') });
    case 'prereq-missing': return t('Beat {beat} uses {node}, which needs {need} — the route never visits it and the story sheet does not assume it', { beat: P(f, 'beat'), node: P(f, 'node'), need: P(f, 'need') });
    case 'redisplay': return t('Beat {beat} builds on {node}, last on screen at beat {last} — bring it back here (its name and the line that matters)', { beat: P(f, 'beat'), node: P(f, 'node'), last: P(f, 'last') });
    case 'goal-branch-only': return t('The goal {goal} is reached only off the route (a branch) — the audience following the route never gets there', { goal: P(f, 'goal') });
    case 'goal-unvisited': return t('The route never reaches the goal {goal}', { goal: P(f, 'goal') });
    case 'goal-needs': return t('To reach {goal} the audience needs {nodes} — the route neither visits nor assumes it', { goal: P(f, 'goal'), nodes: P(f, 'nodes') });
    case 'flat': return t('{count} beats in a row without the audience\'s question (beats {beats}) — what does the audience want to know there?', { count: P(f, 'count'), beats: P(f, 'beats') });
    case 'no-question': return t('No audience question (問い) on beats {beats}', { beats: P(f, 'beats') });
    case 'no-insight': return t('No insight (腹落ち) on beats {beats}', { beats: P(f, 'beats') });
    case 'no-link': return t('No link to the next beat (つなぎ) on beats {beats}', { beats: P(f, 'beats') });
    case 'beat-long': return t('Beat {beat} runs over {count} slides — one beat for several points?', { beat: P(f, 'beat'), count: P(f, 'count') });
    case 'beat-skeleton': return t('No slide made yet for beats {beats}', { beats: P(f, 'beats') });
    case 'before-first-beat': return t('{pages}: before the first beat — in no beat', { pages: P(f, 'pages') });
    case 'branch-from-unknown': return t('The branch {branch} goes off from "{from}", which is no beat', { branch: P(f, 'branch'), from: P(f, 'from') });
    default: return f.text;
  }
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

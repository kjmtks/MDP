import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { RangeSetBuilder, StateField, type EditorState } from '@codemirror/state';
import { changeCannotAffectMarkers } from './decoChangeMap';
import { t, tc } from '../../../i18n';

// Collapses the deck's story marks (app/story.cjs) into a pill, like the @note / @script
// pills: a slide's `<!-- @step: #id -->` shows "◆ #id" (a step of the route: one node), an
// old-form `<!-- @beat: title {id} … -->` "◇ title", a `<!-- @branch: … -->` "⑂ title", the
// meta page's `<!-- @story: … -->` sheet "📖 Story sheet", its `<!-- @tag ゴール: #id -->` lines
// "🏷 ゴール: #id" (the deck's tags) and a `<!-- @plan 丁寧，3 枚 -->` "📋 丁寧，3 枚" (a step's
// plan, or on the meta page the deck's time). Click to expand (the caret enters the comment);
// it stays expanded while the caret is inside.
// The marks' places are kept between scans, so a caret move only picks again which one is
// open — no whole-document scan (the note / script pills scan the document on every move).

type Kind = 'step' | 'beat' | 'branch' | 'story' | 'tag' | 'plan';
interface Span { from: number; to: number; kind: Kind; title: string }

const ICON: Record<Kind, string> = { step: '◆', beat: '◇', branch: '⑂', story: '📖', tag: '🏷', plan: '📋' };
const COLOR: Record<Kind, string> = { step: '#e8590c', beat: '#e8590c', branch: '#868e96', story: '#e8590c', tag: '#7e57c2', plan: '#e8590c' };

class StoryWidget extends WidgetType {
  readonly kind: Kind;
  readonly title: string;

  constructor(kind: Kind, title: string) {
    super();
    this.kind = kind;
    this.title = title;
  }

  // the place is read from the DOM when clicked, so a widget moved by an edit is the same widget
  eq(other: StoryWidget) {
    return this.kind === other.kind && this.title === other.title;
  }

  toDOM(view: EditorView) {
    const span = document.createElement('span');
    span.className = `cm-story-collapse cm-story-${this.kind}`;
    const name = this.kind === 'story' ? t('Story sheet')
      : (this.title || (this.kind === 'step' ? t('Step') : this.kind === 'beat' ? t('Beat') : this.kind === 'tag' ? t('Tags') : this.kind === 'plan' ? t('Plan') : tc('story', 'Branch')));
    span.textContent = `${ICON[this.kind]} ${name}`;
    const c = COLOR[this.kind];
    span.style.cursor = 'pointer';
    span.style.display = 'inline-flex';
    span.style.alignItems = 'center';
    span.style.maxWidth = '100%';
    span.style.padding = '2px 8px';
    span.style.margin = '0 4px';
    span.style.borderRadius = '12px';
    span.style.backgroundColor = `color-mix(in srgb, ${c} 14%, transparent)`;
    span.style.color = c;
    span.style.fontSize = '0.85em';
    span.style.fontWeight = 'bold';
    span.style.userSelect = 'none';
    span.style.whiteSpace = 'nowrap';
    span.style.overflow = 'hidden';
    span.style.textOverflow = 'ellipsis';
    span.style.border = `1px ${this.kind === 'branch' ? 'dashed' : 'solid'} color-mix(in srgb, ${c} 40%, transparent)`;
    span.title = this.kind === 'step' ? t('A step of the deck\'s story: the knowledge node the route visits here — click to expand')
      : this.kind === 'beat' ? t('A beat of the deck\'s story (the old form: the Story panel converts it to steps) — click to expand')
        : this.kind === 'branch' ? t('A branch of the deck\'s story (slides off the route) — click to expand')
          : this.kind === 'tag' ? t('The deck\'s tags: what it does with the knowledge nodes — click to expand')
            : this.kind === 'plan' ? t('A plan: how carefully the step is explained, its slides, its minutes, what is added (on the meta page: the deck\'s time) — click to expand')
              : t('The deck\'s story sheet — click to expand');

    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      let at = 0;
      try { at = view.posAtDOM(span); } catch { return; }
      const pos = Math.min(at + 4, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos } });
      view.focus();
    });

    return span;
  }
}

const SPAN_RE = /<!--[ \t\r\n]*@(step|beat|branch|story|tag|plan)(?=[\s:]|-->):?([\s\S]{0,20000}?)-->/g;
const TITLE_MAX = 60;

/** The story marks of the document (one regex pass; none at all → nothing). */
function scan(state: EditorState): Span[] {
  const doc = state.doc.toString();
  if (!/@(?:step|beat|branch|story|tag|plan)\b/.test(doc)) return [];
  const out: Span[] = [];
  SPAN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SPAN_RE.exec(doc)) !== null) {
    const lines = m[2].replace(/^[ \t]*/, '').split(/\r?\n/);
    let first = lines[0] || '';
    // a tag block may hold its kinds on the lines after the name
    if ((m[1] === 'tag' || m[1] === 'plan') && !first.trim()) first = lines.slice(1).map((l) => l.trim()).find(Boolean) || '';
    // a step's node may stand on the next line, as its first text or a "- 知識:" line (≡ story.cjs parseStepBody)
    if (m[1] === 'step' && !first.trim()) {
      const rest = lines.slice(1).map((l) => l.trim()).filter(Boolean);
      const text = rest.find((l) => !/^[-*・]\s/.test(l));
      const field = rest.map((l) => /^[-*・]\s*(?:知識|knowledge)\s*[:：]\s*(.+)$/i.exec(l)).find(Boolean);
      first = text || (field ? field[1] : '');
    }
    first = first.replace(/\{[^{}\s]*\}\s*$/, '').replace(/--&gt;/g, '-->').trim();
    out.push({
      from: m.index, to: m.index + m[0].length, kind: m[1] as Kind,
      title: first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX - 1)}…` : first,
    });
  }
  return out;
}

/** The mark holding the caret (it is shown expanded), -1 none. The caret at a mark's very
 *  start does not open it: moving to a slide puts the caret there, and a beat opens a slide. */
function openOf(spans: Span[], head: number): number {
  for (let i = 0; i < spans.length; i++) {
    if (spans[i].from >= head) break;
    if (head <= spans[i].to) return i;
  }
  return -1;
}

function decoOf(spans: Span[], open: number): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  spans.forEach((s, i) => {
    if (i === open || s.to <= s.from) return;
    builder.add(s.from, s.to, Decoration.replace({ widget: new StoryWidget(s.kind, s.title), inclusive: false }));
  });
  return builder.finish();
}

interface StoryState { spans: Span[]; open: number; deco: DecorationSet }

// Only an edit touching one of these (on the lines it changes) can add, remove or retitle a mark.
const STORY_MARKERS = /@step|@beat|@branch|@story|@tag|@plan|<!--|-->/;

const stateOf = (spans: Span[], head: number): StoryState => {
  const open = openOf(spans, head);
  return { spans, open, deco: decoOf(spans, open) };
};

export const storyCollapsePlugin = StateField.define<StoryState>({
  create(state) {
    return stateOf(scan(state), state.selection.main.head);
  },
  update(value, tr) {
    let spans = value.spans;
    let deco = value.deco;
    let rebuilt = false;
    if (tr.docChanged) {
      if (!changeCannotAffectMarkers(tr, STORY_MARKERS)) {
        spans = scan(tr.state);
        rebuilt = true;
      } else if (spans.length) {
        spans = spans.map((s) => ({ ...s, from: tr.changes.mapPos(s.from, 1), to: tr.changes.mapPos(s.to, -1) }));
        deco = deco.map(tr.changes);
      }
    }
    if (!spans.length) return value.spans.length ? { spans, open: -1, deco: Decoration.none } : value;
    const open = openOf(spans, tr.state.selection.main.head);
    if (rebuilt || open !== value.open) return { spans, open, deco: decoOf(spans, open) };
    return spans === value.spans ? value : { spans, open, deco };
  },
  provide(field) {
    return EditorView.decorations.from(field, (v) => v.deco);
  },
});

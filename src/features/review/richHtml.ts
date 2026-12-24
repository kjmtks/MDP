import { Marked, type Tokens } from 'marked';
import katex from 'katex';
import DOMPurify from 'dompurify';
import { mdpKatexOptions } from '../slide/parser/katexExtensions';

// A review's findings and replies, a lecture's story, a knowledge graph's nodes and an
// AI's transcript are written in Markdown with TeX formulas (the author writes every
// formula in TeX) — so wherever they are shown (the AI panels, the presenter's beat)
// they are drawn like a slide's text: Markdown, and the formulas typeset by KaTeX. A
// marked instance of its own: the slides' shared one carries the slide-only extensions.
// The texts come from AIs and people, so raw HTML is shown as text, a link opens outside
// the app (the window-open handler sends http(s) to the browser), an image is its alt
// text, and the result is sanitized.
//
// The formulas are found as KJPortal's Markdown finds them (its markdown.py `_MATH` and
// `_hide_math` — KEEP IN STEP: a knowledge graph's content is written for both, and
// the same file must read the same in each): taken out of the text BEFORE Markdown, so
// that `_ * | \` inside a formula are never Markdown, and never inside code; `$$…$$`
// and `\[…\]` are display, `\(…\)` and `$…$` inline. A `$…$` needs nothing around it —
// 「，$n$ は」 and 「（$t$ は」 are formulas (marked-katex's rule wanted a space before
// the `$` and a space or punctuation after it: in 200 lines of the lab's knowledge graph,
// 297 of 751 `$…$` came out as text, their `_` turned into italics) — only no space
// just inside its dollars, so 「$5 と $10」 stays text.

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Code — fenced (an unclosed fence runs to the end, as Markdown reads it) and inline. */
const CODE_REGION = /```(?:[\s\S]*?```|[\s\S]*$)|`[^`\n]+`/g;
/** In this order (≡ markdown.py `_MATH`); each pattern's formula is group 1. */
const MATH: ReadonlyArray<readonly [RegExp, boolean]> = [
  [/\$\$([\s\S]+?)\$\$/g, true],
  [/\\\[([\s\S]+?)\\\]/g, true],
  [/\\\(([\s\S]+?)\\\)/g, false],
  [/(?<![\\$])\$(?!\s)((?:[^$\n\\]|\\.)+?)(?<![\s\\])\$(?!\$)/g, false],
];
// A formula's place while Markdown runs: two private-use characters around its number
// (Markdown gives them no meaning; ones already in the text are dropped first).
const OPEN = String.fromCharCode(0xe000);
const CLOSE = String.fromCharCode(0xe001);
const MARK = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g');

type Hidden = { html: string; raw: string };

const typeset = (tex: string, display: boolean): string => {
  try {
    return katex.renderToString(tex.trim(), { throwOnError: false, output: 'html', displayMode: display, ...mdpKatexOptions() });
  } catch {
    return esc(tex);
  }
};

/** The text with every formula outside code replaced by its mark; `stash` gets each
 *  formula's HTML and its source. */
export function hideMath(text: string, stash: Hidden[]): string {
  const scan = (chunk: string): string => {
    for (const [re, display] of MATH) {
      chunk = chunk.replace(re, (whole: string, tex: string) => {
        stash.push({ html: typeset(tex, display), raw: whole });
        return `${OPEN}${stash.length - 1}${CLOSE}`;
      });
    }
    return chunk;
  };
  const src = text.split(OPEN).join('').split(CLOSE).join('');
  let out = '';
  let pos = 0;
  for (const m of src.matchAll(CODE_REGION)) {
    const at = m.index ?? 0;
    out += scan(src.slice(pos, at)) + m[0];
    pos = at + m[0].length;
  }
  return out + scan(src.slice(pos));
}

// The formulas of the text being drawn (richHtml is synchronous): a link's address and
// title get their formulas' SOURCE back (a `$` in a URL is not a formula to draw there).
let hidden: Hidden[] = [];
const unmark = (s: string): string => s.replace(MARK, (_m, i: string) => hidden[Number(i)]?.raw ?? '');

const md = new Marked({ gfm: true, breaks: true });
md.use({
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) { return esc(token.text); },
    image(token: Tokens.Image) { return esc(token.text || ''); },
    link(token: Tokens.Link) {
      const inner = this.parser.parseInline(token.tokens);
      const href = unmark(token.href);
      if (!/^(https?:|mailto:)/i.test(href)) return inner;
      return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"${token.title ? ` title="${esc(unmark(token.title))}"` : ''}>${inner}</a>`;
    },
  },
});

/** The HTML of a text: one line of inline Markdown, or (block) paragraphs and lists. */
export function richHtml(text: string, block = false): string {
  const stash: Hidden[] = [];
  const src = hideMath(String(text || ''), stash);
  hidden = stash;
  let html: string;
  try { html = (block ? md.parse(src) : md.parseInline(src)) as string; } catch { html = esc(src); }
  finally { hidden = []; }
  html = html.replace(MARK, (_m, i: string) => stash[Number(i)]?.html ?? '');
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
}

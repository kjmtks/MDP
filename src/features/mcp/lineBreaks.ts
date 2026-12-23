// Line breaks a reader trips on, read from a rendered slide (2026-12-23).
//
// The author's rules for every deck (the skill author-style): a comma, a full stop or a
// closing bracket never starts a line (it happens right after inline math); the last
// line of a heading, bullet, paragraph, box, cell or caption is never 5 full-width
// characters or fewer; a heading stays on one line. measure_slides reported overflow
// only, so these were found by eye: 11 on the 18 slides of a lecture, 8 of them left
// over from the version before. A line that begins inside a phrase (bunsetsu) is offered
// as a candidate only — a particle cut off from its word (\(x\)／の, 標本／を), an
// auxiliary cut off from its verb (求め／られる), the kana of a word split across the
// lines (新／しい) —: a break inside a word is ordinary Japanese typesetting, and these
// are the conspicuous ones. Words are found with Intl.Segmenter (ICU's dictionary); a
// break before a word that begins a phrase (値に／なる) or inside a kanji compound
// (分／散) is not reported.
//
// Only WRAPS count: a line the author broke (Markdown's line break → <br>, a newline in
// pre-wrap text) is their choice. Code blocks and display math are left out; inline
// math is one piece per KaTeX `.base`, since a formula breaks only between them.

export type LineBreakKind = 'punct-start' | 'short-tail' | 'heading-wraps' | 'kana-start';

export interface MeasuredLine {
  /** The line's text; a formula as \(TeX\) on its first piece */
  text: string;
  /** Its painted width in the block's font size (1 = one full-width character) */
  em: number;
  /** The line begins after a wrap (not after <br>, a kept newline or the block's start) */
  wrapped: boolean;
  startsWithMath: boolean;
  endsWithMath: boolean;
}

export interface MeasuredBlock {
  tag: string;
  /** The block holds Japanese or Chinese text (the rules are for it) */
  cjk: boolean;
  lines: MeasuredLine[];
}

export interface LineBreakFinding {
  kind: LineBreakKind;
  level: 'warn' | 'info';
  /** The words around the break, the break shown as ／ */
  at: string;
}

/** The last line of a wrapped block is a short tail at this width or less (5 full-width characters) */
export const SHORT_TAIL_EM = 5.05;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const PUNCT_START = /^[、，．。,.)）\]］}｝」』】〕〉》！？!?:：;；]/u;
const NATURAL_END = /[、，．。,.!?！？:：;；)）\]］」』】〕〉》\s]$/u;
const KANA_HEAD = /^\p{Script=Hiragana}{1,2}(?!\p{Script=Hiragana})/u;
const HIRAGANA_START = /^\p{Script=Hiragana}/u;
const HEADING = /^h[1-6]$/;

// Function words a phrase never begins with. A particle at a line's start is reported
// after anything but a natural end; an auxiliary only after a word that is not itself a
// particle (意味が／ない begins a phrase, 言え／ない does not).
const PARTICLES = new Set(['の', 'に', 'を', 'は', 'が', 'で', 'と', 'も', 'へ', 'や', 'か',
  'から', 'まで', 'より', 'では', 'には', 'とは', 'でも', 'ても', 'ので', 'のに', 'など',
  'として', 'ながら', 'けど', 'けれど', 'ば', 'だけ', 'しか', 'ほど', 'ずつ', 'こそ', 'さえ', 'なら']);
const AUXILIARIES = new Set(['ない', 'なく', 'なかっ', 'られる', 'られ', 'れる', 'れ', 'せる',
  'させる', 'させ', 'ます', 'まし', 'ませ', 'です', 'でし', 'た', 'て', 'ず', 'たい', 'たく']);

type Segmenter = { segment(s: string): Iterable<{ segment: string; index: number }> };
let wordSegmenter: Segmenter | null | undefined;
const segmenter = (): Segmenter | null => {
  if (wordSegmenter === undefined) {
    const I = Intl as unknown as { Segmenter?: new (l: string, o: { granularity: 'word' }) => Segmenter };
    try { wordSegmenter = I.Segmenter ? new I.Segmenter('ja', { granularity: 'word' }) : null; } catch { wordSegmenter = null; }
  }
  return wordSegmenter;
};

/** The line beginning `t` starts inside a phrase of the line before (`prev`, ending with a formula or not). */
function startsInsidePhrase(prev: string, t: string, prevEndsWithMath: boolean): boolean {
  const seg = segmenter();
  if (!seg) return KANA_HEAD.test(t) && (prevEndsWithMath || !NATURAL_END.test(prev));
  if (NATURAL_END.test(prev) && !prevEndsWithMath) return false;
  const head = t.slice(0, 16);
  const first = [...seg.segment(head)][0]?.segment || '';
  if (!prevEndsWithMath) {
    const before = prev.slice(-16);
    const words = [...seg.segment(before + head)];
    const k = before.length;
    // A word across the break whose rest on this line is kana: okurigana (新／しい).
    if (HIRAGANA_START.test(t) && words.some((w) => w.index < k && w.index + w.segment.length > k)) return true;
    const last = [...seg.segment(before)].pop()?.segment || '';
    if (AUXILIARIES.has(first) && !PARTICLES.has(last)) return true;
  }
  return PARTICLES.has(first);
}

const tail = (s: string, n: number) => (s.length > n ? `…${s.slice(-n)}` : s);
const head = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** What the measured lines break against the rules (pure — the unit tests feed it lines). */
export function lineBreakFindings(blocks: MeasuredBlock[]): LineBreakFinding[] {
  const out: LineBreakFinding[] = [];
  for (const b of blocks) {
    const L = b.lines;
    if (L.length < 2) continue;
    const heading = HEADING.test(b.tag);
    if (heading && L.some((l) => l.wrapped)) {
      out.push({ kind: 'heading-wraps', level: 'warn', at: L.map((l) => l.text).join('／') });
    }
    // One finding a line: a punctuation mark at its start, else a short last line, else
    // a start inside a phrase.
    for (let i = 1; i < L.length; i++) {
      const line = L[i];
      if (!line.wrapped) continue;
      const prev = L[i - 1];
      const t = line.text.trimStart();
      const around = `${tail(prev.text, 12)}／${head(t, 12)}`;
      if (!line.startsWithMath && PUNCT_START.test(t)) {
        out.push({ kind: 'punct-start', level: 'warn', at: around });
      } else if (i === L.length - 1 && b.cjk && !heading && t && line.em <= SHORT_TAIL_EM) {
        out.push({ kind: 'short-tail', level: 'warn', at: `${tail(prev.text, 12)}／${t}` });
      } else if (!line.startsWithMath && b.cjk && startsInsidePhrase(prev.text, t, prev.endsWithMath)) {
        out.push({ kind: 'kana-start', level: 'info', at: around });
      }
    }
  }
  return out;
}

interface Piece { text: string; r?: DOMRect; br?: boolean; math?: boolean }
interface OpenLine extends MeasuredLine {
  left: number; right: number; bottom: number;
  lastRight: number; lastCy: number; lastH: number;
}

/** Every text block of a rendered slide, line by line as it is laid out now. */
export function measureBlockLines(root: HTMLElement): MeasuredBlock[] {
  const styles = new Map<Element, CSSStyleDeclaration>();
  const cs = (el: Element) => {
    let s = styles.get(el);
    if (!s) { s = getComputedStyle(el); styles.set(el, s); }
    return s;
  };
  const hidden = (el: Element) => {
    const v = cs(el).visibility;
    return v === 'hidden' || v === 'collapse';
  };
  // The element whose lines a piece is laid out in: the nearest one that is not inline.
  const blockOf = (el: Element | null): Element => {
    for (let e = el; e && e !== root; e = e.parentElement) {
      const d = cs(e).display;
      if (d !== 'inline' && d !== 'contents' && !d.startsWith('ruby')) return e;
    }
    return root;
  };
  const groups = new Map<Element, Piece[]>();
  const push = (block: Element, p: Piece) => {
    let g = groups.get(block);
    if (!g) { g = []; groups.set(block, g); }
    g.push(p);
  };
  const range = document.createRange();
  const hasBox = (r: DOMRect | undefined) => !!r && (r.width > 0 || r.height > 0);

  const mathPieces = (k: Element) => {
    if (hidden(k)) return;
    const block = blockOf(k.parentElement);
    const tex = k.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() || '…';
    const bases = Array.from(k.querySelectorAll('.katex-html > .base'));
    if (!bases.length) {
      const r = k.getBoundingClientRect();
      push(block, hasBox(r) ? { text: `\\(${tex}\\)`, r, math: true } : { text: `\\(${tex}\\)` });
      return;
    }
    bases.forEach((b, j) => {
      const r = b.getBoundingClientRect();
      if (hasBox(r)) push(block, { text: j === 0 ? `\\(${tex}\\)` : '', r, math: true });
    });
  };

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      if (!parent || hidden(parent)) return;
      const block = blockOf(parent);
      const keepsNewlines = /^(pre|pre-wrap|pre-line|break-spaces)$/.test(cs(parent).whiteSpace);
      const data = (node as Text).data;
      let i = 0;
      for (const ch of data) {
        const n = ch.length;
        if (/\s/.test(ch)) {
          push(block, ch === '\n' && keepsNewlines ? { text: '', br: true } : { text: ' ' });
        } else {
          range.setStart(node, i);
          range.setEnd(node, i + n);
          const r = range.getClientRects()[0];
          push(block, hasBox(r) ? { text: ch, r } : { text: ch });
        }
        i += n;
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el instanceof SVGElement) return;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE' || tag === 'RT' || tag === 'RP'
      || tag === 'PRE' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (tag === 'BR') { push(blockOf(el.parentElement), { text: '', br: true }); return; }
    const cl = el.classList;
    if (cl.contains('mdp-focus-layer') || cl.contains('katex-display') || cl.contains('katex-mathml')) return;
    if (cl.contains('katex')) { mathPieces(el); return; }
    if (cs(el).display === 'none') return;
    el.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);

  // A transform on the slide scales the boxes but not the computed font size.
  const scale = root.offsetWidth > 0 ? root.getBoundingClientRect().width / root.offsetWidth : 1;
  const blocks: MeasuredBlock[] = [];
  for (const [el, pieces] of groups) {
    const fontPx = (parseFloat(cs(el).fontSize) || 16) * (scale || 1);
    const lines: OpenLine[] = [];
    let cur: OpenLine | null = null;
    let space = false;
    for (const p of pieces) {
      if (p.br) { cur = null; space = false; continue; }
      if (!p.r) {
        if (p.text === ' ') space = true;
        else if (cur) cur.text += p.text;
        continue;
      }
      const r = p.r;
      const cy = (r.top + r.bottom) / 2;
      const h = r.height || 1;
      let wrapped = false;
      if (cur) {
        const small = Math.min(h, cur.lastH);
        // Below the line so far, or back to the left and lower (a tall formula on the
        // line before reaches down past the next line's top).
        wrapped = r.top >= cur.bottom - 0.25 * small
          || (r.left < cur.lastRight - 1 && cy > cur.lastCy + 0.3 * small);
      }
      if (!cur || wrapped) {
        cur = {
          text: '', em: 0, wrapped, startsWithMath: !!p.math, endsWithMath: false,
          left: r.left, right: r.right, bottom: r.bottom, lastRight: r.right, lastCy: cy, lastH: h,
        };
        lines.push(cur);
      } else if (space && cur.text && !cur.text.endsWith(' ')) {
        cur.text += ' ';
      }
      space = false;
      cur.text += p.text;
      cur.left = Math.min(cur.left, r.left);
      cur.right = Math.max(cur.right, r.right);
      cur.bottom = Math.max(cur.bottom, r.bottom);
      cur.lastRight = r.right;
      cur.lastCy = cy;
      cur.lastH = h;
      cur.endsWithMath = !!p.math;
    }
    const all = lines.map((l) => l.text).join('');
    if (!all.trim()) continue;
    blocks.push({
      tag: el.tagName.toLowerCase(),
      cjk: CJK.test(all),
      lines: lines.map((l) => ({
        text: l.text.trim(), em: (l.right - l.left) / fontPx, wrapped: l.wrapped,
        startsWithMath: l.startsWithMath, endsWithMath: l.endsWithMath,
      })),
    });
  }
  return blocks;
}

/** The findings of one rendered slide; never throws (a measurement that fails reports none). */
export function slideLineBreaks(root: HTMLElement): LineBreakFinding[] {
  try {
    return lineBreakFindings(measureBlockLines(root));
  } catch {
    return [];
  }
}

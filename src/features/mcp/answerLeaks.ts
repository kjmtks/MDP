// Are the answers out of the handout? (2026-12-23)
//
// export_pdf {answers: "hide"} prints the handout of a quiz deck: every @answer block a
// blank of its size. The PDF was only ever checked by reading its text by hand. Now the
// PDF that was printed is read back, and the words of every answer are looked for in it:
// an answer's words in the handout mean the print went wrong (the print container still
// held the slides with the answers shown, or a style inside an answer made it visible).
//
// An answer's words that the handout SHOULD show — the question says them too, or
// another slide does — are not looked for: only what the slides as printed keep hidden.
// Formulas are not compared (KaTeX's glyphs come out of a PDF as loose symbols), nor
// the answer's label (it is printed on the blank).

const PROBE = 12;
const MIN = 6;

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');

// The text of an element in pieces that the PDF prints without a formula between them.
function segments(el: Element): string[] {
  el.querySelectorAll('script, style, svg, .mdp-answer-label').forEach((n) => n.remove());
  el.querySelectorAll('.katex, br').forEach((n) => n.replaceWith('\n'));
  return (el.textContent || '').split('\n').map(norm).filter(Boolean);
}

const parse = (html: string) => new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html').body;

export interface AnswerProbe { slide: number; probe: string }

/** Pieces of every answer's words (slides as rendered with the answers SHOWN; slide = index + 1). */
export function answerProbes(shownHtml: string[]): AnswerProbe[] {
  const out: AnswerProbe[] = [];
  const seen = new Set<string>();
  shownHtml.forEach((html, i) => {
    if (!html || !html.includes('mdp-answer')) return;
    const answers = Array.from(parse(html).querySelectorAll('.mdp-answer'))
      .filter((a) => !a.parentElement?.closest('.mdp-answer'));
    for (const a of answers) {
      for (const s of segments(a.cloneNode(true) as Element)) {
        if (s.length < MIN) continue;
        for (let k = 0; k < s.length; k += PROBE) {
          let c = s.slice(k, k + PROBE);
          if (c.length < MIN) c = s.slice(-PROBE);
          const key = `${i}|${c}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ slide: i + 1, probe: c });
        }
      }
    }
  });
  return out;
}

/** The words the handout should show: the slides as printed, hidden answers left out. */
export function printedWords(hiddenHtml: string[]): string {
  return hiddenHtml.map((html) => {
    const body = parse(html);
    body.querySelectorAll('.mdp-answer-hidden').forEach((n) => n.remove());
    return segments(body).join('\n');
  }).join('\n');
}

export interface AnswerLeak { slide: number; text: string }

/** The answers whose words are in the PDF's text although the slides as printed hide them. */
export function findAnswerLeaks(probes: AnswerProbe[], printed: string, pdfText: string): AnswerLeak[] {
  const pdf = norm(pdfText);
  const bySlide = new Map<number, string[]>();
  for (const p of probes) {
    if (printed.includes(p.probe) || !pdf.includes(p.probe)) continue;
    const list = bySlide.get(p.slide) || [];
    list.push(p.probe);
    bySlide.set(p.slide, list);
  }
  return [...bySlide].sort((a, b) => a[0] - b[0]).map(([slide, words]) => ({ slide, text: words.slice(0, 3).join(' … ') }));
}

/** Every page's text of a PDF in the workspace, read with MDP's pdf.js. */
export async function pdfTextOf(path: string): Promise<string> {
  const { openPdfDocument, fetchPdfBytes } = await import('../pdf/pdfSetup');
  const doc = openPdfDocument(await fetchPdfBytes(path));
  try {
    const pdf = await doc.promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const tc = await (await pdf.getPage(n)).getTextContent();
      pages.push((tc.items as { str?: string }[]).map((it) => it.str || '').join(''));
    }
    return pages.join('\n');
  } finally {
    doc.destroy();
  }
}

export interface HandoutCheck {
  answerLeaks?: AnswerLeak[];
  /** The slides whose answers were looked for, and how many pieces of their words */
  answersChecked: { slides: number; pieces: number };
}

/** The handout just printed at `path`, looked through for the words of its answers. */
export async function checkHandout(path: string, printedHtml: string[], shownHtml: string[]): Promise<HandoutCheck> {
  const probes = answerProbes(shownHtml);
  const slides = new Set(probes.map((p) => p.slide)).size;
  if (!probes.length) return { answersChecked: { slides: 0, pieces: 0 } };
  const leaks = findAnswerLeaks(probes, printedWords(printedHtml), await pdfTextOf(path));
  return { ...(leaks.length ? { answerLeaks: leaks } : {}), answersChecked: { slides, pieces: probes.length } };
}

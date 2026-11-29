import { loadWorkspaceFonts } from '../../fonts/fontRuntime';

/** `document.fonts.ready`, but for at most `ms`: a font that never finishes loading
 *  must not stop a print or a capture. True when the fonts were ready in time. */
export async function fontsReadyWithin(doc: Document, ms: number): Promise<boolean> {
  if (!doc.fonts || !doc.fonts.ready) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      doc.fonts.ready.then(() => true, () => true),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), ms); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Wait until every image has loaded or failed, for at most `ms` in all.
 *  A FAILED image is `complete` too (with no size), and its `error` event fired long
 *  before anyone listened: waiting for an event on it never ends. Until 2026-12-16 the
 *  PDF export did exactly that — a deck whose raw-HTML `<img>` did not resolve in the
 *  print copy never reached the save dialog (and MCP export_pdf timed out).
 *  Returns the images that failed (`broken`) and those still loading (`pending`). */
export async function settleImages(imgs: HTMLImageElement[], ms: number): Promise<{ broken: HTMLImageElement[]; pending: HTMLImageElement[] }> {
  const open = imgs.filter((img) => !img.complete);
  if (open.length) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(open.map((img) => new Promise<void>((resolve) => {
        if (img.complete) { resolve(); return; }
        img.addEventListener('load', () => resolve(), { once: true });
        img.addEventListener('error', () => resolve(), { once: true });
      }))),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
  }
  const src = (img: HTMLImageElement) => img.getAttribute('src') || '';
  return {
    // An SVG without a size of its own also reports 0 × 0 when loaded: not counted.
    broken: imgs.filter((img) => src(img) && img.complete && img.naturalWidth === 0 && img.naturalHeight === 0
      && !/\.svg(\?|#|$)|^data:image\/svg/i.test(src(img))),
    pending: imgs.filter((img) => src(img) && !img.complete),
  };
}

/** What a PDF print could not wait for: pictures that failed (blank in the PDF) or
 *  were still loading when it went on (by file name), and fonts not ready in time. */
export interface PrintReport {
  missingImages: string[];
  loadingImages: string[];
  fontsPending?: boolean;
}

/** A short name of an image for a message: its file name, decoded. */
export function imageLabel(img: HTMLImageElement): string {
  const s = (img.getAttribute('src') || '').split(/[?#]/)[0];
  if (/^data:/i.test(s)) return 'an embedded image';
  const name = s.split('/').pop() || s;
  try { return decodeURIComponent(name); } catch { return name; }
}

export async function waitForRenderReady(node: HTMLElement, settleMs = 350): Promise<void> {
  try {
    // Workspace fonts (`.mdp/fonts`) are loaded EXPLICITLY: `document.fonts.ready`
    // resolves as soon as no load is pending, which can be before the first layout
    // has even started one — a measurement or capture would then see the fallback.
    // (Of a split font, only the slices this slide's text needs.)
    await loadWorkspaceFonts(document, undefined, undefined, node.textContent || '');
    await fontsReadyWithin(document, 10000);
  } catch {
    /* ignore */
  }

  // Bounded, and a failed image counts as settled (see settleImages): a missing
  // figure leaves its place empty in the picture instead of hanging the capture.
  await settleImages(Array.from(node.querySelectorAll('img')) as HTMLImageElement[], 15000);

  // <object>/SVG and Chart.js canvases do not expose a reliable load event; settle.
  await new Promise<void>((resolve) => setTimeout(resolve, settleMs));
}

// Never ask an encoder for more than this on either side. A deck can set
// <!-- @resolution --> to several times the default canvas, and at 1.5x that
// reaches five-figure pixel counts for no visible gain.
export const MAX_RASTER_DIM = 4096;

export function dataUrlToWebp(src: string, width: number, height: number, scale = 1.5, quality = 0.9): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!src || !src.startsWith('data:image/')) {
      reject(new Error(`capture produced no image (${(src || '').length} chars, starts "${(src || '').slice(0, 32)}")`));
      return;
    }
    const img = new Image();
    img.onload = () => {
      const fit = Math.min(1, MAX_RASTER_DIM / Math.max(width * scale, height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale * fit);
      canvas.height = Math.round(height * scale * fit);
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('2d context unavailable')); return; }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/webp', quality);
      // A canvas that cannot encode returns 'data:,' rather than throwing.
      if (!out.startsWith('data:image/')) {
        reject(new Error(`webp encode failed at ${canvas.width}x${canvas.height} (got "${out.slice(0, 24)}")`));
        return;
      }
      resolve(out);
    };
    img.onerror = () => reject(new Error(`webp encode: capture failed to decode (${src.length} chars, starts "${src.slice(0, 32)}")`));
    img.src = src;
  });
}

/** `n` animation frames (a layer drawn, then painted) — or, for a page that gets no
 *  frames (a covered or minimized window, a display asleep: MDP behind the user's
 *  AI client during an MCP call), `maxMs`. Waiting for frames alone hung
 *  render_slide_image with `focus` until the MCP relay timed out. */
export function afterFrames(n = 2, maxMs = 100): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const step = (k: number) => requestAnimationFrame(() => (k <= 1 ? finish() : step(k - 1)));
    step(n);
    setTimeout(finish, maxMs);
  });
}

// ---- frames for a page that gets none -----------------------------------------------
// html-to-image waits for one animation frame per picture (createImage). A page that
// gets no frames — a covered or minimized window, a display gone to sleep, a
// background tab — would wait forever: an MCP export runs while the user is in their
// AI client, MDP behind it. While withFrameFallback runs, every requestAnimationFrame
// callback fires at the next frame or after FALLBACK_MS, whichever comes first.
const FALLBACK_MS = 50;
let fallbackDepth = 0;
let nativeRaf: typeof window.requestAnimationFrame | null = null;
let nativeCaf: typeof window.cancelAnimationFrame | null = null;
let fallbackSeq = 2e9;
const pendingFrames = new Map<number, { raf: number; timer: number }>();

function installFrameFallback(): void {
  nativeRaf = window.requestAnimationFrame;
  nativeCaf = window.cancelAnimationFrame;
  const raf = nativeRaf;
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    const id = ++fallbackSeq;
    let fired = false;
    const run = (t: number) => {
      if (fired) return;
      fired = true;
      const e = pendingFrames.get(id);
      pendingFrames.delete(id);
      if (e) { window.clearTimeout(e.timer); nativeCaf?.call(window, e.raf); }
      cb(t);
    };
    pendingFrames.set(id, { raf: raf.call(window, run), timer: window.setTimeout(() => run(performance.now()), FALLBACK_MS) });
    return id;
  };
  window.cancelAnimationFrame = (id: number): void => {
    const e = pendingFrames.get(id);
    if (!e) { nativeCaf?.call(window, id); return; }
    pendingFrames.delete(id);
    window.clearTimeout(e.timer);
    nativeCaf?.call(window, e.raf);
  };
}

/** Run `fn` with animation frames that come even when the page gets none (see
 *  above). Nests: the native functions come back when the outermost call ends. */
export async function withFrameFallback<T>(fn: () => Promise<T>): Promise<T> {
  if (fallbackDepth++ === 0) installFrameFallback();
  try {
    return await fn();
  } finally {
    if (--fallbackDepth === 0 && nativeRaf && nativeCaf) {
      window.requestAnimationFrame = nativeRaf;
      window.cancelAnimationFrame = nativeCaf;
      nativeRaf = null;
      nativeCaf = null;
    }
  }
}

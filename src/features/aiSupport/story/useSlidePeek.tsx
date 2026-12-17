import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { SlidePicture } from './SlidePicture';

const PEEK_W = 380;
const PEEK_DELAY = 220;

/** The slide under the pointer, shown beside it: every element of `root` with
 *  `data-peek-slide="N"` (a page chip, a slide of the ribbon) shows slide N, with
 *  `data-peek-caption` under it. The Story is a tab of the Preview's group, so the
 *  preview is often hidden — this is how a page is seen from the graph. */
export function useSlidePeek(): {
  onPointerOver: (e: React.PointerEvent) => void;
  onPointerOut: (e: React.PointerEvent) => void;
  layer: React.ReactNode;
} {
  const p = usePreview();
  const [peek, setPeek] = useState<{ slide: number; caption: string; rect: DOMRect } | null>(null);
  const timer = useRef(0);
  const anchor = useRef<Element | null>(null);
  const hide = useCallback(() => { window.clearTimeout(timer.current); anchor.current = null; setPeek(null); }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // a scroll or a key (the graph panned, a node deleted): the picture would point at nothing
  useEffect(() => {
    if (!peek) return undefined;
    const off = () => hide();
    window.addEventListener('wheel', off, { passive: true });
    window.addEventListener('keydown', off);
    window.addEventListener('pointerdown', off);
    return () => { window.removeEventListener('wheel', off); window.removeEventListener('keydown', off); window.removeEventListener('pointerdown', off); };
  }, [peek, hide]);

  const onPointerOver = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const el = (e.target as Element | null)?.closest?.('[data-peek-slide]') || null;
    if (el === anchor.current) return;
    window.clearTimeout(timer.current);
    anchor.current = el;
    if (!el) { setPeek(null); return; }
    const slide = Number(el.getAttribute('data-peek-slide'));
    if (!(slide > 0)) { setPeek(null); return; }
    const caption = el.getAttribute('data-peek-caption') || '';
    // moving from one chip to the next: at once; from elsewhere: after a short rest
    const show = () => { if (anchor.current === el && el.isConnected) setPeek({ slide, caption, rect: el.getBoundingClientRect() }); };
    if (peek) show(); else timer.current = window.setTimeout(show, PEEK_DELAY);
  }, [peek]);
  const onPointerOut = useCallback((e: React.PointerEvent) => {
    const to = e.relatedTarget as Element | null;
    if (to && anchor.current && anchor.current.contains(to)) return;
    if (!to?.closest?.('[data-peek-slide]')) hide();
  }, [hide]);

  let layer: React.ReactNode = null;
  const size = p.slideSize;
  if (peek && size?.width && p.slides?.[peek.slide - 1]) {
    const h = Math.round((PEEK_W * size.height) / size.width) + (peek.caption ? 24 : 0) + 2;
    const r = peek.rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // under the chip when there is room, else over it
    const below = r.bottom + 8 + h <= vh || r.top - 8 - h < 0;
    const top = below ? Math.min(r.bottom + 8, vh - h - 4) : r.top - 8 - h;
    const left = Math.max(4, Math.min(r.left + r.width / 2 - PEEK_W / 2, vw - PEEK_W - 6));
    layer = createPortal(
      <div className="mdp-story-peek" style={{ left, top: Math.max(4, top), width: PEEK_W + 2 }} data-peek={peek.slide}>
        <SlidePicture slide={peek.slide} width={PEEK_W} />
        {peek.caption && <div className="mdp-story-peek-cap">{peek.caption}</div>}
      </div>,
      document.body,
    );
  }
  return { onPointerOver, onPointerOut, layer };
}

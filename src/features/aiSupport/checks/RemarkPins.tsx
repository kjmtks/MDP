import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Popover } from '@mui/material';
import { isHit, resolveTarget, type FocusBox } from '../../focus/focusTargets';
import { RichText } from '../../review/RichText';
import { anchorBox, plainText } from '../../review/reviewPlace';
import type { LocatedItem } from '../../review/reviewModel';
import { PersonaAvatar } from '../personas/PersonaAvatar';
import { remarkKey, remarkKind, type SlideRemark } from './checkTypes';
import { useSlideRemarks } from './checkMarks';
import { personaKey, useSlideLayer } from '../../review/reviewPinsStore';
import './remarks.css';
import { t, useLang } from '../../../i18n';

// The personas' remarks on the previewed slide (a persona check's `remarks`): each one a
// small face beside what it points at — the persona's avatar with the sign of its kind (?
// a question, ! lost / hard to say, … a comment, ✓ what worked, ~ not sure); the
// presenter's in a square frame. Hover: the persona's line in a bubble and the place
// framed; a click: the whole remark, with Reply… (the person's own comment at the same
// place, quoting it — the AI's next revision reads it), the Checks panel, and hiding that
// persona. A remark whose place is not found (or whose slide changed since the check)
// waits in the slide's lower left. The pins sit in the scaled slide box (the slide's px) at
// the right end of their place's first line, several in a row — clear of the review pins,
// whose slot (ReviewPins: the place's upper right) is taken first; they never get smaller
// than PIN_SCREEN on the screen. The bubble is on the page (a portal), at the screen's size.

/** The pin's size in the slide's px at full size, and the least it may be on the screen. */
const PIN = 30;
const PIN_SCREEN = 24;
/** ReviewPins' pin: its size and where it goes (KEEP IN STEP with ReviewPins). */
const REVIEW_PIN = 28;
const reviewSlot = (b: FocusBox | null, W: number, loose: number) => (b
  ? { x: Math.min(W - 18, b.x + b.w + 4), y: Math.max(4, b.y - 14), w: REVIEW_PIN, h: REVIEW_PIN }
  : { x: 8 + 34 * loose, y: 8, w: REVIEW_PIN, h: REVIEW_PIN });

interface Pin { key: string; r: SlideRemark; x: number; y: number; box: FocusBox | null; loose: boolean }
interface Rect { x: number; y: number; w: number; h: number }

/** The place a remark points at: the whole place (framed on hover) and its first line. */
function placeOf(root: HTMLElement, r: SlideRemark): { box: FocusBox; first: FocusBox } | null {
  const tryTarget = (t: string) => { const x = resolveTarget(t, root); return isHit(x) && !x.hidden ? { box: x.box, first: x.boxes[0] || x.box } : null; };
  if (r.target) { const b = tryTarget(r.target); if (b) return b; }
  if (r.quote && !r.quote.includes('」')) { const b = tryTarget(`「${r.quote}」`); if (b) return b; }
  return null;
}

export const RemarkPins: React.FC<{
  remarks: SlideRemark[];
  container: HTMLElement | null;
  /** the review items pinned on this slide: their pins' places are left free */
  avoid?: LocatedItem[];
  /** none: no Reply… (the deck has no review to keep a comment in) */
  onReply?: (r: SlideRemark) => void;
  onOpenChecks: (r: SlideRemark) => void;
  onHidePersona: (r: SlideRemark) => void;
}> = ({ remarks, container, avoid, onReply, onOpenChecks, onHidePersona }) => {
  useLang();
  const [layout, setLayout] = useState<{ pins: Pin[]; size: number }>({ pins: [], size: PIN });
  const [hover, setHover] = useState<{ key: string; at: DOMRect } | null>(null);
  const [open, setOpen] = useState<{ key: string; el: HTMLElement } | null>(null);
  useEffect(() => {
    const root = container?.querySelector<HTMLElement>('.slide-content-wrapper');
    if (!root || !remarks.length) return undefined;
    const measure = () => {
      const W = root.offsetWidth;
      const H = root.offsetHeight;
      // how large the slide is on the screen (every transform above it): a pin never smaller than PIN_SCREEN there
      const scale = root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1;
      const P = Math.max(PIN, Math.round(PIN_SCREEN / Math.max(scale, 0.05)));
      const gap = Math.max(4, Math.round(P / 8));
      const taken: Rect[] = [];
      let looseReview = 0;
      for (const it of avoid || []) { const b = anchorBox(root, it); taken.push(reviewSlot(b, W, b ? 0 : looseReview++)); }
      const free = (x: number, y: number) => x >= 0 && x + P <= W && !taken.some((t) => x < t.x + t.w - 1 && x + P > t.x + 1 && y < t.y + t.h - 1 && y + P > t.y + 1);
      let loose = 0;
      const pins = remarks.map((r): Pin => {
        const place = r.changed ? null : placeOf(root, r);
        let x = 0;
        let y = 0;
        if (place) {
          // after the words of the place's first line, centred on it; taken → the next to the right;
          // no room on the right → before the place, then over its upper left corner
          const f = place.first;
          y = Math.max(2, Math.min(H - P - 2, f.y + f.h / 2 - P / 2));
          const tries: number[] = [];
          for (let k = 0; k < 8; k++) tries.push(f.x + f.w + gap + k * (P + gap));
          for (let k = 0; k < 3; k++) tries.push(place.box.x - gap - P - k * (P + gap));
          x = tries.find((c) => free(c, y)) ?? Math.max(2, Math.min(W - P - 2, place.box.x));
        } else {
          x = 8 + (P + gap) * loose++;
          y = H - P - 8;
        }
        taken.push({ x, y, w: P, h: P });
        return { key: remarkKey(r), r, x, y, box: place ? place.box : null, loose: !place };
      });
      setLayout({ pins, size: P });
    };
    // in the next frame, and again once the slide has settled (fonts, pictures, modules);
    // the slide's box (its fonts, a module growing) and the scaler around it (the panel resized → another scale)
    const raf = requestAnimationFrame(measure);
    const t = window.setTimeout(measure, 450);
    const ro = new ResizeObserver(() => measure());
    ro.observe(root);
    const scaler = container?.parentElement?.parentElement;
    if (scaler) ro.observe(scaler);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(t); ro.disconnect(); };
  }, [remarks, container, avoid]);

  const keys = useMemo(() => new Set(remarks.map(remarkKey)), [remarks]);
  const live = layout.pins.filter((p) => keys.has(p.key));
  const P = layout.size;
  const opened = open ? live.find((p) => p.key === open.key) || null : null;
  if (!live.length) return null;
  const hovered = hover ? live.find((p) => p.key === hover.key) || null : null;
  const framed = hovered || opened;

  return (
    <div className="mdp-remark-pins" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 41 }}>
      {framed?.box && (
        <div className="mdp-remark-frame" style={{ left: framed.box.x - 4, top: framed.box.y - 4, width: framed.box.w + 8, height: framed.box.h + 8, borderColor: framed.r.color || 'var(--app-accent)' }} />
      )}
      {live.map((p) => {
        const k = remarkKind(p.r.check, p.r.kind);
        return (
          <button
            key={p.key} type="button"
            className={`mdp-remark-pin mdp-interactive ${p.r.check}${p.loose ? ' loose' : ''}${p.r.changed ? ' changed' : ''}${open?.key === p.key ? ' on' : ''}`}
            data-remark={p.key} data-kind={p.r.kind} data-check={p.r.check} data-persona={p.r.persona}
            aria-label={t('{name} ({kind}): {line}', { name: p.r.title || p.r.persona, kind: t(k.label), line: plainText(p.r.line) })}
            onMouseEnter={(e) => setHover({ key: p.key, at: e.currentTarget.getBoundingClientRect() })} onMouseLeave={() => setHover((h) => (h?.key === p.key ? null : h))}
            onClick={(e) => { e.stopPropagation(); setHover(null); setOpen({ key: p.key, el: e.currentTarget }); }}
            style={{ left: p.x, top: p.y, width: P, height: P, ['--pin' as string]: `${P}px` }}
          >
            <PersonaAvatar persona={{ name: p.r.persona, title: p.r.title, color: p.r.color || '#607d8b', iconPath: p.r.iconPath }} size={Math.round(P * 0.8)} />
            <span className="mdp-remark-sign" aria-hidden>{k.glyph}</span>
          </button>
        );
      })}
      {hovered && hover && !opened && createPortal(
        <div className="mdp-remark-bubble" style={bubbleAt(hover.at)}>
          <div className="mdp-remark-bubble-head"><b>{hovered.r.title || hovered.r.persona}</b> · {t(remarkKind(hovered.r.check, hovered.r.kind).label)}</div>
          <div className="mdp-remark-bubble-line"><RichText text={hovered.r.line} /></div>
          {hovered.r.changed && <div className="mdp-remark-bubble-note">{t('the slide changed after this check')}</div>}
        </div>,
        document.body,
      )}
      <Popover
        open={!!opened} anchorEl={opened ? open?.el : null} onClose={() => setOpen(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { className: 'mdp-remark-pop', sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text)', border: '1px solid var(--app-border-strong)', maxWidth: 380 } } }}
      >
        {opened && <RemarkDetail r={opened.r} onReply={onReply ? () => { setOpen(null); onReply(opened.r); } : undefined} onOpenChecks={() => { setOpen(null); onOpenChecks(opened.r); }} onHide={() => { setOpen(null); onHidePersona(opened.r); }} />}
      </Popover>
    </div>
  );
};

/** The remarks of one previewed slide (MCP numbering) that the switches of "On the slide"
 *  let through (the preview's AI menu): the audience's, the presenter's, persona by persona. */
export const SlideRemarks: React.FC<{
  deck: string | null;
  slide: number;
  container: HTMLElement | null;
  /** the review items pinned on this slide: their pins' places are left free */
  avoid?: LocatedItem[];
  /** none: no Reply… (the deck has no review to keep a comment in) */
  onReply?: (r: SlideRemark) => void;
  onOpenChecks: (r: SlideRemark) => void;
  onHidePersona: (r: SlideRemark) => void;
}> = ({ deck, slide, ...rest }) => {
  const all = useSlideRemarks(deck, slide);
  const layer = useSlideLayer();
  const shown = useMemo(() => all.filter((r) => (r.check === 'audience' ? layer.audience : layer.presenter)
    && !layer.hidden.includes(personaKey(r.check, r.persona))), [all, layer]);
  if (!shown.length) return null;
  return <RemarkPins remarks={shown} {...rest} />;
};

/** Where the hover bubble goes (on the page, the screen's px): beside the pin, kept in the window. */
function bubbleAt(at: DOMRect): React.CSSProperties {
  const room = 300;
  const right = at.right + 8 + room <= window.innerWidth;
  return {
    position: 'fixed', zIndex: 1600, top: Math.max(4, Math.min(window.innerHeight - 90, at.top - 2)),
    ...(right ? { left: at.right + 8 } : { right: Math.max(4, window.innerWidth - at.left + 8) }),
  };
}

const RemarkDetail: React.FC<{ r: SlideRemark; onReply?: () => void; onOpenChecks: () => void; onHide: () => void }> = ({ r, onReply, onOpenChecks, onHide }) => {
  useLang();
  const k = remarkKind(r.check, r.kind);
  const nums = r.check === 'audience'
    ? (r.value != null
      ? (r.goal != null ? t('predicted {value} / target {goal} on this slide', { value: r.value, goal: r.goal }) : t('predicted {value} on this slide', { value: r.value }))
      : '')
    : (r.comfort != null
      ? (r.goal != null
        ? t('comfort {comfort} / {goal} · mastery {mastery}', { comfort: r.comfort, goal: r.goal, mastery: r.mastery ?? '—' })
        : t('comfort {comfort} · mastery {mastery}', { comfort: r.comfort, mastery: r.mastery ?? '—' }))
      : '');
  const short = r.check === 'audience' ? r.value != null && r.goal != null && r.value < r.goal : r.comfort != null && r.goal != null && r.comfort < r.goal;
  return (
    // a click in here must not reach the slide under it (the popover is in a portal, but React
    // passes its events up the React tree — through the preview's slide)
    <div className="mdp-remark-detail" data-remark-detail={remarkKey(r)} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
      <div className="mdp-remark-detail-head">
        <PersonaAvatar persona={{ name: r.persona, title: r.title, color: r.color || '#607d8b', iconPath: r.iconPath }} size={34} />
        <div>
          <div className="mdp-remark-detail-name">{r.title || r.persona}</div>
          <div className="mdp-remark-detail-sub">{r.check === 'audience' ? t('audience persona') : t('presenter')} · <span className={`mdp-remark-kind ${r.check}`}>{k.glyph} {t(k.label)}</span></div>
        </div>
      </div>
      <div className="mdp-remark-detail-line"><RichText text={r.line} /></div>
      {r.quote && <div className="mdp-remark-detail-quote">「{r.quote}」</div>}
      {r.detail && <div className="mdp-remark-detail-body"><RichText text={r.detail} block /></div>}
      {nums && <div className={`mdp-remark-detail-nums${short ? ' short' : ''}`}>{short ? '▼ ' : ''}{nums}</div>}
      {r.changed && <div className="mdp-remark-detail-note">{t('The slide changed after this check — what it points at may have moved or gone.')}</div>}
      <div className="mdp-remark-detail-acts">
        {onReply && <Button size="small" variant="contained" onClick={onReply} data-act="remark-reply" sx={{ textTransform: 'none' }}>{t('Reply…')}</Button>}
        <Button size="small" onClick={onOpenChecks} data-act="remark-checks" sx={{ textTransform: 'none' }}>{t('Open in Checks')}</Button>
        <Button size="small" onClick={onHide} data-act="remark-hide" sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }}>{t('Hide {name}', { name: r.title || r.persona })}</Button>
      </div>
    </div>
  );
};

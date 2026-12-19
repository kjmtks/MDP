import React from 'react';
import { RichText } from '../../review/RichText';
import type { StoryApplyResult, StoryOp, StorySel, StoryView } from './storyTypes';
import { fieldOf, kindColor } from './storyTypes';
import { pageLabel, pagesLabel } from './storyText';
import { t, useLang } from '../../../i18n';

/** The story as a list: the beats in the deck's order (the route), each with its pages,
 *  its knowledge and the fields the presenter reads; the branches where they stand.
 *  ↑ ↓ move a beat with its slides. */
export const StoryList: React.FC<{
  view: StoryView;
  sel: StorySel;
  currentBeat: string | null;
  currentSlide: number | null;
  busy: boolean;
  apply(ops: StoryOp[], label: string): Promise<StoryApplyResult | null>;
  onSelect(sel: StorySel): void;
  onGoto(slide: number): void;
}> = ({ view, sel, currentBeat, currentSlide, busy, apply, onSelect, onGoto }) => {
  useLang();
  const items = [
    ...view.beats.map((b) => ({ kind: 'beat' as const, slide: b.slide, b })),
    ...view.branches.map((x) => ({ kind: 'branch' as const, slide: x.slide, x })),
  ].sort((a, b) => a.slide - b.slide);
  const beats = view.beats;
  return (
    <div className="mdp-story-list" role="list">
      {items.map((it) => {
        if (it.kind === 'branch') {
          const x = it.x;
          const on = sel?.kind === 'branch' && sel.id === x.id;
          return (
            <div key={`x-${x.id}`} role="listitem" className={`mdp-story-li branch${on ? ' sel' : ''}`} onClick={() => onSelect({ kind: 'branch', id: x.id })} data-branch={x.id}>
              <span className="mdp-story-badge branch">⑂</span>
              <div className="mdp-story-li-body">
                <div className="mdp-story-li-head">
                  <b>{x.title || t('(untitled)')}</b>
                  {x.slides.length > 0 && <button type="button" className="mdp-story-page" data-peek-slide={x.slide} onClick={(e) => { e.stopPropagation(); onGoto(x.slide); }}>{pagesLabel(view, x.slides)}</button>}
                </div>
                {x.purpose && <div className="mdp-story-li-field"><span className="k">{t('For')}</span> <RichText text={x.purpose} /></div>}
              </div>
            </div>
          );
        }
        const b = it.b;
        const i = beats.indexOf(b);
        const on = sel?.kind === 'beat' && sel.id === b.id;
        const q = fieldOf(b, 'question');
        const ins = fieldOf(b, 'insight');
        const link = fieldOf(b, 'link');
        return (
          <div key={b.id} role="listitem" className={`mdp-story-li${on ? ' sel' : ''}${b.id === currentBeat ? ' cur' : ''}${b.skeleton ? ' skel' : ''}`}
            style={{ '--kind': kindColor(b.kind) } as React.CSSProperties} onClick={() => onSelect({ kind: 'beat', id: b.id })} data-beat={b.id}>
            <span className="mdp-story-badge">{b.n}</span>
            <div className="mdp-story-li-body">
              <div className="mdp-story-li-head">
                {b.kind && <span className="mdp-story-kind">{b.kind}</span>}
                <b className="t"><RichText text={b.title || t('(untitled)')} /></b>
                {b.slides.map((s) => (
                  <button key={s} type="button" className={`mdp-story-page${s === currentSlide ? ' cur' : ''}`} data-peek-slide={s}
                    data-peek-caption={`${pageLabel(view, s)} — ${view.slides[s - 1]?.heading || t('(no heading)')}`}
                    onClick={(e) => { e.stopPropagation(); onGoto(s); }}>{pageLabel(view, s)}</button>
                ))}
              </div>
              {b.knowledge.length > 0 && (
                <div className="mdp-story-li-know">
                  {b.knowledge.map((e, k) => <span key={k} className={`mdp-story-tag${!e.ref ? ' local' : !e.known ? ' bad' : ''}`}>{e.label || e.raw}</span>)}
                </div>
              )}
              {q && <div className="mdp-story-li-field q"><span className="k">?</span> <RichText text={q} /></div>}
              {ins && <div className="mdp-story-li-field lands"><span className="k">✓</span> <RichText text={ins} /></div>}
              {link && <div className="mdp-story-li-field link"><span className="k">→</span> <RichText text={link} /></div>}
              {b.skeleton && <div className="mdp-story-li-field"><i>{t('No slide made yet')}</i></div>}
            </div>
            <div className="mdp-story-li-moves" onClick={(e) => e.stopPropagation()}>
              <button type="button" disabled={busy || i === 0} aria-label={t('Earlier')} title={t('Earlier (with its slides)')}
                onClick={() => void apply([{ op: 'moveBeat', id: b.id, after: i >= 2 ? beats[i - 2].id : null }], t('move {name}', { name: b.title }))}>▲</button>
              <button type="button" disabled={busy || i === beats.length - 1} aria-label={t('Later')} title={t('Later (with its slides)')}
                onClick={() => void apply([{ op: 'moveBeat', id: b.id, after: beats[i + 1].id }], t('move {name}', { name: b.title }))}>▼</button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

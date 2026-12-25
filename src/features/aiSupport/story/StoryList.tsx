import React from 'react';
import { RichText } from '../../review/RichText';
import type { MapNode, StoryApplyResult, StoryOp, StorySel, StoryView } from './storyTypes';
import { kindColor } from './storyTypes';
import { DEPTH_DOTS, TAG_MARK, pageLabel, pagesLabel, planText, tagLabel } from './storyText';
import { t, useLang } from '../../../i18n';

/** The story as a list: the route's steps in the deck's order, each with its number, its
 *  node (and what the graph says of it in one line), its pages and its side paths; the
 *  branches where they stand. ▲ ▼ move a step (with its slides when it is alone on them). */
export const StoryList: React.FC<{
  view: StoryView;
  sel: StorySel;
  currentStep: string | null;
  currentSlide: number | null;
  busy: boolean;
  apply(ops: StoryOp[], label: string): Promise<StoryApplyResult | null>;
  onSelect(sel: StorySel): void;
  onGoto(slide: number): void;
}> = ({ view, sel, currentStep, currentSlide, busy, apply, onSelect, onGoto }) => {
  useLang();
  const nodeOf = new Map<string, MapNode>(view.map.nodes.map((n) => [n.key, n]));
  const items = [
    ...view.steps.map((s) => ({ kind: 'step' as const, slide: s.slide, order: s.n, s })),
    ...view.branches.map((x) => ({ kind: 'branch' as const, slide: x.slide, order: 1e6 + x.n, x })),
  ].sort((a, b) => a.slide - b.slide || a.order - b.order);
  const steps = view.steps;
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
                  {x.fromStep != null && <span className="mdp-ai-muted">{t('from step {n}', { n: x.fromStep })}</span>}
                  {x.slides.length > 0 && <button type="button" className="mdp-story-page" data-peek-slide={x.slide} onClick={(e) => { e.stopPropagation(); onGoto(x.slide); }}>{pagesLabel(view, x.slides)}</button>}
                </div>
                {x.purpose && <div className="mdp-story-li-field"><span className="k">{t('For')}</span> <RichText text={x.purpose} /></div>}
              </div>
            </div>
          );
        }
        const s = it.s;
        const i = steps.indexOf(s);
        const on = sel?.kind === 'step' && sel.key === s.key;
        const node = nodeOf.get(s.entry.key);
        return (
          <div key={s.key} role="listitem" className={`mdp-story-li${on ? ' sel' : ''}${s.key === currentStep ? ' cur' : ''}${s.skeleton ? ' skel' : ''}${!s.entry.ref ? ' local' : ''}`}
            style={{ '--kind': kindColor(node?.kind) } as React.CSSProperties} onClick={() => onSelect({ kind: 'step', key: s.key })} data-step={s.key}>
            <span className="mdp-story-badge">{s.n}</span>
            <div className="mdp-story-li-body">
              <div className="mdp-story-li-head">
                {node?.kind && <span className="mdp-story-kind">{node.kind}</span>}
                <b className={`t${!s.entry.ref ? ' local' : !s.entry.known ? ' bad' : ''}`}><RichText text={s.entry.label || s.entry.raw} /></b>
                {s.entry.ref && <span className="mdp-ai-muted mdp-story-ref">#{s.entry.ref}</span>}
                {s.entry.note && <span className="mdp-ai-muted">（{s.entry.note}）</span>}
                {s.slides.map((x) => (
                  <button key={x} type="button" className={`mdp-story-page${x === currentSlide ? ' cur' : ''}`} data-peek-slide={x}
                    data-peek-caption={`${pageLabel(view, x)} — ${view.slides[x - 1]?.heading || t('(no heading)')}`}
                    onClick={(e) => { e.stopPropagation(); onGoto(x); }}>{pageLabel(view, x)}</button>
                ))}
              </div>
              {node?.summary && <div className="mdp-story-li-field"><RichText text={node.summary} /></div>}
              {((s.deckTags || []).length > 0 || s.plan) && (
                <div className="mdp-story-li-know" data-part="li-tags-plan">
                  {(s.deckTags || []).map((tg) => (
                    <span key={tg.kind} className={`mdp-story-tagkind small on ${tg.builtin ? `k-${tg.builtin}` : 'k-own'}`} title={tg.note || ''}>
                      {tg.builtin ? `${TAG_MARK[tg.builtin]} ` : ''}{tagLabel(tg)}
                    </span>
                  ))}
                  {s.plan && (
                    <span className="mdp-story-planchip" data-part="li-plan" title={t('Its plan')}>
                      {s.plan.depth && <span className="dots" aria-hidden>{DEPTH_DOTS[s.plan.depth]}</span>}{planText(s.plan)}
                    </span>
                  )}
                </div>
              )}
              {s.sidePaths.length > 0 && (
                <div className="mdp-story-li-know">
                  {s.sidePaths.map((p, k) => (
                    <span key={k} className="mdp-story-tag side" title={t('A side path: kept in mind, no slide of its own')}>
                      ⤳ {p.path.map((e) => e.label || e.raw).join(' → ')}{p.label ? `（${p.label}）` : ''}
                    </span>
                  ))}
                </div>
              )}
              {s.beat && <div className="mdp-story-li-field"><i>{t('From the old beat {n}. {title}', { n: s.beat.n, title: s.beat.title || t('(untitled)') })}</i></div>}
              {s.skeleton && <div className="mdp-story-li-field"><i>{t('No slide made yet')}</i></div>}
            </div>
            <div className="mdp-story-li-moves" onClick={(e) => e.stopPropagation()}>
              <button type="button" disabled={busy || i === 0 || !!view.oldBeats} aria-label={t('Earlier')} title={t('Earlier (with its slides when it is alone on them)')}
                onClick={() => void apply([{ op: 'moveStep', step: s.key, after: i >= 2 ? steps[i - 2].key : null }], t('move step {n}', { n: s.n }))}>▲</button>
              <button type="button" disabled={busy || i === steps.length - 1 || !!view.oldBeats} aria-label={t('Later')} title={t('Later (with its slides when it is alone on them)')}
                onClick={() => void apply([{ op: 'moveStep', step: s.key, after: steps[i + 1].key }], t('move step {n}', { n: s.n }))}>▼</button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

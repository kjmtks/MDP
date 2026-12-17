import React, { useMemo } from 'react';
import { RichText } from '../../review/RichText';
import type { StoryNode, StoryOp, StoryResult, StoryView } from './storyTypes';
import { KIND_NONE_COLOR, QUESTION_LABEL, kindInfo, questionOf } from './storyTypes';
import type { StorySel } from './StoryGraph';
import { t, useLang } from '../../../i18n';

interface Props {
  view: StoryView;
  sel: StorySel;
  current: string | null;
  busy: boolean;
  apply(ops: StoryOp[], label: string): Promise<StoryResult | null>;
  onSelect(sel: StorySel): void;
  onGoto(slide: number): void;
}

const LANDS = /^(腹落ち|takeaway|lands?)$/i;
const LINK = /^(つなぎ|link|transition)$/i;

/** The story as a list, in the order of its main line (then what is off it), every
 *  field of a step shown (the audience's question ?, what lands ✓, the link to the next
 *  →, the others by name) — the old Flow tab's view, editable: ↑ ↓ move a node (on an
 *  explicit main line it moves there too; in a file read in written order the written
 *  order IS the main line). */
export const StoryList: React.FC<Props> = ({ view, sel, current, busy, apply, onSelect, onGoto }) => {
  useLang();
  const order = useMemo(() => {
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    const main = view.analysis.summary.mainLine.map((id) => byId.get(id)).filter(Boolean) as StoryNode[];
    const rest = view.nodes.filter((n) => !main.includes(n));
    return { main, rest };
  }, [view]);
  const nextOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const e of view.edges) if (e.type === 'main') { if (!m.has(e.from)) m.set(e.from, []); m.get(e.from)!.push(e.to); }
    return m;
  }, [view]);
  const all = [...order.main, ...order.rest];

  const row = (n: StoryNode, i: number, list: StoryNode[]) => {
    const color = kindInfo(n.kind)?.color || KIND_NONE_COLOR;
    const q = questionOf(n);
    const landsKey = Object.keys(n.fields).find((k) => LANDS.test(k) && n.fields[k]);
    const linkKey = Object.keys(n.fields).find((k) => LINK.test(k) && n.fields[k]);
    const others = Object.keys(n.fields).filter((k) => n.fields[k] && !QUESTION_LABEL.test(k) && !LANDS.test(k) && !LINK.test(k));
    const isSel = sel?.kind === 'node' && sel.id === n.id;
    const gi = all.indexOf(n);
    const prevNode = gi > 0 ? all[gi - 1] : null;
    const nextNode = gi + 1 < all.length ? all[gi + 1] : null;
    // the main line does not go on to the row below: say so
    const nx = nextOf.get(n.id) || [];
    const below = list[i + 1];
    const breakNote = list === order.main && below && !nx.includes(below.id) ? t('the main line does not go on from here to the next row') : '';
    return (
      <React.Fragment key={n.id}>
        <div className={`mdp-story-li${isSel ? ' sel' : ''}${current === n.id ? ' cur' : ''}`} style={{ '--kind': color } as React.CSSProperties}
          onClick={() => onSelect({ kind: 'node', id: n.id })} data-node={n.id}>
          <div className="mdp-story-li-body">
            <div className="mdp-story-node-head">
              {n.kindLabel && <span className="mdp-story-kind" style={{ color }}>{n.kindLabel}</span>}
              {n.num && <span className="mdp-story-num">{n.num}</span>}
              <span style={{ flex: 1 }} />
              {n.slides.map((s) => (s.slide
                ? <button key={s.id} type="button" className="mdp-story-page" data-peek-slide={s.slide} data-peek-caption={`${s.page != null ? `p.${s.page}` : t('slide {slide}', { slide: s.slide })} — ${s.heading || t('(no heading)')}`} onClick={(e) => { e.stopPropagation(); onGoto(s.slide!); }}>{view.slides[s.slide - 1]?.cover ? t('cover') : s.page != null ? `p.${s.page}` : `s${s.slide}`}</button>
                : <span key={s.id} className="mdp-story-page bad">#{s.id}</span>))}
            </div>
            <div style={{ fontWeight: 600 }}>{n.title ? <RichText text={n.title} /> : <i>{t('(untitled)')}</i>}</div>
            {q && <div className="mdp-story-node-q" style={{ WebkitLineClamp: 4 }}><b>?</b><RichText text={q} /></div>}
            {others.map((k) => <div key={k} className="mdp-story-li-field" data-field={k}><span className="k">{k}</span> <RichText text={n.fields[k]} /></div>)}
            {landsKey && <div className="mdp-story-li-field lands" data-field={landsKey}><span className="k">✓</span> <RichText text={n.fields[landsKey]} /></div>}
            {linkKey && <div className="mdp-story-li-field link" data-field={linkKey}><span className="k">→</span> <RichText text={n.fields[linkKey]} /></div>}
          </div>
          <div className="mdp-story-li-moves">
            <button type="button" title={t('Move up')} disabled={busy || !prevNode}
              onClick={(e) => { e.stopPropagation(); if (prevNode) void apply([{ op: 'moveNode', id: n.id, after: gi >= 2 ? all[gi - 2].id : null }], t('move up')); }}>▲</button>
            <button type="button" title={t('Move down')} disabled={busy || !nextNode}
              onClick={(e) => { e.stopPropagation(); if (nextNode) void apply([{ op: 'moveNode', id: n.id, after: nextNode.id }], t('move down')); }}>▼</button>
          </div>
        </div>
        {breakNote && <div className="mdp-story-li-break">┆ {breakNote}</div>}
      </React.Fragment>
    );
  };

  return (
    <div className="mdp-story-list">
      {order.main.map((n, i) => row(n, i, order.main))}
      {order.rest.length > 0 && (
        <>
          <div className="mdp-ai-section-title">{order.main.length ? t('Off the main line') : t('Nodes')}</div>
          {order.rest.map((n, i) => row(n, i, order.rest))}
        </>
      )}
    </div>
  );
};

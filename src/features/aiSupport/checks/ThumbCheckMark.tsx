import React from 'react';
import { showAiPanel } from '../../../pages/EditorPage/dock/dockShared';
import { useCheckMark } from './checkMarks';
import './checks.css';
import { t, useLang } from '../../../i18n';

/** On a thumbnail: ▼ and a dot per audience persona this slide falls short for (their
 *  colours; the names in the tooltip). A click also shows the Checks panel. */
export const ThumbCheckMark: React.FC<{ deck: string | null; slide: number }> = ({ deck, slide }) => {
  useLang();
  const m = useCheckMark(deck, slide);
  if (!m) return null;
  const who = m.short.map((s) => `${s.name} (${s.value} / ${s.target})`).join(', ');
  const title = m.changed
    ? t('Below the target for {who} — the slide changed after the check. Click: the Checks panel.', { who })
    : t('Below the target for {who}. Click: the Checks panel.', { who });
  return (
    <div className={`mdp-thumb-chk${m.changed ? ' changed' : ''}`} title={title} aria-label={title} role="button" data-check-mark={slide} onClick={() => showAiPanel('checks')}>
      <span className="mdp-chk-short-mark" aria-hidden="true">▼</span>
      {m.short.slice(0, 5).map((s) => <span key={s.name} className="mdp-thumb-chk-dot" style={{ background: s.color || '#8a8f98' }} />)}
    </div>
  );
};

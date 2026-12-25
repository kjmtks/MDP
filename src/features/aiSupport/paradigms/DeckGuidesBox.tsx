import React, { useEffect, useState } from 'react';
import { Checkbox, CircularProgress, Tooltip } from '@mui/material';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { showAiPanel } from '../../../pages/EditorPage/dock/dockShared';
import { apiClient } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { useAiChangeVersion } from '../personas/usePersonas';
import type { PlanSetResult, PlanView } from '../personas/personaTypes';
import { gitLinkName } from '../../skills/skillTemplates';
import { t, tRich, useLang } from '../../../i18n';

// a paradigm or a skill (in a .mdp, or a git link's) may have changed
const GUIDE_RE = /(^|\/)\.mdp\/(paradigm|skills)\//;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Guide = PlanView['paradigms'][number];

/** "This deck follows" at the top of the AI Folder panel (2026-12-25, the author: 対応するタブ
 *  などで，どの…スキルを使うかを UI で選んでデッキに書き込むようにもしたい): every slide
 *  paradigm of the previewed deck's folders and every slide skill that is not `always`, ticked
 *  when the deck's meta page names it — `<!-- @paradigm a, b -->` (app/deckPlan.cjs; a skill
 *  named there is followed like a paradigm). A tick is one change of the deck in the editor
 *  (Ctrl+Z takes it back). `always` ones apply anyway. A page's own list is set in the Slide
 *  Plan panel. */
export const DeckGuidesBox: React.FC = () => {
  useLang();
  const p = usePreview();
  const ai = p.aiSupport;
  const deck = ai?.deckPath || null;
  const chainKey = (ai?.scopeDirs || []).join('\n');
  const deckTextFn = ai?.deckText;
  const version = useAiChangeVersion(GUIDE_RE);
  const slides = p.slides;
  const key = deck ? `${deck}\n${chainKey}` : '';
  const [state, setState] = useState<{ key: string; view: PlanView | null; error: string | null }>({ key: '', view: null, error: null });
  const [busy, setBusy] = useState(false);
  // read again when the deck is parsed again (its text changed), or a guide changes
  useEffect(() => {
    if (!deck) return undefined;
    let live = true;
    const timer = window.setTimeout(() => {
      const text = deckTextFn?.() ?? undefined;
      apiClient.aiCompute<PlanView>({ area: 'plan', op: 'view', deck, text, dirs: chainKey ? chainKey.split('\n') : [] })
        .then((view) => { if (live) setState({ key, view, error: null }); })
        .catch((e) => { if (live) setState({ key, view: null, error: errText(e) }); });
    }, 250);
    return () => { live = false; window.clearTimeout(timer); };
  }, [deck, chainKey, key, slides, version, deckTextFn]);
  if (!deck) return null;
  const view = state.key === key ? state.view : null;
  const error = state.key === key ? state.error : null;
  const editable = ai?.deckText() != null;
  const written = view && Array.isArray(view.deck.paradigms) ? view.deck.paradigms : [];
  const lc = (s: string) => s.toLowerCase();
  const named = new Set(written.map(lc));
  const guides = view ? view.paradigms : [];
  const unknown = written.filter((n) => !guides.some((g) => lc(g.name) === lc(n)));
  const ownPages = view ? view.slides.filter((s) => s.own.paradigms !== undefined).length : 0;

  const toggle = async (name: string, on: boolean) => {
    if (busy) return;
    const text = ai?.deckText();
    if (text == null) { notify(t('Open the deck in the editor to change what it follows.')); return; }
    const next = on ? [...written.filter((n) => lc(n) !== lc(name)), name] : written.filter((n) => lc(n) !== lc(name));
    setBusy(true);
    try {
      const r = await apiClient.aiCompute<PlanSetResult>({ area: 'plan', op: 'set', text, slide: 0, change: { paradigms: next.length ? next : null } });
      if (r.changed && r.edit && !ai?.applyDeckEdit(text, r.edit)) notify(t('The deck changed meanwhile — try again.'));
    } catch (e) { reportError(t('Could not change what the deck follows.'), { detail: e }); } finally { setBusy(false); }
  };
  const row = (g: Guide) => {
    const on = g.always || named.has(lc(g.name));
    return (
      <div key={`${g.kind}:${g.name}`} className="mdp-deck-guide" data-guide={g.name} data-kind={g.kind || 'paradigm'}>
        <Checkbox size="small" sx={{ p: 0.25 }} checked={on} disabled={busy || !editable || g.always}
          onChange={(e) => void toggle(g.name, e.target.checked)}
          inputProps={{ 'aria-label': t('Follow {name}', { name: g.name }) }} />
        <span className="mdp-deck-guide-text">
          <span className="mdp-deck-guide-name">
            {g.name}
            {g.link && <Tooltip title={t('From the git link {name} — read only', { name: gitLinkName(g.link) })}><LockOutlinedIcon sx={{ fontSize: 12 }} /></Tooltip>}
            {g.always && <span className="mdp-ai-hint">{t('always')}</span>}
          </span>
          <span className="mdp-ai-hint mdp-deck-guide-desc" title={g.description}>{g.description || t('No description')}</span>
        </span>
      </div>
    );
  };
  const pars = guides.filter((g) => g.kind !== 'skill');
  const sks = guides.filter((g) => g.kind === 'skill');
  return (
    <div className="mdp-ai-card mdp-deck-guides" data-part="deck-guides" style={{ marginBottom: 10 }}>
      <div className="mdp-ai-section-title" style={{ marginTop: 0 }}>{tRich('This deck follows (<0>@paradigm</0>)', { 0: <code /> })}</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 4 }}>
        {tRich('Tick the slide paradigms and skills {deck} follows: written on its meta page as <0>@paradigm</0>. An AI reads them before writing its slides and checks the slides against them.', { 0: <code /> }, { deck: deck.split('/').pop() || deck })}
      </div>
      {error && <div className="mdp-ai-hint" style={{ color: 'var(--app-danger, #d32f2f)' }}>{error}</div>}
      {!view && !error && <CircularProgress size={14} />}
      {view && !editable && (
        <div className="mdp-ai-hint" style={{ color: 'var(--app-warning, #b26a00)' }}>
          {t('Open the deck in the editor to change what it follows.')}{' '}
          <button type="button" className="mdp-ai-link" onClick={() => ai?.openFile(deck)}>{t('Open')}</button>
        </div>
      )}
      {view && !guides.length && <div className="mdp-ai-hint">{t('No slide paradigm or skill for this deck\'s folders yet.')}</div>}
      {pars.length > 0 && <div className="mdp-deck-guides-group">{t('Slide paradigms')}</div>}
      {pars.map(row)}
      {sks.length > 0 && <div className="mdp-deck-guides-group">{t('Slide skills')}</div>}
      {sks.map(row)}
      {unknown.map((n) => (
        <div key={`unknown:${n}`} className="mdp-deck-guide bad" data-guide={n} data-kind="unknown">
          <Checkbox size="small" sx={{ p: 0.25 }} checked disabled={busy || !editable} onChange={() => void toggle(n, false)} inputProps={{ 'aria-label': t('Take {name} out', { name: n }) }} />
          <span className="mdp-deck-guide-text">
            <span className="mdp-deck-guide-name">{n}</span>
            <span className="mdp-ai-hint">{t('Not found for this deck\'s folders — untick to take it out of @paradigm.')}</span>
          </span>
        </div>
      ))}
      {ownPages > 0 && (
        <div className="mdp-ai-hint" style={{ marginTop: 4 }}>
          {tRich('{n} page(s) name their own (<0>Slide Plan</0>).', { 0: <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('slidePlan')} /> }, { n: ownPages })}
        </div>
      )}
    </div>
  );
};

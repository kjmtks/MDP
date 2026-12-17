import React, { useEffect, useState } from 'react';
import { Button, Checkbox, CircularProgress, FormControlLabel, IconButton, MenuItem, Popover, TextField, Tooltip } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { showAiPanel } from '../../../pages/EditorPage/dock/dockShared';
import { apiClient } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { PersonaAvatar } from './PersonaAvatar';
import { useAiChangeVersion } from './usePersonas';
import type { PlanChange, PlanSetResult, PlanTarget, PlanView } from './personaTypes';
import './personas.css';
import { t, tRich, useLang } from '../../../i18n';

type Col = 'audience' | 'presenter' | 'paradigms';
interface Row {
  slide: number;            // 0 = the meta page (the deck's default)
  label: string;
  page?: number;
  hidden?: boolean;
  cover?: boolean;
  audience: PlanTarget[];
  audienceOwn: boolean;     // written on this page
  audienceNone: boolean;
  presenter: PlanTarget | null;
  presenterOwn: boolean;
  presenterNone: boolean;
  paradigms: string[];
  paradigmsOwn: boolean;
  paradigmsNone: boolean;
}
const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.82rem' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-muted)', fontSize: '0.8rem' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
};
const popPaper = { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text)', border: '1px solid var(--app-border-subtle)', p: 1.5, minWidth: 250, maxWidth: 360 } };
const PERSONA_OR_PARADIGM = /(^|\/)\.mdp\/(audience-persona|presenter-persona|audience|paradigm)\//;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function rowsOf(v: PlanView): Row[] {
  const d = v.deck;
  const deckRow: Row = {
    slide: 0, label: t('Deck default'),
    audience: d.effective.audience, audienceOwn: Array.isArray(d.audience) || d.audience === 'none', audienceNone: d.audience === 'none',
    presenter: d.effective.presenter, presenterOwn: !!d.presenter, presenterNone: d.presenter === 'none',
    paradigms: d.effective.paradigms, paradigmsOwn: !!d.paradigms, paradigmsNone: d.paradigms === 'none',
  };
  return [deckRow, ...v.slides.map((s) => ({
    slide: s.slide, label: s.heading || (s.cover ? t('Cover') : t('Slide {slide}', { slide: s.slide })), page: s.page, hidden: s.hidden, cover: s.cover,
    audience: s.audience, audienceOwn: s.audienceFrom === 'slide', audienceNone: s.own.audience === 'none',
    presenter: s.presenter, presenterOwn: s.presenterFrom === 'slide', presenterNone: s.own.presenter === 'none',
    paradigms: s.paradigms, paradigmsOwn: s.paradigmsFrom === 'slide', paradigmsNone: s.own.paradigms === 'none',
  }))];
}

/** The Slide Plan panel: for every page of the previewed deck, which audience personas
 *  it is for and the satisfaction it should exceed for each, its presenter persona and
 *  its slide paradigms. All of it lives IN THE DECK as directives (`@audience`,
 *  `@presenter-persona`, `@paradigm` — on the meta page = the deck's default, on a
 *  slide = that slide's own); app/deckPlan.cjs reads and writes them, so a cell
 *  changed here is one undoable edit in the editor. Faded = inherited, bold = written
 *  on that page. */
export const SlidePlanSection: React.FC = () => {
  useLang();
  const p = usePreview();
  const ai = p.aiSupport;
  const deck = ai?.deckPath || null;
  const chainKey = (ai?.scopeDirs || []).join('\n');
  const deckTextFn = ai?.deckText;
  const version = useAiChangeVersion(PERSONA_OR_PARADIGM);
  const [state, setState] = useState<{ key: string; view: PlanView | null; error: string | null }>({ key: '', view: null, error: null });
  const [pop, setPop] = useState<{ el: HTMLElement; row: Row; col: Col } | null>(null);
  const slides = p.slides;
  const key = deck ? `${deck}\n${chainKey}` : '';
  // read again when the deck is parsed again (its text changed), or a persona / paradigm
  useEffect(() => {
    if (!deck) return undefined;
    let live = true;
    const t = window.setTimeout(() => {
      const text = deckTextFn?.() ?? undefined;
      apiClient.aiCompute<PlanView>({ area: 'plan', op: 'view', deck, text, dirs: chainKey ? chainKey.split('\n') : [] })
        .then((view) => { if (live) setState({ key, view, error: null }); })
        .catch((e) => { if (live) setState({ key, view: null, error: errText(e) }); });
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [deck, chainKey, key, slides, version, deckTextFn]);

  if (!deck) return <div className="mdp-ai-pad mdp-ai-muted">{tRich('Preview a deck (<0>.slide.md</0>) to plan its pages.', { 0: <code /> })}</div>;
  const view = state.key === key ? state.view : null;
  const error = state.key === key ? state.error : null;
  if (error) return <div className="mdp-ai-pad"><div className="mdp-ai-hint" style={{ color: 'var(--app-danger, #d32f2f)' }}>{error}</div></div>;
  if (!view) return <div className="mdp-ai-pad"><CircularProgress size={16} /></div>;

  const editable = ai?.deckText() != null;
  const rows = rowsOf(view);
  const known = new Set(view.personas.audience.map((x) => x.name.toLowerCase()));
  // the folder's audience personas, then names the deck uses that the folder lacks
  const extra = [...new Set(rows.flatMap((r) => r.audience.map((a) => a.name)).filter((n) => !known.has(n.toLowerCase())))];
  const cols = [...view.personas.audience.map((x) => ({ name: x.name, persona: x })), ...extra.map((name) => ({ name, persona: null }))];
  const current = (p.currentSlideIndex ?? -1) + 1;
  const ja = /[぀-ヿ一-鿿]/.test(view.slides.map((s) => s.heading).join(''));

  const apply = async (row: Row, change: PlanChange) => {
    const text = ai?.deckText();
    if (text == null) { notify(t('Open the deck in the editor to change its plan.')); return; }
    try {
      const r = await apiClient.aiCompute<PlanSetResult>({ area: 'plan', op: 'set', text, slide: row.slide, change });
      if (!r.changed || !r.edit) return;
      if (!ai?.applyDeckEdit(text, r.edit)) notify(t('The deck changed meanwhile — try again.'));
    } catch (e) { reportError(t('Could not change the plan.'), { detail: e }); }
  };
  const copyRequest = async () => {
    const text = ja
      ? `MDP のデッキ ${deck} の各スライドに，聴衆ペルソナ（期待満足度つき），発表者ペルソナ，スライドパラダイムを割り当ててください。list_personas と list_paradigms でフォルダの物を，get_slide_plan で今の割り当てを見て，デッキ全体の既定はメタページに，それと違うスライドだけそのスライドに，set_slide_plan で書いてください。期待満足度は，そのスライドがそのペルソナに届けたい程度です（低くてもよい: 聴いているが満足は求めない人）。`
      : `Assign to every slide of the MDP deck ${deck} its audience personas (with the satisfaction it should exceed for each), its presenter persona and its slide paradigms: see the folder's with list_personas and list_paradigms and the current plan with get_slide_plan, write the deck's default on the meta page and, only where a slide differs, that slide's own, with set_slide_plan. A low target is fine: someone who may listen but is not the one the slide is for.`;
    try { await navigator.clipboard.writeText(text); notify(t('Copied a request for your AI client.')); } catch (e) { reportError(t('Could not copy.'), { detail: e }); }
  };

  const audCell = (row: Row, name: string) => {
    const hit = row.audience.find((a) => a.name.toLowerCase() === name.toLowerCase());
    const cls = `mdp-plan-cell${row.audienceOwn ? ' own' : ''}${row.audienceNone ? ' none' : ''}${hit ? '' : ' off'}`;
    const shown = row.audienceNone ? t('none') : hit ? String(hit.target) : '—';
    const fromPersona = hit?.targetFrom === 'persona';
    const why = row.audienceNone ? t('No audience check on this page')
      : !hit ? t('Not for this page')
        : row.audienceOwn ? (fromPersona ? t('{target}% (the persona\'s target)', { target: hit.target }) : `${hit.target}%`)
          : row.slide ? (fromPersona ? t('{target}% (the persona\'s target) — the deck\'s', { target: hit.target }) : t('{target}% — the deck\'s', { target: hit.target }))
            : (fromPersona ? t('{target}% (the persona\'s target) — the folder\'s default', { target: hit.target }) : t('{target}% — the folder\'s default', { target: hit.target }));
    return <button type="button" className={cls} title={why} onClick={(e) => setPop({ el: e.currentTarget, row, col: 'audience' })} data-cell={`a:${row.slide}:${name}`}>{shown}</button>;
  };

  return (
    <div className="mdp-plan" data-deck={deck}>
      <div className="mdp-plan-bar">
        <span style={{ fontWeight: 700 }}>{deck.split('/').pop()}</span>
        <span className="mdp-ai-hint">{t('Satisfaction a page should exceed, per persona — faded = inherited, bold = set on that page.')}</span>
        <div style={{ flex: 1 }} />
        <Tooltip title={t('Copy a request to plan this deck, for your AI client')}><IconButton size="small" onClick={() => void copyRequest()} aria-label={t('Copy a request to plan this deck')}><ContentCopyIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
      </div>
      {!editable && (
        <div className="mdp-ai-pad mdp-ai-hint" style={{ borderBottom: '1px solid var(--app-border)' }}>
          {t('The plan is written into the deck: open it in the editor to change it.')}{' '}
          <button type="button" className="mdp-ai-link" onClick={() => ai?.openFile(deck)}>{t('Open')}</button>
        </div>
      )}
      {!view.personas.audience.length && !view.personas.presenter.length && (
        <div className="mdp-ai-pad mdp-ai-hint">
          {tRich('This folder has no personas yet. <0>Make them in Personas</0>.', { 0: <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('personas')} /> })}
        </div>
      )}
      <div className="mdp-plan-scroll">
        <table className="mdp-plan-table">
          <thead>
            <tr>
              <th className="mdp-plan-page">{t('Page')}</th>
              {cols.map((c) => (
                <th key={c.name} title={c.persona ? `${c.persona.title}${c.persona.summary ? ` — ${c.persona.summary}` : ''}` : t('"{name}" is not an audience persona of this folder', { name: c.name })}>
                  <span className="mdp-plan-head" onClick={() => c.persona && showAiPanel('personas', { kind: 'audience', name: c.name })} role={c.persona ? 'button' : undefined}>
                    {c.persona ? <PersonaAvatar persona={c.persona} size={22} version={version} /> : <span style={{ color: 'var(--app-warning, #b26a00)' }}>⚠</span>}
                    <span>{c.persona?.title || c.name}</span>
                  </span>
                </th>
              ))}
              {!cols.length && <th className="mdp-ai-hint">{t('Audience')}</th>}
              <th className="mdp-plan-sep">{t('Presenter')}</th>
              <th style={{ textAlign: 'left' }}>{t('Paradigms')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.slide} className={`mdp-plan-row${row.slide === 0 ? ' deck' : ''}${row.slide === current ? ' current' : ''}${row.hidden ? ' hidden' : ''}`} data-slide={row.slide}>
                <td className="mdp-plan-page" title={row.label} onClick={() => row.slide && p.gotoSlide?.(row.slide - 1)}>
                  {row.slide === 0
                    ? <span>{tRich('Deck default <0>(meta page)</0>', { 0: <span className="mdp-ai-hint" /> })}</span>
                    : <><span className="mdp-plan-pagenum">{row.cover ? t('cover') : (row.hidden ? t('hidden') : `p.${row.page}`)}</span>{row.label}</>}
                </td>
                {cols.map((c) => <td key={c.name}>{audCell(row, c.name)}</td>)}
                {!cols.length && <td>{audCell(row, '')}</td>}
                <td className="mdp-plan-sep">
                  <button type="button" className={`mdp-plan-cell${row.presenterOwn ? ' own' : ''}${row.presenterNone ? ' none' : ''}${row.presenter ? '' : ' off'}`}
                    onClick={(e) => setPop({ el: e.currentTarget, row, col: 'presenter' })} data-cell={`p:${row.slide}`}
                    title={row.presenterNone ? t('No presenter check on this page') : (row.presenter ? `${row.presenter.name}: ${row.presenter.target}%` : t('No presenter persona'))}>
                    {row.presenterNone ? t('none') : row.presenter ? `${row.presenter.name} ${row.presenter.target}` : '—'}
                  </button>
                </td>
                <td style={{ textAlign: 'left' }}>
                  <button type="button" className={`mdp-plan-cell paradigms${row.paradigmsOwn ? ' own' : ''}${row.paradigmsNone ? ' none' : ''}${row.paradigms.length ? '' : ' off'}`}
                    onClick={(e) => setPop({ el: e.currentTarget, row, col: 'paradigms' })} data-cell={`g:${row.slide}`}
                    title={row.paradigms.join(', ') || t('No paradigm')}>
                    {row.paradigmsNone && !row.paradigms.length ? t('none') : row.paradigms.join(', ') || '—'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.problems.length > 0 && (
        <div className="mdp-plan-problems">
          {view.problems.map((pr, i) => (
            <div key={i} className="mdp-ai-row" style={{ alignItems: 'flex-start' }}>
              <span style={{ color: 'var(--app-warning, #b26a00)' }}>⚠</span>
              <button type="button" className="mdp-ai-link" onClick={() => pr.slide && p.gotoSlide?.(pr.slide - 1)}>{pr.slide ? t('slide {slide}', { slide: pr.slide }) : t('meta page')}</button>
              <span>{pr.message}</span>
            </div>
          ))}
        </div>
      )}
      <Popover open={!!pop} anchorEl={pop?.el} onClose={() => setPop(null)} transitionDuration={0}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} slotProps={{ paper: popPaper }}>
        {pop && (
          <CellEditor key={`${pop.row.slide}:${pop.col}`} view={view} row={pop.row} col={pop.col} editable={editable}
            onApply={(change) => { void apply(pop.row, change); setPop(null); }} />
        )}
      </Popover>
    </div>
  );
};

/** The editor of one page's audience, presenter or paradigms. */
const CellEditor: React.FC<{ view: PlanView; row: Row; col: Col; editable: boolean; onApply: (change: PlanChange) => void }> = ({ view, row, col, editable, onApply }) => {
  useLang();
  const deckRow = row.slide === 0;
  const inheritLabel = deckRow ? t('Use the folder\'s default') : t('Same as the deck');
  const where = deckRow ? t('the deck (every page that sets none)') : row.page ? `p.${row.page}` : row.cover ? t('the cover') : t('slide {slide}', { slide: row.slide });
  // audience: every persona, ticked when the page has it now
  const [aud, setAud] = useState(() => {
    const names = [...view.personas.audience.map((x) => x.name), ...row.audience.map((a) => a.name)];
    const uniq = [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];
    return uniq.map((name) => {
      const hit = row.audience.find((a) => a.name.toLowerCase() === name.toLowerCase());
      const persona = view.personas.audience.find((x) => x.name.toLowerCase() === name.toLowerCase());
      return { name, on: !!hit && !row.audienceNone, value: hit && hit.targetFrom !== 'persona' ? String(hit.target) : '', placeholder: String(persona?.target ?? 80) };
    });
  });
  const [pres, setPres] = useState(() => ({
    name: row.presenter?.name || view.personas.presenter[0]?.name || '',
    value: row.presenter && row.presenter.targetFrom !== 'persona' ? String(row.presenter.target) : '',
  }));
  const [pars, setPars] = useState(() => new Set(row.paradigms.map((x) => x.toLowerCase())));
  const num = (s: string) => (s.trim() === '' ? null : Math.max(0, Math.min(100, Math.round(Number(s)))));
  const disabled = !editable;
  const foot = (onSet: () => void, setLabel = t('Set')) => (
    <div className="mdp-ai-row" style={{ marginTop: 8, gap: 4 }}>
      <Button size="small" variant="contained" disabled={disabled} onClick={onSet} sx={{ textTransform: 'none' }} data-act="set">{setLabel}</Button>
      <Button size="small" disabled={disabled} onClick={() => onApply({ [col]: null })} sx={{ textTransform: 'none' }} data-act="inherit">{inheritLabel}</Button>
      <Button size="small" disabled={disabled} onClick={() => onApply({ [col]: 'none' })} sx={{ textTransform: 'none' }} data-act="none">{t('None')}</Button>
    </div>
  );
  const head = (title: string, hint: string) => (
    <>
      <div className="mdp-ai-section-title" style={{ marginTop: 0 }}>{t('{title} — {where}', { title, where })}</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 6 }}>{hint}</div>
      {disabled && <div className="mdp-ai-hint" style={{ color: 'var(--app-warning, #b26a00)' }}>{t('Open the deck in the editor to change it.')}</div>}
    </>
  );
  if (col === 'audience') {
    return (
      <div data-editor="audience">
        {head(t('Audience'), t('Who this page is for, and the satisfaction (0–100) it should exceed for each. Empty = the persona\'s own target.'))}
        {!aud.length && <div className="mdp-ai-hint">{t('No audience personas in this folder (Personas panel).')}</div>}
        {aud.map((a, i) => (
          <div key={a.name} className="mdp-ai-row" style={{ gap: 4 }}>
            <Checkbox size="small" checked={a.on} disabled={disabled} onChange={(e) => setAud((l) => l.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} sx={{ p: 0.25 }} inputProps={{ 'aria-label': a.name }} />
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.name}</span>
            <TextField size="small" type="number" value={a.value} placeholder={a.placeholder} disabled={disabled || !a.on}
              onChange={(e) => setAud((l) => l.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
              sx={{ ...fieldSx, width: 76 }} inputProps={{ min: 0, max: 100, 'aria-label': t('{name} target', { name: a.name }) }} />
          </div>
        ))}
        {foot(() => {
          const on = aud.filter((a) => a.on);
          onApply({ audience: on.length ? on.map((a) => ({ name: a.name, value: num(a.value) })) : 'none' });
        })}
      </div>
    );
  }
  if (col === 'presenter') {
    return (
      <div data-editor="presenter">
        {head(t('Presenter'), t('Who gives this page, and the comfort (0–100) it should give them. Empty = the persona\'s own target.'))}
        {!view.personas.presenter.length && <div className="mdp-ai-hint">{t('No presenter personas in this folder (Personas panel).')}</div>}
        {view.personas.presenter.length > 0 && (
          <div className="mdp-ai-row" style={{ gap: 6 }}>
            <TextField select size="small" value={pres.name} disabled={disabled} onChange={(e) => setPres((s) => ({ ...s, name: e.target.value }))} sx={{ ...fieldSx, flex: 1 }}>
              {view.personas.presenter.map((x) => <MenuItem key={x.name} value={x.name} sx={{ fontSize: 12.5 }}>{x.title || x.name}</MenuItem>)}
            </TextField>
            <TextField size="small" type="number" value={pres.value} placeholder={String(view.personas.presenter.find((x) => x.name === pres.name)?.target ?? 80)} disabled={disabled}
              onChange={(e) => setPres((s) => ({ ...s, value: e.target.value }))} sx={{ ...fieldSx, width: 76 }} inputProps={{ min: 0, max: 100, 'aria-label': t('Presenter target') }} />
          </div>
        )}
        {foot(() => pres.name && onApply({ presenter: { name: pres.name, value: num(pres.value) } }))}
      </div>
    );
  }
  return (
    <div data-editor="paradigms">
      {head(t('Slide paradigms'), t('The ways of making slides that apply to this page (several allowed). "always" ones apply everywhere.'))}
      {!view.paradigms.length && <div className="mdp-ai-hint">{t('No slide paradigms in this folder (AI Folder → Slide paradigms).')}</div>}
      {view.paradigms.map((x) => (
        <FormControlLabel key={x.name} sx={{ display: 'flex', m: 0, '& .MuiFormControlLabel-label': { fontSize: 12.5, minWidth: 0 } }}
          control={<Checkbox size="small" sx={{ p: 0.25, mr: 0.5 }} disabled={disabled || x.always} checked={x.always || pars.has(x.name.toLowerCase())}
            onChange={(e) => setPars((s) => { const n = new Set(s); if (e.target.checked) n.add(x.name.toLowerCase()); else n.delete(x.name.toLowerCase()); return n; })} />}
          label={<span title={x.description}>{x.name}{x.always ? <span className="mdp-ai-hint"> · {t('always')}</span> : null}</span>} />
      ))}
      {foot(() => {
        const names = view.paradigms.filter((x) => !x.always && pars.has(x.name.toLowerCase())).map((x) => x.name);
        onApply({ paradigms: names.length ? names : 'none' });
      })}
    </div>
  );
};

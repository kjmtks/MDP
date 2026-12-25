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
import { useStory } from '../story/useStory';
import { BudgetField, PlanVerdict, StepPlanEditor } from '../story/StepPlanEditor';
import { PLAN_VERDICT_MARK, PLAN_VERDICT_NAMES, TAG_MARK, tagText } from '../story/storyText';
import { planJobs } from '../story/storyJobs';
import { requestAiJob } from '../jobs/aiJobRequest';
import type { StoryBranch, StoryStep } from '../story/storyTypes';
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
const PERSONA_OR_PARADIGM = /\.persona\.md$|(^|\/)\.mdp\/(personas|audience-persona|presenter-persona|audience|paradigm)\//;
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
 *  on that page.
 *  The route's STEPS head their pages (2026-12-25, the author: スライド計画 — 補足や演習などの
 *  追加，1つのノードをどのくらいの丁寧さで解説するか，何枚使うかの設計): each step's plan — how
 *  carefully its node is explained (●○○), its slides (0 = it shares a slide), its minutes, what
 *  is added — written as <!-- @plan … --> by patch_story setPlan (app/story.cjs, through the
 *  Story panel's useStory); the deck's time is its meta page's @plan. Slides off the route are
 *  the branches'. */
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
  const [stepPop, setStepPop] = useState<{ el: HTMLElement; key: string } | null>(null);
  const slides = p.slides;
  // the route's steps and their plans (the same reading as the Story panel's)
  const story = useStory(ai, slides);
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
  const sv = story.res && story.res.deck === deck ? story.res.view : null;
  const pc = story.res && story.res.deck === deck ? story.res.planCheck || null : null;
  const routed = !!sv && sv.steps.length > 0 && !sv.noRoute;
  const stepsAt = new Map<number, StoryStep[]>();
  const branchesAt = new Map<number, StoryBranch[]>();
  if (routed && sv) {
    for (const s of sv.steps) stepsAt.set(s.slide, [...(stepsAt.get(s.slide) || []), s]);
    for (const x of sv.branches) branchesAt.set(x.slide, [...(branchesAt.get(x.slide) || []), x]);
  }
  type Item = { type: 'page'; row: Row } | { type: 'step'; s: StoryStep } | { type: 'branch'; x: StoryBranch };
  const items: Item[] = [];
  for (const row of rows) {
    if (row.slide > 0) {
      for (const x of branchesAt.get(row.slide) || []) items.push({ type: 'branch', x });
      for (const s of stepsAt.get(row.slide) || []) items.push({ type: 'step', s });
    }
    items.push({ type: 'page', row });
  }
  const planned = routed && sv ? sv.steps.filter((s) => s.plan?.slides != null) : [];
  const plannedSlides = planned.reduce((a, s) => a + (s.plan?.slides || 0), 0);
  const nowSlides = planned.reduce((a, s) => a + (s.slideCount ?? s.slides.length), 0);
  const toRealize = planned.filter((s) => (s.plan?.slides as number) > (s.slideCount ?? s.slides.length)).length;
  const budget = sv?.plan?.budget ?? null;
  const minutes = sv?.plan?.minutes || 0;
  const nowOf = new Map((pc?.located || []).filter((l) => l.now).map((l) => [l.now as string, l.key]));
  const planShort = pc ? pc.located.filter((l) => l.now && pc.records[l.key] && pc.records[l.key].verdict !== 'fits').length + (pc.budget && pc.budget.verdict !== 'fits' ? 1 : 0) : 0;
  const planNotCovered = pc ? pc.changedSteps.length + pc.unchecked.length : 0;
  const current = (p.currentSlideIndex ?? -1) + 1;
  const curStep = routed && sv ? sv.steps.find((s) => s.slides.includes(current))?.key || null : null;
  const deckName = deck.split('/').pop() || deck;
  const askPlan = (kind: 'plan' | 'planFix' | 'planCheck' | 'planCheckChanged') => {
    if (!sv) return;
    requestAiJob({ ...planJobs(deckName, planShort)[kind], deck, lang: sv.lang });
  };
  const realize = async () => {
    const r = await story.apply([{ op: 'realizePlan' }], t('prepare the slides of the plan'));
    const z = r?.report?.realized;
    if (!r || !z) return;
    const added = z.added.reduce((a, x) => a + x.added, 0);
    notify(added ? t('{n} empty slide(s) added for the plan.', { n: added }) : t('Every step has the slides its plan asks for.'));
    if (z.skipped.length) reportError(t('Not prepared: step(s) {steps} share a slide with the next step — give each a slide of its own first.', { steps: z.skipped.map((x) => x.n).join(', ') }), { severity: 'warning' });
  };
  const known = new Set(view.personas.audience.map((x) => x.name.toLowerCase()));
  // the folder's audience personas, then names the deck uses that the folder lacks
  const extra = [...new Set(rows.flatMap((r) => r.audience.map((a) => a.name)).filter((n) => !known.has(n.toLowerCase())))];
  const cols = [...view.personas.audience.map((x) => ({ name: x.name, persona: x })), ...extra.map((name) => ({ name, persona: null }))];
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
      {sv && (
        <div className="mdp-plan-stepbar" data-part="plan-bar">
          {sv.noRoute
            ? <span className="mdp-ai-hint" data-part="plan-no-route">{t('This deck goes without a route (tags only): there is no plan per step — its slides are checked node by node against the tags.')}</span>
            : !sv.steps.length
              ? <span className="mdp-ai-hint" data-part="plan-no-steps">{tRich('No route yet: the plan is made per step of the route. <0>Draw it in the Story panel</0>.', { 0: <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('story')} /> })}</span>
              : (
                <span data-part="plan-total">
                  {planned.length
                    ? t('Planned {planned} slides, now {now}', { planned: plannedSlides, now: nowSlides })
                    : t('No step has a plan yet')}
                  {planned.length > 0 && planned.length < sv.steps.length && <span className="mdp-ai-muted"> · {t('{planned} of {steps} steps planned', { planned: planned.length, steps: sv.steps.length })}</span>}
                  {minutes > 0 && <> · {budget != null ? t('{minutes} of {budget} min', { minutes: Math.round(minutes * 10) / 10, budget }) : t('{n} min', { n: Math.round(minutes * 10) / 10 })}</>}
                  {sv.plan?.over && <span className="mdp-story-over"> ⚠ {t('over the time')}</span>}
                  {pc && pc.status === 'done' && <span className="mdp-ai-muted" data-part="plan-check-sum" title={pc.overall?.line || ''}> · {t('Plan check: {fits} of {steps} fit', { fits: pc.metrics.fits, steps: pc.metrics.steps })}{planNotCovered ? ` · ✎ ${t('{n} not covered', { n: planNotCovered })}` : ''}</span>}
                  {pc && pc.status === 'running' && <span className="mdp-ai-muted"> · {t('Plan check: recording…')}</span>}
                </span>
              )}
          <div style={{ flex: 1 }} />
          {!sv.noRoute && (
            <span className="mdp-ai-row" style={{ gap: 4 }}>
              <span className="mdp-ai-muted">{t('Time for the deck')}</span>
              <BudgetField value={budget} disabled={story.busy || !editable} onCommit={(v) => void story.apply([{ op: 'setDeckPlan', minutes: v }], t('time for the deck'))} />
              <span className="mdp-ai-muted">{t('min')}</span>
            </span>
          )}
          {routed && toRealize > 0 && <button type="button" className="mdp-ai-link" disabled={story.busy || !editable} onClick={() => void realize()} data-act="plan-realize">{toRealize === 1 ? t('Prepare the slides the plan asks for (1 step)') : t('Prepare the slides the plan asks for ({n} steps)', { n: toRealize })}</button>}
          {routed && (
            <span className="mdp-ai-row" style={{ gap: 8 }}>
              <button type="button" className="mdp-ai-link" onClick={() => askPlan('plan')} data-act="plan-ai"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{t('Plan the slides with AI…')}</button>
              {planned.length > 0 && <button type="button" className="mdp-ai-link" onClick={() => askPlan(pc && planNotCovered ? 'planCheckChanged' : 'planCheck')} data-act="plan-check"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{pc && planNotCovered ? t('Check the changed steps of the plan again…') : pc ? t('Check the plan again…') : t('Check the plan with AI…')}</button>}
              {planShort > 0 && <button type="button" className="mdp-ai-link" onClick={() => askPlan('planFix')} data-act="plan-fix"><span className="mdp-story-ai-mark" aria-hidden>✦</span>{planShort === 1 ? t('Change the plan where it does not fit with AI (1)…') : t('Change the plan where it does not fit with AI ({n})…', { n: planShort })}</button>}
            </span>
          )}
        </div>
      )}
      {!view.personas.audience.length && !view.personas.presenter.length && (
        <div className="mdp-ai-pad mdp-ai-hint">
          {tRich('This deck has no personas yet. <0>Make them or add persona files in Personas</0>.', { 0: <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('personas')} /> })}
        </div>
      )}
      {view.personas.sources.length > 0 && (
        <div className="mdp-ai-hint" style={{ margin: '0 0 6px' }} data-plan="sources">
          {tRich('Personas from <0>@personas</0>: {entries}', { 0: <code /> }, { entries: view.personas.sources.map((x) => x.entry).join(', ') })}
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
            {items.map((it) => {
              const span = 1 + Math.max(cols.length, 1) + 2;
              if (it.type === 'branch') {
                const x = it.x;
                return (
                  <tr key={`b-${x.id}`} className="mdp-plan-branchrow" data-branch={x.id}>
                    <td colSpan={span} className="mdp-plan-page branch" onClick={() => p.gotoSlide?.(x.slide - 1)}>
                      ⑂ {x.title || t('(untitled)')} <span className="mdp-ai-hint">{t('off the route')}{x.purpose ? ` — ${x.purpose}` : ''}</span>
                    </td>
                  </tr>
                );
              }
              if (it.type === 'step') {
                const s = it.s;
                const was = nowOf.get(s.key);
                const rec = was && pc ? pc.records[was] || null : null;
                const tags = s.deckTags || [];
                return (
                  <tr key={`s-${s.key}`} className={`mdp-plan-steprow${s.key === curStep ? ' current' : ''}${s.skeleton ? ' skel' : ''}`} data-step={s.key}>
                    <td className="mdp-plan-page step" onClick={() => p.gotoSlide?.(s.slide - 1)}
                      title={[`${s.n}. ${s.entry.label || s.entry.raw}`, ...tags.map(tagText)].join('\n')}>
                      <span className="mdp-story-badge">{s.n}</span>
                      <span className="nm">{s.entry.label || s.entry.raw}</span>
                      {tags.length > 0 && <span className="tg" aria-hidden>{tags.map((x) => (x.builtin ? TAG_MARK[x.builtin] : '#')).join('')}</span>}
                    </td>
                    <td colSpan={span - 1} className="mdp-plan-stepcell">
                      <div className="mdp-plan-stepline">
                        <StepPlanEditor step={s} lang={sv?.lang || 'ja'} busy={story.busy || !editable} apply={story.apply} compact />
                        {rec && <span className={`mdp-plan-verdict v-${rec.verdict}`} data-verdict={rec.verdict} title={`${t(PLAN_VERDICT_NAMES[rec.verdict])}${rec.line ? ` — ${rec.line}` : ''}`}>{PLAN_VERDICT_MARK[rec.verdict]}</span>}
                        <button type="button" className="mdp-ai-link" onClick={(e) => setStepPop({ el: e.currentTarget, key: s.key })} data-act="step-plan-more">{t('More…')}</button>
                      </div>
                    </td>
                  </tr>
                );
              }
              const row = it.row;
              return (
              <tr key={row.slide} className={`mdp-plan-row${row.slide === 0 ? ' deck' : ''}${row.slide === current ? ' current' : ''}${row.hidden ? ' hidden' : ''}${routed && row.slide > 0 ? ' under' : ''}`} data-slide={row.slide}>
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
              );
            })}
          </tbody>
        </table>
      </div>
      {(view.problems.length > 0 || (view.personas.problems || []).length > 0) && (
        <div className="mdp-plan-problems">
          {[...(view.personas.problems || []).map((x) => ({ slide: x.slide ?? 0, message: x.message })), ...view.problems].map((pr, i) => (
            <div key={i} className="mdp-ai-row" style={{ alignItems: 'flex-start' }}>
              <span style={{ color: 'var(--app-warning, #b26a00)' }}>⚠</span>
              <button type="button" className="mdp-ai-link" onClick={() => pr.slide && p.gotoSlide?.(pr.slide - 1)}>{pr.slide ? t('slide {slide}', { slide: pr.slide }) : t('meta page')}</button>
              <span>{pr.message}</span>
            </div>
          ))}
        </div>
      )}
      <Popover open={!!stepPop} anchorEl={stepPop?.el} onClose={() => setStepPop(null)} transitionDuration={0}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} slotProps={{ paper: { sx: { ...popPaper.sx, minWidth: 320, maxWidth: 420 } } }}>
        {stepPop && sv && (() => {
          const s = sv.steps.find((x) => x.key === stepPop.key);
          if (!s) return <div className="mdp-ai-muted">{t('The step is gone.')}</div>;
          return (
            <div className="mdp-plan-steppop" data-part="step-plan-pop" data-step={s.key}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}><span className="mdp-story-badge">{s.n}</span> {s.entry.label || s.entry.raw}</div>
              <StepPlanEditor step={s} lang={sv.lang} busy={story.busy || !editable} apply={story.apply} />
              <PlanVerdict check={pc} step={s} busy={story.busy || !editable} apply={story.apply} />
            </div>
          );
        })()}
      </Popover>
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
      {head(t('Slide paradigms'), t('The ways of making slides that apply to this page (several allowed). "always" ones apply everywhere. A slide skill may be named too: the page then follows it.'))}
      {!view.paradigms.length && <div className="mdp-ai-hint">{t('No slide paradigms in this folder (AI Folder → Slide paradigms).')}</div>}
      {view.paradigms.map((x, i) => (
        <React.Fragment key={`${x.kind || 'paradigm'}:${x.name}`}>
          {x.kind === 'skill' && (i === 0 || view.paradigms[i - 1].kind !== 'skill') && <div className="mdp-ai-hint" style={{ fontWeight: 700, marginTop: 4 }}>{t('Slide skills')}</div>}
          <FormControlLabel sx={{ display: 'flex', m: 0, '& .MuiFormControlLabel-label': { fontSize: 12.5, minWidth: 0 } }}
            control={<Checkbox size="small" sx={{ p: 0.25, mr: 0.5 }} disabled={disabled || x.always} checked={x.always || pars.has(x.name.toLowerCase())}
              onChange={(e) => setPars((s) => { const n = new Set(s); if (e.target.checked) n.add(x.name.toLowerCase()); else n.delete(x.name.toLowerCase()); return n; })} />}
            label={<span title={x.description}>{x.name}{x.always ? <span className="mdp-ai-hint"> · {t('always')}</span> : null}</span>} />
        </React.Fragment>
      ))}
      {foot(() => {
        const names = view.paradigms.filter((x) => !x.always && pars.has(x.name.toLowerCase())).map((x) => x.name);
        onApply({ paradigms: names.length ? names : 'none' });
      })}
    </div>
  );
};

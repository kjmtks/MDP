import React, { useState } from 'react';
import { ListSubheader, Menu } from '@mui/material';
import type { FlowPhase, FlowState, StoryFlow } from './storyTypes';
import { storyMenuPaper } from './storyStyles';
import { PHASES, PHASE_NAMES, storyActionItems } from './storyActions';
import type { PhaseKey, StoryActions } from './storyActions';
import { N_, t, useLang } from '../../../i18n';

// The bar of the stages of making a deck (the stages themselves: storyActions.tsx and
// app/storyFlow.cjs). The route's own steps are something else: the numbered @step marks.

const MARK: Record<FlowState, string> = { done: '✓', doing: '●', warn: '⚠', todo: '○', skipped: '–' };
const STATE_WORD: Record<FlowState, string> = { done: N_('done'), doing: N_('begun'), warn: N_('to look at'), todo: N_('not yet'), skipped: N_('left out') };
const NEXT_HINT: Record<string, string> = {
  knowledge: N_('Next: build up the knowledge graph — the nodes this deck needs, their content and sources, and how they hang together.'),
  'knowledge.check': N_('Next: check the knowledge graph — is its content right, does it hold what the goals need, are its links right?'),
  'knowledge.fix': N_('Next: fix what the knowledge check found (its major findings first), then check again.'),
  route: N_('Next: draw the route on the graph — the story sheet, and a numbered step for each knowledge node the talk visits, in order.'),
  'route.convert': N_('Next: convert the story\'s old beats to steps — one knowledge node each, numbered in the deck\'s order.'),
  'route.check': N_('Next: check the story itself — does each step hold for the audience, before any slide is read?'),
  'route.fix': N_('Next: mend the route where the story check found steps weak or broken, then check them again.'),
  tags: N_('Next: tag the knowledge nodes — where the talk arrives (goal), what it teaches (include), what it only recalls (review) and what it assumes known (known).'),
  'tags.fromRoute': N_('Next: tag the nodes — the route visits graph nodes but no tag says what the deck does with them. Make tags from the route, then adjust them.'),
  'tags.check': N_('Next: check the tags — is each right for the audience and the lectures before, and do the goals need a node no tag names?'),
  'tags.fix': N_('Next: fix the tags the tag check found wrong or missing, then check them again.'),
  plan: N_('Next: plan the slides — for each step, how carefully its node is explained, how many slides it takes and what is added (an exercise, a supplement…).'),
  'plan.check': N_('Next: check the plan — does each step\'s care and number of slides fit the audience, and the whole the time?'),
  'plan.fix': N_('Next: change the plan where the plan check found it does not fit, then check it again.'),
  'slides.make': N_('Next: make the slides step by step.'),
  'slides.makeNodes': N_('Next: make the slides — this deck has no route: each node treated as it is tagged.'),
  'slides.check': N_('Next: check whether the slides carry the story.'),
  'slides.fix': N_('Next: fix the steps the slide check found short, then check them again.'),
  iterate: N_('Next: try the deck on the personas and iterate — persona checks, a strategy, the review.'),
};
/** The action offered beside "Next: …" — the first of these the step has (else its first). */
const NEXT_ACTIONS: Record<string, string[]> = {
  'knowledge.check': ['kg-check'],
  'knowledge.fix': ['kg-fix'],
  tags: ['tag-tool', 'tags-ai'],
  'tags.fromRoute': ['route-to-tags'],
  'tags.check': ['tag-check-changed', 'tag-check'],
  'tags.fix': ['tags-fix'],
  'route.convert': ['route-convert'],
  'route.check': ['story-check-changed', 'story-check'],
  'route.fix': ['route-fix'],
  plan: ['plan-open', 'plan-ai'],
  'plan.check': ['plan-check-changed', 'plan-check'],
  'plan.fix': ['plan-fix'],
  'slides.make': ['gen-ai'],
  'slides.makeNodes': ['gen-ai'],
  'slides.check': ['check-changed', 'check-ai'],
  'slides.fix': ['fix-ai'],
};
const STRATEGY_STATUS: Record<string, string> = { done: N_('finished'), stopped: N_('stopped'), failed: N_('failed') };
const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100)}%`);

/** A stage's entry of the flow, by its key. */
function phaseOf<K extends FlowPhase['key']>(flow: StoryFlow, k: K): Extract<FlowPhase, { key: K }> | null {
  return (flow.phases.find((p) => p.key === k) as Extract<FlowPhase, { key: K }> | undefined) || null;
}
const KIND_MARK: Record<string, string> = { goal: '◎', include: '○', review: '↺', known: '✓' };

/** A stage's state in a few words. */
function phaseStatus(flow: StoryFlow, k: PhaseKey): string {
  const kn = phaseOf(flow, 'knowledge');
  const tg = phaseOf(flow, 'tags');
  const ro = phaseOf(flow, 'route');
  const pl = phaseOf(flow, 'plan');
  const sl = phaseOf(flow, 'slides');
  const it = phaseOf(flow, 'iterate');
  if (k === 'knowledge' && kn) {
    if (!kn.graphs && !kn.unreadable) return t('no graph yet');
    const c = kn.check;
    const checked = !kn.nodes ? '' : !c || !c.checked ? (c && c.running ? t('checking…') : t('not checked'))
      : c.major ? t('{n} major', { n: c.major }) : c.open ? t('{n} open', { n: c.open }) : '✓';
    return [
      kn.nodes === 1 ? t('1 node') : t('{n} nodes', { n: kn.nodes }),
      kn.unreadable ? t('{n} unreadable', { n: kn.unreadable }) : '',
      kn.kgErrors ? `✗ ${kn.kgErrors}` : '',
      checked ? `${checked}${c && c.checked && c.fresh < c.graphs ? ' ✎' : ''}` : '',
    ].filter(Boolean).join(' · ');
  }
  if (k === 'tags' && tg) {
    if (!tg.tagged) return t('no tags yet');
    const c = tg.check;
    const counts = Object.entries(tg.counts || {}).filter(([, n]) => n > 0).map(([kind, n]) => `${KIND_MARK[kind] || '#'}${n}`).join(' ');
    const checked = !c ? t('not checked') : c.status !== 'done' ? t('checking…')
      : `✓ ${c.right} ? ${c.doubtful} ✗ ${c.wrong}${c.missing ? ` + ${c.missing}` : ''}${c.changed || c.unchecked ? ' ✎' : ''}`;
    return [tg.tagged === 1 ? t('1 node tagged') : t('{n} nodes tagged', { n: tg.tagged }), counts, tg.problems ? `⚠ ${tg.problems}` : '', checked].filter(Boolean).join(' · ');
  }
  if (k === 'plan' && pl) {
    if (pl.state === 'skipped') return t('no route: no plan');
    if (!pl.steps) return '—';
    const c = pl.check;
    const time = pl.budget != null ? t('{minutes} of {budget} min', { minutes: pl.minutes, budget: pl.budget }) : pl.minutes ? t('{n} min', { n: pl.minutes }) : '';
    const checked = !c ? (pl.planned ? t('not checked') : '') : c.status !== 'done' ? t('checking…')
      : `✓ ${c.fits} ↑ ${c.more} ↓ ${c.less} ✗ ${c.rethink}${c.changed || c.unchecked ? ' ✎' : ''}`;
    return [
      pl.planned ? t('{planned} of {steps} steps planned', { planned: pl.planned, steps: pl.steps }) : t('not planned yet'),
      pl.slides ? (pl.slides === 1 ? t('1 slide') : t('{n} slides', { n: pl.slides })) : '',
      time ? `${time}${pl.over ? ' ⚠' : ''}` : '',
      checked,
    ].filter(Boolean).join(' · ');
  }
  if (k === 'route' && ro) {
    if (ro.state === 'skipped') return t('no route: tags only');
    if (!ro.steps) return ro.sheet ? t('sheet only') : t('not drawn yet');
    if (ro.oldBeats) return t('old form: {n} beats', { n: ro.oldBeats });
    const c = ro.check;
    const checked = !c ? t('not checked') : c.status !== 'done' ? t('checking…')
      : `✓ ${c.sound} △ ${c.weak} ✗ ${c.broken}${c.changed || c.unchecked ? ' ✎' : ''}`;
    return [ro.steps === 1 ? t('1 step') : t('{n} steps', { n: ro.steps }), ro.errors ? `✗ ${ro.errors}` : '', ro.goals ? t('goals {reached}/{all}', { reached: ro.goalsReached, all: ro.goals }) : '', checked].filter(Boolean).join(' · ');
  }
  if (k === 'slides' && sl) {
    if (sl.units === 'nodes') {
      const c = sl.check;
      const made = sl.contentSlides ? (sl.contentSlides === 1 ? t('1 slide') : t('{n} slides', { n: sl.contentSlides })) : t('no slide yet');
      const checked = !sl.contentSlides ? '' : !c || c.units !== 'nodes' ? t('not checked') : c.status !== 'done' ? t('checking…')
        : `✓ ${c.met} △ ${c.partly} ✗ ${c.unmet}${c.changed || c.unchecked ? ' ✎' : ''}`;
      return [made, t('by the tagged nodes'), checked].filter(Boolean).join(' · ');
    }
    if (!sl.steps) return '—';
    if (sl.skeletons) return sl.steps === 1 ? t('{made} of 1 step made', { made: sl.steps - sl.skeletons }) : t('{made} of {all} steps made', { made: sl.steps - sl.skeletons, all: sl.steps });
    const c = sl.check;
    if (!c) return t('not checked');
    if (c.status !== 'done') return t('checking…');
    return `✓ ${c.met} △ ${c.partly} ✗ ${c.unmet}${c.changed || c.unchecked ? ' ✎' : ''}`;
  }
  if (!it) return '';
  const bits = [
    it.audience ? t('audience {value}', { value: pct(it.audience.weightedMet ?? it.audience.metShare) }) : '',
    it.presenter ? t('presenter {value}', { value: pct(it.presenter.metShare) }) : '',
    it.strategy ? (it.strategy.status === 'running' ? t('strategy: round {n}', { n: it.strategy.round }) : t('strategy: {status}', { status: STRATEGY_STATUS[it.strategy.status] ? t(STRATEGY_STATUS[it.strategy.status]) : it.strategy.status })) : '',
  ].filter(Boolean);
  return bits.length ? bits.join(' · ') : t('not yet');
}

/** The stages across the top of the Story panel: where the deck stands, what is next —
 *  a stage clicked opens what can be done there. */
export const StoryFlowBar: React.FC<{ flow: StoryFlow; actions: StoryActions; onAction(key: string): void; narrow: boolean }> = ({ flow, actions, onAction, narrow }) => {
  useLang();
  const [menu, setMenu] = useState<{ el: HTMLElement; phase: PhaseKey } | null>(null);
  const next = flow.next as PhaseKey;
  const list = (actions[next] || []).filter((a) => !a.disabled);
  const primary = (NEXT_ACTIONS[flow.nextKey] || []).map((key) => list.find((a) => a.key === key)).find(Boolean) || list[0] || null;
  return (
    <div className="mdp-story-steps" role="group" aria-label={t('How the deck is made')} data-part="steps" data-next={flow.nextKey}>
      <div className="row">
        {PHASES.map((k, i) => {
          const ph = flow.phases.find((p) => p.key === k) || { state: 'todo' as FlowState };
          const status = phaseStatus(flow, k);
          return (
            <button key={k} type="button" className={`mdp-story-step ${ph.state}${k === next ? ' next' : ''}`} data-phase={k} data-state={ph.state}
              aria-haspopup="menu" title={`${i + 1}. ${t(PHASE_NAMES[k])} — ${t(STATE_WORD[ph.state])}: ${status}`}
              onClick={(e) => setMenu({ el: e.currentTarget, phase: k })}>
              <span className="no">{i + 1}</span>
              <span className="nm">{t(PHASE_NAMES[k])}</span>
              <span className="mk" aria-label={t(STATE_WORD[ph.state])}>{MARK[ph.state]}</span>
              {!narrow && <span className="st">{status}</span>}
            </button>
          );
        })}
      </div>
      <div className="mdp-story-next">
        <span className="txt">{t(NEXT_HINT[flow.nextKey] || NEXT_HINT[flow.next] || NEXT_HINT.iterate)}</span>
        {primary && (
          <button type="button" className="mdp-ai-link" onClick={() => onAction(primary.key)} data-act={`next-${primary.key}`}>
            {primary.ai && <span className="mdp-story-ai-mark" aria-hidden>✦</span>}{primary.label}
          </button>
        )}
      </div>
      <Menu anchorEl={menu?.el || null} open={!!menu} onClose={() => setMenu(null)} transitionDuration={0} slotProps={{ paper: storyMenuPaper }}>
        {menu ? storyActionItems(actions, menu.phase, onAction, () => setMenu(null)) : []}
      </Menu>
    </div>
  );
};

/** The toolbar's ✦ menu: every phase's AI jobs under the phase's name. */
export const StoryAiMenu: React.FC<{ actions: StoryActions; onAction(key: string): void; anchorEl: HTMLElement | null; onClose(): void }> = ({ actions, onAction, anchorEl, onClose }) => {
  useLang();
  return (
    <Menu anchorEl={anchorEl} open={!!anchorEl} onClose={onClose} transitionDuration={0} slotProps={{ paper: storyMenuPaper }}>
      <ListSubheader sx={{ lineHeight: 1.5, py: 0.5, fontSize: 11.5, maxWidth: 300, whiteSpace: 'normal', bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>{t('An AI job — MDP asks first, then claude -p or your AI client does it (AI Jobs panel).')}</ListSubheader>
      {storyActionItems(actions, null, onAction, onClose, true)}
    </Menu>
  );
};

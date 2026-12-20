import React, { useState } from 'react';
import { ListSubheader, Menu } from '@mui/material';
import type { FlowState, StoryFlow } from './storyTypes';
import { storyMenuPaper } from './storyStyles';
import { PHASES, PHASE_NAMES, storyActionItems } from './storyActions';
import type { PhaseKey, StoryActions } from './storyActions';
import { N_, t, useLang } from '../../../i18n';

// The four steps' bar (the steps themselves: storyActions.tsx and app/storyFlow.cjs).

const MARK: Record<FlowState, string> = { done: '✓', doing: '●', warn: '⚠', todo: '○' };
const STATE_WORD: Record<FlowState, string> = { done: N_('done'), doing: N_('begun'), warn: N_('to look at'), todo: N_('not yet') };
const NEXT_HINT: Record<string, string> = {
  knowledge: N_('Next: build up the knowledge graph — the nodes this deck needs, their content and sources, and how they hang together.'),
  'knowledge.check': N_('Next: check the knowledge graph — is its content right, does it hold what the goals need, are its links right?'),
  'knowledge.fix': N_('Next: fix what the knowledge check found (its major findings first), then check again.'),
  route: N_('Next: draw the route on the graph — the story sheet, and a beat for each stretch of the talk.'),
  'route.check': N_('Next: check the story itself — does each beat hold for the audience, before any slide is read?'),
  'route.fix': N_('Next: mend the beats the story check found weak or broken, then check them again.'),
  'slides.make': N_('Next: make the slides beat by beat.'),
  'slides.check': N_('Next: check whether the slides carry the story.'),
  'slides.fix': N_('Next: fix the beats the slide check found short, then check them again.'),
  iterate: N_('Next: try the deck on the personas and iterate — persona checks, a strategy, the review.'),
};
/** The action offered beside "Next: …" — the first of these the step has (else its first). */
const NEXT_ACTIONS: Record<string, string[]> = {
  'knowledge.check': ['kg-check'],
  'knowledge.fix': ['kg-fix'],
  'route.check': ['story-check-changed', 'story-check'],
  'route.fix': ['route-fix'],
  'slides.make': ['gen-ai'],
  'slides.check': ['check-changed', 'check-ai'],
  'slides.fix': ['fix-ai'],
};
const STRATEGY_STATUS: Record<string, string> = { done: N_('finished'), stopped: N_('stopped'), failed: N_('failed') };
const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100)}%`);

/** A step's state in a few words. */
function phaseStatus(flow: StoryFlow, k: PhaseKey): string {
  const [kn, ro, sl, it] = flow.phases;
  if (k === 'knowledge') {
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
  if (k === 'route') {
    if (!ro.beats) return ro.sheet ? t('sheet only') : t('not drawn yet');
    const c = ro.check;
    const checked = !c ? t('not checked') : c.status !== 'done' ? t('checking…')
      : `✓ ${c.sound} △ ${c.weak} ✗ ${c.broken}${c.changed || c.unchecked ? ' ✎' : ''}`;
    return [ro.beats === 1 ? t('1 beat') : t('{n} beats', { n: ro.beats }), ro.errors ? `✗ ${ro.errors}` : '', ro.goals ? t('goals {reached}/{all}', { reached: ro.goalsReached, all: ro.goals }) : '', checked].filter(Boolean).join(' · ');
  }
  if (k === 'slides') {
    if (!sl.beats) return '—';
    if (sl.skeletons) return sl.beats === 1 ? t('{made} of 1 beat made', { made: sl.beats - sl.skeletons }) : t('{made} of {all} beats made', { made: sl.beats - sl.skeletons, all: sl.beats });
    const c = sl.check;
    if (!c) return t('not checked');
    if (c.status !== 'done') return t('checking…');
    return `✓ ${c.met} △ ${c.partly} ✗ ${c.unmet}${c.changed || c.unchecked ? ' ✎' : ''}`;
  }
  const bits = [
    it.audience ? t('audience {value}', { value: pct(it.audience.weightedMet ?? it.audience.metShare) }) : '',
    it.presenter ? t('presenter {value}', { value: pct(it.presenter.metShare) }) : '',
    it.strategy ? (it.strategy.status === 'running' ? t('strategy: round {n}', { n: it.strategy.round }) : t('strategy: {status}', { status: STRATEGY_STATUS[it.strategy.status] ? t(STRATEGY_STATUS[it.strategy.status]) : it.strategy.status })) : '',
  ].filter(Boolean);
  return bits.length ? bits.join(' · ') : t('not yet');
}

/** The four steps across the top of the Story panel: where the deck stands, what is next —
 *  a step clicked opens what can be done there. */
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
          const ph = flow.phases[i];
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

/** The toolbar's ✦ menu: every step's AI jobs under the step's name. */
export const StoryAiMenu: React.FC<{ actions: StoryActions; onAction(key: string): void; anchorEl: HTMLElement | null; onClose(): void }> = ({ actions, onAction, anchorEl, onClose }) => {
  useLang();
  return (
    <Menu anchorEl={anchorEl} open={!!anchorEl} onClose={onClose} transitionDuration={0} slotProps={{ paper: storyMenuPaper }}>
      <ListSubheader sx={{ lineHeight: 1.5, py: 0.5, fontSize: 11.5, maxWidth: 300, whiteSpace: 'normal', bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>{t('An AI job — MDP asks first, then claude -p or your AI client does it (AI Jobs panel).')}</ListSubheader>
      {storyActionItems(actions, null, onAction, onClose, true)}
    </Menu>
  );
};

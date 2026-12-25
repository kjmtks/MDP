import React from 'react';
import { ListSubheader, MenuItem } from '@mui/material';
import { N_, t } from '../../../i18n';

// The stages of making a deck (the author, 2026-12-20, and 2026-12-25: タグ付け → 道筋 → スライド
// 計画): build up the knowledge graph → tag what this deck does with its nodes → draw the route
// on it → plan each step's slides (how carefully, how many, what is added) → make the slides, or
// check that slides made carry the story → trial and error with the personas and the
// strategies. Each of the first five is made, then checked. Where a deck stands is computed by
// app/storyFlow.cjs (get_story → `flow` gives an AI the same).

export type PhaseKey = 'knowledge' | 'tags' | 'route' | 'plan' | 'slides' | 'iterate';
export const PHASES: PhaseKey[] = ['knowledge', 'tags', 'route', 'plan', 'slides', 'iterate'];
export const PHASE_NAMES: Record<PhaseKey, string> = {
  knowledge: N_('Knowledge graph'),
  tags: N_('Tagging'),
  route: N_('Route'),
  plan: N_('Slide Plan'),
  slides: N_('Slides'),
  iterate: N_('Trial and error'),
};

/** Something to do at a phase: a person's action, or an AI job (`ai`: asks first). Plain
 *  data: the panel runs it by its key (a closure here would be read during render). */
export interface StoryAction { key: string; label: string; ai?: boolean; disabled?: boolean }
export type StoryActions = Record<PhaseKey, StoryAction[]>;

/** One phase's actions — or every phase's, under their names — as a menu's items (an array:
 *  MUI's menu wants its items as direct children). `aiOnly`: only the AI jobs. */
export function storyActionItems(actions: StoryActions, only: PhaseKey | null, run: (key: string) => void, close: () => void, aiOnly = false): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  for (const k of only ? [only] : PHASES) {
    const list = (actions[k] || []).filter((a) => !aiOnly || a.ai);
    if (!list.length) continue;
    out.push(
      <ListSubheader key={`h-${k}`} sx={{ lineHeight: 1.6, py: 0.4, fontSize: 11.5, bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>
        {`${PHASES.indexOf(k) + 1}. ${t(PHASE_NAMES[k])}`}
      </ListSubheader>,
    );
    for (const a of list) {
      out.push(
        <MenuItem key={`${k}-${a.key}`} dense disabled={a.disabled} data-story-act={a.key} onClick={() => { close(); run(a.key); }}>
          {a.ai && <span className="mdp-story-ai-mark" aria-hidden>✦</span>}{a.label}
        </MenuItem>,
      );
    }
  }
  return out;
}

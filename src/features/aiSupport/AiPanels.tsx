import React, { useEffect, useMemo, useState } from 'react';
import type { DockviewApi, DockviewPanelApi } from 'dockview';
import { AI_PANEL_EVENT } from '../../pages/EditorPage/dock/dockShared';
import { REVIEW_FOCUS_EVENT } from '../review/useDeckReview';
import { ReviewSection } from '../../pages/EditorPage/dock/ReviewPanel';
import { FolderSection } from './FolderSection';
import { StorySection } from './story/StorySection';
import { PersonasSection } from './personas/PersonasSection';
import { SlidePlanSection } from './personas/SlidePlanSection';
import { ChecksSection } from './checks/ChecksSection';
import { StrategySection } from './strategy/StrategySection';
import { JobsSection } from './jobs/JobsSection';
import type { PersonaKind } from './personas/personaTypes';
import './aiSupport.css';

// The panels for working with an AI, each a dock panel of its own (2026-12-17 — the
// author did not want them bundled in one tab: the story graph wants the preview's
// size). Someone who only presents never needs one of them; the preview toolbar's AI
// button lists them.

/** What an AI panel was told by `showAiPanel(panel, detail)` (the latest), or null. */
function useAiPanelDetail(panel: string): Record<string, unknown> | null {
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Record<string, unknown>>).detail;
      if (d && d.panel === panel) setDetail(d);
    };
    window.addEventListener(AI_PANEL_EVENT, on);
    return () => window.removeEventListener(AI_PANEL_EVENT, on);
  }, [panel]);
  return detail;
}

/** A panel's maximize switch (⤢), from its dockview API. */
function usePanelMax(panelApi?: DockviewPanelApi, containerApi?: DockviewApi): { on: boolean; toggle: () => void } | undefined {
  const [maxed, setMaxed] = useState(() => !!panelApi?.isMaximized());
  useEffect(() => {
    if (!containerApi || !panelApi) return undefined;
    const d = containerApi.onDidMaximizedGroupChange(() => setMaxed(panelApi.isMaximized()));
    return () => d.dispose();
  }, [containerApi, panelApi]);
  if (!panelApi) return undefined;
  return {
    on: maxed,
    toggle: () => {
      if (panelApi.isMaximized()) panelApi.exitMaximized(); else panelApi.maximize();
      setMaxed(panelApi.isMaximized());
    },
  };
}

/** Story (dock panel `story`): the deck's story graph. By default a tab of the
 *  Preview's group; ⤢ in its toolbar maximizes it. */
export const StoryPanel: React.FC<{ panelApi?: DockviewPanelApi; containerApi?: DockviewApi }> = ({ panelApi, containerApi }) => {
  const max = usePanelMax(panelApi, containerApi);
  return (
    <div className="mdp-ai-panel" data-panel="story">
      <StorySection max={max} />
    </div>
  );
};

/** Slide Plan (dock panel `slidePlan`): for every page of the previewed deck, its
 *  audience personas with their targets, its presenter persona and its slide
 *  paradigms — written into the deck as directives. A tab of the Preview's group. */
export const SlidePlanPanel: React.FC = () => (
  <div className="mdp-ai-panel" data-panel="slidePlan">
    <SlidePlanSection />
  </div>
);

/** Checks (dock panel `checks`): the persona checks of the previewed deck — each
 *  audience persona's predicted satisfaction against the target a slide should exceed,
 *  their lines; the presenter's comfort, mastery and briefing. A tab of the Preview's
 *  group; ⤢ maximizes it. */
export const ChecksPanel: React.FC<{ panelApi?: DockviewPanelApi; containerApi?: DockviewApi }> = ({ panelApi, containerApi }) => {
  const max = usePanelMax(panelApi, containerApi);
  const told = useAiPanelDetail('checks');
  return (
    <div className="mdp-ai-panel" data-panel="checks">
      <ChecksSection max={max} show={told} />
    </div>
  );
};

/** Strategy (dock panel `strategy`): the folder's generation strategies as flowcharts
 *  to design, and the runs on the previewed deck to follow. A tab of the Preview's group;
 *  ⤢ maximizes it. */
export const StrategyPanel: React.FC<{ panelApi?: DockviewPanelApi; containerApi?: DockviewApi }> = ({ panelApi, containerApi }) => {
  const max = usePanelMax(panelApi, containerApi);
  return (
    <div className="mdp-ai-panel" data-panel="strategy">
      <StrategySection max={max} />
    </div>
  );
};

/** Personas (dock panel `personas`): the audience and presenter personas of the
 *  previewed deck's folder chain, to read and edit. `showAiPanel('personas', {kind,
 *  name})` opens one. */
export const PersonasPanel: React.FC = () => {
  const told = useAiPanelDetail('personas');
  // one object per request (the section compares it with the last one it saw)
  const focus = useMemo(() => (told && typeof told.name === 'string' && (told.kind === 'audience' || told.kind === 'presenter')
    ? { kind: told.kind as PersonaKind, name: told.name }
    : null), [told]);
  return (
    <div className="mdp-ai-panel" data-panel="personas">
      <div className="mdp-ai-panel-scroll">
        <PersonasSection focus={focus} />
      </div>
    </div>
  );
};

/** Review (dock panel `review`): findings on the slides and what changed. A pin
 *  clicked on the preview shows its finding here. */
export const ReviewDockPanel: React.FC = () => {
  const told = useAiPanelDetail('review');
  const [focusId, setFocusId] = useState<string | null>(null);
  // told by showAiPanel('review', { focusId }) — adjusted while rendering
  const [seen, setSeen] = useState(told);
  if (seen !== told) {
    setSeen(told);
    if (typeof told?.focusId === 'string') setFocusId(told.focusId);
  }
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent<{ id?: string }>).detail?.id; if (id) setFocusId(id); };
    window.addEventListener(REVIEW_FOCUS_EVENT, on);
    return () => window.removeEventListener(REVIEW_FOCUS_EVENT, on);
  }, []);
  return (
    <div className="mdp-ai-panel" data-panel="review">
      <ReviewSection focusId={focusId} />
    </div>
  );
};

/** AI Folder (dock panel `aiFolder`): a `.mdp` folder's AI settings — slide skills,
 *  personas, AI instructions, writing style, the AI prompt. Configure (.mdp) → "Open"
 *  shows its folder here. */
export const AiFolderPanel: React.FC = () => {
  const told = useAiPanelDetail('aiFolder');
  const requested = typeof told?.configDir === 'string' ? told.configDir : null;
  return (
    <div className="mdp-ai-panel" data-panel="aiFolder">
      <div className="mdp-ai-panel-scroll">
        <FolderSection requestedDir={requested} />
      </div>
    </div>
  );
};

/** AI Jobs (dock panel `aiJobs`): the work asked of an AI — queued, running with its
 *  transcript, done with its summary — run by claude -p here or by an AI client over
 *  MCP. ⤢ maximizes it (a long transcript). */
export const AiJobsPanel: React.FC<{ panelApi?: DockviewPanelApi; containerApi?: DockviewApi }> = ({ panelApi, containerApi }) => {
  const told = useAiPanelDetail('aiJobs');
  const focusId = typeof told?.focusId === 'string' ? told.focusId : null;
  const max = usePanelMax(panelApi, containerApi);
  return (
    <div className="mdp-ai-panel" data-panel="aiJobs">
      <div className="mdp-ai-panel-scroll">
        <JobsSection focusId={focusId} max={max} />
      </div>
    </div>
  );
};

import { N_ } from '../../../i18n';
// v5 (2026-12-17): the work with an AI is in panels of its own — Story, Review, AI
// Folder — instead of one AI Support panel (the author: 「Story はプレビューとおなじくらいの
// サイズのタブでみたいね．だから，AI関連をひとつのタブにまとめる方向はやめよう．」). A saved v4
// layout is read with its `ai` panel as the Review (`migrateLayoutV4`), a v3 one as it
// is (its `review` panel is the Review again); either gets the new panels added.
export const LAYOUT_KEY = 'mdp_dock_layout_v5';
export const LAYOUT_KEY_V4 = 'mdp_dock_layout_v4';
export const LAYOUT_KEY_V3 = 'mdp_dock_layout_v3';
export const RESET_LAYOUT_EVENT = 'mdp-reset-dock-layout';
export const TOGGLE_PANEL_EVENT = 'mdp-dock-toggle-panel';
export const SHOW_PANEL_EVENT = 'mdp-dock-show-panel';
export const VISIBLE_PANELS_EVENT = 'mdp-dock-visible-panels';
export const REQUEST_VISIBLE_EVENT = 'mdp-dock-request-visible';
/** Said to an AI panel once it is shown: `{ panel, ...detail }` (AI Folder: `configDir`). */
export const AI_PANEL_EVENT = 'mdp-ai-panel';
/** Opens Configure (.mdp) for a folder (the Sidebar listens): `{ configDir }`. */
export const OPEN_CONFIGURE_MDP_EVENT = 'mdp-open-configure-mdp';

export interface StaticPanel { id: string; title: string; group?: 'ai' }
export const STATIC_PANELS: StaticPanel[] = [
  { id: 'explorer', title: N_('Explorer') },
  { id: 'thumbnails', title: N_('Thumbnails') },
  { id: 'bookmarks', title: N_('Bookmarks') },
  { id: 'snippets', title: N_('Snippets') },
  { id: 'images', title: N_('Images') },
  { id: 'preview', title: N_('Preview') },
  // working with an AI: listed apart in View → Panels
  { id: 'story', title: N_('Story'), group: 'ai' },
  { id: 'slidePlan', title: N_('Slide Plan'), group: 'ai' },
  { id: 'checks', title: N_('Checks'), group: 'ai' },
  { id: 'strategy', title: N_('Strategy'), group: 'ai' },
  { id: 'personas', title: N_('Personas'), group: 'ai' },
  { id: 'review', title: N_('Review'), group: 'ai' },
  { id: 'aiFolder', title: N_('AI Folder'), group: 'ai' },
  { id: 'aiJobs', title: N_('AI Jobs'), group: 'ai' },
];
export type AiPanelId = 'story' | 'slidePlan' | 'checks' | 'strategy' | 'personas' | 'review' | 'aiFolder' | 'aiJobs';

/** A v4 layout (one `ai` panel) as a v5 one: that panel is the Review now. */
export function migrateLayoutV4(json: string): string {
  return json
    .replace(/"ai"/g, '"review"')
    .replace(/"title":"AI Support"/g, '"title":"Review"');
}

/** Show an AI panel (opened where it belongs when it is closed) and tell it `detail`
 *  once it is there. */
export function showAiPanel(panel: AiPanelId, detail: Record<string, unknown> = {}) {
  window.dispatchEvent(new CustomEvent(SHOW_PANEL_EVENT, { detail: { id: panel } }));
  if (Object.keys(detail).length) {
    // the panel may be mounting now: say it again once it is there
    const send = () => window.dispatchEvent(new CustomEvent(AI_PANEL_EVENT, { detail: { panel, ...detail } }));
    send();
    window.setTimeout(send, 60);
  }
}

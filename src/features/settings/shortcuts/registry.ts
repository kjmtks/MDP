// Central registry of every customizable keyboard action. Each scattered handler
// resolves the keys it listens for from here (honoring per-workspace overrides in
// AppSettings.shortcuts), so shortcuts are remappable from the Settings screen.
//
// Combo format mirrors CodeMirror's: `Mod-Shift-Key` where `Mod` = Ctrl on
// win/linux and Cmd on mac. Named keys use their `KeyboardEvent.key` value
// (`ArrowRight`, `PageDown`, `Enter`, `Escape`, `Delete`, …); a literal space is
// `Space`; single characters are lowercased.
import { N_ } from '../../../i18n';

export type ShortcutScope = 'global' | 'editor' | 'slideshow' | 'presenter' | 'manipulation';

export interface ActionDef {
  id: string;
  label: string;
  scope: ShortcutScope;
  defaultKeys: string[];
  /** Listed in the UI but not rebindable (e.g. modifier-combinatorial nudging). */
  immutable?: boolean;
}

export const SCOPE_LABELS: Record<ShortcutScope, string> = {
  global: N_('Editor — Global'),
  editor: N_('Editor — Text'),
  slideshow: N_('Slideshow'),
  presenter: N_('Presenter View'),
  manipulation: N_('Edit-Layout (move/resize)'),
};

export const ACTIONS: ActionDef[] = [
  // ---- global (DOM handlers on the editor page) ----------------------------
  { id: 'global.slideshowToggle', label: N_('Start / stop slideshow'), scope: 'global', defaultKeys: ['F5'] },
  { id: 'global.overviewExit', label: N_('Close slide overview'), scope: 'global', defaultKeys: ['Escape'] },
  { id: 'global.previewPenToggle', label: N_('Toggle pen (preview)'), scope: 'global', defaultKeys: ['p'] },
  { id: 'global.historyBack', label: N_('Navigate back (hyperlink history)'), scope: 'global', defaultKeys: ['Alt-ArrowLeft'] },
  { id: 'global.historyForward', label: N_('Navigate forward (hyperlink history)'), scope: 'global', defaultKeys: ['Alt-ArrowRight'] },
  { id: 'global.editorFontIncrease', label: N_('Increase editor font'), scope: 'global', defaultKeys: ['Mod-=', 'Mod-;'] },
  { id: 'global.editorFontDecrease', label: N_('Decrease editor font'), scope: 'global', defaultKeys: ['Mod--'] },

  // ---- editor (CodeMirror keymap) ------------------------------------------
  { id: 'editor.save', label: N_('Save file'), scope: 'editor', defaultKeys: ['Mod-s'] },
  { id: 'editor.slidePrev', label: N_('Jump to previous slide'), scope: 'editor', defaultKeys: ['PageUp'] },
  { id: 'editor.slideNext', label: N_('Jump to next slide'), scope: 'editor', defaultKeys: ['PageDown'] },
  { id: 'editor.addReading', label: N_('Give the selection a reading for the narrator (ruby [[…|よみ]])'), scope: 'editor', defaultKeys: ['Mod-Alt-r'] },
  { id: 'editor.addToGlossary', label: N_('Add to glossary… — the selected term (or the ruby at the caret) read so in every deck of the folder'), scope: 'editor', defaultKeys: ['Mod-Alt-y'] },

  // ---- slideshow -----------------------------------------------------------
  { id: 'slideshow.toggleControls', label: N_('Toggle controls'), scope: 'slideshow', defaultKeys: ['p'] },
  { id: 'slideshow.undo', label: N_('Undo drawing'), scope: 'slideshow', defaultKeys: ['Mod-z'] },
  { id: 'slideshow.redo', label: N_('Redo drawing'), scope: 'slideshow', defaultKeys: ['Mod-y'] },
  { id: 'slideshow.clear', label: N_('Clear drawing'), scope: 'slideshow', defaultKeys: ['c'] },
  { id: 'slideshow.addSlide', label: N_('Add blank slide'), scope: 'slideshow', defaultKeys: ['n'] },
  { id: 'slideshow.next', label: N_('Next — the script\'s builds, emphases and events in order, then the next slide'), scope: 'slideshow', defaultKeys: ['ArrowRight', 'Space', 'Enter', 'PageDown'] },
  { id: 'slideshow.prev', label: N_('Back — one step of the script, then the previous slide'), scope: 'slideshow', defaultKeys: ['ArrowLeft', 'PageUp'] },
  { id: 'slideshow.nextSlide', label: N_('Next slide, skipping its builds, emphases and events'), scope: 'slideshow', defaultKeys: ['ArrowDown'] },
  { id: 'slideshow.prevSlide', label: N_('Previous slide, skipping its builds, emphases and events'), scope: 'slideshow', defaultKeys: ['ArrowUp'] },

  // ---- presenter -----------------------------------------------------------
  { id: 'presenter.penToggle', label: N_('Toggle pen'), scope: 'presenter', defaultKeys: ['p'] },
  { id: 'presenter.undo', label: N_('Undo drawing'), scope: 'presenter', defaultKeys: ['Mod-z'] },
  { id: 'presenter.redo', label: N_('Redo drawing'), scope: 'presenter', defaultKeys: ['Mod-y'] },
  { id: 'presenter.clear', label: N_('Clear drawing'), scope: 'presenter', defaultKeys: ['c'] },
  { id: 'presenter.addSlide', label: N_('Add blank slide'), scope: 'presenter', defaultKeys: ['n'] },
  { id: 'presenter.next', label: N_('Next — the script\'s builds, emphases and events in order, then the next slide'), scope: 'presenter', defaultKeys: ['ArrowRight', 'Space', 'Enter', 'PageDown'] },
  { id: 'presenter.prev', label: N_('Back — one step of the script, then the previous slide'), scope: 'presenter', defaultKeys: ['ArrowLeft', 'PageUp'] },
  { id: 'presenter.nextSlide', label: N_('Next slide, skipping its builds, emphases and events'), scope: 'presenter', defaultKeys: ['ArrowDown'] },
  { id: 'presenter.prevSlide', label: N_('Previous slide, skipping its builds, emphases and events'), scope: 'presenter', defaultKeys: ['ArrowUp'] },
  { id: 'presenter.historyBack', label: N_('Navigate back (hyperlink history)'), scope: 'presenter', defaultKeys: ['Alt-ArrowLeft'] },
  { id: 'presenter.historyForward', label: N_('Navigate forward (hyperlink history)'), scope: 'presenter', defaultKeys: ['Alt-ArrowRight'] },

  // ---- manipulation (edit-layout overlay) ----------------------------------
  { id: 'manip.deselect', label: N_('Deselect'), scope: 'manipulation', defaultKeys: ['Escape'] },
  { id: 'manip.delete', label: N_('Delete selected'), scope: 'manipulation', defaultKeys: ['Delete', 'Backspace'] },
  { id: 'manip.nudge', label: N_('Move / resize selected (arrow keys — Shift = coarse, Alt = fine, Ctrl = resize)'), scope: 'manipulation', defaultKeys: ['Arrows'], immutable: true },
  { id: 'manip.rotate', label: N_('Rotate selected ([ and ] — Shift = 15°)'), scope: 'manipulation', defaultKeys: ['[', ']'], immutable: true },
];

export const ACTIONS_BY_SCOPE: Record<ShortcutScope, ActionDef[]> = ACTIONS.reduce((acc, a) => {
  (acc[a.scope] ||= []).push(a);
  return acc;
}, {} as Record<ShortcutScope, ActionDef[]>);

export function actionById(id: string): ActionDef | undefined {
  return ACTIONS.find((a) => a.id === id);
}

// React Flow's own words — the zoom buttons' tooltips and names, and what a screen reader is told
// about moving and deleting nodes and arrows — in the UI's language. The Story and Strategy graphs
// pass it as ReactFlow's `ariaLabelConfig` (English: React Flow's defaults).
import { useMemo } from 'react';
import type { AriaLabelConfig } from '@xyflow/react';
import { N_, tFor, useLang, type Lang } from '../../i18n';

// the arrow key's direction React Flow reports when a selected node is moved
const DIRECTION: Record<string, string> = { up: N_('up'), down: N_('down'), left: N_('left'), right: N_('right') };

function flowAriaLabels(lang: Lang): Partial<AriaLabelConfig> {
  if (lang === 'en') return {};
  return {
    'node.a11yDescription.default': tFor(lang, 'Press enter or space to select a node. You can then use the arrow keys to move the node around. Press delete to remove it and escape to cancel.'),
    'node.a11yDescription.keyboardDisabled': tFor(lang, 'Press enter or space to select a node. Press delete to remove it and escape to cancel.'),
    'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) => tFor(lang, 'Moved selected node {direction}. New position, x: {x}, y: {y}', {
      direction: DIRECTION[direction] ? tFor(lang, DIRECTION[direction]) : direction, x, y,
    }),
    'edge.a11yDescription.default': tFor(lang, 'Press enter or space to select an edge. You can then press delete to remove it or escape to cancel.'),
    'controls.ariaLabel': tFor(lang, 'Control Panel'),
    'controls.zoomIn.ariaLabel': tFor(lang, 'Zoom In'),
    'controls.zoomOut.ariaLabel': tFor(lang, 'Zoom Out'),
    'controls.fitView.ariaLabel': tFor(lang, 'Fit View'),
    'controls.interactive.ariaLabel': tFor(lang, 'Toggle Interactivity'),
    'minimap.ariaLabel': tFor(lang, 'Mini Map'),
    'handle.ariaLabel': tFor(lang, 'Handle'),
  };
}

/** ReactFlow's `ariaLabelConfig` for the UI's language (the same object while the language stays). */
export function useFlowAriaLabels(): Partial<AriaLabelConfig> {
  const lang = useLang();
  return useMemo(() => flowAriaLabels(lang), [lang]);
}

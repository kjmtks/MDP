import React, { memo } from 'react';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { SlideScaler } from '../../slide/components/SlideScaler';
import { SlideView } from '../../slide/components/SlideView';

/** One slide of the previewed deck, drawn as the thumbnails draw it (no module scripts),
 *  `width` px wide. `slide` = the MCP tools' number (index + 1). */
export const SlidePicture: React.FC<{ slide: number; width: number; className?: string }> = memo(({ slide, width, className }) => {
  const p = usePreview();
  const s = p.slides?.[slide - 1];
  const size = p.slideSize;
  if (!s || !size?.width || !size?.height) return null;
  return (
    <div className={`mdp-story-pic${className ? ` ${className}` : ''}`} style={{ width, height: Math.round((width * size.height) / size.width) }}>
      <SlideScaler width={size.width} height={size.height} marginRate={1}>
        <SlideView
          html={s.html}
          raw={s.raw}
          basePath={p.basePath}
          isActive={true}
          className={s.className}
          slideSize={size}
          header={s.header}
          footer={s.footer}
          drawings={p.drawings?.[slide - 1]}
          isEnabledPointerEvents={false}
          runScripts={false}
        />
      </SlideScaler>
    </div>
  );
});
SlidePicture.displayName = 'SlidePicture';

import React, { memo, useState } from 'react';
import { FILES_PREFIX } from '../../../api/base';
import { isElectron } from '../../../api/apiClient';

/** A persona's face: its icon (an image in its folder — shown through <img>, so an SVG
 *  drawn by an AI runs nothing) or the default silhouette of a bust in its colour. */
export const PersonaAvatar = memo(function PersonaAvatar({ persona, size = 28, version = 0, ring, className }: {
  persona: { name: string; title?: string; color: string; iconPath?: string | null };
  size?: number;
  /** bumped when an icon may have been replaced under the same name */
  version?: number;
  /** a coloured ring (e.g. a persona below its target) */
  ring?: string;
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const src = persona.iconPath
    ? `${isElectron() ? 'mdp-file:///' : FILES_PREFIX}${persona.iconPath.split('/').map(encodeURIComponent).join('/')}?v=${version}`
    : null;
  const style: React.CSSProperties = {
    width: size, height: size, borderRadius: '50%', flex: 'none', display: 'inline-block',
    boxShadow: ring ? `0 0 0 2px ${ring}` : undefined, objectFit: 'cover', background: persona.color,
  };
  const label = persona.title || persona.name;
  if (src && broken !== src) {
    return <img className={`mdp-persona-avatar ${className || ''}`} src={src} alt={label} title={label} style={style} onError={() => setBroken(src)} draggable={false} />;
  }
  return (
    <svg className={`mdp-persona-avatar ${className || ''}`} viewBox="0 0 40 40" width={size} height={size} style={style} role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx="20" cy="20" r="20" fill={persona.color} />
      <circle cx="20" cy="15.5" r="7" fill="#fff" fillOpacity="0.92" />
      <path d="M6.5 37.5c0-8 6-13 13.5-13s13.5 5 13.5 13" fill="#fff" fillOpacity="0.92" />
    </svg>
  );
});

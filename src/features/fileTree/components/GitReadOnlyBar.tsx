import React, { useEffect, useState } from 'react';
import LockIcon from '@mui/icons-material/LockOutlined';
import { apiClient } from '../../../api/apiClient';
import type { GitLinkInfo } from '../../../types';
import { commitWhen } from '../gitLinkPaths';
import { t, useLang } from '../../../i18n';

// Above the editor of a file in a git link (`.mdpgitrepos`): it is read-only here, which
// commit it is from, and where it is changed (KJPortal, when the repository is there).
export const GitReadOnlyBar: React.FC<{ path: string }> = ({ path }) => {
  const lang = useLang();
  const [info, setInfo] = useState<GitLinkInfo | null>(null);
  useEffect(() => {
    let alive = true;
    apiClient.gitLinkInfo(path).then((i) => { if (alive) setInfo(i); }).catch(() => {});
    const off = apiClient.onGitLinkChanged(() => {
      apiClient.gitLinkInfo(path).then((i) => { if (alive) setInfo(i); }).catch(() => {});
    });
    return () => { alive = false; off(); };
  }, [path]);

  return (
    <div className="mdp-git-readonly" style={{
      display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 10px',
      fontSize: '0.78rem', color: 'var(--app-text-secondary)', background: 'color-mix(in srgb, #22d3ee 10%, var(--app-bg-panel))',
      borderBottom: '1px solid var(--app-border-subtle)', flexShrink: 0,
    }}>
      <LockIcon sx={{ fontSize: 15, color: '#22d3ee' }} />
      <span>
        {info?.commit
          ? t('Read-only: from {where}, commit {short} ({when}).', { where: info.display, short: info.short || '', when: commitWhen(info.time, lang) })
          : t('Read-only: this file is in a git link.')}
        {' '}
        {t('Change it in the repository.')}
        {info?.offline ? ' ' + t('Offline: the commit last fetched.') : ''}
      </span>
      {info?.portal && (
        <a href={info.portal} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--app-accent)' }}>
          {t('Open in KJPortal')}
        </a>
      )}
    </div>
  );
};

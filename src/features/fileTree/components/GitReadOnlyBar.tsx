import React, { useEffect, useState } from 'react';
import LockIcon from '@mui/icons-material/LockOutlined';
import { apiClient } from '../../../api/apiClient';
import type { GitLinkInfo } from '../../../types';
import { commitWhen } from '../gitLinkPaths';
import { t, tRich, useLang } from '../../../i18n';
import { notify, reportError } from '../../../components/error/errorReporter';

const LINK: React.CSSProperties = { color: 'var(--app-accent)' };
const BUTTON: React.CSSProperties = { ...LINK, background: 'none', border: 'none', padding: 0, font: 'inherit', cursor: 'pointer', textDecoration: 'underline' };

// Above the editor of a file in a git link (`.mdpgitrepos`): it is read-only here, which commit
// it is from (the commit's page, where MDP knows the host's software), how it is changed — in a
// clone of the repository, committed and pushed with one's own git tool (the command copied) —,
// and its page on the web. MDP is not a git client: a link always shows its branch's newest.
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

  const copyClone = async () => {
    if (!info?.clone) return;
    try { await navigator.clipboard.writeText(info.clone); notify(t('Copied: {command}', { command: info.clone }), { severity: 'info' }); }
    catch (e) { reportError(t('Could not copy.'), { detail: e }); }
  };

  return (
    <div className="mdp-git-readonly" style={{
      display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 10px',
      fontSize: '0.78rem', color: 'var(--app-text-secondary)', background: 'color-mix(in srgb, #22d3ee 10%, var(--app-bg-panel))',
      borderBottom: '1px solid var(--app-border-subtle)', flexShrink: 0,
    }}>
      <LockIcon sx={{ fontSize: 15, color: '#22d3ee' }} />
      <span>
        {info?.commit
          ? tRich('Read-only: from {where}, commit <0>{short}</0> ({when}).', {
            0: info.commitUrl ? <a href={info.commitUrl} target="_blank" rel="noopener noreferrer" style={LINK} data-part="git-commit" /> : <span />,
          }, { where: info.display, short: info.short || '', when: commitWhen(info.time, lang) })
          : t('Read-only: this file is in a git link.')}
        {' '}
        {t('To change it, edit a clone of the repository and push it.')}
        {info?.offline ? ' ' + t('Offline: the commit last fetched.') : ''}
      </span>
      {info?.clone && (
        <button type="button" style={BUTTON} onClick={() => void copyClone()} title={info.clone} data-act="git-clone">
          {t('Copy the clone command')}
        </button>
      )}
      {info?.web && (
        <a href={info.web} target="_blank" rel="noopener noreferrer" style={LINK} data-act="git-web">
          {t('Open on the web')}
        </a>
      )}
    </div>
  );
};

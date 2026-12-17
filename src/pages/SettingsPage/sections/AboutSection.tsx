import React, { useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import licensesText from '../../../../public/ThirdPartyNotices.txt?raw';
import mdpIcon from '../../../assets/icon-filled.svg';
import { t, useLang } from '../../../i18n';

export const AboutSection: React.FC = () => {
  useLang();
  const [version, setVersion] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    apiClient.getAppVersion().then((v) => { if (!cancelled) setVersion(v); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  return (
    <div>
      <h2 className="settings-section-title">{t('About')}</h2>
      <p className="settings-section-desc">{t('Version information and third-party licenses.')}</p>

      <div className="settings-field" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <img src={mdpIcon} alt="MDP" style={{ width: 44, height: 44 }} />
        <div>
          <div style={{ fontWeight: 800, fontSize: '1.1rem', letterSpacing: 1 }}>MDP</div>
          <div style={{ color: 'var(--app-text-muted)', fontSize: '0.85rem' }}>
            {t('Version {version}', { version: version || '…' })}
          </div>
        </div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Third-party licenses')}</div>
        <pre className="settings-about-pre">{licensesText || t('Cannot find license information.')}</pre>
      </div>
    </div>
  );
};

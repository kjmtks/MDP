import React from 'react';
import { TextField } from '@mui/material';
import { useAppSettings } from '../../../features/settings/AppSettingsContext';
import { t, tRich, useLang } from '../../../i18n';

const fieldSx = {
  maxWidth: 420,
  '& .MuiInputBase-root': { color: 'var(--app-text)', backgroundColor: 'var(--app-bg-editor)' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-strong)' },
  '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-accent)' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-muted)' },
};

export const ProfileSection: React.FC = () => {
  useLang();
  const { settings, update } = useAppSettings();

  return (
    <div>
      <h2 className="settings-section-title">{t('Author profile')}</h2>
      <p className="settings-section-desc">
        {tRich('Default author details. When you create a new slide, these values pre-fill the cover meta (<0>@presenter</0>, <1>@affiliation</1>, <2>@contact</2>). Leave a field blank to keep the template\'s own placeholder. A folder\'s <3>.mdp</3> can OVERRIDE these per folder (right-click the <4>.mdp</4> → Configure); these app-wide values are the fallback.', { 0: <code />, 1: <code />, 2: <code />, 3: <code />, 4: <code /> })}
      </p>

      <div className="settings-field">
        <div className="settings-field-label">{t('Name')}</div>
        <TextField
          size="small" fullWidth variant="outlined" sx={fieldSx}
          placeholder={t('Your Name')}
          value={settings.authorName}
          onChange={(e) => update({ authorName: e.target.value })}
        />
        <div className="settings-field-hint">{tRich('Written to the <0>@presenter</0> directive.', { 0: <code /> })}</div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Affiliation')}</div>
        <TextField
          size="small" fullWidth variant="outlined" sx={fieldSx}
          placeholder={t('Your Affiliation')}
          value={settings.authorAffiliation}
          onChange={(e) => update({ authorAffiliation: e.target.value })}
        />
        <div className="settings-field-hint">{tRich('Written to the <0>@affiliation</0> directive.', { 0: <code /> })}</div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Email')}</div>
        <TextField
          size="small" fullWidth variant="outlined" sx={fieldSx}
          placeholder="you@example.com"
          value={settings.authorEmail}
          onChange={(e) => update({ authorEmail: e.target.value })}
        />
        <div className="settings-field-hint">{tRich('Written to the <0>@contact</0> directive.', { 0: <code /> })}</div>
      </div>
    </div>
  );
};

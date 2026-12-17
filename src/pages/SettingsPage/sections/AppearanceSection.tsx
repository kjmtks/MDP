import React from 'react';
import { Slider } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import { useAppSettings } from '../../../features/settings/AppSettingsContext';
import { APP_THEMES } from '../../../styles/appThemes';
import { LANGUAGES, setLangSetting, systemLang, t, tRich, translate, useLang, useLangSetting, type LangSetting } from '../../../i18n';

export const AppearanceSection: React.FC = () => {
  const lang = useLang();
  const langSetting = useLangSetting();
  const { settings, update } = useAppSettings();
  const sys = LANGUAGES.find((l) => l.id === systemLang())?.name || 'English';
  const langChoices: { id: LangSetting; label: string }[] = [
    { id: 'auto', label: t('Follow the system ({name})', { name: sys }) },
    ...LANGUAGES.map((l) => ({ id: l.id as LangSetting, label: l.name })),
  ];

  return (
    <div>
      <h2 className="settings-section-title">{t('Appearance')}</h2>
      <p className="settings-section-desc">{tRich('Theme and font sizes for the editor app. (Slide themes are set per deck with the <0>@theme</0> directive.)', { 0: <code /> })}</p>

      <div className="settings-field" data-setting="language">
        {/* Named in both languages: someone who cannot read the one shown still finds it. */}
        <div className="settings-field-label">{t('Language')}{lang === 'en' ? ' · 言語' : ' · Language'}</div>
        <div style={{ display: 'flex', gap: 20, marginTop: 6, flexWrap: 'wrap' }}>
          {langChoices.map((c) => (
            <label key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="radio" name="mdp-language" value={c.id} checked={langSetting === c.id} onChange={() => void setLangSetting(c.id)} />
              <span>{c.label}</span>
            </label>
          ))}
        </div>
        <div className="settings-field-hint">{t('The language of menus, panels and messages on this computer. Slides, scripts and what is sent to an AI keep their own language.')}</div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('App theme')}</div>
        <div className="app-theme-grid">
          {APP_THEMES.map((t) => {
            const active = settings.appTheme === t.id;
            return (
              <div
                key={t.id}
                className={`app-theme-card${active ? ' active' : ''}`}
                data-app-theme={t.id}
                onClick={() => update({ appTheme: t.id })}
              >
                <div className="app-theme-swatch">
                  <span style={{ background: 'var(--app-bg-header)' }} />
                  <span style={{ background: 'var(--app-bg-panel)' }} />
                  <span style={{ background: 'var(--app-bg-editor)' }} />
                  <span style={{ background: 'var(--app-accent)' }} />
                </div>
                <div className="app-theme-card-label">
                  <span>{translate(t.label)}</span>
                  {active && <CheckIcon fontSize="small" sx={{ color: 'var(--app-accent)' }} />}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('App UI font size — {appFontSize}px', { appFontSize: settings.appFontSize })}</div>
        <Slider
          value={settings.appFontSize}
          min={11} max={20} step={1} marks
          valueLabelDisplay="auto"
          onChange={(_e, v) => update({ appFontSize: v as number })}
          sx={{ maxWidth: 360, color: 'var(--app-accent)' }}
        />
        <div className="settings-field-hint">{t('Base size for menus, panels and this settings screen.')}</div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Editor font size — {editorFontSize}px', { editorFontSize: settings.editorFontSize })}</div>
        <Slider
          value={settings.editorFontSize}
          min={10} max={40} step={1}
          valueLabelDisplay="auto"
          onChange={(_e, v) => update({ editorFontSize: v as number })}
          sx={{ maxWidth: 360, color: 'var(--app-accent)' }}
        />
        <div className="settings-field-hint">{t('Code editor font size (also adjustable with Ctrl + mouse wheel).')}</div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Cursor thickness — {editorCaretWidth}px', { editorCaretWidth: settings.editorCaretWidth })}</div>
        <Slider
          value={settings.editorCaretWidth}
          min={1} max={6} step={1} marks
          valueLabelDisplay="auto"
          onChange={(_e, v) => update({ editorCaretWidth: v as number })}
          sx={{ maxWidth: 360, color: 'var(--app-accent)' }}
        />
        <div className="settings-field-hint">{t('Width of the text cursor (caret) in the editor.')}</div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Editor line height — {lineHeight}', { lineHeight: settings.editorLineHeight.toFixed(1) })}</div>
        <Slider
          value={settings.editorLineHeight}
          min={1.2} max={2.4} step={0.1}
          valueLabelDisplay="auto"
          onChange={(_e, v) => update({ editorLineHeight: v as number })}
          sx={{ maxWidth: 360, color: 'var(--app-accent)' }}
        />
        <div className="settings-field-hint">{t('Line spacing in the code editor.')}</div>
      </div>
    </div>
  );
};

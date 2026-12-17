import React from 'react';
import { useAppSettings } from '../../../features/settings/AppSettingsContext';
import { ReadingSpeedField } from './ReadingSpeedField';
import { t, tRich, useLang } from '../../../i18n';

const radioRow: React.CSSProperties = { display: 'flex', gap: 20, marginTop: 6, flexWrap: 'wrap' };
const radioLabel: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' };

export const GeneralSection: React.FC = () => {
  useLang();
  const { settings, update } = useAppSettings();

  return (
    <div>
      <h2 className="settings-section-title">{t('General')}</h2>
      <p className="settings-section-desc">{t('Miscellaneous editor preferences.')}</p>

      <div className="settings-field">
        <div className="settings-field-label">{t('PDF export filename')}</div>
        <div style={radioRow}>
          <label style={radioLabel}>
            <input
              type="radio"
              name="pdfNameSource"
              checked={settings.pdfNameSource === 'filename'}
              onChange={() => update({ pdfNameSource: 'filename' })}
            />
            <span>{t('Deck file name')}</span>
          </label>
          <label style={radioLabel}>
            <input
              type="radio"
              name="pdfNameSource"
              checked={settings.pdfNameSource === 'title'}
              onChange={() => update({ pdfNameSource: 'title' })}
            />
            <span>{tRich('Deck title (<0>@title</0>)', { 0: <code /> })}</span>
          </label>
        </div>
        <div className="settings-field-hint">{tRich('Default filename suggested when exporting to PDF. “Deck title” falls back to the file name when the deck has no <0>@title</0>.', { 0: <code /> })}</div>
      </div>

      <ReadingSpeedField />
    </div>
  );
};

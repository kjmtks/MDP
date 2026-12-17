import React, { useState } from 'react';
import { IconButton, Tooltip } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PaletteIcon from '@mui/icons-material/Palette';
import TuneIcon from '@mui/icons-material/Tune';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import KeyboardIcon from '@mui/icons-material/Keyboard';
import ExtensionIcon from '@mui/icons-material/Extension';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import HubIcon from '@mui/icons-material/Hub';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import MinimizeIcon from '@mui/icons-material/Remove';
import MaximizeIcon from '@mui/icons-material/CropSquare';
import CloseIcon from '@mui/icons-material/Close';
import { isElectron } from '../../api/apiClient';
import { isMac } from '../../utils/osUtils';
import { closeSettings, settingsSectionFromHash } from '../../features/settings/nav';
import { AppearanceSection } from './sections/AppearanceSection';
import { GeneralSection } from './sections/GeneralSection';
import { ProfileSection } from './sections/ProfileSection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { AssetsSection } from './sections/AssetsSection';
import { AiSpecSection } from './sections/AiSpecSection';
import { McpSection } from './sections/McpSection';
import { AiRunnerSection } from './sections/AiRunnerSection';
import { AboutSection } from './sections/AboutSection';
import './SettingsPage.css';
import { N_, t, useLang } from '../../i18n';

type SectionId = 'appearance' | 'general' | 'profile' | 'shortcuts' | 'assets' | 'ai' | 'mcp' | 'aiRunner' | 'about';
const SECTION_IDS: SectionId[] = ['appearance', 'general', 'profile', 'shortcuts', 'assets', 'ai', 'mcp', 'aiRunner', 'about'];

type NavItem = { id: SectionId; label: string; Icon: typeof PaletteIcon };
// The presentation tool's settings first; everything for working with an AI under
// its own heading (the AI panels' settings) — someone who only presents
// never needs to open that group.
const NAV_GROUPS: { title?: string; items: NavItem[] }[] = [
  {
    items: [
      { id: 'appearance', label: N_('Appearance'), Icon: PaletteIcon },
      { id: 'general', label: N_('General'), Icon: TuneIcon },
      { id: 'profile', label: N_('Author profile'), Icon: PersonOutlineIcon },
      { id: 'shortcuts', label: N_('Shortcuts'), Icon: KeyboardIcon },
      { id: 'assets', label: N_('Assets'), Icon: ExtensionIcon },
    ],
  },
  {
    title: N_('AI support'),
    items: [
      { id: 'ai', label: N_('AI prompt'), Icon: AutoAwesomeIcon },
      { id: 'mcp', label: 'MCP', Icon: HubIcon },
      { id: 'aiRunner', label: N_('AI runner'), Icon: SmartToyOutlinedIcon },
    ],
  },
  { items: [{ id: 'about', label: N_('About'), Icon: InfoOutlinedIcon }] },
];

const winBtnSx = { minWidth: 0, width: 46, borderRadius: 0, color: 'var(--app-text-muted)', '&:hover': { backgroundColor: 'var(--app-bg-hover)', color: 'var(--app-text-strong)' } };

export const SettingsPage: React.FC = () => {
  useLang();
  const [section, setSection] = useState<SectionId>(() => {
    const s = settingsSectionFromHash();
    return s && (SECTION_IDS as string[]).includes(s) ? s as SectionId : 'appearance';
  });

  // On macOS the window's traffic-light buttons sit at the top-left, so pad the
  // bar (matches MainHeader) to keep the Back button clear of them.
  const mac = isElectron() && isMac();

  return (
    <div className="settings-overlay">
      <div className="settings-topbar" style={{ paddingLeft: mac ? 80 : undefined }}>
        <Tooltip title={t('Back to editor')}>
          <IconButton size="small" onClick={closeSettings} sx={{ color: 'var(--app-text-muted)', '&:hover': { color: 'var(--app-text-strong)' } }}>
            <ArrowBackIcon />
          </IconButton>
        </Tooltip>
        <span className="settings-title">{t('Settings')}</span>
        <div style={{ flex: 1 }} />
        {isElectron() && !isMac() && (
          <div style={{ display: 'flex', height: 48 }}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <IconButton sx={winBtnSx} onClick={() => (window as any).electronAPI?.minimize()}><MinimizeIcon fontSize="small" /></IconButton>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <IconButton sx={winBtnSx} onClick={() => (window as any).electronAPI?.maximize()}><MaximizeIcon fontSize="small" style={{ transform: 'scale(0.8)' }} /></IconButton>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <IconButton sx={{ ...winBtnSx, '&:hover': { backgroundColor: 'var(--app-danger)', color: '#fff' } }} onClick={() => (window as any).electronAPI?.close()}><CloseIcon fontSize="small" /></IconButton>
          </div>
        )}
      </div>

      <div className="settings-body">
        <nav className="settings-nav">
          {NAV_GROUPS.map((g, gi) => (
            <React.Fragment key={gi}>
              {g.title
                ? <div className="settings-nav-group">{t(g.title)}</div>
                : gi > 0 && <div className="settings-nav-sep" />}
              {g.items.map(({ id, label, Icon }) => (
                <div
                  key={id}
                  className={`settings-nav-item${section === id ? ' active' : ''}`}
                  onClick={() => setSection(id)}
                >
                  <Icon fontSize="small" />
                  <span>{t(label)}</span>
                </div>
              ))}
            </React.Fragment>
          ))}
        </nav>
        <div className="settings-content">
          {section === 'appearance' && <AppearanceSection />}
          {section === 'general' && <GeneralSection />}
          {section === 'profile' && <ProfileSection />}
          {section === 'shortcuts' && <ShortcutsSection />}
          {section === 'assets' && <AssetsSection />}
          {section === 'ai' && <AiSpecSection />}
          {section === 'mcp' && <McpSection />}
          {section === 'aiRunner' && <AiRunnerSection />}
          {section === 'about' && <AboutSection />}
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { Button, ToggleButton, ToggleButtonGroup } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { apiClient, isElectron } from '../../../api/apiClient';
import { reportError } from '../../../components/error/errorReporter';
import { useAppSettings } from '../../../features/settings/AppSettingsContext';
import { t, tRich, useLang } from '../../../i18n';

type McpInfo = { running: boolean; port: number; serverPath: string; exePath: string; isPackaged: boolean };
type HostId = 'claude-desktop' | 'claude-code' | 'cursor' | 'vscode';
type HostCfg = { supported: boolean; path?: string; exists?: boolean; text?: string; hasEntry?: boolean; invalid?: boolean; subset?: boolean };

// Hosts whose config is a global JSON file MDP can read + write directly (Claude
// Code = user scope in ~/.claude.json). Claude Code / VS Code that aren't here stay
// copy-only.
const REGISTERABLE: HostId[] = ['claude-desktop', 'cursor', 'claude-code'];
const HOST_LABEL: Record<HostId, string> = { 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', cursor: 'Cursor', vscode: 'VS Code (Claude)' };

const hostToggleSx = {
  textTransform: 'none', fontSize: '0.78rem', py: 0.4, color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-subtle)',
  '&.Mui-selected': { color: 'var(--app-accent-contrast, #fff)', bgcolor: 'var(--app-accent)' },
  '&.Mui-selected:hover': { bgcolor: 'color-mix(in srgb, var(--app-accent) 85%, black)' },
};

// The stdio proxy launch spec (same for every host): dev = plain node; packaged =
// the MDP executable running as node (the proxy file ships asar-unpacked).
const launchOf = (info: McpInfo) => info.isPackaged
  ? { command: info.exePath, args: [info.serverPath], env: { ELECTRON_RUN_AS_NODE: '1' } as Record<string, string> }
  : { command: 'node', args: [info.serverPath], env: undefined as Record<string, string> | undefined };

function snippetFor(host: HostId, info: McpInfo): { text: string; hint: string } {
  const l = launchOf(info);
  const server = { command: l.command, args: l.args, ...(l.env ? { env: l.env } : {}) };
  switch (host) {
    case 'claude-desktop':
      return {
        text: JSON.stringify({ mcpServers: { mdp: server } }, null, 2),
        hint: t('Add to claude_desktop_config.json (Claude Desktop → Settings → Developer → Edit Config), then restart Claude Desktop.'),
      };
    case 'claude-code': {
      const envFlag = l.env ? Object.entries(l.env).map(([k, v]) => `--env ${k}=${v} `).join('') : '';
      return {
        text: `claude mcp add mdp ${envFlag}-- "${l.command}" "${l.args[0]}"`,
        hint: t('Run in a terminal. Add -s user after "add" to enable it for every project (default: the current project only).'),
      };
    }
    case 'cursor':
      return {
        text: JSON.stringify({ mcpServers: { mdp: server } }, null, 2),
        hint: t('Save as ~/.cursor/mcp.json (global) or .cursor/mcp.json inside a project.'),
      };
    case 'vscode':
      return {
        text: JSON.stringify({ mcpServers: { mdp: { type: 'stdio', ...server } } }, null, 2),
        hint: t('Save as .mcp.json in your workspace ROOT (for the Claude Code extension / CLI in VS Code). Reload the window / start a new Claude session and APPROVE the project MCP server when prompted. (Not VS Code / GitHub Copilot — that uses a different .vscode/mcp.json with a "servers" key and is not targeted here.)'),
      };
  }
}

// Settings → MCP: opt-in switch for the local MCP control bridge, plus a
// ready-made Claude Desktop config snippet pointing at the stdio proxy
// (app/mcp-server.cjs). Everything runs on 127.0.0.1 with a per-session token.
export const McpSection: React.FC = () => {
  useLang();
  const { settings, update } = useAppSettings();
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [host, setHost] = useState<HostId>('claude-desktop');
  const [copied, setCopied] = useState(false);

  const [hostCfg, setHostCfg] = useState<HostCfg | null>(null);
  const [registering, setRegistering] = useState(false);
  const [registered, setRegistered] = useState(false);

  // A user-picked config-file path for the current host overrides the platform
  // guess. Persisted per host in settings so it's remembered across sessions.
  const pathOverride = settings.mcpHostConfigPaths?.[host] || undefined;
  const setPathOverride = (p: string | undefined) => {
    const next = { ...(settings.mcpHostConfigPaths || {}) };
    if (p) next[host] = p; else delete next[host];
    update({ mcpHostConfigPaths: next });
  };

  const refresh = () => { apiClient.getMcpInfo().then(setInfo).catch(() => {}); };
  useEffect(() => { refresh(); }, []);
  // The bridge starts/stops asynchronously after the toggle — re-read shortly after.
  useEffect(() => { const t = setTimeout(refresh, 400); return () => clearTimeout(t); }, [settings.mcpEnabled]);

  // Load the host's current config file (registerable hosts only), from the
  // user-chosen path if set, else the platform default.
  const loadHostCfg = () => { apiClient.mcpGetHostConfig(host, pathOverride).then(setHostCfg).catch(() => setHostCfg(null)); };
  useEffect(() => {
    setRegistered(false);
    if (REGISTERABLE.includes(host)) loadHostCfg(); else setHostCfg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, pathOverride]);

  const chooseFile = async () => {
    try {
      const r = await apiClient.mcpPickHostConfig(host);
      if (!r.canceled && r.path) setPathOverride(r.path); // triggers reload via effect
      else if (r.error) reportError(r.error);
    } catch (e) { reportError(t('Could not open the file picker.'), { detail: e }); }
  };

  const register = async () => {
    setRegistering(true);
    try {
      const r = await apiClient.mcpRegisterHost(host, pathOverride);
      if (r.success) { setRegistered(true); loadHostCfg(); setTimeout(() => setRegistered(false), 3000); }
      else reportError(r.error || t('Could not write the config file.'));
    } finally { setRegistering(false); }
  };

  const snip = info ? snippetFor(host, info) : null;
  const registerable = REGISTERABLE.includes(host) && hostCfg?.supported;
  // the config file's state, after its path (one sentence each)
  const cfgState = !hostCfg ? ''
    : !hostCfg.exists
      ? t('not created yet; Register will create it.')
      : hostCfg.invalid
        ? t('⚠ this file is not valid JSON — fix it manually first.')
        : hostCfg.hasEntry
          ? t('MDP is already registered here; Register overwrites that entry (other servers are kept).')
          : t('MDP is not registered yet.');

  const copy = async () => {
    if (!snip) return;
    try { await navigator.clipboard.writeText(snip.text); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* selectable below */ }
  };

  if (!isElectron()) {
    return (
      <div>
        <h2 className="settings-section-title">MCP (Claude Desktop)</h2>
        <p className="settings-section-desc">{t('MCP integration is available in the desktop (Electron) app only.')}</p>
      </div>
    );
  }

  return (
    <div>
      <h2 className="settings-section-title">MCP (Claude Desktop)</h2>
      <p className="settings-section-desc">
        {t('Let an MCP host such as Claude Desktop author and inspect your slides: it can read the slide format and your modules/themes, read existing decks (to imitate your style), write and edit decks live in the editor, check each slide for overflow / sparseness, and render slides as images. Everything runs locally on 127.0.0.1 with a per-session token.')}
      </p>

      <div className="settings-field">
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={settings.mcpEnabled} onChange={(e) => update({ mcpEnabled: e.target.checked })} />
          <span style={{ color: 'var(--app-text-strong)', fontWeight: 600 }}>{t('Enable MCP integration')}</span>
        </label>
        <div className="settings-field-hint">
          {info?.running ? t('Status: running on 127.0.0.1:{port}.', { port: info.port }) : t('Status: stopped.')}{' '}
          {t('While enabled, any local process that can read your user folder can control MDP through the bridge — leave this off if you don\'t use it.')}
        </div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Connect a host')}</div>
        <div className="settings-field-hint">
          {t('The same stdio server works with any MCP host. Pick yours; MDP must be running with MCP enabled (above) for the tools to work.')}
        </div>
        <ToggleButtonGroup exclusive size="small" value={host} onChange={(_, v) => v && setHost(v)} sx={{ mt: 0.5, mb: 1 }}>
          <ToggleButton value="claude-desktop" sx={hostToggleSx}>Claude Desktop</ToggleButton>
          <ToggleButton value="claude-code" sx={hostToggleSx}>Claude Code</ToggleButton>
          <ToggleButton value="cursor" sx={hostToggleSx}>Cursor</ToggleButton>
          <ToggleButton value="vscode" sx={hostToggleSx}>VS Code (Claude)</ToggleButton>
        </ToggleButtonGroup>

        {registerable ? (
          <>
            <div className="settings-field-hint">
              {pathOverride
                ? tRich('Config file: <0>{path}</0> (you chose this file) — {state}', { 0: <code /> }, { path: hostCfg!.path, state: cfgState })
                : tRich('Config file: <0>{path}</0> (default location — guessed) — {state}', { 0: <code /> }, { path: hostCfg!.path, state: cfgState })}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '2px 0 6px' }}>
              <Button variant="text" size="small" onClick={chooseFile}
                sx={{ textTransform: 'none', color: 'var(--app-text-secondary)' }}>
                {t('Choose config file…')}
              </Button>
              {pathOverride && (
                <Button variant="text" size="small" onClick={() => setPathOverride(undefined)}
                  sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }}>
                  {t('Use default location')}
                </Button>
              )}
            </div>
            <div className="settings-field-hint" style={{ marginTop: 0 }}>
              {tRich('If the path above isn\'t where your {host} config actually lives, click <0>Choose config file…</0> and pick it yourself (in {host}, open Settings → Developer → Edit Config to locate it). MDP will read and register into the file you pick.', { 0: <b /> }, { host: HOST_LABEL[host] })}
            </div>
            {hostCfg!.subset && (
              <div className="settings-field-hint">
                {tRich('Showing only the <0>mcpServers</0> section — the rest of this file (your Claude Code history and login) is left untouched, and a <1>.mdp-backup</1> copy is saved before writing.', { 0: <code />, 1: <code /> })}
              </div>
            )}
            {hostCfg!.exists && !hostCfg!.invalid && (
              <pre className="settings-about-pre" style={{ whiteSpace: 'pre-wrap', maxHeight: 220 }}>{hostCfg!.text}</pre>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                variant="contained" size="small"
                startIcon={registered ? <CheckCircleOutlineIcon /> : undefined}
                onClick={register}
                disabled={registering || (hostCfg!.exists && hostCfg!.invalid)}
                sx={{ textTransform: 'none', bgcolor: 'var(--app-accent)' }}
              >
                {registered ? t('Registered') : (registering ? t('Writing…') : (hostCfg!.hasEntry ? t('Re-register (overwrite)') : t('Register')))}
              </Button>
              <Button variant="text" size="small" startIcon={<ContentCopyIcon />} onClick={copy} disabled={!snip}
                sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }}>
                {copied ? t('Copied!') : t('Copy snippet instead')}
              </Button>
            </div>
            <div className="settings-field-hint" style={{ marginTop: 6 }}>
              {host === 'claude-code' ? t('Start a new Claude Code session to load MDP (verify with: claude mcp list).') : t('Restart {host} after registering to load MDP.', { host: HOST_LABEL[host] })}
            </div>
          </>
        ) : (
          <>
            <div className="settings-field-hint">{snip?.hint || ''}</div>
            <pre className="settings-about-pre" style={{ whiteSpace: 'pre-wrap', maxHeight: 220 }}>{snip?.text || t('Loading…')}</pre>
            <Button variant="outlined" size="small" startIcon={<ContentCopyIcon />} onClick={copy} disabled={!snip}
              sx={{ textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-strong)' }}>
              {copied ? t('Copied!') : t('Copy')}
            </Button>
          </>
        )}
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Modules and effects with a script')}</div>
        <div className="settings-field-hint">
          {tRich('An AI works without waiting for you: decks, skills, glossaries, personas, flows, themes, snippets and the workspace\'s other files are written at once, and every file it overwrites or deletes is kept in <0>.mdp/mcp-backups</0> (the tool\'s answer says where). The one exception is a module or an effect carrying a <1><script></1> — code that runs inside MDP: by default MDP asks you to review it before it is saved.', { 0: <code />, 1: <code /> })}
        </div>
        <ToggleButtonGroup
          exclusive size="small" sx={{ mt: 0.5 }}
          value={settings.mcpAssetWrite}
          onChange={(_, v) => v && update({ mcpAssetWrite: v })}
        >
          <ToggleButton value="confirm" sx={hostToggleSx}>{t('Ask me to confirm')}</ToggleButton>
          <ToggleButton value="auto" sx={hostToggleSx}>{t('Allow automatically')}</ToggleButton>
        </ToggleButtonGroup>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Available tools')}</div>
        <div className="settings-field-hint">
          {t('get_slide_spec (format + module/effect indexes) · get_module_spec / get_effect_spec (full spec for chosen ones) · find_modules · suggest_modules / suggest_effects (recommend by content/mood) · list_decks / read_deck (also for style imitation) · write_deck / append_slide / replace_slide (edits open decks live, unsaved) · list_modules / read_module · list_themes · get_active_deck / open_deck / save_deck (commit editor changes to disk) / reload_deck (re-read from disk) / goto_slide / insert_at_cursor · measure_slides (overflow & fill check, low token) · lint_deck (design/consistency advisories) · render_slide_image (visual check, higher token) · get_skill / write_skill / patch_skill / delete_skill (the folder\'s slide skills — your guides the AI follows; Configure (.mdp) → Slide skills) · read_file / write_file / patch_file / patch_files / put_file / list_files / delete_file / inspect_pdf (the files around a deck — a lesson plan, figures, a PDF — so the AI never touches your folders itself) · set_answers (show / hide the answers in the editor).')}
        </div>
      </div>
    </div>
  );
};

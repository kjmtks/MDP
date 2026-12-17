import React, { useCallback, useEffect, useState } from 'react';
import { Button, TextField, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { apiClient, isElectron } from '../../../api/apiClient';
import { useAppSettings } from '../../../features/settings/AppSettingsContext';
import { AI_EFFORTS, type AiEffort, type AppSettings } from '../../../features/settings/types';
import { MODEL_ALIASES, runnerSettings } from '../../../features/aiSupport/jobs/aiJobRequest';
import type { McpServerEntry, RunnerInfo } from '../../../features/aiSupport/jobs/jobTypes';
import { N_, t, tRich, tc, useLang } from '../../../i18n';

const fieldSx = {
  '& .MuiInputBase-root': { color: 'var(--app-text)', fontSize: '0.85rem' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-muted)' },
  '& .MuiFormHelperText-root': { color: 'var(--app-text-muted)' },
};
// the settings overlay sits above MUI's menus: choices are toggle buttons, not selects
const toggleSx = {
  textTransform: 'none', fontSize: '0.78rem', py: 0.35, px: 1.1, color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-subtle)',
  '&.Mui-selected': { color: 'var(--app-accent-contrast, #fff)', bgcolor: 'var(--app-accent)' },
  '&.Mui-selected:hover': { bgcolor: 'color-mix(in srgb, var(--app-accent) 85%, black)' },
};
const STATUS_MARK: Record<string, string> = { connected: N_('✓ connected'), failed: N_('✗ failed to connect'), 'needs auth': N_('⚠ needs sign-in'), 'not checked': N_('– not checked'), pending: N_('… pending') };

const WORKDIR_HINT: Record<AppSettings['aiRunner']['workDir'], string> = {
  workspace: N_('Recommended. The run starts in the workspace folder: Claude Code reads its CLAUDE.md and .claude settings, and keeps the run\'s session there — so a job can be continued, or opened in Claude Code.'),
  deck: N_('The run starts in the deck\'s own folder (its CLAUDE.md applies). A deck behind an SSH link has no folder on this computer — such a run uses the workspace folder.'),
  isolated: N_('The run starts in an empty temporary folder, removed afterwards: nothing of the folder is read, and no session is kept (a job cannot be continued).'),
};

// Settings → AI support → AI runner: whether MDP runs AI jobs (a persona check, a story
// to build …) with Claude Code on this computer (`claude -p`), and how. The ONE switch
// of MDP's AI support (the author, 2026-12-17): off, a job waits in the Jobs panel for an
// AI client (Claude Code in VS Code, Claude Desktop …) to pick it up through MCP.
export const AiRunnerSection: React.FC = () => {
  useLang();
  const { settings, update } = useAppSettings();
  const r = settings.aiRunner;
  const set = (patch: Partial<typeof r>) => update({ aiRunner: { ...r, ...patch } });
  const [info, setInfo] = useState<RunnerInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [servers, setServers] = useState<McpServerEntry[] | null>(null);
  const [serversError, setServersError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [otherModel, setOtherModel] = useState(() => !!r.model && !(MODEL_ALIASES as readonly string[]).includes(r.model));

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setInfo(await apiClient.aiCompute<RunnerInfo>({ area: 'jobs', op: 'inspect', settings: { exe: r.exe, stripKeys: r.stripKeys } }));
    } catch (e) {
      setInfo({ available: false, error: (e as Error).message });
    } finally { setChecking(false); }
  }, [r.exe, r.stripKeys]);

  // look once when the section opens (and when the program or the key setting changes)
  useEffect(() => {
    if (!isElectron()) return;
    const t = setTimeout(() => { void check(); }, 0);
    return () => clearTimeout(t);
  }, [check]);

  // the MCP servers this Claude Code knows (`claude mcp list`: names and states only —
  // MDP never reads their addresses or keys)
  const lookForServers = async () => {
    setLooking(true); setServersError(null);
    try {
      const res = await apiClient.aiCompute<{ servers: McpServerEntry[]; error?: string }>({ area: 'jobs', op: 'servers', settings: runnerSettings(r) });
      // MDP's own entry in the person's configuration (an installed MDP) is not offered:
      // every run has MDP's tools already
      const list = res.servers || [];
      setServers(list);
      if (res.error) setServersError(res.error);
      const names = list.map((s) => s.name);
      set({ knownServers: names, mcpServers: r.mcpServers.filter((n) => names.includes(n)) });
    } catch (e) { setServersError((e as Error).message); } finally { setLooking(false); }
  };
  const isMdp = (name: string) => /^mdp$/i.test(name.replace(/[^A-Za-z0-9_-]/g, '_'));
  const shownServers: McpServerEntry[] = servers || r.knownServers.map((name) => ({ name, status: '' }));

  if (!isElectron()) {
    return (
      <div>
        <h2 className="settings-section-title">{t('AI runner')}</h2>
        <p className="settings-section-desc">
          {tRich('Running AI jobs with Claude Code (<0>claude -p</0>) is available in the desktop app only. Here, a job you start waits in the Jobs panel until an AI client connected to MDP over MCP picks it up.', { 0: <code /> })}
        </p>
      </div>
    );
  }

  const authLine = (() => {
    if (!info) return checking ? t('Looking for Claude Code…') : '';
    if (!info.available) return `✗ ${info.error || t('Claude Code was not found.')}`;
    const a = info.auth;
    const who = !a || !a.loggedIn
      ? t('✗ not signed in — sign in once in Claude Code (run claude, then /login); MDP never signs in for you')
      : info.subscription
        ? (a.subscriptionType ? t('✓ your Claude subscription ({type})', { type: a.subscriptionType }) : t('✓ your Claude subscription'))
        : t('⚠ signs in with "{method}" — not your claude.ai subscription; a run may be billed, and MDP asks before each one', { method: a.authMethod });
    return `Claude Code ${info.version} (${info.source}) · ${who}`;
  })();
  const modelChoice = otherModel ? 'other' : (r.model || 'default');

  return (
    <div>
      <h2 className="settings-section-title">{t('AI runner')}</h2>
      <p className="settings-section-desc">
        {t('AI jobs — an audience or presenter check, a story to build, an icon to draw, or anything you ask with New job… — start from MDP\'s AI panels. Either Claude Code runs them here, in the background, or they wait in the Jobs panel for an AI client connected over MCP (Claude Code in VS Code, Claude Desktop …): tell it “MDP の保留中の作業を実行して”.')}
      </p>

      <div className="settings-field">
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input type="checkbox" data-field="useClaude" checked={r.useClaude} onChange={(e) => set({ useClaude: e.target.checked })} />
          <span style={{ color: 'var(--app-text-strong)', fontWeight: 600 }}>{t('Run AI jobs with claude -p')}</span>
        </label>
        <div className="settings-field-hint">
          {t('Claude Code runs on this computer, signed in as you, and reaches your files only through MDP\'s tools. With your Claude subscription (Pro / Max) a run uses the SAME usage limits as Claude Code itself — the five-hour and weekly limits —, not a separate allowance; a heavy job uses a good part of them. MDP keeps each run\'s turns, time and token counts in the job.')}
        </div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">Claude Code</div>
        <div className="settings-field-hint" data-runner-status style={{ color: info && info.available && info.subscription ? 'var(--app-text)' : undefined }}>
          {authLine}
        </div>
        {info && info.exe && <div className="settings-field-hint"><code>{info.exe}</code></div>}
        {info && info.keysInEnvironment && info.keysInEnvironment.length > 0 && (
          <div className="settings-field-hint" style={{ color: 'var(--app-warning)' }}>
            {r.stripKeys
              ? t('This computer sets {keys} — left out of every run (below), so the subscription is used.', { keys: info.keysInEnvironment.join(', ') })
              : t('This computer sets {keys} — a run WILL use it (billed by the API), since the option below is off.', { keys: info.keysInEnvironment.join(', ') })}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
          <TextField size="small" label={t('Program (empty = found automatically)')} value={r.exe} sx={{ ...fieldSx, minWidth: 380 }}
            inputProps={{ 'data-field': 'exe' }}
            onChange={(e) => set({ exe: e.target.value })} placeholder="C:\Users\…\.local\bin\claude.exe" />
          <Button size="small" variant="outlined" onClick={() => { void check(); }} disabled={checking} data-act="check"
            sx={{ textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-strong)' }}>
            {checking ? t('Checking…') : tc('runner', 'Check')}
          </Button>
        </div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Model')}</div>
        <ToggleButtonGroup exclusive size="small" value={modelChoice} data-field="model-choice" sx={{ mt: 0.5 }}
          onChange={(_, v: string | null) => {
            if (!v) return;
            if (v === 'other') { setOtherModel(true); return; }
            setOtherModel(false);
            set({ model: v === 'default' ? '' : v });
          }}>
          <ToggleButton value="default" sx={toggleSx}>{t('Claude Code\'s default')}</ToggleButton>
          {MODEL_ALIASES.map((m) => <ToggleButton key={m} value={m} sx={toggleSx}>{m}</ToggleButton>)}
          <ToggleButton value="other" sx={toggleSx}>{t('Other…')}</ToggleButton>
        </ToggleButtonGroup>
        {otherModel && (
          <div style={{ marginTop: 8 }}>
            <TextField size="small" label={t('Model id')} value={r.model} sx={{ ...fieldSx, minWidth: 300 }} inputProps={{ 'data-field': 'model' }}
              onChange={(e) => set({ model: e.target.value.replace(/[^A-Za-z0-9._:[\]-]/g, '') })} placeholder="claude-sonnet-5-5" />
          </div>
        )}
        <div className="settings-field-hint">{t('A job\'s confirmation can choose another model for that job.')}</div>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Effort')}</div>
        <ToggleButtonGroup exclusive size="small" value={r.effort || 'default'} data-field="effort" sx={{ mt: 0.5 }}
          onChange={(_, v: string | null) => { if (v) set({ effort: (v === 'default' ? '' : v) as AiEffort }); }}>
          <ToggleButton value="default" sx={toggleSx}>{t('Claude Code\'s default')}</ToggleButton>
          {AI_EFFORTS.map((x) => <ToggleButton key={x} value={x} sx={toggleSx}>{x}</ToggleButton>)}
        </ToggleButtonGroup>
        <div className="settings-field-hint">
          {tRich('How hard the model thinks before it acts (Claude Code\'s <0>--effort</0>). Higher is slower and uses more of your limits; a check of a whole deck is worth <1>high</1>, an icon is not.', { 0: <code />, 1: <b /> })}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', marginTop: 10 }}>
          <input type="checkbox" data-field="thinking" checked={r.thinking} onChange={(e) => set({ thinking: e.target.checked })} />
          <span>{t('Show the AI\'s thinking in the job\'s transcript (summaries)')}</span>
        </label>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Working folder')}</div>
        <ToggleButtonGroup exclusive size="small" value={r.workDir} data-field="workDir" sx={{ mt: 0.5 }}
          onChange={(_, v: AppSettings['aiRunner']['workDir'] | null) => { if (v) set({ workDir: v }); }}>
          <ToggleButton value="workspace" sx={toggleSx}>{t('Workspace folder')}</ToggleButton>
          <ToggleButton value="deck" sx={toggleSx}>{t('The deck\'s folder')}</ToggleButton>
          <ToggleButton value="isolated" sx={toggleSx}>{t('An empty folder')}</ToggleButton>
        </ToggleButtonGroup>
        <div className="settings-field-hint">{t(WORKDIR_HINT[r.workDir])} {t('In every case the AI\'s own file tools are off: it reads and writes through MDP, which also reaches decks behind an SSH link.')}</div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: r.workDir === 'isolated' ? 'default' : 'pointer', marginTop: 10, opacity: r.workDir === 'isolated' ? 0.55 : 1 }}>
          <input type="checkbox" data-field="keepSessions" checked={r.keepSessions && r.workDir !== 'isolated'} disabled={r.workDir === 'isolated'}
            onChange={(e) => set({ keepSessions: e.target.checked })} />
          <span>{t('Keep each run\'s session — to continue a job, or open it in Claude Code (also with Remote Control)')}</span>
        </label>
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Your other MCP servers')}</div>
        <div className="settings-field-hint">
          {t('A run always has MDP\'s tools. It can also use servers you set up in Claude Code (a portal, a wiki …): look them up, then tick the ones a run may use. Ticking one loads your Claude Code user settings for the run (its servers, and also your permission rules and hooks); every server you did not tick is hidden from the AI. MDP sees only their names.')}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
          <Button size="small" variant="outlined" onClick={() => void lookForServers()} disabled={looking} data-act="servers"
            sx={{ textTransform: 'none', color: 'var(--app-text-secondary)', borderColor: 'var(--app-border-strong)' }}>
            {looking ? t('Looking…') : (servers ? t('Look again') : t('Look for servers'))}
          </Button>
          {serversError && <span className="settings-field-hint" style={{ color: 'var(--app-warning)' }}>{serversError}</span>}
        </div>
        {shownServers.length > 0 && (
          <div className="mdp-runner-servers" data-servers style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {shownServers.map((s) => {
              const mdp = isMdp(s.name);
              return (
                <label key={s.name} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: mdp ? 'default' : 'pointer', opacity: mdp ? 0.55 : 1 }} data-server={s.name}>
                  <input type="checkbox" disabled={mdp} checked={!mdp && r.mcpServers.includes(s.name)}
                    onChange={(e) => set({ mcpServers: e.target.checked ? [...r.mcpServers, s.name] : r.mcpServers.filter((n) => n !== s.name) })} />
                  <span style={{ color: 'var(--app-text)' }}>{s.name}</span>
                  <span className="settings-field-hint" style={{ margin: 0 }}>{mdp ? t('MDP itself — every run has it') : STATUS_MARK[s.status] ? t(STATUS_MARK[s.status]) : s.status}</span>
                </label>
              );
            })}
          </div>
        )}
        {!servers && shownServers.length === 0 && r.mcpServers.length === 0 && (
          <div className="settings-field-hint">{t('None chosen: a run uses MDP\'s tools only.')}</div>
        )}
      </div>

      <div className="settings-field">
        <div className="settings-field-label">{t('Each run')}</div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
          <TextField size="small" type="number" label={t('Turn limit (0 = none)')} value={r.maxTurns} sx={{ ...fieldSx, width: 170 }}
            inputProps={{ min: 0, max: 500, 'data-field': 'maxTurns' }}
            onChange={(e) => set({ maxTurns: Math.max(0, Math.min(500, Math.round(Number(e.target.value) || 0))) })} />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', marginTop: 10 }}>
          <input type="checkbox" data-field="stripKeys" checked={r.stripKeys} onChange={(e) => set({ stripKeys: e.target.checked })} />
          <span>{t('Leave API keys out of a run, so that it uses your subscription')}</span>
        </label>
        <div className="settings-field-hint">
          {tRich('Claude Code prefers an API key (<0>ANTHROPIC_API_KEY</0>, <1>ANTHROPIC_AUTH_TOKEN</1>) or a cloud account to your subscription when the environment has one; MDP removes those variables from the run. MDP never reads or changes your Claude sign-in.', { 0: <code />, 1: <code /> })}
        </div>
      </div>
    </div>
  );
};

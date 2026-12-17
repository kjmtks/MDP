import React, { useEffect, useMemo, useState } from 'react';
import { Button, CircularProgress, IconButton, LinearProgress, Tooltip } from '@mui/material';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import AddIcon from '@mui/icons-material/Add';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import { apiClient, isElectron } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { useAppSettings } from '../../settings/AppSettingsContext';
import { openSettings } from '../../settings/nav';
import { RichText } from '../../review/RichText';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { useAiJobs } from './useAiJobs';
import { requestAiJob, runnerSettings } from './aiJobRequest';
import { TranscriptView } from './TranscriptView';
import { JobTalk } from './JobTalk';
import type { AiJob, JobLogLine, RunnerInfo } from './jobTypes';
import './jobs.css';

const STATUS_LABEL: Record<AiJob['status'], string> = { queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
const base = (p: string | null) => (p ? p.split('/').pop() || p : '');
const time = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const secs = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ''}`.trim() : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
};
const span = (a?: string, b?: string) => {
  if (!a) return '';
  const ms = (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime();
  return ms >= 0 ? secs(ms) : '';
};
const tokens = (n?: number | null) => (n == null ? '' : n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : String(n));

const who = (j: AiJob) => (j.runner === 'claude-p' ? 'claude -p' : j.runner === 'mcp-client' ? 'AI client' : j.status === 'queued' ? 'waiting for an AI' : '');
const WORKDIR_LABEL: Record<string, string> = { workspace: 'in the workspace folder', deck: 'in the deck\'s folder', isolated: 'in an empty folder' };

/** AI Jobs (dock panel `aiJobs`): the work the person asked an AI for and the work an AI
 *  recorded on its own — queued, running (its transcript as it goes: words, thinking,
 *  tool calls, the pictures it looked at), done (its summary), failed or cancelled.
 *  claude -p runs a queued one here when it is on — and then the person can write to
 *  it, answer it, continue it later, or open its session in Claude Code; otherwise an AI
 *  client picks it up over MCP. `max` = the panel's maximize switch. */
export const JobsSection: React.FC<{ focusId?: string | null; max?: { on: boolean; toggle: () => void } }> = ({ focusId, max }) => {
  const { settings } = useAppSettings();
  const p = usePreview();
  const deckPath = p.aiSupport?.deckPath || null;
  const { list, error, reload } = useAiJobs();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [logView, setLogView] = useState<Record<string, boolean>>({});
  const [full, setFull] = useState<Record<string, JobLogLine[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [info, setInfo] = useState<RunnerInfo | null>(null);
  const useClaude = isElectron() && settings.aiRunner.useClaude;
  const r = settings.aiRunner;

  // the job a dialog / a note pointed at: open it
  const [seen, setSeen] = useState<string | null>(null);
  if (focusId && focusId !== seen) {
    setSeen(focusId);
    setOpen((o) => ({ ...o, [focusId]: true }));
  }
  useEffect(() => {
    if (!focusId) return;
    const t = setTimeout(() => document.querySelector(`.mdp-job[data-job="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: 'nearest' }), 80);
    return () => clearTimeout(t);
  }, [focusId, list]);

  // which Claude Code would run, and how it signs in (once; Check again in Settings)
  useEffect(() => {
    if (!useClaude) return;
    let alive = true;
    apiClient.aiCompute<RunnerInfo>({ area: 'jobs', op: 'inspect', settings: { exe: r.exe, stripKeys: r.stripKeys } })
      .then((i) => { if (alive) setInfo(i); }).catch((e) => { if (alive) setInfo({ available: false, error: (e as Error).message }); });
    return () => { alive = false; };
  }, [useClaude, r.exe, r.stripKeys]);

  // the full log of an open job shown as its log, again whenever the list changes
  const listKey = useMemo(() => (list?.jobs || []).map((j) => `${j.id}:${j.status}:${j.logCount || 0}`).join('|'), [list]);
  useEffect(() => {
    const ids = Object.keys(open).filter((id) => open[id]);
    if (!ids.length) return;
    let alive = true;
    void (async () => {
      for (const id of ids) {
        try {
          const j = await apiClient.aiCompute<AiJob>({ area: 'jobs', op: 'get', id });
          if (alive) setFull((f) => ({ ...f, [id]: j.log || [] }));
        } catch { /* removed meanwhile */ }
      }
    })();
    return () => { alive = false; };
  }, [open, listKey]);

  const act = async (id: string, op: 'cancel' | 'remove' | 'run' | 'clear', extra: Record<string, unknown> = {}) => {
    setBusy(id);
    try {
      const res = await apiClient.aiCompute<{ started?: boolean; confirm?: string; message?: string; waiting?: boolean }>({ area: 'jobs', op, id, ...extra });
      if (op === 'run' && res?.waiting) notify('Queued for claude -p — it starts when the job running now ends.', { severity: 'info' });
      if (op === 'run' && res && res.started === false && res.confirm) {
        if (window.confirm(res.message || 'Run it anyway?')) await apiClient.aiCompute({ area: 'jobs', op: 'run', id, settings: { ...(extra.settings as object), allowNonSubscription: true } });
      }
      await reload();
    } catch (e) {
      reportError((e as Error).message, { severity: 'warning' });
    } finally { setBusy(null); }
  };
  const run = (id: string) => act(id, 'run', { settings: runnerSettings(r) });
  const copyRequest = async (id?: string) => {
    try {
      const t = await apiClient.aiCompute<{ text: string }>({ area: 'jobs', op: 'request', ...(id ? { id } : {}) });
      await navigator.clipboard.writeText(t.text);
      notify('Copied — paste it into your AI client (Claude Code, VS Code, Claude Desktop …).', { severity: 'info' });
    } catch (e) { reportError(`Could not copy: ${(e as Error).message}`, { severity: 'warning' }); }
  };
  const newJob = () => requestAiJob({
    kind: 'custom', title: 'AI job', deck: deckPath, freePrompt: true,
    what: [deckPath
      ? `The AI works on ${base(deckPath)} (and its folder) through MDP's tools, as you ask below.`
      : 'The AI works through MDP\'s tools, as you ask below.'],
  });

  const jobs = list?.jobs || [];
  const queued = jobs.filter((j) => j.status === 'queued').length;
  const ended = jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled').length;
  const busyId = list?.runner.busy?.id || null;

  const runnerLine = (() => {
    if (!isElectron()) {
      return list && list.reachable === false
        ? 'No AI client can reach this web MDP (it has no MCP endpoint) — jobs need the desktop app.'
        : 'Jobs wait for an AI client connected to MDP over MCP.';
    }
    if (!useClaude) return 'claude -p is off: jobs wait for an AI client connected over MCP (Claude Code in VS Code, Claude Desktop …).';
    if (!info) return 'claude -p is on — looking for Claude Code…';
    if (!info.available) return `claude -p is on, but: ${info.error || 'Claude Code was not found.'}`;
    if (!info.auth?.loggedIn) return `claude -p is on, but Claude Code ${info.version} is not signed in (run claude, then /login).`;
    const how = [r.model || '', r.effort ? `effort ${r.effort}` : '', r.mcpServers.length ? `+ ${r.mcpServers.join(', ')}` : ''].filter(Boolean).join(' · ');
    return `claude -p is on · Claude Code ${info.version} · ${info.subscription ? `your subscription${info.auth.subscriptionType ? ` (${info.auth.subscriptionType})` : ''}` : `signs in with ${info.auth.authMethod} — asks before a run`}${how ? ` · ${how}` : ''}`;
  })();

  return (
    <div className="mdp-ai-pad mdp-jobs">
      <div className="mdp-jobs-head">
        <div className="mdp-jobs-runner" data-runner={useClaude ? 'claude-p' : 'client'}>{runnerLine}</div>
        {isElectron() && (
          <Tooltip title="Settings → AI runner">
            <IconButton size="small" onClick={() => openSettings('aiRunner')} aria-label="AI runner settings"><SettingsOutlinedIcon sx={{ fontSize: 17 }} /></IconButton>
          </Tooltip>
        )}
        {max && (
          <Tooltip title={max.on ? 'Restore' : 'Maximize'}>
            <IconButton size="small" onClick={max.toggle} aria-label={max.on ? 'Restore' : 'Maximize'}>
              {max.on ? <CloseFullscreenIcon sx={{ fontSize: 16 }} /> : <OpenInFullIcon sx={{ fontSize: 16 }} />}
            </IconButton>
          </Tooltip>
        )}
      </div>
      <div className="mdp-jobs-actions">
        <Button size="small" startIcon={<AddIcon sx={{ fontSize: 16 }} />} onClick={newJob} sx={{ textTransform: 'none' }} data-act="new">New job…</Button>
        {queued > 0 && (
          <Button size="small" startIcon={<ContentCopyIcon sx={{ fontSize: 15 }} />} onClick={() => void copyRequest()} sx={{ textTransform: 'none' }} data-act="copy-all">
            Copy the request for an AI client ({queued} queued)
          </Button>
        )}
        <div style={{ flex: 1 }} />
        {ended > 0 && <Button size="small" onClick={() => void act('', 'clear')} sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }} data-act="clear">Clear finished</Button>}
      </div>
      {error && <div className="mdp-job-line mdp-job-error">{error}</div>}
      {!list && !error && <div className="mdp-ai-muted" style={{ padding: 8 }}><CircularProgress size={14} /> Loading…</div>}
      {list && !jobs.length && (
        <div className="mdp-ai-muted mdp-jobs-empty">
          No AI jobs yet. Start one with New job…, from an AI panel — the Story&apos;s ✦ (build, suggest, reorganize), a persona&apos;s icon — or let an AI client record its own work here.
        </div>
      )}
      {jobs.map((j) => {
        const isOpen = !!open[j.id];
        const hasTx = (j.transcript?.count || 0) > 0;
        const showTx = isOpen && hasTx && !logView[j.id];
        const log = isOpen ? (full[j.id] || j.lastLog || []) : (j.lastLog || []);
        const shownLog = isOpen ? log : log.slice(-2);
        const u = j.usage;
        const runningHere = busyId === j.id;
        return (
          <div key={j.id} className={`mdp-job mdp-job-${j.status}${focusId === j.id ? ' mdp-job-focus' : ''}${j.awaiting ? ' mdp-job-awaiting' : ''}`} data-job={j.id} data-status={j.status}>
            <div className="mdp-job-top" onClick={() => setOpen((o) => ({ ...o, [j.id]: !o[j.id] }))} role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter') setOpen((o) => ({ ...o, [j.id]: !o[j.id] })); }}>
              <span className={`mdp-job-chip mdp-job-chip-${j.status}`}>{j.status === 'running' && !j.awaiting && <CircularProgress size={9} thickness={6} sx={{ color: 'inherit', mr: 0.5 }} />}{j.awaiting && j.status === 'running' ? 'Waiting for you' : STATUS_LABEL[j.status]}</span>
              <span className="mdp-job-title">{j.title}</span>
            </div>
            <div className="mdp-job-meta">
              {[j.deck ? base(j.deck) : '', j.status === 'queued' && j.note ? j.note : who(j), j.startedBy === 'ai' ? 'started by an AI' : '', time(j.createdAt),
                j.status === 'running' ? span(j.startedAt) : j.endedAt && j.startedAt ? span(j.startedAt, j.endedAt) : '',
                j.model || '', j.effort ? `effort ${j.effort}` : '', (j.rounds || 1) > 1 ? `round ${j.rounds}` : ''].filter(Boolean).join(' · ')}
            </div>
            {j.progress && j.progress.total > 0 && j.status === 'running' && (
              <div className="mdp-job-progress">
                <LinearProgress variant="determinate" value={Math.min(100, (100 * j.progress.done) / j.progress.total)} sx={{ height: 4, borderRadius: 2 }} />
                <span>{j.progress.done}/{j.progress.total}{j.progress.label ? ` · ${j.progress.label}` : ''}</span>
              </div>
            )}
            {showTx && <TranscriptView job={j} tall={max?.on} />}
            {!showTx && shownLog.length > 0 && (j.status === 'running' || isOpen) && (
              <div className={`mdp-job-log${isOpen ? ' mdp-job-log-full' : ''}`}>
                {shownLog.map((l, i) => (
                  <div key={i} className={`mdp-job-logline${l.level === 'warn' ? ' warn' : ''}${l.tool ? ' tool' : ''}${l.by === 'ai' ? ' ai' : ''}`}>
                    {isOpen && <span className="mdp-job-logtime">{time(l.at)}</span>}{l.text}
                  </div>
                ))}
              </div>
            )}
            {j.summary && (
              <div className={`mdp-job-summary${isOpen ? '' : ' clamp'}`}><RichText text={j.summary} block /></div>
            )}
            {j.error && j.status !== 'done' && <div className="mdp-job-line mdp-job-error">{j.error}</div>}
            {(isOpen || (j.awaiting && j.status === 'running')) && <JobTalk job={j} runningHere={runningHere} onDone={() => void reload()} />}
            {isOpen && (u || j.workDir) && (
              <div className="mdp-job-usage">
                {[u && u.runs && u.runs > 1 ? `${u.runs} runs` : '', u && u.turns != null ? `${u.turns} turns` : '', u && u.durationMs ? secs(u.durationMs) : '',
                  u && (u.inputTokens != null || u.outputTokens != null) ? `tokens in ${tokens(u.inputTokens)} · out ${tokens(u.outputTokens)}${u.cacheReadTokens ? ` · cache ${tokens(u.cacheReadTokens)}` : ''}` : '',
                  u && u.costUsd != null ? `≈ $${u.costUsd.toFixed(3)} at API prices${j.auth?.authMethod === 'claude.ai' ? ' (not billed: the subscription)' : ''}` : '',
                  j.auth?.authMethod ? (j.auth.authMethod === 'claude.ai' ? `subscription${j.auth.subscriptionType ? ` (${j.auth.subscriptionType})` : ''}` : `sign-in: ${j.auth.authMethod}`) : '',
                  j.workDir ? WORKDIR_LABEL[j.workDir.kind] || '' : '',
                  u && u.models && u.models.length > 1 ? u.models.join(', ') : '',
                ].filter(Boolean).join(' · ')}
              </div>
            )}
            <div className="mdp-job-buttons">
              {j.status === 'queued' && useClaude && (
                <Button size="small" variant="outlined" disabled={busy === j.id || !!list?.runner.busy?.waiting?.includes(j.id)} onClick={() => void run(j.id)} sx={{ textTransform: 'none' }} data-act="run">
                  {list?.runner.busy ? 'Run with claude -p next' : 'Run with claude -p'}
                </Button>
              )}
              {j.status === 'queued' && (
                <Button size="small" onClick={() => void copyRequest(j.id)} sx={{ textTransform: 'none' }} data-act="copy">Copy request</Button>
              )}
              {(j.status === 'queued' || j.status === 'running') && (
                <Button size="small" color="warning" disabled={busy === j.id} onClick={() => void act(j.id, 'cancel')} sx={{ textTransform: 'none' }} data-act="cancel">Cancel</Button>
              )}
              {(j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') && (
                <Button size="small" disabled={busy === j.id} onClick={() => void act(j.id, 'remove')} sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }} data-act="remove">Remove</Button>
              )}
              <div style={{ flex: 1 }} />
              {isOpen && hasTx && (j.logCount || 0) > 0 && (
                <Button size="small" onClick={() => setLogView((v) => ({ ...v, [j.id]: !v[j.id] }))} sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }} data-act="view">
                  {logView[j.id] ? 'Transcript' : 'Log'}
                </Button>
              )}
              {((j.logCount || 0) > 0 || hasTx) && (
                <Button size="small" onClick={() => setOpen((o) => ({ ...o, [j.id]: !o[j.id] }))} sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }} data-act="toggle">
                  {isOpen ? 'Less' : hasTx ? `Details (${j.transcript?.count})` : `Details (${j.logCount})`}
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

import React, { useState } from 'react';
import { Button, TextField, Tooltip } from '@mui/material';
import SendIcon from '@mui/icons-material/Send';
import TerminalIcon from '@mui/icons-material/Terminal';
import PhonelinkIcon from '@mui/icons-material/Phonelink';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { apiClient, isElectron } from '../../../api/apiClient';
import { notify, reportError } from '../../../components/error/errorReporter';
import { useAppSettings } from '../../settings/AppSettingsContext';
import { RichText } from '../../review/RichText';
import { runnerSettings } from './aiJobRequest';
import type { AiJob } from './jobTypes';

const fieldSx = {
  '& .MuiInputBase-root': { color: 'var(--app-text)', fontSize: '0.82rem', bgcolor: 'var(--app-bg-panel)' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
};

type RunAnswer = { started?: boolean; confirm?: string; message?: string };

/** Talking with the AI of a claude -p job: while it runs, a message to it (stream-json on
 *  its input — the AI reads it when its current step ends); when it stopped to ask, its
 *  question and the answer box (or let it end); after it ended, continue the same
 *  session with a new request, or open the session in Claude Code itself (a console
 *  window; with Remote Control it is reachable from claude.ai and the Claude app). */
export const JobTalk: React.FC<{ job: AiJob; runningHere: boolean; onDone: () => void }> = ({ job, runningHere, onDone }) => {
  const { settings } = useAppSettings();
  const r = settings.aiRunner;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ended = job.status === 'done' || job.status === 'failed' || job.status === 'cancelled';
  const canTalk = job.status === 'running' && runningHere;
  const canContinue = ended && !!job.sessionId && job.runner === 'claude-p' && isElectron() && r.useClaude;
  const canOpen = ended && !!job.sessionId && job.runner === 'claude-p' && isElectron();
  if (!canTalk && !canContinue && !canOpen) return null;

  const call = async <T,>(req: { op: string } & Record<string, unknown>): Promise<T | null> => {
    setBusy(true);
    try { return await apiClient.aiCompute<T>({ area: 'jobs', id: job.id, ...req }); } catch (e) { reportError((e as Error).message, { severity: 'warning' }); return null; } finally { setBusy(false); }
  };
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    if (canTalk) {
      if (await call({ op: 'send', text: t })) { setText(''); onDone(); }
      return;
    }
    let res = await call<RunAnswer>({ op: 'continue', text: t, settings: runnerSettings(r) });
    if (res && res.started === false && res.confirm) {
      if (!window.confirm(res.message || 'Run it anyway?')) return;
      res = await call<RunAnswer>({ op: 'continue', text: t, settings: runnerSettings(r, { allowNonSubscription: true }) });
    }
    if (res && res.started) { setText(''); onDone(); }
  };
  const end = async () => { if (await call({ op: 'end' })) onDone(); };
  const open = async (remote: boolean) => {
    const res = await call<{ opened: boolean; command: string }>({ op: 'terminal', remote, settings: runnerSettings(r) });
    if (!res) return;
    if (res.opened) notify(remote ? 'Opened in Claude Code with Remote Control — follow it on claude.ai or in the Claude app.' : 'Opened in Claude Code — a window of its own.', { severity: 'info' });
    else { try { await navigator.clipboard.writeText(res.command); } catch { /* shown below */ } notify('Copied the command — run it in a terminal.', { severity: 'info' }); }
  };
  const copy = async () => {
    const res = await call<{ command: string }>({ op: 'terminal', open: false, settings: runnerSettings(r) });
    if (!res) return;
    try { await navigator.clipboard.writeText(res.command); notify('Copied the command that opens this session in Claude Code.', { severity: 'info' }); } catch (e) { reportError(`Could not copy: ${(e as Error).message}`, { severity: 'warning' }); }
  };

  return (
    <div className="mdp-job-talk" data-talk={canTalk ? 'running' : 'ended'}>
      {canTalk && job.awaiting && (
        <div className="mdp-job-await" data-await>
          <div className="mdp-job-await-head">The AI is waiting for your answer</div>
          {job.awaiting.text && <div className="mdp-job-await-text"><RichText text={job.awaiting.text} block /></div>}
        </div>
      )}
      {(canTalk || canContinue) && (
        <div className="mdp-job-talk-row">
          <TextField size="small" multiline maxRows={6} fullWidth value={text} sx={fieldSx} disabled={busy}
            placeholder={canTalk ? (job.awaiting ? 'Your answer…' : 'A message to the AI (it reads it after its current step)…') : 'Continue this job: what should the AI do next?'}
            inputProps={{ 'data-field': canTalk ? 'send' : 'continue' }}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
          <Tooltip title={`${canTalk ? 'Send' : 'Continue'} (Ctrl+Enter)`}>
            <span>
              <Button size="small" variant="contained" disabled={busy || !text.trim()} onClick={() => void send()} data-act={canTalk ? 'send' : 'continue'}
                sx={{ textTransform: 'none', minWidth: 0, px: 1.2 }} endIcon={<SendIcon sx={{ fontSize: 14 }} />}>
                {canTalk ? 'Send' : 'Continue'}
              </Button>
            </span>
          </Tooltip>
        </div>
      )}
      <div className="mdp-job-talk-actions">
        {canTalk && job.awaiting && (
          <Button size="small" disabled={busy} onClick={() => void end()} sx={{ textTransform: 'none' }} data-act="end">End the job here</Button>
        )}
        {canOpen && (
          <>
            <Tooltip title="Open this job's session in Claude Code, in a window of its own — to go on with it yourself">
              <Button size="small" disabled={busy} startIcon={<TerminalIcon sx={{ fontSize: 15 }} />} onClick={() => void open(false)} sx={{ textTransform: 'none' }} data-act="terminal">Open in Claude Code</Button>
            </Tooltip>
            <Tooltip title="The same, with Remote Control: follow and steer the session from claude.ai or the Claude app">
              <Button size="small" disabled={busy} startIcon={<PhonelinkIcon sx={{ fontSize: 15 }} />} onClick={() => void open(true)} sx={{ textTransform: 'none' }} data-act="remote">Remote Control</Button>
            </Tooltip>
            <Tooltip title="Copy the command that opens this session in Claude Code">
              <Button size="small" disabled={busy} startIcon={<ContentCopyIcon sx={{ fontSize: 14 }} />} onClick={() => void copy()} sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }} data-act="copy-command">Command</Button>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  );
};

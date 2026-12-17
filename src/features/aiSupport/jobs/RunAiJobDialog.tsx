import React, { useEffect, useState } from 'react';
import { Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField } from '@mui/material';
import { apiClient, isElectron } from '../../../api/apiClient';
import { notify } from '../../../components/error/errorReporter';
import { useAppSettings } from '../../settings/AppSettingsContext';
import { openSettings } from '../../settings/nav';
import { AI_EFFORTS } from '../../settings/types';
import { showAiPanel } from '../../../pages/EditorPage/dock/dockShared';
import { AI_JOB_REQUEST_EVENT, MODEL_ALIASES, langOf, runnerSettings } from './aiJobRequest';
import { JOB_KIND_MINUTES, type AiJob, type JobList, type JobRequest } from './jobTypes';
import './jobs.css';

type RunAnswer = { started: boolean; confirm?: string; message?: string; waiting?: boolean; behind?: string | null };

const CLIENT_REQUEST = {
  ja: 'MDP の保留中の作業を実行して',
  en: 'Run MDP\'s pending AI jobs',
};

const fieldSx = {
  '& .MuiInputBase-root': { color: 'var(--app-text)', fontSize: '0.85rem' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
  '& .MuiInputLabel-root': { color: 'var(--app-text-muted)' },
  '& .MuiSvgIcon-root': { color: 'var(--app-text-muted)' },
};
const menuProps = { slotProps: { paper: { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text)' } } } };

/** The one confirmation before an AI job starts (mounted once, by EditorPage). It says
 *  what the AI will do and on what, about how long, and where it runs — claude -p here
 *  (Settings → AI support → AI runner) or an AI client over MCP — then queues the job,
 *  and runs it when claude -p is on. With claude -p the model and the effort can be
 *  chosen for this job; a free request (New job…) is written here. */
export const RunAiJobDialog: React.FC = () => {
  const { settings } = useAppSettings();
  const runner = settings.aiRunner;
  const [req, setReq] = useState<JobRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ job: AiJob; message: string } | null>(null);
  const [reachable, setReachable] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('');     // '' = the settings'
  const [effort, setEffort] = useState('');   // '' = the settings'

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<JobRequest>).detail;
      if (!d) return;
      setReq(d);
      setError(null);
      setAsk(null);
      setBusy(false);
      setPrompt(d.freePrompt && typeof d.params?.prompt === 'string' ? d.params.prompt : '');
      setModel('');
      setEffort('');
      // a web MDP without the MCP endpoint: nothing could pick the job up
      if (!isElectron()) {
        apiClient.aiCompute<JobList>({ area: 'jobs', op: 'list', limit: 1 })
          .then((l) => setReachable(l.reachable !== false)).catch(() => setReachable(false));
      }
    };
    window.addEventListener(AI_JOB_REQUEST_EVENT, on);
    return () => window.removeEventListener(AI_JOB_REQUEST_EVENT, on);
  }, []);

  const close = () => { if (!busy) { setReq(null); setAsk(null); } };
  const useClaude = isElectron() && runner.useClaude;
  const free = !!req?.freePrompt;
  const lang = free ? langOf(prompt) : req?.lang === 'en' ? 'en' : 'ja';
  const minutes = req?.minutes || (req ? JOB_KIND_MINUTES[req.kind] : undefined);
  const settingsModel = runner.model || 'Claude Code\'s default';
  const settingsEffort = runner.effort || 'Claude Code\'s default';
  const models = [...MODEL_ALIASES, ...(runner.model && !(MODEL_ALIASES as readonly string[]).includes(runner.model) ? [runner.model] : [])];

  const runIt = async (job: AiJob, allow = false): Promise<void> => {
    const r = await apiClient.aiCompute<RunAnswer>({ area: 'jobs', op: 'run', id: job.id, settings: runnerSettings(runner, allow ? { allowNonSubscription: true } : {}) });
    if (!r.started && r.confirm) { setAsk({ job, message: r.message || 'Run it anyway?' }); return; }
    setReq(null); setAsk(null);
    notify(r.waiting ? `Queued for claude -p: ${job.title} — it starts when the job running now ends.` : `Started with claude -p: ${job.title}`, { severity: 'info' });
    showAiPanel('aiJobs', { focusId: job.id });
  };

  const start = async (run: boolean) => {
    if (!req) return;
    const text = prompt.trim();
    if (free && !text) { setError('Write what the AI should do.'); return; }
    setBusy(true); setError(null);
    let job: AiJob | null = null;
    try {
      const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '';
      const title = free ? (firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine) : req.title;
      const options = run ? { ...(model ? { model } : {}), ...(effort ? { effort } : {}) } : {};
      job = await apiClient.aiCompute<AiJob>({
        area: 'jobs', op: 'create', kind: req.kind, deck: req.deck || null,
        params: free ? { ...(req.params || {}), prompt: text } : req.params || {},
        title, lang, ...(Object.keys(options).length ? { options } : {}),
      });
      if (run) { await runIt(job); return; }
      // for an AI client: the request goes to the clipboard
      try { await navigator.clipboard.writeText(CLIENT_REQUEST[lang]); } catch { /* shown in the Jobs panel too */ }
      setReq(null);
      notify(`Queued: ${job.title}. Copied「${CLIENT_REQUEST[lang]}」— paste it into your AI client.`, { severity: 'info' });
      showAiPanel('aiJobs', { focusId: job.id });
    } catch (e) {
      // the job stays queued: it can be run or picked up from the Jobs panel
      setError(`${(e as Error).message}${job ? ' — the job is queued; you can run it from the AI Jobs panel.' : ''}`);
    } finally { setBusy(false); }
  };

  const anyway = async () => {
    if (!ask) return;
    setBusy(true); setError(null);
    try { await runIt(ask.job, true); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Dialog open={!!req} onClose={close} maxWidth="sm" fullWidth className="mdp-ai-job-dialog"
      slotProps={{ paper: { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text)', border: '1px solid var(--app-border-subtle)' } } }}>
      <DialogTitle sx={{ pb: 0.5, fontSize: '1.05rem' }}>{free ? 'New AI job' : req?.title}</DialogTitle>
      <DialogContent>
        <ul className="mdp-job-what">
          {(req?.what || []).map((w, i) => <li key={i}>{w}</li>)}
        </ul>
        {free && (
          <TextField multiline minRows={3} maxRows={12} fullWidth autoFocus value={prompt} sx={{ ...fieldSx, mt: 1 }}
            label="What should the AI do?" placeholder="例: 5〜8 枚目の台本を聴衆ペルソナに合わせて見直し，直す案を要約に書いて（デッキは書き換えない）"
            inputProps={{ 'data-field': 'prompt' }}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void start(useClaude); } }} />
        )}
        {minutes && !free && <div className="mdp-job-line"><b>Time:</b> about {minutes[0]}–{minutes[1]} minutes (the AI works in the background; you can keep editing).</div>}
        {useClaude ? (
          <>
            <div className="mdp-job-line" data-where="claude-p">
              <b>Runs:</b> Claude Code on this computer (<code>claude -p</code>), with MDP&apos;s tools{runner.mcpServers.length ? ` and ${runner.mcpServers.join(', ')}` : ''}. It uses your Claude
              subscription&apos;s usage — the same limits as Claude Code itself. You can follow its transcript and write to it in the AI Jobs panel.
            </div>
            <div className="mdp-job-opts">
              <TextField select size="small" label="Model" value={model} onChange={(e) => setModel(e.target.value)} sx={{ ...fieldSx, minWidth: 190 }}
                SelectProps={{ MenuProps: menuProps, displayEmpty: true }} InputLabelProps={{ shrink: true }} inputProps={{ 'data-field': 'model' }}>
                <MenuItem value="">As in Settings ({settingsModel})</MenuItem>
                {models.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Effort" value={effort} onChange={(e) => setEffort(e.target.value)} sx={{ ...fieldSx, minWidth: 170 }}
                SelectProps={{ MenuProps: menuProps, displayEmpty: true }} InputLabelProps={{ shrink: true }} inputProps={{ 'data-field': 'effort' }}>
                <MenuItem value="">As in Settings ({settingsEffort})</MenuItem>
                {AI_EFFORTS.map((x) => <MenuItem key={x} value={x}>{x}</MenuItem>)}
              </TextField>
            </div>
          </>
        ) : (
          <div className="mdp-job-line" data-where="client">
            <b>Runs:</b> in your AI client connected to MDP over MCP (Claude Code in VS Code, Claude Desktop …). The job waits
            in the AI Jobs panel; tell the client 「{CLIENT_REQUEST[lang]}」 (copied when you queue it).
            {isElectron() && <> To let MDP run it itself, turn on <a href="#" onClick={(e) => { e.preventDefault(); setReq(null); openSettings('aiRunner'); }}>claude -p</a>.</>}
          </div>
        )}
        {!isElectron() && !reachable && (
          <div className="mdp-job-line mdp-job-warn">No AI client can reach this MDP: this web MDP has no MCP endpoint. Use the desktop app, or a shared web MDP with its MCP endpoint.</div>
        )}
        {ask && <div className="mdp-job-line mdp-job-warn" data-ask="not-subscription">{ask.message}</div>}
        {error && <div className="mdp-job-line mdp-job-error">{error}</div>}
      </DialogContent>
      <DialogActions>
        {busy && <CircularProgress size={18} sx={{ mr: 1 }} />}
        <Button onClick={close} disabled={busy} sx={{ textTransform: 'none' }} data-act="cancel">Cancel</Button>
        {ask ? (
          <Button onClick={() => void anyway()} disabled={busy} variant="contained" color="warning" sx={{ textTransform: 'none' }} data-act="anyway">Run anyway</Button>
        ) : useClaude ? (
          <>
            <Button onClick={() => void start(false)} disabled={busy || (free && !prompt.trim())} sx={{ textTransform: 'none' }} data-act="queue">Queue for an AI client</Button>
            <Button onClick={() => void start(true)} disabled={busy || (free && !prompt.trim())} variant="contained" sx={{ textTransform: 'none' }} data-act="run">Run now</Button>
          </>
        ) : (
          <Button onClick={() => void start(false)} disabled={busy || (!isElectron() && !reachable) || (free && !prompt.trim())} variant="contained" sx={{ textTransform: 'none' }} data-act="queue">Queue</Button>
        )}
      </DialogActions>
    </Dialog>
  );
};

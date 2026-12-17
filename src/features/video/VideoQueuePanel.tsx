import React, { useState, useSyncExternalStore } from 'react';
import { Button, IconButton, LinearProgress, Tooltip } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import MovieIcon from '@mui/icons-material/Movie';
import {
  cancelAllVideos, cancelVideo, clearFinishedVideos, getVideoJobs, subscribeVideoJobs, type VideoJob,
} from './videoQueue';
import { isOutsidePath, openSavedVideo } from './videoFiles';
import { narratorLabel } from './videoTypes';
import { t, useLang } from '../../i18n';

const clock = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function statusText(j: VideoJob): string {
  switch (j.status) {
    case 'queued': return t('Waiting');
    case 'running': {
      const p = j.progress;
      if (!p || p.stage === 'prepare') return p?.total ? t('Synthesizing the narration {done} / {total}…', { done: p.done, total: p.total }) : t('Preparing…');
      if (p.stage === 'finish') return t('Finishing the file…');
      if (p.stage === 'record') return t('Recording the auto-play · line {done} / {total} · {time}', { done: p.done, total: p.total, time: clock(p.seconds) });
      return t('Narrating and rendering {done} / {total} · {time} of video', { done: p.done, total: p.total, time: clock(p.seconds) });
    }
    case 'done': return t('Done · {time} → {file}', { time: clock(j.result?.seconds || 0), file: j.result?.path.split(/[\\/]/).pop() || '' });
    case 'failed': return j.error ? t('Failed: {error}', { error: j.error }) : t('Failed: unknown error');
    default: return t('Cancelled');
  }
}

// The video export queue, floating bottom-right while it has anything to show.
// Hiding it keeps the jobs running; queueing another brings it back.
export const VideoQueuePanel: React.FC<{ onOpen: (path: string) => void }> = ({ onOpen }) => {
  useLang();
  const jobs = useSyncExternalStore(subscribeVideoJobs, getVideoJobs);
  const [hiddenAt, setHiddenAt] = useState(0);
  const newest = jobs.reduce((n, j) => Math.max(n, j.addedAt), 0);
  if (!jobs.length || newest <= hiddenAt) return null;
  const anyActive = jobs.some((j) => j.status === 'queued' || j.status === 'running');
  const anyFinished = jobs.some((j) => j.status !== 'queued' && j.status !== 'running');
  const btn = { textTransform: 'none', minWidth: 0, fontSize: 12, py: 0 } as const;

  return (
    <div style={{
      position: 'fixed', right: 16, bottom: 16, width: 380, maxHeight: '50vh', overflowY: 'auto', zIndex: 1250,
      background: 'var(--app-bg-elevated)', color: 'var(--app-text)', border: '1px solid var(--app-border)',
      borderRadius: 8, boxShadow: '0 6px 24px rgba(0,0,0,.35)', padding: '8px 10px', fontSize: 13,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        <MovieIcon fontSize="small" style={{ color: 'var(--app-text-muted)' }} />
        <b style={{ flex: 1 }}>{t('Video export')}</b>
        {anyActive && <Button size="small" color="error" sx={btn} onClick={cancelAllVideos}>{t('Cancel all')}</Button>}
        {anyFinished && <Button size="small" sx={btn} onClick={clearFinishedVideos}>{t('Clear finished')}</Button>}
        <Tooltip title={anyActive ? t('Hide (the export keeps running)') : t('Hide')}>
          <IconButton size="small" onClick={() => setHiddenAt(newest)}><CloseIcon fontSize="small" /></IconButton>
        </Tooltip>
      </div>
      {jobs.map((j) => {
        const p = j.progress;
        const running = j.status === 'running';
        return (
          <div key={j.id} style={{ padding: '6px 0', borderTop: '1px solid var(--app-border-subtle)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ flex: 1, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={j.deckPath}>{j.title}</span>
              {/* In the workspace: play it in the preview. Saved elsewhere (the save
                  dialog): the system's player, or its folder. */}
              {j.status === 'done' && j.result && (isOutsidePath(j.result.path) ? (
                <>
                  <Button size="small" sx={btn} onClick={() => void openSavedVideo(j.result!.path)}>{t('Play')}</Button>
                  <Button size="small" sx={btn} onClick={() => void openSavedVideo(j.result!.path, true)}>{t('Folder')}</Button>
                </>
              ) : (
                <Button size="small" sx={btn} onClick={() => onOpen(j.result!.path)}>{t('Play')}</Button>
              ))}
              {(j.status === 'queued' || running) && (
                <Button size="small" color="error" sx={btn} onClick={() => cancelVideo(j.id)}>{t('Cancel')}</Button>
              )}
            </div>
            <div style={{ fontSize: 12, marginTop: 2, color: 'var(--app-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={narratorLabel(j.voice, true)}>
              {narratorLabel(j.voice, true)}
            </div>
            <div style={{ fontSize: 12, marginTop: 2, color: j.status === 'failed' ? '#f87171' : 'var(--app-text-muted)', wordBreak: 'break-word' }}>
              {statusText(j)}
            </div>
            {running && (
              <LinearProgress sx={{ mt: 0.5 }}
                variant={p && p.stage !== 'finish' && p.total ? 'determinate' : 'indeterminate'}
                value={p && p.total ? (p.done / p.total) * 100 : 0} />
            )}
          </div>
        );
      })}
    </div>
  );
};

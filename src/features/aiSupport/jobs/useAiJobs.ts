import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, isElectron } from '../../../api/apiClient';
import type { JobList } from './jobTypes';

/** The workspace's AI jobs, kept fresh: the desktop pushes a change (main's store event,
 *  gathered for 250 ms — a run logs many lines a second), the web polls (1.5 s while a job
 *  is queued or running, else 8 s). Polling stops while the page is hidden. */
export function useAiJobs(): { list: JobList | null; error: string | null; reload: () => Promise<void> } {
  const [list, setList] = useState<JobList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);

  const reload = useCallback(async () => {
    try {
      const l = await apiClient.aiCompute<JobList>({ area: 'jobs', op: 'list' });
      active.current = l.jobs.some((j) => j.status === 'queued' || j.status === 'running');
      setList(l);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (pending) return;
      pending = setTimeout(() => { pending = null; if (alive) void reload(); }, 250);
    };
    const off = apiClient.onAiJobsChanged(soon);
    const poll = () => {
      timer = setTimeout(async () => {
        if (!alive) return;
        if (document.visibilityState === 'visible') await reload();
        if (alive) poll();
      }, isElectron() ? 15000 : active.current ? 1500 : 8000);
    };
    const first = setTimeout(() => { if (alive) void reload(); }, 0);
    poll();
    const onVis = () => { if (document.visibilityState === 'visible') soon(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      clearTimeout(first);
      off();
      if (timer) clearTimeout(timer);
      if (pending) clearTimeout(pending);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [reload]);

  return { list, error, reload };
}

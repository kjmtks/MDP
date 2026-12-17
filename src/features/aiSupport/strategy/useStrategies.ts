import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { announceAiChange } from '../aiEvents';
import { useAiChangeVersion } from '../personas/usePersonas';
import type { StrategyBrief, StrategyCheck, StrategyDef, StrategyFull, StrategyMeta, StrategyRuns } from './strategyTypes';

const STRATEGY_FILE = /\/strategy\/[^/]+\.json$/;
const AI_JSON = /\.ai\.json$/;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const strategyApi = {
  meta: () => apiClient.aiCompute<StrategyMeta>({ area: 'strategy', op: 'meta' }),
  get: (dirs: string[], name: string) => apiClient.aiCompute<StrategyFull>({ area: 'strategy', op: 'get', dirs, name }),
  check: (def: StrategyDef, name: string) => apiClient.aiCompute<StrategyCheck>({ area: 'strategy', op: 'check', def, name }),
  /** The person's save: their own from now on (`by` cleared — no longer an AI's proposal). */
  async save(path: string, def: StrategyDef, expect: string | null, create = false) {
    const r = await apiClient.aiCompute<StrategyFull>({ area: 'strategy', op: 'save', path, def, ...(expect != null ? { expect } : {}), by: '', ...(create ? { create: true } : {}) });
    announceAiChange([path]);
    return r;
  },
  async copy(dirs: string[], from: string, cdir: string, name?: string) {
    const r = await apiClient.aiCompute<StrategyFull>({ area: 'strategy', op: 'copy', dirs, from, cdir, ...(name ? { name } : {}) });
    if (r.path) announceAiChange([r.path]);
    return r;
  },
  async remove(path: string) {
    const r = await apiClient.aiCompute<{ deleted: string; backup: string }>({ area: 'strategy', op: 'remove', path });
    announceAiChange([path]);
    return r;
  },
  async stopRun(deck: string, run: string, aiPath?: string) {
    const r = await apiClient.aiCompute({ area: 'strategy', op: 'stop', deck, run, reason: 'stopped in the Strategy panel', by: 'user' });
    if (aiPath) announceAiChange([aiPath]);
    return r;
  },
  async removeRun(deck: string, run: string, aiPath?: string) {
    const r = await apiClient.aiCompute({ area: 'strategy', op: 'removeRun', deck, run });
    if (aiPath) announceAiChange([aiPath]);
    return r;
  },
};

/** The step types, metrics and comparisons (once per window). */
let metaPromise: Promise<StrategyMeta> | null = null;
export function useStrategyMeta(): StrategyMeta | null {
  const [meta, setMeta] = useState<StrategyMeta | null>(null);
  useEffect(() => {
    let live = true;
    if (!metaPromise) metaPromise = strategyApi.meta().catch((e) => { metaPromise = null; throw e; });
    metaPromise.then((m) => { if (live) setMeta(m); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return meta;
}

/** The strategies a `.mdp` chain sees (folder ones first, then the built-ins), read
 *  again when a strategy file is written or the window comes back. */
export function useStrategyList(dirs: string[]): { list: StrategyBrief[] | null; error: string | null; reload: () => void } {
  const key = dirs.join('\n');
  const version = useAiChangeVersion(STRATEGY_FILE);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; list: StrategyBrief[] | null; error: string | null }>({ key: '', list: null, error: null });
  useEffect(() => {
    let live = true;
    apiClient.aiCompute<{ strategies: StrategyBrief[] }>({ area: 'strategy', op: 'list', dirs: key ? key.split('\n') : [] })
      .then((r) => { if (live) setState({ key, list: r.strategies, error: null }); })
      .catch((e) => { if (live) setState({ key, list: null, error: errText(e) }); });
    return () => { live = false; };
  }, [key, version, tick]);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  return { list: state.key === key ? state.list : null, error: state.key === key ? state.error : null, reload };
}

/** One strategy in full (its definition, problems, arrows and the file's text — what a
 *  save must still find on disk), read again when a strategy file is written. */
export function useStrategy(dirs: string[], name: string | null): { full: StrategyFull | null; error: string | null; reload: () => void } {
  const key = name ? `${dirs.join('\n')}\n\u0001${name}` : '';
  const version = useAiChangeVersion(STRATEGY_FILE);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; full: StrategyFull | null; error: string | null }>({ key: '', full: null, error: null });
  useEffect(() => {
    if (!key) return undefined;
    const [dirsPart, nm] = key.split('\n\u0001');
    let live = true;
    strategyApi.get(dirsPart ? dirsPart.split('\n') : [], nm)
      .then((r) => { if (live) setState({ key, full: r, error: null }); })
      .catch((e) => { if (live) setState({ key, full: null, error: errText(e) }); });
    return () => { live = false; };
  }, [key, version, tick]);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  return { full: state.key === key ? state.full : null, error: state.key === key ? state.error : null, reload };
}

/** A deck's strategy runs (its .ai.json → strategy.runs) and one in full (`runId`, else
 *  the newest), read again when the file is written (an AI finishing a step), the window
 *  comes back, and every 3 s while that run is going. */
export function useStrategyRuns(deck: string | null, runId: string | null): { runs: StrategyRuns | null; error: string | null; reload: () => void } {
  const version = useAiChangeVersion(AI_JSON);
  const [tick, setTick] = useState(0);
  const key = deck ? `${deck}\n${runId || ''}` : '';
  const [state, setState] = useState<{ key: string; runs: StrategyRuns | null; error: string | null }>({ key: '', runs: null, error: null });
  useEffect(() => {
    if (!deck) return undefined;
    let live = true;
    apiClient.aiCompute<StrategyRuns>({ area: 'strategy', op: 'runs', deck, ...(runId ? { run: runId } : {}) })
      .then((r) => { if (live) setState({ key, runs: r, error: null }); })
      .catch((e) => { if (live) setState({ key, runs: null, error: errText(e) }); });
    return () => { live = false; };
  }, [deck, runId, key, version, tick]);
  const fresh = state.key === key;
  const runs = fresh ? state.runs : null;
  const going = !!runs?.runs.some((r) => r.status === 'running');
  useEffect(() => {
    if (!going) return undefined;
    const t = window.setInterval(() => setTick((x) => x + 1), 3000);
    return () => window.clearInterval(t);
  }, [going]);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  return { runs, error: fresh ? state.error : null, reload };
}

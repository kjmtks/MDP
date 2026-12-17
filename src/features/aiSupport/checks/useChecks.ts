import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../../api/apiClient';
import { announceAiChange } from '../aiEvents';
import { useAiChangeVersion } from '../personas/usePersonas';
import type { CheckList, CheckRunView } from './checkTypes';

const AI_JSON = /\.ai\.json$/;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The persona checks of a deck (`<deck>.ai.json` → app/personaChecks.cjs, read through
 * the service's area `checks`): the runs, the newest of each kind, and the run asked
 * for (`runId`, else the newest of `kind`) — read against the editor's text, so a slide
 * moved since the check is found where it is now. Read again when the deck is parsed
 * again (`slidesKey`), when an `.ai.json` is written (an AI recording its results, this
 * panel's ticks) or the window comes back, and every 3 s while that run is recording.
 */
export function useChecks(deck: string | null, deckText: (() => string | null) | undefined, slidesKey: unknown, runId: string | null) {
  const version = useAiChangeVersion(AI_JSON);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; list: CheckList | null; run: CheckRunView | null; error: string | null }>({ key: '', list: null, run: null, error: null });
  const key = deck ? `${deck}\n${runId || ''}` : '';
  useEffect(() => {
    if (!deck) return undefined;
    let live = true;
    const t = window.setTimeout(() => {
      const text = deckText?.() ?? undefined;
      const list = apiClient.aiCompute<CheckList>({ area: 'checks', op: 'list', deck, text });
      // a run that is not the newest of its kind is read on its own
      const one = runId
        ? list.then((l) => (l.latest.audience?.id === runId ? l.latest.audience : l.latest.presenter?.id === runId ? l.latest.presenter
          : apiClient.aiCompute<CheckRunView>({ area: 'checks', op: 'get', deck, run: runId, text }).catch(() => null)))
        : Promise.resolve(null);
      Promise.all([list, one])
        .then(([l, r]) => { if (live) setState({ key, list: l, run: r, error: null }); })
        .catch((e) => { if (live) setState({ key, list: null, run: null, error: errText(e) }); });
    }, 200);
    return () => { live = false; window.clearTimeout(t); };
  }, [deck, deckText, slidesKey, version, tick, runId, key]);

  const fresh = state.key === key;
  const list = fresh ? state.list : null;
  const run = fresh ? state.run : null;
  const recording = !!(list && (list.latest.audience?.status === 'running' || list.latest.presenter?.status === 'running' || run?.status === 'running'));
  useEffect(() => {
    if (!recording) return undefined;
    const t = window.setInterval(() => setTick((x) => x + 1), 3000);
    return () => window.clearInterval(t);
  }, [recording]);

  const reload = useCallback(() => setTick((x) => x + 1), []);
  /** A briefing item ticked (or not any more). */
  const setUnderstood = useCallback(async (run: string, itemKey: string, value: boolean) => {
    if (!deck) return;
    const r = await apiClient.aiCompute<{ understood: Record<string, boolean> }>({ area: 'checks', op: 'understood', deck, run, key: itemKey, value });
    if (list) announceAiChange([list.aiPath]); else reload();
    return r;
  }, [deck, list, reload]);
  const removeRun = useCallback(async (run: string) => {
    if (!deck) return;
    await apiClient.aiCompute({ area: 'checks', op: 'remove', deck, run });
    if (list) announceAiChange([list.aiPath]); else reload();
  }, [deck, list, reload]);

  return { list, run, error: fresh ? state.error : null, loading: !fresh, reload, setUnderstood, removeRun };
}

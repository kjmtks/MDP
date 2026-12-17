import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, IconButton, Slider, Tooltip,
  ThemeProvider, createTheme,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useAppSettings } from '../settings/AppSettingsContext';
import { explicitSlideSeconds, slideSecondsFromRaw, formatClock } from '../slide/talkTime';
import { newRunId, type RehearsalRun } from './rehearsalStore';
import { speak, engineLabel, type Utterance } from '../tts/ttsService';
import { NarratorControls } from '../tts/NarratorControls';
import { scriptSegments, speechText } from '../autoplay/autoplay';
import { t, tRich, useLang } from '../../i18n';

// Minimal shape we need from a parsed slide (`measuredSec`: its narration as measured).
interface RehearsalSlide { raw: string; measuredSec?: number }

interface Step { index: number; title: string; script: string; budget: number }

// What the narrator reads: the script's SPOKEN form, as in the auto-play — ruby and
// [[say:…]] readings in place, formulas without a reading and all markers left out
// (the displayed text would read raw math and skip the readings).
const spokenScript = (raw: string): string => scriptSegments(raw).map((s) => speechText(s)).filter(Boolean).join(' ');

const firstHeading = (raw: string): string => {
  const noComments = raw.replace(/<!--[\s\S]*?-->/g, ' ');
  return ((noComments.match(/^\s*#{1,6}\s+(.+)$/m) || [])[1] || '').trim();
};

// A ▲ over / ▼ under / ● on-budget delta chip.
const Delta: React.FC<{ spoken: number; budget: number }> = ({ spoken, budget }) => {
  const d = spoken - budget;
  const over = d > budget * 0.1 + 1;
  const under = d < -(budget * 0.1 + 1);
  const color = over ? '#dc2626' : under ? '#2563eb' : '#16a34a';
  const sign = d >= 0 ? '+' : '−';
  return <span style={{ color, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{over ? '▲' : under ? '▼' : '●'} {sign}{formatClock(Math.abs(Math.round(d)))}</span>;
};

export const RehearsalDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  slides: RehearsalSlide[];
  /** Receives the finished (or stopped) dry run so it can be persisted with the
   *  deck's rehearsal history, like a presenter-tool run. */
  onRun?: (run: RehearsalRun) => void;
}> = ({ open, onClose, slides, onRun }) => {
  useLang();
  const { settings, update, updateTts, appThemeVariant } = useAppSettings();
  const muiTheme = useMemo(() => createTheme({ palette: { mode: appThemeVariant } }), [appThemeVariant]);
  const tts = settings.tts;
  const cpm = settings.readingCharsPerMin || 320;
  const slideRaws = useMemo(() => slides.map((s) => s.raw), [slides]);   // what to read when recording a voice
  // TWO independent speeds: the READING speed (chars/min) sets each slide's time
  // BUDGET (and the talk-time estimate); the VOICE speed (tts.rate ×) is how fast the
  // synthesized narrator actually speaks — a synthetic voice may differ from a person,
  // so it's adjusted separately.
  const ttsCfg = tts;

  // Build the rehearsal steps from slides that carry a read-aloud @script.
  const steps: Step[] = useMemo(() => slides.map((s, i) => {
    const script = spokenScript(s.raw);
    const budget = explicitSlideSeconds(s.raw) ?? slideSecondsFromRaw(s.raw, cpm, s.measuredSec);
    return { index: i, title: firstHeading(s.raw), script, budget };
  }).filter((st) => st.script), [slides, cpm]);

  // Why the last run stopped (the engine failed), shown under the narrator controls.
  const [runError, setRunError] = useState<string>('');

  const [running, setRunning] = useState(false);
  const [cur, setCur] = useState(0);              // index into steps
  const [elapsed, setElapsed] = useState(0);      // current step elapsed (s)
  const [spent, setSpent] = useState<number[]>([]); // recorded seconds per step
  const [done, setDone] = useState(false);

  const utterRef = useRef<Utterance | null>(null);
  const startRef = useRef(0);
  const tickRef = useRef<number | null>(null);
  const cancelRef = useRef(false);

  const patchTts = updateTts;
  // Another engine: the last run's failure no longer applies.
  useEffect(() => { setRunError(''); }, [tts.engine]);

  const stopTick = () => { if (tickRef.current != null) { window.clearInterval(tickRef.current); tickRef.current = null; } };
  const stopSpeech = () => { utterRef.current?.stop(); utterRef.current = null; };

  // Clean up on close/unmount.
  useEffect(() => () => { cancelRef.current = true; stopTick(); stopSpeech(); }, []);
  useEffect(() => { if (!open) { cancelRef.current = true; stopTick(); stopSpeech(); setRunning(false); } }, [open]);

  // Hand the measured run to the host (persisted next to the deck). Only the
  // slides that were actually spoken carry an `actualSec`; the rest are omitted
  // so an aborted run is not mistaken for a fast one.
  const runStartRef = useRef<string>('');
  const reportRun = (acc: number[], complete: boolean) => {
    const spoken = acc.map((s, i) => (s != null ? { step: steps[i], secs: s } : null)).filter((x): x is { step: Step; secs: number } => !!x);
    if (!spoken.length || !onRun) return;
    const total = spoken.reduce((a, x) => a + x.secs, 0);
    const planned = steps.reduce((a, s) => a + s.budget, 0);
    onRun({
      id: newRunId(), source: 'tts',
      startedAt: runStartRef.current || new Date().toISOString(), endedAt: new Date().toISOString(),
      totalSec: Math.round(total * 10) / 10, plannedTotalSec: Math.round(planned),
      slideCount: slides.length, lastSlide: spoken[spoken.length - 1].step.index + 1, complete,
      readingCpm: cpm,
      slides: spoken.map(({ step, secs }) => ({ slide: step.index + 1, heading: step.title || `Slide ${step.index + 1}`, plannedSec: Math.round(step.budget), actualSec: Math.round(secs * 10) / 10, visits: 1 })),
    });
  };

  const runFrom = async (startIdx: number, prior: number[]) => {
    cancelRef.current = false;
    setRunning(true); setDone(false);
    runStartRef.current = new Date().toISOString();
    const acc = prior.slice();
    for (let i = startIdx; i < steps.length; i++) {
      if (cancelRef.current) break;
      setCur(i); setElapsed(0);
      startRef.current = performance.now();
      stopTick();
      tickRef.current = window.setInterval(() => setElapsed((performance.now() - startRef.current) / 1000), 100);
      const u = speak(steps[i].script, ttsCfg);
      utterRef.current = u;
      try { await u.done; } catch (e) {
        // Engine failed (e.g. VOICEVOX / the TTS server not running) — stop the whole run and report.
        stopTick(); setRunning(false);
        setRunError(e instanceof Error ? e.message : t('{engine} speech failed.', { engine: engineLabel(tts.engine) }));
        return;
      }
      stopTick();
      const secs = (performance.now() - startRef.current) / 1000;
      acc[i] = secs;
      setSpent(acc.slice());
      if (cancelRef.current) break;
    }
    stopTick(); setRunning(false);
    if (!cancelRef.current) setDone(true);
    // Report once per run — a stop mid-run also lands here (the awaited speech
    // resolves, the loop breaks), so Stop needs no separate report.
    reportRun(acc, !cancelRef.current);
  };

  const start = () => { setSpent([]); void runFrom(0, []); };
  const skip = () => { stopSpeech(); /* the awaited done resolves, loop advances */ };
  const stop = () => { cancelRef.current = true; stopSpeech(); stopTick(); setRunning(false); setDone(spent.length > 0); };

  const totalBudget = steps.reduce((a, s) => a + s.budget, 0);
  const totalSpent = spent.reduce((a, s) => a + (s || 0), 0);

  const engineControls = (
    <NarratorControls open={open} tts={tts} patchTts={patchTts} slideRaws={slideRaws} error={runError}
      extra={(
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tooltip title={t('Sets each slide\'s time BUDGET & the talk-time estimate (General)')}><span style={{ fontSize: 13, color: 'var(--app-text-muted)' }}>{t('Reading speed')}</span></Tooltip>
          <Slider size="small" min={150} max={600} step={10} value={cpm}
            onChange={(_, v) => update({ readingCharsPerMin: v as number })} sx={{ width: 110 }} />
          <span style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{t('{cpm} c/min', { cpm })}</span>
        </div>
      )}
      note={<>{tRich('<0>Reading speed</0> sets the time budget / talk-time estimate (shared with General). <1>Voice speed</1> is how fast the TTS voice actually reads — adjust it separately from your target pace.', { 0: <b />, 1: <b /> })}</>} />
  );

  return (
    <ThemeProvider theme={muiTheme}>
    <Dialog open={open} onClose={running ? undefined : onClose} maxWidth="sm" fullWidth
      PaperProps={{ sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text)' } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pr: 1 }}>
        {t('Rehearsal')}
        <IconButton size="small" onClick={onClose} disabled={running}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {engineControls}

        {steps.length === 0 ? (
          <div style={{ color: 'var(--app-text-muted)', fontSize: 14 }}>
            {tRich('No slides have a read-aloud script yet. Add a <0><!-- @script: … --></0> to slides (or ask the AI to write one), then rehearse.', { 0: <code /> })}
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <div style={{ fontWeight: 700 }}>
                {running
                  ? t('Slide {n}/{total}: {title}', { n: cur + 1, total: steps.length, title: steps[cur] ? (steps[cur].title || t('Slide {n}', { n: steps[cur].index + 1 })) : '' })
                  : (done ? t('Summary') : t('{n} slides with a script', { n: steps.length }))}
              </div>
              <div style={{ fontVariantNumeric: 'tabular-nums' }}>
                {running
                  ? <>{formatClock(Math.round(elapsed))} <span style={{ color: 'var(--app-text-muted)' }}>/ {formatClock(Math.round(steps[cur]?.budget || 0))}</span></>
                  : <span style={{ color: 'var(--app-text-muted)' }}>{t('total budget {time}', { time: formatClock(Math.round(totalBudget)) })}</span>}
              </div>
            </div>

            {running && (
              <div style={{ height: 8, borderRadius: 4, background: 'color-mix(in srgb, currentColor 12%, transparent)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.min(100, (elapsed / Math.max(1, steps[cur]?.budget || 1)) * 100).toFixed(1)}%`, background: elapsed > (steps[cur]?.budget || 0) ? '#dc2626' : 'var(--accent-color, #3b82f6)', transition: 'width .1s linear' }} />
              </div>
            )}

            <div style={{ maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {steps.map((s, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '4px 8px', borderRadius: 6,
                  background: running && i === cur ? 'color-mix(in srgb, var(--accent-color) 14%, transparent)' : 'transparent', fontSize: 13 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i + 1}. {s.title || t('Slide {n}', { n: s.index + 1 })}</span>
                  <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                    {spent[i] != null
                      ? <>{formatClock(Math.round(spent[i]))} <Delta spoken={spent[i]} budget={s.budget} /></>
                      : <span style={{ color: 'var(--app-text-muted)' }}>{formatClock(Math.round(s.budget))}</span>}
                  </span>
                </div>
              ))}
            </div>

            {done && (
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {t('Spoken total {spoken} vs budget {budget}', { spoken: formatClock(Math.round(totalSpent)), budget: formatClock(Math.round(totalBudget)) })} <Delta spoken={totalSpent} budget={totalBudget} />
              </div>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.5 }}>
        {running ? (
          <>
            <Button onClick={skip} sx={{ textTransform: 'none' }}>{t('Skip slide')}</Button>
            <Button onClick={stop} variant="contained" color="error" sx={{ textTransform: 'none' }}>{t('Stop')}</Button>
          </>
        ) : (
          <>
            <Button onClick={onClose} sx={{ textTransform: 'none', color: 'var(--app-text-muted)' }}>{t('Close')}</Button>
            <Button onClick={start} variant="contained" disabled={steps.length === 0}
              sx={{ textTransform: 'none', bgcolor: 'var(--app-accent)' }}>{done ? t('Rehearse again') : t('Start')}</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
    </ThemeProvider>
  );
};

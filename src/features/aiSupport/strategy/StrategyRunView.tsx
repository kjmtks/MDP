import React, { useMemo, useRef, useState } from 'react';
import { RichText } from '../../review/RichText';
import type { RunHistoryEntry, StrategyMeta, StrategyRunView as RunView } from './strategyTypes';
import { TYPE_COLORS, fmtMetric, metricName, stepLabel, typeName } from './strategyTypes';
import { t, tRich, useLang } from '../../../i18n';

// The monitor of one strategy run: the numbers by round (a small chart from two rounds
// on), then every step, check and branch in order — the run's own record, so it is the
// chart's table too.

const when = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const minutesBetween = (a?: string, b?: string) => {
  const t = (Date.parse(b || '') || Date.now()) - Date.parse(a || '');
  return Number.isFinite(t) && t > 0 ? Math.round(t / 60000) : 0;
};

/** The metric each kind of check is followed by: the one the strategy's branches test,
 *  else the usual one. */
function seriesMetrics(run: RunView): { audience: string; presenter: string; targets: { metric: string; value: number }[] } {
  let audience = 'audience.weightedMet';
  let presenter = 'presenter.metShare';
  const targets: { metric: string; value: number }[] = [];
  const seen = { audience: false, presenter: false };
  for (const s of run.def.steps) {
    if (s.type !== 'branch' || !s.if) continue;
    const src = s.if.metric.split('.')[0];
    if ((src === 'audience' || src === 'presenter') && /Met$|metShare$|weightedMet$/.test(s.if.metric)) {
      if (!seen[src]) { if (src === 'audience') audience = s.if.metric; else presenter = s.if.metric; seen[src] = true; }
      if (!targets.some((t) => t.metric === s.if!.metric && Math.abs(t.value - s.if!.value) < 1e-9)) targets.push({ metric: s.if.metric, value: s.if.value });
    }
  }
  return { audience, presenter, targets: targets.filter((t) => t.metric === audience || t.metric === presenter) };
}

const valueOf = (metrics: Record<string, unknown>, metric: string): number | null => {
  const key = metric.split('.')[1];
  const v = metrics[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

/** A check's number on the chart; met / cells / mastery are worded in the tooltip. */
type Point = { round: number; value: number; met: number; cells: number; mastery: number | null };

/** The run's numbers by round: one line per kind of check, the branches' targets dashed. */
const RunTrend: React.FC<{ run: RunView; meta: StrategyMeta | null }> = ({ run, meta }) => {
  useLang();
  const { audience, presenter, targets } = useMemo(() => seriesMetrics(run), [run]);
  const series = useMemo(() => {
    const by: Record<'audience' | 'presenter', Map<number, Point>> = { audience: new Map(), presenter: new Map() };
    for (const c of run.trend.checks) {
      const metric = c.kind === 'audience' ? audience : presenter;
      const v = valueOf(c.metrics as Record<string, unknown>, metric);
      if (v == null) continue;
      const m = c.metrics;
      by[c.kind].set(c.round, { round: c.round, value: v, met: m.met ?? 0, cells: m.cells ?? 0, mastery: m.mastery ?? null }); // the last of a round
    }
    return {
      audience: [...by.audience.values()].sort((a, b) => a.round - b.round),
      presenter: [...by.presenter.values()].sort((a, b) => a.round - b.round),
    };
  }, [run, audience, presenter]);
  const rounds = Math.max(0, ...series.audience.map((p) => p.round), ...series.presenter.map((p) => p.round));
  const [w, setW] = useState(0);
  const roRef = useRef<ResizeObserver | null>(null);
  const ref = (el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    roRef.current = ro;
  };
  const [hover, setHover] = useState<number | null>(null);

  const label = (metric: string) => metricName(meta, metric);
  if (!series.audience.length && !series.presenter.length) return null;
  if (rounds < 2) {
    // one round: the numbers, no chart
    const a = series.audience.at(-1);
    const p = series.presenter.at(-1);
    return (
      <div className="mdp-strat-trend-one" data-strat-trend="numbers">
        {a && <span><b>{fmtMetric('share', a.value)}</b> {label(audience).replace(/^Audience: /, 'audience: ')}</span>}
        {p && <span><b>{fmtMetric('share', p.value)}</b> {label(presenter).replace(/^Presenter: /, 'presenter: ')}</span>}
        {[...new Set(targets.map((t) => t.value))].map((v) => <span key={v} className="mdp-strat-muted">{t('target {value}', { value: fmtMetric('share', v) })}</span>)}
      </div>
    );
  }

  const H = 136;
  const L = 34;
  const R = 92;
  const T = 10;
  const B = 22;
  const width = Math.max(w, 240);
  const pw = width - L - R;
  const ph = H - T - B;
  const x = (r: number) => L + (rounds <= 1 ? pw / 2 : ((r - 1) / (rounds - 1)) * pw);
  const y = (v: number) => T + (1 - Math.max(0, Math.min(1, v))) * ph;
  const path = (pts: Point[]) => pts.map((p, i) => `${i ? 'L' : 'M'} ${x(p.round)},${y(p.value)}`).join(' ');
  // direct labels at the ends, kept apart
  const ends = [
    series.audience.length ? { k: 'audience', y: y(series.audience.at(-1)!.value), text: t('Audience {value}', { value: fmtMetric('share', series.audience.at(-1)!.value) }) } : null,
    series.presenter.length ? { k: 'presenter', y: y(series.presenter.at(-1)!.value), text: t('Presenter {value}', { value: fmtMetric('share', series.presenter.at(-1)!.value) }) } : null,
  ].filter(Boolean) as { k: string; y: number; text: string }[];
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 13) {
    const mid = (ends[0].y + ends[1].y) / 2;
    const up = ends[0].y <= ends[1].y ? 0 : 1;
    ends[up].y = mid - 7;
    ends[1 - up].y = mid + 7;
  }
  // one dashed line per target value (two branches at 80 % share one)
  const refLines = targets.reduce<{ value: number; kinds: string[] }[]>((acc, t) => {
    const kind = t.metric.startsWith('audience') ? 'audience' : 'presenter';
    const same = acc.find((r) => Math.abs(r.value - t.value) < 1e-9);
    if (same) { if (!same.kinds.includes(kind)) same.kinds.push(kind); } else acc.push({ value: t.value, kinds: [kind] });
    return acc;
  }, []);
  const hv = hover != null ? {
    a: series.audience.find((p) => p.round === hover),
    p: series.presenter.find((p) => p.round === hover),
    b: run.trend.branches.filter((b) => b.round === hover),
  } : null;
  // the dashed line's name when two lines are drawn (kinds: 'audience' / 'presenter')
  const refLabel = (kinds: string[]) => (kinds.length > 1
    ? (kinds[0] === 'audience' ? t('audience and presenter target') : t('presenter and audience target'))
    : kinds[0] === 'audience' ? t('audience target') : t('presenter target'));
  const audienceList = series.audience.map((p) => t('round {n} audience {value}', { n: p.round, value: fmtMetric('share', p.value) })).join(', ');
  const presenterList = series.presenter.map((p) => t('round {n} presenter {value}', { n: p.round, value: fmtMetric('share', p.value) })).join(', ');

  return (
    <div className="mdp-strat-trend" data-strat-trend="chart">
      <div className="mdp-strat-legend">
        <span><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="4" className="mdp-strat-mk-a" /></svg>{label(audience)}</span>
        <span><svg width="12" height="12" aria-hidden><rect x="2" y="2" width="8" height="8" className="mdp-strat-mk-p" /></svg>{label(presenter)}</span>
        {targets.length > 0 && <span><svg width="18" height="12" aria-hidden><line x1="1" x2="17" y1="6" y2="6" className="mdp-strat-ref" /></svg>{t('the branch\'s target')}</span>}
      </div>
      <div ref={ref} className="mdp-strat-trend-plot" tabIndex={0} role="img"
        aria-label={t('The checks by round: {list}', { list: series.presenter.length ? `${audienceList}; ${presenterList}` : audienceList })}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') { setHover((h) => Math.min(rounds, (h ?? 0) + 1)); e.preventDefault(); }
          if (e.key === 'ArrowLeft') { setHover((h) => Math.max(1, (h ?? rounds + 1) - 1)); e.preventDefault(); }
          if (e.key === 'Escape') setHover(null);
        }}
        onBlur={() => setHover(null)}
        onMouseLeave={() => setHover(null)}>
        <svg width={width} height={H} style={{ display: 'block', overflow: 'visible' }}>
          {[0, 0.5, 1].map((v) => (
            <g key={v}>
              <line x1={L} x2={L + pw} y1={y(v)} y2={y(v)} className={v === 0 ? 'mdp-strat-base' : 'mdp-strat-grid'} />
              <text x={L - 5} y={y(v) + 3} className="mdp-strat-ytick">{Math.round(v * 100)}%</text>
            </g>
          ))}
          {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => (
            <text key={r} x={x(r)} y={H - 6} className="mdp-strat-xtick">{t('round {n}', { n: r })}</text>
          ))}
          {refLines.map((r) => (
            <g key={r.value}>
              <line x1={L} x2={L + pw} y1={y(r.value)} y2={y(r.value)} className="mdp-strat-ref" />
              {refLines.length > 1 && <text x={L + 3} y={y(r.value) - 3} className="mdp-strat-reflabel">{refLabel(r.kinds)}</text>}
            </g>
          ))}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={T + ph} className="mdp-strat-cross" />}
          {series.audience.length > 1 && <path d={path(series.audience)} className="mdp-strat-line a" />}
          {series.presenter.length > 1 && <path d={path(series.presenter)} className="mdp-strat-line p" />}
          {series.audience.map((p) => <circle key={`a${p.round}`} cx={x(p.round)} cy={y(p.value)} r={4} className="mdp-strat-mk-a" />)}
          {series.presenter.map((p) => <rect key={`p${p.round}`} x={x(p.round) - 4} y={y(p.value) - 4} width={8} height={8} className="mdp-strat-mk-p" />)}
          {ends.map((e) => <text key={e.k} x={L + pw + 8} y={e.y + 4} className="mdp-strat-endlabel">{e.text}</text>)}
          {/* the whole round's column is the hover target */}
          {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => (
            <rect key={`h${r}`} x={x(r) - pw / Math.max(1, rounds - 1) / 2} y={T} width={pw / Math.max(1, rounds - 1)} height={ph + 4} fill="transparent" onMouseEnter={() => setHover(r)} />
          ))}
        </svg>
        {hv && hover != null && (
          <div className="mdp-strat-tip" style={{ left: Math.min(x(hover) + 10, width - 220), top: 4 }} role="status">
            <div className="mdp-strat-tip-head">{t('Round {n}', { n: hover })}</div>
            {hv.a && <div><svg width="10" height="10" aria-hidden><circle cx="5" cy="5" r="4" className="mdp-strat-mk-a" /></svg> {tRich('Audience <0>{value}</0> · {met} of {cells} above target', { 0: <b /> }, { value: fmtMetric('share', hv.a.value), met: hv.a.met, cells: hv.a.cells })}</div>}
            {hv.p && <div><svg width="10" height="10" aria-hidden><rect x="1" y="1" width="8" height="8" className="mdp-strat-mk-p" /></svg> {hv.p.mastery != null
              ? tRich('Presenter <0>{value}</0> · comfortable {met} of {cells} · mastery {mastery}', { 0: <b /> }, { value: fmtMetric('share', hv.p.value), met: hv.p.met, cells: hv.p.cells, mastery: hv.p.mastery })
              : tRich('Presenter <0>{value}</0> · comfortable {met} of {cells}', { 0: <b /> }, { value: fmtMetric('share', hv.p.value), met: hv.p.met, cells: hv.p.cells })}</div>}
            {hv.b.map((b, i) => <div key={i} className="mdp-strat-muted">{b.back ? t('{step}: → {to} (back)', { step: b.step, to: b.to }) : `${b.step}: → ${b.to}`}</div>)}
          </div>
        )}
      </div>
    </div>
  );
};

/** One entry of the run's record. */
const HistoryRow: React.FC<{ h: RunHistoryEntry; line: string; meta: StrategyMeta | null }> = ({ h, line, meta }) => {
  useLang();
  const [open, setOpen] = useState(false);
  if (h.kind === 'branch') {
    return (
      <li className={`mdp-strat-h-row branch${h.back ? ' back' : ''}`} data-hist="branch">
        <span className="mdp-strat-round">r{h.round}</span>
        <span className="mdp-strat-h-mark">{h.result == null ? '?' : h.result ? '✓' : '✗'}</span>
        <span className="mdp-strat-h-text">{line}</span>
      </li>
    );
  }
  if (h.kind === 'stopped' || h.kind === 'end') {
    return (
      <li className={`mdp-strat-h-row ${h.kind}`} data-hist={h.kind}>
        <span className="mdp-strat-round">r{h.round}</span>
        <span className="mdp-strat-h-text">{line}</span>
      </li>
    );
  }
  const color = TYPE_COLORS[h.type] || TYPE_COLORS.done;
  const more = !!(h.summary && h.summary.includes('\n')) || !!(h.summary && h.summary.length > 140);
  return (
    <li className="mdp-strat-h-row step" data-hist="step" data-step={h.step}>
      <span className="mdp-strat-round">r{h.round}</span>
      <span className="mdp-strat-dot" style={{ background: color }} />
      <div className="mdp-strat-h-body">
        <div className="mdp-strat-h-text">
          <b>{typeName(meta, h.type)}</b> <span className="mdp-strat-muted">{t('{step} · {n} min', { step: h.step, n: minutesBetween(h.startedAt, h.endedAt) })}</span>
          {h.check && <span> — {line.replace(/^round \d+ · [^:]+: /, '')}</span>}
          {h.answer && <span> {t('— answer: {answer}', { answer: h.answer })}</span>}
        </div>
        {h.summary && (
          <div className={`mdp-strat-h-summary${open ? ' open' : ''}`}>
            <RichText text={open || !more ? h.summary : `${h.summary.split('\n')[0].slice(0, 140)}${h.summary.length > 140 || h.summary.includes('\n') ? '…' : ''}`} block />
            {more && <button type="button" className="mdp-strat-link" onClick={() => setOpen(!open)}>{open ? t('less') : t('more')}</button>}
          </div>
        )}
      </div>
    </li>
  );
};

/** The run's record in order, with its numbers by round above it. */
export const RunRecord: React.FC<{ run: RunView; meta: StrategyMeta | null }> = ({ run, meta }) => { useLang(); return (
  <div className="mdp-strat-record">
    <RunTrend run={run} meta={meta} />
    {run.brief && <div className="mdp-strat-brief"><span className="mdp-strat-muted">{t('Asked for:')}</span> {run.brief}</div>}
    <ol className="mdp-strat-history">
      {run.history.map((h, i) => <HistoryRow key={i} h={h} line={run.lines[i] || ''} meta={meta} />)}
      {run.status === 'running' && run.currentStep && (
        <li className="mdp-strat-h-row now" data-hist="now">
          <span className="mdp-strat-round">r{run.round}</span>
          <span className="mdp-strat-dot" style={{ background: TYPE_COLORS[run.currentStep.type] || TYPE_COLORS.done }} />
          <span className="mdp-strat-h-text"><b>{stepLabel(meta, run.currentStep)}</b> <span className="mdp-strat-muted">{t('{id} · now, for {n} min', { id: run.currentStep.id, n: minutesBetween(run.stepStartedAt || run.startedAt) })}</span></span>
        </li>
      )}
    </ol>
    <div className="mdp-strat-muted" style={{ fontSize: 11, padding: '4px 10px 10px' }}>
      {[
        t('Started {start} by {by}', { start: when(run.startedAt), by: run.by }),
        run.endedAt ? t('ended {end}', { end: when(run.endedAt) }) : '',
        run.from === 'built-in' ? t('the built-in strategy as it was then') : t('{from} as it was then', { from: run.from }),
      ].filter(Boolean).join(' · ')}
    </div>
  </div>
); };

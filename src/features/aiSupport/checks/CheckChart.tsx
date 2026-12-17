import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t, useLang } from '../../../i18n';

// The persona checks drawn as SMALL MULTIPLES: one strip per persona (audience) or per
// measure (presenter: comfort, mastery), the deck's slides along a shared x. Each strip
// is named by its avatar and name and holds one line, so colour never tells personas
// apart — and the lines are all in ONE ink (the accent): a persona's colour is the
// person's own choice and may well be the red that means "below the target" here. In a
// strip: the target the slide should EXCEED as a dashed step line (secondary ink), the
// predicted value as a 2px line with markers, and where it falls short a ▼ in the
// danger colour with a drop from the target (shape + colour, never colour alone).
// Hover = a crosshair snapped to the slide with every strip's value; click / ← → pick
// a slide. The table view (CheckTable) carries every value without hovering.

export interface ChartX {
  slide: number;          // the run's slide number
  label: string;          // short: the page as printed ("3"), "C" for a cover
  heading: string;
  now: number | null;     // where the slide is now (null = removed)
  changed: boolean;       // changed since the check
}
export interface ChartCell {
  planned: boolean;
  target: number | null;  // the value the slide should exceed
  value: number | null;   // null = not recorded (yet)
  carried?: boolean;      // copied from the previous check (the slide did not change)
}
export interface ChartRow {
  key: string;
  label: React.ReactNode; // avatar + name
  name: string;
  sub?: string;           // one line under the name
  color: string;          // the persona's (its avatar; a dot in the tooltip) — not the line's
  refName: string;        // what the dashed line is ("target", "ready")
  cells: ChartCell[];     // one per x
}

const ROW_H = 66;
const PAD_T = 9;
const PAD_B = 9;
const AXIS_H = 30;
const GUTTER = 156;
const LEFT_IN = 30;       // y ticks
const RIGHT_IN = 10;

const short = (c: ChartCell) => c.value != null && c.target != null && c.value < c.target;

export const CheckChart: React.FC<{
  xs: ChartX[];
  rows: ChartRow[];
  selected: number | null;
  onSelect: (i: number) => void;
  ariaLabel: string;
}> = ({ xs, rows, selected, onSelect, ariaLabel }) => {
  useLang();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    // (it reports once at once, then on every change)
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = Math.max(0, width - GUTTER);
  const n = xs.length;
  const band = n ? Math.max(1, (W - LEFT_IN - RIGHT_IN) / n) : 0;
  const xOf = (i: number) => LEFT_IN + band * (i + 0.5);
  const plotH = ROW_H - PAD_T - PAD_B;
  const yOf = (r: number, v: number) => r * ROW_H + PAD_T + (1 - Math.max(0, Math.min(100, v)) / 100) * plotH;
  const H = rows.length * ROW_H;
  // thin the x labels to ≥ 22 px apart (the selected one always shown)
  const every = band ? Math.max(1, Math.ceil(22 / band)) : 1;

  const paths = useMemo(() => rows.map((row, r) => {
    let line = '';
    let ref = '';
    let prevV = false;
    let prevT: number | null = null;
    row.cells.forEach((c, i) => {
      const x = LEFT_IN + band * (i + 0.5);
      const y = (v: number) => r * ROW_H + PAD_T + (1 - Math.max(0, Math.min(100, v)) / 100) * plotH;
      if (c.planned && c.value != null) { line += `${prevV ? 'L' : 'M'}${x.toFixed(1)},${y(c.value).toFixed(1)}`; prevV = true; } else prevV = false;
      if (c.planned && c.target != null) {
        const x0 = x - band / 2 + (prevT == null ? 2 : 0);
        const x1 = x + band / 2 - (i === row.cells.length - 1 || !row.cells[i + 1]?.planned || row.cells[i + 1]?.target == null ? 2 : 0);
        ref += prevT == null ? `M${x0.toFixed(1)},${y(c.target).toFixed(1)}` : `V${y(c.target).toFixed(1)}`;
        ref += `H${x1.toFixed(1)}`;
        prevT = c.target;
      } else prevT = null;
    });
    return { line, ref };
  }), [rows, band, plotH]);

  const pick = (clientX: number): number | null => {
    const el = boxRef.current;
    if (!el || !n) return null;
    const x = clientX - el.getBoundingClientRect().left - GUTTER - LEFT_IN;
    if (x < -band / 2 || x > band * n + band / 2) return null;
    return Math.max(0, Math.min(n - 1, Math.floor(x / band)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!n) return;
    const cur = selected ?? -1;
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = Math.min(n - 1, cur + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, cur < 0 ? 0 : cur - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next != null) { e.preventDefault(); e.stopPropagation(); onSelect(next); }
  };
  const tip = hover != null && xs[hover] ? (
    <div
      className="mdp-chk-tip"
      style={{
        top: 4,
        ...(GUTTER + xOf(hover) + 236 > width ? { right: width - (GUTTER + xOf(hover)) + 12 } : { left: GUTTER + xOf(hover) + 12 }),
      }}
    >
      <div className="mdp-chk-tip-head">
        {xs[hover].now == null
          ? t('{page} · removed since', { page: xs[hover].label === 'C' ? t('Cover') : `p.${xs[hover].label}` })
          : xs[hover].changed
            ? t('{page} · changed since', { page: xs[hover].label === 'C' ? t('Cover') : `p.${xs[hover].label}` })
            : (xs[hover].label === 'C' ? t('Cover') : `p.${xs[hover].label}`)}
        <span className="mdp-chk-tip-heading">{xs[hover].heading}</span>
      </div>
      {rows.map((row) => {
        const c = row.cells[hover];
        if (!c || !c.planned) return null;
        return (
          <div className="mdp-chk-tip-row" key={row.key}>
            <span className="mdp-chk-key" style={{ background: row.color }} />
            <span className="mdp-chk-tip-val">{c.value == null ? '—' : c.value}</span>
            <span className="mdp-chk-tip-of">{c.target != null ? `/ ${c.target}` : ''}</span>
            {short(c) && <span className="mdp-chk-short-mark" aria-label={t('below')}>▼</span>}
            <span className="mdp-chk-tip-name">{c.value == null ? t('{name} · not read yet', { name: row.name }) : c.carried ? t('{name} · as last time', { name: row.name }) : row.name}</span>
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <div
      className="mdp-chk-chart"
      ref={boxRef}
      tabIndex={0}
      role="group"
      aria-label={ariaLabel}
      onKeyDown={onKey}
      style={{ height: H + AXIS_H }}
    >
      {rows.map((row, r) => (
        <div className="mdp-chk-gutter" key={row.key} style={{ top: r * ROW_H, height: ROW_H, width: GUTTER - 8 }}>
          <div className="mdp-chk-gutter-name">{row.label}</div>
          {row.sub && <div className="mdp-chk-gutter-sub">{row.sub}</div>}
        </div>
      ))}
      {W > 0 && (
        <svg
          className="mdp-chk-svg"
          width={W}
          height={H + AXIS_H}
          style={{ left: GUTTER }}
          role="img"
          aria-label={ariaLabel}
          onPointerMove={(e) => setHover(pick(e.clientX))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => { const i = pick(e.clientX); if (i != null) onSelect(i); }}
        >
          {selected != null && selected < n && (
            <rect className="mdp-chk-sel" x={xOf(selected) - band / 2} y={0} width={band} height={H + 18} />
          )}
          {rows.map((row, r) => (
            <g key={row.key}>
              {[100, 50, 0].map((v) => (
                <line key={v} className={v === 0 ? 'mdp-chk-base' : 'mdp-chk-grid'} x1={LEFT_IN - 4} x2={W - RIGHT_IN + 2} y1={yOf(r, v)} y2={yOf(r, v)} />
              ))}
              {[100, 50, 0].map((v) => (
                <text key={`t${v}`} className="mdp-chk-ytick" x={LEFT_IN - 7} y={yOf(r, v) + 3}>{v}</text>
              ))}
              {paths[r].ref && <path className="mdp-chk-ref" d={paths[r].ref} />}
              {row.cells.map((c, i) => (short(c) ? (
                <line key={`d${i}`} className="mdp-chk-drop" x1={xOf(i)} x2={xOf(i)} y1={yOf(r, c.target as number)} y2={yOf(r, c.value as number)} />
              ) : null))}
              {paths[r].line && <path className="mdp-chk-line" d={paths[r].line} />}
              {row.cells.map((c, i) => {
                if (!c.planned || c.value == null) return null;
                const x = xOf(i);
                const y = yOf(r, c.value);
                return short(c)
                  ? <path key={`m${i}`} className={`mdp-chk-mark-short${c.carried ? ' carried' : ''}`} d={`M${x - 5.5},${y - 4}H${x + 5.5}L${x},${y + 5.5}Z`} />
                  : <circle key={`m${i}`} className={`mdp-chk-mark${c.carried ? ' carried' : ''}`} cx={x} cy={y} r={4} />;
              })}
            </g>
          ))}
          {hover != null && hover < n && <line className="mdp-chk-cross" x1={xOf(hover)} x2={xOf(hover)} y1={0} y2={H} />}
          {xs.map((x, i) => ((i % every === 0 || i === selected || i === n - 1) ? (
            <g key={`x${i}`}>
              <text className={`mdp-chk-xtick${i === selected ? ' on' : ''}${x.now == null ? ' gone' : ''}`} x={xOf(i)} y={H + 13}>{x.label}</text>
              {x.changed && x.now != null && <text className="mdp-chk-xchanged" x={xOf(i)} y={H + 25}>✎</text>}
            </g>
          ) : null))}
        </svg>
      )}
      {tip}
    </div>
  );
};

/** The same numbers as a table: one row per slide, one column per strip. */
export const CheckTable: React.FC<{
  xs: ChartX[];
  rows: ChartRow[];
  selected: number | null;
  onSelect: (i: number) => void;
}> = ({ xs, rows, selected, onSelect }) => { useLang(); return (
  <div className="mdp-chk-table-wrap">
    <table className="mdp-chk-table">
      <thead>
        <tr>
          <th className="mdp-chk-th-slide">{t('Page')}</th>
          {rows.map((row) => <th key={row.key} title={row.name}><div className="mdp-chk-th">{row.label}</div></th>)}
        </tr>
      </thead>
      <tbody>
        {xs.map((x, i) => (
          <tr key={x.slide} className={i === selected ? 'on' : ''} onClick={() => onSelect(i)}>
            <td className="mdp-chk-td-slide">
              <span className={`mdp-chk-td-page${x.now == null ? ' gone' : ''}`}>{x.label === 'C' ? t('Cover') : `p.${x.label}`}</span>
              <span className="mdp-chk-td-heading">{x.heading}</span>
              {x.changed && x.now != null && <span className="mdp-chk-td-changed" title={t('Changed since the check')}>✎</span>}
            </td>
            {rows.map((row) => {
              const c = row.cells[i];
              if (!c || !c.planned) return <td key={row.key} className="mdp-chk-td-off">·</td>;
              return (
                <td key={row.key} className={short(c) ? 'short' : ''}>
                  <span className="mdp-chk-td-val">{c.value == null ? '—' : c.value}</span>
                  {c.target != null && <span className="mdp-chk-td-of"> / {c.target}</span>}
                  {short(c) && <span className="mdp-chk-short-mark" aria-label={t('below the target')}> ▼</span>}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
); };

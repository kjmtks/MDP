import React, { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, FormControlLabel, IconButton, MenuItem, Popover, TextField, Tooltip } from '@mui/material';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import { usePreview } from '../../../pages/EditorPage/dock/DockContext';
import { showAiPanel } from '../../../pages/EditorPage/dock/dockShared';
import { apiClient } from '../../../api/apiClient';
import { reportError } from '../../../components/error/errorReporter';
import { RichText } from '../../review/RichText';
import { PersonaAvatar } from '../personas/PersonaAvatar';
import { usePersonaList } from '../personas/usePersonas';
import type { Persona, PersonaList, PlanView } from '../personas/personaTypes';
import { SlidePicture } from '../story/SlidePicture';
import { storyFieldSx, storyMenuPaper, storySelectSx } from '../story/storyStyles';
import { requestAiJob, langOf } from '../jobs/aiJobRequest';
import { JOB_KIND_MINUTES } from '../jobs/jobTypes';
import { CheckChart, CheckTable, type ChartRow, type ChartX } from './CheckChart';
import { useChecks } from './useChecks';
import { briefingKey, remarkKind, type CheckDrift, type CheckKind, type CheckRecord, type CheckRunSummary, type CheckRunView, type Remark } from './checkTypes';
import './checks.css';
import { N_, t, tRich, translate, useLang } from '../../../i18n';

// The Checks panel (2026-12-17, the author: each audience persona's satisfaction a slide
// is expected to EXCEED — a low one on purpose for someone who may listen but is not the
// one the slide is for —, what an AI predicts each persona feels, and their opinion as a
// short line they say; and the presenter: can they give it comfortably, does it fit
// their skill — 「未知の技術に関するプレゼンを行う場合，発表者自身もよくわかっていないのだ」).
// The data: app/personaChecks.cjs (`<deck>.ai.json`), written by an AI through
// start_persona_check / record_persona_check; a check is started here as an AI job.

const READY = 60; // mastery below this = a slide to prepare (personaChecks' lowMastery)
const lc = (s: string) => s.toLowerCase();
const pct = (x: number | undefined | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const BY: Record<string, string> = { 'claude-p': 'claude -p', 'ai-client': N_('AI client'), ai: 'AI' };
const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const store = {
  get: (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const NEUTRAL = '#8a8f98';

function findPersona(list: Persona[] | undefined, name: string): Persona | null {
  return (list || []).find((p) => lc(p.name) === lc(name)) || null;
}
function personaLike(list: Persona[] | undefined, name: string): { name: string; title: string; color: string; iconPath?: string | null } {
  const p = findPersona(list, name);
  return p ? { name: p.name, title: p.title || p.name, color: p.color, iconPath: p.iconPath || null } : { name, title: name, color: NEUTRAL };
}
/** The folder's order (primary first), then names the folder lacks. */
function orderNames(names: string[], list: Persona[] | undefined): string[] {
  const idx = (n: string) => { const i = (list || []).findIndex((p) => lc(p.name) === lc(n)); return i < 0 ? 1e6 : i; };
  return [...names].sort((a, b) => idx(a) - idx(b));
}
const range = (vals: (number | null)[]) => {
  const v = vals.filter((x): x is number => x != null);
  if (!v.length) return '';
  const lo = Math.min(...v); const hi = Math.max(...v);
  return lo === hi ? String(lo) : `${lo}–${hi}`;
};

interface Model { xs: ChartX[]; rows: ChartRow[] }

function xsOf(run: CheckRunView): ChartX[] {
  const loc = new Map(run.located.map((l) => [l.slide, l]));
  return run.targets.map((t) => ({
    slide: t.slide,
    label: t.cover ? 'C' : t.page != null ? String(t.page) : `#${t.slide}`,
    heading: t.heading,
    now: loc.has(t.slide) ? loc.get(t.slide)!.now : t.slide,
    changed: !!loc.get(t.slide)?.changed,
  }));
}
const recsOf = (run: CheckRunView, name: string) => new Map((run.personas[name]?.slides || []).filter((s) => !s.unplanned).map((s) => [s.slide, s]));

function audienceModel(run: CheckRunView, list: Persona[] | undefined): Model {
  const xs = xsOf(run);
  const rows = orderNames(Object.keys(run.personas), list).map((name): ChartRow => {
    const recs = recsOf(run, name);
    const cells = run.targets.map((t) => {
      const a = (t.audience || []).find((x) => lc(x.name) === lc(name));
      const r = recs.get(t.slide);
      return { planned: !!a, target: a ? a.target : null, value: a && r && r.predicted != null ? r.predicted : null, carried: !!r?.carried };
    });
    const pm = run.metrics.perPersona[name];
    const who = personaLike(list, name);
    const read = cells.filter((c) => c.planned && c.value != null).length;
    const planned = cells.filter((c) => c.planned).length;
    const sub = pm?.status !== 'done' && read < planned
      ? t('reading… {read} of {planned}', { read, planned })
      : t('{met} of {cells} above target {range}', { met: pm?.met ?? 0, cells: pm?.cells ?? 0, range: range(cells.filter((c) => c.planned).map((c) => c.target)) });
    return {
      key: name, name: who.title, color: who.color, refName: 'target', sub, cells,
      label: <><PersonaAvatar persona={who} size={18} /><span className="mdp-chk-name">{who.title}</span></>,
    };
  });
  return { xs, rows };
}

function presenterModel(run: CheckRunView, list: Persona[] | undefined): Model {
  const xs = xsOf(run);
  const rows: ChartRow[] = [];
  for (const name of orderNames(Object.keys(run.personas), list)) {
    const recs = recsOf(run, name);
    const who = personaLike(list, name);
    const mine = run.targets.map((t) => (t.presenter && lc(t.presenter.name) === lc(name) ? t.presenter : null));
    const comfort = run.targets.map((t, i) => {
      const r = recs.get(t.slide);
      return { planned: !!mine[i], target: mine[i] ? mine[i]!.target : null, value: mine[i] && r && r.comfort != null ? r.comfort : null, carried: !!r?.carried };
    });
    const mastery = run.targets.map((t, i) => {
      const r = recs.get(t.slide);
      return { planned: !!mine[i], target: mine[i] ? READY : null, value: mine[i] && r && r.mastery != null ? r.mastery : null, carried: !!r?.carried };
    });
    const several = Object.keys(run.personas).length > 1;
    const met = comfort.filter((c) => c.value != null && c.target != null && c.value >= c.target).length;
    const read = comfort.filter((c) => c.value != null).length;
    const low = mastery.filter((c) => c.value != null && c.value < READY).length;
    rows.push({
      key: `${name}|comfort`, name: several ? t('{title}: comfort', { title: who.title }) : t('Comfort'), color: who.color, refName: 'target', cells: comfort,
      sub: t('{met} of {read} reach target {range}', { met, read, range: range(comfort.filter((c) => c.planned).map((c) => c.target)) }),
      label: <><PersonaAvatar persona={who} size={18} /><span className="mdp-chk-name">{several ? t('{title} · comfort', { title: who.title }) : t('Comfort')}</span></>,
    });
    rows.push({
      key: `${name}|mastery`, name: several ? t('{title}: mastery', { title: who.title }) : t('Mastery'), color: who.color, refName: 'ready', cells: mastery,
      sub: low ? t('{low} below ready ({ready})', { low, ready: READY }) : t('all ready (≥ {ready})', { ready: READY }),
      label: <><PersonaAvatar persona={who} size={18} /><span className="mdp-chk-name">{several ? t('{title} · mastery', { title: who.title }) : t('Mastery')}</span></>,
    });
  }
  return { xs, rows };
}

/** How far the control slides of an only-changed check moved although they had not
 *  changed: a difference between two checks smaller than this is chance. */
const DriftKpi: React.FC<{ drift: CheckDrift }> = ({ drift }) => {
  useLang();
  const tip = drift.items.map((x) => t('p.{slide} {name}: {before} → {after}', { slide: x.slide, name: x.name, before: x.before, after: x.after })).join('\n');
  return (
    <Tooltip title={<span style={{ whiteSpace: 'pre-line' }}>{`${t('Unchanged slides read again: a difference between two checks smaller than this is chance.')}\n${tip}`}</span>}>
      <div data-kpi="drift"><Kpi label={t('Drift on unchanged slides')} value={drift.mean != null ? `± ${drift.mean}` : '—'} note={drift.max != null ? t('max {max}', { max: drift.max }) : undefined} /></div>
    </Tooltip>
  );
};

const Kpi: React.FC<{ label: string; value: string; note?: string; tone?: 'bad' | 'ok' }> = ({ label, value, note, tone }) => (
  <div className={`mdp-chk-kpi${tone ? ` ${tone}` : ''}`}>
    <div className="mdp-chk-kpi-label">{label}</div>
    <div className="mdp-chk-kpi-value">{value}{note && <span className="mdp-chk-kpi-note">{note}</span>}</div>
  </div>
);

/** The Checks panel's content. `max` = the panel's maximize switch. */
export const ChecksSection: React.FC<{ max?: { on: boolean; toggle: () => void }; show?: Record<string, unknown> | null }> = ({ max, show }) => {
  const lang = useLang();
  const p = usePreview();
  const ai = p.aiSupport;
  const deck = ai?.deckPath || null;
  const chain = useMemo(() => ai?.scopeDirs || [], [ai?.scopeDirs]);
  const personas = usePersonaList(chain, deck, ai?.deckText).list;
  const [kind, setKindState] = useState<CheckKind>(() => (store.get('mdp.checks.kind', 'audience') === 'presenter' ? 'presenter' : 'audience'));
  const [view, setViewState] = useState<'chart' | 'table'>(() => (store.get('mdp.checks.view', 'chart') === 'table' ? 'table' : 'chart'));
  const [runId, setRunId] = useState<string | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [start, setStart] = useState<{ el: HTMLElement; onlyChanged: boolean } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ck = useChecks(deck, ai?.deckText, p.slides, runId);

  // a new deck: the newest checks; the preview moved: follow it
  const [seenDeck, setSeenDeck] = useState(deck);
  if (seenDeck !== deck) { setSeenDeck(deck); setRunId(null); setSel(null); }
  const current = (p.currentSlideIndex ?? -1) + 1;
  const [seenCurrent, setSeenCurrent] = useState(current);
  if (seenCurrent !== current) { setSeenCurrent(current); setSel(null); }

  const setKind = (k: CheckKind) => { setKindState(k); store.set('mdp.checks.kind', k); setRunId(null); setSel(null); setConfirmDelete(false); };
  // told by showAiPanel('checks', {kind, run}) — a remark's pin on the preview: that check
  const [seenShow, setSeenShow] = useState(show);
  if (show !== seenShow) {
    setSeenShow(show);
    if (show && (show.kind === 'audience' || show.kind === 'presenter')) { setKindState(show.kind); store.set('mdp.checks.kind', show.kind); setSel(null); setConfirmDelete(false); }
    if (show && typeof show.run === 'string') setRunId(show.run);
  }
  const setView = (v: 'chart' | 'table') => { setViewState(v); store.set('mdp.checks.view', v); };

  const list = ck.list;
  const runs: CheckRunSummary[] = list ? list.runs[kind] : [];
  const latest = list ? list.latest[kind] : null;
  const run: CheckRunView | null = runId && ck.run && ck.run.id === runId && ck.run.kind === kind ? ck.run : latest;
  // the rows hold translated words: made again when the language changes
  const model = useMemo<Model | null>(() => (!run || !lang ? null : run.kind === 'audience' ? audienceModel(run, personas?.audience) : presenterModel(run, personas?.presenter)), [run, personas, lang]);

  // the selected slide: the one picked, else the preview's, else the first that falls short
  const selIndex = useMemo(() => {
    if (!model || !model.xs.length) return null;
    if (sel != null && sel < model.xs.length) return sel;
    const here = model.xs.findIndex((x) => x.now === current);
    if (here >= 0) return here;
    const firstShort = run ? run.metrics.perSlide.findIndex((s) => s.short.length) : -1;
    return firstShort >= 0 ? firstShort : 0;
  }, [model, sel, current, run]);
  const pick = (i: number) => {
    setSel(i);
    const x = model?.xs[i];
    if (x && x.now) { setSeenCurrent(x.now); p.gotoSlide?.(x.now - 1); }
  };

  if (!deck) return <div className="mdp-chk-empty">{tRich('Preview a deck (<0>*.slide.md</0>) to check it with its personas.', { 0: <code /> })}</div>;
  if (ck.error) return <div className="mdp-chk-empty"><div className="mdp-ai-hint" style={{ color: 'var(--app-danger)' }}>{ck.error}</div></div>;
  const name = deck.split('/').pop() || deck;

  const bar = (
    <div className="mdp-chk-bar">
      <div className="mdp-chk-seg" role="group" aria-label={t('Check')}>
        <button type="button" className={kind === 'audience' ? 'on' : ''} onClick={() => setKind('audience')} aria-pressed={kind === 'audience'} data-kind="audience">{t('Audience')}</button>
        <button type="button" className={kind === 'presenter' ? 'on' : ''} onClick={() => setKind('presenter')} aria-pressed={kind === 'presenter'} data-kind="presenter">{t('Presenter')}</button>
      </div>
      {runs.length > 0 && (
        <TextField
          select size="small" value={run?.id || ''} onChange={(e) => { setRunId(e.target.value === latest?.id ? null : e.target.value); setSel(null); setConfirmDelete(false); }}
          sx={{ ...storyFieldSx, minWidth: 180, '& .MuiSelect-select': { py: '3px !important', fontSize: 12 } }}
          SelectProps={{ MenuProps: { slotProps: { paper: storyMenuPaper } }, sx: storySelectSx }}
          inputProps={{ 'aria-label': t('Which check') }}
        >
          {runs.map((r) => (
            <MenuItem key={r.id} value={r.id} dense sx={{ fontSize: 12 }}>
              {[
                when(r.at),
                BY[r.by] ? t(BY[r.by]) : r.by,
                r.onlyChanged ? t('changed slides') : '',
                r.status === 'running' ? t('recording…') : (kind === 'audience' ? t('{pct} above', { pct: pct(r.metrics.metShare) }) : t('comfort {pct}', { pct: pct(r.metrics.metShare) })),
              ].filter(Boolean).join(' · ')}
            </MenuItem>
          ))}
        </TextField>
      )}
      {run && <span className={`mdp-chk-state ${run.status}`}>{run.status === 'running' ? t('recording…') : t('done')}</span>}
      {run?.stale && <span className="mdp-chk-stale" title={t('The deck changed after this check')}>{t('✎ deck changed since')}</span>}
      <div style={{ flex: 1 }} />
      {model && (
        <div className="mdp-chk-seg" role="group" aria-label={t('View')}>
          <button type="button" className={view === 'chart' ? 'on' : ''} onClick={() => setView('chart')} aria-pressed={view === 'chart'}>{t('Chart')}</button>
          <button type="button" className={view === 'table' ? 'on' : ''} onClick={() => setView('table')} aria-pressed={view === 'table'}>{t('Table')}</button>
        </div>
      )}
      <Button size="small" variant="outlined" startIcon={<PlayArrowOutlinedIcon sx={{ fontSize: 16 }} />} sx={{ textTransform: 'none', py: 0, fontSize: 12 }}
        onClick={(e) => setStart({ el: e.currentTarget, onlyChanged: false })} data-act="start">
        {kind === 'audience' ? t('Check with the audience…') : t('Check with the presenter…')}
      </Button>
      {run && (
        confirmDelete
          ? <span className="mdp-chk-confirm">{t('Delete this check?')} <button type="button" className="mdp-ai-link" onClick={() => { setConfirmDelete(false); void ck.removeRun(run.id).then(() => setRunId(null), (e) => reportError(t('Could not delete the check.'), { detail: e })); }} data-act="delete-yes">{t('Delete')}</button> <button type="button" className="mdp-ai-link" onClick={() => setConfirmDelete(false)}>{t('Keep')}</button></span>
          : <Tooltip title={t('Delete this check (its results)')}><IconButton size="small" onClick={() => setConfirmDelete(true)} aria-label={t('Delete this check')} data-act="delete"><DeleteOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
      )}
      {max && (
        <Tooltip title={max.on ? t('Back to the dock') : t('Maximize the Checks panel')}>
          <IconButton size="small" onClick={max.toggle} aria-label={max.on ? t('Back to the dock') : t('Maximize')} data-act="max">
            {max.on ? <CloseFullscreenIcon sx={{ fontSize: 16 }} /> : <OpenInFullIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
      )}
    </div>
  );

  const popover = start && (
    <StartCheck files={personas}
      anchor={start.el} kind={kind} deck={deck} chain={chain} deckText={ai?.deckText}
      previous={latest} onlyChanged={start.onlyChanged} onClose={() => setStart(null)}
    />
  );

  if (!list) return <div className="mdp-chk">{bar}<div className="mdp-chk-empty mdp-ai-muted">{t('Reading the checks…')}</div></div>;
  if (list.problem) {
    return <div className="mdp-chk">{bar}<div className="mdp-chk-empty"><div className="mdp-ai-hint" style={{ color: 'var(--app-danger)' }}>{list.problem}</div></div></div>;
  }
  if (!run || !model) {
    return (
      <div className="mdp-chk">
        {bar}
        {popover}
        <div className="mdp-chk-empty" data-empty="1">
          <h4>{kind === 'audience' ? t('No audience check yet') : t('No presenter check yet')}</h4>
          {kind === 'audience'
            ? <div>{tRich('Each audience persona reads <0>{name}</0> one slide at a time, as they would in the room, and says how satisfied they are — in one short line, with the details kept. Each slide should <1>exceed</1> the satisfaction its plan sets for that persona; a low target is fine for someone who may listen but is not the one the slide is for.', { 0: <b />, 1: <b /> }, { name })}</div>
            : <div>{tRich('The presenter persona reads <0>{name}</0> with its script, as the one who gives it: whether each slide can be given comfortably, whether they could answer questions on it — and a briefing: what to understand first, the likely questions with answers, the lines hard to say.', { 0: <b /> }, { name })}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <Button size="small" variant="contained" disableElevation sx={{ textTransform: 'none' }} onClick={(e) => setStart({ el: e.currentTarget, onlyChanged: false })} data-act="start-empty">
              {kind === 'audience' ? t('Check with the audience personas…') : t('Check with the presenter…')}
            </Button>
            <Button size="small" variant="outlined" sx={{ textTransform: 'none' }} onClick={() => showAiPanel('slidePlan')}>{t('Plan the pages (who, which target)')}</Button>
          </div>
          <div className="mdp-ai-hint" style={{ marginTop: 10 }}>{tRich('It runs as an AI job (claude -p here, or your AI client over MCP) and writes into <0>{aiPath}</0> beside the deck. The deck itself is not changed.', { 0: <code /> }, { aiPath: list.aiPath })}</div>
        </div>
      </div>
    );
  }

  const m = run.metrics;
  const total = Object.keys(run.personas).length;
  const doneN = Object.values(run.personas).filter((x) => x.status === 'done').length;
  const changedNow = run.located.filter((l) => l.changed).length;
  const x = selIndex != null ? model.xs[selIndex] : null;
  const ariaLabel = kind === 'audience'
    ? t('Predicted satisfaction per slide for {names}, against each target', { names: model.rows.map((r) => r.name).join(', ') })
    : t('Comfort and mastery per slide, against the targets');

  return (
    <div className="mdp-chk" data-run={run.id}>
      {bar}
      {popover}
      <div className="mdp-chk-scroll">
        <div className="mdp-chk-kpis">
          {kind === 'audience' ? (
            <>
              <Kpi label={t('Above target (slide × persona)')} value={m.cells ? t('{met} of {cells}', { met: m.met, cells: m.cells }) : '—'} note={m.cells ? pct(m.metShare) : undefined} tone={m.cells ? (m.metShare != null && m.metShare >= 0.8 ? 'ok' : 'bad') : undefined} />
              <Kpi label={t('Weighted by target')} value={pct(m.weightedMet)} />
              <Kpi label={t('Mean shortfall')} value={m.cells ? String(m.meanShortfall ?? 0) : '—'} note={m.cells ? t('points') : undefined} />
              <Kpi label={t('Personas')} value={t('{doneN} of {total}', { doneN, total })} note={run.status === 'running' ? t('reading…') : t('done')} />
              {m.drift && m.drift.cells > 0 && <DriftKpi drift={m.drift} />}
            </>
          ) : (
            <>
              <Kpi label={t('Comfortable (≥ target)')} value={m.cells ? t('{met} of {cells}', { met: m.met, cells: m.cells }) : '—'} note={m.cells ? pct(m.metShare) : undefined} tone={m.cells ? (m.metShare != null && m.metShare >= 0.8 ? 'ok' : 'bad') : undefined} />
              <Kpi label={t('Mean mastery')} value={m.mastery == null ? '—' : String(Math.round(m.mastery))} note={m.lowMastery?.length ? t('{length} below {READY}', { length: m.lowMastery.length, READY }) : undefined} />
              <Kpi label={t('Briefing understood')} value={m.briefing ? t('{understood} of {items}', { understood: m.briefing.understood, items: m.briefing.items }) : '—'} note={m.briefing?.progress != null ? pct(m.briefing.progress) : undefined} />
              <Kpi label={t('Preparation')} value={m.prepMinutes != null ? `≈ ${m.prepMinutes}` : '—'} note={m.prepMinutes != null ? t('min') : undefined} />
              {m.drift && m.drift.cells > 0 && <DriftKpi drift={m.drift} />}
            </>
          )}
        </div>
        {run.stale && changedNow > 0 && (
          <div className="mdp-chk-banner">
            <span>{changedNow === 1 ? (run.located.some((l) => l.now == null) ? t('✎ {changedNow} slide changed after this check (some were removed).', { changedNow }) : t('✎ {changedNow} slide changed after this check.', { changedNow })) : (run.located.some((l) => l.now == null) ? t('✎ {changedNow} slides changed after this check (some were removed).', { changedNow }) : t('✎ {changedNow} slides changed after this check.', { changedNow }))}</span>
            <button type="button" className="mdp-ai-link" onClick={(e) => setStart({ el: e.currentTarget, onlyChanged: true })} data-act="recheck">{t('Check the changed slides again…')}</button>
          </div>
        )}
        {view === 'chart'
          ? <CheckChart xs={model.xs} rows={model.rows} selected={selIndex} onSelect={pick} ariaLabel={ariaLabel} />
          : <CheckTable xs={model.xs} rows={model.rows} selected={selIndex} onSelect={pick} />}
        <div className="mdp-chk-legend" aria-hidden="true">
          <span><svg width="22" height="8"><line x1="1" x2="21" y1="4" y2="4" className="mdp-chk-ref" /></svg>{kind === 'audience' ? t('target (to exceed)') : t('target · ready = {READY}', { READY })}</span>
          <span>{tRich('<0>▼</0> below it', { 0: <span className="mdp-chk-short-mark" /> })}</span>
          <span>{tRich('<0>✎</0> changed since the check', { 0: <span className="mdp-chk-xchanged-key" /> })}</span>
        </div>
        {x && (
          <div className="mdp-chk-detail" data-slide={x.slide}>
            <div className="mdp-chk-detail-pic">
              {x.now != null && <SlidePicture slide={x.now} width={232} />}
              <div className="mdp-chk-detail-cap">
                <b>{x.label === 'C' ? t('Cover') : `p.${x.label}`}</b> {x.heading}
                {x.now == null && <div className="mdp-ai-hint">{t('removed since the check')}</div>}
                {x.changed && x.now != null && <div className="mdp-ai-hint">{t('✎ changed since the check')}</div>}
              </div>
            </div>
            <div className="mdp-chk-detail-body">
              {kind === 'audience'
                ? <AudienceBubbles run={run} slide={x.slide} list={personas?.audience} />
                : <PresenterSlide run={run} slide={x.slide} list={personas?.presenter} onTick={ck.setUnderstood} />}
            </div>
          </div>
        )}
        {kind === 'audience'
          ? <AudienceOverall run={run} list={personas?.audience} />
          : <Briefing run={run} model={model} onTick={ck.setUnderstood} onPick={pick} />}
      </div>
    </div>
  );
};

/** What a persona said AT places of the slide (pinned there on the preview). */
const RemarkList: React.FC<{ check: CheckKind; remarks?: Remark[] }> = ({ check, remarks }) => {
  useLang();
  return remarks?.length ? (
    <ul className="mdp-chk-remarks">
      {remarks.map((r, i) => {
        const k = remarkKind(check, r.kind);
        return (
          <li key={i} data-remark-kind={r.kind} title={t(k.label)}>
            <span className={`mdp-chk-remark-sign k-${r.kind}`} aria-label={t(k.label)}>{k.glyph}</span>
            <span className="mdp-chk-remark-text"><RichText text={r.line} />{r.quote && <span className="mdp-chk-remark-quote"> 「{r.quote}」</span>}</span>
          </li>
        );
      })}
    </ul>
  ) : null;
};

/** What each persona said of one slide: their line, as a speech bubble. */
const AudienceBubbles: React.FC<{ run: CheckRunView; slide: number; list: Persona[] | undefined }> = ({ run, slide, list }) => {
  const t = run.targets.find((x) => x.slide === slide);
  if (!t) return null;
  const names = orderNames((t.audience || []).map((a) => a.name), list);
  return (
    <div className="mdp-chk-bubbles">
      {names.map((n) => {
        const key = Object.keys(run.personas).find((k) => lc(k) === lc(n)) || n;
        const rec = recsOf(run, key).get(slide);
        const target = (t.audience || []).find((a) => lc(a.name) === lc(n))?.target ?? null;
        return <Bubble key={n} who={personaLike(list, n)} rec={rec || null} target={target} status={run.personas[key]?.status} />;
      })}
    </div>
  );
};

const Bubble: React.FC<{ who: ReturnType<typeof personaLike>; rec: CheckRecord | null; target: number | null; status?: string }> = ({ who, rec, target, status }) => {
  useLang();
  const value = rec?.predicted ?? null;
  const short = value != null && target != null && value < target;
  return (
    <div className={`mdp-chk-bubble${short ? ' short' : ''}`} data-persona={who.name}>
      <PersonaAvatar persona={who} size={32} ring={short ? 'var(--app-danger)' : undefined} />
      <div className="mdp-chk-bubble-main">
        <div className="mdp-chk-bubble-head">
          <span className="mdp-chk-bubble-name">{who.title}</span>
          {value != null
            ? <><span className="mdp-chk-val">{value}</span>{target != null && <span className="mdp-chk-of">/ {target}</span>}</>
            : <span className="mdp-ai-hint">{status === 'done' ? t('no record') : t('not read yet')}</span>}
          {short && <span className="mdp-chk-shortfall">{tRich('<0>▼</0> {n} below', { 0: <span className="mdp-chk-short-mark" /> }, { n: (target as number) - (value as number) })}</span>}
          {rec?.carried && <span className="mdp-ai-chip" title={t('The slide did not change: the earlier check\'s record')}>{t('as last time')}</span>}
        </div>
        {rec && <div className="mdp-chk-say" lang={/[぀-ヿ一-鿿]/.test(rec.line) ? 'ja' : undefined}>{rec.line}</div>}
        <RemarkList check="audience" remarks={rec?.remarks} />
        {rec?.tags?.length ? <div className="mdp-chk-tags">{rec.tags.map((g) => <span key={g} className="mdp-ai-chip">{g}</span>)}</div> : null}
        {(rec?.opinion || rec?.suggestion) && (
          <details className="mdp-chk-more">
            <summary>{t('Details')}</summary>
            {rec.opinion && <div className="mdp-chk-more-block"><RichText text={rec.opinion} block /></div>}
            {rec.suggestion && <div className="mdp-chk-more-block"><div className="mdp-chk-more-label">{t('Suggestion')}</div><RichText text={rec.suggestion} block /></div>}
          </details>
        )}
      </div>
    </div>
  );
};

const AudienceOverall: React.FC<{ run: CheckRunView; list: Persona[] | undefined }> = ({ run, list }) => {
  useLang();
  const names = orderNames(Object.keys(run.personas), list).filter((n) => run.personas[n].overall);
  if (!names.length) return null;
  return (
    <div className="mdp-chk-section">
      <div className="mdp-chk-section-title">{t('The whole deck')}</div>
      <div className="mdp-chk-bubbles">
        {names.map((n) => {
          const o = run.personas[n].overall!;
          const who = personaLike(list, n);
          const pm = run.metrics.perPersona[n];
          return (
            <div className="mdp-chk-bubble" key={n} data-overall={n}>
              <PersonaAvatar persona={who} size={32} />
              <div className="mdp-chk-bubble-main">
                <div className="mdp-chk-bubble-head">
                  <span className="mdp-chk-bubble-name">{who.title}</span>
                  {o.predicted != null && (
                    <span className="mdp-chk-overall" data-overall-value={o.predicted}
                      title={t('Satisfaction with the talk as a whole: the picture it left in their head and how clear and considerate its slides were, judged at the end on its own scale; not the mean of the slides.')}>
                      <span className="mdp-ai-hint">{t('Overall')}</span>
                      <span className="mdp-chk-val">{o.predicted}</span>
                    </span>
                  )}
                  {pm?.cells ? <span className="mdp-ai-hint">{t('{met} of {cells} slides above target', { met: pm.met, cells: pm.cells })}</span> : null}
                </div>
                <div className="mdp-chk-say">{o.line}</div>
                {o.retelling && (
                  <details className="mdp-chk-more">
                    <summary>{t('What they took home')}</summary>
                    <div className="mdp-chk-more-block"><RichText text={o.retelling} block /></div>
                  </details>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

type Tick = (run: string, key: string, value: boolean) => Promise<unknown>;

/** The presenter on one slide: their line, comfort and mastery, and what to prepare. */
const PresenterSlide: React.FC<{ run: CheckRunView; slide: number; list: Persona[] | undefined; onTick: Tick }> = ({ run, slide, list, onTick }) => {
  useLang();
  const t = run.targets.find((x) => x.slide === slide);
  if (!t || !t.presenter) return <div className="mdp-ai-hint">{translate('No presenter on this slide.')}</div>;
  const key = Object.keys(run.personas).find((k) => lc(k) === lc(t.presenter!.name)) || t.presenter.name;
  const rec = recsOf(run, key).get(slide) || null;
  const who = personaLike(list, key);
  const short = rec?.comfort != null && rec.comfort < t.presenter.target;
  const low = rec?.mastery != null && rec.mastery < READY;
  return (
    <div className="mdp-chk-bubbles">
      <div className={`mdp-chk-bubble${short || low ? ' short' : ''}`} data-persona={who.name}>
        <PersonaAvatar persona={who} size={32} ring={short || low ? 'var(--app-danger)' : undefined} />
        <div className="mdp-chk-bubble-main">
          <div className="mdp-chk-bubble-head">
            <span className="mdp-chk-bubble-name">{who.title}</span>
            {rec ? (
              <>
                <span className="mdp-ai-hint">{translate('comfort')}</span><span className="mdp-chk-val">{rec.comfort}</span><span className="mdp-chk-of">/ {t.presenter.target}</span>{short && <span className="mdp-chk-short-mark">▼</span>}
                <span className="mdp-ai-hint" style={{ marginLeft: 6 }}>{translate('mastery')}</span><span className="mdp-chk-val">{rec.mastery}</span>{low && <span className="mdp-chk-short-mark">▼</span>}
              </>
            ) : <span className="mdp-ai-hint">{run.personas[key]?.status === 'done' ? translate('no record') : translate('not read yet')}</span>}
            {rec?.carried && <span className="mdp-ai-chip">{translate('as last time')}</span>}
          </div>
          {rec && <div className="mdp-chk-say">{rec.line}</div>}
          <RemarkList check="presenter" remarks={rec?.remarks} />
          {rec?.note && <div className="mdp-chk-more-block"><RichText text={rec.note} block /></div>}
        </div>
      </div>
      {rec && <BriefingItems run={run} persona={key} rec={rec} onTick={onTick} />}
    </div>
  );
};

/** One slide's briefing: to understand, likely questions, lines hard to say. */
const BriefingItems: React.FC<{ run: CheckRunView; persona: string; rec: CheckRecord; onTick: Tick; leftOnly?: boolean }> = ({ run, persona, rec, onTick, leftOnly }) => {
  useLang();
  const done = (k: string) => !!run.understood?.[k];
  const tick = (k: string, v: boolean) => { void onTick(run.id, k, v).catch((e) => reportError(t('Could not save that.'), { detail: e })); };
  const learn = (rec.toLearn || []).map((it, i) => ({ it, k: briefingKey(persona, rec.slide, 'learn', i) })).filter((x) => !leftOnly || !done(x.k));
  const qs = (rec.questions || []).map((it, i) => ({ it, k: briefingKey(persona, rec.slide, 'q', i) })).filter((x) => !leftOnly || !done(x.k));
  const fit = leftOnly ? [] : rec.scriptFit || [];
  if (!learn.length && !qs.length && !fit.length) return null;
  return (
    <div className="mdp-chk-brief">
      {learn.length > 0 && <div className="mdp-chk-more-label">{t('To understand first')}</div>}
      {learn.map(({ it, k }) => (
        <label className={`mdp-chk-item${done(k) ? ' done' : ''}`} key={k} data-item={k}>
          <Checkbox size="small" checked={done(k)} onChange={(e) => tick(k, e.target.checked)} sx={{ p: 0.25, color: 'var(--app-text-muted)' }} />
          <div>
            <div className="mdp-chk-item-title">{it.topic}</div>
            {it.explain && <RichText text={it.explain} block />}
            {it.source && <div className="mdp-ai-hint">{t('Source: {source}', { source: it.source })}</div>}
          </div>
        </label>
      ))}
      {qs.length > 0 && <div className="mdp-chk-more-label">{t('Likely questions')}</div>}
      {qs.map(({ it, k }) => (
        <label className={`mdp-chk-item${done(k) ? ' done' : ''}`} key={k} data-item={k}>
          <Checkbox size="small" checked={done(k)} onChange={(e) => tick(k, e.target.checked)} sx={{ p: 0.25, color: 'var(--app-text-muted)' }} />
          <div>
            <div className="mdp-chk-item-title">Q. {it.q}</div>
            {it.a && <div className="mdp-chk-answer"><RichText text={it.a} block /></div>}
          </div>
        </label>
      ))}
      {fit.length > 0 && <div className="mdp-chk-more-label">{t('Lines hard to say')}</div>}
      {fit.map((f, i) => (
        <div className="mdp-chk-fit" key={i}>
          <div className="mdp-chk-fit-line">「{f.line}」</div>
          {f.why && <div className="mdp-ai-hint">{f.why}</div>}
          {f.rewrite && <div className="mdp-chk-fit-new">→ {f.rewrite}</div>}
        </div>
      ))}
    </div>
  );
};

/** The whole briefing, slide by slide, and the presenter's overall line. */
const Briefing: React.FC<{ run: CheckRunView; model: Model; onTick: Tick; onPick: (i: number) => void }> = ({ run, model, onTick, onPick }) => {
  useLang();
  const [leftOnly, setLeftOnly] = useState(() => store.get('mdp.checks.briefingLeft', '0') === '1');
  const names = Object.keys(run.personas);
  const b = run.metrics.briefing;
  const overall = names.map((n) => [n, run.personas[n].overall] as const).filter(([, o]) => !!o);
  return (
    <div className="mdp-chk-section" data-briefing="1">
      <div className="mdp-chk-section-title">
        {t('Briefing — the whole deck')}
        {b && b.items > 0 && <span className="mdp-chk-progress" aria-label={t('{understood} of {items} understood', { understood: b.understood, items: b.items })}><span style={{ width: `${Math.round((b.progress || 0) * 100)}%` }} /></span>}
        {b && b.items > 0 && <span className="mdp-ai-hint">{t('{understood} of {items} understood', { understood: b.understood, items: b.items })}</span>}
        <FormControlLabel
          sx={{ ml: 'auto', mr: 0, '& .MuiFormControlLabel-label': { fontSize: 11.5, color: 'var(--app-text-muted)' } }}
          control={<Checkbox size="small" checked={leftOnly} onChange={(e) => { setLeftOnly(e.target.checked); store.set('mdp.checks.briefingLeft', e.target.checked ? '1' : '0'); }} sx={{ p: 0.25 }} />}
          label={t('Only what is left')}
        />
      </div>
      {overall.map(([n, o]) => (
        <div className="mdp-chk-say mdp-chk-say-overall" key={n}>
          {o!.line}
          {o!.summary && <div className="mdp-chk-more-block"><RichText text={o!.summary} block /></div>}
        </div>
      ))}
      {model.xs.map((x, i) => {
        const items = names.map((n) => {
          const rec = recsOf(run, n).get(x.slide);
          return rec ? <BriefingItems key={n} run={run} persona={n} rec={rec} onTick={onTick} leftOnly={leftOnly} /> : null;
        }).filter(Boolean);
        if (!items.length) return null;
        return (
          <div className="mdp-chk-brief-slide" key={x.slide}>
            <button type="button" className="mdp-ai-link" onClick={() => onPick(i)}>{x.label === 'C' ? t('Cover') : `p.${x.label}`} {x.heading}</button>
            {items}
          </div>
        );
      })}
    </div>
  );
};

/** Start a check: who, which slides, only what changed — then the AI job's confirmation. */
const StartCheck: React.FC<{
  anchor: HTMLElement; kind: CheckKind; deck: string; chain: string[]; deckText?: () => string | null;
  previous: CheckRunView | null; onlyChanged: boolean; onClose: () => void; files?: PersonaList | null;
}> = ({ anchor, kind, deck, chain, deckText, previous, onlyChanged, onClose, files }) => {
  useLang();
  const [controls, setControls] = useState('2');
  const fileOf = (n: string) => (files ? files[kind].find((x) => lc(x.name) === lc(n)) : undefined);
  const [plan, setPlan] = useState<{ names: { name: string; slides: number }[]; error?: string } | null>(null);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [slides, setSlides] = useState('');
  const [changed, setChanged] = useState(onlyChanged && !!previous);
  const chainKey = chain.join('\n');
  useEffect(() => {
    let live = true;
    const text = deckText?.() ?? undefined;
    apiClient.aiCompute<PlanView>({ area: 'plan', op: 'view', deck, text, dirs: chainKey ? chainKey.split('\n') : [] })
      .then((v) => {
        const count = new Map<string, { name: string; slides: number }>();
        for (const s of v.slides) {
          if (s.hidden) continue;
          const ts = kind === 'audience' ? s.audience : s.presenter ? [s.presenter] : [];
          for (const a of ts) { const k = lc(a.name); const c = count.get(k) || { name: a.name, slides: 0 }; c.slides++; count.set(k, c); }
        }
        if (live) setPlan({ names: [...count.values()] });
      })
      .catch((e) => { if (live) setPlan({ names: [], error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [deck, chainKey, deckText, kind]);
  const chosen = picked ?? new Set((plan?.names || []).map((n) => n.name));
  const name = deck.split('/').pop() || deck;
  const go = () => {
    const all = (plan?.names || []).map((n) => n.name);
    const personas = all.filter((n) => chosen.has(n));
    const text = deckText?.() || '';
    const params: Record<string, unknown> = {
      ...(personas.length && personas.length < all.length ? { personas } : {}),
      ...(slides.trim() ? { slides: slides.trim() } : {}),
      ...(changed ? { onlyChanged: true } : {}),
      ...(changed && /^[0-5]$/.test(controls.trim()) ? { controls: Number(controls.trim()) } : {}),
    };
    const who = personas.join(', ');
    // what the confirmation dialog shows (the job itself gets kind, deck and params)
    const scope = slides.trim()
      ? (changed
        ? t('slides {slides}, only the slides changed since the last check (the others keep their results)', { slides: slides.trim() })
        : t('slides {slides}', { slides: slides.trim() }))
      : (changed
        ? t('every slide planned for them, only the slides changed since the last check (the others keep their results)')
        : t('every slide planned for them'));
    requestAiJob(kind === 'audience' ? {
      kind: 'audienceCheck', title: t('Audience check: {name}', { name }), deck, params, minutes: JOB_KIND_MINUTES.audienceCheck, lang: langOf(text || name),
      what: [
        t('Each audience persona — {who} — reads {name} one slide at a time without looking ahead ({scope}), and says how satisfied they are: a number, one short line in their own words, and the details.', { who, name, scope }),
        t('The results appear in the Checks panel as each persona records them. The deck is not changed.'),
      ],
    } : {
      kind: 'presenterCheck', title: t('Presenter check: {name}', { name }), deck, params, minutes: JOB_KIND_MINUTES.presenterCheck, lang: langOf(text || name),
      what: [
        t('{who} reads {name} with its script as the one who gives it ({scope}): how comfortable each slide is, whether they could answer questions on it.', { who, name, scope }),
        t('A briefing for you: what to understand first (with sources), likely questions with answers, lines hard to say. The deck is not changed.'),
      ],
    });
    onClose();
  };
  return (
    <Popover open anchorEl={anchor} onClose={onClose} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { sx: { bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text)', border: '1px solid var(--app-border-strong)', p: 1.5, width: 320 } } }}>
      <div className="mdp-chk-start" data-start={kind}>
        <div className="mdp-chk-start-title">{kind === 'audience' ? t('Check with the audience personas') : t('Check with the presenter')}</div>
        {!plan && <div className="mdp-ai-hint">{t('Reading the plan…')}</div>}
        {plan?.error && <div className="mdp-ai-hint" style={{ color: 'var(--app-danger)' }}>{plan.error}</div>}
        {plan && !plan.error && !plan.names.length && (
          <div className="mdp-ai-hint">
            {kind === 'audience' ? t('No audience persona is planned for this deck yet.') : t('No presenter persona is planned for this deck yet.')}{' '}
            <button type="button" className="mdp-ai-link" onClick={() => { onClose(); showAiPanel('slidePlan'); }}>{t('Plan the pages')}</button>
          </div>
        )}
        {plan && plan.names.map((n) => (
          <FormControlLabel key={n.name} sx={{ display: 'flex', m: 0, '& .MuiFormControlLabel-label': { fontSize: 12.5 } }}
            control={<Checkbox size="small" checked={chosen.has(n.name)} sx={{ p: 0.4 }} onChange={(e) => { const s = new Set(chosen); if (e.target.checked) s.add(n.name); else s.delete(n.name); setPicked(s); }} />}
            label={<span>{n.name} <span className="mdp-ai-hint">· {n.slides === 1 ? t('{n} slide', { n: n.slides }) : t('{n} slides', { n: n.slides })}</span>
              {fileOf(n.name)?.scales && <span className="mdp-ai-hint"> · {t('own scale')}</span>}
              {(fileOf(n.name)?.incomplete?.length || 0) > 0 && (
                <span className="mdp-chk-start-warn" data-warn="to-fill" title={t('Sections still to fill: {sections}', { sections: fileOf(n.name)!.incomplete!.map((s) => s.section).join(', ') })}> · {t('to fill')}</span>
              )}
            </span>} />
        ))}
        {plan && plan.names.some((n) => (fileOf(n.name)?.incomplete?.length || 0) > 0) && (
          <div className="mdp-ai-hint" style={{ marginTop: 4 }}>{t('A persona with sections still to fill is read mostly by what they cannot do. Fill them in the Personas panel first, or check anyway.')}</div>
        )}
        <TextField size="small" fullWidth value={slides} onChange={(e) => setSlides(e.target.value)} placeholder={t('all — or e.g. 3-7, 10')} label={t('Slides')} InputLabelProps={{ shrink: true }}
          sx={{ ...storyFieldSx, mt: 1.2 }} inputProps={{ 'data-field': 'slides' }} />
        <FormControlLabel sx={{ display: 'flex', m: 0, mt: 0.5, '& .MuiFormControlLabel-label': { fontSize: 12 } }}
          control={<Checkbox size="small" checked={changed} disabled={!previous} onChange={(e) => setChanged(e.target.checked)} sx={{ p: 0.4 }} />}
          label={previous ? t('Only the slides changed since the last check') : t('Only changed slides (no earlier check)')} />
        {changed && (
          <TextField size="small" type="number" value={controls} onChange={(e) => setControls(e.target.value)} label={t('Unchanged slides read again')}
            helperText={t('As controls: how far their numbers move shows what is chance (0–5)')} InputLabelProps={{ shrink: true }}
            sx={{ ...storyFieldSx, mt: 1, width: 200 }} inputProps={{ min: 0, max: 5, 'data-field': 'controls' }} />
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
          <Button size="small" onClick={onClose} sx={{ textTransform: 'none' }}>{t('Cancel')}</Button>
          <Button size="small" variant="contained" disableElevation disabled={!plan || !plan.names.length || !chosen.size} onClick={go} sx={{ textTransform: 'none' }} data-act="start-go">{t('Next…')}</Button>
        </div>
        <div className="mdp-ai-hint" style={{ marginTop: 6 }}>{t('Next shows what the AI will do and how long it takes, and asks before anything runs.')}</div>
      </div>
    </Popover>
  );
};

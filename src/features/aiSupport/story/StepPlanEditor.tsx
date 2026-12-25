import React, { useEffect, useState } from 'react';
import { RichText } from '../../review/RichText';
import type { PlanCheckView, PlanDepth, StoryApplyResult, StoryOp, StoryPlan, StoryStep } from './storyTypes';
import { PLAN_DEPTHS } from './storyTypes';
import { aspectText, DEPTH_DOTS, DEPTH_NAMES, PLAN_VERDICT_MARK, PLAN_VERDICT_NAMES, planText, stepName, whenText } from './storyText';
import './story.css';
import { t, useLang } from '../../../i18n';

// A step's PLAN (the author, 2026-12-25: スライド計画 — 補足や演習などの追加，1つのノードをどのくらいの
// 丁寧さで解説するか，何枚使うか): how carefully its node is explained, how many slides it takes in
// all (0 = it shares a slide with the next step), its minutes, what is added (an exercise, a
// supplement, a quiz, a prediction — free words, with minutes) and a note. Written into the deck
// as <!-- @plan … --> right after the step's mark (patch_story setPlan); a field changed here is
// one edit of the editor (one Ctrl+Z). Shared by the Story panel's step inspector and the Slide
// Plan panel's step rows.

/** An addition as one line of the editor: `演習: 標準誤差を手で計算する（2 分）`. */
const extraLine = (x: StoryPlan['extras'][number], lang: 'ja' | 'en') =>
  `${x.label ? `${x.label}: ` : ''}${x.text}${x.minutes != null ? (lang === 'en' ? ` (${x.minutes} min)` : `（${x.minutes} 分）`) : ''}`;

/** A number typed (minutes may have a decimal), '' = none; null when it is no number. */
const numberOf = (s: string, decimals: boolean): number | null | undefined => {
  const v = s.trim();
  if (!v) return null;
  const n = Number(v.normalize('NFKC'));
  if (!Number.isFinite(n) || n < 0) return undefined;
  return decimals ? Math.round(n * 10) / 10 : Math.round(n);
};

/** A small field written when it loses the focus or on Enter (Esc puts it back). */
const SmallField: React.FC<{ value: string; onCommit(v: string): void; label: string; placeholder?: string; width?: number; disabled?: boolean; lines?: boolean; part?: string }> = ({ value, onCommit, label, placeholder, width, disabled, lines, part }) => {
  const [v, setV] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setV(value); }
  const commit = () => { if (v.trim() !== value.trim()) onCommit(v); };
  const common = {
    value: v, placeholder, disabled, 'aria-label': label, 'data-part': part,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV(e.target.value),
    onBlur: commit,
  };
  if (lines) {
    return (
      <textarea {...common} className="mdp-plan-field lines" rows={Math.min(6, Math.max(2, v.split('\n').length + 1))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLElement).blur(); }
          if (e.key === 'Escape') { setV(value); setTimeout(() => (e.target as HTMLElement).blur(), 0); }
          e.stopPropagation();
        }} />
    );
  }
  return (
    <input {...common} className="mdp-plan-field" style={width ? { width } : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLElement).blur(); }
        if (e.key === 'Escape') { setV(value); setTimeout(() => (e.target as HTMLElement).blur(), 0); }
        e.stopPropagation();
      }} />
  );
};

/** The deck's time (its meta page's @plan: minutes); '' = none. */
export const BudgetField: React.FC<{ value: number | null; disabled?: boolean; onCommit(v: number | null): void }> = ({ value, disabled, onCommit }) => {
  useLang();
  const [v, setV] = useState(value != null ? String(value) : '');
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setV(value != null ? String(value) : ''); }
  const [bad, setBad] = useState(false);
  const commit = () => {
    const s = v.trim().normalize('NFKC');
    if (!s) { setBad(false); if (value != null) onCommit(null); return; }
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0) { setBad(true); return; }
    setBad(false);
    if (n !== value) onCommit(Math.round(n * 10) / 10);
  };
  return (
    <input className={`mdp-plan-field${bad ? ' bad' : ''}`} style={{ width: 52 }} value={v} disabled={disabled} aria-label={t('Time for the deck (min)')} data-part="plan-budget"
      placeholder="60" onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLElement).blur(); } if (e.key === 'Escape') { setV(value != null ? String(value) : ''); setTimeout(() => (e.target as HTMLElement).blur(), 0); } e.stopPropagation(); }} />
  );
};

/** The depth as three dots (filled to its level) — a button each: the one set again takes it away. */
export const DepthPicker: React.FC<{ value: PlanDepth | null; suggested?: PlanDepth; disabled?: boolean; onPick(d: PlanDepth | null): void; compact?: boolean }> = ({ value, suggested, disabled, onPick, compact }) => {
  useLang();
  return (
    <div className={`mdp-plan-depth${compact ? ' compact' : ''}`} role="radiogroup" aria-label={t('How carefully')}>
      {PLAN_DEPTHS.map((d) => (
        <button key={d} type="button" role="radio" aria-checked={value === d} disabled={disabled} data-depth={d}
          className={`${value === d ? 'on' : ''}${!value && suggested === d ? ' sug' : ''}`}
          title={value === d ? t('{depth} — click again: none', { depth: t(DEPTH_NAMES[d]) })
            : !value && suggested === d ? t('{depth} (none set: its tags suggest it)', { depth: t(DEPTH_NAMES[d]) }) : t(DEPTH_NAMES[d])}
          aria-label={t(DEPTH_NAMES[d])}
          onClick={() => onPick(value === d ? null : d)}>
          <span className="dots" aria-hidden>{DEPTH_DOTS[d]}</span>{!compact && t(DEPTH_NAMES[d])}
        </button>
      ))}
    </div>
  );
};

/** The plan check's verdict on a step: its line, its issues, its proposal (one click writes it). */
export const PlanVerdict: React.FC<{ check: PlanCheckView | null | undefined; step: StoryStep; busy: boolean; apply(ops: StoryOp[], label: string): Promise<StoryApplyResult | null> }> = ({ check, step, busy, apply }) => {
  useLang();
  if (!check) return null;
  const loc = check.located.find((l) => l.now === step.key);
  const rec = loc ? check.records[loc.key] || null : null;
  const v = rec ? rec.verdict : 'none';
  const pr = rec?.proposal;
  const use = () => {
    if (!pr) return;
    const op: StoryOp = {
      op: 'setPlan', step: step.key,
      ...(pr.depth ? { depth: pr.depth } : {}),
      ...(pr.slides != null ? { slides: pr.slides } : {}),
      ...(pr.minutes != null ? { minutes: pr.minutes } : {}),
      ...(pr.note ? { note: pr.note } : {}),
      ...(pr.extras && pr.extras.length ? { extras: pr.extras.map((x) => ({ label: x.label, text: x.text, minutes: x.minutes })) } : {}),
    };
    void apply([op], t('the plan of {step}', { step: stepName(step) }));
  };
  return (
    <div className={`mdp-story-verdict plan ${v}`} data-verdict={v} data-check="plan">
      <div className="head">
        <span className="mk">{rec ? PLAN_VERDICT_MARK[rec.verdict] : '○'}</span>
        <span className="v">{rec ? t(PLAN_VERDICT_NAMES[rec.verdict]) : check.status === 'running' ? t('Not judged yet (the plan check is running)') : t('Not in the newest plan check')}</span>
      </div>
      {rec?.line && <div className="line">「{rec.line}」</div>}
      {rec?.issues && rec.issues.length > 0 && <div className="row"><b>{t('Issues')}</b>{rec.issues.map((x, i) => <span key={i} className="chip">{aspectText(x)}</span>)}</div>}
      {pr && (
        <div className="row" data-part="plan-proposal">
          <b>{t('Proposed')}</b><span>{planText({ depth: pr.depth ?? null, slides: pr.slides ?? null, minutes: pr.minutes ?? null, note: pr.note || '', extras: pr.extras || [] })}</span>
          <button type="button" className="mdp-ai-link" disabled={busy} onClick={use} data-act="plan-use">{t('Use this plan')}</button>
        </div>
      )}
      {rec?.suggestion && <div className="sug"><RichText text={rec.suggestion} /></div>}
      <div className="when">{t('Plan check {when}', { when: whenText(check.updatedAt || check.at) })}{loc?.changed ? ` · ${t('the plan changed since')}` : ''}{rec?.carried ? ` · ${t('carried from the check before')}` : ''}</div>
    </div>
  );
};

/** A step's plan: care, slides, minutes, additions, a note. */
export const StepPlanEditor: React.FC<{
  step: StoryStep;
  lang: 'ja' | 'en';
  busy: boolean;
  apply(ops: StoryOp[], label: string): Promise<StoryApplyResult | null>;
  /** The Slide Plan panel's row: one line, the additions folded. */
  compact?: boolean;
}> = ({ step: s, lang, busy, apply, compact }) => {
  useLang();
  const p = s.plan || null;
  const set = (patch: Omit<Extract<StoryOp, { op: 'setPlan' }>, 'op' | 'step'>, label: string) => void apply([{ op: 'setPlan', step: s.key, ...patch }], label);
  const [bad, setBad] = useState('');
  useEffect(() => { if (!bad) return undefined; const tm = setTimeout(() => setBad(''), 4000); return () => clearTimeout(tm); }, [bad]);
  const num = (field: 'slides' | 'minutes', v: string) => {
    const n = numberOf(v, field === 'minutes');
    if (n === undefined) { setBad(field === 'slides' ? t('A number of slides (0 = it shares a slide)') : t('A number of minutes')); return; }
    set({ [field]: n }, field === 'slides' ? t('slides') : t('minutes'));
  };
  const extrasText = (p?.extras || []).map((x) => extraLine(x, lang)).join('\n');
  const now = s.slideCount ?? s.slides.length;
  const planned = p?.slides;
  return (
    <div className={`mdp-plan-editor${compact ? ' compact' : ''}`} data-part="step-plan" data-step={s.key}>
      <DepthPicker value={p?.depth || null} suggested={s.suggestedDepth} disabled={busy} compact={compact} onPick={(d) => set({ depth: d }, t('care'))} />
      {!compact && !p?.depth && s.suggestedDepth && <span className="mdp-ai-muted sug-note">{t('none set: {depth} by its tags', { depth: t(DEPTH_NAMES[s.suggestedDepth]) })}</span>}
      <div className="mdp-plan-nums">
        <label>
          <SmallField value={planned != null ? String(planned) : ''} label={t('Slides')} width={44} disabled={busy} part="plan-slides" onCommit={(v) => num('slides', v)} />
          <span>{t('slides')}</span>
        </label>
        <label>
          <SmallField value={p?.minutes != null ? String(p.minutes) : ''} label={t('Minutes')} width={44} disabled={busy} part="plan-minutes" onCommit={(v) => num('minutes', v)} />
          <span>{t('min')}</span>
        </label>
        <span className={`now${planned != null && planned !== now ? ' differ' : ''}`} title={s.slideCount === 0 ? t('It shares its slide with the next step') : undefined}>
          {planned != null ? t('planned {planned}, now {now}', { planned, now }) : t('now {now}', { now })}
        </span>
      </div>
      {bad && <div className="mdp-story-kg-problem">{bad}</div>}
      {compact ? (
        p && p.extras.length > 0 && <div className="mdp-plan-extras-line">{p.extras.map((x, i) => <span key={i} className="chip" title={extraLine(x, lang)}>＋{x.label || x.text}{x.minutes != null ? ` ${x.minutes}′` : ''}</span>)}</div>
      ) : (
        <>
          <div className="mdp-plan-label">{t('Additions (one a line)')}</div>
          <SmallField value={extrasText} lines label={t('Additions')} disabled={busy} part="plan-extras"
            placeholder={lang === 'en' ? 'Exercise: compute the standard error by hand (2 min)' : '演習: 標準誤差を手で計算する（2 分）'}
            onCommit={(v) => set({ extras: v.split('\n').map((x) => x.trim()).filter(Boolean) }, t('additions'))} />
          <div className="mdp-plan-label">{t('Note')}</div>
          <SmallField value={p?.note || ''} label={t('Note')} disabled={busy} part="plan-note" placeholder={t('Anything else about how it is given')} onCommit={(v) => set({ note: v.trim() }, t('note'))} />
        </>
      )}
    </div>
  );
};

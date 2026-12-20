import React, { useState } from 'react';
import { Checkbox, FormControlLabel, IconButton, ListSubheader, MenuItem, Select, TextField, Tooltip } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import { storyFieldSx as sx, storyMenuPaper, storySelectSx as selectSx } from '../story/storyStyles';
import type { CmpOp, StepType, StrategyDef, StrategyMeta, StrategyProblem, StrategyStep, UseKind } from './strategyTypes';
import { TYPE_COLORS, TYPE_ORDER, USES_TYPES, stepLabel, typeName, usesOf } from './strategyTypes';
import { moveStep, removeStep, renameStep, setField, setType } from './strategyEdit';
import { N_, translate, useLang } from '../../../i18n';

const menuProps = { slotProps: { paper: { sx: { ...storyMenuPaper.sx, maxHeight: 360 } } } };
const USE_NAMES: Record<UseKind, string> = { knowledgeCheck: N_('Knowledge check'), storyCheck: N_('Story check'), slideCheck: N_('Slide check'), audienceCheck: N_('Audience check'), presenterCheck: N_('Presenter check'), review: N_('Review findings'), ask: N_('The person\'s answers') };
const SOURCE_NAMES: Record<string, string> = { audience: N_('Audience check'), presenter: N_('Presenter check'), knowledgeCheck: N_('Knowledge check'), storyCheck: N_('Story check'), slideCheck: N_('Slide check'), story: N_('Story'), review: N_('Review') };

/** A text written when it loses the focus — Enter in a one-line field, Ctrl+Enter in a
 *  longer one; Escape puts it back. */
const TextEdit: React.FC<{ value: string; onCommit(v: string): void; multiline?: boolean; placeholder?: string; label: string; disabled?: boolean; mono?: boolean }> = ({ value, onCommit, multiline, placeholder, label, disabled, mono }) => {
  const [v, setV] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setV(value); }
  const commit = () => { const t = multiline ? v.replace(/\s+$/, '') : v.trim(); if (t !== value) onCommit(t); };
  return (
    <TextField
      size="small" fullWidth multiline={multiline} minRows={multiline ? 2 : 1} maxRows={10} value={v} placeholder={placeholder} disabled={disabled}
      slotProps={{ htmlInput: { 'aria-label': label, ...(mono ? { style: { fontFamily: 'var(--app-font-mono, monospace)' } } : {}) } }}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && (!multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.target as HTMLElement).blur(); }
        if (e.key === 'Escape') { setV(value); (e.target as HTMLElement).blur(); }
        e.stopPropagation();
      }}
      sx={sx}
    />
  );
};

const Row: React.FC<{ label: string; children: React.ReactNode; hint?: string }> = ({ label, children, hint }) => (
  <div className="mdp-strat-row">
    <div className="mdp-strat-row-label">{label}</div>
    {children}
    {hint && <div className="mdp-strat-hint">{hint}</div>}
  </div>
);

interface Props {
  def: StrategyDef;
  meta: StrategyMeta | null;
  sel: string | null;
  problems: StrategyProblem[];
  readOnly: boolean;
  onChange(next: StrategyDef, label: string): void;
  onSelect(id: string | null): void;
}

/** Where a strategy's step is edited (and, with nothing selected, the strategy itself). */
export const StrategyInspector: React.FC<Props> = ({ def, meta, sel, problems, readOnly, onChange, onSelect }) => {
  useLang();
  const step = sel ? def.steps.find((s) => s.id === sel) || null : null;
  const stepOptions = (none: string, exclude?: string) => [
    <MenuItem key="" value="" sx={{ fontSize: 12.5, fontStyle: 'italic' }}>{none}</MenuItem>,
    ...def.steps.filter((s) => s.id !== exclude).map((s) => (
      <MenuItem key={s.id} value={s.id} sx={{ fontSize: 12.5 }}>
        <span className="mdp-strat-dot" style={{ background: TYPE_COLORS[s.type] || TYPE_COLORS.done }} />
        <span style={{ fontFamily: 'var(--app-font-mono, monospace)' }}>{s.id}</span>
        <span style={{ marginLeft: 8, color: 'var(--app-text-muted)' }}>{stepLabel(meta, s)}</span>
      </MenuItem>
    )),
  ];

  if (!step) {
    return (
      <div className="mdp-strat-insp" data-strat-insp="strategy">
        <div className="mdp-strat-insp-head">{translate('Strategy')}</div>
        <Row label={translate('Title')}><TextEdit label={translate('Title')} value={def.title || ''} disabled={readOnly} onCommit={(v) => onChange({ ...def, title: v }, 'title')} /></Row>
        <Row label={translate('Description')}><TextEdit label={translate('Description')} multiline value={String(def.description || '')} disabled={readOnly} placeholder={translate('What it is for, when to use it')} onCommit={(v) => { const d = { ...def }; if (v) d.description = v; else delete d.description; onChange(d, 'description'); }} /></Row>
        <div className="mdp-strat-row-label" style={{ marginTop: 8 }}>{translate('Steps (in the file\'s order)')}</div>
        <div className="mdp-strat-steplist">
          {def.steps.map((s, i) => (
            <button key={s.id} type="button" className="mdp-strat-steplist-item" onClick={() => onSelect(s.id)} data-step-item={s.id}>
              <span className="mdp-strat-dot" style={{ background: TYPE_COLORS[s.type] || TYPE_COLORS.done }} />
              <span className="mdp-strat-steplist-n">{i + 1}</span>
              <span style={{ fontFamily: 'var(--app-font-mono, monospace)' }}>{s.id}</span>
              <span className="mdp-strat-steplist-t">{stepLabel(meta, s)}</span>
            </button>
          ))}
        </div>
        <ProblemList problems={problems} onSelect={onSelect} />
        {!readOnly && <div className="mdp-strat-hint" style={{ marginTop: 10 }}>{translate('Double-click the canvas for a new step; drag from a step\'s lower dot to another step for an arrow (a branch: left = yes, right = no), or onto the canvas for a new step there.')}</div>}
      </div>
    );
  }

  const t = step.type;
  const set = (key: string, value: unknown, label: string) => onChange(setField(def, step.id, key, value), label);
  const idx = def.steps.indexOf(step);
  const following = def.steps[idx + 1];
  const metric = step.if?.metric || '';
  const unit = meta?.metrics[metric]?.unit;
  const value = step.if?.value;
  const shown = value == null ? '' : unit === 'share' ? String(Math.round(value * 1000) / 10) : String(value);
  const setIf = (patch: Partial<NonNullable<StrategyStep['if']>>) => {
    const cur = step.if || { metric: 'audience.weightedMet', op: '>=' as CmpOp, value: 0.8 };
    set('if', { ...cur, ...patch }, 'condition');
  };
  const mine = problems.filter((p) => p.step === step.id);
  const metricGroups = meta ? Object.entries(meta.metrics).reduce<Record<string, [string, { label: string; unit: string }][]>>((acc, [k, v]) => {
    const src = k.split('.')[0];
    (acc[src] ||= []).push([k, v]);
    return acc;
  }, {}) : {};

  return (
    <div className="mdp-strat-insp" data-strat-insp="step">
      <div className="mdp-strat-insp-head">
        <span className="mdp-strat-dot" style={{ background: TYPE_COLORS[t] || TYPE_COLORS.done }} />
        <span>{typeName(meta, t)}</span>
        <span style={{ flex: 1 }} />
        {!readOnly && (
          <>
            <Tooltip title={translate('Earlier in the file\'s list')}><span><IconButton size="small" disabled={idx <= 0} onClick={() => onChange(moveStep(def, step.id, -1), 'move up')} sx={{ color: 'var(--app-text-muted)' }}><ArrowUpwardIcon sx={{ fontSize: 16 }} /></IconButton></span></Tooltip>
            <Tooltip title={translate('Later in the file\'s list')}><span><IconButton size="small" disabled={idx >= def.steps.length - 1} onClick={() => onChange(moveStep(def, step.id, 1), 'move down')} sx={{ color: 'var(--app-text-muted)' }}><ArrowDownwardIcon sx={{ fontSize: 16 }} /></IconButton></span></Tooltip>
            <Tooltip title={translate('Remove this step (Delete) — the arrows to it go on to where it went')}><IconButton size="small" aria-label={translate('Remove step')} onClick={() => { onChange(removeStep(def, step.id), `remove ${step.id}`); onSelect(null); }} sx={{ color: 'var(--app-text-muted)' }}><DeleteOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
          </>
        )}
      </div>
      {meta?.types[t]?.help && <div className="mdp-strat-hint">{translate(meta.types[t].help)}</div>}

      <Row label={translate('Id')} hint={translate('Arrows name steps by it.')}>
        <TextEdit label={translate('Step id')} mono value={step.id} disabled={readOnly} onCommit={(v) => {
          if (!v || v === step.id) return;
          const next = renameStep(def, step.id, v);
          if (next !== def) { onChange(next, 'rename'); onSelect(v); }
        }} />
      </Row>
      <Row label={translate('Kind')}>
        <Select size="small" fullWidth value={t} disabled={readOnly} MenuProps={menuProps} sx={selectSx} inputProps={{ 'aria-label': translate('Kind of step') }}
          onChange={(e) => onChange(setType(def, step.id, e.target.value as StepType), 'kind')}>
          {TYPE_ORDER.map((k) => (
            <MenuItem key={k} value={k} sx={{ fontSize: 12.5 }}><span className="mdp-strat-dot" style={{ background: TYPE_COLORS[k] }} />{typeName(meta, k)}</MenuItem>
          ))}
        </Select>
      </Row>
      {t !== 'done' && (
        <Row label={translate('Label')}><TextEdit label={translate('Label')} value={step.label || ''} disabled={readOnly} placeholder={meta?.types[t]?.label ? typeName(meta, t) : undefined} onCommit={(v) => set('label', v, 'label')} /></Row>
      )}

      {t === 'branch' && (
        <>
          <Row label={translate('Go to “yes” when')}>
            <Select size="small" fullWidth value={metric} disabled={readOnly} MenuProps={menuProps} sx={selectSx} inputProps={{ 'aria-label': translate('Metric') }}
              onChange={(e) => {
                const m = String(e.target.value);
                const nu = meta?.metrics[m]?.unit;
                // a share's value stays a share; another unit starts from a plain number
                const v = step.if?.value;
                setIf({ metric: m, value: nu === 'share' ? (v != null && v <= 1 ? v : 0.8) : (v != null && v > 1 ? v : nu === 'count' ? 0 : 70) });
              }}>
              {Object.entries(metricGroups).flatMap(([src, list]) => [
                <ListSubheader key={`h-${src}`} sx={{ fontSize: 11, lineHeight: 2, bgcolor: 'var(--app-bg-panel)', color: 'var(--app-text-muted)' }}>{SOURCE_NAMES[src] ? translate(SOURCE_NAMES[src]) : src}</ListSubheader>,
                ...list.map(([k, v]) => <MenuItem key={k} value={k} sx={{ fontSize: 12.5 }}>{translate(v.label)}</MenuItem>),
              ])}
            </Select>
            <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
              <Select size="small" value={step.if?.op || '>='} disabled={readOnly} MenuProps={menuProps} sx={{ ...selectSx, minWidth: 64 }} inputProps={{ 'aria-label': translate('Comparison') }}
                onChange={(e) => setIf({ op: e.target.value as CmpOp })}>
                {(meta?.ops || ['>=', '>', '<=', '<', '==', '!=']).map((o) => <MenuItem key={o} value={o} sx={{ fontSize: 12.5 }}>{o === '>=' ? '≥' : o === '<=' ? '≤' : o === '!=' ? '≠' : o}</MenuItem>)}
              </Select>
              <TextEdit label={translate('Value')} value={shown} disabled={readOnly} onCommit={(v) => {
                const n = Number(v.replace(/[%\s]/g, ''));
                if (!Number.isFinite(n)) return;
                setIf({ value: unit === 'share' ? n / 100 : n });
              }} />
              <span className="mdp-strat-unit">{unit === 'share' ? '%' : (unit === 'points' ? translate('points') : unit === 'count' ? '' : '')}</span>
            </div>
          </Row>
          <Row label={translate('Yes → go to')}>
            <Select size="small" fullWidth value={step.then || ''} disabled={readOnly} MenuProps={menuProps} sx={selectSx} inputProps={{ 'aria-label': translate('Then') }}
              onChange={(e) => set('then', e.target.value || undefined, 'then')}>{stepOptions(translate('— (choose a step)'), step.id)}</Select>
          </Row>
          <Row label={translate('No → go to')}>
            <Select size="small" fullWidth value={step.else || ''} disabled={readOnly} MenuProps={menuProps} sx={selectSx} inputProps={{ 'aria-label': translate('Else') }}
              onChange={(e) => set('else', e.target.value || undefined, 'else')}>{stepOptions(translate('— (choose a step)'), step.id)}</Select>
          </Row>
          <Row label={translate('Back at most')} hint={translate('How often this branch may send the run back to an earlier step. Empty = no limit (a loop needs one).')}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <TextEdit label={translate('Back at most')} value={step.maxLoops == null ? '' : String(step.maxLoops)} disabled={readOnly} placeholder={translate('no limit')} onCommit={(v) => {
                if (!v) { set('maxLoops', undefined, 'loops'); return; }
                const n = Math.round(Number(v));
                if (Number.isFinite(n) && n >= 0) set('maxLoops', Math.min(n, meta?.maxLoops ?? 20), 'loops');
              }} />
              <span className="mdp-strat-unit">{translate('times')}</span>
            </div>
          </Row>
          {step.maxLoops != null && (
            <Row label={translate('Then, at the limit, go to')} hint={translate('Empty = the other way of the branch.')}>
              <Select size="small" fullWidth value={step.onLimit || ''} disabled={readOnly} MenuProps={menuProps} sx={selectSx} inputProps={{ 'aria-label': translate('On limit') }}
                onChange={(e) => set('onLimit', e.target.value || undefined, 'on limit')}>{stepOptions(translate('— (the other way)'), step.id)}</Select>
            </Row>
          )}
        </>
      )}

      {USES_TYPES.includes(t) && (
        <Row label={translate('Reflects')} hint={Array.isArray(step.use) ? translate('The results this step is given to work from.') : translate('Default: the latest checks and the person\'s answers.')}>
          <div className="mdp-strat-uses-edit">
            {(meta?.useKinds || (Object.keys(USE_NAMES) as UseKind[])).map((u) => {
              const list = usesOf(meta, step);
              const on = list.includes(u);
              return (
                <FormControlLabel key={u} disabled={readOnly}
                  control={<Checkbox size="small" checked={on} onChange={() => set('use', on ? list.filter((x) => x !== u) : [...list, u], 'reflects')} sx={{ p: 0.4, color: 'var(--app-text-muted)' }} />}
                  label={translate(USE_NAMES[u])} sx={{ m: 0, '& .MuiFormControlLabel-label': { fontSize: 12.5, color: 'var(--app-text-secondary)' } }} />
              );
            })}
            {Array.isArray(step.use) && !readOnly && <button type="button" className="mdp-strat-link" onClick={() => set('use', undefined, 'reflects')}>{translate('use the default')}</button>}
          </div>
        </Row>
      )}

      {(t === 'storyCheck' || t === 'slideCheck') && (
        <FormControlLabel disabled={readOnly}
          control={<Checkbox size="small" checked={!!step.onlyChanged} onChange={(e) => set('onlyChanged', e.target.checked || undefined, 'only changed')} sx={{ p: 0.4, color: 'var(--app-text-muted)' }} />}
          label={t === 'storyCheck' ? translate('Only the beats changed since the last story check') : translate('Only the beats whose slides changed since the last slide check')} sx={{ m: 0, mt: 0.5, '& .MuiFormControlLabel-label': { fontSize: 12.5, color: 'var(--app-text-secondary)' } }} />
      )}

      {(t === 'audienceCheck' || t === 'presenterCheck') && (
        <>
          <Row label={translate('Personas')} hint={translate('Empty = those the deck\'s plan names (@audience / @presenter-persona).')}>
            <TextEdit label={translate('Personas')} value={(step.personas || []).join(', ')} disabled={readOnly} placeholder={translate('the deck\'s plan')} onCommit={(v) => set('personas', v.split(/[,、，]/).map((x) => x.trim()).filter(Boolean), 'personas')} />
          </Row>
          <FormControlLabel disabled={readOnly}
            control={<Checkbox size="small" checked={!!step.onlyChanged} onChange={(e) => set('onlyChanged', e.target.checked || undefined, 'only changed')} sx={{ p: 0.4, color: 'var(--app-text-muted)' }} />}
            label={translate('Only the slides changed since the last check')} sx={{ m: 0, mt: 0.5, '& .MuiFormControlLabel-label': { fontSize: 12.5, color: 'var(--app-text-secondary)' } }} />
        </>
      )}

      {t === 'ask' && (
        <Row label={translate('Question')} hint={translate('Shown to the person; the run waits for the answer.')}>
          <TextEdit label={translate('Question')} multiline value={step.question || ''} disabled={readOnly} onCommit={(v) => set('question', v, 'question')} />
        </Row>
      )}

      {t !== 'branch' && t !== 'done' && (
        <Row label={translate('Then go to')}>
          <Select size="small" fullWidth value={step.next || ''} disabled={readOnly} MenuProps={menuProps} sx={selectSx} inputProps={{ 'aria-label': translate('Next') }}
            onChange={(e) => set('next', e.target.value || undefined, 'next')}>
            {stepOptions(following ? translate('— (the step listed after it: {id})', { id: following.id }) : translate('— (nothing: the run cannot go on)'), step.id)}
          </Select>
        </Row>
      )}

      {t !== 'done' && t !== 'branch' && (
        <Row label={translate('Note for the AI')} hint={translate('Extra instructions at this step (Markdown; formulas as \\(…\\)). Ctrl+Enter to keep it.')}>
          <TextEdit label={translate('Note')} multiline value={step.note || ''} disabled={readOnly} placeholder={translate('e.g. keep the slides the presenter marked as done')} onCommit={(v) => set('note', v, 'note')} />
        </Row>
      )}

      <ProblemList problems={mine} onSelect={onSelect} />
    </div>
  );
};

export const ProblemList: React.FC<{ problems: StrategyProblem[]; onSelect(id: string | null): void }> = ({ problems, onSelect }) => {
  if (!problems.length) return null;
  return (
    <ul className="mdp-strat-problems">
      {problems.map((p, i) => (
        <li key={i} className={p.level} onClick={() => p.step && onSelect(p.step)} data-problem={p.level}>
          <span className="mdp-strat-problem-mark">{p.level === 'error' ? '✗' : '⚠'}</span>
          {p.step && <span className="mdp-strat-problem-step">{p.step}</span>}
          <span>{p.text}</span>
        </li>
      ))}
    </ul>
  );
};

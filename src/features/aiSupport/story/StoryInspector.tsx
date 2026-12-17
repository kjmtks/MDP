import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, MenuItem, Select, TextField, Tooltip } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { RichText } from '../../review/RichText';
import type { StoryFinding, StoryNode, StoryOp, StoryResult, StoryView } from './storyTypes';
import { KIND_NONE_COLOR, QUESTION_LABEL, STORY_FIELDS_EN, STORY_FIELDS_JA, STORY_KINDS, kindInfo } from './storyTypes';
import type { StorySel } from './StoryGraph';
import { storyFieldSx as sx, storyMenuPaper, storySelectSx as selectSx } from './storyStyles';
import { SlidePicture } from './SlidePicture';
import { t, tRich, useLang } from '../../../i18n';

interface Props {
  view: StoryView;
  sel: StorySel;
  /** The preview's slide (1-based). */
  currentSlide: number | null;
  busy: boolean;
  apply(ops: StoryOp[], label: string): Promise<StoryResult | null>;
  onSelect(sel: StorySel): void;
  onGoto(slide: number): void;
  onFinding(f: StoryFinding): void;
  /** Changes when a node was just made: its title is put in edit. */
  titleFocus: number;
  /** The panel is narrow: the analysis is listed here (there is no list under the graph). */
  narrow?: boolean;
}

/** The last "put the title in edit" request carried out — a node selected again later
 *  (its inspector made anew) must not take the focus again. */
let focusedToken = 0;

const nodeName = (n: StoryNode | undefined, id: string) => (n ? `${n.num ? `${n.num}. ` : ''}${n.title || id}` : t('{id} (no such node)', { id }));
const menuProps = { slotProps: { paper: { sx: { ...storyMenuPaper.sx, maxHeight: 320 } } } };

/** A text that is written when it loses the focus (Enter in a one-line field). */
const FieldEdit: React.FC<{ value: string; onCommit(v: string): void; multiline?: boolean; placeholder?: string; autoFocusToken?: number; label?: string }> = ({ value, onCommit, multiline = true, placeholder, autoFocusToken, label }) => {
  const [v, setV] = useState(value);
  // the file changed (an undo, an AI): show its value
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setV(value); }
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!autoFocusToken || autoFocusToken <= focusedToken) return;
    const el = ref.current;
    if (el) { focusedToken = autoFocusToken; el.focus(); el.select?.(); }
  }, [autoFocusToken]);
  const commit = () => { if (v.replace(/\s+/g, ' ').trim() !== value.replace(/\s+/g, ' ').trim()) onCommit(v.replace(/\s*\n\s*/g, ' ').trim()); };
  return (
    <TextField
      inputRef={ref} size="small" fullWidth multiline={multiline} minRows={1} maxRows={6} value={v} placeholder={placeholder}
      inputProps={{ 'aria-label': label }}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLElement).blur(); }
        if (e.key === 'Escape') { setV(value); (e.target as HTMLElement).blur(); }
        e.stopPropagation();
      }}
      sx={sx}
    />
  );
};

export const StoryInspector: React.FC<Props> = (p) => {
  const { view, sel } = p;
  const byId = useMemo(() => new Map(view.nodes.map((n) => [n.id, n])), [view]);
  if (sel?.kind === 'node' && byId.has(sel.id)) return <NodeInspector {...p} node={byId.get(sel.id)!} byId={byId} />;
  if (sel?.kind === 'edge') {
    const e = view.edges.find((x) => x.from === sel.from && x.to === sel.to && x.type === sel.type);
    if (e) return <EdgeInspector {...p} edge={e} byId={byId} />;
  }
  return <Overview {...p} />;
};

const Overview: React.FC<Props> = ({ view, onFinding, narrow }) => {
  useLang();
  const s = view.analysis.summary;
  const big = view.analysis.findings.filter((f) => f.level !== 'info');
  const notes = narrow ? view.analysis.findings.filter((f) => f.level === 'info') : [];
  return (
    <div className="mdp-story-insp">
      <div className="mdp-story-insp-head"><span className="t">{view.title || t('Story')}</span></div>
      <div className="mdp-ai-muted">
        {[
          s.nodes === 1 ? t('{n} node', { n: s.nodes }) : t('{n} nodes', { n: s.nodes }),
          s.implicitMain ? t('main line {n} (the written order)', { n: s.edges.main }) : t('main line {n}', { n: s.edges.main }),
          t('relations {n}', { n: s.edges.related }),
        ].join(' · ')}
        <br />
        {s.singleLine
          ? t('✓ One main line from start to end')
          : s.branches
            ? (s.cycles
              ? t('{starts} start(s), {ends} end(s), {branches} branch(es), {cycles} loop(s)', { starts: s.starts, ends: s.ends, branches: s.branches, cycles: s.cycles })
              : t('{starts} start(s), {ends} end(s), {branches} branch(es)', { starts: s.starts, ends: s.ends, branches: s.branches }))
            : (s.cycles
              ? t('{starts} start(s), {ends} end(s), {cycles} loop(s)', { starts: s.starts, ends: s.ends, cycles: s.cycles })
              : t('{starts} start(s), {ends} end(s)', { starts: s.starts, ends: s.ends }))}
        <br />
        {t('Slides in a node: {covered} of {content}', { covered: s.coveredSlides, content: s.contentSlides })}
      </div>
      {(big.length > 0 || notes.length > 0) && (
        <div data-part="analysis">
          <div className="mdp-story-insp-label">{narrow ? t('Analysis') : t('To look at')}</div>
          {(narrow ? [...big, ...notes] : big.slice(0, 6)).map((f, i) => (
            <div key={i} className="mdp-story-finding" style={{ cursor: 'pointer' }} onClick={() => onFinding(f)} data-code={f.code}>
              <span className={`lv ${f.level}`}>{f.level === 'error' ? '✗' : f.level === 'warn' ? '⚠' : 'i'}</span><span>{f.text}</span>
            </div>
          ))}
        </div>
      )}
      {narrow ? <details className="mdp-story-howto"><summary className="mdp-story-insp-label">{t('How to')}</summary><Tips /></details> : <><div className="mdp-story-insp-label">{t('How to')}</div><Tips /></>}
    </div>
  );
};

const Tips: React.FC = () => {
  useLang();
  return (
    <ul className="mdp-story-tips">
      <li>{t('Click a node to edit it; its page chips show the slides in the preview.')}</li>
      <li>{tRich('Double-click the canvas: a new node. Drag a node’s <0>bottom</0> dot to another node: the main line (solid); its <1>side</1> dot: a relation (dashed, with a label). Let go on the canvas: a new node there.', { 0: <b />, 1: <b /> })}</li>
      <li>{tRich('<0>Delete</0> removes the selected node or arrow (the main line stays joined); <1>Ctrl</1>+<2>Z</2> / <3>Ctrl</3>+<4>Y</4> undo / redo.', { 0: <kbd />, 1: <kbd />, 2: <kbd />, 3: <kbd />, 4: <kbd /> })}</li>
      <li>{t('Everything is written to the flow file beside the deck — the same file an AI reads with get_story.')}</li>
    </ul>
  );
};

const NodeInspector: React.FC<Props & { node: StoryNode; byId: Map<string, StoryNode> }> = ({ view, node: n, byId, currentSlide, busy, apply, onSelect, onGoto, onFinding, titleFocus, narrow }) => {
  useLang();
  const info = kindInfo(n.kind);
  const color = info?.color || KIND_NONE_COLOR;
  const lang = view.lang;
  const set = (patch: Omit<Extract<StoryOp, { op: 'setNode' }>, 'op' | 'id'>, label: string) => apply([{ op: 'setNode', id: n.id, ...patch }], label);

  // the fields: the usual ones of the file's language, then any other the node has
  const usual = lang === 'en' ? STORY_FIELDS_EN : STORY_FIELDS_JA;
  const qKey = Object.keys(n.fields).find((k) => QUESTION_LABEL.test(k));
  const fieldKeys = [...usual.map((k) => (QUESTION_LABEL.test(k) && qKey ? qKey : k)), ...Object.keys(n.fields).filter((k) => !usual.includes(k) && k !== qKey)];

  const out = view.edges.filter((e) => e.from === n.id);
  const inc = view.edges.filter((e) => e.to === n.id);
  const mainOut = out.filter((e) => e.type === 'main');
  const relOut = out.filter((e) => e.type === 'related');
  const mainIn = inc.filter((e) => e.type === 'main');
  const relIn = inc.filter((e) => e.type === 'related');
  const others = view.nodes.filter((x) => x.id !== n.id);
  const findings = view.analysis.findings.filter((f) => f.nodes.includes(n.id));

  const cur = currentSlide ? view.slides[currentSlide - 1] : null;
  const curIn = cur && n.slides.some((s) => s.id && s.id === cur.id);
  const addable = view.slides.filter((s) => s.id && !n.slides.some((x) => x.id === s.id));
  const [relLabel, setRelLabel] = useState('');
  const slideName = (slide: number | null, id: string) => {
    if (slide == null) return `#${id}?`;
    const f = view.slides[slide - 1];
    return f?.cover ? t('cover') : f?.hidden ? t('hidden s{slide}', { slide }) : `p.${f?.page}`;
  };

  return (
    <div className="mdp-story-insp" data-node={n.id}>
      <div className="mdp-story-insp-head">
        <span style={{ width: 10, height: 10, borderRadius: 5, background: color, flexShrink: 0 }} />
        <span className="t">{n.num ? `${n.num}. ` : ''}{n.kindLabel || t('Node')}</span>
        <Tooltip title={n.explicitId ? t('Its id in the flow file: {{id}}', { id: n.id }) : t('Its id in the flow file: {{id}} (written there on the first edit that needs it)', { id: n.id })}><span className="mdp-ai-muted" style={{ fontSize: 11 }}>{n.id}</span></Tooltip>
        <Tooltip title={t('Remove the node (the main line goes on from its predecessors to its successors)')}>
          <span>
            <Button size="small" color="inherit" disabled={busy} onClick={() => { void apply([{ op: 'removeNode', id: n.id }], t('remove {name}', { name: n.title })); onSelect(null); }}
              sx={{ minWidth: 0, p: 0.25, color: 'var(--app-text-muted)' }}><DeleteOutlineIcon sx={{ fontSize: 17 }} /></Button>
          </span>
        </Tooltip>
      </div>

      <div className="mdp-story-insp-label">{t('Title')}</div>
      <FieldEdit value={n.title} multiline label={t('Title')} autoFocusToken={titleFocus} onCommit={(v) => { if (v) void set({ title: v }, t('title')); }} />
      {/[\\$*_`]/.test(n.title) && <div style={{ marginTop: 3, fontSize: 12 }}><RichText text={n.title} /></div>}

      <div className="mdp-story-insp-label">{t('Kind')}</div>
      <div className="mdp-story-kinds">
        {STORY_KINDS.map((k) => (
          <button key={k.key} type="button" className={n.kind === k.key ? 'on' : ''} style={{ '--kind': k.color } as React.CSSProperties}
            disabled={busy} onClick={() => void set({ kind: n.kind === k.key ? '' : k.key }, t('kind'))}>{lang === 'en' ? k.en : k.ja}</button>
        ))}
        {n.kind === 'other' && <span className="mdp-ai-chip">{n.kindLabel}</span>}
      </div>

      <div className="mdp-story-insp-label">
        {t('Slides')}
        {cur && !curIn && (
          cur.id
            ? <button type="button" className="mdp-ai-link" disabled={busy} onClick={() => void set({ slides: [...n.slides.map((s) => s.id), cur.id] }, t('add slide'))}>{t('+ this slide ({where})', { where: cur.cover ? t('cover') : cur.hidden ? t('hidden s{slide}', { slide: cur.slide }) : `p.${cur.page}` })}</button>
            : <Tooltip title={t('A node names its slides by their @id — give this slide one (<!-- @id name -->) to add it.')}><span className="mdp-ai-hint">{t('this slide has no @id')}</span></Tooltip>
        )}
      </div>
      <div className="mdp-story-chips">
        {n.slides.map((s) => (
          <span key={s.id} className={`mdp-story-chip${s.slide == null ? ' bad' : ''}`} title={s.slide == null ? t('No slide has the id #{id}', { id: s.id }) : undefined}>
            <span style={{ cursor: s.slide ? 'pointer' : 'default' }} onClick={() => s.slide && onGoto(s.slide)}
              data-peek-slide={narrow ? s.slide ?? undefined : undefined} data-peek-caption={`${slideName(s.slide, s.id)} #${s.id} — ${s.heading || t('(no heading)')}`}>{slideName(s.slide, s.id)} {s.heading ? `· ${s.heading}` : ''}</span>
            <button type="button" aria-label={t('Remove #{id}', { id: s.id })} disabled={busy} onClick={() => void set({ slides: n.slides.map((x) => x.id).filter((x) => x !== s.id) }, t('remove slide'))}>✕</button>
          </span>
        ))}
        {!n.slides.length && <span className="mdp-ai-hint">{t('none yet')}</span>}
      </div>
      {/* wide: the node's slides as pictures (the preview is often hidden behind this tab) */}
      {!narrow && n.slides.some((s) => s.slide) && (
        <div className="mdp-story-pics">
          {n.slides.filter((s) => s.slide).map((s) => (
            <button key={s.id} type="button" className={`mdp-story-picbtn${s.slide === currentSlide ? ' cur' : ''}`} onClick={() => onGoto(s.slide!)}
              aria-label={`${slideName(s.slide, s.id)} — ${s.heading || t('(no heading)')}`} data-pic-slide={s.slide}>
              <SlidePicture slide={s.slide!} width={262} />
              <span className="mdp-story-picbtn-cap">{slideName(s.slide, s.id)}{s.heading ? ` · ${s.heading}` : ''}</span>
            </button>
          ))}
        </div>
      )}
      {addable.length > 0 && (
        <Select size="small" displayEmpty value="" disabled={busy} MenuProps={menuProps} sx={{ mt: 0.5, ...selectSx }}
          onChange={(e) => { const id = String(e.target.value); if (id) void set({ slides: [...n.slides.map((s) => s.id), id] }, t('add slide')); }}>
          <MenuItem value="" disabled sx={{ fontSize: 12 }}>{t('Add a slide…')}</MenuItem>
          {addable.map((s) => {
            const page = s.cover ? t('cover') : s.hidden ? t('hidden s{slide}', { slide: s.slide }) : `p.${s.page}`;
            const heading = s.heading || `#${s.id}`;
            return (
              <MenuItem key={s.id} value={s.id} sx={{ fontSize: 12 }}>
                {s.node && s.named ? t('{page} · {heading} (in {node})', { page, heading, node: byId.get(s.node)?.num || s.node }) : `${page} · ${heading}`}
              </MenuItem>
            );
          })}
        </Select>
      )}

      {fieldKeys.map((k) => (
        <React.Fragment key={k}>
          <div className="mdp-story-insp-label">{k}</div>
          <FieldEdit value={n.fields[k] || ''} label={k}
            placeholder={QUESTION_LABEL.test(k) ? (lang === 'en' ? 'What the audience asks at this point' : 'この場面で聴衆が持つ問い') : ''}
            onCommit={(v) => void set({ fields: { [k]: v || null } }, k)} />
        </React.Fragment>
      ))}

      <div className="mdp-story-insp-label">{t('Main line')}</div>
      {mainIn.map((e) => (
        <div key={`i${e.from}`} className="mdp-story-arrow">
          <span className="sym main">←</span>
          <button type="button" className="to" onClick={() => onSelect({ kind: 'node', id: e.from })}>{nodeName(byId.get(e.from), e.from)}</button>
          {e.implicit && <span className="lab">{t('written order')}</span>}
        </div>
      ))}
      {mainOut.map((e) => (
        <div key={`o${e.to}`} className="mdp-story-arrow">
          <span className="sym main">→</span>
          <button type="button" className="to" onClick={() => byId.has(e.to) && onSelect({ kind: 'node', id: e.to })}>{nodeName(byId.get(e.to), e.to)}</button>
          {e.label && <span className="lab">（{e.label}）</span>}
          <button type="button" className="x" aria-label={t('Remove the arrow')} disabled={busy} onClick={() => void apply([{ op: 'removeEdge', from: n.id, to: e.to, type: 'main' }], t('remove arrow'))}>✕</button>
        </div>
      ))}
      {!mainIn.length && !mainOut.length && <div className="mdp-ai-hint">{t('Not on the main line.')}</div>}
      {others.length > 0 && (
        <Select size="small" displayEmpty value="" disabled={busy} MenuProps={menuProps} sx={{ mt: 0.5, ...selectSx }}
          onChange={(e) => { const to = String(e.target.value); if (to) void apply([{ op: 'addEdge', from: n.id, to, type: 'main' }], t('main arrow')); }}>
          <MenuItem value="" disabled sx={{ fontSize: 12 }}>{t('Then goes on to…')}</MenuItem>
          {others.filter((x) => !mainOut.some((e) => e.to === x.id)).map((x) => <MenuItem key={x.id} value={x.id} sx={{ fontSize: 12 }}>{nodeName(x, x.id)}</MenuItem>)}
        </Select>
      )}

      <div className="mdp-story-insp-label">{t('Relations')}</div>
      {relOut.map((e) => (
        <div key={`r${e.to}`} className="mdp-story-arrow">
          <span className="sym rel">⇢</span>
          <button type="button" className="to" onClick={() => onSelect({ kind: 'edge', from: n.id, to: e.to, type: 'related' })}>{nodeName(byId.get(e.to), e.to)}</button>
          {e.label && <span className="lab">（{e.label}）</span>}
          <button type="button" className="x" aria-label={t('Remove the relation')} disabled={busy} onClick={() => void apply([{ op: 'removeEdge', from: n.id, to: e.to, type: 'related' }], t('remove relation'))}>✕</button>
        </div>
      ))}
      {relIn.map((e) => (
        <div key={`ri${e.from}`} className="mdp-story-arrow" style={{ opacity: 0.75 }}>
          <span className="sym rel">⇠</span>
          <button type="button" className="to" onClick={() => onSelect({ kind: 'edge', from: e.from, to: n.id, type: 'related' })}>{nodeName(byId.get(e.from), e.from)}</button>
          {e.label && <span className="lab">（{e.label}）</span>}
        </div>
      ))}
      {others.length > 0 && (
        <div style={{ display: 'flex', gap: 4, marginTop: 4, alignItems: 'center' }}>
          <TextField size="small" value={relLabel} placeholder={lang === 'en' ? 'label (premise…)' : 'ラベル（前提・回収…）'} onChange={(e) => setRelLabel(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()} sx={{ width: 120, ...sx }} inputProps={{ 'aria-label': t('Relation label') }} />
          <Select size="small" displayEmpty value="" disabled={busy} MenuProps={menuProps} sx={{ flex: 1, minWidth: 0, ...selectSx }}
            onChange={(e) => { const to = String(e.target.value); if (to) { void apply([{ op: 'addEdge', from: n.id, to, type: 'related', ...(relLabel.trim() ? { label: relLabel.trim() } : {}) }], t('relation')); setRelLabel(''); } }}>
            <MenuItem value="" disabled sx={{ fontSize: 12 }}>{t('Relates to…')}</MenuItem>
            {others.filter((x) => !relOut.some((e) => e.to === x.id)).map((x) => <MenuItem key={x.id} value={x.id} sx={{ fontSize: 12 }}>{nodeName(x, x.id)}</MenuItem>)}
          </Select>
        </div>
      )}

      {findings.length > 0 && (
        <>
          <div className="mdp-story-insp-label">{t('Analysis')}</div>
          {findings.map((f, i) => (
            <div key={i} className="mdp-story-finding" style={{ cursor: 'pointer' }} onClick={() => onFinding(f)}>
              <span className={`lv ${f.level}`}>{f.level === 'error' ? '✗' : f.level === 'warn' ? '⚠' : 'i'}</span><span>{f.text}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
};

const EdgeInspector: React.FC<Props & { edge: StoryView['edges'][number]; byId: Map<string, StoryNode> }> = ({ edge: e, byId, busy, apply, onSelect }) => {
  useLang();
  const isMain = e.type === 'main';
  return (
    <div className="mdp-story-insp">
      <div className="mdp-story-insp-head">
        <span className="t">{isMain ? t('Main line arrow') : t('Relation')}</span>
        <Tooltip title={t('Remove the arrow')}>
          <span>
            <Button size="small" color="inherit" disabled={busy} onClick={() => { void apply([{ op: 'removeEdge', from: e.from, to: e.to, type: e.type }], t('remove arrow')); onSelect(null); }}
              sx={{ minWidth: 0, p: 0.25, color: 'var(--app-text-muted)' }}><DeleteOutlineIcon sx={{ fontSize: 17 }} /></Button>
          </span>
        </Tooltip>
      </div>
      <div className="mdp-story-arrow">
        <span className="sym">{t('from')}</span>
        <button type="button" className="to" onClick={() => onSelect({ kind: 'node', id: e.from })}>{nodeName(byId.get(e.from), e.from)}</button>
      </div>
      <div className="mdp-story-arrow">
        <span className={`sym ${isMain ? 'main' : 'rel'}`}>{isMain ? '→' : '⇢'}</span>
        <button type="button" className="to" onClick={() => onSelect({ kind: 'node', id: e.to })}>{nodeName(byId.get(e.to), e.to)}</button>
      </div>
      {e.implicit && <div className="mdp-ai-hint" style={{ marginTop: 4 }}>{t('This file has no 次 / next lines: its main line is the written order. A change to an arrow writes the order out first.')}</div>}
      <div className="mdp-story-insp-label">{t('Kind of arrow')}</div>
      <div className="mdp-story-kinds">
        <button type="button" className={isMain ? 'on' : ''} style={{ '--kind': '#6b7280' } as React.CSSProperties} disabled={busy || isMain}
          onClick={() => { void apply([{ op: 'setEdge', from: e.from, to: e.to, type: e.type, newType: 'main' }], t('to main line')); onSelect({ kind: 'edge', from: e.from, to: e.to, type: 'main' }); }}>{t('Main line (solid)')}</button>
        <button type="button" className={!isMain ? 'on' : ''} style={{ '--kind': '#9b7fd4' } as React.CSSProperties} disabled={busy || !isMain}
          onClick={() => { void apply([{ op: 'setEdge', from: e.from, to: e.to, type: e.type, newType: 'related' }], t('to relation')); onSelect({ kind: 'edge', from: e.from, to: e.to, type: 'related' }); }}>{t('Relation (dashed)')}</button>
      </div>
      <div className="mdp-story-insp-label">{t('Label')}</div>
      <FieldEdit value={e.label || ''} multiline={false} label={t('Arrow label')} placeholder={isMain ? t('e.g. so / but') : t('e.g. 前提 / 回収 / premise')}
        onCommit={(v) => void apply([{ op: 'setEdge', from: e.from, to: e.to, type: e.type, label: v }], t('label'))} />
      <div className="mdp-ai-hint" style={{ marginTop: 8 }}>
        {isMain ? t('The main line is the argument the audience follows, slide after slide. Keep it one line where you can; a branch or a loop is harder to follow.') : t('A relation is a link off the main line — a premise met earlier, a foreshadowing taken up later. It never moves a node.')}
      </div>
    </div>
  );
};

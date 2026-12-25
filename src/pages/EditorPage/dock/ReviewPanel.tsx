import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton, MenuItem, Tab, Tabs, TextField, Tooltip } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import ReplayIcon from '@mui/icons-material/Replay';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ReplyIcon from '@mui/icons-material/Reply';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import CameraAltOutlinedIcon from '@mui/icons-material/CameraAltOutlined';
import PushPinIcon from '@mui/icons-material/PushPin';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import { setReviewPinsShown, useReviewPins } from '../../../features/review/reviewPinsStore';
import { usePreview } from './DockContext';
import { splitMarkdownToBlocks } from '../../../features/slide/parser/slideParser';
import { countItems, deckChanges, lineDiff, loopCommand, readinessChecks, type ClaudeReviewKit, type LocatedItem, type ReadinessCheck, type ReadinessFix, type ReadinessInput, type ReviewDecision, type SlideChange, type SlideFact } from '../../../features/review/reviewModel';
import { apiClient } from '../../../api/apiClient';
import { REVIEW_SHOW_EVENT, SNAPSHOT_ELSEWHERE } from '../../../features/review/useDeckReview';
import { REVIEW_COLORS, itemColor, slideLabel } from '../../../features/review/reviewPlace';
import { RichText } from '../../../features/review/RichText';
import { N_, t, tc, tRich, translate, useLang, type Lang } from '../../../i18n';

const TAB_KEY = 'mdp.review.tab';
const blocksOf = (text: string) => splitMarkdownToBlocks(text).map((b) => b.rawContent);
const muted: React.CSSProperties = { color: 'var(--app-text-muted)', fontSize: 12 };
// The person's judgment of an AI's finding (reviewModel applyDecision): the reviser and
// the next reviewer follow it.
const DECISION_BUTTONS: [ReviewDecision, string, string][] = [
  ['fix', N_('Fix'), N_('Fix it: the reviser does it first, right after your own comments')],
  ['later', N_('Later'), N_('Not now: it stays open, and the reviser leaves it alone')],
  ['skip', N_("Won't fix"), N_('Will not fix: it is closed, and the reviewer does not raise this kind again — say why')],
];
const DECISION_LABEL: Record<ReviewDecision, string> = { fix: N_('you: fix'), later: N_('later'), skip: N_("won't fix") };
// the aspects shown on a card (their words are marked in reviewPlace REVIEW_WORDS)
const ASPECTS = new Set(['clarity', 'uptake', 'accuracy', 'effect', 'flow', 'style', 'other']);
// a changed slide's state in the Changes tab
const CHANGE_STATUS: Record<string, string> = { changed: N_('changed'), added: N_('added'), removed: N_('removed') };

/** The Review panel: the previewed deck's findings (the person's comments, an AI
 *  reviewer's, the AI's questions) by slide, and what changed since a snapshot, with a
 *  slide put back. (Its Flow tab gave way to the Story panel on 2026-12-17.) `focusId`
 *  = the item whose pin was clicked on the preview. */
export const ReviewSection: React.FC<{ focusId: string | null }> = ({ focusId }) => {
  useLang();
  const p = usePreview();
  const r = p.review;
  const [tab, setTab] = useState<'findings' | 'changes'>(() => {
    try { return localStorage.getItem(TAB_KEY) === 'changes' ? 'changes' : 'findings'; } catch { return 'findings'; }
  });
  const pickTab = (t: typeof tab) => { setTab(t); try { localStorage.setItem(TAB_KEY, t); } catch { /* ignore */ } };
  // A pin clicked on the preview: its item, shown (adjusted while rendering).
  const [seenFocus, setSeenFocus] = useState(focusId);
  if (seenFocus !== focusId) {
    setSeenFocus(focusId);
    if (focusId) setTab('findings');
  }

  if (!r) {
    return <div style={{ padding: 14, ...muted }}>{tRich('Preview a deck (<0>*.slide.md</0>) to see its review: your comments, an AI reviewer\'s findings, what changed since a snapshot.', { 0: <code /> })}</div>;
  }
  const open = r.items.filter((x) => x.status === 'open').length;
  return (
    <div className="mdp-review-panel" style={{ height: '100%', display: 'flex', flexDirection: 'column', color: 'var(--app-text)', background: 'var(--app-bg-panel)' }}>
      <Tabs value={tab} onChange={(_, v) => pickTab(v)} variant="fullWidth" sx={{ minHeight: 34, borderBottom: '1px solid var(--app-border)', '& .MuiTab-root': { minHeight: 34, minWidth: 0, px: 1, py: 0.5, textTransform: 'none', fontSize: 13, whiteSpace: 'nowrap' } }}>
        <Tab value="findings" label={open ? t('Findings ({n})', { n: open }) : t('Findings')} />
        <Tab value="changes" label={t('Changes')} />
      </Tabs>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {tab === 'findings' && <FindingsTab focusId={focusId} />}
        {tab === 'changes' && <ChangesTab />}
      </div>
    </div>
  );
};

// ---- an AI review: what it needs, the command for Claude Code ---------------------------------

const AI_BOX_KEY = 'mdp.review.aiBox';
const FIX_LABEL: Record<ReadinessFix, string> = { loop: N_('the loop does it'), 'loop + you': N_('the loop drafts it, you confirm'), you: N_('you'), optional: N_('optional') };
// the readiness checks' names as shown (reviewModel readinessChecks gives them in English)
const CHECK_NAME: Record<string, string> = {
  audience: N_('audience'), skills: N_('skills'), story: N_('story'),
  snapshot: N_('snapshot'), 'Claude Code kit': N_('Claude Code kit'),
};

/** A readiness check's note in the UI's language. reviewModel words it in English — the words of the
 *  MCP tool review_readiness, kept equal to app/review.cjs — so it is worded again here, from the
 *  same input (KEEP IN STEP with readinessChecks). */
function readinessNote(lang: Lang, c: ReadinessCheck, inp: ReadinessInput): string {
  if (lang === 'en') return c.note;
  const sep = tc('list separator', ', ');
  const personas = inp.personas || [];
  const s = inp.story;
  switch (c.item) {
    case 'audience':
      return personas.length
        ? t('{n} persona(s) from {dir}: {names}', { n: personas.length, dir: personas[0].configDir, names: personas.map((x) => (x.primary ? t('{name} (primary)', { name: x.name }) : x.name)).join(sep) })
        : t('No persona for this folder: the loop drafts one from the course\'s skill and decks, and the person confirms it (write_audience).');
    case 'skills':
      return c.ok ? c.note : t('No slide skill or slide paradigm in this folder\'s chain: the reviewer judges by the generic spec only.');
    case 'story': {
      if (!s || (!s.steps && !(s.noRoute && s.tagged))) {
        return s && s.legacyFlow
          ? t('The story is still in the old flow file: the loop moves it into the deck first (patch_story importFlow).')
          : t('No story in the deck: the loop has the reviser write one from the deck first (patch_story).');
      }
      if (s.oldBeats) return t('The story is in the old form ({n} @beat mark(s)): the loop converts it to steps first (patch_story convertBeats).', { n: s.oldBeats });
      if (s.noRoute && !s.steps) {
        if (!c.ok) return t('No route, {n} tagged node(s): {e} error(s)', { n: s.tagged || 0, e: s.errors });
        return s.warnings ? t('No route, {n} tagged node(s), {w} warning(s)', { n: s.tagged || 0, w: s.warnings }) : t('No route, {n} tagged node(s), clean', { n: s.tagged || 0 });
      }
      if (c.ok) return s.warnings ? t('{n} step(s), {w} warning(s)', { n: s.steps, w: s.warnings }) : t('{n} step(s), clean', { n: s.steps });
      const problems = [
        s.errors ? t('{n} error(s)', { n: s.errors }) : '',
        s.inNoStep ? t('{n} slide(s) on no step', { n: s.inNoStep }) : '',
      ].filter(Boolean);
      return t('{n} step(s): {problems}', { n: s.steps, problems: problems.join(tc('list separator', '; ')) });
    }
    case 'snapshot':
      return inp.lastSnapshot ? t('last: "{label}" ({at})', { label: inp.lastSnapshot.label, at: inp.lastSnapshot.at }) : t('None yet: the loop takes one before it starts.');
    case 'Claude Code kit':
      if (!inp.kit) return c.note;
      return c.ok ? t('the reviewer, the reviser and the loop skill are installed in {home}', { home: inp.kit.home })
        : inp.kit.state === 'missing' ? t('Not installed in {home}: install it from MDP\'s Review panel (AI review → Install).', { home: inp.kit.home })
          : t('Different from this MDP\'s in {home}: install it from MDP\'s Review panel (AI review → Install).', { home: inp.kit.home });
    default:
      return c.note;
  }
}

/** Is the deck ready for an AI review (the reviewer / reviser subagents in Claude Code)?
 *  The same checks as the MCP tool review_readiness, the command to paste, and the
 *  Claude Code kit installed from here (desktop). Open when something waits for the
 *  person, unless they closed it. */
const AiReviewBox: React.FC = () => {
  const lang = useLang();
  const p = usePreview();
  const r = p.review!;
  const [kit, setKit] = useState<ClaudeReviewKit | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const [pref, setPref] = useState<boolean | null>(() => { try { const v = localStorage.getItem(AI_BOX_KEY); return v === '1' ? true : v === '0' ? false : null; } catch { return null; } });
  useEffect(() => {
    let live = true;
    const get = () => { apiClient.claudeReviewKit('status').then((k) => { if (live) setKit(k); }, () => {}); };
    get();
    window.addEventListener('focus', get);
    return () => { live = false; window.removeEventListener('focus', get); };
  }, []);
  // the newest snapshot THIS computer has (one taken on another computer cannot be compared here)
  const last = useMemo(() => [...r.file.snapshots].reverse().find((s) => !r.snapshotsHere || r.snapshotsHere[s.id] !== false), [r.file.snapshots, r.snapshotsHere]);
  const input = useMemo<ReadinessInput>(() => ({
    personas: r.audience, skills: [...r.skills, ...r.paradigms], story: r.story ? r.story.check : null, lastSnapshot: last ? { label: last.label, at: last.at } : null, kit,
  }), [r.audience, r.skills, r.paradigms, r.story, last, kit]);
  const { checks, canStart } = useMemo(() => readinessChecks(input), [input]);
  const todo = checks.filter((c) => !c.ok && c.fix !== 'optional');
  const open = pref ?? todo.length > 0;
  const command = loopCommand(r.deckPath);
  const toggle = () => { const v = !open; setPref(v); try { localStorage.setItem(AI_BOX_KEY, v ? '1' : '0'); } catch { /* not remembered */ } };
  const copy = async () => {
    try { await navigator.clipboard.writeText(command); setSaid(t('Copied — paste it into Claude Code')); }
    catch { setSaid(command); }
    window.setTimeout(() => setSaid(''), 4000);
  };
  const install = async () => {
    setBusy(true);
    try {
      const k = await apiClient.claudeReviewKit('install');
      setKit(k);
      setSaid(k && k.backedUp && k.backedUp.length ? t('Installed (your previous copy kept in {home}/{folder})', { home: k.home, folder: k.backedUp[0].split(/[\\/]/).slice(0, 3).join('/') }) : t('Installed'));
    } catch (e) { setSaid(t('Could not install: {error}', { error: (e as Error)?.message || e })); }
    setBusy(false);
  };
  return (
    <div className="mdp-ai-review" style={{ border: '1px solid var(--app-border)', borderRadius: 6, padding: '5px 8px', marginBottom: 8, background: 'var(--app-bg-elevated)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button type="button" onClick={toggle} className="mdp-ai-review-toggle" style={{ all: 'unset', cursor: 'pointer', fontSize: 12.5, fontWeight: 700 }}>
          {open ? '▾ ' : '▸ '}{t('AI review')}
        </button>
        <span className="mdp-ai-review-state" style={{ fontSize: 11, padding: '0 6px', borderRadius: 8, color: '#fff', background: !canStart ? '#e53935' : todo.length ? '#fb8c00' : '#43a047' }}>
          {!canStart ? t('needs you') : (todo.length ? todo.length > 1 ? t('{n} left — the loop does them', { n: todo.length }) : t('{n} left — the loop does it', { n: todo.length }) : t('ready'))}
        </span>
        <div style={{ flex: 1 }} />
        <Tooltip title={t('Copy "{command}" — paste it into Claude Code (a session with the MDP tools): a reviewer reads the deck as the students would, a reviser fixes, a few rounds, then a report', { command })}>
          <Button size="small" onClick={() => void copy()} className="mdp-ai-review-copy" sx={{ textTransform: 'none', minWidth: 0, py: 0 }}>{t('Copy command')}</Button>
        </Tooltip>
      </div>
      {said && <div style={{ fontSize: 11.5, marginTop: 3, color: 'var(--app-text-secondary)', wordBreak: 'break-all' }}>{said}</div>}
      {open && (
        <div style={{ marginTop: 4 }}>
          {checks.map((c) => (
            <div key={c.item} className="mdp-ai-review-check" data-ok={c.ok ? '1' : '0'} style={{ display: 'flex', gap: 6, fontSize: 12, margin: '2px 0', alignItems: 'baseline' }}>
              <span style={{ width: 12, flexShrink: 0, color: c.ok ? '#43a047' : c.fix === 'optional' ? 'var(--app-text-muted)' : c.fix === 'you' ? '#e53935' : '#fb8c00' }}>{c.ok ? '✓' : c.fix === 'optional' ? '–' : '✗'}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{CHECK_NAME[c.item] ? t(CHECK_NAME[c.item]) : c.item}</b> <span style={{ color: 'var(--app-text-secondary)' }}>{readinessNote(lang, c, input)}</span>
                {!c.ok && c.fix && <span style={{ ...muted, fontSize: 11 }}> ({t(FIX_LABEL[c.fix])})</span>}
              </span>
              {c.item === 'Claude Code kit' && !c.ok && (
                <Button size="small" variant="outlined" disabled={busy} onClick={() => void install()} className="mdp-ai-review-install" sx={{ textTransform: 'none', minWidth: 0, py: 0, flexShrink: 0 }}>{t('Install')}</Button>
              )}
            </div>
          ))}
          <div style={{ ...muted, fontSize: 11, marginTop: 3 }}>
            {t('Paste the command into Claude Code. The loop takes a snapshot, makes what is missing (asking you to confirm a persona), has the reviewer read the deck as its students and the reviser fix it, and reports; its findings and changes show up here.')}
          </div>
        </div>
      )}
    </div>
  );
};

// ---- findings ------------------------------------------------------------------------------

const FindingsTab: React.FC<{ focusId: string | null }> = ({ focusId }) => {
  useLang();
  const p = usePreview();
  const r = p.review!;
  const [all, setAll] = useState(false);
  const shown = useMemo(() => r.items.filter((x) => all || x.status === 'open'), [r.items, all]);
  const bySlide = useMemo(() => {
    const m = new Map<number, LocatedItem[]>();
    for (const it of shown) { const k = it.slide || 0; m.set(k, [...(m.get(k) || []), it]); }
    return [...m.entries()];
  }, [shown]);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusId) return;
    const el = rootRef.current?.querySelector(`[data-review-id="${focusId}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [focusId, shown]);
  const counts = countItems(r.file);
  const pins = useReviewPins();
  return (
    <div ref={rootRef} style={{ padding: '8px 10px' }}>
      <AiReviewBox />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={muted}>{[
          t('{n} open', { n: counts.open }),
          counts.major ? t('{n} major', { n: counts.major }) : '',
          counts.questions ? (counts.questions > 1 ? t('{n} questions', { n: counts.questions }) : t('{n} question', { n: counts.questions })) : '',
          counts.toDecide ? t('{n} to decide', { n: counts.toDecide }) : '',
          counts.later ? t('{n} later', { n: counts.later }) : '',
        ].filter(Boolean).join(' · ')}</span>
        <div style={{ flex: 1 }} />
        <Tooltip title={pins ? t('Pins shown on the slide — where each open finding / comment points (preview only). Click to hide') : t('Pins hidden. Click to show where each open finding / comment points on the slide (preview only)')}>
          <IconButton size="small" onClick={() => setReviewPinsShown(!pins)} className="mdp-review-pins-toggle" aria-pressed={pins} sx={{ p: 0.4, color: pins ? 'var(--app-accent)' : 'var(--app-text-muted)' }}>
            {pins ? <PushPinIcon sx={{ fontSize: 17 }} /> : <PushPinOutlinedIcon sx={{ fontSize: 17 }} />}
          </IconButton>
        </Tooltip>
        <Button size="small" onClick={() => setAll((v) => !v)} sx={{ textTransform: 'none', minWidth: 0 }}>{all ? t('Open only') : t('Show all')}</Button>
      </div>
      <div className="mdp-review-legend" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 10px', marginBottom: 8, ...muted, fontSize: 11 }}>
        {Object.values(REVIEW_COLORS).map((c) => (
          <span key={c.short} title={t(c.label)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'help' }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: c.color, display: 'inline-block' }} />{t(c.short)}
          </span>
        ))}
        <span>{t('· click a card: its place on the slide')}</span>
      </div>
      {!shown.length && <div style={{ ...muted, padding: '10px 2px' }}>{r.items.length ? t('Nothing open.') : t('No findings yet. Right-click a slide in the preview → "Add comment…", or let an AI reviewer add findings (add_review).')}</div>}
      {bySlide.map(([slide, list]) => {
        const fact = slide ? r.facts[slide - 1] : undefined;
        return (
          <div key={slide} style={{ marginBottom: 10 }}>
            <button
              type="button" className="mdp-review-slide" onClick={() => slide && p.gotoSlide?.(slide - 1)}
              style={{ all: 'unset', cursor: slide ? 'pointer' : 'default', display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--app-text-secondary)', margin: '4px 0' }}
              title={slide ? t('Show this slide') : undefined}
            >
              {slideLabel(slide || null, fact)}{fact?.heading ? ` — ${fact.heading}` : ''}
            </button>
            {list.map((it) => <FindingCard key={it.id} it={it} n={r.items.filter((x) => x.status === 'open' && x.slide === it.slide).findIndex((x) => x.id === it.id) + 1} focused={it.id === focusId} />)}
          </div>
        );
      })}
    </div>
  );
};

const FindingCard: React.FC<{ it: LocatedItem; n: number; focused: boolean }> = ({ it, n, focused }) => {
  useLang();
  const p = usePreview();
  const r = p.review!;
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState('');
  const [hint, setHint] = useState<string>(N_('Reply…')); // a key, translated where shown
  const color = itemColor(it);
  const done = it.status !== 'open';
  // an AI's finding: the person judges it (fix / later / won't fix)
  const judged = it.kind === 'finding' && it.by !== 'human';
  const decide = (d: ReviewDecision) => {
    const next = it.decision === d ? null : d;
    void r.update(it.id, { decision: next });
    if (next === 'later' || next === 'skip') { setHint(next === 'skip' ? N_('Why not? (the reviewer will not raise this kind again)') : N_('Why not now? (optional)')); setReplying(true); }
  };
  const sendReply = () => { if (reply.trim()) { void r.update(it.id, { reply }); setReply(''); setReplying(false); } };
  // a click on the card (not on its buttons, a link or the reply box, nor the end of a
  // text selection): the preview goes to its slide and flashes what it points at
  const showOnSlide = (e: React.MouseEvent) => {
    if (!it.slide || (e.target as HTMLElement).closest('button, a, input, textarea, [role="button"]')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    p.gotoSlide?.(it.slide - 1);
    window.dispatchEvent(new CustomEvent(REVIEW_SHOW_EVENT, { detail: { id: it.id } }));
  };
  return (
    <div
      data-review-id={it.id}
      onClick={showOnSlide}
      style={{
        border: `1px solid ${focused ? color : 'var(--app-border)'}`, borderLeft: `4px solid ${color}`, borderRadius: 6, padding: '6px 8px', marginBottom: 6,
        background: focused ? 'var(--app-accent-soft)' : 'var(--app-bg-elevated)', opacity: done ? 0.6 : it.decision === 'later' ? 0.75 : 1, cursor: it.slide ? 'pointer' : 'default',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--app-text-muted)' }}>
        {!done && n > 0 && <span style={{ background: color, color: '#fff', borderRadius: 10, padding: '0 6px', fontWeight: 700 }}>{n}</span>}
        <span>{it.kind === 'question' ? t('question') : (it.by === 'human' ? t('you') : it.by)}</span>
        <span>· {ASPECTS.has(it.aspect) ? t(it.aspect) : ''}</span>
        {it.severity !== 'minor' && <span>· {t(it.severity)}</span>}
        {it.round ? <span>{t('· round {round}', { round: it.round })}</span> : null}
        {it.moved && <span title={t('Its slide was found again by a guess (the slide changed)')}>· ?</span>}
        {it.decision && <span className="mdp-review-decision-label" style={{ fontWeight: 700 }}>· {t(DECISION_LABEL[it.decision])}</span>}
        {done && it.decision !== 'skip' && <span style={{ fontWeight: 700 }}>· {t(it.status)}</span>}
        <div style={{ flex: 1 }} />
        <Tooltip title={it.rule ? t('A rule to keep (the AI records it in the skill)') : t('Keep as a rule')}>
          <IconButton size="small" onClick={() => void r.update(it.id, { rule: !it.rule })} sx={{ p: 0.25, color: it.rule ? '#f9a825' : 'inherit' }}>
            {it.rule ? <StarIcon sx={{ fontSize: 16 }} /> : <StarBorderIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        </Tooltip>
        <Tooltip title={t('Reply')}><IconButton size="small" onClick={() => setReplying((v) => !v)} sx={{ p: 0.25 }}><ReplyIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
        {done
          ? <Tooltip title={t('Open again')}><IconButton size="small" onClick={() => void r.update(it.id, { status: 'open' })} sx={{ p: 0.25 }}><ReplayIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
          : <Tooltip title={t('Done')}><IconButton size="small" onClick={() => void r.update(it.id, { status: it.kind === 'question' ? 'answered' : 'resolved' })} sx={{ p: 0.25 }}><CheckIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>}
        <Tooltip title={t('Delete')}><IconButton size="small" onClick={() => void r.remove(it.id)} sx={{ p: 0.25 }}><DeleteOutlineIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
      </div>
      {(it.at.target || it.at.quote) && (
        <div style={{ fontSize: 11.5, color: 'var(--app-text-secondary)', marginTop: 2, wordBreak: 'break-all' }}>
          {it.at.target ? it.at.target : ''}{it.at.quote ? <> 「<RichText text={it.at.quote} />」</> : ''}
        </div>
      )}
      <div style={{ fontSize: 13, marginTop: 3 }}><RichText block text={it.text} /></div>
      {it.suggestion && (
        <div style={{ display: 'flex', gap: 4, fontSize: 12.5, marginTop: 3, color: 'var(--app-text-secondary)' }}>
          <span>→</span><RichText block text={it.suggestion} />
        </div>
      )}
      {judged && (!done || it.decision === 'skip') && (
        <div className="mdp-review-decision" style={{ display: 'flex', gap: 4, marginTop: 5, alignItems: 'center' }}>
          <span style={{ ...muted, fontSize: 11 }}>{t('Your call:')}</span>
          {DECISION_BUTTONS.map(([d, label, tip]) => (
            <Tooltip key={d} title={t(tip)}>
              <Button
                size="small" variant={it.decision === d ? 'contained' : 'outlined'} onClick={() => decide(d)}
                className={`mdp-review-decide mdp-review-decide-${d}`} aria-pressed={it.decision === d}
                sx={{ textTransform: 'none', minWidth: 0, py: 0, px: 0.75, fontSize: 11.5, lineHeight: 1.6 }}
              >{t(label)}</Button>
            </Tooltip>
          ))}
        </div>
      )}
      {it.thread.map((t, i) => (
        <div key={i} style={{ display: 'flex', gap: 4, fontSize: 12.5, marginTop: 4, paddingLeft: 8, borderLeft: '2px solid var(--app-border-strong)' }}>
          <span style={{ fontWeight: 700, flexShrink: 0 }}>{t.by === 'human' ? translate('you') : t.by}:</span><RichText block text={t.text} />
        </div>
      ))}
      {replying && (
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <TextField
            size="small" fullWidth multiline autoFocus placeholder={t(hint)} value={reply} onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendReply(); } }}
          />
          <Button size="small" variant="contained" onClick={sendReply} disabled={!reply.trim()}>{t('Send')}</Button>
        </div>
      )}
    </div>
  );
};

// ---- changes -------------------------------------------------------------------------------

const ChangesTab: React.FC = () => {
  useLang();
  const p = usePreview();
  const r = p.review!;
  const snaps = useMemo(() => [...r.file.snapshots].reverse(), [r.file.snapshots]);
  // a snapshot's text is kept on the computer that took it: by default the newest one HERE
  const here = r.snapshotsHere;
  const isHere = (id: string) => !here || here[id] !== false;
  const noneHere = !!here && snaps.length > 0 && snaps.every((s) => here[s.id] === false);
  const [sel, setSel] = useState<string>('');
  const [base, setBase] = useState<{ id: string; text: string } | null>(null);
  const [err, setErr] = useState<{ id: string; text: string; elsewhere: boolean } | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const want = (sel && isHere(sel) ? sel : '') || snaps.find((s) => isHere(s.id))?.id || '';
  useEffect(() => {
    if (!want) return undefined;
    let alive = true;
    r.readSnapshot(want).then(
      (text) => { if (alive) { setBase({ id: want, text }); setErr(null); } },
      (e) => { if (alive) setErr({ id: want, text: String(e?.message || e), elsewhere: e?.code === SNAPSHOT_ELSEWHERE }); },
    );
    return () => { alive = false; };
  }, [want, r]);
  const shownErr = err && err.id === want ? err : null;
  const now = p.reviewEdit?.deckText() ?? null;
  const changes: SlideChange[] = useMemo(() => (base && base.id === want && now != null ? deckChanges(blocksOf(base.text), blocksOf(now)) : []), [base, want, now]);
  const snapshotNow = () => {
    const text = p.reviewEdit?.deckText();
    if (text == null) return;
    void r.takeSnapshot(label || `by hand ${new Date().toLocaleString()}`, text).then(() => { setLabel(''); setSel(''); });
  };
  const rowKey = (c: SlideChange) => `${c.status}:${c.slide ?? ''}:${c.oldSlide ?? ''}`;
  return (
    <div style={{ padding: '8px 10px' }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <TextField size="small" placeholder={t('Snapshot label')} value={label} onChange={(e) => setLabel(e.target.value)} sx={{ flex: 1, '& input': { fontSize: 12.5, py: 0.6 } }} />
        <Tooltip title={now == null ? t('Open the deck in the editor first') : t('Keep the deck as it is now, to compare with later')}>
          <span><Button size="small" startIcon={<CameraAltOutlinedIcon />} onClick={snapshotNow} disabled={now == null} sx={{ textTransform: 'none' }}>{t('Snapshot')}</Button></span>
        </Tooltip>
      </div>
      {!snaps.length && <div style={{ ...muted, padding: '6px 2px' }}>{t('No snapshot yet. Take one before an AI revises the deck (it does so itself in a review loop: snapshot_deck) — then the changes show here.')}</div>}
      {noneHere && (
        <div className="mdp-review-snap-elsewhere" style={{ ...muted, padding: '6px 2px' }}>
          {t('This deck\'s snapshots were taken on another computer — a snapshot\'s text is kept on the computer that took it. Take a snapshot here to compare from now on.')}
        </div>
      )}
      {!!snaps.length && !noneHere && (
        <TextField select size="small" fullWidth label={t('Since')} value={want} onChange={(e) => setSel(e.target.value)} sx={{ mb: 1, '& .MuiSelect-select': { fontSize: 12.5, py: 0.8 } }}>
          {snaps.map((s) => (
            <MenuItem key={s.id} value={s.id} disabled={!isHere(s.id)} sx={{ fontSize: 12.5 }}>
              {s.label || s.id} · {new Date(s.at).toLocaleString()}{s.by ? ` · ${s.by}` : ''}{isHere(s.id) ? '' : t(' · on another computer')}
            </MenuItem>
          ))}
        </TextField>
      )}
      {shownErr && <div style={shownErr.elsewhere ? muted : { color: 'var(--app-danger)', fontSize: 12 }}>{shownErr.text}</div>}
      {!!snaps.length && !noneHere && now == null && <div style={muted}>{t('Open the deck in the editor to compare and put slides back.')}</div>}
      {!!snaps.length && now != null && base && base.id === want && !changes.length && <div style={muted}>{t('No change since this snapshot.')}</div>}
      {changes.map((c) => {
        const k = rowKey(c);
        const fact: SlideFact | undefined = c.slide ? r.facts[c.slide - 1] : undefined;
        const tag = c.status === 'changed' ? '#fb8c00' : c.status === 'added' ? '#43a047' : '#e53935';
        return (
          <div key={k} className="mdp-review-change" style={{ border: '1px solid var(--app-border)', borderLeft: `4px solid ${tag}`, borderRadius: 6, padding: '5px 8px', marginBottom: 6, background: 'var(--app-bg-elevated)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button type="button" onClick={() => setOpenRow((v) => (v === k ? null : k))} style={{ all: 'unset', cursor: 'pointer', flex: 1, fontSize: 12.5 }}>
                <b>{CHANGE_STATUS[c.status] ? t(CHANGE_STATUS[c.status]) : c.status}</b> · {c.status === 'removed' ? t('was slide {oldSlide}', { oldSlide: c.oldSlide }) : slideLabel(c.slide ?? null, fact)}{c.heading ? ` — ${c.heading}` : ''}
              </button>
              {c.slide && <Button size="small" onClick={() => p.gotoSlide?.(c.slide! - 1)} sx={{ textTransform: 'none', minWidth: 0, fontSize: 12 }}>{t('Show')}</Button>}
              <Tooltip title={c.status === 'added' ? t('Take this slide out (undo with Ctrl+Z)') : t('Put the snapshot\'s version back (undo with Ctrl+Z)')}>
                <Button size="small" onClick={() => p.reviewEdit?.putBack(c)} sx={{ textTransform: 'none', minWidth: 0, fontSize: 12 }}>{c.status === 'added' ? t('Remove') : t('Put back')}</Button>
              </Tooltip>
            </div>
            {openRow === k && (
              <pre style={{ margin: '6px 0 0', fontSize: 11.5, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 320, overflow: 'auto' }}>
                {lineDiff(c.before, c.after).map((d, i) => (
                  <div key={i} style={{ background: d.op === '-' ? 'rgba(229,57,53,.14)' : d.op === '+' ? 'rgba(67,160,71,.16)' : 'transparent', color: d.op === ' ' ? 'var(--app-text-muted)' : 'var(--app-text)' }}>
                    {d.op === ' ' ? '  ' : `${d.op} `}{d.line}
                  </div>
                ))}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
};


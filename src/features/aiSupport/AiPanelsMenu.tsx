import React, { useMemo } from 'react';
import { Checkbox, Divider, ListItemIcon, ListItemText, ListSubheader, Menu, MenuItem } from '@mui/material';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import RateReviewOutlinedIcon from '@mui/icons-material/RateReviewOutlined';
import FolderSpecialOutlinedIcon from '@mui/icons-material/FolderSpecialOutlined';
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined';
import TableChartOutlinedIcon from '@mui/icons-material/TableChartOutlined';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import AltRouteOutlinedIcon from '@mui/icons-material/AltRouteOutlined';
import { useChecks } from './checks/useChecks';
import { useStrategyList, useStrategyRuns } from './strategy/useStrategies';
import { useAiJobs } from './jobs/useAiJobs';
import { usePersonaList, useParadigmList } from './personas/usePersonas';
import { usePreview } from '../../pages/EditorPage/dock/DockContext';
import { showAiPanel, type AiPanelId } from '../../pages/EditorPage/dock/dockShared';
import { countItems } from '../review/reviewModel';
import { useStory } from './story/useStory';
import { storyMenuPaper } from './story/storyStyles';
import { useRemarkPersonas, type RemarkPersona } from './checks/checkMarks';
import { PersonaAvatar } from './personas/PersonaAvatar';
import { personaKey, setPersonaShown, setSlideLayer, useSlideLayer, type SlideLayer } from '../review/reviewPinsStore';

/** The preview toolbar's AI button: the panels for working with an AI, each with how
 *  the previewed deck stands there. Mounted only while open (the story is read then). */
export const AiPanelsMenu: React.FC<{ anchorEl: HTMLElement | null; onClose: () => void }> = ({ anchorEl, onClose }) => {
  return (
    <Menu anchorEl={anchorEl} open={!!anchorEl} onClose={onClose} transitionDuration={0} slotProps={{ paper: { sx: { ...storyMenuPaper.sx, minWidth: 300, maxWidth: 380 } } }}>
      {anchorEl && <AiPanelsMenuItems onClose={onClose} />}
    </Menu>
  );
};

const AiPanelsMenuItems: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const p = usePreview();
  const ai = p.aiSupport;
  const r = p.review;
  const slidesKey = useMemo(() => (r?.facts || []).map((f) => `${f.slide}|${f.id}|${f.hidden ? 1 : 0}`).join('\n'), [r?.facts]);
  const story = useStory(ai?.deckPath || null, ai?.deckText, slidesKey);
  const open = (id: AiPanelId) => { onClose(); showAiPanel(id); };
  const chain = ai?.scopeDirs || [];
  const personas = usePersonaList(chain).list;
  const paradigms = useParadigmList(chain).paradigms;
  const jobs = useAiJobs().list;
  const checks = useChecks(ai?.deckPath || null, ai?.deckText, null, null).list;
  const strategies = useStrategyList(chain).list;
  const runs = useStrategyRuns(ai?.deckPath || null, null).runs;

  const sv = story.res?.view;
  const sErr = sv ? sv.analysis.findings.filter((f) => f.level === 'error').length : 0;
  const sWarn = sv ? sv.analysis.findings.filter((f) => f.level === 'warn').length : 0;
  const storyLine = !story.res
    ? (story.error ? 'could not be read' : 'reading…')
    : !sv?.nodes.length
      ? 'no story yet — design it, or let an AI build it'
      : `${sv.nodes.length} node${sv.nodes.length === 1 ? '' : 's'} · ${sErr ? `✗ ${sErr} · ` : ''}${sWarn ? `⚠ ${sWarn}` : sErr ? '' : '✓'} · slides in a node ${sv.analysis.summary.coveredSlides}/${sv.analysis.summary.contentSlides}`;
  const counts = r ? countItems(r.file) : null;
  const waiting = r ? r.items.filter((x) => x.status === 'open' && x.decision !== 'later').length : 0;
  const mineOpen = r ? r.items.filter((x) => x.status === 'open' && x.by === 'human').length : 0;
  const aiOpen = r ? r.items.filter((x) => x.status === 'open' && x.by !== 'human').length : 0;
  const reviewLine = !r || !counts
    ? ''
    : r.items.length
      ? `${waiting} open${counts.major ? ` · ${counts.major} major` : ''}${counts.toDecide ? ` · ${counts.toDecide} for you to decide` : ''}${counts.later ? ` · ${counts.later} later` : ''}`
      : 'no findings yet';
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const personasLine = !personas
    ? 'reading…'
    : `${plural(personas.audience.length, 'audience persona')} · ${plural(personas.presenter.length, 'presenter')}${personas.legacy.length ? ` · ${personas.legacy.length} in the old folder` : ''}`;
  const planLine = ai?.deckPath
    ? 'who each page is for, its presenter and its paradigms'
    : 'preview a deck to plan its pages';
  const pct = (x?: number) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const ca = checks?.latest.audience;
  const cp = checks?.latest.presenter;
  const checksLine = !ai?.deckPath
    ? 'preview a deck to check it with its personas'
    : !checks
      ? 'reading…'
      : !ca && !cp
        ? 'no check yet — how each persona takes each slide'
        : [
          ca ? `audience: ${ca.status === 'running' ? 'recording…' : `${pct(ca.metrics.metShare)} above target`}${ca.stale ? ' (deck changed since)' : ''}` : '',
          cp ? `presenter: ${cp.status === 'running' ? 'recording…' : cp.metrics.briefing?.items ? `briefing ${cp.metrics.briefing.understood ?? 0} of ${cp.metrics.briefing.items}` : `${cp.metrics.met ?? 0} of ${cp.metrics.cells ?? 0} comfortable`}` : '',
        ].filter(Boolean).join(' · ');
  const going = runs?.runs.find((x) => x.status === 'running');
  const lastRun = runs?.runs[0];
  const own = strategies ? strategies.filter((x) => !x.builtin).length : 0;
  const proposals = strategies ? strategies.filter((x) => x.by === 'ai').length : 0;
  const strategyLine = going
    ? `running: ${going.title} · round ${going.round}${going.current ? ` · ${going.current.label}` : ''}${going.orphaned ? ' (its job has ended)' : ''}`
    : [
      strategies ? (own ? `${own} ${own === 1 ? 'strategy' : 'strategies'} in this folder` : 'the built-in ones — design your own') : 'reading…',
      proposals ? `${proposals} AI proposal${proposals === 1 ? '' : 's'}` : '',
      lastRun ? `last run: ${lastRun.status}` : '',
    ].filter(Boolean).join(' · ');
  const folderLine = r
    ? `${plural(r.skills.length, 'slide skill')}${paradigms ? ` · ${plural(paradigms.length, 'slide paradigm')}` : ''}`
    : '';
  const jq = jobs ? jobs.jobs.filter((j) => j.status === 'queued').length : 0;
  const jr = jobs ? jobs.jobs.filter((j) => j.status === 'running').length : 0;
  const jobsLine = !jobs
    ? ''
    : jq || jr
      ? [jr ? `${jr} running` : '', jq ? `${jq} waiting for an AI` : ''].filter(Boolean).join(' · ')
      : jobs.jobs.length ? `${plural(jobs.jobs.length, 'job')} — none running` : 'checks, stories, icons asked of an AI';
  const secondary = { fontSize: 11.5, color: 'var(--app-text-muted)' };
  const icon = { minWidth: 32, color: 'var(--app-text-muted)' };
  return (
    <>
      <ListSubheader sx={{ lineHeight: 1.6, py: 0.5, fontSize: 11.5, bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>Working with an AI — the presentation itself never needs these</ListSubheader>
      <MenuItem onClick={() => open('story')} data-ai-panel="story">
        <ListItemIcon sx={icon}><AccountTreeOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="Story" secondary={storyLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('slidePlan')} data-ai-panel="slidePlan">
        <ListItemIcon sx={icon}><TableChartOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="Slide Plan" secondary={planLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('checks')} data-ai-panel="checks">
        <ListItemIcon sx={icon}><FactCheckOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="Checks" secondary={checksLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('strategy')} data-ai-panel="strategy">
        <ListItemIcon sx={icon}><AltRouteOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="Strategy" secondary={strategyLine} slotProps={{ secondary: { sx: { ...secondary, ...(going ? { color: 'var(--app-accent)' } : {}) } } }} />
      </MenuItem>
      <MenuItem onClick={() => open('personas')} data-ai-panel="personas">
        <ListItemIcon sx={icon}><PeopleAltOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="Personas" secondary={personasLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('review')} data-ai-panel="review">
        <ListItemIcon sx={icon}><RateReviewOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="Review" secondary={reviewLine} slotProps={{ secondary: { sx: { ...secondary, ...(waiting ? { color: 'var(--app-warning)' } : {}) } } }} />
      </MenuItem>
      <MenuItem onClick={() => open('aiFolder')} data-ai-panel="aiFolder">
        <ListItemIcon sx={icon}><FolderSpecialOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="AI Folder" secondary={folderLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('aiJobs')} data-ai-panel="aiJobs">
        <ListItemIcon sx={icon}><SmartToyOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary="AI Jobs" secondary={jobsLine} slotProps={{ secondary: { sx: { ...secondary, ...(jr ? { color: 'var(--app-accent)' } : jq ? { color: 'var(--app-warning)' } : {}) } } }} />
      </MenuItem>
      <OnTheSlide deck={ai?.deckPath || null} mineOpen={mineOpen} aiOpen={aiOpen} />
    </>
  );
};

/** "On the slide": what the preview pins on the slide, each on or off (per computer) —
 *  the person's comments, the AI review, the personas' remarks (persona by persona). */
const OnTheSlide: React.FC<{ deck: string | null; mineOpen: number; aiOpen: number }> = ({ deck, mineOpen, aiOpen }) => {
  const layer = useSlideLayer();
  const speakers = useRemarkPersonas(deck);
  const aud = speakers.filter((x) => x.check === 'audience');
  const pre = speakers.filter((x) => x.check === 'presenter');
  const count = (list: RemarkPersona[]) => list.reduce((n, x) => n + x.count, 0);
  const row = (key: keyof Omit<SlideLayer, 'hidden'>, primary: string, secondaryText: string) => (
    <MenuItem dense onClick={() => setSlideLayer({ [key]: !layer[key] })} data-layer={key} aria-checked={layer[key]} role="menuitemcheckbox">
      <Checkbox size="small" checked={layer[key]} tabIndex={-1} disableRipple sx={{ p: 0, mr: 1, color: 'var(--app-text-muted)', '&.Mui-checked': { color: 'var(--app-accent)' } }} />
      <ListItemText primary={primary} secondary={secondaryText} slotProps={{ primary: { sx: { fontSize: 13 } }, secondary: { sx: { fontSize: 11, color: 'var(--app-text-muted)' } } }} />
    </MenuItem>
  );
  const who = (x: RemarkPersona, on: boolean) => {
    const shown = !layer.hidden.includes(personaKey(x.check, x.persona));
    return (
      <MenuItem key={personaKey(x.check, x.persona)} dense disabled={!on} onClick={() => setPersonaShown(x.check, x.persona, !shown)}
        data-layer-persona={personaKey(x.check, x.persona)} aria-checked={shown} role="menuitemcheckbox" sx={{ pl: 4.5 }}>
        <Checkbox size="small" checked={shown} tabIndex={-1} disableRipple sx={{ p: 0, mr: 1, color: 'var(--app-text-muted)', '&.Mui-checked': { color: 'var(--app-accent)' } }} />
        <PersonaAvatar persona={{ name: x.persona, title: x.title, color: x.color || '#607d8b', iconPath: x.iconPath }} size={18} />
        <span style={{ fontSize: 12.5, marginLeft: 7 }}>{x.title || x.persona}</span>
        <span style={{ fontSize: 11, marginLeft: 6, color: 'var(--app-text-muted)' }}>{x.count}</span>
      </MenuItem>
    );
  };
  return (
    <>
      <Divider sx={{ my: 0.5, borderColor: 'var(--app-border)' }} />
      <ListSubheader sx={{ lineHeight: 1.6, py: 0.5, fontSize: 11.5, bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>On the slide — pinned on the preview only</ListSubheader>
      {row('mine', 'Your comments', mineOpen ? `${mineOpen} open in this deck` : 'none open')}
      {row('ai', 'AI review findings', aiOpen ? `${aiOpen} open in this deck` : 'none open')}
      {row('audience', 'Audience personas\' remarks', aud.length ? `${count(aud)} from the newest audience check` : 'none — a check with remarks puts them here')}
      {aud.map((x) => who(x, layer.audience))}
      {row('presenter', 'Presenter\'s remarks', pre.length ? `${count(pre)} from the newest presenter check` : 'none yet')}
      {pre.map((x) => who(x, layer.presenter))}
    </>
  );
};

import React from 'react';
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
import { t, useLang } from '../../i18n';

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
  useLang();
  const p = usePreview();
  const ai = p.aiSupport;
  const r = p.review;
  const story = useStory(ai, p.slides);
  const open = (id: AiPanelId) => { onClose(); showAiPanel(id); };
  const chain = ai?.scopeDirs || [];
  const personas = usePersonaList(chain, ai?.deckPath, ai?.deckText).list;
  const paradigms = useParadigmList(chain).paradigms;
  const jobs = useAiJobs().list;
  const checks = useChecks(ai?.deckPath || null, ai?.deckText, null, null).list;
  const strategies = useStrategyList(chain).list;
  const runs = useStrategyRuns(ai?.deckPath || null, null).runs;

  const sv = story.res?.view;
  const sErr = sv ? sv.analysis.findings.filter((f) => f.level === 'error').length : 0;
  const sWarn = sv ? sv.analysis.findings.filter((f) => f.level === 'warn').length : 0;
  const nSteps = sv?.steps.length ?? 0;
  const ss = sv?.analysis.summary;
  const tagged = sv?.tags?.nodes || 0;
  const storyLine = !story.res
    ? (story.error ? t('could not be read') : t('reading…'))
    : story.res.legacyFlow
      ? t('still in the old flow file — move it into the deck')
      : sv?.oldBeats
        ? t('in the old form ({n} beats) — convert it to steps', { n: sv.oldBeats })
        : !nSteps && !tagged
          ? t('no story yet — design it, or let an AI build it')
          : [
          nSteps ? (nSteps === 1 ? t('{n} step', { n: nSteps }) : t('{n} steps', { n: nSteps })) : sv?.noRoute ? t('no route: tags only') : t('no route yet'),
          tagged ? t('{n} node(s) tagged', { n: tagged }) : '',
          sErr ? `✗ ${sErr}` : '',
          sWarn ? `⚠ ${sWarn}` : sErr ? '' : '✓',
          nSteps && ss && ss.kgNodes ? t('knowledge on the route: {visited} of {all}', { visited: ss.visited, all: ss.kgNodes }) : '',
        ].filter(Boolean).join(' · ');
  const counts = r ? countItems(r.file) : null;
  const waiting = r ? r.items.filter((x) => x.status === 'open' && x.decision !== 'later').length : 0;
  const mineOpen = r ? r.items.filter((x) => x.status === 'open' && x.by === 'human').length : 0;
  const aiOpen = r ? r.items.filter((x) => x.status === 'open' && x.by !== 'human').length : 0;
  const reviewLine = !r || !counts
    ? ''
    : r.items.length
      ? [
        t('{n} open', { n: waiting }),
        counts.major ? t('{n} major', { n: counts.major }) : '',
        counts.toDecide ? t('{n} for you to decide', { n: counts.toDecide }) : '',
        counts.later ? t('{n} later', { n: counts.later }) : '',
      ].filter(Boolean).join(' · ')
      : t('no findings yet');
  const nAud = personas ? personas.audience.length : 0;
  const nPres = personas ? personas.presenter.length : 0;
  const personasLine = !personas
    ? t('reading…')
    : [
      nAud === 1 ? t('{n} audience persona', { n: nAud }) : t('{n} audience personas', { n: nAud }),
      nPres === 1 ? t('{n} presenter', { n: nPres }) : t('{n} presenters', { n: nPres }),
      personas.legacy.length ? t('{n} in the old folder', { n: personas.legacy.length }) : '',
    ].filter(Boolean).join(' · ');
  const pl = sv?.plan;
  const planLine = !ai?.deckPath
    ? t('preview a deck to plan its pages')
    : nSteps && !sv?.noRoute && pl && pl.steps
      ? [
        t('{planned} of {steps} steps planned', { planned: pl.steps, steps: nSteps }),
        pl.slides ? (pl.slides === 1 ? t('1 slide') : t('{n} slides', { n: pl.slides })) : '',
        pl.minutes ? (pl.budget != null ? t('{minutes} of {budget} min', { minutes: Math.round(pl.minutes * 10) / 10, budget: pl.budget }) : t('{n} min', { n: Math.round(pl.minutes * 10) / 10 })) : '',
        pl.over ? `⚠ ${t('over the time')}` : '',
      ].filter(Boolean).join(' · ')
      : t('who each page is for, its presenter and its paradigms');
  const pct = (x?: number) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const ca = checks?.latest.audience;
  const cp = checks?.latest.presenter;
  const audienceText = !ca ? ''
    : ca.status === 'running'
      ? (ca.stale ? t('audience: recording… (deck changed since)') : t('audience: recording…'))
      : (ca.stale ? t('audience: {pct} above target (deck changed since)', { pct: pct(ca.metrics.metShare) }) : t('audience: {pct} above target', { pct: pct(ca.metrics.metShare) }));
  const presenterText = !cp ? ''
    : cp.status === 'running'
      ? t('presenter: recording…')
      : cp.metrics.briefing?.items
        ? t('presenter: briefing {understood} of {items}', { understood: cp.metrics.briefing.understood ?? 0, items: cp.metrics.briefing.items })
        : t('presenter: {met} of {cells} comfortable', { met: cp.metrics.met ?? 0, cells: cp.metrics.cells ?? 0 });
  const checksLine = !ai?.deckPath
    ? t('preview a deck to check it with its personas')
    : !checks
      ? t('reading…')
      : !ca && !cp
        ? t('no check yet — how each persona takes each slide')
        : [audienceText, presenterText].filter(Boolean).join(' · ');
  const going = runs?.runs.find((x) => x.status === 'running');
  const lastRun = runs?.runs[0];
  const own = strategies ? strategies.filter((x) => !x.builtin).length : 0;
  const proposals = strategies ? strategies.filter((x) => x.by === 'ai').length : 0;
  const runningText = !going ? ''
    : going.current
      ? (going.orphaned
        ? t('running: {title} · round {round} · {step} (its job has ended)', { title: going.title, round: going.round, step: going.current.label })
        : t('running: {title} · round {round} · {step}', { title: going.title, round: going.round, step: going.current.label }))
      : (going.orphaned
        ? t('running: {title} · round {round} (its job has ended)', { title: going.title, round: going.round })
        : t('running: {title} · round {round}', { title: going.title, round: going.round }));
  const lastRunText = !lastRun ? ''
    : lastRun.status === 'done' ? t('last run: done')
      : lastRun.status === 'stopped' ? t('last run: stopped')
        : lastRun.status === 'failed' ? t('last run: failed')
          : t('last run: {status}', { status: lastRun.status });
  const strategyLine = going
    ? runningText
    : [
      strategies ? (own ? (own === 1 ? t('{n} strategy in this folder', { n: own }) : t('{n} strategies in this folder', { n: own })) : t('the built-in ones — design your own')) : t('reading…'),
      proposals ? (proposals === 1 ? t('{n} AI proposal', { n: proposals }) : t('{n} AI proposals', { n: proposals })) : '',
      lastRunText,
    ].filter(Boolean).join(' · ');
  const nSkills = r ? r.skills.length : 0;
  const nParadigms = paradigms ? paradigms.length : 0;
  const folderLine = r
    ? [
      nSkills === 1 ? t('{n} slide skill', { n: nSkills }) : t('{n} slide skills', { n: nSkills }),
      paradigms ? (nParadigms === 1 ? t('{n} slide paradigm', { n: nParadigms }) : t('{n} slide paradigms', { n: nParadigms })) : '',
    ].filter(Boolean).join(' · ')
    : '';
  const jq = jobs ? jobs.jobs.filter((j) => j.status === 'queued').length : 0;
  const jr = jobs ? jobs.jobs.filter((j) => j.status === 'running').length : 0;
  const nJobs = jobs ? jobs.jobs.length : 0;
  const jobsLine = !jobs
    ? ''
    : jq || jr
      ? [jr ? t('{n} running', { n: jr }) : '', jq ? t('{n} waiting for an AI', { n: jq }) : ''].filter(Boolean).join(' · ')
      : nJobs ? (nJobs === 1 ? t('{n} job — none running', { n: nJobs }) : t('{n} jobs — none running', { n: nJobs })) : t('checks, stories, icons asked of an AI');
  const secondary = { fontSize: 11.5, color: 'var(--app-text-muted)' };
  const icon = { minWidth: 32, color: 'var(--app-text-muted)' };
  return (
    <>
      <ListSubheader sx={{ lineHeight: 1.6, py: 0.5, fontSize: 11.5, bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>{t('Working with an AI — the presentation itself never needs these')}</ListSubheader>
      <MenuItem onClick={() => open('story')} data-ai-panel="story">
        <ListItemIcon sx={icon}><AccountTreeOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('Story')} secondary={storyLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('slidePlan')} data-ai-panel="slidePlan">
        <ListItemIcon sx={icon}><TableChartOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('Slide Plan')} secondary={planLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('checks')} data-ai-panel="checks">
        <ListItemIcon sx={icon}><FactCheckOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('Checks')} secondary={checksLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('strategy')} data-ai-panel="strategy">
        <ListItemIcon sx={icon}><AltRouteOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('Strategy')} secondary={strategyLine} slotProps={{ secondary: { sx: { ...secondary, ...(going ? { color: 'var(--app-accent)' } : {}) } } }} />
      </MenuItem>
      <MenuItem onClick={() => open('personas')} data-ai-panel="personas">
        <ListItemIcon sx={icon}><PeopleAltOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('Personas')} secondary={personasLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('review')} data-ai-panel="review">
        <ListItemIcon sx={icon}><RateReviewOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('Review')} secondary={reviewLine} slotProps={{ secondary: { sx: { ...secondary, ...(waiting ? { color: 'var(--app-warning)' } : {}) } } }} />
      </MenuItem>
      <MenuItem onClick={() => open('aiFolder')} data-ai-panel="aiFolder">
        <ListItemIcon sx={icon}><FolderSpecialOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('AI Folder')} secondary={folderLine} slotProps={{ secondary: { sx: secondary } }} />
      </MenuItem>
      <MenuItem onClick={() => open('aiJobs')} data-ai-panel="aiJobs">
        <ListItemIcon sx={icon}><SmartToyOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('AI Jobs')} secondary={jobsLine} slotProps={{ secondary: { sx: { ...secondary, ...(jr ? { color: 'var(--app-accent)' } : jq ? { color: 'var(--app-warning)' } : {}) } } }} />
      </MenuItem>
      <OnTheSlide deck={ai?.deckPath || null} mineOpen={mineOpen} aiOpen={aiOpen} />
    </>
  );
};

/** "On the slide": what the preview pins on the slide, each on or off (per computer) —
 *  the person's comments, the AI review, the personas' remarks (persona by persona). */
const OnTheSlide: React.FC<{ deck: string | null; mineOpen: number; aiOpen: number }> = ({ deck, mineOpen, aiOpen }) => {
  useLang();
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
      <ListSubheader sx={{ lineHeight: 1.6, py: 0.5, fontSize: 11.5, bgcolor: 'transparent', color: 'var(--app-text-muted)' }}>{t('On the slide — pinned on the preview only')}</ListSubheader>
      {row('mine', t('Your comments'), mineOpen ? t('{n} open in this deck', { n: mineOpen }) : t('none open'))}
      {row('ai', t('AI review findings'), aiOpen ? t('{n} open in this deck', { n: aiOpen }) : t('none open'))}
      {row('audience', t('Audience personas\' remarks'), aud.length ? t('{n} from the newest audience check', { n: count(aud) }) : t('none — a check with remarks puts them here'))}
      {aud.map((x) => who(x, layer.audience))}
      {row('presenter', t('Presenter\'s remarks'), pre.length ? t('{n} from the newest presenter check', { n: count(pre) }) : t('none yet'))}
      {pre.map((x) => who(x, layer.presenter))}
    </>
  );
};

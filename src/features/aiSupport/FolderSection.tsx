import React, { useEffect, useMemo, useState } from 'react';
import { Button, CircularProgress, MenuItem, TextField } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { usePreview } from '../../pages/EditorPage/dock/DockContext';
import { apiClient } from '../../api/apiClient';
import { notify, reportError } from '../../components/error/errorReporter';
import { contentPath, parseContent, type MdpContent } from '../workspace/mdpContent';
import { patchContentFile } from '../workspace/contentFile';
import { resolveMdpConfigDirs } from '../workspace/mdpScope';
import { buildScopedPrompt } from '../ai/scopedPrompt';
import { SkillsSection } from '../skills/SkillsSection';
import { ParadigmsSection } from './paradigms/ParadigmsSection';
import { DeckGuidesBox } from './paradigms/DeckGuidesBox';
import { OPEN_CONFIGURE_MDP_EVENT, showAiPanel } from '../../pages/EditorPage/dock/dockShared';
import { t, tRich, useLang } from '../../i18n';


const fieldSx = {
  '& .MuiInputBase-input': { color: 'var(--app-text)', fontSize: '0.82rem' },
  '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--app-border-subtle)' },
};

/** The AI Folder panel: the AI settings of one `.mdp` — its slide skills,
 *  its personas, the AI instructions and the writing-style profile in its
 *  content.json, and the AI prompt for the decks beneath it. Moved out of Configure
 *  (.mdp) on 2026-12-17 (that dialog keeps the presentation's settings). The folder
 *  = the previewed deck's nearest `.mdp`, another of its chain, or the one Configure
 *  (.mdp) → "Open" asked for. */
export const FolderSection: React.FC<{ requestedDir: string | null }> = ({ requestedDir }) => {
  useLang();
  const p = usePreview();
  const ai = p.aiSupport;
  const deckChain = useMemo(() => ai?.scopeDirs || [], [ai?.scopeDirs]);
  const choices = useMemo(() => {
    const list = [...deckChain];
    if (requestedDir && !list.includes(requestedDir)) list.push(requestedDir);
    return list;
  }, [deckChain, requestedDir]);
  const [picked, setPicked] = useState<string | null>(requestedDir);
  // a folder asked for by another screen wins until the person picks another
  const [seenRequest, setSeenRequest] = useState(requestedDir);
  if (seenRequest !== requestedDir) {
    setSeenRequest(requestedDir);
    if (requestedDir) setPicked(requestedDir);
  }
  const configDir = picked && choices.includes(picked) ? picked : choices[choices.length - 1] || null;
  const ownerDir = (configDir || '').replace(/\/?\.mdp$/, '');
  const chain = useMemo(
    () => (configDir && ai ? resolveMdpConfigDirs(ai.fileTree, `${ownerDir ? `${ownerDir}/` : ''}_probe`) : []),
    [configDir, ai, ownerDir],
  );
  const fullChain = chain.length ? chain : configDir ? [configDir] : [];

  // content.json: the AI's own fields (instructions, writing style) — as read for
  // THIS folder (another folder's never shows), then as edited here
  const [loaded, setLoaded] = useState<{ dir: string; content: MdpContent; dirty: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [promptBusy, setPromptBusy] = useState(false);
  useEffect(() => {
    if (!configDir) return undefined;
    let live = true;
    apiClient.readFileText(contentPath(configDir))
      .then((t: string) => parseContent(t), () => ({} as MdpContent))
      .then((c) => { if (live) setLoaded({ dir: configDir, content: c, dirty: false }); });
    return () => { live = false; };
  }, [configDir]);
  const content = loaded && loaded.dir === configDir ? loaded.content : null;
  const dirty = !!(loaded && loaded.dir === configDir && loaded.dirty);
  const edit = (patch: Partial<MdpContent>) => setLoaded((l) => (l && l.dir === configDir ? { ...l, content: { ...l.content, ...patch }, dirty: true } : l));

  const save = async () => {
    if (!configDir || !content || busy) return;
    setBusy(true);
    try {
      const notes = (content.aiNotes || '').trim();
      const style = (content.styleProfile?.text || '').trim();
      // only these two fields; modules / author / fonts (Configure (.mdp)) stay as on disk
      const saved = await patchContentFile(configDir, (c) => {
        if (notes) c.aiNotes = notes; else delete c.aiNotes;
        if (style) c.styleProfile = { ...(c.styleProfile || {}), text: style }; else delete c.styleProfile;
      });
      setLoaded({ dir: configDir, content: saved, dirty: false });
      notify(t('Saved the AI settings of {configDir}.', { configDir }));
    } catch (e) {
      reportError(t('Could not save — this .mdp may be read-only (e.g. a NAS share you don’t own).'), { detail: e });
    } finally { setBusy(false); }
  };

  const copyPrompt = async () => {
    if (!configDir || !ai || promptBusy) return;
    setPromptBusy(true);
    try {
      const prompt = await buildScopedPrompt(ai.fileTree, fullChain, content ? { aiNotes: content.aiNotes, styleProfile: content.styleProfile } : undefined);
      await navigator.clipboard.writeText(prompt);
      notify(t('Copied the AI prompt for this folder.'));
    } catch (e) {
      reportError(t('Could not build the AI prompt.'), { detail: e });
    } finally { setPromptBusy(false); }
  };

  if (!configDir) {
    return (
      <div className="mdp-ai-pad mdp-ai-muted" style={{ lineHeight: 1.6 }}>
        {ai?.deckPath
          ? <>{tRich('No <0>.mdp</0> folder applies to this deck. Make a folder named <1>.mdp</1> beside it (or above it) to keep slide skills, personas and AI instructions for the decks beneath.', { 0: <code />, 1: <code /> })}</>
          : <>{t('Preview a deck to see the AI settings of its folder.')}</>}
      </div>
    );
  }
  return (
    <div className="mdp-ai-pad">
      {ai?.deckPath && <DeckGuidesBox />}
      <div className="mdp-ai-row" style={{ marginBottom: 6 }}>
        {choices.length > 1 ? (
          <TextField select size="small" fullWidth label={t('Folder')} value={configDir} onChange={(e) => setPicked(e.target.value)}
            sx={{ '& .MuiSelect-select': { fontSize: 12.5, py: 0.7 } }}>
            {choices.map((d) => (
              <MenuItem key={d} value={d} sx={{ fontSize: 12.5 }}>
                {d === deckChain[deckChain.length - 1] ? t('{dir} (nearest to the deck)', { dir: d }) : !deckChain.includes(d) ? t('{dir} (asked for)', { dir: d }) : d}
              </MenuItem>
            ))}
          </TextField>
        ) : <code style={{ fontSize: 12.5 }}>{configDir}</code>}
      </div>
      <div className="mdp-ai-hint" style={{ marginBottom: 6 }}>
        {fullChain.length > 1
          ? tRich('What an AI reads for the decks beneath this folder. It cascades: a nearer <0>.mdp</0> adds to (and for skills and personas, overrides by name) a further one — here {chain}.', { 0: <code /> }, { chain: fullChain.join(' → ') })
          : tRich('What an AI reads for the decks beneath this folder. It cascades: a nearer <0>.mdp</0> adds to (and for skills and personas, overrides by name) a further one.', { 0: <code /> })}
      </div>

      <SkillsSection configDir={configDir} chain={fullChain} onOpenFile={ai?.openFile} />
      <ParadigmsSection configDir={configDir} chain={fullChain} onOpenFile={ai?.openFile} />

      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>{t('Personas')}</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 4 }}>
        {tRich('Who the decks are for (audience personas) and who gives them (presenter personas) are in the <0>Personas panel</0>; which ones each page is for, in the <1>Slide Plan</1>.', {
          0: <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('personas')} data-act="personas" />,
          1: <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('slidePlan')} />,
        })}
      </div>

      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>{t('AI instructions (this folder)')}</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 4 }}>
        {tRich('House style for AIs authoring decks under this folder — appended to the slide spec. Accumulates with the parent <0>.mdp</0>\'s instructions. Longer guides belong in a slide skill.', { 0: <code /> })}
      </div>
      {content === null ? <CircularProgress size={16} /> : (
        <TextField multiline minRows={3} maxRows={10} fullWidth size="small" sx={fieldSx}
          placeholder={t('e.g. Formal Japanese (です・ます). One idea per slide. Prefer @callout for takeaways.')}
          value={content.aiNotes || ''} onChange={(e) => edit({ aiNotes: e.target.value })} />
      )}
      <div className="mdp-ai-section-title" style={{ marginTop: 12 }}>{t('Writing-style profile (this folder)')}</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 4 }}>
        {tRich('How you write, injected into the AI prompt so authoring matches your voice. Fill it yourself, or ask an AI (MCP) to “learn my style” — it distills one from your decks (<0>get_style_samples</0>, <1>save_style_profile</1>).', { 0: <code />, 1: <code /> })}
        {content?.styleProfile?.analyzedAt && <> {content.styleProfile.basedOn?.length
          ? t('Last analyzed {at} from {n} deck(s).', { at: content.styleProfile.analyzedAt, n: content.styleProfile.basedOn.length })
          : t('Last analyzed {at}.', { at: content.styleProfile.analyzedAt })}</>}
      </div>
      {content !== null && (
        <TextField multiline minRows={3} maxRows={12} fullWidth size="small" sx={fieldSx}
          placeholder={t('e.g. Concise, evidence-first; ≤5 bullets; one takeaway per slide; です・ます調.')}
          value={content.styleProfile?.text || ''}
          onChange={(e) => edit({ styleProfile: { ...(content.styleProfile || {}), text: e.target.value } })} />
      )}
      <div className="mdp-ai-row" style={{ marginTop: 6 }}>
        <Button size="small" variant="contained" disabled={!dirty || busy || content === null} onClick={() => void save()} sx={{ textTransform: 'none' }}>
          {busy ? t('Saving…') : t('Save')}
        </Button>
        <div style={{ flex: 1 }} />
        <Button size="small" variant="outlined" disabled={promptBusy}
          startIcon={promptBusy ? <CircularProgress size={13} /> : <ContentCopyIcon sx={{ fontSize: 15 }} />}
          onClick={() => void copyPrompt()} sx={{ textTransform: 'none' }}>
          {t('Copy AI prompt (this folder)')}
        </Button>
      </div>
      <div className="mdp-ai-hint" style={{ marginTop: 4 }}>
        {t('The copied prompt covers what decks under this folder can use, with its skills, glossaries and personas in full — for an AI chat without MDP\'s tools.')}
      </div>

      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>{t('Glossaries')}</div>
      <div className="mdp-ai-hint">
        {tRich('The narrator\'s readings of the field\'s terms are a presentation setting (they work without an AI): <0>Configure (.mdp) → Glossaries</0>. An AI reads them and adds terms with <1>patch_glossary</1>.', {
          0: <button type="button" className="mdp-ai-link" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_CONFIGURE_MDP_EVENT, { detail: { configDir } }))} />,
          1: <code />,
        })}
      </div>
    </div>
  );
};

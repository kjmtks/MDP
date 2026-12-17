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
import { OPEN_CONFIGURE_MDP_EVENT, showAiPanel } from '../../pages/EditorPage/dock/dockShared';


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
      notify(`Saved the AI settings of ${configDir}.`);
    } catch (e) {
      reportError('Could not save — this .mdp may be read-only (e.g. a NAS share you don’t own).', { detail: e });
    } finally { setBusy(false); }
  };

  const copyPrompt = async () => {
    if (!configDir || !ai || promptBusy) return;
    setPromptBusy(true);
    try {
      const prompt = await buildScopedPrompt(ai.fileTree, fullChain, content ? { aiNotes: content.aiNotes, styleProfile: content.styleProfile } : undefined);
      await navigator.clipboard.writeText(prompt);
      notify('Copied the AI prompt for this folder.');
    } catch (e) {
      reportError('Could not build the AI prompt.', { detail: e });
    } finally { setPromptBusy(false); }
  };

  if (!configDir) {
    return (
      <div className="mdp-ai-pad mdp-ai-muted" style={{ lineHeight: 1.6 }}>
        {ai?.deckPath
          ? <>No <code>.mdp</code> folder applies to this deck. Make a folder named <code>.mdp</code> beside it (or above it) to keep slide skills, personas and AI instructions for the decks beneath.</>
          : <>Preview a deck to see the AI settings of its folder.</>}
      </div>
    );
  }
  return (
    <div className="mdp-ai-pad">
      <div className="mdp-ai-row" style={{ marginBottom: 6 }}>
        {choices.length > 1 ? (
          <TextField select size="small" fullWidth label="Folder" value={configDir} onChange={(e) => setPicked(e.target.value)}
            sx={{ '& .MuiSelect-select': { fontSize: 12.5, py: 0.7 } }}>
            {choices.map((d) => (
              <MenuItem key={d} value={d} sx={{ fontSize: 12.5 }}>
                {d}{d === deckChain[deckChain.length - 1] ? ' (nearest to the deck)' : !deckChain.includes(d) ? ' (asked for)' : ''}
              </MenuItem>
            ))}
          </TextField>
        ) : <code style={{ fontSize: 12.5 }}>{configDir}</code>}
      </div>
      <div className="mdp-ai-hint" style={{ marginBottom: 6 }}>
        What an AI reads for the decks beneath this folder. It cascades: a nearer <code>.mdp</code> adds to (and for skills and personas, overrides by name) a further one{fullChain.length > 1 ? ` — here ${fullChain.join(' → ')}` : ''}.
      </div>

      <SkillsSection configDir={configDir} chain={fullChain} onOpenFile={ai?.openFile} />
      <ParadigmsSection configDir={configDir} chain={fullChain} onOpenFile={ai?.openFile} />

      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>Personas</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 4 }}>
        Who the decks are for (audience personas) and who gives them (presenter personas) are in the{' '}
        <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('personas')} data-act="personas">Personas panel</button>;
        which ones each page is for, in the{' '}
        <button type="button" className="mdp-ai-link" onClick={() => showAiPanel('slidePlan')}>Slide Plan</button>.
      </div>

      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>AI instructions (this folder)</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 4 }}>
        House style for AIs authoring decks under this folder — appended to the slide spec. Accumulates with the parent <code>.mdp</code>&apos;s instructions. Longer guides belong in a slide skill.
      </div>
      {content === null ? <CircularProgress size={16} /> : (
        <TextField multiline minRows={3} maxRows={10} fullWidth size="small" sx={fieldSx}
          placeholder="e.g. Formal Japanese (です・ます). One idea per slide. Prefer @callout for takeaways."
          value={content.aiNotes || ''} onChange={(e) => edit({ aiNotes: e.target.value })} />
      )}
      <div className="mdp-ai-section-title" style={{ marginTop: 12 }}>Writing-style profile (this folder)</div>
      <div className="mdp-ai-hint" style={{ marginBottom: 4 }}>
        How you write, injected into the AI prompt so authoring matches your voice. Fill it yourself, or ask an AI (MCP) to “learn my style” — it distills one from your decks (<code>get_style_samples</code>, <code>save_style_profile</code>).
        {content?.styleProfile?.analyzedAt && <> Last analyzed {content.styleProfile.analyzedAt}{content.styleProfile.basedOn?.length ? ` from ${content.styleProfile.basedOn.length} deck(s)` : ''}.</>}
      </div>
      {content !== null && (
        <TextField multiline minRows={3} maxRows={12} fullWidth size="small" sx={fieldSx}
          placeholder="e.g. Concise, evidence-first; ≤5 bullets; one takeaway per slide; です・ます調."
          value={content.styleProfile?.text || ''}
          onChange={(e) => edit({ styleProfile: { ...(content.styleProfile || {}), text: e.target.value } })} />
      )}
      <div className="mdp-ai-row" style={{ marginTop: 6 }}>
        <Button size="small" variant="contained" disabled={!dirty || busy || content === null} onClick={() => void save()} sx={{ textTransform: 'none' }}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        <div style={{ flex: 1 }} />
        <Button size="small" variant="outlined" disabled={promptBusy}
          startIcon={promptBusy ? <CircularProgress size={13} /> : <ContentCopyIcon sx={{ fontSize: 15 }} />}
          onClick={() => void copyPrompt()} sx={{ textTransform: 'none' }}>
          Copy AI prompt (this folder)
        </Button>
      </div>
      <div className="mdp-ai-hint" style={{ marginTop: 4 }}>
        The copied prompt covers what decks under this folder can use, with its skills, glossaries and personas in full — for an AI chat without MDP&apos;s tools.
      </div>

      <div className="mdp-ai-section-title" style={{ marginTop: 16 }}>Glossaries</div>
      <div className="mdp-ai-hint">
        The narrator&apos;s readings of the field&apos;s terms are a presentation setting (they work without an AI): {' '}
        <button type="button" className="mdp-ai-link" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_CONFIGURE_MDP_EVENT, { detail: { configDir } }))}>
          Configure (.mdp) → Glossaries
        </button>. An AI reads them and adds terms with <code>patch_glossary</code>.
      </div>
    </div>
  );
};

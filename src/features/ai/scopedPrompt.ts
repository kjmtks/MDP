import { apiClient } from '../../api/apiClient';
import { type MdpContent, parseContent, contentPath, effectiveDisabledModules, effectiveAiNotes, effectiveStyleProfile, effectiveFonts } from '../workspace/mdpContent';
import { mergeRequirements, requirementStatuses } from '../fonts/fontRequirements';
import { isFontInstalledLocally } from '../fonts/fontRuntime';
import { collectScopedAssetPaths } from '../workspace/mdpScope';
import { buildSlideSpecPrompt } from './slideSpecPrompt';
import { specExtrasFor } from '../aiSupport/personas/personaApi';
import { loadTaxonomy } from './loadTaxonomy';
import { parseMdmodXml, type ModuleConfig } from '../../utils/moduleParser';
import { parseMdpfxXml, type EffectConfig } from '../../utils/effectParser';
import type { FileNode } from '../../types';

/** The AI authoring prompt for the decks beneath one `.mdp` (the AI Folder panel →
 *  "Copy AI prompt"): the built-in assets plus the chain's custom modules /
 *  effects (nearest wins), minus the modules disabled there, with the folder's
 *  skills, glossaries and audience IN FULL (a copied prompt has no tools to read
 *  them). `live` = the folder's own fields as edited on screen, not saved yet. */
export async function buildScopedPrompt(fileTree: FileNode[], chain: string[], live?: Pick<MdpContent, 'aiNotes' | 'styleProfile' | 'fonts'>): Promise<string> {
  const [allMods, allFx, themes, fonts, reqFiles, skills, glossaries, audience, extras] = await Promise.all([
    apiClient.getModules(), apiClient.getEffects(), apiClient.getThemes(chain),
    apiClient.getFonts(chain).catch(() => []),
    apiClient.getFontRequirements(chain).catch(() => []),
    apiClient.getSkills(chain).catch(() => []),
    apiClient.getGlossaries(chain).catch(() => []),
    apiClient.getAudience(chain).catch(() => []),
    specExtrasFor(chain, true),
  ]);
  const fontRequirements = requirementStatuses(mergeRequirements(reqFiles).fonts, fonts, (f) => isFontInstalledLocally(f));
  const modByName = new Map<string, ModuleConfig>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await Promise.all(allMods.filter((m: any) => !m.isCustom).map(async (m: any) => {
    try { const d = parseMdmodXml(await apiClient.getModuleContent(m.path)); if (d) modByName.set(d.config.name, d.config); } catch { /* skip */ }
  }));
  for (const p of collectScopedAssetPaths(fileTree, chain, 'modules', '.mdpmod.xml')) {
    try { const d = parseMdmodXml(await apiClient.readFileText(p)); if (d) modByName.set(d.config.name, d.config); } catch { /* skip */ }
  }
  const contents: MdpContent[] = [];
  for (const cdir of chain) {
    try { contents.push(parseContent(await apiClient.readFileText(contentPath(cdir)))); } catch { contents.push({}); }
  }
  // the nearest one as edited on screen
  if (live && contents.length) contents[contents.length - 1] = { ...contents[contents.length - 1], ...live };
  const disabled = new Set(effectiveDisabledModules(contents));
  const fxByName = new Map<string, EffectConfig>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await Promise.all(allFx.filter((f: any) => !f.isCustom).map(async (f: any) => {
    try { const d = parseMdpfxXml(await apiClient.getEffectContent(f.path)); if (d) fxByName.set(d.config.name, d.config); } catch { /* skip */ }
  }));
  for (const p of collectScopedAssetPaths(fileTree, chain, 'effects', '.mdpfx.xml')) {
    try { const d = parseMdpfxXml(await apiClient.readFileText(p)); if (d) fxByName.set(d.config.name, d.config); } catch { /* skip */ }
  }
  const taxonomy = await loadTaxonomy(chain).catch(() => undefined);
  return buildSlideSpecPrompt(
    [...modByName.values()].filter((c) => !disabled.has(c.name)),
    {
      effects: [...fxByName.values()], themes, taxonomy,
      fonts, fontDefaults: effectiveFonts(contents), fontRequirements,
      skills, skillsInline: true,
      glossaries, glossariesInline: true,
      audience, audienceInline: true,
      paradigms: extras.paradigms, paradigmsInline: true,
      personas: extras.personas, personasInline: true,
      aiNotes: effectiveAiNotes(contents),
      styleProfile: effectiveStyleProfile(contents).text,
    },
  );
}

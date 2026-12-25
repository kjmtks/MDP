import { WEB_BASE } from './base';
import type { WorkspaceFont, FontInspection, RequirementsFile, FontInstallResult } from '../features/fonts/fontTypes';
import type { SlideSkill } from '../features/skills/skillTypes';
import type { GlossaryFile, GlossaryEditArgs, GlossaryEditResult } from '../features/glossary/glossary';
import type { AudiencePersona } from '../features/audience/audience';
import type { ClaudeReviewKit } from '../features/review/reviewModel';
import type { StoryRequest, StoryResult } from '../features/aiSupport/story/storyTypes';
import type { GitLinkInfo, LinkProblem } from '../types';
import { GIT_LINK_CHANGED_EVENT } from '../features/fileTree/gitLinkPaths';
import { t } from '../i18n';
declare const __APP_VERSION__: string;
// Baked in at build time (Vite `define`). Falls back gracefully if undefined.
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

export const isElectron = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return typeof window !== 'undefined' && !!(window as any).electronAPI;
};

// The headless MCP renderer (app/mcp-render.cjs) opens this app with `?mcp=1` on
// the shared server: the same editor, driven by an AI's tool calls instead of a
// person. It only ever READS — it must never take an edit lock or write anything
// (MCP writes go through the server's own file tools).
export const isMcpRenderer = () => {
  try { return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mcp') === '1'; }
  catch { return false; }
};

export const apiClient = {
  saveFile: async (filename: string, content: string, isBase64: boolean = false) => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (window as any).electronAPI.saveFile({ filename, content, isBase64 });
    }
    const res = await fetch(WEB_BASE + '/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, content, isBase64 })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  createFile: async (path: string, type: 'file' | 'directory') => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (window as any).electronAPI.createFile({ path, type });
    }
    const res = await fetch(WEB_BASE + '/api/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, type })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  moveFile: async (sourcePaths: string[], targetPath: string) => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (window as any).electronAPI.moveFile({ sourcePaths, targetPath });
    }
    const res = await fetch(WEB_BASE + '/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourcePaths, targetPath })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  copyFiles: async (sourcePaths: string[], targetPath: string): Promise<{ success: boolean; paths?: string[] }> => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (window as any).electronAPI.copyFiles({ sourcePaths, targetPath });
    }
    const res = await fetch(WEB_BASE + '/api/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourcePaths, targetPath })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  renameFile: async (oldPath: string, newPath: string) => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (window as any).electronAPI.renameFile({ oldPath, newPath });
    }
    const res = await fetch(WEB_BASE + '/api/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath, newPath })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  deleteFiles: async (paths: string[]) => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (window as any).electronAPI.deleteFiles({ paths });
    }
    const res = await fetch(WEB_BASE + '/api/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  readFileText: async (filePath: string) => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (window as any).electronAPI.readFileText(filePath);
    }
    const res = await fetch(`${WEB_BASE}/files/${filePath.split('/').map(encodeURIComponent).join('/')}`);
    if (!res.ok) throw new Error(await res.text());
    return await res.text();
  },

  getFileTree: async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getFileTree();
    const res = await fetch(WEB_BASE + '/api/files');
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  // Lazily fetch the children of a deferred tree node (an SSH `.mdplink`, a git link or a
  // remote subdirectory). Returns the subtree's nodes (and an optional error); a git link's
  // also `git` (the commit it shows) and `problem` (what the person can act on).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getSubTree: async (relPath: string): Promise<{ nodes: any[]; error?: string; git?: GitLinkInfo; problem?: LinkProblem }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getSubTree(relPath);
    const res = await fetch(`${WEB_BASE}/api/subtree?path=${encodeURIComponent(relPath)}`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  getFileAsDataUrl: async (filePath: string): Promise<string> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getFileAsDataUrl(filePath);
    const res = await fetch(`${WEB_BASE}/files/${filePath.split('/').map(encodeURIComponent).join('/')}`);
    if (!res.ok) throw new Error(await res.text());
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  },

  openFolder: async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.openFolder();
    return null;
  },

  // Electron only — reveal a workspace folder in the OS file manager
  // (Explorer / Finder / …). `folderPath` is relative to the workspace root.
  openInFileManager: async (folderPath: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.openInFileManager(folderPath);
    return { success: false };
  },

  setBaseDir: async (dirPath: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.setBaseDir(dirPath);
    return { success: false };
  },

  // Read a `.mdplink` file's raw JSON config (for the link-settings dialog).
  getLinkConfig: async (relPath: string): Promise<string> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getLinkConfig(relPath);
    const res = await fetch(`${WEB_BASE}/api/linkConfig?path=${encodeURIComponent(relPath)}`);
    return res.ok ? await res.text() : '';
  },
  setLinkConfig: async (relPath: string, content: string): Promise<void> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) { await (window as any).electronAPI.setLinkConfig({ path: relPath, content }); return; }
    await fetch(WEB_BASE + '/api/linkConfig', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: relPath, content }) });
  },
  // A read-only git link (`.mdpgitrepos`, app/gitLink.cjs): the commit it shows and its state;
  // `force` asks the server now (「最新にする」). null when the path is in no git link.
  gitLinkInfo: async (relPath: string, force = false): Promise<GitLinkInfo | null> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = isElectron() ? (window as any).electronAPI : null;
    if (api?.gitLinkInfo) return await api.gitLinkInfo({ path: relPath, force });
    const res = await fetch(`${WEB_BASE}/api/gitLink?path=${encodeURIComponent(relPath)}${force ? '&force=1' : ''}`);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    return res.json();
  },
  // The host keys and secrets of the hosts a link signs in to (app/sshTunnel.cjs — the same
  // store as the TTS bastion's): what is stored (never a secret), store or clear a password
  // or a key's passphrase, pin a host key the person compared, forget a pinned one.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sshAction: async (action: 'info' | 'secret' | 'trust' | 'forget', req: Record<string, unknown>): Promise<{ ok: boolean; info?: any; problem?: LinkProblem }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = isElectron() ? (window as any).electronAPI : null;
    const name = { info: 'sshInfo', secret: 'sshSecret', trust: 'sshTrust', forget: 'sshForget' }[action];
    if (api?.[name]) return await api[name](req);
    const res = await fetch(`${WEB_BASE}/api/ssh/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    if (!res.ok) return { ok: false, problem: { code: 'error', message: (await res.json().catch(() => ({}))).error || res.statusText } };
    return res.json();
  },
  // A git link found a newer commit: pushed by main (desktop), or announced in this window
  // after the person's 「最新にする」 (GIT_LINK_CHANGED_EVENT — the web build has no push).
  onGitLinkChanged: (cb: (e: { url: string; branch: string; commit?: string }) => void): (() => void) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = isElectron() ? (window as any).electronAPI : null;
    const off = api?.onGitLinkChanged ? api.onGitLinkChanged(cb) : () => {};
    const onEvent = (e: Event) => cb((e as CustomEvent<{ url: string; branch: string; commit?: string }>).detail);
    window.addEventListener(GIT_LINK_CHANGED_EVENT, onEvent);
    return () => { off(); window.removeEventListener(GIT_LINK_CHANGED_EVENT, onEvent); };
  },
  // MCP integration (Electron only): start/stop the local control bridge that the
  // stdio MCP proxy (Claude Desktop) forwards tool calls to, and read its status
  // for the Settings page's config snippet.
  setMcpEnabled: async (enabled: boolean): Promise<void> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) await (window as any).electronAPI.setMcpEnabled(enabled);
  },
  getMcpInfo: async (): Promise<{ running: boolean; port: number; serverPath: string; exePath: string; isPackaged: boolean } | null> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getMcpInfo();
    return null;
  },
  // Read a host's MCP config file (Claude Desktop / Cursor) for display + register.
  mcpGetHostConfig: async (host: string, overridePath?: string): Promise<{ supported: boolean; path?: string; exists?: boolean; text?: string; hasEntry?: boolean; invalid?: boolean; subset?: boolean }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.mcpGetHostConfig(host, overridePath);
    return { supported: false };
  },
  // Register (overwrite) the `mdp` entry in that host's config, preserving others.
  // `overridePath` targets a user-chosen file instead of the platform-default guess.
  mcpRegisterHost: async (host: string, overridePath?: string): Promise<{ success: boolean; path?: string; error?: string; backup?: string }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.mcpRegisterHost(host, overridePath);
    return { success: false, error: t('Not available on the web build.') };
  },
  // Open a native picker so the user chooses the host config JSON themselves.
  mcpPickHostConfig: async (host: string): Promise<{ canceled: boolean; path?: string; error?: string }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.mcpPickHostConfig(host);
    return { canceled: true };
  },

  // Machine-local toggle: connect SSH links through their `proxyJump` bastion, or
  // directly. Environment-specific, so it's NOT stored in the .mdplink file.
  getSshBypassJump: async (): Promise<boolean> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getSshBypassJump();
    try { const res = await fetch(WEB_BASE + '/api/sshBypassJump'); if (res.ok) return !!(await res.json()).bypassJump; } catch { /* ignore */ }
    return false;
  },
  setSshBypassJump: async (value: boolean): Promise<void> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) { await (window as any).electronAPI.setSshBypassJump(value); return; }
    await fetch(WEB_BASE + '/api/sshBypassJump', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bypassJump: value }) });
  },

  // Offline cache for remote (`.mdplink` SSH) files.
  getCacheInfo: async (): Promise<{ enabled: boolean; maxBytes: number; usedBytes: number; count: number }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getCacheInfo();
    const res = await fetch(WEB_BASE + '/api/cacheInfo'); return res.json();
  },
  setCacheConfig: async (cfg: { enabled?: boolean; maxBytes?: number }): Promise<{ enabled: boolean; maxBytes: number; usedBytes: number; count: number }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.setCacheConfig(cfg);
    const res = await fetch(WEB_BASE + '/api/cacheConfig', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) }); return res.json();
  },
  clearCache: async (): Promise<{ enabled: boolean; maxBytes: number; usedBytes: number; count: number }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.clearCache();
    const res = await fetch(WEB_BASE + '/api/clearCache', { method: 'POST' }); return res.json();
  },
  // Cache a deck + the remote assets it references for offline use.
  prefetchDeck: async (relPath: string): Promise<{ ok: number; fail: number; total: number; error?: string }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.prefetchDeck(relPath);
    const res = await fetch(WEB_BASE + '/api/prefetchDeck', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: relPath }) }); return res.json();
  },

  // Machine-local app settings (theme / font / shortcuts / author profile) — kept
  // PER INSTALL, not in the workspace, so they work even when the workspace root is
  // read-only (e.g. a NAS homes share). Electron → userData file; web → localStorage.
  // Advisory edit lock (shared web deployment only; Electron/single-user
  // servers answer ok with no owner). Acquire on open, renew, release.
  acquireLock: async (path: string): Promise<{ ok: boolean; owner: string | null }> => {
    if (isElectron()) return { ok: true, owner: null };
    try {
      const res = await fetch(WEB_BASE + '/api/lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) });
      if (!res.ok) return { ok: true, owner: null };
      return await res.json();
    } catch { return { ok: true, owner: null }; }
  },
  releaseLock: (path: string): void => {
    if (isElectron()) return;
    const body = JSON.stringify({ path });
    // sendBeacon so a lock is freed even as the tab unloads.
    try {
      if (navigator.sendBeacon) { navigator.sendBeacon(WEB_BASE + '/api/unlock', new Blob([body], { type: 'application/json' })); return; }
    } catch { /* fall through */ }
    fetch(WEB_BASE + '/api/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  },

  getAppSettings: async (): Promise<unknown | null> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getAppSettings();
    try { const s = localStorage.getItem('mdp_app_settings'); return s ? JSON.parse(s) : null; } catch { return null; }
  },
  setAppSettings: async (obj: unknown): Promise<void> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) { await (window as any).electronAPI.setAppSettings(obj); return; }
    try { localStorage.setItem('mdp_app_settings', JSON.stringify(obj)); } catch { /* ignore */ }
  },

  // Native file/folder picker (Electron only); returns the chosen absolute path or
  // null. Set `directory: true` to pick a folder.
  pickFile: async (options?: { title?: string; directory?: boolean; filters?: { name: string; extensions: string[] }[] }): Promise<string | null> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.pickFile(options || {});
    return null;
  },

  exportPdf: (filename?: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) (window as any).electronAPI.exportPdf(filename);
  },

  // The same print written straight into the workspace (MCP export_pdf) — desktop only.
  exportPdfTo: async (rel: string): Promise<{ bytes: number }> => {
    if (!isElectron()) throw new Error('Exporting a PDF into the workspace needs the MDP desktop app.');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await (window as any).electronAPI.exportPdfTo(rel);
  },

  // Save base64 binary content. Electron shows a native "Save As" dialog; the web
  // build triggers a browser download. Returns true if the file was written/started.
  // Write bytes to an ABSOLUTE path (from pickFile({ directory: true })).
  // Electron only — the web build has no filesystem access and must fall back to
  // a download. Deliberately outside the workspace VFS: the user picked the spot.
  writeBinaryToPath: async (filePath: string, base64: string): Promise<boolean> => {
    if (!isElectron()) return false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return !!(await (window as any).electronAPI.writeBinaryToPath({ filePath, content: base64 }));
  },

  // `outsideWorkspace`: start the Electron dialog in Downloads, not the workspace
  // (personal data such as voice recordings).
  saveBinaryWithDialog: async (
    suggestedName: string,
    base64: string,
    filter: { name: string; ext: string; mime: string },
    opts: { outsideWorkspace?: boolean } = {},
  ): Promise<boolean> => {
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = await (window as any).electronAPI.saveBinaryDialog({
        suggestedName, content: base64, filterName: filter.name, ext: filter.ext, outsideWorkspace: !!opts.outsideWorkspace,
      });
      return !!(res && res.saved);
    }
    // Web: decode base64 → Blob → download (the browser provides the save UI).
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: filter.mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },

  // `dirs` = a `.mdp` config-dir chain (root→nearest); snippet files merge across
  // it, nearest winning by file name. Omitted → workspace root `.mdp` only.
  getSnipets: async (dirs?: string[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getSnipets(dirs);
    try {
      const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
      const res = await fetch(`${WEB_BASE}/api/snippets${qs}`);
      if (res.ok) return await res.json();
    } catch (e) { console.error(e); }
    return [];
  },

  // `dirs` = the TARGET FOLDER's `.mdp` chain (where the new file will live).
  getTemplates: async (dirs?: string[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getTemplates(dirs);
    try {
      const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
      const res = await fetch(`${WEB_BASE}/api/templates${qs}`);
      if (res.ok) return await res.json();
    } catch (e) { console.error(e); }
    return [];
  },

  getTemplateContent: async (templatePath: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getTemplateContent(templatePath);
    try {
      const res = await fetch(`${WEB_BASE}/api/templateContent?path=${encodeURIComponent(templatePath)}`);
      if (res.ok) return await res.text();
    } catch (e) { console.error(e); }
    return "# New Slide\n\nContent...";
  },

  // `dirs` = the active deck's `.mdp` config-dir chain (root→nearest). Themes from
  // each are merged (nearest wins by name). Omitted → workspace root `.mdp` only.
  getThemes: async (dirs?: string[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getThemes(dirs);
    try {
      const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
      const res = await fetch(`${WEB_BASE}/api/themes${qs}`);
      if (res.ok) return await res.json();
    } catch (e) { console.error(e); }
    return [];
  },

  // Font packages (`<dir>/fonts/<id>/`) across the same `.mdp` chain as themes,
  // NEAREST winning on a family-name clash.
  getFonts: async (dirs?: string[]): Promise<WorkspaceFont[]> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getFonts(dirs);
    const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
    const res = await fetch(`${WEB_BASE}/api/fonts${qs}`);
    if (!res.ok) throw new Error(`fonts: HTTP ${res.status}`);
    return await res.json();
  },

  // Slide skills of a `.mdp` chain (nearest wins by name), with their text.
  getSkills: async (dirs?: string[]): Promise<SlideSkill[]> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getSkills(dirs);
    const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
    const res = await fetch(`${WEB_BASE}/api/skills${qs}`);
    if (!res.ok) throw new Error(`skills: HTTP ${res.status}`);
    return await res.json();
  },

  // Glossaries of a `.mdp` chain (root→nearest; a nearer file of the same name wins).
  getGlossaries: async (dirs?: string[]): Promise<GlossaryFile[]> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getGlossaries(dirs);
    const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
    const res = await fetch(`${WEB_BASE}/api/glossaries${qs}`);
    if (!res.ok) throw new Error(`glossaries: HTTP ${res.status}`);
    return await res.json();
  },

  // A glossary's terms edited (set / remove, description, lang; `create` makes the file),
  // the rest of the file kept — app/glossary.cjs editGlossaryText.
  glossaryEdit: async (args: GlossaryEditArgs): Promise<GlossaryEditResult> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.glossaryEdit(args);
    const res = await fetch(`${WEB_BASE}/api/glossary/edit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `glossary: HTTP ${res.status}`);
    return j;
  },

  // The story of a deck and its knowledge graphs (app/storyService.cjs): the deck's
  // @story / @step / @branch read against its .kg.json files with the analysis (view),
  // story edits computed for the editor (apply), graph edits written at once (kgApply,
  // kgWrite — refused over a file changed meanwhile), the map's layout (positions).
  storyCompute: async <T = StoryResult>(req: StoryRequest): Promise<T> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.storyCompute(req);
    const res = await fetch(`${WEB_BASE}/api/story`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `story: HTTP ${res.status}`);
    return j;
  },

  // Personas, slide paradigms and the deck's plan directives (app/aiService.cjs):
  // {area: 'personas' | 'paradigms' | 'plan', op, ...} — the renderer never parses them.
  aiCompute: async <T = unknown>(req: { area: string; op: string; [key: string]: unknown }): Promise<T> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.aiCompute(req);
    const res = await fetch(`${WEB_BASE}/api/ai`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `ai: HTTP ${res.status}`);
    return j as T;
  },

  // AI jobs changed (desktop: main's push; the web polls instead) → an unsubscribe.
  onAiJobsChanged: (cb: () => void): (() => void) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = (window as any).electronAPI;
    if (isElectron() && api?.onAiJobsChanged) return api.onAiJobsChanged(() => cb());
    return () => {};
  },

  // The audience of the chain (the personas of its nearest `.mdp` that has any); with `deck`
  // ({path, text?}), the audience personas the deck's @personas brings when it brings any.
  getAudience: async (dirs?: string[], deck?: { path: string; text?: string } | null): Promise<AudiencePersona[]> => {
    if (deck && deck.path) return await apiClient.aiCompute<AudiencePersona[]>({ area: 'personas', op: 'audience', dirs: dirs || [], deck: deck.path, text: deck.text });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getAudience(dirs);
    const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
    const res = await fetch(`${WEB_BASE}/api/audience${qs}`);
    if (!res.ok) throw new Error(`audience: HTTP ${res.status}`);
    return await res.json();
  },

  // The Claude Code kit of the AI review (desktop only; null on the web): its status
  // in ~/.claude, or install it.
  claudeReviewKit: async (action: 'status' | 'install' = 'status'): Promise<ClaudeReviewKit | null> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!isElectron() || !(window as any).electronAPI?.claudeReviewKit) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await (window as any).electronAPI.claudeReviewKit(action);
  },

  // The fonts the chain's `.mdp`s declare (raw requirements.json per `.mdp`).
  getFontRequirements: async (dirs?: string[]): Promise<RequirementsFile[]> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getFontRequirements(dirs);
    const qs = dirs && dirs.length ? `?dirs=${encodeURIComponent(dirs.join(','))}` : '';
    const res = await fetch(`${WEB_BASE}/api/fontRequirements${qs}`);
    if (!res.ok) throw new Error(`fontRequirements: HTTP ${res.status}`);
    return await res.json();
  },

  // Download a declared font into `configDir` as a font package (needs internet;
  // only on a user action). Resolves to { error } on failure.
  installFont: async (configDir: string, entry: object): Promise<FontInstallResult> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.installFont({ configDir, entry });
    const res = await fetch(`${WEB_BASE}/api/installFont`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ configDir, entry }),
    });
    try { return await res.json(); } catch { return { error: `installFont: HTTP ${res.status}` }; }
  },

  // Read a font file's own description (family, weight, licence, embedding rights).
  inspectFont: async (base64: string): Promise<FontInspection> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.inspectFont(base64);
    const res = await fetch(`${WEB_BASE}/api/inspectFont`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ base64 }),
    });
    if (!res.ok) throw new Error(`inspectFont: HTTP ${res.status}`);
    return await res.json();
  },

  // Existence + size of workspace files, without reading their contents.
  statFiles: async (paths: string[]): Promise<{ path: string; exists: boolean; isDir?: boolean; size?: number }[]> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.statFiles(paths);
    const res = await fetch(`${WEB_BASE}/api/statFiles`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths }),
    });
    if (!res.ok) throw new Error(`statFiles: HTTP ${res.status}`);
    return await res.json();
  },

  getAppVersion: async (): Promise<string> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      try { return await (window as any).electronAPI.getAppVersion(); } catch { /* fall through */ }
    }
    // Web (or Electron fallback): the version is baked in at build time.
    return APP_VERSION;
  },

  getModules: async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getModules();
    try {
      const res = await fetch(WEB_BASE + '/api/modules');
      if (res.ok) return await res.json();
    } catch (e) { console.error(e); }
    return [];
  },

  getModuleContent: async (modulePath: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getModuleContent(modulePath);
    try {
      const res = await fetch(`${WEB_BASE}/api/moduleContent?path=${encodeURIComponent(modulePath)}`);
      if (res.ok) return await res.text();
    } catch (e) { console.error(e); }
    return "";
  },

  getEffects: async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getEffects();
    try {
      const res = await fetch(WEB_BASE + '/api/effects');
      if (res.ok) return await res.json();
    } catch (e) { console.error(e); }
    return [];
  },

  getEffectContent: async (effectPath: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isElectron()) return await (window as any).electronAPI.getEffectContent(effectPath);
    try {
      const res = await fetch(`${WEB_BASE}/api/effectContent?path=${encodeURIComponent(effectPath)}`);
      if (res.ok) return await res.text();
    } catch (e) { console.error(e); }
    return "";
  },
};


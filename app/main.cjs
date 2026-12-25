const { app, BrowserWindow, ipcMain, Menu, dialog, protocol, net, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const isMac = process.platform === 'darwin';
const { pathToFileURL } = require('url');
const mdplink = require('./mdplink.cjs');
const fontsLib = require('./fonts.cjs');
const fontInstall = require('./fontInstall.cjs');
const skillsLib = require('./skills.cjs');
const glossaryLib = require('./glossary.cjs');
const audienceLib = require('./audience.cjs');
const sshTunnel = require('./sshTunnel.cjs');
const { openPartFile } = require('./partFile.cjs');
// Resolve a workspace-relative path through any `.mdplink` it crosses.
const vresolve = (rel) => mdplink.resolve(currentBaseDir, rel || '');
// Resolve to the FILE itself when the path is a `.mdplink` or a `.mdpgitrepos` (so
// delete/rename act on the link file, not its target); otherwise resolve normally
// through the link.
const vresolveSelf = (rel) =>
  /\.(mdplink|mdpgitrepos)$/i.test(rel || '') ? mdplink.resolveLinkFile(currentBaseDir, rel) : vresolve(rel);

process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';

const isDev = !app.isPackaged && process.env.NODE_ENV === 'development';

let isModified = false;
let forceClose = false;

if (process.platform === 'win32') {
  app.setAppUserModelId('jp.ac.kagawa-u.eng.kj.mdp');
}
if (isMac && !app.isPackaged) {
  app.dock.setIcon(path.join(__dirname, 'build', 'icon.png'));
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mdp-file',
    privileges: { secure: true, standard: true, supportFetchAPI: true, bypassCSP: true, corsEnabled: true }
  },
  {
    scheme: 'app-asset',
    privileges: {
      secure: true, standard: true, supportFetchAPI: true, bypassCSP: true, corsEnabled: true, allowServiceWorkers: true
    }
  }
]);

let currentBaseDir = null;

let mainWindow;

function createWindow() {
mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    frame: isMac ? true : false,
    titleBarStyle: 'hidden',
    trafficLightPosition: isMac ? { x: 16, y: 14 } : undefined,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    }
  });

  // Windows the renderer opens with window.open (presenter tool, output window)
  // inherit the main window's preferences. On top of that, keep their timers and
  // animation frames running while hidden or covered (e.g. the presenter behind
  // a full-screen slideshow on one display): the stopwatch, countdowns and the
  // rehearsal recorder must not freeze when the window is not on top.
  // Web links (e.g. a required font's homepage) go to the system browser instead —
  // an app window would hand the page the preload's file API.
  // window.open's width/height are the PAGE's size, as in a browser (not the frame's):
  // the output window then opens exactly at the deck's shape — no bars in a screen
  // share or a recording of it.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        useContentSize: true,
        webPreferences: {
          preload: path.join(__dirname, 'preload.cjs'),
          nodeIntegration: false,
          contextIsolation: true,
          backgroundThrottling: false,
        },
      },
    };
  });

  mainWindow.on('close', (e) => {
    if (isModified && !forceClose) {
      e.preventDefault();
      mainWindow.webContents.send('app-close-request');
    }
  });

  // When the main window is gone, quit the whole app. Otherwise the hidden
  // offscreen capture window (used for remote rasterization) keeps the process
  // alive headless — the app "disappears" but must be killed via Task Manager.
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (captureWin && !captureWin.isDestroyed()) { try { captureWin.destroy(); } catch (e) { /* ignore */ } }
    for (const w of showExportWins.values()) { if (!w.isDestroyed()) { try { w.destroy(); } catch (e) { /* ignore */ } } }
    if (process.platform !== 'darwin') app.quit();
  });

  // If the renderer crashes/hangs, don't leave a zombie hidden process behind.
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('Renderer gone:', details && details.reason);
    if (details && details.reason !== 'clean-exit' && process.platform !== 'darwin') {
      if (captureWin && !captureWin.isDestroyed()) { try { captureWin.destroy(); } catch (e) { /* ignore */ } }
      app.quit();
    }
  });

  mainWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }
}

// Developer conveniences for EVERY window (incl. child windows like the presenter
// popup, which otherwise have no way to open DevTools):
//  - F12 / Ctrl+Shift+I toggles DevTools on the focused window.
//  - Renderer console lines carrying the opt-in TTS diagnostics tag ([mdpTts …],
//    enabled via localStorage.mdpTtsDebug='1') are mirrored to the terminal, so
//    popup logs are readable even without DevTools.
app.on('web-contents-created', (_e, wc) => {
  wc.on('before-input-event', (_ev, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12' || (input.control && input.shift && (input.key === 'I' || input.key === 'i'))) {
      wc.toggleDevTools();
    }
  });
  wc.on('console-message', (ev, _level, legacyMessage) => {
    const msg = (ev && typeof ev === 'object' && typeof ev.message === 'string') ? ev.message : legacyMessage;
    if (typeof msg === 'string' && msg.includes('[mdpTts')) console.log(`[renderer] ${msg}`);
  });
});

// Versioned workspace font files, kept in memory (see the mdp-file handler).
const fontCache = new Map();
let fontCacheBytes = 0;
const FONT_CACHE_MAX = 200 * 1024 * 1024;
function fontCacheGet(key) {
  const buf = fontCache.get(key);
  if (!buf) return null;
  fontCache.delete(key); fontCache.set(key, buf);          // most recently used last
  return buf;
}
function fontCachePut(key, buf) {
  if (fontCache.has(key) || buf.length > FONT_CACHE_MAX / 4) return;
  fontCache.set(key, buf);
  fontCacheBytes += buf.length;
  for (const [k, b] of fontCache) {
    if (fontCacheBytes <= FONT_CACHE_MAX) break;
    fontCache.delete(k); fontCacheBytes -= b.length;
  }
}

app.whenReady().then(async () => {
  const { session } = require('electron');
  await session.defaultSession.clearCache();

  // Machine-local SSH state (jump-host bypass toggle, cache config) + offline cache
  // dir — kept out of the workspace.
  mdplink.initLocalState(path.join(app.getPath('userData'), 'mdp-local.json'), path.join(app.getPath('userData'), 'mdp-cache'));
  // SSH jump host for the TTS-server relay: pinned host keys and secrets encrypted with
  // the OS keystore, machine-local (see sshTunnel.cjs).
  sshTunnel.init({ file: path.join(app.getPath('userData'), 'mdp-ssh.json'), safeStorage: require('electron').safeStorage });
  // Read-only git links (`.mdpgitrepos`, app/gitLink.cjs): the commits fetched are kept in
  // userData (no `.git` in the workspace); host keys and secrets in the same store as above.
  // A check that finds a newer commit tells the windows (the tree lists the link again).
  mdplink.initGit({
    cacheDir: path.join(app.getPath('userData'), 'git-links'),
    ssh: sshTunnel,
    onChange: (_link, info) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('git-link-changed', { url: info.url, branch: info.branch, commit: info.commit });
      }
    },
  });
  // AI jobs (app/aiJobs.cjs): kept on this computer across restarts; each one's
  // transcript and pictures in userData/ai-jobs.
  aiJobsLib.configure({ file: path.join(app.getPath('userData'), 'mdp-ai-jobs.json'), transcriptDir: path.join(app.getPath('userData'), 'ai-jobs') });
  aiJobsLib.sharedStore().events.on('change', (e) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ai-jobs-changed', { id: e.id, what: e.what });
  });

  protocol.handle('mdp-file', async (request) => {
    try {
      // Strip the scheme AND any leading slashes: URLs are built with an EMPTY
      // authority (`mdp-file:///<path>`) so a leading dot-folder segment (e.g. the
      // managed `.mdp/images/…` store, or a custom `.mdp/themes/…` theme) is NOT
      // parsed as an invalid empty-label hostname — which fails to load. Legacy
      // host-form URLs (`mdp-file://sub/f`) still resolve (2 slashes stripped too).
      const urlStr = request.url.replace(/^mdp-file:\/\/+/, '');
      const cleanPath = decodeURIComponent(urlStr.split('?')[0]);
      const ext = path.extname(cleanPath).toLowerCase();

      // Workspace fonts (`.mdp/fonts`) are requested with a version token (`?v=`,
      // see src/features/fonts) that changes whenever the file does, so a versioned
      // font URL always means the same bytes: serve it from memory and let Chromium
      // keep it. Every window (main, presenter, output, capture) asks for the fonts
      // — over an SSH link that would otherwise re-download megabytes each time.
      const fontMime = Object.prototype.hasOwnProperty.call(fontsLib.FONT_MIME, ext.slice(1)) ? fontsLib.FONT_MIME[ext.slice(1)] : '';
      const version = fontMime ? new URLSearchParams(urlStr.split('?')[1] || '').get('v') : null;
      const fontKey = version ? `${cleanPath}?v=${version}` : '';
      let data = fontKey ? fontCacheGet(fontKey) : null;
      if (!data) {
        // Route through the VFS so files behind a `.mdplink` (local or remote) serve too.
        data = await mdplink.vfsReadBuffer(vresolve(cleanPath));
        if (fontKey) fontCachePut(fontKey, data);
      }
      if (fontKey) {
        return new Response(data, {
          headers: {
            'Content-Type': fontMime,
            'Content-Length': String(data.length),
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        });
      }

      let mimeType = 'application/octet-stream';

      if (ext === '.svg' || cleanPath.endsWith('.drawio.svg')) mimeType = 'image/svg+xml';
      else if (fontMime) mimeType = fontMime;
      else if (ext === '.png') mimeType = 'image/png';
      else if (ext === '.jpg' || ext === '.jpeg') mimeType = 'image/jpeg';
      else if (ext === '.gif') mimeType = 'image/gif';
      else if (ext === '.webp') mimeType = 'image/webp';
      else if (ext === '.css') mimeType = 'text/css';
      else if (ext === '.js') mimeType = 'text/javascript';
      else if (ext === '.json') mimeType = 'application/json';
      else if (ext === '.md' || ext === '.txt') mimeType = 'text/plain';
      // Video / audio: a <video>/<audio> element refuses to play without the correct
      // MIME type AND byte-range (206) support handled just below.
      else if (ext === '.mp4' || ext === '.m4v') mimeType = 'video/mp4';
      else if (ext === '.webm') mimeType = 'video/webm';
      else if (ext === '.ogv') mimeType = 'video/ogg';
      else if (ext === '.mov') mimeType = 'video/quicktime';
      else if (ext === '.mp3') mimeType = 'audio/mpeg';
      else if (ext === '.m4a') mimeType = 'audio/mp4';
      else if (ext === '.wav') mimeType = 'audio/wav';
      else if (ext === '.oga' || ext === '.ogg') mimeType = 'audio/ogg';

      // Media elements stream via HTTP Range requests (partial content). Without a
      // 206 + Content-Range reply, Chromium often refuses to start or can't seek.
      const total = data.length;
      const rangeHeader = request.headers.get('range') || request.headers.get('Range');
      if (rangeHeader) {
        const m = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        let start = m && m[1] !== '' ? parseInt(m[1], 10) : 0;
        let end = m && m[2] !== '' ? parseInt(m[2], 10) : total - 1;
        if (!Number.isFinite(start) || start < 0) start = 0;
        if (!Number.isFinite(end) || end >= total) end = total - 1;
        if (start > end || start >= total) {
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}`, 'Access-Control-Allow-Origin': '*' } });
        }
        const chunk = data.subarray(start, end + 1);
        return new Response(chunk, {
          status: 206,
          headers: {
            'Content-Type': mimeType,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunk.length),
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store'
          }
        });
      }

      return new Response(data, {
        headers: {
          'Content-Type': mimeType,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(total),
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0'
        }
      });
    } catch (e) {
      return new Response('File not found', { status: 404 });
    }
  });

  protocol.handle('app-asset', async (request) => {
    try {
      const urlStr = request.url.replace(/^app-asset:\/\//, '');
      const cleanPath = decodeURIComponent(urlStr.split('?')[0]);
      const baseDir = path.join(app.getAppPath(), 'dist');
      const absolutePath = path.join(baseDir, cleanPath);

      const data = await fs.readFile(absolutePath);

      let mimeType = 'application/octet-stream';
      const ext = path.extname(absolutePath).toLowerCase();
      if (ext === '.html') mimeType = 'text/html';
      else if (ext === '.js') mimeType = 'text/javascript';
      else if (ext === '.css') mimeType = 'text/css';
      else if (ext === '.svg') mimeType = 'image/svg+xml';
      else if (ext === '.png') mimeType = 'image/png';
      else if (ext === '.woff') mimeType = 'font/woff';
      else if (ext === '.woff2') mimeType = 'font/woff2';
      else if (ext === '.json') mimeType = 'application/json';
      return new Response(data, {
        headers: {
          'Content-Type': mimeType,
          'Access-Control-Allow-Origin': '*'
        }
      });
    } catch (e) {
      return new Response('File not found', { status: 404 });
    }
  });

  // YouTube embeds load from a file:// page (null origin); some videos then error
  // ("Video unavailable" / playback error) because YouTube can't verify the embedding
  // origin. Present a youtube.com Referer for youtube requests so the embedded player
  // behaves as if hosted on the web. (Requires internet — the app is otherwise
  // offline-first, so local video files are the primary path.)
  try {
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*', '*://*.googlevideo.com/*', '*://*.ytimg.com/*', '*://*.ggpht.com/*'] },
      (details, callback) => {
        details.requestHeaders['Referer'] = 'https://www.youtube.com/';
        callback({ requestHeaders: details.requestHeaders });
      }
    );
  } catch (e) { /* non-fatal */ }

  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.on('window-minimize', () => mainWindow?.minimize());
ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize();
  else mainWindow?.maximize();
});
ipcMain.on('window-close', () => mainWindow?.close());

ipcMain.on('app-close-confirmed', () => {
  forceClose = true;
  isModified = false;
  mainWindow?.close();
});

const remoteServer = require('./remoteServer.cjs');

ipcMain.handle('startRemoteServer', async () => {
  try {
    return await remoteServer.startRemoteServer({ distPath: path.join(app.getAppPath(), 'dist') });
  } catch (e) {
    console.error('Failed to start remote server:', e);
    return null;
  }
});

ipcMain.handle('getRemoteInfo', () => remoteServer.getRemoteInfo());

// The live remote (the device renders the deck itself): the files the deck being
// presented needs, listed by the renderer and resolved HERE against the current
// workspace (remoteFiles.cjs) — the remote server serves those and nothing else,
// and only to a device holding that presentation's channel + token.
ipcMain.handle('remoteGrantFiles', (_event, req) => {
  const remoteFiles = require('./remoteFiles.cjs');
  const paths = Array.isArray(req && req.paths) ? req.paths.slice(0, 4000) : [];
  const entries = [];
  for (const p of paths) {
    const rel = remoteFiles.normRel(p);
    if (!rel) continue;
    try { entries.push({ rel, target: vresolve(rel) }); } catch { /* not in the workspace */ }
  }
  return remoteFiles.grant(String((req && req.channel) || ''), String((req && req.token) || ''), entries);
});

ipcMain.handle('getAppVersion', () => app.getVersion());

// TTS-server calls from the renderer (an OpenAI-compatible speech API): such
// servers usually send no CORS headers, so the page's own fetch is blocked. The
// relay only forwards to the speech API's paths (see ttsRelay.cjs).
const { relayTtsHttp, abortTtsHttp } = require('./ttsRelay.cjs');
ipcMain.handle('ttsHttp', (_event, req) => relayTtsHttp(req));
// Stop / cancel in the renderer: cut the request off so the server stops too.
ipcMain.handle('ttsHttpAbort', (_event, id) => abortTtsHttp(id));
// The SSH jump host those calls may go through: the settings panel stores or
// clears a secret and learns WHETHER one is stored — it can never read one back —
// and pins the bastion's host key after the user compared the fingerprint.
const sshReply = (fn) => async (_event, req) => {
  try { return { ok: true, info: fn(req) }; }
  catch (e) { return { ok: false, problem: (e && e.sshProblem) || { code: 'error', message: String((e && e.message) || e) } }; }
};
ipcMain.handle('ttsSshInfo', sshReply((req) => sshTunnel.info(req)));
ipcMain.handle('ttsSshSecret', sshReply((req) => { const r = sshTunnel.setSecret(req); mdplink.gitCredentialsChanged(); return r; }));
ipcMain.handle('ttsSshTrust', sshReply((req) => { const r = sshTunnel.trust(req); mdplink.gitCredentialsChanged(); return r; }));
ipcMain.handle('ttsSshForget', sshReply((req) => { const r = sshTunnel.forget(req); mdplink.gitCredentialsChanged(); return r; }));
// The same store serves the read-only git links (and their bastions): the same four,
// under names that are not the TTS panel's.
ipcMain.handle('sshInfo', sshReply((req) => sshTunnel.info(req)));
ipcMain.handle('sshSecret', sshReply((req) => { const r = sshTunnel.setSecret(req); mdplink.gitCredentialsChanged(); return r; }));
ipcMain.handle('sshTrust', sshReply((req) => { const r = sshTunnel.trust(req); mdplink.gitCredentialsChanged(); return r; }));
ipcMain.handle('sshForget', sshReply((req) => { const r = sshTunnel.forget(req); mdplink.gitCredentialsChanged(); return r; }));
// A git link's state — the commit shown, when it was checked, offline or the problem;
// `force` asks the server now (the tree's 「最新にする」).
ipcMain.handle('gitLinkInfo', async (_event, { path: rel, force } = {}) => {
  if (!currentBaseDir) return null;
  return mdplink.gitLinkInfo(currentBaseDir, rel || '', { force: !!force });
});

// The output window (`#/output`) asks to keep its CONTENT at the deck's aspect
// ratio, so a drag-resize can never letterbox what a screen share captures.
// Electron applies the constraint to the drag itself — on Windows to the whole
// window, frame included, so the page trims its height once a resize settles.
ipcMain.on('window-set-aspect-ratio', (event, ratio) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const r = Number(ratio);
  if (!win || win.isDestroyed() || !isFinite(r) || r <= 0) return;
  win.setAspectRatio(r);
  win.setBackgroundColor('#000000');
  win.setMenuBarVisibility(false);
});

ipcMain.on('stopRemoteServer', () => remoteServer.stopRemoteServer());

// ---- Slideshow display picking (multi-monitor) ------------------------------
// The slideshow is an HTML-fullscreen overlay inside the main window, so it
// fullscreens on whichever display the window happens to sit on. These handlers
// let the renderer move the window to a chosen display first and put it back
// when the show ends — notably for a laptop + HDMI dummy plug, where the
// presenter tool stays on the visible screen while the show runs (and is
// screen-shared) on the dummy display.
let preShowPlacement = null;   // main window's { bounds, maximized } before the move

ipcMain.handle('getDisplays', () => {
  const primaryId = screen.getPrimaryDisplay().id;
  const currentId = mainWindow && !mainWindow.isDestroyed()
    ? screen.getDisplayMatching(mainWindow.getBounds()).id : null;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: d.label || `Display ${i + 1}`,
    width: d.bounds.width,
    height: d.bounds.height,
    primary: d.id === primaryId,
    current: d.id === currentId,
  }));
});

ipcMain.handle('moveToDisplay', (event, displayId) => {
  if (!mainWindow || mainWindow.isDestroyed()) return { success: false };
  const target = screen.getAllDisplays().find((d) => d.id === Number(displayId));
  if (!target) return { success: false };
  if (screen.getDisplayMatching(mainWindow.getBounds()).id === target.id) {
    return { success: true, moved: false };
  }
  // Remember where the window was — only for the FIRST move of a show, so a
  // stray second call can never make "restore" bounce to the show display.
  if (!preShowPlacement) {
    preShowPlacement = { bounds: mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() };
  }
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  mainWindow.setBounds(target.workArea);
  return { success: true, moved: true };
});

ipcMain.handle('restoreWindowPlacement', () => {
  if (!mainWindow || mainWindow.isDestroyed() || !preShowPlacement) return { success: false };
  const p = preShowPlacement;
  preShowPlacement = null;
  mainWindow.setBounds(p.bounds);
  if (p.maximized) mainWindow.maximize();
  return { success: true };
});

// ---- The screen stays on while a show runs ------------------------------------
// The slideshow, a narrated auto-play, the presenter view and the output window
// each say while they run (`setPresenting(reason, on)`); while any does, the display
// neither sleeps nor starts the screen saver (a display-required power request on
// Windows, an assertion on macOS, an inhibit on Linux). A window that closes takes
// its reasons with it — a crashed page never keeps the screen on.
const { powerSaveBlocker } = require('electron');
const presentingBy = new Map();   // webContents id → Set of reasons
let screenBlocker = null;
function updateScreenBlocker() {
  const on = [...presentingBy.values()].some((s) => s.size > 0);
  const running = screenBlocker != null && powerSaveBlocker.isStarted(screenBlocker);
  if (on && !running) screenBlocker = powerSaveBlocker.start('prevent-display-sleep');
  else if (!on && running) { powerSaveBlocker.stop(screenBlocker); screenBlocker = null; }
}
ipcMain.handle('setPresenting', (event, reason, on) => {
  const wc = event.sender;
  let set = presentingBy.get(wc.id);
  if (!set) {
    set = new Set();
    presentingBy.set(wc.id, set);
    const id = wc.id;
    wc.once('destroyed', () => { presentingBy.delete(id); updateScreenBlocker(); });
  }
  const r = String(reason || 'show').slice(0, 40);
  if (on) set.add(r); else set.delete(r);
  updateScreenBlocker();
  return { screenOn: screenBlocker != null };
});

let captureWin = null;
async function ensureCaptureWin() {
  if (captureWin && !captureWin.isDestroyed()) return captureWin;
  captureWin = new BrowserWindow({
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      // Keep laying out and painting while hidden (see captureSlideNow).
      backgroundThrottling: false,
    },
  });
  await captureWin.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'), { hash: '/capture' });
  return captureWin;
}

// The window the audience sees, for recording a live presentation: the output
// window when one is open (aspect-locked — made for capture), else the window that
// asks (its slideshow). Recorded as a TAB (getUserMedia chromeMediaSource 'tab',
// `id` valid for 10 s and only for the asking page): the page's own pixels, never
// the window frame, re-rendered at the capture size, and it keeps recording while
// the window is covered, minimised or on another display. `width`/`height` = the
// page's size (its shape decides the video's).
ipcMain.handle('getSlideWindowSource', (event) => {
  const output = BrowserWindow.getAllWindows().find((w) =>
    !w.isDestroyed() && w !== captureWin && /#\/output/.test(w.webContents.getURL()));
  const win = output || BrowserWindow.fromWebContents(event.sender);
  if (!win) throw new Error('There is no window to record.');
  const [width, height] = win.getContentSize();
  return { id: win.webContents.getMediaSourceId(event.sender), which: output ? 'output' : 'main', width, height };
});

// The "exact" video export records the REAL narrated auto-play: it runs in a hidden
// window of its own (`#/show-export?job=…`, the deck handed over by the page that
// asked), is recorded as a tab by that page (picture and sound), and is closed
// when the job ends. Never shown, but painting (paintWhenInitiallyHidden) and never
// throttled; its sound is muted here — a tab capture still receives it — so a
// background export never plays aloud. Sized to the slide's CSS size: the capture
// re-renders it at the video's size.
const showExportWins = new Map();   // job id → BrowserWindow
ipcMain.handle('openShowExport', async (_event, req) => {
  const jobId = String((req && req.jobId) || '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) throw new Error('invalid job id');
  const width = Math.max(320, Math.min(7680, Math.round(Number(req.width) || 1280)));
  const height = Math.max(180, Math.min(4320, Math.round(Number(req.height) || 720)));
  const old = showExportWins.get(jobId);
  if (old && !old.isDestroyed()) old.destroy();
  const win = new BrowserWindow({
    show: false,
    paintWhenInitiallyHidden: true,
    useContentSize: true,
    width, height,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  showExportWins.set(jobId, win);
  win.on('closed', () => { if (showExportWins.get(jobId) === win) showExportWins.delete(jobId); });
  win.webContents.setAudioMuted(true);
  await win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'), { hash: `/show-export?job=${jobId}` });
  return true;
});
// A tab-capture source id of that window for the asking page (valid 10 s).
ipcMain.handle('showExportSource', (event, jobId) => {
  const win = showExportWins.get(String(jobId));
  if (!win || win.isDestroyed()) throw new Error('The export window is gone.');
  return { id: win.webContents.getMediaSourceId(event.sender) };
});
ipcMain.handle('closeShowExport', (_event, jobId) => {
  const win = showExportWins.get(String(jobId));
  if (win && !win.isDestroyed()) win.destroy();
  showExportWins.delete(String(jobId));
  return true;
});

// One capture window serves every caller (remote images, PowerPoint, video frames):
// captures run one at a time, or two callers would resize and re-render the window
// under each other.
let captureChain = Promise.resolve();
let lastCaptureAt = 0;
ipcMain.handle('captureSlide', (event, data) => {
  const run = captureChain.then(() => captureSlideNow(data));
  captureChain = run.catch(() => {});
  return run;
});

async function captureSlideNow(data) {
  const win = await ensureCaptureWin();
  // A hidden window CAN be sized past the display (verified: 2038x2880 on a
  // 2560x1392 work area captures fine), so no clamping workaround is needed —
  // but an empty capture must not be passed on as a "data:," that only fails
  // several layers later, in an image decoder.
  // `outWidth`/`outHeight` = a video frame: the page scales the slide up to that
  // size, and PNG bytes of exactly that many pixels come back (not a data URL).
  const out = data.outWidth && data.outHeight ? { w: Math.round(data.outWidth), h: Math.round(data.outHeight) } : null;
  const wantW = out ? out.w : Math.round(data.width);
  const wantH = out ? out.h : Math.round(data.height);
  win.setContentSize(wantW, wantH);
  win.webContents.send('capture-render', data);
  // Bounded wait: if the offscreen renderer errors/reloads and never reports
  // ready, resolve anyway — an un-timed listener would leak (one per capture)
  // and hang the invoking IPC forever.
  const ready = await new Promise((resolve) => {
    const timer = setTimeout(() => { ipcMain.removeListener('capture-ready', handler); resolve(false); }, 20000);
    const handler = (e, id) => {
      if (id === data.id) { clearTimeout(timer); ipcMain.removeListener('capture-ready', handler); resolve(true); }
    };
    ipcMain.on('capture-ready', handler);
  });
  // A frame baked into a video must not be a half-rendered slide.
  if (!ready && out) throw new Error('The slide did not finish rendering within 20 s.');
  // The window is hidden: after a while without a capture it stops producing frames,
  // and capturePage handed back the LAST one — the slide captured before (a deck
  // opened 10 s later came back as the previous deck's slide), or the new slide
  // without the glyphs of a font that arrived a moment after it was laid out
  // (2026-10-29). A first capture wakes it; the one taken a little later is current.
  // Captures in quick succession (a video's frames) need no waking.
  if (Date.now() - lastCaptureAt > 1000) {
    await win.webContents.capturePage();
    await new Promise((r) => setTimeout(r, 120));
  }
  const img = await win.webContents.capturePage();
  lastCaptureAt = Date.now();
  if (img.isEmpty()) throw new Error(`captureSlide produced an empty image (requested ${wantW}x${wantH}, window ${win.getContentSize().join('x')})`);
  if (out) {
    // capturePage returns device pixels (×1.5 on a 150 % display): resample to the frame size.
    const size = img.getSize();
    const frame = size.width === out.w && size.height === out.h ? img : img.resize({ width: out.w, height: out.h, quality: 'best' });
    return frame.toPNG();
  }
  return img.toDataURL();
}

app.on('before-quit', () => {
  remoteServer.stopRemoteServer();
  mdplink.closeAll();
  sshTunnel.closeAll();
  // A video export cut off by quitting leaves no half-written file behind.
  for (const w of streamWrites.values()) {
    try { fsSync.closeSync(w.fh.fd); } catch { /* ignore */ }
    try { fsSync.rmSync(w.tmp, { force: true }); } catch { /* ignore */ }
  }
  streamWrites.clear();
  // a claude -p run is stopped with MDP (its job is marked failed on the next start)
  try { if (aiRunnerInst) aiRunnerInst.stopAll(); } catch { /* ignore */ }
  try { aiJobsLib.sharedStore().flush(); } catch { /* ignore */ }
  try { require('./mcp-bridge.cjs').stop(); } catch { /* ignore */ }
  if (captureWin && !captureWin.isDestroyed()) captureWin.destroy();
});

ipcMain.handle('setBaseDir', async (event, dirPath) => {
  if (dirPath && fsSync.existsSync(dirPath)) {
    currentBaseDir = dirPath;
    return { success: true };
  }
  return { success: false };
});

// The app's display language (src/i18n): the renderer says which one, main words its own
// dialogs in it. Only what main shows itself — everything else is the renderer's.
let uiLang = 'en';
ipcMain.on('set-ui-language', (_event, lang) => { uiLang = lang === 'ja' ? 'ja' : 'en'; });
const UI_JA = {
  'Choose the MCP host config file': 'MCP ホストの設定ファイルを選ぶ',
  'All files': 'すべてのファイル',
  'Select a folder': 'フォルダを選ぶ',
  'Select a file': 'ファイルを選ぶ',
  'Save the video as': '動画の保存先',
  'Video': '動画',
  'Export as PDF': 'PDF として書き出す',
  'PDF Files': 'PDF ファイル',
  'Export': '書き出す',
  'File': 'ファイル',
};
const ui = (text) => (uiLang === 'ja' && UI_JA[text]) || text;

ipcMain.handle('openFolder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });
  if (!result.canceled && result.filePaths.length > 0) {
    currentBaseDir = result.filePaths[0];
    return { path: currentBaseDir, tree: await buildFileTree(currentBaseDir) };
  }
  return null;
});

// Reveal a workspace folder in the OS file manager (Explorer / Finder / …).
// `relPath` is relative to the workspace root (empty string = the root itself).
ipcMain.handle('openInFileManager', async (event, relPath) => {
  if (!currentBaseDir) return { success: false };
  // Resolve through the VFS so a `.mdplink` local link (or a folder inside one)
  // reveals its real local target. A remote (SSH) target has no local path → refuse.
  const target = vresolve(relPath || '');
  if (target.kind !== 'local') return { success: false, remote: true };
  const err = await shell.openPath(target.abs); // '' on success, else an error message
  return { success: !err, error: err || undefined };
});

ipcMain.handle('saveFile', async (event, { filename, content, isBase64 }) => {
  if (!currentBaseDir) return { success: false };
  await mdplink.vfsWrite(vresolve(filename), Buffer.from(content, isBase64 ? 'base64' : 'utf-8'));
  return { success: true };
});

ipcMain.handle('createFile', async (event, { path: itemPath, type }) => {
  if (!currentBaseDir) return { success: false };
  if (type === 'directory') await mdplink.vfsMkdirp(vresolve(itemPath));
  else await mdplink.vfsWrite(vresolve(itemPath), Buffer.from('', 'utf-8'));
  return { success: true };
});

ipcMain.handle('readFileText', async (event, filePath) => {
  if (!currentBaseDir) return "";
  return await mdplink.vfsReadText(vresolve(filePath));
});

// Read/write a `.mdplink` file's RAW JSON (bypasses link traversal so the config
// itself is read, not the directory it points to).
ipcMain.handle('getLinkConfig', async (event, relPath) => {
  if (!currentBaseDir) return "";
  return await mdplink.vfsReadText(mdplink.resolveLinkFile(currentBaseDir, relPath));
});
ipcMain.handle('setLinkConfig', async (event, { path: relPath, content }) => {
  if (!currentBaseDir) return { success: false };
  await mdplink.vfsWrite(mdplink.resolveLinkFile(currentBaseDir, relPath), Buffer.from(content, 'utf-8'));
  return { success: true };
});

// Machine-local "bypass jump host" toggle for SSH links.
ipcMain.handle('getSshBypassJump', async () => mdplink.getBypassJump());
ipcMain.handle('setSshBypassJump', async (event, value) => { mdplink.setBypassJump(value); return { success: true }; });

// ---- MCP integration (Claude Desktop etc.) ----------------------------------
// A local control bridge the stdio MCP proxy (app/mcp-server.cjs) forwards tool
// calls to. Opt-in via Settings → MCP (the renderer mirrors the setting here).
const mcpBridge = require('./mcp-bridge.cjs');
mcpBridge.init({
  getBaseDir: () => currentBaseDir,
  getWindow: () => mainWindow,
  getAssetPath: (sub) => getAssetPath(sub),
  // Machine-local talk-time reading speed (chars/min) for get_deck_outline.
  getReadingCpm: () => {
    try { const s = JSON.parse(fsSync.readFileSync(path.join(app.getPath('userData'), 'mdp-app-settings.json'), 'utf8')); return (s && s.readingCharsPerMin) || 320; }
    catch { return 320; }
  },
});
ipcMain.handle('setMcpEnabled', async (event, enabled) => {
  mcpWanted = !!enabled;
  // a claude -p run needs the bridge: it is stopped when the run ends instead
  if (!enabled && aiRunnerInst && aiRunnerInst.busy()) return { running: true, keptFor: 'claude -p' };
  return enabled ? await mcpBridge.start() : mcpBridge.stop();
});
ipcMain.handle('getMcpInfo', async () => {
  // Path of the stdio server for the Claude Desktop config snippet. In a packaged
  // app the file is shipped asar-UNPACKED so plain Node can execute it.
  const serverPath = app.isPackaged
    ? path.join(__dirname, 'mcp-server.cjs').replace('app.asar', 'app.asar.unpacked')
    : path.join(__dirname, 'mcp-server.cjs');
  return { running: mcpBridge.isRunning(), port: mcpBridge.getPort(), serverPath, exePath: process.execPath, isPackaged: app.isPackaged };
});
ipcMain.on('mcp-response', (event, payload) => mcpBridge.handleRendererResponse(payload));

// The stdio-server launch spec written into a host's config (dev: plain node;
// packaged: MDP.exe run as node against the asar-unpacked file). `withType` adds
// the explicit `"type": "stdio"` that Claude Code's `~/.claude.json` expects.
function mdpServerSpec(withType) {
  const serverPath = app.isPackaged
    ? path.join(__dirname, 'mcp-server.cjs').replace('app.asar', 'app.asar.unpacked')
    : path.join(__dirname, 'mcp-server.cjs');
  const base = app.isPackaged
    ? { command: process.execPath, args: [serverPath], env: { ELECTRON_RUN_AS_NODE: '1' } }
    : { command: 'node', args: [serverPath] };
  return withType ? { type: 'stdio', ...base } : base;
}

// Well-known GLOBAL JSON config files we can read + register into. `appData` is
// Roaming (win) / Application Support (mac) / ~/.config (linux) — the Claude
// Desktop parent on every platform. Claude Code's USER scope lives at top-level
// `mcpServers` in ~/.claude.json (which also holds history/auth — handled with
// care below). VS Code stays copy-only (config is per-project).
function hostConfigPath(host) {
  if (host === 'claude-desktop') return path.join(app.getPath('appData'), 'Claude', 'claude_desktop_config.json');
  if (host === 'cursor') return path.join(app.getPath('home'), '.cursor', 'mcp.json');
  if (host === 'claude-code') return path.join(app.getPath('home'), '.claude.json');
  return null;
}
// The config file to actually read/write for a host: an explicit user-picked path
// wins over the platform-default guess (the guess is often wrong for non-standard
// installs). `override` must be a non-empty string; anything else falls back.
function resolveHostConfigPath(host, override) {
  if (typeof override === 'string' && override.trim()) return override.trim();
  return hostConfigPath(host);
}
// Claude Code's file is huge and sensitive → show ONLY its mcpServers section, and
// register with the explicit stdio `type`.
const isBigHostFile = (host) => host === 'claude-code';

// Read a host config for display: path, existence, the shown text (the whole small
// file, or just mcpServers for the big Claude Code file), whether `mdp` is already
// registered, and whether the file is unparseable.
ipcMain.handle('mcpGetHostConfig', async (event, host, overridePath) => {
  const p = resolveHostConfigPath(host, overridePath);
  if (!p) return { supported: false };
  try {
    const raw = fsSync.readFileSync(p, 'utf8');
    let parsed = null, invalid = false, hasEntry = false;
    try { parsed = JSON.parse(raw); hasEntry = !!(parsed && parsed.mcpServers && parsed.mcpServers.mdp); }
    catch { invalid = true; }
    const text = invalid
      ? (isBigHostFile(host) ? '(the file is not valid JSON)' : raw)
      : isBigHostFile(host)
        ? JSON.stringify({ mcpServers: (parsed && parsed.mcpServers) || {} }, null, 2)
        : raw;
    return { supported: true, path: p, exists: true, text, hasEntry, invalid, subset: isBigHostFile(host) };
  } catch {
    return { supported: true, path: p, exists: false, text: '', hasEntry: false, invalid: false, subset: isBigHostFile(host) };
  }
});

// Let the user PICK the host config JSON themselves, so MDP never has to guess a
// path. Defaults the dialog to the platform-default location. Returns the chosen
// absolute path (or { canceled: true }).
ipcMain.handle('mcpPickHostConfig', async (event, host) => {
  const guess = hostConfigPath(host);
  const opts = {
    title: ui('Choose the MCP host config file'),
    properties: ['openFile', 'createDirectory', 'promptToCreate', 'showHiddenFiles'],
    filters: [{ name: 'JSON', extensions: ['json'] }, { name: ui('All files'), extensions: ['*'] }],
  };
  if (guess) opts.defaultPath = guess;
  try {
    const res = await dialog.showOpenDialog(mainWindow, opts);
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { canceled: true };
    return { canceled: false, path: res.filePaths[0] };
  } catch (e) {
    return { canceled: true, error: e.message };
  }
});

// Register (overwrite) the `mdp` entry in a host config, PRESERVING every other key
// and server. Refuses to touch a file that exists but isn't valid JSON. Stashes a
// one-file backup first (important for the big Claude Code config).
ipcMain.handle('mcpRegisterHost', async (event, host, overridePath) => {
  const p = resolveHostConfigPath(host, overridePath);
  if (!p) return { success: false, error: 'This host is set up by copying the snippet.' };
  let config = {};
  let existed = false;
  try {
    const text = fsSync.readFileSync(p, 'utf8');
    existed = true;
    try { config = JSON.parse(text); }
    catch { return { success: false, error: 'The existing config file is not valid JSON — fix it manually first (its contents are shown above).' }; }
    if (!config || typeof config !== 'object' || Array.isArray(config)) return { success: false, error: 'The existing config is not a JSON object.' };
  } catch { config = {}; /* file absent → create it */ }
  config.mcpServers = (config.mcpServers && typeof config.mcpServers === 'object') ? config.mcpServers : {};
  config.mcpServers.mdp = mdpServerSpec(isBigHostFile(host));
  try {
    fsSync.mkdirSync(path.dirname(p), { recursive: true });
    if (existed) { try { fsSync.copyFileSync(p, `${p}.mdp-backup`); } catch { /* best-effort backup */ } }
    fsSync.writeFileSync(p, JSON.stringify(config, null, 2));
    return { success: true, path: p, backup: existed ? `${p}.mdp-backup` : undefined };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// Machine-local app settings (theme / font / shortcuts / author) — userData file,
// so they persist per install independent of the (possibly read-only) workspace.
const appSettingsFile = () => path.join(app.getPath('userData'), 'mdp-app-settings.json');
ipcMain.handle('getAppSettings', async () => {
  try { return JSON.parse(fsSync.readFileSync(appSettingsFile(), 'utf-8')); } catch { return null; }
});
ipcMain.handle('setAppSettings', async (event, obj) => {
  try { fsSync.writeFileSync(appSettingsFile(), JSON.stringify(obj, null, 2)); } catch { /* ignore */ }
  return { success: true };
});

// Offline cache for remote (`.mdplink` SSH) files.
ipcMain.handle('getCacheInfo', async () => mdplink.getCacheInfo());
ipcMain.handle('setCacheConfig', async (event, cfg) => { mdplink.setCacheConfig(cfg || {}); return mdplink.getCacheInfo(); });
ipcMain.handle('clearCache', async () => { mdplink.clearCache(); return mdplink.getCacheInfo(); });
ipcMain.handle('prefetchDeck', async (event, relPath) => {
  if (!currentBaseDir) return { ok: 0, fail: 0, total: 0 };
  return await mdplink.prefetchDeck(currentBaseDir, relPath);
});

// Native picker. `options.directory` selects a FOLDER (e.g. a local link target);
// otherwise a FILE (e.g. an SSH key). Returns the chosen path or null.
ipcMain.handle('pickFile', async (event, options) => {
  const directory = !!(options && options.directory);
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: [directory ? 'openDirectory' : 'openFile', 'showHiddenFiles'],
    title: (options && options.title) || ui(directory ? 'Select a folder' : 'Select a file'),
    filters: (options && options.filters) || [],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

// Write bytes to an ABSOLUTE path the user picked (image export). Unlike
// 'saveFile' this deliberately bypasses the workspace VFS: the destination
// comes from a native folder dialog and may sit anywhere on disk.
ipcMain.handle('writeBinaryToPath', async (event, { filePath, content }) => {
  await fs.writeFile(filePath, Buffer.from(content, 'base64'));
  return true;
});

// Streamed writes for the video export (hundreds of MB — never one base64 string).
// A workspace file is opened as `<name>.part`, written in chunks at the positions
// the MP4 muxer asks for (it patches its header last), then renamed into place —
// or deleted when the export is cancelled or fails. Video / subtitle files only.
// The part file is opened exclusively (app/partFile.cjs): another export of the same
// video — the web server writing into the same folder — is not overwritten.
const streamWrites = new Map();   // id → { fh, tmp, final }
// A video goes beside its deck (a LOCAL folder of the workspace) or to a file the
// user picked in the save dialog below — a deck behind an SSH link can only use the
// latter. A pick allows that file only: its name with .mp4 / .webm (the encoder may
// fall back to WebM) and .vtt (the subtitles beside it) — never anywhere else, so a
// page cannot write wherever it likes.
const VIDEO_EXT = /\.(mp4|webm|vtt)$/i;
const pickedVideos = new Set();   // absolute paths without the extension
const videoStem = (abs) => path.resolve(abs).replace(VIDEO_EXT, '');
ipcMain.handle('videoTargetOf', async (_event, deckRel) => {
  const base = String(deckRel || '').replace(/\.slide\.md$/i, '').replace(/\.md$/i, '');
  const t = vresolve(`${base}.mp4`);
  return { local: t.kind === 'local' };
});
ipcMain.handle('videoSaveDialog', async (event, { name, folder }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return null;
  const file = `${String(name || 'video').replace(/[\\/:*?"<>|]/g, '_')}.mp4`;
  const dir = folder && path.isAbsolute(folder) && fsSync.existsSync(folder) ? folder : app.getPath('videos');
  const { filePath, canceled } = await dialog.showSaveDialog(win, {
    title: ui('Save the video as'),
    defaultPath: path.join(dir, file),
    filters: [{ name: ui('Video'), extensions: ['mp4'] }],
  });
  if (canceled || !filePath) return null;
  const abs = path.resolve(VIDEO_EXT.test(filePath) ? filePath.replace(VIDEO_EXT, '.mp4') : `${filePath}.mp4`);
  pickedVideos.add(videoStem(abs));
  return abs;
});
// A finished video outside the workspace (picked above): play it in the system's
// player, or show it in its folder.
ipcMain.handle('videoFileOpen', async (_event, { file, reveal }) => {
  const abs = path.resolve(String(file || ''));
  if (!path.isAbsolute(String(file || '')) || !VIDEO_EXT.test(abs) || !pickedVideos.has(videoStem(abs))) throw new Error('Not a video this app saved.');
  if (reveal) shell.showItemInFolder(abs);
  else { const err = await shell.openPath(abs); if (err) throw new Error(err); }
  return true;
});
ipcMain.handle('streamFileOpen', async (_event, relPath) => {
  const p = String(relPath || '');
  if (!VIDEO_EXT.test(p)) throw new Error('Only a video or subtitle file can be written this way.');
  let abs;
  if (path.isAbsolute(p)) {
    abs = path.resolve(p);
    if (!pickedVideos.has(videoStem(abs))) throw new Error('A video is saved beside its deck or where you chose in the save dialog.');
  } else {
    const target = vresolve(p);
    if (target.kind !== 'local') throw new Error('This deck is reached through an SSH link, where videos cannot be written — choose where to save the video (Export → Narrated video → Save to).');
    abs = target.abs;
  }
  // This app exports one video at a time, so a stream still open on the same file
  // was left by a page reloaded mid-export: drop it rather than wait for it.
  for (const [oldId, w] of streamWrites) {
    if (w.final !== abs) continue;
    streamWrites.delete(oldId);
    await w.fh.close().catch(() => {});
    await fs.rm(w.tmp, { force: true }).catch(() => {});
  }
  const { part: tmp, fh } = await openPartFile(abs);
  const id = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  streamWrites.set(id, { fh, tmp, final: abs });
  return id;
});
ipcMain.handle('streamFileWrite', async (_event, { id, position, data }) => {
  const w = streamWrites.get(id);
  if (!w) throw new Error('This file is no longer open.');
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  await w.fh.write(buf, 0, buf.length, position);
  return true;
});
ipcMain.handle('streamFileClose', async (_event, { id, commit }) => {
  const w = streamWrites.get(id);
  if (!w) return false;
  streamWrites.delete(id);
  await w.fh.close();
  if (!commit) { await fs.rm(w.tmp, { force: true }); return false; }
  try {
    await fs.rm(w.final, { force: true });
    await fs.rename(w.tmp, w.final);
  } catch (e) {
    await fs.rm(w.tmp, { force: true }).catch(() => {});
    throw new Error(`Could not replace ${path.basename(w.final)} — is it open (e.g. playing in the preview)? ${e.code || e.message}`);
  }
  return true;
});

ipcMain.handle('getFileAsDataUrl', async (event, filePath) => {
  if (!currentBaseDir) return "";
  const ext = path.extname(filePath).toLowerCase().replace('.', '');
  const mimeType = ext === 'svg' ? 'image/svg+xml' : `image/${ext}`;
  const base64 = (await mdplink.vfsReadBuffer(vresolve(filePath))).toString('base64');
  return `data:${mimeType};base64,${base64}`;
});

ipcMain.handle('deleteFiles', async (event, { paths }) => {
  if (!currentBaseDir) return { success: false };
  for (const p of paths) await mdplink.vfsRemove(vresolveSelf(p));
  return { success: true };
});

ipcMain.handle('renameFile', async (event, { oldPath, newPath }) => {
  if (!currentBaseDir) return { success: false };
  await mdplink.vfsRename(vresolve(oldPath), vresolve(newPath));
  return { success: true };
});

ipcMain.handle('moveFile', async (event, { sourcePaths, targetPath }) => {
  if (!currentBaseDir) return { success: false };
  for (const p of sourcePaths) {
    const fileName = path.basename(p);
    await mdplink.vfsRename(vresolve(p), vresolve(`${targetPath}/${fileName}`));
  }
  return { success: true };
});

// Pick a name that doesn't collide in `targetDir`, inserting " copy" (then
// " copy 2", …) before the extension. The extension is taken from the FIRST dot
// so compound types (`.slide.md`, `.mdpmod.xml`) stay intact.
const uniqueCopyName = (targetDir, baseName) => {
  const dot = baseName.indexOf('.');
  const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
  const ext = dot > 0 ? baseName.slice(dot) : '';
  let candidate = baseName;
  let i = 0;
  while (fsSync.existsSync(path.join(targetDir, candidate))) {
    i += 1;
    candidate = i === 1 ? `${stem} copy${ext}` : `${stem} copy ${i}${ext}`;
  }
  return candidate;
};

// Like uniqueCopyName but VFS-aware (works inside a local/remote `.mdplink` target).
const uniqueCopyNameVfs = async (targetDir, baseName) => {
  const dot = baseName.indexOf('.');
  const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
  const ext = dot > 0 ? baseName.slice(dot) : '';
  let candidate = baseName;
  let i = 0;
  while (await mdplink.vfsExists(mdplink.childOf(targetDir, candidate))) {
    i += 1;
    candidate = i === 1 ? `${stem} copy${ext}` : `${stem} copy ${i}${ext}`;
  }
  return candidate;
};

ipcMain.handle('copyFiles', async (event, { sourcePaths, targetPath }) => {
  if (!currentBaseDir) return { success: false };
  const targetDir = vresolve(targetPath || '');
  await mdplink.vfsMkdirp(targetDir);
  const created = [];
  for (const p of sourcePaths) {
    const destName = await uniqueCopyNameVfs(targetDir, path.basename(p));
    await mdplink.vfsCopy(vresolve(p), mdplink.childOf(targetDir, destName));
    created.push((targetPath ? `${targetPath}/${destName}` : destName).replace(/^\//, ''));
  }
  return { success: true, paths: created };
});

const getAssetPath = (filename) => {
  return isDev
    ? path.join(process.cwd(), 'public', filename)
    : path.join(app.getAppPath(), 'dist', filename);
};

// `dirs` = the target folder's `.mdp` chain (root→nearest); custom templates merge
// across it with the NEAREST winning by file name. Omitted → root `.mdp` (legacy).
ipcMain.handle('getTemplates', async (event, dirs) => {
  let templates = [];
  if (currentBaseDir) {
    const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
    const byName = new Map();
    for (const cdir of chain) {
      try {
        for (const e of await mdplink.vfsList(vresolve(`${cdir}/templates`))) {
          if (!e.isDir && e.name.endsWith('.md')) byName.set(e.name, { name: e.name, path: `${cdir}/templates/${e.name}`, isCustom: true });
        }
      } catch (e) { /* templates dir absent in this `.mdp` */ }
    }
    templates.push(...byName.values());
  }
  const defaultDir = getAssetPath('templates');
  if (fsSync.existsSync(defaultDir)) {
    try {
      const files = await fs.readdir(defaultDir);
      const defaultTemplates = files.filter(f => f.endsWith('.md')).map(f => ({
        name: f,
        path: path.join(defaultDir, f),
        isCustom: false
      }));
      defaultTemplates.forEach(dt => {
        if (!templates.find(t => t.name === dt.name)) {
          templates.push(dt);
        }
      });
    } catch (e) {
      console.error('Error reading default templates:', e);
    }
  }
  if (templates.length === 0) {
    templates.push({ name: 'Default.slide.md', path: 'default', isCustom: false });
  }

  return templates;
});

ipcMain.handle('getTemplateContent', async (event, templatePath) => {
  try {
    // Built-in templates carry an ABSOLUTE asset path; workspace templates are
    // workspace-relative (may live in a nested `.mdp`, incl. behind a `.mdplink`).
    // The absolute check must be explicit — existsSync on a relative path would
    // resolve against the process CWD and could hit an unrelated file.
    if (templatePath && path.isAbsolute(templatePath) && fsSync.existsSync(templatePath)) {
      return await fs.readFile(templatePath, 'utf-8');
    }
    if (templatePath && currentBaseDir) {
      return await mdplink.vfsReadText(vresolve(templatePath));
    }
  } catch (e) {
    console.error('Error reading template content:', e);
  }
  return "# New Slide\n\n---\n\nContent...";
});

// `dirs` = the active deck's `.mdp` chain (root→nearest). Omitted → root `.mdp`.
ipcMain.handle('getSnipets', async (event, dirs) => {
  let snippets = [];
  const safeParseJSON = (str) => {
    return JSON.parse(str.replace(/^\uFEFF/, ''));
  };
  try {
    const defaultPath = getAssetPath('default-snippets.json');
    const data = await fs.readFile(defaultPath, 'utf-8');
    snippets = safeParseJSON(data);
  } catch (e) {
    console.error('Default snippets load failed:', e.message);
    snippets = [
      { category: "Markdown Basics", items: [ { label: "Bold", text: "**text**", description: "Make text bold" } ] },
      { category: "Slide Commands", items: [ { label: "New Slide", text: "\n---\n", description: "Create a new slide" } ] }
    ];
  }
  if (currentBaseDir) {
    // Custom snippet FILES cascade like other `.mdp` assets: merged across the
    // active deck's chain (root→nearest), the nearest `.mdp` winning by file name.
    const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
    const byName = new Map();
    for (const cdir of chain) {
      try {
        for (const e of await mdplink.vfsList(vresolve(`${cdir}/snippets`))) {
          if (!e.isDir && e.name.toLowerCase().endsWith('.json')) byName.set(e.name, `${cdir}/snippets/${e.name}`);
        }
      } catch (dirErr) { /* snippets dir absent in this `.mdp` */ }
    }
    for (const [file, rel] of byName) {
      try {
        const data = await mdplink.vfsReadText(vresolve(rel));
        const customSnippets = safeParseJSON(data);
        if (!Array.isArray(customSnippets)) {
          console.error(`Skipped ${file}: the entire JSON must be wrapped in [ ].`);
          continue;
        }
        customSnippets.forEach(category => {
          if (category.items && Array.isArray(category.items)) {
            category.items.forEach(item => item.isCustom = true);
            const existingCat = snippets.find(c => c.category === category.category);
            if (existingCat) {
              existingCat.items.push(...category.items);
            } else {
              snippets.push(category);
            }
          }
        });
      } catch (fileErr) {
        console.error(`Error parsing custom snippet (${file}):`, fileErr.message);
      }
    }
  }
  return snippets;
});

async function buildFileTree(dir, basePath = '') {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const nodes = [];
    for (const entry of entries) {
      // App-managed folders live under a single `.mdp/` directory; keep it (its
      // non-dot subfolders pass naturally). Also keep `.mdpignore` so the
      // search-exclusion marker is visible/manageable in the tree (matches the web
      // backend, which does not filter dotfiles). Skip all other dotfiles.
      if (entry.name.startsWith('.') && entry.name !== '.mdp' && entry.name !== '.mdpignore' && entry.name !== '.git') {
        continue;
      }
      const nodePath = basePath ? `${basePath}/${entry.name}` : entry.name;
      const isDir = entry.isDirectory();
      const node = {
        name: entry.name,
        path: nodePath,
        type: isDir ? 'directory' : 'file',
        isBinary: !isDir && /\.(png|jpe?g|gif|svg|webp|bmp|ico|heic|heif|avif|tiff?)$/i.test(entry.name)
      };
      if (isDir) {
        // SEALED: a `.git` or `.mdpignore` directory is shown but NEVER walked — its
        // subtree is kept out of the tree entirely (excluded from browsing, search
        // and `.mdp` resolution).
        if (entry.name === '.git' || fsSync.existsSync(path.join(dir, entry.name, '.mdpignore'))) {
          node.children = [];
          node.slideIgnored = true;
          node.sealed = true;
        } else {
          node.children = await buildFileTree(path.join(dir, entry.name), nodePath);
        }
      }
      nodes.push(node);
    }
    return nodes.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name);
      return a.type === 'directory' ? -1 : 1;
    });

  } catch (e) {
    console.error("Failed to build file tree:", e);
    return [];
  }
}

ipcMain.handle('getFileTree', async () => {
  if (!currentBaseDir) return [];
  // Link-aware tree (resolves `.mdplink` to local/remote contents).
  return (await mdplink.buildTree(currentBaseDir)).nodes;
});

// Lazily load the children of a deferred node (an SSH link or a remote subdir).
ipcMain.handle('getSubTree', async (event, relPath) => {
  if (!currentBaseDir) return { nodes: [] };
  return await mdplink.buildSubTree(currentBaseDir, relPath || '');
});

ipcMain.on('export-pdf', async (event, filename) => {
  const { BrowserWindow, dialog } = require('electron');
  const fs = require('fs');
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const defaultFileName = filename ? `${filename}.pdf` : 'presentation.pdf';
  try {
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      title: ui('Export as PDF'),
      defaultPath: defaultFileName,
      filters: [{ name: ui('PDF Files'), extensions: ['pdf'] }]
    });
    if (canceled || !filePath) return;
    const pdfData = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true
    });
    await fs.promises.writeFile(filePath, pdfData);
  } catch (error) {
    // Never let a dialog/print failure bubble up and wedge the main process.
    console.error('PDF Export Error:', error);
  }
});

// MCP export_pdf: the same print, written straight into the workspace (beside the
// deck — the bridge picks the name; a workspace path only, no dialog).
ipcMain.handle('exportPdfTo', async (event, rel) => {
  const { BrowserWindow } = require('electron');
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) throw new Error('No window to print.');
  if (!currentBaseDir) throw new Error('No workspace folder is open.');
  const p = String(rel || '').replace(/\\/g, '/');
  if (!/\.pdf$/i.test(p) || p.startsWith('/') || /^[a-z]:/i.test(p) || p.split('/').includes('..')) {
    throw new Error('A workspace-relative .pdf path is required.');
  }
  const pdfData = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  await mdplink.vfsWrite(vresolve(p), pdfData);
  return { bytes: pdfData.length };
});

// Save arbitrary BASE64 binary content via a native "Save As" dialog (used by the
// PowerPoint/PPTX export). Returns { saved, filePath } or { saved:false, canceled }.
// The dialog opens in the workspace folder, or in Downloads when `outsideWorkspace`
// is set — for personal data such as voice recordings, which must not land in a
// synced or shared workspace just because the user pressed Enter.
ipcMain.handle('saveBinaryDialog', async (event, { suggestedName, content, filterName, ext, outsideWorkspace }) => {
  const { BrowserWindow, dialog } = require('electron');
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return { saved: false };
  try {
    const dir = outsideWorkspace ? app.getPath('downloads') : currentBaseDir;
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      title: ui('Export'),
      defaultPath: dir ? path.join(dir, suggestedName || 'export') : (suggestedName || 'export'),
      filters: [{ name: filterName || ui('File'), extensions: [ext || 'bin'] }],
    });
    if (canceled || !filePath) return { saved: false, canceled: true };
    await fs.writeFile(filePath, Buffer.from(content, 'base64'));
    return { saved: true, filePath };
  } catch (error) {
    console.error('saveBinaryDialog Error:', error);
    return { saved: false, error: String(error) };
  }
});

// `dirs` = the active deck's `.mdp` config-dir chain (root→nearest); custom themes
// are merged across it with the NEAREST `.mdp` winning by name. Omitted/empty →
// `['.mdp']` (workspace root only = legacy behavior). Bundled defaults are lowest.
ipcMain.handle('getThemes', async (event, dirs) => {
  const byName = new Map();
  const defaultDir = getAssetPath('themes');
  if (fsSync.existsSync(defaultDir)) {
    try {
      for (const f of await fs.readdir(defaultDir)) if (f.endsWith('.css'))
        byName.set(f.replace('.css', ''), { name: f.replace('.css', ''), fileName: f, path: `themes/${f}`, isCustom: false });
    } catch (e) { console.error('Error reading default themes:', e); }
  }
  if (currentBaseDir) {
    const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
    for (const cdir of chain) {
      try {
        for (const e of await mdplink.vfsList(vresolve(`${cdir}/themes`))) if (!e.isDir && e.name.endsWith('.css'))
          byName.set(e.name.replace('.css', ''), { name: e.name.replace('.css', ''), fileName: e.name, path: `${cdir}/themes/${e.name}`, isCustom: true });
      } catch (e) { /* themes dir absent in this `.mdp` */ }
    }
  }
  return [...byName.values()];
});

// Workspace font packages (`<cdir>/fonts/<id>/`) across the active deck's `.mdp`
// chain (root→nearest), NEAREST winning on a family-name clash. See app/fonts.cjs.
ipcMain.handle('getFonts', async (event, dirs) => {
  if (!currentBaseDir) return [];
  const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
  return await fontsLib.listFonts(chain, vresolve, mdplink);
});

// Slide skills (`<cdir>/skills/<name>/SKILL.md` — the author's guides for AI
// authoring) across the deck's `.mdp` chain, NEAREST winning by name.
ipcMain.handle('getSkills', async (event, dirs) => {
  if (!currentBaseDir) return [];
  const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
  return await skillsLib.listSkills(chain, vresolve, mdplink);
});

// Glossaries (`<cdir>/glossary/<name>.md` — how the narrator reads a field's terms)
// across the deck's `.mdp` chain, root→nearest (a nearer file of the same name wins).
ipcMain.handle('getGlossaries', async (event, dirs) => {
  if (!currentBaseDir) return [];
  const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
  return await glossaryLib.listGlossaries(chain, vresolve, mdplink);
});

// A glossary's terms edited from the app (the Configure dialog's term table, the
// editor's "Add to glossary…"): one read-modify-write of `<cdir>/glossary/<name>.md`,
// the rest of the file kept (app/glossary.cjs editGlossaryText); a new file when
// `create`. → the counts and the glossary as it is now.
ipcMain.handle('glossaryEdit', async (event, args) => {
  if (!currentBaseDir) throw new Error('No workspace is open.');
  const a = args || {};
  const parts = glossaryLib.glossaryPathParts(a.path);
  if (!parts) throw new Error('Not a glossary: <folder>/.mdp/glossary/<name>.md');
  let text = null;
  try { text = String(await mdplink.vfsReadText(vresolve(a.path))); } catch { text = null; }
  const r = glossaryLib.editGlossaryText(text, { ...a, name: parts.name });
  await mdplink.vfsWrite(vresolve(a.path), Buffer.from(r.text, 'utf-8'));
  return { path: a.path, updated: r.updated, added: r.added, removed: r.removed, missing: r.missing, created: r.created, glossary: { ...glossaryLib.parseGlossary(r.text, parts.name), path: a.path, configDir: parts.cdir } };
});

// The story of a deck (app/storyService.cjs): `@story:` / `@step:` / `@branch:` in the
// deck, routed through knowledge graphs (`.kg.json` anywhere in the workspace). The view,
// a deck edit computed for the editor (one undo step), a graph's edits, the map's layout
// in the deck's records, a retired flow file moved into the deck. The renderer never
// parses a story or a graph itself — one implementation (app/story.cjs, app/knowledge.cjs).
const storyServiceLib = require('./storyService.cjs');
const storyService = storyServiceLib.createStoryService({
  read: (rel) => mdplink.vfsReadText(vresolve(rel)),
  write: (rel, text) => mdplink.vfsWrite(vresolve(rel), Buffer.from(text, 'utf-8')),
  remove: (rel) => mdplink.vfsRemove(vresolve(rel)),
  key: (rel) => storyServiceLib.targetKey(vresolve(rel)),
  // a graph in a git link is read only; the knowledge checks of a graph kept in git (a link's,
  // a clone's) are kept outside its repository
  readOnly: (rel) => mdplink.readOnlyReason(currentBaseDir, rel),
  inGit: (rel) => mdplink.gitRepoOf(currentBaseDir, rel),
  webUrl: (rel) => mdplink.webUrlOf(vresolve(rel)),
  checksPlace: (rel) => mdplink.kgChecksPlace(rel, (r) => vresolve(r)),
  gitCommit: (rel) => mdplink.gitCommitOf(vresolve(rel)),
  // the decks before a deck in its folder (what the lectures before it covered: the tags' findings)
  list: (rel) => mdplink.vfsList(vresolve(rel)),
});
ipcMain.handle('storyCompute', async (event, req) => {
  if (!currentBaseDir) throw new Error('No workspace is open.');
  return storyService.compute(req);
});

// Personas, slide paradigms and the deck's plan directives (app/aiService.cjs) — the
// same service as the web's POST /api/ai and the MCP tools.
const aiServiceLib = require('./aiService.cjs');
// AI jobs: the store is configured in whenReady (userData); claude -p (app/aiRunner.cjs)
// runs one when the person asks for it — Settings → AI support turns that on in the
// renderer, which passes those settings with each run.
const aiJobsLib = require('./aiJobs.cjs');
const aiRunnerLib = require('./aiRunner.cjs');
let mcpWanted = false;   // the person's MCP setting (setMcpEnabled)
let aiRunnerInst = null;
const aiRunnerOf = () => {
  if (!aiRunnerInst) {
    aiRunnerInst = aiRunnerLib.createRunner({
      store: aiJobsLib.sharedStore(),
      mcpServer: () => mdpServerSpec(false),
      // claude -p reaches MDP through the bridge: started for the run when it is off,
      // stopped again afterwards unless the person turned MCP on meanwhile
      ensureBridge: async () => {
        if (mcpBridge.isRunning()) return null;
        await mcpBridge.start();
        return () => { if (!mcpWanted) mcpBridge.stop(); };
      },
      agentDefs: (job, own) => require('./aiJobKinds.cjs').agentsFor(job, own),
      log: (m) => console.warn(m),
      // where a run works (Settings → AI support → Working folder): the workspace (the
      // default — sessions collect in one place and can be continued there), the deck's
      // own folder (a deck behind an SSH link has none here: the workspace then), or an
      // empty temporary folder. The AI touches files only through MDP's tools either way.
      workDirFor: async (job, s) => {
        const mode = s.workDir || 'workspace';
        if (mode === 'isolated') return { kind: 'isolated' };
        const root = currentBaseDir;
        if (mode === 'deck' && job.deck) {
          try {
            const t = vresolve(path.posix.dirname(String(job.deck)));
            if (t && t.kind === 'local' && fsSync.existsSync(t.abs)) return { kind: 'deck', dir: t.abs };
            if (root) return { kind: 'workspace', dir: root, note: 'The deck is behind an SSH link — the run works in the workspace folder.' };
          } catch { /* fall back */ }
        }
        return root ? { kind: 'workspace', dir: root } : { kind: 'isolated', note: 'No workspace folder is open — an empty temporary folder is used.' };
      },
      // a session opened in Claude Code itself gets MDP's server under the same name
      terminalMcpFile: (name = 'mdp') => {
        const f = path.join(app.getPath('userData'), 'ai-jobs', `${name}-mcp.json`);
        try {
          fsSync.mkdirSync(path.dirname(f), { recursive: true });
          fsSync.writeFileSync(f, JSON.stringify({ mcpServers: { [name]: mdpServerSpec(false) } }, null, 1));
        } catch { return null; }
        return f;
      },
    });
  }
  return aiRunnerInst;
};
const aiService = aiServiceLib.createAiService({
  resolve: (rel) => vresolve(rel), vfs: mdplink,
  jobs: { key: () => currentBaseDir || '', get runner() { return aiRunnerOf(); }, workDir: () => currentBaseDir || null },
});
ipcMain.handle('aiCompute', async (event, req) => {
  if (!currentBaseDir) throw new Error('No workspace is open.');
  return aiService.compute(req);
});

// The audience of a chain: the personas of its nearest `.mdp` that has any (app/audience.cjs).
ipcMain.handle('getAudience', async (event, dirs) => {
  if (!currentBaseDir) return [];
  const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
  return await audienceLib.listAudience(chain, vresolve, mdplink);
});

// The Claude Code side of the AI review (the reviewer / reviser subagents and the
// loop skill, app/claude-review): is it installed in ~/.claude, and install it (a
// click in the Review panel — the only way this writes outside the workspace).
ipcMain.handle('claudeReviewKit', (event, action) => {
  const kit = require('./claudeReviewKit.cjs');
  return action === 'install' ? kit.installKit() : kit.kitStatus();
});

// The fonts the chain's `.mdp`s DECLARE (`<cdir>/fonts/requirements.json`, raw
// text per `.mdp`; the renderer parses and merges them).
ipcMain.handle('getFontRequirements', async (event, dirs) => {
  if (!currentBaseDir) return [];
  const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
  return await fontsLib.listFontRequirements(chain, vresolve, mdplink);
});

// Download a declared font (a requirements.json entry with a `source`) into a
// `.mdp` as a font package — only ever on a user action (offline-first). net.fetch
// goes through the system proxy settings. Returns { error } on failure.
ipcMain.handle('installFont', async (event, { configDir, entry } = {}) => {
  if (!currentBaseDir) return { error: 'No workspace is open.' };
  try {
    return await fontInstall.installFont({
      entry, configDir, resolveTarget: vresolve, vfs: mdplink,
      fetchImpl: (url, init) => net.fetch(url, init),
    });
  } catch (e) { return { error: e.message || String(e) }; }
});

// Describe a font file the user is about to add (family, weight, licence,
// embedding permission). Returns { error } for a file that is not a font.
ipcMain.handle('inspectFont', async (event, base64) => {
  try { return fontsLib.inspectFontBuffer(Buffer.from(String(base64 || ''), 'base64')); }
  catch (e) { return { error: e.message || String(e) }; }
});

// Existence + size of workspace files, without reading them (the official-asset
// check uses it for the large binary fonts).
ipcMain.handle('statFiles', async (event, paths) => {
  if (!currentBaseDir || !Array.isArray(paths)) return [];
  return await Promise.all(paths.map(async (p) => {
    try { const s = await mdplink.vfsStat(vresolve(String(p))); return { path: p, exists: true, isDir: s.isDir, size: s.size }; }
    catch { return { path: p, exists: false }; }
  }));
});

ipcMain.handle('getModules', async () => {
  let modules = [];

  if (currentBaseDir) {
    const customDir = path.join(currentBaseDir, '.mdp', 'modules');
    if (fsSync.existsSync(customDir)) {
      try {
        const files = await fs.readdir(customDir);
        const customModules = files.filter(f => f.endsWith('.mdpmod.xml')).map(f => ({
          name: f.replace('.mdpmod.xml', ''),
          fileName: f,
          path: `.mdp/modules/${f}`,
          isCustom: true
        }));
        modules.push(...customModules);
      } catch (e) { console.error('Error reading custom modules:', e); }
    }
  }

  const defaultDir = getAssetPath('modules');
  if (fsSync.existsSync(defaultDir)) {
    try {
      const files = await fs.readdir(defaultDir);
      const defaultModules = files.filter(f => f.endsWith('.mdpmod.xml')).map(f => ({
        name: f.replace('.mdpmod.xml', ''),
        fileName: f,
        path: `modules/${f}`,
        isCustom: false
      }));
      defaultModules.forEach(dm => {
        if (!modules.find(m => m.fileName === dm.fileName)) {
          modules.push(dm);
        }
      });
    } catch (e) { console.error('Error reading default modules:', e); }
  }
  return modules;
});

ipcMain.handle('getModuleContent', async (event, modulePath) => {
  try {
    if (modulePath) {
       const absolutePath = modulePath.startsWith('.mdp/')
          ? path.join(currentBaseDir, modulePath)
          : getAssetPath(modulePath);

       if (fsSync.existsSync(absolutePath)) {
         return await fs.readFile(absolutePath, 'utf-8');
       }
    }
  } catch (e) {
    console.error('Error reading module content:', e);
  }
  return "";
});

ipcMain.handle('getEffects', async () => {
  let effects = [];

  if (currentBaseDir) {
    const customDir = path.join(currentBaseDir, '.mdp', 'effects');
    if (fsSync.existsSync(customDir)) {
      try {
        const files = await fs.readdir(customDir);
        files.filter(f => f.endsWith('.mdpfx.xml')).forEach(f => {
          effects.push({ name: f.replace('.mdpfx.xml', ''), fileName: f, path: `.mdp/effects/${f}`, isCustom: true });
        });
      } catch (e) { console.error('Error reading custom effects:', e); }
    }
  }

  const defaultDir = getAssetPath('effects');
  if (fsSync.existsSync(defaultDir)) {
    try {
      const files = await fs.readdir(defaultDir);
      const defaultEffects = files.filter(f => f.endsWith('.mdpfx.xml')).map(f => ({
        name: f.replace('.mdpfx.xml', ''),
        fileName: f,
        path: `effects/${f}`,
        isCustom: false
      }));
      defaultEffects.forEach(de => {
        if (!effects.find(e => e.fileName === de.fileName)) {
          effects.push(de);
        }
      });
    } catch (e) { console.error('Error reading default effects:', e); }
  }
  return effects;
});

ipcMain.handle('getEffectContent', async (event, effectPath) => {
  try {
    if (effectPath) {
       const absolutePath = effectPath.startsWith('.mdp/')
          ? path.join(currentBaseDir, effectPath)
          : getAssetPath(effectPath);

       if (fsSync.existsSync(absolutePath)) {
         return await fs.readFile(absolutePath, 'utf-8');
       }
    }
  } catch (e) {
    console.error('Error reading effect content:', e);
  }
  return "";
});

ipcMain.on('set-modified', (event, modified) => {
  isModified = modified;
});

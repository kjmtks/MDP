const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');
const { WebSocketServer } = require('ws');
const chokidar = require('chokidar');
const mdplink = require('./app/mdplink.cjs');
const fontsLib = require('./app/fonts.cjs');
const fontInstall = require('./app/fontInstall.cjs');
const skillsLib = require('./app/skills.cjs');
const glossaryLib = require('./app/glossary.cjs');
const audienceLib = require('./app/audience.cjs');
// Machine-local SSH state (jump-host bypass toggle, cache config) + offline cache
// dir, kept next to the server.
mdplink.initLocalState(path.join(__dirname, '.mdp-local.json'), path.join(__dirname, '.mdp-cache'));
// Read-only git links (`.mdpgitrepos`, app/gitLink.cjs) in the single-user server: it speaks
// git itself, with pinned host keys kept next to it. It has no protected storage for secrets,
// so only keys without a passphrase and public repositories (spec §5.2). The shared server
// follows no `.mdplink`, and reads git links its own way (see gitIn).
const sshTunnel = require('./app/sshTunnel.cjs');
sshTunnel.init({ file: path.join(__dirname, '.mdp-ssh.json'), safeStorage: null });
mdplink.initGit({ cacheDir: path.join(__dirname, '.mdp-git'), ssh: sshTunnel });
const os = require('os');

const dotenv = require('dotenv');
if (fs.existsSync('.env.local')) {
  dotenv.config({ path: '.env.local' });
} else {
  dotenv.config();
}

let config;
try {
  config = require('./config.cjs');
} catch (e) {
  console.warn("config.cjs not found, using default settings.");
  config = { rootDir: './files' };
}

const app = express();
const PORT = process.env.PORT || config.port || 3000;

// CORS: the app is served SAME-ORIGIN (LAN clients hit this server directly; the
// Vite dev server proxies /api and /files), so no cross-origin access is needed.
// Only loopback origins are acknowledged — any other cross-origin page gets no
// CORS headers, so its preflighted JSON writes to /api/* are blocked by the
// browser (drive-by CSRF from visited websites).
app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true); // same-origin / non-browser clients
    try {
      const h = new URL(origin).hostname;
      if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return cb(null, true);
    } catch { /* fall through */ }
    cb(null, false);
  },
}));
app.use(express.json({ limit: '50mb' }));

// A deployment may serve the app under a PATH PREFIX (built with VITE_BASE=/mdp/),
// with the reverse proxy stripping that prefix before it proxies. Requests that
// reach this server directly still carry it -- the headless MCP renderer opens the
// app on loopback, and its asset/API URLs are the prefixed ones baked into the
// build. Strip it here too, before anything routes on the path. Unset: nothing
// changes.
const BASE_PATH = String(process.env.MDP_BASE_PATH || '').replace(/\/+$/, '');
if (BASE_PATH) {
  app.use((req, res, next) => {
    if (req.url === BASE_PATH) req.url = '/';
    else if (req.url.startsWith(`${BASE_PATH}/`)) req.url = req.url.slice(BASE_PATH.length);
    next();
  });
}

// A malformed request must never take the whole server down (async route handlers
// have no global Express catcher; Node's default is process exit).
process.on('unhandledRejection', (err) => console.error('[MDP] Unhandled rejection:', err));

let rootDir = path.resolve('.');
if (process.argv[2]) {
  rootDir = path.resolve(process.argv[2]);
} else if (process.env.ROOT_DIR) {
  rootDir = path.resolve(process.env.ROOT_DIR);
} else if (config.rootDir) {
  rootDir = path.resolve(config.rootDir);
} else {
  rootDir = path.resolve('./files');
}

// In multi-user (spaces) mode the single rootDir is never used and the app
// dir may be mounted read-only -- don't create it.
if (!process.env.MDP_WEB_CONFIG && !fs.existsSync(rootDir)) {
  console.log(`Creating directory: ${rootDir}`);
  fs.mkdirSync(rootDir, { recursive: true });
}

const getSafePath = (targetPath) => {
  const safePath = (targetPath || '').replace(/\.\./g, '');
  return path.join(rootDir, safePath);
};

// ---- Multi-user web mode (opt-in; no config -> behavior is unchanged) ----
// MDP_WEB_CONFIG=/path/to/mdp-web.config.json describes the deployment's
// folder layout and permission policy (see app/webspaces.cjs for the schema).
// MDP itself carries NO site-specific policy: which directories exist, who
// may read or write whose, and what the virtual folders are called all live
// in that config, owned by the deployment.
//
// In this mode `.mdplink` resolution is DISABLED (a user-authored link file
// could point the server at any local path or make it open SSH sessions),
// and the chokidar watcher is skipped -- inotify does not fire across CIFS
// mounts anyway, and mutating API routes broadcast 'file-change' themselves.
const webspaces = require('./app/webspaces.cjs');
const SPACES = webspaces.load(process.env.MDP_WEB_CONFIG || '');
const MULTI = !!SPACES;
// Read-only git links on the SHARED server (docs/spec-knowledge-graph.md §5.2): it holds
// nobody's keys. A link to a host the deployment names is read through that portal's read API
// (KJPortal's) as the person who opens it — "gitPortal": {"hosts": [...], "api": "http://…"} in
// MDP_WEB_CONFIG; without hosts named, none —; any other link only as a public HTTPS repository. The commits of public
// repositories are kept in MDP_GIT_CACHE (default: under the system's temp — the app's own
// folder may be read-only).
if (MULTI) {
  mdplink.initGit({
    cacheDir: process.env.MDP_GIT_CACHE || path.join(os.tmpdir(), 'mdp-git'),
    ssh: null,
    portal: SPACES.gitPortal,
    publicOnly: true,
  });
}
// What the administrator allows, and to whom (video export…): in shared mode the
// deployment config, re-read when it changes; single-user: config.cjs / env.
const features = require('./app/webFeatures.cjs').create({
  configFile: MULTI ? process.env.MDP_WEB_CONFIG : '',
  webspaces, spaces: SPACES,
  single: { videoExport: config.videoExport, videoExportMaxMB: config.videoExportMaxMB },
});
// Group membership snapshot {group:[user,...]}, maintained by the
// deployment (the lab portal writes it from LDAP). Re-read on mtime
// change; membership rarely changes so this is cheap and robust.
let groupsCache = { at: 0, mtime: 0, map: {} };
function groupsOfUser(user) {
  const file = MULTI ? SPACES.groupsFile : '';
  if (!file || !user) return [];
  try {
    const st = fs.statSync(file);
    if (st.mtimeMs !== groupsCache.mtime) {
      groupsCache = { at: Date.now(), mtime: st.mtimeMs, map: JSON.parse(fs.readFileSync(file, 'utf8')) };
    }
  } catch { /* missing/unreadable -> no groups */ return []; }
  const map = groupsCache.map || {};
  return Object.keys(map).filter((g) => Array.isArray(map[g]) && map[g].includes(user));
}

const remoteFiles = require('./app/remoteFiles.cjs');
// A granted file is served to the live remote PAGE only — the request comes from it
// (Referer …/remote) or from a stylesheet it was granted (a theme's own images).
// The session cookie rides on every request of that browser, and a signed-in user
// following a presentation must still get their OWN files in their own editor tab.
// No Referer at all: only a device signed in as nobody gets the grant.
function remoteGranted(req, rel) {
  const ref = String(req.headers.referer || req.headers.referrer || '');
  let fromRemote = false;
  if (ref) {
    try {
      const u = new URL(ref);
      const i = u.pathname.indexOf('/files/');
      fromRemote = /\/remote$/.test(u.pathname) || (i >= 0 && !!remoteFiles.lookup(req, u.pathname.slice(i + '/files/'.length)));
    } catch { /* not a URL */ }
  } else {
    fromRemote = !MULTI || !webspaces.userOf(SPACES, req);
  }
  return fromRemote ? remoteFiles.lookup(req, rel) : null;
}

if (MULTI) {
  app.use((req, res, next) => {
    // Only workspace routes need a user; keep static assets cheap.
    if (!req.path.startsWith('/api/') && !req.path.startsWith('/files/') && req.path !== '/mcp') return next();
    const user = webspaces.userOf(SPACES, req);
    // A live remote device needs no account: its presentation's session, and then
    // only the files that presentation granted (remoteFiles.cjs).
    if (!user && (req.path === '/api/remote/session'
      || (req.path.startsWith('/files/') && remoteGranted(req, req.path.slice('/files/'.length))))) return next();
    if (!user) return res.status(401).json({ error: 'unidentified user' });
    req.mdpGroups = groupsOfUser(user);   // for {group} spaces (see webspaces)
    next();
  });
}

const getFileTree = (dir, baseDir = dir) => {
  let results = [];
  try {
    const list = fs.readdirSync(dir);
    list.forEach(file => {
      const filePath = path.join(dir, file);
      const stat = fs.statSync(filePath);
      const relativePath = path.relative(baseDir, filePath).replace(/\\/g, '/');
      
      if (stat && stat.isDirectory()) {
        const node = {
          name: file,
          path: relativePath,
          type: 'directory',
          children: getFileTree(filePath, baseDir)
        };
        // A `.mdpignore` file marks a directory (and its subtree) to be excluded
        // from the workspace slide search — it stays browsable / referenceable.
        if (fs.existsSync(path.join(filePath, '.mdpignore'))) node.slideIgnored = true;
        results.push(node);
      } else {
        // pictures, and photos the browser cannot show (never opened as text: src/utils/fileUtils.ts BINARY_FILE_RE)
        const isImage = /\.(png|jpe?g|gif|svg|webp|bmp|ico|heic|heif|avif|tiff?)$/i.test(file);
        results.push({
          name: file,
          path: relativePath,
          type: 'file',
          isBinary: isImage
        });
      }
    });
  } catch (e) {}
  return results.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name);
      return a.type === 'directory' ? -1 : 1;
  });
};

// --- API ---
app.use(express.static(path.join(__dirname, 'dist')));
app.use('/drawio', express.static(path.join(__dirname, 'drawio')));

app.get('/api/server-info', (req, res) => {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) addresses.push(iface.address);
    }
  }
  if (addresses.length === 0) addresses.push('localhost');
  // sharedMode: the multi-user web deployment. The client hides features
  // that don't exist there (`.mdplink` links / SSH / offline cache).
  // The server's interface list and hostname are the operator's business,
  // not the users' -- clients on a shared server connect via location.host.
  // gitPortalHosts: the hosts whose git links are read as the person (KJPortal); others only public HTTPS
  if (MULTI) return res.json({ ips: [], port: PORT, hostname: '', mode: 'local', sharedMode: true, gitPortalHosts: SPACES.gitPortal ? SPACES.gitPortal.hosts : [] });
  res.json({ ips: addresses, port: PORT, hostname: os.hostname(), mode: 'local', sharedMode: false });
});

// NOTE: the old Java-based `/plantuml/svg` route was removed — PlantUML now renders
// entirely in the browser via `@plantuml/core` (WASM), so no `java`/plantuml.jar and
// no server round-trip. See src/features/slide/parser/plantumlPlugin.ts.

// A path inside a git link (`<name>.mdpgitrepos/…`) on the shared server: the link FILE is
// the person's (found through their spaces, with their permission to read it); what it shows
// is read AS them (app/gitLink.cjs). The first segment that is such a FILE counts (a folder so
// named is a folder), as in mdplink.resolve. `self`: a path that ENDS at the link file means the
// file itself (its settings, rename, delete), not the folder it shows.
const GITLINK_SEG = /\.mdpgitrepos$/i;
const gitLinkLib = require('./app/gitLink.cjs');
const gitIn = (req, rel, { self = false } = {}) => {
  if (!MULTI) return null;
  const segs = mdplink.normalizeSegs(rel);
  for (let i = 0; i < segs.length; i++) {
    if (!GITLINK_SEG.test(segs[i])) continue;
    if (self && i === segs.length - 1) return null;
    const loc = webspaces.locate(SPACES, req, segs.slice(0, i + 1).join('/'));
    if (!loc || !loc.abs || !webspaces.canRead(SPACES, req, loc)) return null;
    let isFile = false;
    try { isFile = fs.statSync(loc.abs).isFile(); } catch { /* none there */ }
    if (!isFile) continue;
    return { kind: 'git', file: { kind: 'local', abs: loc.abs }, rpath: mdplink.posixJoin('/', segs.slice(i + 1)), user: webspaces.userOf(SPACES, req) };
  }
  return null;
};

// Resolve a workspace-relative path. Single-user mode goes through the
// `.mdplink`-aware resolver; shared mode asks the spaces engine (plain local
// paths only, permission model included) — and follows a git link (gitIn).
const vres = (req, rel) => {
  if (!MULTI) return mdplink.resolve(rootDir, rel || '');
  const g = gitIn(req, rel);
  if (g) return g;
  const loc = webspaces.locate(SPACES, req, rel);
  if (!loc || !webspaces.canRead(SPACES, req, loc) || !loc.abs) {
    const e = new Error('not found'); e.status = 404; throw e;
  }
  return { kind: 'local', abs: loc.abs };
};
// The link FILE itself when the path ends at one (`.mdplink`, `.mdpgitrepos`): rename, delete,
// move and copy act on the file, never on what it points at — through a local link, a delete
// removed the folder it pointed at.
const LINK_FILE_RE = /\.(mdplink|mdpgitrepos)$/i;
const vresSelf = (req, rel) => {
  if (!LINK_FILE_RE.test(mdplink.normalizeSegs(rel).join('/'))) return vres(req, rel);
  if (!MULTI) return mdplink.resolveLinkFile(rootDir, rel || '');
  const g = gitIn(req, rel, { self: true });      // a link file inside another git link
  if (g) return g;
  const loc = webspaces.locate(SPACES, req, rel);
  if (!loc || !webspaces.canRead(SPACES, req, loc) || !loc.abs) {
    const e = new Error('not found'); e.status = 404; throw e;
  }
  return { kind: 'local', abs: loc.abs };
};
const assertWritable = (req, rel) => {
  if (!MULTI) return;
  if (gitIn(req, rel, { self: true })) {
    const e = new Error('This is inside a read-only link to a git repository: nothing in it can be changed here. Change it on the repository\'s host, or in a clone of it, and push it.');
    e.status = 403; throw e;
  }
  const loc = webspaces.locate(SPACES, req, rel);
  if (!loc || !webspaces.canRead(SPACES, req, loc)) {
    const e = new Error('not found'); e.status = 404; throw e;
  }
  if (!webspaces.canWrite(SPACES, req, loc)) {
    // A space ROOT ('@homes', '@personal', ...) is a listing, not a folder:
    // there is no single directory to write into. Say so instead of the
    // generic read-only message, which reads like a permission problem.
    const e = new Error(loc.dir
      ? 'this is a space listing, not a folder — open one inside it'
      : 'read-only here');
    e.status = 403; throw e;
  }
};

// The shared server's walk: plain (no `.mdplink` is followed — see vres), and a git link FILE
// shown as its read-only folder, listed when it is opened (/api/subtree reads it as the person).
// The node says what it points at and the commit THIS person saw last, as the desktop's does —
// the link file read here, nothing asked over the network.
const markGitLinks = (nodes, baseDir, user) => nodes.map((n) => {
  if (n.type === 'directory') return { ...n, children: markGitLinks(n.children || [], baseDir, user) };
  if (!GITLINK_SEG.test(n.name)) return n;
  let link = null;
  let linkError = null;
  try { link = gitLinkLib.parseGitLink(fs.readFileSync(path.join(baseDir, n.path), 'utf8'), n.name); }
  catch (e) { linkError = e.message; }
  return mdplink.gitLinkNode(n.name, n.path, link && user ? { ...link, asUser: user } : link, linkError);
});
const walkShared = (dir, baseDir = dir, user = '') => markGitLinks(getFileTree(dir, baseDir), baseDir, user);
const walkFor = (req) => (dir, baseDir) => walkShared(dir, baseDir, webspaces.userOf(SPACES, req));

app.get('/api/files', async (req, res) => {
  // Multi-user mode: plain walk (no `.mdplink` following -- see vres).
  if (MULTI) {
    try { return res.json(webspaces.tree(SPACES, req, walkFor(req))); }
    catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
  }
  try { res.json((await mdplink.buildTree(rootDir)).nodes); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Lazily load a deferred subtree (an SSH link or a remote subdir) on expand.
app.get('/api/subtree', async (req, res) => {
  if (MULTI) {
    // The only lazy nodes here are git links: read as the person. Else a plain walk.
    try {
      const rel = String(req.query.path || '');
      const g = gitIn(req, rel);
      if (g) return res.json(await mdplink.buildGitTree(null, mdplink.normalizeSegs(rel).join('/'), g, 0));
      const t = vres(req, rel);
      return res.json({ nodes: walkFor(req)(t.abs) });
    }
    catch (e) { return res.status(e.status || 500).json({ error: e.message, nodes: [] }); }
  }
  try { res.json(await mdplink.buildSubTree(rootDir, req.query.path || '')); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ---- Advisory edit locks (shared mode) --------------------------------------
// Markdown autosaves on every keystroke, so two people editing one file would
// clobber each other. First opener of a file holds a lock; later openers are
// served read-only. A lock is renewed by heartbeat and expires on its own so a
// closed tab never wedges a file. Keyed by RESOLVED absolute path (so the same
// file reached via '@homes/<me>' and one's own root is one lock).
const LOCK_TTL_MS = 45 * 1000;
const editLocks = new Map();   // absPath -> { user, at }
const lockHolder = (abs) => {
  const l = editLocks.get(abs);
  if (!l) return null;
  if (Date.now() - l.at > LOCK_TTL_MS) { editLocks.delete(abs); return null; }
  return l.user;
};
const takeLock = (abs, user) => { editLocks.set(abs, { user, at: Date.now() }); };

app.post('/api/lock', (req, res) => {
  if (!MULTI) return res.json({ ok: true, owner: null });
  let abs; try { abs = vres(req, req.body.path).abs; } catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
  // inside a git link: nobody edits it here, so there is nothing to hold
  if (!abs) return res.json({ ok: true, owner: null });
  const me = webspaces.userOf(SPACES, req);
  const holder = lockHolder(abs);
  if (holder && holder !== me) return res.json({ ok: false, owner: holder });
  takeLock(abs, me);
  res.json({ ok: true, owner: me });
});

app.post('/api/unlock', (req, res) => {
  if (!MULTI) return res.json({ ok: true });
  let abs; try { abs = vres(req, req.body.path).abs; } catch { return res.json({ ok: true }); }
  if (!abs) return res.json({ ok: true });
  const me = webspaces.userOf(SPACES, req);
  if (editLocks.get(abs) && editLocks.get(abs).user === me) editLocks.delete(abs);
  res.json({ ok: true });
});

app.post('/api/save', async (req, res) => {
  // Body coercion INSIDE the try: a malformed body (e.g. isBase64 with a non-string
  // content) must return 400, not raise an unhandled rejection.
  try {
    let content = req.body.content;
    if (typeof content === 'string' && content.startsWith('data:image/')) {
      const base64Data = content.split(',')[1];
      content = base64Data ? Buffer.from(base64Data, 'base64') : Buffer.from('');
    } else if (req.body.isBase64) {
      content = Buffer.from(String(content ?? ''), 'base64');
    } else {
      content = Buffer.from(String(content ?? ''), 'utf-8');
    }
    assertWritable(req, req.body.filename);
    if (MULTI) {
      const abs = vres(req, req.body.filename).abs;
      const me = webspaces.userOf(SPACES, req);
      const holder = lockHolder(abs);
      if (holder && holder !== me) {
        return res.status(409).json({ success: false, error: 'locked', owner: holder });
      }
      takeLock(abs, me);   // saving implies editing -> hold the lock
    }
    await mdplink.vfsWrite(vres(req, req.body.filename), content);
    res.json({ success: true });
  } catch (e) { res.status(e.status || 500).json({ success: false, error: e.message }); }
});

// What this user may do here (the administrator's switches) — the client offers a
// feature only when it is allowed; every route behind one checks again.
app.get('/api/features', (req, res) => {
  res.json({ videoExport: features.allowed(req, 'videoExport'), ...features.limits() });
});

// ---- Streamed binary writes (the web video export) -------------------------------
// The browser encodes the video itself and sends it in chunks, each at its byte
// position (the MP4 muxer comes back to patch earlier bytes), into `<name>.part`
// beside the deck; close either commits it under the real name or deletes it.
// Only for users the administrator allows ('videoExport'), only .mp4 / .webm, only
// into a folder the user may write and that is local, at most videoMaxBytes, and
// one export per video at a time (app/partFile.cjs). The encoder may write nothing
// for minutes, so the client touches its stream every 30 s; a stream not heard
// from for STREAM_IDLE_MS (its tab is gone) is dropped with its part file.
const { openPartFile, touchPartFile, STALE_MS } = require('./app/partFile.cjs');
const streams = new Map();   // id -> { fh, part, abs, user, touched }
const STREAM_IDLE_MS = STALE_MS;
const dropStream = async (id, commit) => {
  const s = streams.get(id);
  if (!s) return false;
  streams.delete(id);
  await s.fh.close().catch(() => {});
  if (!commit) { await fs.promises.unlink(s.part).catch(() => {}); return true; }
  try {
    await fs.promises.rename(s.part, s.abs);
  } catch (e) {
    await fs.promises.unlink(s.part).catch(() => {});
    throw new Error(`Could not save ${path.basename(s.abs)} — is it open somewhere? (${e.code || e.message})`);
  }
  return true;
};
const streamOf = (req) => {
  const s = streams.get(String(req.params.id || ''));
  // A stream belongs to the user who opened it.
  if (!s || (MULTI && s.user !== webspaces.userOf(SPACES, req))) {
    const e = new Error('no such stream'); e.status = 404; throw e;
  }
  return s;
};
setInterval(() => {
  for (const [id, s] of streams) if (Date.now() - s.touched > STREAM_IDLE_MS) void dropStream(id, false);
}, 30 * 1000).unref();

app.post('/api/stream/open', async (req, res) => {
  try {
    if (!features.allowed(req, 'videoExport')) return res.status(403).json({ error: 'Video export is not allowed on this server.' });
    const rel = String((req.body && req.body.path) || '');
    if (!/\.(mp4|webm)$/i.test(rel)) return res.status(400).json({ error: 'only .mp4 / .webm files' });
    assertWritable(req, rel);
    const target = vres(req, rel);
    if (target.kind !== 'local') return res.status(400).json({ error: 'videos can only be written into a local folder' });
    const me = MULTI ? webspaces.userOf(SPACES, req) : '';
    const holder = MULTI ? lockHolder(target.abs) : null;
    if (holder && holder !== me) return res.status(409).json({ error: `${holder} is editing this file`, owner: holder });
    // One export per video: say who is making it (partFile.cjs refuses it anyway).
    const running = [...streams.values()].find((x) => x.abs === target.abs);
    if (running) {
      const who = running.user && running.user !== me ? running.user : '';
      return res.status(409).json(who
        ? { error: `${who} is exporting this video right now — wait for it to finish.`, owner: who }
        : { error: 'This video is already being exported (in another tab?) — wait for it to finish, or cancel it there. If that tab was closed, try again in a few minutes.' });
    }
    let opened;
    try {
      opened = await openPartFile(target.abs);
    } catch (e) {
      if (e.code === 'EXPORT_BUSY') return res.status(409).json({ error: e.message });
      throw e;
    }
    const id = require('crypto').randomBytes(16).toString('hex');
    streams.set(id, { fh: opened.fh, part: opened.part, abs: target.abs, user: me, touched: Date.now() });
    res.json({ id });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.put('/api/stream/:id', express.raw({ type: () => true, limit: '64mb' }), async (req, res) => {
  try {
    const s = streamOf(req);
    const pos = Number(req.query.pos);
    if (!Number.isSafeInteger(pos) || pos < 0) return res.status(400).json({ error: 'bad position' });
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (pos + data.length > features.limits().videoMaxBytes) {
      await dropStream(req.params.id, false);
      return res.status(413).json({ error: 'The video is larger than this server allows.' });
    }
    await s.fh.write(data, 0, data.length, pos);
    s.touched = Date.now();
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// Keep-alive while the encoder has nothing to write yet: the stream stays, and so
// does its part file's mtime (how another process tells it is still in use).
app.post('/api/stream/:id/touch', async (req, res) => {
  try {
    const s = streamOf(req);
    s.touched = Date.now();
    await touchPartFile(s.fh).catch(() => { /* the mtime is a hint */ });
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.post('/api/stream/:id/close', async (req, res) => {
  try {
    streamOf(req);
    const commit = !!(req.body && req.body.commit);
    await dropStream(req.params.id, commit);
    if (commit && MULTI) pokeClients();
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

app.post('/api/rename', async (req, res) => {
  const { oldPath, newPath } = req.body;
  try {
    assertWritable(req, oldPath); assertWritable(req, newPath);
    await mdplink.vfsRename(vresSelf(req, oldPath), vresSelf(req, newPath));
    if (MULTI) pokeClients(); res.json({ success: true });
  }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

app.post('/api/delete', async (req, res) => {
  try {
    for (const p of req.body.paths) assertWritable(req, p);
    // A link file is removed itself (vresSelf), never the folder it points at.
    for (const p of req.body.paths) await mdplink.vfsRemove(vresSelf(req, p));
    if (MULTI) pokeClients(); res.json({ success: true });
  }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

app.post('/api/move', async (req, res) => {
  const { sourcePaths, targetPath } = req.body;
  try {
    assertWritable(req, targetPath);
    // each one where it goes too: a target that is a git link's file names the folder it shows
    for (const p of sourcePaths) { assertWritable(req, p); assertWritable(req, `${targetPath}/${path.basename(p)}`); }
    await mdplink.vfsMkdirp(vres(req, targetPath));
    for (const p of sourcePaths) await mdplink.vfsRename(vresSelf(req, p), vresSelf(req, `${targetPath}/${path.basename(p)}`));
    if (MULTI) pokeClients();
    res.json({ success: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// VFS-aware unique copy name (works inside a local/remote `.mdplink` target).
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

app.post('/api/copy', async (req, res) => {
  const { sourcePaths, targetPath } = req.body;
  try {
    assertWritable(req, targetPath || '');
    const targetDir = vres(req, targetPath || '');
    await mdplink.vfsMkdirp(targetDir);
    const created = [];
    for (const p of sourcePaths) {
      const destName = await uniqueCopyNameVfs(targetDir, path.basename(p));
      assertWritable(req, targetPath ? `${targetPath}/${destName}` : destName);
      await mdplink.vfsCopy(vresSelf(req, p), mdplink.childOf(targetDir, destName));
      created.push((targetPath ? `${targetPath}/${destName}` : destName).replace(/^\//, ''));
    }
    if (MULTI) pokeClients();
    res.json({ success: true, paths: created });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Read/write a `.mdplink` file's RAW JSON config (bypasses link traversal).
// `.mdplink` / SSH / cache endpoints act on server-global state and on links,
// both of which are disabled in multi-user mode. Reads answer inert defaults
// (the settings UI polls some of them); writes are refused.
const multiOff = (res) => res.status(403).json({ error: 'disabled on the shared server' });

// The shared server: a git link's file is the person's own (no secret in it, no `.mdplink`).
app.get('/api/linkConfig', async (req, res) => {
  if (MULTI) {
    const rel = String(req.query.path || '');
    if (!GITLINK_SEG.test(rel)) return multiOff(res);
    try { return res.type('text/plain').send(await mdplink.vfsReadText(vresSelf(req, rel))); }
    catch (e) { return res.status(e.status || (e.code === 'ENOENT' ? 404 : 500)).send(e.status || e.code === 'ENOENT' ? 'not found' : e.message); }
  }
  try { res.type('text/plain').send(await mdplink.vfsReadText(mdplink.resolveLinkFile(rootDir, req.query.path || ''))); }
  catch (e) { res.status(500).send(e.message); }
});
app.post('/api/linkConfig', async (req, res) => {
  if (MULTI) {
    const rel = String((req.body && req.body.path) || '');
    if (!GITLINK_SEG.test(rel)) return multiOff(res);
    try {
      assertWritable(req, rel);
      await mdplink.vfsWrite(vresSelf(req, rel), Buffer.from(String(req.body.content ?? ''), 'utf-8'));
      pokeClients();
      return res.json({ success: true });
    } catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
  }
  try { await mdplink.vfsWrite(mdplink.resolveLinkFile(rootDir, req.body.path || ''), Buffer.from(String(req.body.content ?? ''), 'utf-8')); res.json({ success: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// A read-only git link's state (`force` asks the server now), and the host keys and secrets
// of the hosts it signs in to (those single-user only: the shared server stores none). The
// shared server answers for the person (gitIn).
app.get('/api/gitLink', async (req, res) => {
  const force = req.query.force === '1';
  if (MULTI) {
    try { const g = gitIn(req, String(req.query.path || '')); return res.json(g ? await mdplink.gitLinkInfoOf(g, { force }) : null); }
    catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
  }
  try { res.json(await mdplink.gitLinkInfo(rootDir, String(req.query.path || ''), { force })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
const sshAnswer = (fn) => (req, res) => {
  if (MULTI) return multiOff(res);
  try { const info = fn(req.body || {}); mdplink.gitCredentialsChanged(); res.json({ ok: true, info }); }
  catch (e) { res.json({ ok: false, problem: (e && e.sshProblem) || { code: 'error', message: String((e && e.message) || e) } }); }
};
app.post('/api/ssh/info', sshAnswer((b) => sshTunnel.info(b)));
app.post('/api/ssh/secret', sshAnswer((b) => sshTunnel.setSecret(b)));
app.post('/api/ssh/trust', sshAnswer((b) => sshTunnel.trust(b)));
app.post('/api/ssh/forget', sshAnswer((b) => sshTunnel.forget(b)));

// Machine-local "bypass jump host" toggle for SSH links.
app.get('/api/sshBypassJump', (req, res) => res.json({ bypassJump: MULTI ? false : mdplink.getBypassJump() }));
app.post('/api/sshBypassJump', (req, res) => { if (MULTI) return multiOff(res); mdplink.setBypassJump(!!req.body.bypassJump); res.json({ success: true }); });

// Offline cache for remote (`.mdplink` SSH) files.
app.get('/api/cacheInfo', (req, res) => res.json(MULTI ? { enabled: false } : mdplink.getCacheInfo()));
app.post('/api/cacheConfig', (req, res) => { if (MULTI) return multiOff(res); mdplink.setCacheConfig(req.body || {}); res.json(mdplink.getCacheInfo()); });
app.post('/api/clearCache', (req, res) => { if (MULTI) return multiOff(res); mdplink.clearCache(); res.json(mdplink.getCacheInfo()); });
app.post('/api/prefetchDeck', async (req, res) => {
  if (MULTI) return multiOff(res);   // offline pinning is a link feature
  try { res.json(await mdplink.prefetchDeck(rootDir, req.body.path || '')); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/create', async (req, res) => {
  const { path: createPath, type } = req.body;
  try {
    assertWritable(req, createPath);
    if (type === 'directory') await mdplink.vfsMkdirp(vres(req, createPath));
    else await mdplink.vfsWrite(vres(req, createPath), Buffer.from('', 'utf-8'));
    if (MULTI) pokeClients();
    res.json({ success: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

const MIME_BY_EXT = {
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon',
  css: 'text/css', js: 'text/javascript', json: 'application/json', md: 'text/plain', txt: 'text/plain', vtt: 'text/vtt', pdf: 'application/pdf',
  // a slide's video / audio (the @video module, a live remote playing it)
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
};

// The live remote (src/features/remote/liveRemote.ts): the presenting page lists
// the files its deck needs — resolved with ITS rights — and a device of that
// presentation (channel + token, as a cookie) may read those and nothing else.
app.post('/api/remote/grant', (req, res) => {
  const { channel, token, paths } = req.body || {};
  const entries = [];
  for (const p of (Array.isArray(paths) ? paths.slice(0, 4000) : [])) {
    const rel = remoteFiles.normRel(p);
    if (!rel) continue;
    try { entries.push({ rel, target: vres(req, rel) }); } catch { /* not readable by the presenter */ }
  }
  res.json({ granted: remoteFiles.grant(String(channel || ''), String(token || ''), entries) });
});
app.get('/api/remote/session', (req, res) => {
  const cookie = remoteFiles.sessionCookie(String(req.query.channel || ''), String(req.query.token || ''));
  if (!cookie) return res.status(400).end();
  res.set('Set-Cookie', cookie).set('Cache-Control', 'no-store').status(204).end();
});

app.get('/files/*path', async (req, res) => {
  let virtualPath = req.params.path || req.params[0];
  if (Array.isArray(virtualPath)) virtualPath = virtualPath.join('/');
  if (!virtualPath) return res.status(400).send('Path required');
  try { virtualPath = decodeURIComponent(virtualPath); } catch (e) { /* keep raw */ }
  virtualPath = virtualPath.replace(/\.\./g, '');
  try {
    // VFS-aware: serves files behind a `.mdplink` (local or remote SFTP) too. A
    // live remote device may read what its presentation granted.
    // (The granted file first: under a per-user alias the same path could name the
    // device user's OWN file.)
    const target = remoteGranted(req, virtualPath) || vres(req, virtualPath);
    const ext = path.extname(virtualPath).toLowerCase().replace('.', '');
    const fontMime = Object.prototype.hasOwnProperty.call(fontsLib.FONT_MIME, ext) ? fontsLib.FONT_MIME[ext] : '';
    res.set('Content-Type', MIME_BY_EXT[ext] || fontMime || 'application/octet-stream');
    // Workspace fonts carry a version token (`?v=`) that changes with the file, so
    // a versioned font URL is immutable — let the browser keep it instead of
    // downloading megabytes on every page load.
    res.set('Cache-Control', fontMime && req.query.v ? 'public, max-age=31536000, immutable' : 'no-store');
    // Byte ranges: Safari — every iPhone / iPad browser — plays a video or audio
    // file only from a server that answers them (a live remote showing @video).
    res.set('Accept-Ranges', 'bytes');
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
    // a deck and its records are served whole (the file layer takes the records out of a
    // deck and serves the old side files from it: app/deckRecords.cjs)
    if (range && (range[1] || range[2]) && !/\.slide\.(md|review\.json|rehearsals\.json|ai\.json)$/i.test(virtualPath)) {
      const { size } = await mdplink.vfsStat(target);
      const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1]);
      const end = Math.min(range[1] !== '' && range[2] !== '' ? Number(range[2]) : size - 1, size - 1);
      if (!(start <= end) || start >= size) {
        res.status(416).set('Content-Range', `bytes */${size}`).end();
        return;
      }
      res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`).set('Content-Length', String(end - start + 1));
      // A local file: just the requested bytes; one behind an SSH link: from its cached copy.
      if (target.kind !== 'ssh' && target.abs) {
        fs.createReadStream(target.abs, { start, end }).on('error', () => res.destroy()).pipe(res);
        return;
      }
      const buf = await mdplink.vfsReadBuffer(target);
      res.end(buf.subarray(start, end + 1));
      return;
    }
    res.send(await mdplink.vfsReadBuffer(target));
  } catch (e) {
    res.status(404).send('Not found');
  }
});

// Modules/effects read straight off the workspace root; per-request (the
// requester's home space) in multi-user mode.
const targetDirOf = (req) => (MULTI ? vres(req, '').abs : rootDir);

const publicDir = process.env.NODE_ENV === 'development' 
  ? path.join(process.cwd(), 'public') 
  : path.join(__dirname, 'dist');

const safeParseJSON = (str) => JSON.parse(str.replace(/^\uFEFF/, ''));

// Built-in asset lookups take a client-supplied relative path; resolve it
// and refuse anything that escapes publicDir ('..' traversal).
const underPublic = (rel) => {
  const abs = path.resolve(publicDir, String(rel || ''));
  return abs.startsWith(path.resolve(publicDir) + path.sep) ? abs : null;
};

// Site-wide shared assets (shared mode): prepended to every asset cascade
// so the user's own `.mdp` (later in the chain) wins on a name clash.
const siteAssetDirs = () => (MULTI ? (SPACES.assetDirs || []) : []);
const assetChain = (raw) => [
  ...siteAssetDirs(),
  ...String(raw || '.mdp').split(',').map((s) => s.trim()).filter(Boolean),
];

app.get('/api/snippets', async (req, res) => {
  let snippets = [];
  try {
    const data = await fs.promises.readFile(path.join(publicDir, 'default-snippets.json'), 'utf-8');
    snippets = safeParseJSON(data);
  } catch (e) {
    console.error('Default snippets error:', e.message);
  }

  // Custom snippet FILES cascade like other `.mdp` assets (dirs CSV, root→nearest;
  // nearest wins by file name). Omitted → root `.mdp` only.
  const chain = assetChain(req.query.dirs);
  const byName = new Map();
  for (const cdir of chain) {
    try {
      for (const e of await mdplink.vfsList(vres(req, `${cdir}/snippets`))) {
        if (!e.isDir && e.name.toLowerCase().endsWith('.json')) byName.set(e.name, `${cdir}/snippets/${e.name}`);
      }
    } catch (dirErr) { /* snippets dir absent in this `.mdp` */ }
  }
  for (const [file, rel] of byName) {
    try {
      const data = await mdplink.vfsReadText(vres(req, rel));
      const customSnippets = safeParseJSON(data);
      if (Array.isArray(customSnippets)) {
        customSnippets.forEach(category => {
          if (category.items && Array.isArray(category.items)) {
            category.items.forEach(item => item.isCustom = true);
            const existingCat = snippets.find(c => c.category === category.category);
            if (existingCat) existingCat.items.push(...category.items);
            else snippets.push(category);
          }
        });
      }
    } catch (fileErr) { console.error(`Error parsing ${file}:`, fileErr.message); }
  }
  res.json(snippets);
});

// `dirs` (CSV) = the target folder's `.mdp` chain (root→nearest); custom templates
// merge across it, NEAREST wins by file name. Omitted → root `.mdp` (legacy).
app.get('/api/templates', async (req, res) => {
  let templates = [];
  const chain = assetChain(req.query.dirs);
  const byName = new Map();
  for (const cdir of chain) {
    try {
      for (const e of await mdplink.vfsList(vres(req, `${cdir}/templates`))) {
        if (!e.isDir && e.name.endsWith('.md')) byName.set(e.name, { name: e.name, path: `${cdir}/templates/${e.name}`, isCustom: true });
      }
    } catch (e) { /* templates dir absent in this `.mdp` */ }
  }
  templates.push(...byName.values());

  const defaultDir = path.join(publicDir, 'templates');
  if (fs.existsSync(defaultDir)) {
    try {
      const files = await fs.promises.readdir(defaultDir);
      const defaultTemplates = files.filter(f => f.endsWith('.md')).map(f => ({
        name: f, path: `templates/${f}`, isCustom: false
      }));
      defaultTemplates.forEach(dt => {
        if (!templates.find(t => t.name === dt.name)) templates.push(dt);
      });
    } catch (e) { console.error(e); }
  }
  
  if (templates.length === 0) {
    templates.push({ name: 'Default.slide.md', path: 'default', isCustom: false });
  }
  
  res.json(templates);
});

app.get('/api/templateContent', async (req, res) => {
  try {
    const templatePath = req.query.path;
    if (templatePath && templatePath !== 'default') {
       // Workspace templates may live in a NESTED `.mdp` (cascade) or behind a
       // `.mdplink` — resolve through the VFS; built-ins come from publicDir.
       if (templatePath.includes('.mdp/')) {
         return res.send(await mdplink.vfsReadText(vres(req, templatePath)));
       }
       const absolutePath = underPublic(templatePath);
       if (absolutePath && fs.existsSync(absolutePath)) {
         return res.send(await fs.promises.readFile(absolutePath, 'utf-8'));
       }
    }
  } catch(e) { console.error(e); }
  res.send("# New Slide\n\nContent...");
});

// `dirs` (CSV) = the active deck's `.mdp` config-dir chain (root→nearest); custom
// themes merge across it, NEAREST wins by name. Omitted → `.mdp` (root, legacy).
app.get('/api/themes', async (req, res) => {
  const byName = new Map();
  const defaultDir = path.join(publicDir, 'themes');
  if (fs.existsSync(defaultDir)) {
    try {
      for (const f of await fs.promises.readdir(defaultDir)) if (f.endsWith('.css'))
        byName.set(f.replace('.css', ''), { name: f.replace('.css', ''), fileName: f, path: `themes/${f}`, isCustom: false });
    } catch (e) {}
  }
  const chain = assetChain(req.query.dirs);
  for (const cdir of chain) {
    try {
      for (const e of await mdplink.vfsList(vres(req, `${cdir}/themes`))) if (!e.isDir && e.name.endsWith('.css'))
        byName.set(e.name.replace('.css', ''), { name: e.name.replace('.css', ''), fileName: e.name, path: `${cdir}/themes/${e.name}`, isCustom: true });
    } catch (e) { /* themes dir absent */ }
  }
  res.json([...byName.values()]);
});

// Workspace font packages across the `.mdp` chain (site-wide dirs first, then
// root→nearest; NEAREST wins by family). See app/fonts.cjs.
app.get('/api/fonts', async (req, res) => {
  try { res.json(await fontsLib.listFonts(assetChain(req.query.dirs), (rel) => vres(req, rel), mdplink)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Slide skills (`<cdir>/skills/<name>/SKILL.md`) across the chain (site-wide dirs
// first, then root→nearest; NEAREST wins by name). See app/skills.cjs.
app.get('/api/skills', async (req, res) => {
  try { res.json(await skillsLib.listSkills(assetChain(req.query.dirs), (rel) => vres(req, rel), mdplink)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Glossaries (`<cdir>/glossary/<name>.md`) across the chain (site-wide dirs first,
// then root→nearest). See app/glossary.cjs.
app.get('/api/glossaries', async (req, res) => {
  try { res.json(await glossaryLib.listGlossaries(assetChain(req.query.dirs), (rel) => vres(req, rel), mdplink)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// A glossary's terms edited from the app (≡ app/main.cjs 'glossaryEdit').
// The story of a deck and its knowledge graphs (app/storyService.cjs) — the same
// service as the desktop's IPC storyCompute, with this request's rights (a write or a
// removal needs a writable folder).
const storyServiceLib = require('./app/storyService.cjs');
app.post('/api/story', async (req, res) => {
  try {
    const svc = storyServiceLib.createStoryService({
      read: async (rel) => mdplink.vfsReadText(vres(req, rel)),
      write: async (rel, text) => {
        assertWritable(req, rel);
        await mdplink.vfsWrite(vres(req, rel), Buffer.from(text, 'utf-8'));
        if (MULTI) pokeClients();
      },
      remove: async (rel) => {
        assertWritable(req, rel);
        await mdplink.vfsRemove(vres(req, rel));
        if (MULTI) pokeClients();
      },
      key: (rel) => storyServiceLib.targetKey(vres(req, rel)),
      // a graph in a git link is read only; the knowledge checks of a graph kept in git (a
      // link's, a clone's) are kept outside its repository
      readOnly: async (rel) => mdplink.readOnlyReasonOf(vres(req, rel)),
      inGit: async (rel) => mdplink.gitRepoOfTarget(vres(req, rel)),
      webUrl: async (rel) => mdplink.webUrlOf(vres(req, rel)),
      checksPlace: (rel) => mdplink.kgChecksPlace(rel, (r) => vres(req, r)),
      gitCommit: async (rel) => mdplink.gitCommitOf(vres(req, rel)),
      // the decks before a deck in its folder (what the lectures before it covered)
      list: async (rel) => mdplink.vfsList(vres(req, rel)),
    });
    res.json(await svc.compute(req.body || {}));
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

// Personas, slide paradigms and the deck's plan directives (app/aiService.cjs) — the
// same service as the desktop's IPC aiCompute, with this request's rights.
const aiServiceLib = require('./app/aiService.cjs');
app.post('/api/ai', async (req, res) => {
  try {
    const svc = aiServiceLib.createAiService({
      resolve: (rel, mode) => { if (mode === 'w') assertWritable(req, rel); return vres(req, rel); },
      vfs: mdplink,
      changed: () => { if (MULTI) pokeClients(); },
      // AI jobs: one list per user, the same key as the web MCP endpoint's (mcp-web.cjs);
      // claude -p never runs on a server. A single-user web MDP has no MCP endpoint, so
      // nothing could pick a job up — the panel says so (`reachable`).
      jobs: {
        key: () => (MULTI ? (webspaces.userOf(SPACES, req) || '') : 'local'),
        runner: null,
        reachable: MULTI,
      },
    });
    res.json(await svc.compute(req.body || {}));
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

app.post('/api/glossary/edit', async (req, res) => {
  try {
    const a = req.body || {};
    const parts = glossaryLib.glossaryPathParts(a.path);
    if (!parts) return res.status(400).json({ error: 'Not a glossary: <folder>/.mdp/glossary/<name>.md' });
    assertWritable(req, a.path);
    let text = null;
    try { text = String(await mdplink.vfsReadText(vres(req, a.path))); } catch { text = null; }
    const r = glossaryLib.editGlossaryText(text, { ...a, name: parts.name });
    await mdplink.vfsWrite(vres(req, a.path), Buffer.from(r.text, 'utf-8'));
    res.json({ path: a.path, updated: r.updated, added: r.added, removed: r.removed, missing: r.missing, created: r.created, glossary: { ...glossaryLib.parseGlossary(r.text, parts.name), path: a.path, configDir: parts.cdir } });
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

// The audience: the personas of the chain's nearest `.mdp` that has any.
app.get('/api/audience', async (req, res) => {
  try { res.json(await audienceLib.listAudience(assetChain(req.query.dirs), (rel) => vres(req, rel), mdplink)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Declared fonts (`<cdir>/fonts/requirements.json`, raw text per `.mdp`).
app.get('/api/fontRequirements', async (req, res) => {
  try { res.json(await fontsLib.listFontRequirements(assetChain(req.query.dirs), (rel) => vres(req, rel), mdplink)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Download a declared font into a `.mdp` as a font package (user action only).
// Body: { configDir, entry }. The shared deployment only fetches from known font
// hosts (see app/fontInstall.cjs) so it cannot be used as a download proxy.
app.post('/api/installFont', async (req, res) => {
  try {
    const { configDir, entry } = req.body || {};
    assertWritable(req, `${configDir}/fonts`);
    const result = await fontInstall.installFont({
      entry, configDir, resolveTarget: (rel) => vres(req, rel), vfs: mdplink,
      fetchImpl: (url, init) => fetch(url, init), sharedMode: MULTI,
    });
    if (MULTI) pokeClients();
    res.json(result);
  } catch (e) { res.status(e.status || 500).json({ error: e.message || String(e) }); }
});

// Describe a font file the user is about to add. Body: { base64 }.
app.post('/api/inspectFont', (req, res) => {
  try { res.json(fontsLib.inspectFontBuffer(Buffer.from(String((req.body && req.body.base64) || ''), 'base64'))); }
  catch (e) { res.json({ error: e.message || String(e) }); }
});

// Existence + size of workspace files without reading them. Body: { paths }.
app.post('/api/statFiles', async (req, res) => {
  const paths = Array.isArray(req.body && req.body.paths) ? req.body.paths.slice(0, 500) : [];
  res.json(await Promise.all(paths.map(async (p) => {
    try { const s = await mdplink.vfsStat(vres(req, String(p))); return { path: p, exists: true, isDir: s.isDir, size: s.size }; }
    catch { return { path: p, exists: false }; }
  })));
});

app.get('/api/modules', async (req, res) => {
  let modules = [];
  // Site-wide shared assets first; the user's own entry of the same file
  // name replaces it below (the UI de-duplicates by name, last wins).
  for (const adir of siteAssetDirs()) {
    try {
      for (const e of await mdplink.vfsList(vres(req, `${adir}/modules`))) {
        if (!e.isDir && e.name.endsWith('.mdpmod.xml')) {
          modules.push({ name: e.name.replace('.mdpmod.xml', ''), fileName: e.name,
                     path: `${adir}/modules/${e.name}`, isCustom: true });
        }
      }
    } catch (dirErr) { /* shared modules dir absent */ }
  }
  const customDir = path.join(targetDirOf(req), '.mdp', 'modules');
  if (fs.existsSync(customDir)) {
    try {
      const files = await fs.promises.readdir(customDir);
      modules = files.filter(f => f.endsWith('.mdpmod.xml')).map(f => ({
        name: f.replace('.mdpmod.xml', ''),
        fileName: f,
        path: `.mdp/modules/${f}`,
        isCustom: true
      }));
    } catch (e) {}
  }

  const defaultDir = path.join(publicDir, 'modules');
  if (fs.existsSync(defaultDir)) {
    try {
      const files = await fs.promises.readdir(defaultDir);
      const defaultModules = files.filter(f => f.endsWith('.mdpmod.xml')).map(f => ({
        name: f.replace('.mdpmod.xml', ''),
        fileName: f,
        path: `modules/${f}`,
        isCustom: false
      }));
      defaultModules.forEach(dm => {
        if (!modules.find(m => m.fileName === dm.fileName)) modules.push(dm);
      });
    } catch (e) {}
  }
  res.json(modules);
});

app.get('/api/moduleContent', async (req, res) => {
  try {
    const modulePath = req.query.path;
    if (modulePath) {
       if (MULTI && modulePath.startsWith('@')) {
         return res.send(await mdplink.vfsReadText(vres(req, modulePath)));
       }
       const absolutePath = modulePath.startsWith('.mdp/')
          ? path.join(targetDirOf(req), modulePath.replace(/\.\./g, ''))
          : underPublic(modulePath);

       if (absolutePath && fs.existsSync(absolutePath)) {
         return res.send(await fs.promises.readFile(absolutePath, 'utf-8'));
       }
    }
  } catch(e) { console.error(e); }
  res.send("");
});

app.get('/api/effects', async (req, res) => {
  let effects = [];
  // Site-wide shared assets first; the user's own entry of the same file
  // name replaces it below (the UI de-duplicates by name, last wins).
  for (const adir of siteAssetDirs()) {
    try {
      for (const e of await mdplink.vfsList(vres(req, `${adir}/effects`))) {
        if (!e.isDir && e.name.endsWith('.mdpfx.xml')) {
          effects.push({ name: e.name.replace('.mdpfx.xml', ''), fileName: e.name,
                     path: `${adir}/effects/${e.name}`, isCustom: true });
        }
      }
    } catch (dirErr) { /* shared effects dir absent */ }
  }
  const customDir = path.join(targetDirOf(req), '.mdp', 'effects');
  if (fs.existsSync(customDir)) {
    try {
      const files = await fs.promises.readdir(customDir);
      files.filter(f => f.endsWith('.mdpfx.xml')).forEach(f => {
        effects.push({ name: f.replace('.mdpfx.xml', ''), fileName: f, path: `.mdp/effects/${f}`, isCustom: true });
      });
    } catch (e) {}
  }

  const defaultDir = path.join(publicDir, 'effects');
  if (fs.existsSync(defaultDir)) {
    try {
      const files = await fs.promises.readdir(defaultDir);
      const defaultEffects = files.filter(f => f.endsWith('.mdpfx.xml')).map(f => ({
        name: f.replace('.mdpfx.xml', ''),
        fileName: f,
        path: `effects/${f}`,
        isCustom: false
      }));
      defaultEffects.forEach(de => {
        if (!effects.find(e => e.fileName === de.fileName)) effects.push(de);
      });
    } catch (e) {}
  }
  res.json(effects);
});

app.get('/api/effectContent', async (req, res) => {
  try {
    const effectPath = req.query.path;
    if (effectPath) {
       if (MULTI && effectPath.startsWith('@')) {
         return res.send(await mdplink.vfsReadText(vres(req, effectPath)));
       }
       const absolutePath = effectPath.startsWith('.mdp/')
          ? path.join(targetDirOf(req), effectPath.replace(/\.\./g, ''))
          : underPublic(effectPath);

       if (absolutePath && fs.existsSync(absolutePath)) {
         return res.send(await fs.promises.readFile(absolutePath, 'utf-8'));
       }
    }
  } catch(e) { console.error(e); }
  res.send("");
});

// ---- MCP (shared mode only) --------------------------------------------------
// An AI assistant reaches this deployment the way a person does: the same identity
// header, the same spaces, the same permissions (app/mcp-web.cjs). Single-user
// servers keep the desktop route -- the local bridge + stdio proxy.
if (MULTI) {
  const mcpWeb = require('./app/mcp-web.cjs');
  const mcpRender = require('./app/mcp-render.cjs');
  mcpRender.configure({
    url: process.env.MDP_SELF_URL || `http://127.0.0.1:${PORT}`,
    userHeader: SPACES.userHeader,
    // Previews, measurement and the module registries are answered by the app
    // itself in a headless browser. The deployment provides one (its image installs
    // it); with no browser those tools are simply not offered.
    executablePath: process.env.MDP_MCP_RENDERER === '0' ? '' : mcpRender.findChromium(process.env.MDP_CHROMIUM),
  });
  mcpWeb.mount(app, {
    spaces: SPACES, webspaces, walk: walkShared, lockHolder,
    pokeClients: () => pokeClients(), assetDir: publicDir,
    // a path inside a git link: read as the person, never written (gitIn). A path that ENDS at
    // a link file is the folder it shows, as on the desktop (mdplink.resolve) and in the screens'
    // routes (vres): skills.cjs and personas.cjs list a `.mdp`'s links that way. The MCP tools
    // never act on a link file itself (fileTools refuses `.mdplink` / `.mdpgitrepos`); until
    // 1.7.2 this passed `self: true`, and the skills of a link in `.mdp/skills` came back as
    // ENOTDIR while the personas of one in `.mdp/personas` were left out without a word.
    gitTarget: (req, rel) => gitIn(req, rel),
  });
  console.log(`MCP endpoint at POST /mcp${mcpRender.enabled() ? '' : ' (visual tools off: no browser)'}`);
}

app.get(/.*/, (req, res) => {
  if (req.path.startsWith('/files/')) return res.status(404).send('Not found');
  const indexHtml = path.join(__dirname, 'dist', 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.sendFile(indexHtml, (err) => {
      if (err && !res.headersSent) res.status(500).end();
    });
  } else {
    res.send('React app is not built.');
  }
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Serving directory: ${rootDir}`);
});

const wss = new WebSocketServer({ server });

const pokeClients = () => {
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) client.send('file-change');
  });
};
if (!MULTI) {
  const watcher = chokidar.watch(rootDir, { ignored: /(^|[\/\\])\../, persistent: true, ignoreInitial: true });
  watcher.on('all', pokeClients);
}

const { attachRelay } = require('./app/remoteRelay.cjs');
// Shared mode: relay presentation-control traffic ONLY between sockets of the
// SAME authenticated user (PC + tablet of one person). Without this, any
// signed-in user could listen to -- or drive -- someone else's presentation.
attachRelay(wss, MULTI
  ? { userOf: (req) => String((req.headers || {})[SPACES.userHeader] || '') }
  : {});
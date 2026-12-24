// .mdplink — a file that acts like a symbolic link to another directory, either a
// LOCAL path or a REMOTE directory over SSH/SFTP. Shared by the Electron main
// process (app/main.cjs) and the web server (server.cjs) so both resolve links the
// same way.
//
// A `<name>.mdplink` file contains JSON:
//   { "type": "local", "path": "D:/shared/decks" }
//   { "type": "ssh", "host": "h", "port": 22, "user": "u", "path": "/remote/dir",
//     "identityFile": "C:/Users/me/.ssh/id_ed25519", "passphrase": "..." }
//
// An SSH link may reach its host through a jump/bastion host (equivalent to the
// OpenSSH `ProxyJump`, or a `ProxyCommand ssh -W %h:%p jump`):
//   { "type": "ssh", "host": "target", "path": "/dir", "identityFile": "...",
//     "proxyJump": { "host": "bastion", "port": 22, "user": "u2",
//                    "identityFile": "..." } }   // or "proxyJump": "u2@bastion:22"
// Jump `user`/`identityFile`/`passphrase` default to the target's when omitted.
//
// In the file tree a `.mdplink` is shown as a DIRECTORY whose children are the
// target's contents. Any workspace path that crosses a `.mdplink` segment (e.g.
// `a/b/server1.mdplink/sub/deck.slide.md`) is routed to the link target.
//
// A `<name>.mdpgitrepos` (app/gitLink.cjs) is a READ-ONLY link to a branch of a git
// repository: a target {kind: 'git', file: <the link file's target>, rpath: '/a/b'}. It is
// followed in a local folder at any depth and inside an SSH link (unlike a `.mdplink`), never
// inside another git link; every write into it is refused (code READ_ONLY).

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Client, utils: sshUtils } = require('ssh2');
const records = require('./deckRecords.cjs');
const gitLink = require('./gitLink.cjs');

const GITLINK_RE = /\.mdpgitrepos$/i;
/** A workspace path that crosses a git link (the renderer and the bridge test it the same way). */
const isGitPath = (rel) => /\.mdpgitrepos(\/|\\|$)/i.test(String(rel || ''));

const expandHome = (p) => (p && p.startsWith('~')) ? path.join(os.homedir(), p.slice(1)) : p;
const isFileSync = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// Join a POSIX remote base with extra path segments (remote paths are always '/').
const posixJoin = (base, segs) => {
  let p = String(base || '/').replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  for (const s of segs) p = (p === '/' ? '' : p) + '/' + s;
  return p || '/';
};

// Normalize a `proxyJump` value (an object, or a "user@host:port" shorthand) into a
// connection config. Missing user/key/passphrase fall back to the target host's.
function normalizeJump(j, main) {
  if (!j) return undefined;
  if (typeof j === 'string') {
    const m = j.trim().match(/^(?:([^@]+)@)?([^@:]+)(?::(\d+))?$/);
    if (!m) throw new Error(`Invalid proxyJump "${j}"`);
    j = { user: m[1], host: m[2], port: m[3] };
  }
  if (!j.host) throw new Error('proxyJump needs a "host"');
  return {
    host: j.host,
    port: Number(j.port) || 22,
    user: j.user || j.username || main.user,
    identityFile: j.identityFile || j.privateKey || main.identityFile,
    passphrase: j.passphrase != null ? j.passphrase : main.passphrase,
    password: j.password,
  };
}

function parseLink(content, sourcePath) {
  let cfg;
  try {
    cfg = JSON.parse(content);
  } catch (e1) {
    // Hand-edited Windows paths usually have unescaped backslashes, e.g.
    // "C:\Users\me\.ssh\id" — invalid JSON. Treat EVERY backslash as a literal
    // path separator (escape them all, preserving any already-escaped pairs) and
    // retry, so such configs still load. (A valid file parsed on the first try.)
    try {
      const NUL = String.fromCharCode(0);
      cfg = JSON.parse(content.split('\\\\').join(NUL).split('\\').join('\\\\').split(NUL).join('\\\\'));
    } catch {
      throw new Error(`Invalid .mdplink JSON (${sourcePath}): ${e1.message}`);
    }
  }
  const type = (cfg.type || (cfg.host ? 'ssh' : 'local')).toLowerCase();
  if (type === 'ssh') {
    if (!cfg.host || !cfg.path) throw new Error(`.mdplink (ssh) needs "host" and "path" (${sourcePath})`);
    const base = { type: 'ssh', host: cfg.host, port: Number(cfg.port) || 22, user: cfg.user || cfg.username,
                   path: cfg.path, identityFile: cfg.identityFile || cfg.privateKey, passphrase: cfg.passphrase,
                   password: cfg.password };
    base.proxyJump = normalizeJump(cfg.proxyJump || cfg.jump, base);
    return base;
  }
  if (!cfg.path) throw new Error(`.mdplink (local) needs "path" (${sourcePath})`);
  return { type: 'local', path: cfg.path };
}

// Split a workspace-relative path into segments and NORMALIZE `..` logically,
// CLAMPED at the workspace root — `a/b/../img.png` → `a/img.png` (legit relative
// references keep working) while `../../etc/passwd` collapses to `etc/passwd`
// inside the root. This is the traversal barrier for every VFS entry point
// (web /api routes, mdp-file://, MCP tools), so it must stay in this one place.
function normalizeSegs(relPath) {
  const out = [];
  for (const s of String(relPath || '').split(/[\\/]+/)) {
    if (!s || s === '.') continue;
    if (s === '..') { out.pop(); continue; }
    out.push(s);
  }
  return out;
}

// Resolve a workspace-relative path (under baseDir) to a concrete target, following
// any `.mdplink` it crosses. Local links nest; once a path enters an SSH link, the
// remainder is joined onto the remote path (no further link detection remotely).
function resolve(baseDir, relPath) {
  return resolveSegs(baseDir, normalizeSegs(relPath), 0);
}
function resolveSegs(localBase, segs, depth) {
  if (depth > 20) return { kind: 'local', abs: localBase };
  let cur = localBase;
  for (let i = 0; i < segs.length; i++) {
    const candidate = path.join(cur, segs[i]);
    if (GITLINK_RE.test(segs[i]) && isFileSync(candidate)) {
      return { kind: 'git', file: { kind: 'local', abs: candidate }, rpath: posixJoin('/', segs.slice(i + 1)) };
    }
    if (segs[i].toLowerCase().endsWith('.mdplink') && isFileSync(candidate)) {
      const link = parseLink(fs.readFileSync(candidate, 'utf8'), candidate);
      const rest = segs.slice(i + 1);
      if (link.type === 'ssh') {
        // a git link inside the SSH link is followed (its file is read over SFTP when used)
        const g = rest.findIndex((s) => GITLINK_RE.test(s));
        if (g >= 0) return { kind: 'git', file: { kind: 'ssh', cfg: link, rpath: posixJoin(link.path, rest.slice(0, g + 1)) }, rpath: posixJoin('/', rest.slice(g + 1)) };
        return { kind: 'ssh', cfg: link, rpath: posixJoin(link.path, rest) };
      }
      const targetBase = path.isAbsolute(link.path) ? link.path : path.join(path.dirname(candidate), link.path);
      return resolveSegs(targetBase, rest, depth + 1);
    }
    cur = candidate;
  }
  return { kind: 'local', abs: cur };
}

// Resolve to the `.mdplink` FILE itself (not the directory it points at) so its
// raw JSON config can be read/written. The PARENT is resolved (so a link nested
// inside another local/remote link still works), then the file name is appended.
function resolveLinkFile(baseDir, relPath) {
  const segs = normalizeSegs(relPath);
  if (!segs.length) return { kind: 'local', abs: baseDir };
  const parent = resolveSegs(baseDir, segs.slice(0, -1), 0);
  return childOf(parent, segs[segs.length - 1]);
}

// ---- Machine-local state ---------------------------------------------------
// `bypassJump` toggles whether SSH links connect THROUGH their `proxyJump` bastion
// or DIRECTLY. It's environment-specific (the same .mdplink config is used where the
// bastion is needed AND where the target is directly reachable), so it lives in a
// machine-local file (NOT the workspace), set from the UI. Cache config lives here too.
let bypassJump = false;
let cacheEnabled = true;
let cacheMaxBytes = 300 * 1024 * 1024; // 300 MB default
let localStatePath = null;

function persistLocalState() {
  if (!localStatePath) return;
  try { fs.writeFileSync(localStatePath, JSON.stringify({ bypassJump, cacheEnabled, cacheMaxBytes })); } catch { /* ignore */ }
}
function initLocalState(filePath, cDir) {
  localStatePath = filePath;
  try {
    const s = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    bypassJump = !!s.bypassJump;
    if (typeof s.cacheEnabled === 'boolean') cacheEnabled = s.cacheEnabled;
    if (typeof s.cacheMaxBytes === 'number' && s.cacheMaxBytes > 0) cacheMaxBytes = s.cacheMaxBytes;
  } catch { /* no file yet → defaults */ }
  if (cDir) { cacheDir = cDir; loadCacheIndex(); }
}
function getBypassJump() { return bypassJump; }
function setBypassJump(v) {
  bypassJump = !!v;
  closeAll(); // drop pooled connections so they rebuild with/without the jump hop
  gitLink.forgetProblems();   // a git link asked through the other route next time
  persistLocalState();
}

// ---- Offline cache ---------------------------------------------------------
// Demand-driven: a remote file/listing is cached only when actually READ (i.e. a
// file a slide references, or a directory that was browsed) — never the whole tree.
// Online → revalidate via stat (serve cache if size+mtime match, else refetch);
// offline / connection failure → serve the cached copy. Bounded by an LRU size cap.
// Every cache step is defensively guarded so a cache fault never breaks a real read.
//
// The cache is a copy of what the server LAST SAID, for when it cannot be asked —
// never a second source while it answers. A server that answers "no such file"
// (the file, or a folder above it, was deleted) or "permission denied" is the truth:
// the error goes to the caller and the copy is dropped (with everything cached
// under that path). A fresh listing drops the copies of names the folder no longer
// has, and the app's own writes / removes / renames drop theirs, so the offline view
// is the last online view — a deleted `.mdp` theme or image does not live on.
let cacheDir = null;
let cacheIndex = {};            // key -> { rpath, host, size, mtime, atime, dir?, listing? }
let cacheSaveTimer = null;

const cacheKey = (cfg, rpath) =>
  crypto.createHash('sha1').update(JSON.stringify([cfg.host, cfg.port, cfg.user, rpath])).digest('hex');
const blobPath = (key) => path.join(cacheDir, 'blobs', key);

function loadCacheIndex() {
  try { cacheIndex = JSON.parse(fs.readFileSync(path.join(cacheDir, 'index.json'), 'utf8')) || {}; }
  catch { cacheIndex = {}; }
}
function saveCacheIndexSoon() {
  if (!cacheDir || cacheSaveTimer) return;
  cacheSaveTimer = setTimeout(() => {
    cacheSaveTimer = null;
    try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(path.join(cacheDir, 'index.json'), JSON.stringify(cacheIndex)); } catch { /* ignore */ }
  }, 800);
}
function cacheUsedBytes() { return Object.values(cacheIndex).reduce((a, m) => a + (m.size || 0), 0); }
function enforceCacheCap() {
  let used = cacheUsedBytes();
  if (used <= cacheMaxBytes) return;
  const files = Object.entries(cacheIndex).filter(([, m]) => !m.dir).sort((a, b) => (a[1].atime || 0) - (b[1].atime || 0));
  for (const [k, m] of files) {
    if (used <= cacheMaxBytes) break;
    try { fs.unlinkSync(blobPath(k)); } catch { /* ignore */ }
    used -= (m.size || 0);
    delete cacheIndex[k];
  }
}
function cacheGetFile(key) {
  const m = cacheIndex[key];
  if (!m || m.dir) return null;
  try { const buf = fs.readFileSync(blobPath(key)); m.atime = Date.now(); saveCacheIndexSoon(); return { buf, meta: m }; }
  catch { delete cacheIndex[key]; return null; }
}
function cachePutFile(key, buf, meta) {
  if (!cacheDir) return;
  try {
    fs.mkdirSync(path.join(cacheDir, 'blobs'), { recursive: true });
    fs.writeFileSync(blobPath(key), buf);
    cacheIndex[key] = { ...meta, dir: false, size: buf.length, atime: Date.now() };
    enforceCacheCap();
    saveCacheIndexSoon();
  } catch { /* ignore — caching is best-effort */ }
}
function cacheGetListing(key) { const m = cacheIndex[key]; if (m && m.dir) { m.atime = Date.now(); return m.listing; } return null; }
function cachePutListing(key, listing, meta) {
  if (!cacheDir) return;
  cacheIndex[key] = { ...meta, dir: true, listing, size: 0, atime: Date.now() };
  saveCacheIndexSoon();
}
// Drop the cached files and listings of `cfg`'s server whose remote path matches.
// The index stores only `host` + `rpath`, so the key is recomputed to be sure an
// entry belongs to this port + user too.
function cacheDropWhere(cfg, matches) {
  if (!cacheDir) return;
  let dropped = false;
  for (const [k, m] of Object.entries(cacheIndex)) {
    if (!m || m.host !== cfg.host || typeof m.rpath !== 'string' || !matches(m.rpath)) continue;
    if (cacheKey(cfg, m.dir ? 'DIR:' + m.rpath : m.rpath) !== k) continue;
    if (!m.dir) { try { fs.unlinkSync(blobPath(k)); } catch { /* ignore */ } }
    delete cacheIndex[k];
    dropped = true;
  }
  if (dropped) saveCacheIndexSoon();
}
const isAtOrUnder = (p, dir) => p === dir || p.startsWith(dir === '/' ? '/' : `${dir}/`);
// `rpath` is gone (or no longer ours to read): forget it and everything under it.
const cacheForget = (cfg, rpath) => cacheDropWhere(cfg, (p) => isAtOrUnder(p, rpath));
// A FRESH listing of `dir`: forget what was cached under a name it no longer has.
function cachePrune(cfg, dir, listing) {
  const names = new Set(listing.map((e) => e.name));
  const base = dir === '/' ? '/' : `${dir}/`;
  cacheDropWhere(cfg, (p) => {
    if (!p.startsWith(base)) return false;
    const name = p.slice(base.length).split('/')[0];
    return !!name && !names.has(name);
  });
}
// ssh2 gives an SFTP STATUS reply a NUMERIC `code`: the server was reached and
// answered — except 6/7 (no connection / connection lost), which are transport
// failures like a refused or dropped connection (string codes, or none).
const SFTP_NO_SUCH_FILE = 2, SFTP_PERMISSION_DENIED = 3;
// A password or a passphrase this computer lacks (or that was not accepted), or a key file that
// cannot be used, is no transport failure either: the last cached copy would hide it (the
// tree asks for the secret; an MCP tool says why).
const SIGN_IN_PROBLEMS = new Set(['no-secret', 'auth', 'key']);
const serverAnswered = (e) => !!e && ((typeof e.code === 'number' && e.code !== 6 && e.code !== 7)
  || !!(e.sshProblem && SIGN_IN_PROBLEMS.has(e.sshProblem.code)));
const serverSaysGone = (e) => !!e && (e.code === SFTP_NO_SUCH_FILE || e.code === SFTP_PERMISSION_DENIED);
function clearCache() {
  for (const k of Object.keys(cacheIndex)) { if (!cacheIndex[k].dir) { try { fs.unlinkSync(blobPath(k)); } catch { /* ignore */ } } }
  cacheIndex = {};
  saveCacheIndexSoon();
}
function getCacheInfo() {
  return { enabled: cacheEnabled, maxBytes: cacheMaxBytes, usedBytes: cacheUsedBytes(),
           count: Object.values(cacheIndex).filter((m) => !m.dir).length };
}
function setCacheConfig({ enabled, maxBytes } = {}) {
  if (typeof enabled === 'boolean') cacheEnabled = enabled;
  if (typeof maxBytes === 'number' && maxBytes > 0) cacheMaxBytes = maxBytes;
  enforceCacheCap();
  persistLocalState();
  saveCacheIndexSoon();
}

// ---- SSH/SFTP connection pool ----------------------------------------------
const pool = new Map(); // key -> { sftpPromise, conns: Client[], alive }
const jumpKey = (j) => j ? [j.host, j.port, j.user, j.identityFile || ''] : 0;
// `bypassJump` is part of the key so a direct vs through-bastion session never share
// a pooled connection (also defensively re-keyed; closeAll already clears on toggle).
const poolKey = (c) => JSON.stringify([c.host, c.port, c.user, c.identityFile || '', c.password ? 1 : 0, bypassJump ? 0 : jumpKey(c.proxyJump)]);

// The passwords and key passphrases kept on this computer (app/sshTunnel.cjs, set by initGit):
// the link settings and the tree's prompt put them there, never into a link file.
let sshStore = null;

// A sign-in problem of an SSH link the renderer can act on (the tree asks for the secret,
// app/sshTunnel.cjs's codes and fields): `code` stable, `message` shown as is.
function linkProblem(code, message, extra) {
  const e = new Error(message);
  e.sshProblem = { code, message, ...(extra || {}) };
  return e;
}

/** How `cfg` signs in: the key (with the first passphrase that opens it) or a password. A
 *  secret kept on this computer comes first, one still written in the link file is read as
 *  before (the spec: KJNAS links keep working until their settings are saved again). */
function signInOf(cfg) {
  const port = cfg.port || 22;
  const where = `${cfg.host}:${port}`;
  const at = { role: 'link', host: cfg.host, port, user: cfg.user || '' };
  const out = { at, where, privateKey: null, passphrase: '', password: '', passwordFromStore: false };
  if (cfg.identityFile) {
    let keyData;
    try { keyData = fs.readFileSync(expandHome(cfg.identityFile)); } catch (e) {
      throw linkProblem('key', `Cannot read the key file ${cfg.identityFile} (${e.code || e.message}).`, { ...at, keyPath: cfg.identityFile });
    }
    const stored = sshStore ? sshStore.passphraseFor(cfg.identityFile) : '';
    const tries = [...new Set([stored, cfg.passphrase || ''])].filter(Boolean);
    let parsed = sshUtils.parseKey(keyData);
    if (parsed instanceof Error) {
      for (const p of tries) { parsed = sshUtils.parseKey(keyData, p); if (!(parsed instanceof Error)) { out.passphrase = p; break; } }
    }
    if (parsed instanceof Error) {
      const msg = String(parsed.message || parsed);
      if (!tries.length && /no passphrase given|encrypted/i.test(msg)) {
        throw linkProblem('no-secret', `The key file ${cfg.identityFile} is protected and this computer has no passphrase for it — enter it once (MDP keeps it on this computer).`, { ...at, need: 'passphrase', keyPath: cfg.identityFile });
      }
      if (tries.length && /passphrase|decrypt|integrity|encrypted/i.test(msg)) {
        throw linkProblem('no-secret', `The passphrase ${stored ? 'kept on this computer' : 'in the link file'} does not open the key file ${cfg.identityFile} — enter it again.`, { ...at, need: 'passphrase', keyPath: cfg.identityFile, ...(stored ? { wrong: true } : {}) });
      }
      throw linkProblem('key', `Cannot use the key file ${cfg.identityFile}: ${msg}`, { ...at, keyPath: cfg.identityFile });
    }
    out.privateKey = keyData;
  }
  const storedPw = sshStore && cfg.user ? sshStore.passwordFor({ host: cfg.host, port, user: cfg.user }) : '';
  out.password = storedPw || cfg.password || '';
  out.passwordFromStore = !!storedPw;
  return out;
}

// Open one SSH connection. `sock` (a stream from a jump host's forwarded channel)
// makes this connection tunnel through that host. Resolves with the ready Client;
// every Client is tracked on `entry.conns` for cleanup.
function connectClient(cfg, sock, entry, onDead) {
  return new Promise((resolveP, rejectP) => {
    const conn = new Client();
    entry.conns.push(conn);
    const fail = (e) => { onDead(); rejectP(e); };
    let how;
    try { how = signInOf(cfg); } catch (e) { fail(e); return; }
    const { at, where } = how;
    conn.on('ready', () => resolveP(conn)).on('close', onDead).on('error', (err) => {
      if (err && err.level === 'client-authentication') {
        if (how.privateKey) return fail(linkProblem('auth', `${where} did not accept the key for ${cfg.user} — is its public key registered there?`, at));
        if (!how.password) return fail(linkProblem('no-secret', `Enter the password for ${cfg.user}@${where} (MDP keeps it on this computer).`, { ...at, need: 'password' }));
        return fail(linkProblem('no-secret', `${where} did not accept the password for ${cfg.user} — enter it again.`, { ...at, need: 'password', ...(how.passwordFromStore ? { wrong: true } : {}) }));
      }
      fail(err);
    });
    const opts = { host: cfg.host, port: cfg.port || 22, username: cfg.user, readyTimeout: 20000, keepaliveInterval: 15000 };
    try {
      if (how.privateKey) opts.privateKey = how.privateKey;
      if (how.passphrase) opts.passphrase = how.passphrase;
      if (how.password) {
        opts.password = how.password;
        // Many servers take the password only as keyboard-interactive (PAM).
        opts.tryKeyboard = true;
        conn.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => finish(prompts.map(() => how.password)));
      }
      if (sock) opts.sock = sock;
      conn.connect(opts);
    } catch (e) { fail(e); }
  });
}

// Establish the SFTP session for `cfg`, tunnelling through `cfg.proxyJump` first if
// one is configured (connect the jump host, forward a channel to the target, then
// SSH the target over that channel).
async function openSftp(cfg, entry, onDead) {
  let sock;
  if (cfg.proxyJump && !bypassJump) {
    const jump = await connectClient(cfg.proxyJump, undefined, entry, onDead);
    sock = await new Promise((res, rej) =>
      jump.forwardOut('127.0.0.1', 0, cfg.host, cfg.port || 22, (err, stream) => err ? rej(err) : res(stream)));
  }
  const conn = await connectClient(cfg, sock, entry, onDead);
  return await new Promise((res, rej) => conn.sftp((err, sftp) => err ? rej(err) : res(sftp)));
}

function getSftp(cfg) {
  const key = poolKey(cfg);
  const existing = pool.get(key);
  if (existing && existing.alive) return existing.sftpPromise;
  const entry = { alive: true, conns: [] };
  // When ANY hop dies/fails, close EVERY connection of the entry — otherwise a
  // failed target connection leaves its proxyJump bastion client connected (and
  // kept alive by keepalive) with no reference able to reach it any more.
  const onDead = () => {
    entry.alive = false;
    if (pool.get(key) === entry) pool.delete(key);
    for (const conn of entry.conns) { try { conn.end(); } catch { /* ignore */ } }
  };
  entry.sftpPromise = openSftp(cfg, entry, onDead).catch((e) => { onDead(); throw e; });
  pool.set(key, entry);
  return entry.sftpPromise;
}

const sftpCall = (sftp, method, ...args) => new Promise((res, rej) =>
  sftp[method](...args, (err, data) => err ? rej(err) : res(data)));

function closeAll() {
  for (const { conns } of pool.values()) {
    for (const conn of conns || []) { try { conn && conn.end(); } catch { /* ignore */ } }
  }
  pool.clear();
  // Flush a pending (debounced) cache-index write so atime/entries survive quit.
  if (cacheSaveTimer) {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
    try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(path.join(cacheDir, 'index.json'), JSON.stringify(cacheIndex)); } catch { /* ignore */ }
  }
}

// ---- git links (app/gitLink.cjs) ---------------------------------------------
// The link file is read when the link is used (over SFTP inside an SSH link), and its
// reading kept for a few seconds (a tree listing resolves it once per folder).
const gitLinkMemo = new Map();    // the link file's key → {at, link, err}
const linkFileKey = (f) => (f.kind === 'ssh' ? `ssh:${f.cfg.user || ''}@${f.cfg.host}:${f.cfg.port || 22}${f.rpath}` : `local:${f.abs}`);
async function gitLinkOf(target) {
  const link = await gitLinkFileOf(target);
  // the shared server reads a link to the portal it names as the person (app/gitLink.cjs): a
  // COPY names them — the memo's reading is everyone's
  return target.user ? { ...link, asUser: target.user } : link;
}
async function gitLinkFileOf(target) {
  const f = target.file;
  const key = linkFileKey(f);
  const m = gitLinkMemo.get(key);
  if (m && Date.now() - m.at < 3000) { if (m.err) throw m.err; return m.link; }
  let link = null;
  let err = null;
  try {
    const name = f.kind === 'ssh' ? f.rpath.split('/').pop() : path.basename(f.abs);
    link = gitLink.parseGitLink((await rawReadBuffer(f)).toString('utf8'), name);
  } catch (e) { err = e; }
  gitLinkMemo.set(key, { at: Date.now(), link, err });
  if (gitLinkMemo.size > 200) gitLinkMemo.delete(gitLinkMemo.keys().next().value);
  if (err) throw err;
  return link;
}
const forgetGitLinkFile = (f) => { if (f && GITLINK_RE.test(f.kind === 'ssh' ? f.rpath || '' : f.abs || '')) gitLinkMemo.delete(linkFileKey(f)); };

/** The refusal of any change inside a git link. */
async function refuseGit(target) {
  let link = null;
  try { link = await gitLinkOf(target); } catch { /* the words without the address */ }
  throw Object.assign(new Error(`This is a read-only link to ${link ? gitLink.displayOf(link) : 'a git repository'}: nothing in it can be changed here. To change it, edit a clone of the repository${link ? ` (${gitLink.cloneCommandOf(link)})` : ''} and push it with your git tool; the link shows the newest commit of its branch.`), { code: 'READ_ONLY', status: 403 });
}

// ---- VFS ops (target-aware: local fs or remote sftp) -----------------------
async function vfsList(target) {
  if (target.kind === 'git') return gitLink.list(await gitLinkOf(target), target.rpath);
  if (target.kind === 'ssh') {
    const key = (cacheEnabled && cacheDir) ? cacheKey(target.cfg, 'DIR:' + target.rpath) : null;
    try {
      const sftp = await getSftp(target.cfg);
      const list = await sftpCall(sftp, 'readdir', target.rpath);
      // longname[0] === 'd' marks a directory; fall back to attrs.mode. Size and
      // mtime (ms) come for free here — callers that need them skip a stat per file.
      const mapped = list.map((e) => ({
        name: e.filename,
        isDir: (e.longname || '')[0] === 'd' || ((e.attrs.mode & 0o170000) === 0o040000),
        size: e.attrs.size,
        mtime: (e.attrs.mtime || 0) * 1000,
      }));
      if (key) {
        cachePutListing(key, mapped, { rpath: target.rpath, host: target.cfg.host });
        cachePrune(target.cfg, target.rpath, mapped);
      }
      return mapped;
    } catch (e) {
      // The server answered (e.g. the folder was deleted) → that is the answer.
      if (serverAnswered(e)) { if (key && serverSaysGone(e)) cacheForget(target.cfg, target.rpath); throw e; }
      // Offline / connection failure → serve the last cached listing if we have it.
      if (key) { const cached = cacheGetListing(key); if (cached) return cached; }
      throw e;
    }
  }
  const entries = await fsp.readdir(target.abs, { withFileTypes: true });
  return entries.map((e) => ({ name: e.name, isDir: e.isDirectory() }));
}

async function rawReadBuffer(target) {
  if (target.kind === 'git') return gitLink.read(await gitLinkOf(target), target.rpath);
  if (target.kind === 'ssh') {
    if (!cacheEnabled || !cacheDir) { const sftp = await getSftp(target.cfg); return await sftpCall(sftp, 'readFile', target.rpath); }
    const key = cacheKey(target.cfg, target.rpath);
    try {
      const sftp = await getSftp(target.cfg);
      let st = null;
      try { st = await sftpCall(sftp, 'stat', target.rpath); }
      catch (e) { if (serverSaysGone(e)) throw e; /* else serve fresh (stat unsupported) */ }
      const cached = cacheGetFile(key);
      // Revalidate: an unchanged file (same size+mtime) is served from cache — fast,
      // and avoids re-downloading large images over a slow link.
      if (cached && st && cached.meta.size === st.size && cached.meta.mtime === st.mtime) return cached.buf;
      const buf = await sftpCall(sftp, 'readFile', target.rpath);
      cachePutFile(key, buf, { rpath: target.rpath, host: target.cfg.host, mtime: st ? st.mtime : 0 });
      return buf;
    } catch (e) {
      // The server answered (deleted, unreadable, a folder…) → no stale copy.
      if (serverAnswered(e)) { if (serverSaysGone(e)) cacheForget(target.cfg, target.rpath); throw e; }
      const cached = cacheGetFile(key);
      if (cached) return cached.buf; // offline fallback
      throw e;
    }
  }
  return await fsp.readFile(target.abs);
}


async function vfsMkdirp(target) {
  if (target.kind === 'git') return refuseGit(target);
  if (target.kind === 'ssh') {
    const sftp = await getSftp(target.cfg);
    const parts = target.rpath.split('/').filter(Boolean);
    let cur = '';
    for (const p of parts) { cur += '/' + p; try { await sftpCall(sftp, 'mkdir', cur); } catch { /* exists */ } }
    return;
  }
  await fsp.mkdir(target.abs, { recursive: true });
}

async function rawWrite(target, buffer) {
  if (target.kind === 'git') return refuseGit(target);
  forgetGitLinkFile(target);      // a git link's own file changed: read it again
  if (target.kind === 'ssh') {
    const sftp = await getSftp(target.cfg);
    const dir = target.rpath.replace(/\/[^/]*$/, '') || '/';
    await vfsMkdirp({ kind: 'ssh', cfg: target.cfg, rpath: dir }).catch(() => {});
    // The cached copy is stale from now on — a rewrite of the same size within the
    // same second (SFTP mtimes are whole seconds) would pass the revalidation.
    cacheForget(target.cfg, target.rpath);
    const done = await sftpCall(sftp, 'writeFile', target.rpath, buffer);
    // a deck just written is read again at once (the editor, the next save keeping its
    // records): keep what was written as the cached copy, checked by the size and time now
    if (cacheEnabled && cacheDir && records.isDeckTarget(target)) {
      try {
        const st = await sftpCall(sftp, 'stat', target.rpath);
        if (st && st.size === buffer.length) cachePutFile(cacheKey(target.cfg, target.rpath), buffer, { rpath: target.rpath, host: target.cfg.host, mtime: st.mtime });
      } catch { /* not cached: read again next time */ }
    }
    return done;
  }
  await fsp.mkdir(path.dirname(target.abs), { recursive: true });
  await fsp.writeFile(target.abs, buffer);
}

async function rawRemove(target) {
  if (target.kind === 'git') return refuseGit(target);
  forgetGitLinkFile(target);
  if (target.kind === 'ssh') {
    const sftp = await getSftp(target.cfg);
    cacheForget(target.cfg, target.rpath);
    const st = await sftpCall(sftp, 'stat', target.rpath).catch(() => null);
    if (st && st.isDirectory()) {
      const list = await sftpCall(sftp, 'readdir', target.rpath);
      for (const e of list) await rawRemove({ kind: 'ssh', cfg: target.cfg, rpath: posixJoin(target.rpath, [e.filename]) });
      return await sftpCall(sftp, 'rmdir', target.rpath);
    }
    return await sftpCall(sftp, 'unlink', target.rpath);
  }
  await fsp.rm(target.abs, { recursive: true, force: true });
}

const childOf = (target, name) => {
  if (target.kind === 'git') return { ...target, rpath: posixJoin(target.rpath, [name]) };
  return target.kind === 'ssh'
    ? { kind: 'ssh', cfg: target.cfg, rpath: posixJoin(target.rpath, [name]) }
    : { kind: 'local', abs: path.join(target.abs, name) };
};

// `mtime` is in milliseconds (SFTP reports seconds; a git link's is its commit's).
async function rawStat(target) {
  if (target.kind === 'git') return gitLink.stat(await gitLinkOf(target), target.rpath);
  if (target.kind === 'ssh') { const sftp = await getSftp(target.cfg); const s = await sftpCall(sftp, 'stat', target.rpath); return { isDir: s.isDirectory(), size: s.size, mtime: (s.mtime || 0) * 1000 }; }
  const s = await fsp.stat(target.abs); return { isDir: s.isDirectory(), size: s.size, mtime: s.mtimeMs };
}


async function vfsCopy(src, dst) {
  if ((await vfsStat(src)).isDir) {
    await vfsMkdirp(dst);
    for (const e of await vfsList(src)) await vfsCopy(childOf(src, e.name), childOf(dst, e.name));
  } else {
    await vfsWrite(dst, await vfsReadBuffer(src));
  }
}

async function vfsRename(src, dst) {
  if (src.kind === 'git' || dst.kind === 'git') return refuseGit(src.kind === 'git' ? src : dst);
  if (records.sideOfTarget(src) || records.sideOfTarget(dst)) {
    await vfsWrite(dst, await vfsReadBuffer(src));
    await vfsRemove(src);
    return;
  }
  if (src.kind === 'ssh' && dst.kind === 'ssh') {
    const sftp = await getSftp(src.cfg);
    cacheForget(src.cfg, src.rpath);
    cacheForget(dst.cfg, dst.rpath);
    return await sftpCall(sftp, 'rename', src.rpath, dst.rpath);
  }
  if (src.kind === 'local' && dst.kind === 'local') return await fsp.rename(src.abs, dst.abs);
  // Cross-backend move: copy the bytes (a deck with its records) then remove the source.
  await rawWrite(dst, await rawReadBuffer(src));
  await rawRemove(src);
}

// ---- a deck's records (app/deckRecords.cjs) ----------------------------------------
// What every caller goes through: a deck (`*.slide.md`) READ never shows the records block
// at its end, a deck WRITTEN keeps the block on disk, and the old side files
// (`<deck minus .md>.review.json`, `.rehearsals.json`, `.ai.json`) are virtual — read from
// and written into the deck. `vfsReadBufferRaw` = the bytes as they are (backups, moves).
const recordsLayer = records.createLayer({ readRaw: rawReadBuffer, writeRaw: rawWrite, statRaw: rawStat, removeRaw: rawRemove });
async function vfsReadBuffer(target) {
  const side = records.sideOfTarget(target);
  if (side) return Buffer.from(await recordsLayer.readSide(target, side), 'utf-8');
  const buf = await rawReadBuffer(target);
  if (!records.isDeckTarget(target) || buf.lastIndexOf(records.MARKER) < 0) return buf;
  return Buffer.from(records.strip(buf.toString('utf-8')), 'utf-8');
}
const vfsReadBufferRaw = (target) => rawReadBuffer(target);
async function vfsReadText(target) { return (await vfsReadBuffer(target)).toString('utf-8'); }
async function vfsWrite(target, buffer) {
  const side = records.sideOfTarget(target);
  if (side) return recordsLayer.writeSide(target, side, buffer);
  if (records.isDeckTarget(target)) return recordsLayer.writeDeck(target, buffer);
  return rawWrite(target, buffer);
}
const vfsWriteRaw = (target, buffer) => rawWrite(target, buffer);
async function vfsStat(target) {
  const side = records.sideOfTarget(target);
  return side ? recordsLayer.statSide(target, side) : rawStat(target);
}
async function vfsExists(target) { try { await vfsStat(target); return true; } catch { return false; } }
async function vfsRemove(target) {
  const side = records.sideOfTarget(target);
  return side ? recordsLayer.removeSide(target, side) : rawRemove(target);
}
/** A deck's records object (null = none). */
const vfsDeckRecords = (deckTarget) => recordsLayer.readRecords(deckTarget);
/** Move an old side file into its deck now (true when there was one to move). */
async function vfsAbsorbSide(sideTarget) {
  const side = records.sideOfTarget(sideTarget);
  return side ? recordsLayer.absorb(sideTarget, side) : false;
}

// Recursive, link-aware file tree. `linkType` is set on link nodes. SSH links and
// every remote subdirectory are NOT walked here — they're marked `lazy` so the tree
// renders without waiting on the (slow) SFTP connection; their children are fetched
// on demand (see buildSubTree). Errors in a subtree degrade to an empty/error node.
const IMAGE_RE = /\.(png|jpe?g|gif|svg|webp|bmp|ico|heic|heif|avif|tiff?)$/i;
const problemOf = (e) => (e && (e.gitProblem || e.sshProblem)) || null;

/** A git link's node (lazy: never fetched while the tree is built). `link` = its reading when
 *  at hand (a local link file), for the commit last fetched — no network. */
function gitLinkNode(name, nodePath, link, linkError) {
  const node = { name: name.replace(GITLINK_RE, ''), path: nodePath, type: 'directory', isLink: true, linkType: 'git', remote: true, readOnly: true, lazy: true, children: [] };
  if (link) { try { node.git = gitLink.infoOf(link); } catch { /* not available here */ } }
  if (linkError) node.linkError = linkError;
  return node;
}

/** The folders and files of a git link (or a folder in it): all of the commit is on this
 *  computer, so subfolders are listed at once (never lazy), every node read-only. The link
 *  (depth 0) carries `git` — the commit, when it was checked, offline / the problem. */
async function buildGitTree(baseDir, relPath, target, depth) {
  let link = null;
  let entries;
  try {
    link = await gitLinkOf(target);
    entries = await gitLink.list(link, target.rpath);
  } catch (e) {
    const out = { error: e.message, nodes: [] };
    const p = problemOf(e);
    if (p) out.problem = { ...p };
    if (link && depth === 0) { try { out.git = gitLink.infoOf(link); } catch { /* none */ } }
    return out;
  }
  const nodes = [];
  for (const e of entries) {
    if (e.name.startsWith('.') && e.name !== '.mdp' && e.name !== '.mdpignore') continue;
    const nodePath = relPath ? `${relPath}/${e.name}` : e.name;
    if (e.isDir) {
      const sub = depth < 12 ? await buildGitTree(baseDir, nodePath, childOf(target, e.name), depth + 1) : { nodes: [] };
      const sealed = sub.nodes.some((n) => n.name === '.mdpignore' && n.type === 'file');
      nodes.push(sealed
        ? { name: e.name, path: nodePath, type: 'directory', children: [], slideIgnored: true, sealed: true, readOnly: true, remote: true }
        : { name: e.name, path: nodePath, type: 'directory', children: sub.nodes, readOnly: true, remote: true });
    } else {
      nodes.push({ name: e.name, path: nodePath, type: 'file', isBinary: IMAGE_RE.test(e.name), readOnly: true, remote: true });
    }
  }
  nodes.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : (a.type === 'directory' ? -1 : 1)));
  const out = { nodes };
  if (depth === 0) { try { out.git = gitLink.infoOf(link); } catch { /* none */ } }
  return out;
}

async function buildTree(baseDir, relPath = '', depth = 0) {
  const target = resolve(baseDir, relPath);
  if (target.kind === 'git') return buildGitTree(baseDir, relPath, target, depth);
  let entries;
  try { entries = await vfsList(target); } catch (e) { return { error: e.message, nodes: [], ...(problemOf(e) ? { problem: { ...problemOf(e) } } : {}) }; }
  const remote = target.kind === 'ssh';

  // One task per entry, run CONCURRENTLY (subdirectory recursion in parallel and
  // the `.mdpignore` probe async) — a serial walk with sync stats blocked the main
  // process for seconds on large NAS-mounted workspaces.
  const tasks = entries.map(async (e) => {
    const nodePath = relPath ? `${relPath}/${e.name}` : e.name;
    if (!e.isDir && GITLINK_RE.test(e.name)) {
      // a git link: its file read here when it is local (the last commit fetched, no network);
      // one inside an SSH link is read when it is opened
      if (remote) return gitLinkNode(e.name, nodePath, null, null);
      let link = null;
      let linkError = null;
      try { link = gitLink.parseGitLink(await fsp.readFile(path.join(target.abs, e.name), 'utf8'), e.name); } catch (err) { linkError = err.message; }
      return gitLinkNode(e.name, nodePath, link, linkError);
    }
    const isLink = target.kind === 'local' && !e.isDir && e.name.toLowerCase().endsWith('.mdplink');
    if (isLink) {
      let linkType = 'local', children = [], linkError, lazy = false;
      try {
        const link = parseLink(await fsp.readFile(path.join(target.abs, e.name), 'utf8'), e.name);
        linkType = link.type;
        // A remote (SSH) target is loaded lazily — never connect during the tree
        // build. A local target is cheap, so keep walking it inline.
        if (link.type === 'ssh') lazy = true;
        else if (depth < 12) { const sub = await buildTree(baseDir, nodePath, depth + 1); children = sub.nodes; linkError = sub.error; }
      } catch (err) { linkError = err.message; }
      // Display the virtual directory name (without `.mdplink`); the PATH keeps the
      // extension so it still resolves through the link.
      const displayName = e.name.replace(/\.mdplink$/i, '');
      // `remote: true` marks nodes with NO local filesystem path (an SSH link, or
      // anything under one) so the UI can hide "Reveal in Explorer" for them.
      return { name: displayName, path: nodePath, type: 'directory', isLink: true, linkType, ...(linkType === 'ssh' ? { remote: true } : {}), ...(linkError ? { linkError } : {}), ...(lazy ? { lazy: true } : {}), children };
    }
    // Hide dotfiles (matches the local tree) except the app folders and `.git`
    // (shown as a sealed, non-expandable folder below).
    if (e.name.startsWith('.') && e.name !== '.mdp' && e.name !== '.mdpignore' && e.name !== '.git') return null;
    if (e.isDir) {
      if (remote) {
        // Defer listing remote subdirectories until they're expanded.
        return { name: e.name, path: nodePath, type: 'directory', lazy: true, remote: true, children: [] };
      }
      const sealed = e.name === '.git'
        || await fsp.stat(path.join(target.abs, e.name, '.mdpignore')).then((s) => s.isFile()).catch(() => false);
      if (sealed) {
        // SEALED: a `.git` or `.mdpignore` directory is shown but NEVER walked — its
        // subtree is kept out of the tree entirely, so it is excluded from browsing,
        // search and `.mdp` resolution.
        return { name: e.name, path: nodePath, type: 'directory', children: [], slideIgnored: true, sealed: true };
      }
      const sub = depth < 12 ? await buildTree(baseDir, nodePath, depth + 1) : { nodes: [] };
      return { name: e.name, path: nodePath, type: 'directory', children: sub.nodes };
    }
    return { name: e.name, path: nodePath, type: 'file', isBinary: IMAGE_RE.test(e.name), ...(remote ? { remote: true } : {}) };
  });

  const nodes = (await Promise.all(tasks)).filter(Boolean);
  nodes.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : (a.type === 'directory' ? -1 : 1)));
  return { nodes };
}

// Load one lazily-deferred subtree on demand: the children of a `.mdplink` link or
// of a remote subdirectory at `relPath`. Returns `{ nodes, error }` (a git link's also
// `git` — its commit and state — and `problem` when the renderer can act on it).
async function buildSubTree(baseDir, relPath) {
  return await buildTree(baseDir, relPath, 0);
}

// ---- git links: what the app and the tools ask -------------------------------------

/** cacheDir (a folder of this computer), ssh (app/sshTunnel.cjs), onChange(info) when a
 *  check found a newer commit. The shared web server: portal ({api, hosts} — the portal's read
 *  API and the hosts its administrator names, read as the person a git target names) and
 *  publicOnly (other links: public HTTPS). */
function initGit({ cacheDir: gitCache, ssh, onChange, portal, publicOnly } = {}) {
  sshStore = ssh || null;
  gitLink.init({ cacheDir: gitCache, ssh, getBypassJump: () => bypassJump, onChange, portal: portal || null, publicOnly: !!publicOnly });
}

/** Why the resolved `t` cannot be written (it is inside a git link), else null. */
async function readOnlyReasonOf(t) {
  if (!t || t.kind !== 'git') return null;
  let link = null;
  try { link = await gitLinkOf(t); } catch { /* the words without the address */ }
  return `a read-only link to ${link ? gitLink.displayOf(link) : 'a git repository'}`;
}
/** The web page of the file (or folder) in the git link `t` on its host, else null. A folder is
 *  told by the commit last read (no network); a path not in it is taken for a file. */
async function webUrlOf(t) {
  if (!t || t.kind !== 'git') return null;
  try {
    const link = await gitLinkOf(t);
    let isDir = !t.rpath;
    if (t.rpath) { try { isDir = !!(await gitLink.stat(link, t.rpath)).isDir; } catch { /* a file */ } }
    return gitLink.webUrlOf(link, t.rpath, isDir) || null;
  } catch { return null; }
}
/** The commit a path inside a git link is read from ({commit, short}), else null. No network:
 *  the state the last read used (a story's knowledge graphs: what the deck saw — app/kgSeen.cjs). */
async function gitCommitOf(t) {
  if (!t || t.kind !== 'git') return null;
  try {
    const info = gitLink.infoOf(await gitLinkOf(t));
    return info.commit ? { commit: info.commit, short: info.short } : null;
  } catch { return null; }
}
/** Why `rel` cannot be written (it is inside a git link), else null. */
async function readOnlyReason(baseDir, rel) {
  let t;
  try { t = resolve(baseDir, rel); } catch { return null; }
  return readOnlyReasonOf(t);
}

/** The git repository a file is kept in: a git link's address, or the folder of a local
 *  working copy (a `.git` above the file); null otherwise (and for a file behind an SSH link). */
const repoMemo = new Map();       // folder → {at, repo}
async function gitRepoOf(baseDir, rel) {
  let t;
  try { t = resolve(baseDir, rel); } catch { return null; }
  return gitRepoOfTarget(t);
}
async function gitRepoOfTarget(t) {
  if (!t) return null;
  if (t.kind === 'git') {
    try { return gitLink.displayOf(await gitLinkOf(t)); } catch { return 'a git repository'; }
  }
  if (t.kind !== 'local') return null;
  const start = path.dirname(t.abs);
  const m = repoMemo.get(start);
  if (m && Date.now() - m.at < 10000) return m.repo;
  let dir = start;
  let repo = null;
  for (let i = 0; i < 64; i++) {
    if (await fsp.stat(path.join(dir, '.git')).then(() => true, () => false)) { repo = dir; break; }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  repoMemo.set(start, { at: Date.now(), repo });
  if (repoMemo.size > 500) repoMemo.delete(repoMemo.keys().next().value);
  return repo;
}

/** A git link's state ({display, branch, commit, short, subject, time, checkedAt, offline,
 *  problem, web, commitUrl, clone, inFileSecrets}) for `rel` (the link, or a path inside it). `force` asks the
 *  server now (「最新にする」); otherwise at most once a minute. null when `rel` is not in one. */
async function gitLinkInfo(baseDir, rel, opts = {}) {
  return gitLinkInfoOf(resolve(baseDir, rel), opts);
}
/** The same for a resolved target (the shared server resolves its own). */
async function gitLinkInfoOf(t, { force = false } = {}) {
  if (!t || t.kind !== 'git') return null;
  let link;
  try { link = await gitLinkOf(t); } catch (e) {
    return { error: e.message, ...(problemOf(e) ? { problem: { ...problemOf(e) } } : {}) };
  }
  let failed = null;
  try { await gitLink.current(link, { force }); } catch (e) { failed = e; }
  const info = gitLink.infoOf(link);
  // the page of this file or folder (the link's own is info.web)
  if (t.rpath) {
    let isDir = false;
    if (!failed) { try { isDir = !!(await gitLink.stat(link, t.rpath)).isDir; } catch { /* a file */ } }
    const page = gitLink.webUrlOf(link, t.rpath, isDir);
    if (page) info.web = page;
  }
  if (failed && !info.problem) info.problem = problemOf(failed) || { code: 'other', message: failed.message };
  if (failed) info.error = failed.message;
  return info;
}

/** Where MDP keeps the knowledge checks of the graph `rel` when the graph is kept in git — read
 *  through a git link, or a file of a local working copy (a clone) —: a check is not knowledge and
 *  stays out of the repository and its history (docs/spec-knowledge-graph.md §4.3), so it goes
 *  into the `.mdp` of the nearest workspace folder outside the repository: beside the link file,
 *  or beside the clone — `<folder>/.mdp/kg-checks/<link or clone name>/<path in it>` with
 *  `.kg.json` → `.checks.json`. `res(rel)` resolves a workspace path (the caller's spaces).
 *  → {side: a workspace path, repo: what keeps it}, {refuse: why, repo} when no folder of the
 *  workspace is outside the repository (the workspace itself is in it), or null when the graph is
 *  not kept in git (its checks are kept in it, graph.metadata.checks). */
async function kgChecksPlace(rel, res) {
  const segs = String(rel || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!segs.length || !/\.kg\.json$/i.test(segs[segs.length - 1])) return null;
  let t;
  try { t = res(segs.join('/')); } catch { return null; }
  const sideOf = (place, name, inner) => {
    const leaf = inner.length ? [...inner.slice(0, -1), inner[inner.length - 1].replace(/\.kg\.json$/i, '.checks.json')] : [];
    return [...place, '.mdp', 'kg-checks', name.replace(GITLINK_RE, '').replace(/\.mdplink$/i, ''), ...leaf].join('/');
  };
  if (t.kind === 'git') {
    const i = segs.findIndex((x) => GITLINK_RE.test(x));
    if (i < 0) return null;
    let repo = 'a git repository';
    try { repo = gitLink.displayOf(await gitLinkOf(t)); } catch { /* the words without the address */ }
    return { side: sideOf(segs.slice(0, i), segs[i], segs.slice(i + 1)), repo };
  }
  if (t.kind !== 'local') return null;
  const root = await gitRepoOfTarget(t);
  if (!root) return null;
  const inside = (abs) => { const r = path.relative(root, abs); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
  // the nearest folder of the workspace (from the file up) that is not in the working copy
  for (let k = segs.length - 1; k >= 0; k--) {
    let pt;
    try { pt = res(segs.slice(0, k).join('/')); } catch { break; }
    if (!pt || pt.kind !== 'local') break;
    if (!inside(pt.abs)) return { side: sideOf(segs.slice(0, k), segs[k], segs.slice(k + 1)), repo: segs.slice(0, k + 1).join('/') };
  }
  return { refuse: 'the workspace itself is in that git working copy, so every place MDP could keep them would go into its history', repo: path.basename(root) };
}

/** A trusted host key or a secret stored: the git links' remembered problems are dropped, so
 *  the next access asks again. */
function gitCredentialsChanged() { gitLink.forgetProblems(); }

// Asset references a deck points at (relative/absolute workspace paths). Skips
// http/data/aliases (those are embedded or local, not remote files to cache).
function extractDeckRefs(text) {
  const refs = new Set();
  const add = (r) => {
    if (!r) return;
    r = r.trim().split('?')[0].split('#')[0];
    if (!r || /^(https?:|data:|mdp-file:|app-asset:|@)/i.test(r) || r.startsWith('/files/')) return;
    refs.add(r);
  };
  let m;
  const mdImg = /!\[[^\]]*\]\(\s*([^)\s]+)/g; while ((m = mdImg.exec(text))) add(m[1]);
  const htmlImg = /<img[^>]+src\s*=\s*["']([^"']+)["']/gi; while ((m = htmlImg.exec(text))) add(m[1]);
  return [...refs];
}
// Resolve a workspace-relative ref against the deck's directory (handles ./ and ../).
function joinWorkspace(dir, rel) {
  if (rel.startsWith('/')) return rel.slice(1);
  const out = [];
  for (const p of (dir + rel).split('/')) {
    if (p === '' || p === '.') continue;
    if (p === '..') out.pop(); else out.push(p);
  }
  return out.join('/');
}
// Prefetch a deck + the remote assets it references into the offline cache, so the
// deck renders offline. Reading through the VFS populates the cache as a side effect.
async function prefetchDeck(baseDir, relPath) {
  const t = resolve(baseDir, relPath);
  let text;
  try { text = (await vfsReadBuffer(t)).toString('utf-8'); }
  catch (e) { return { ok: 0, fail: 0, total: 0, error: e.message }; }
  const deckDir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/') + 1) : '';
  const refs = extractDeckRefs(text);
  let ok = 0, fail = 0;
  for (const ref of refs) {
    try {
      const rt = resolve(baseDir, joinWorkspace(deckDir, ref));
      if (rt.kind === 'ssh') await vfsReadBuffer(rt); // downloads + caches
      ok++;
    } catch { fail++; }
  }
  return { ok, fail, total: refs.length };
}

module.exports = {
  resolve, resolveLinkFile, parseLink, buildTree, buildSubTree, closeAll,
  vfsList, vfsReadText, vfsReadBuffer, vfsWrite, vfsRemove, vfsRename, vfsMkdirp,
  vfsStat, vfsExists, vfsCopy, childOf, posixJoin,
  vfsReadBufferRaw, vfsWriteRaw, vfsDeckRecords, vfsAbsorbSide,
  initLocalState, getBypassJump, setBypassJump,
  getCacheInfo, setCacheConfig, clearCache, prefetchDeck,
  GITLINK_RE, isGitPath, initGit, readOnlyReason, readOnlyReasonOf, gitRepoOf, gitRepoOfTarget,
  gitLinkInfo, gitLinkInfoOf, gitCredentialsChanged, webUrlOf, gitCommitOf, kgChecksPlace,
  gitLinkNode, buildGitTree, normalizeSegs,
};

'use strict';
// `.mdpgitrepos` — a READ-ONLY link to a branch of a git repository (docs/spec-knowledge-graph.md
// §5.1; the author, 2026-12-23). A JSON file `<name>.mdpgitrepos`; the file tree shows it as a
// folder `<name>` holding the files of the newest commit of the branch (only `path` inside the
// repository when given):
//   { "url": "git@github.com:owner/statistics.git", "branch": "main",
//     "path": "knowledge", "identityFile": "~/.ssh/id_ed25519",
//     "proxyJump": { "host": "<bastion>", "user": "<user>" } }
// url     SSH (`user@host:ns/name.git`, `ssh://user@host[:port]/path`) or HTTP(S)
// branch  the branch whose newest commit is shown (default main; `web/<uid>/main` too)
// path    a folder in the repository; only it is shown (default: the root)
// user    the SSH user when the url names none; the HTTPS user
// identityFile  the SSH key (default: ~/.ssh/id_ed25519, id_ecdsa, id_rsa — the first there)
// proxyJump  the bastion, as in a KJNAS `.mdplink`: {host, port, user, identityFile} or
//            "user@host:port"; its user and key default to the link's. The per-computer switch
//            "connect directly" (mdplink.getBypassJump) skips it, for KJNAS links and git links alike.
// web     the repository's web pages ("Open on the web"; webUrlOf): a host MDP knows
//         (github.com, gitlab.com, bitbucket.org, codeberg.org, gitea.com) needs nothing; another
//         host gets the kind of its software ("github" | "gitlab" | "gitea" | "bitbucket") or an
//         address with {repo} {branch} {path} {kind} (blob | tree) {host} filled in; false = none.
//
// A link is only READ (2026-12-24, the author asked whether MDP should commit and push, and chose
// not to make MDP a git client): it always shows what is published on its branch. To change the
// files, the person keeps a clone of the repository in the workspace — an ordinary folder for MDP
// — and commits and pushes with their own git tool; the link then shows the new commit.
//
// Secrets are never in the file: a key's passphrase and an HTTPS password (token) are kept on
// THIS computer only (app/sshTunnel.cjs, bound to the key file / to user@host:port). A secret
// found in the file is not used (`inFileSecrets` says which fields hold one). Host keys are
// pinned on first use, the bastion's too.
//
// The commits are fetched into a folder of this computer (`cacheDir`, git's loose objects — no
// `.git` in the workspace); the branch is asked about at most once a minute (when the folder is
// opened or a file in it read), at once on `refresh`. Offline (the server cannot be reached),
// the last commit fetched is shown, said so.
//
// The SHARED web server (app/webspaces.cjs: many people, one MDP; spec §5.2) holds nobody's
// keys and writes to no repository. A link to a portal the administrator names (`portal.hosts`
// — KJPortal's read API, set in the server's configuration; MDP's code names no host) is read
// through that API (`portal.api` + `/api/git/<ns>/<name>/head|tree|raw`, on the server's
// internal network) AS THE PERSON who opens it: their name goes in a header, and the portal
// checks that they may read the repository. The commit a person sees is theirs (their check,
// at most once a minute, `refresh` at once); a refusal clears it, so nothing read before is
// shown to them again. What a commit holds is kept in memory for everyone (a commit is only
// reached through one's own check). Any other link is read only as a public HTTPS repository
// (`publicOnly`): no user, key, password or bastion, never an address of a private network.
// The person is the link's `asUser` (set by mdplink from the resolved target); a portal link
// without one is not read.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const net = require('net');
const dns = require('dns');
const G = require('./gitClient.cjs');

const FRESH_MS = 60 * 1000;
const KEYS = ['id_ed25519', 'id_ecdsa', 'id_rsa'];
const SECRET_FIELDS = ['password', 'passphrase', 'token', 'secret', 'privateKeyData'];

let cacheDir = '';
let ssh = null;                   // app/sshTunnel.cjs
let bypassJump = () => false;
let onChange = null;              // (link key, info) when a check found a newer commit
const states = new Map();         // repo|branch → state
const stores = new Map();         // repo → ObjectStore
let portal = null;                // the shared server: {api, hosts: Set, header} (KJPortal's read API)
let publicOnly = false;           // the shared server: other links only as public HTTPS repositories
let isPublic = (ip) => isPublicAddress(ip);

/** cacheDir: a folder of this computer (userData); sshTunnel; getBypassJump; onChange. The
 *  shared server: portal {api, hosts, header}, publicOnly (and isPublic(ip), for tests). */
function init(opts = {}) {
  if (opts.cacheDir) cacheDir = opts.cacheDir;
  if ('ssh' in opts) ssh = opts.ssh || null;
  if (typeof opts.getBypassJump === 'function') bypassJump = opts.getBypassJump;
  if (typeof opts.onChange === 'function') onChange = opts.onChange;
  if ('portal' in opts) portal = portalCfgOf(opts.portal);
  if ('publicOnly' in opts) publicOnly = !!opts.publicOnly;
  if (typeof opts.isPublic === 'function') isPublic = opts.isPublic;
}

// ---- the link file ----------------------------------------------------------------------

function lenientJson(content, where) {
  try { return JSON.parse(content); } catch (e1) {
    // hand-written Windows paths: every backslash taken as a path separator (as .mdplink)
    try {
      const NUL = String.fromCharCode(0);
      return JSON.parse(content.split('\\\\').join(NUL).split('\\').join('\\\\').split(NUL).join('\\\\'));
    } catch { throw Object.assign(new Error(`${where}: not valid JSON (${e1.message})`), { gitProblem: { code: 'config', message: `${where}: not valid JSON (${e1.message})` } }); }
  }
}

const configError = (message) => G.gitError('config', message);

/** "user@host:port" or {host, port, user, identityFile, auth}; the link's user and key by default. */
function jumpOf(j, main) {
  if (!j) return null;
  if (typeof j === 'string') {
    const m = j.trim().match(/^(?:([^@\s]+)@)?([^@:\s]+)(?::(\d+))?$/);
    if (!m) throw configError(`proxyJump "${j}" is not "user@host:port".`);
    j = { user: m[1], host: m[2], port: m[3] };
  }
  if (typeof j !== 'object' || !j.host) throw configError('proxyJump needs a "host".');
  return {
    host: String(j.host).trim(),
    port: Number(j.port) || 22,
    user: String(j.user || j.username || main.sshUser || '').trim(),
    identityFile: String(j.identityFile || j.privateKey || main.identityFile || '').trim(),
    auth: j.auth === 'password' ? 'password' : 'key',
  };
}

/** Where the repository is: {proto: 'ssh', host, port, user, repoPath} or {proto: 'http', url,
 *  host, port, user, secure}. */
function remoteOf(url, user) {
  const u = String(url || '').trim();
  if (!u) throw configError('The link needs the repository\'s "url".');
  let m = /^(?:git\+ssh|ssh\+git|ssh):\/\/(?:([^@/]+)@)?(\[[^\]]+\]|[^/:]+)(?::(\d+))?(\/.*)$/i.exec(u);
  if (m) {
    return { proto: 'ssh', host: m[2].replace(/^\[|\]$/g, ''), port: Number(m[3]) || 22, user: decodeURIComponent(m[1] || '') || user || '', repoPath: decodeURIComponent(m[4]).replace(/^\/~/, '~') };
  }
  m = /^(https?):\/\/(?:([^@/]+)@)?(\[[^\]]+\]|[^/:]+)(?::(\d+))?(\/.*)?$/i.exec(u);
  if (m) {
    const secure = m[1].toLowerCase() === 'https';
    const cred = m[2] || '';
    const [cu, cp] = cred.split(':');
    const clean = `${m[1].toLowerCase()}://${m[3]}${m[4] ? `:${m[4]}` : ''}${m[5] || ''}`;
    return { proto: 'http', url: clean, host: m[3].replace(/^\[|\]$/g, ''), port: Number(m[4]) || (secure ? 443 : 80), user: decodeURIComponent(cu || '') || user || '', secure, inUrlPassword: cp != null && cp !== '' };
  }
  // scp-like: [user@]host:path (not a Windows drive, not a URL)
  m = /^(?:([^@\s/]+)@)?([^@\s/:]+):(?!\/\/)(.+)$/.exec(u);
  if (m && !/^[A-Za-z]$/.test(m[2])) {
    return { proto: 'ssh', host: m[2], port: 22, user: m[1] || user || '', repoPath: m[3] };
  }
  throw configError(`"${u}" is not a git URL MDP can read (SSH — git@host:ns/name.git, ssh://… — or HTTP(S)).`);
}

/** The link file's JSON → the link. */
function parseGitLink(content, where = '.mdpgitrepos') {
  const cfg = lenientJson(String(content || '').replace(/^﻿/, ''), where);
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw configError(`${where}: the link must be a JSON object.`);
  const branch = String(cfg.branch || 'main').trim().replace(/^refs\/heads\//, '');
  if (!branch || /\.\.|[\s~^:?*[\\]|^\/|\/$|\.lock$|@\{/.test(branch)) throw configError(`${where}: "${branch}" is not a branch name.`);
  const sub = String(cfg.path || '').replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (sub.includes('..')) throw configError(`${where}: "path" may not go above the repository.`);
  const remote = remoteOf(cfg.url, String(cfg.user || cfg.username || '').trim());
  const identityFile = String(cfg.identityFile || cfg.privateKey || '').trim();
  const link = {
    url: String(cfg.url).trim(),
    branch,
    path: sub.join('/'),
    remote,
    identityFile,
    auth: cfg.auth === 'password' ? 'password' : 'key',
    sshUser: remote.proto === 'ssh' ? remote.user : '',
    // the web pages: undefined = a known host's own, false = none, else a kind or an address
    web: cfg.web === false || cfg.web === '' ? false : (typeof cfg.web === 'string' ? cfg.web.trim() : undefined),
  };
  link.proxyJump = jumpOf(cfg.proxyJump || cfg.jump, { sshUser: remote.proto === 'ssh' ? remote.user : String(cfg.user || '').trim(), identityFile });
  const secrets = SECRET_FIELDS.filter((k) => cfg[k] != null && cfg[k] !== '');
  if (cfg.proxyJump && typeof cfg.proxyJump === 'object') for (const k of SECRET_FIELDS) if (cfg.proxyJump[k]) secrets.push(`proxyJump.${k}`);
  if (remote.inUrlPassword) secrets.push('url');
  link.inFileSecrets = secrets;
  return link;
}

/** What is shown for a link: host and repository, the branch. */
function displayOf(link) {
  const r = link.remote;
  const where = r.proto === 'ssh' ? `${r.host}:${r.repoPath}` : r.url.replace(/^https?:\/\//, '');
  return `${where} (${link.branch}${link.path ? `, ${link.path}` : ''})`;
}

/** The repository's name in its url without ".git" ("owner/name", "group/sub/name"), else ''. */
function repoNameOf(link) {
  const r = link.remote;
  let repo = '';
  try { repo = (r.proto === 'ssh' ? r.repoPath : new URL(r.url).pathname).replace(/^\/+/, '').replace(/^~\/*/, '').replace(/\/+$/, '').replace(/\.git$/i, ''); } catch { return ''; }
  return repo && !repo.split('/').some((s) => !s || s === '.' || s === '..') ? repo : '';
}
/** "owner/name" as the shared server's portal API names a repository, else ''. */
const portalRepoName = (link) => (/^[^/]+\/[^/]+$/.test(repoNameOf(link)) ? repoNameOf(link) : '');

// ---- the repository's web pages (any host) -----------------------------------------------------
// "Open on the web" is the page of a file or a folder of the link's branch on its host, and the
// bar's commit links to the commit's page. The hosting software MDP knows by its page layout —
// github.com, gitlab.com, bitbucket.org, codeberg.org / gitea.com by their host; a server of the
// same software elsewhere by the link's `web` naming its kind —, any other host by an address the
// link gives with {repo} {branch} {path} {kind} (blob | tree) {host}. Nothing here knows a
// particular service.
const WEB_KINDS = {
  github: { page: '{root}/{repo}/{kind}/{branch}/{path}', commit: '{root}/{repo}/commit/{sha}' },
  gitlab: { page: '{root}/{repo}/-/{kind}/{branch}/{path}', commit: '{root}/{repo}/-/commit/{sha}' },
  gitea: { page: '{root}/{repo}/src/branch/{branch}/{path}', commit: '{root}/{repo}/commit/{sha}' },
  bitbucket: { page: '{root}/{repo}/src/{branch}/{path}', commit: '{root}/{repo}/commits/{sha}' },
};
const KNOWN_HOSTS = { 'github.com': 'github', 'gitlab.com': 'gitlab', 'bitbucket.org': 'bitbucket', 'codeberg.org': 'gitea', 'gitea.com': 'gitea' };
const encSegs = (s) => String(s || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');

/** {kind} or {template} of the link's web pages, or null (none). */
function webOf(link) {
  if (link.web === false) return null;
  const host = String(link.remote.host || '').toLowerCase();
  const name = typeof link.web === 'string' ? link.web.toLowerCase() : '';
  if (name && WEB_KINDS[name]) return { kind: name };
  if (typeof link.web === 'string' && /^https?:\/\//i.test(link.web)) return { template: link.web };
  if (!link.web && KNOWN_HOSTS[host]) return { kind: KNOWN_HOSTS[host] };
  return null;
}
function fillWeb(template, link, vals) {
  const host = link.remote.host;
  const root = `https://${/:/.test(host) ? `[${host}]` : host}`;
  const out = template.replace(/\{(root|host|repo|branch|path|kind|sha)\}/g, (m, k) => {
    switch (k) {
      case 'root': return root;
      case 'host': return host;
      case 'repo': return encSegs(repoNameOf(link));
      case 'branch': return encSegs(vals.branch);
      case 'path': return encSegs(vals.path);
      case 'kind': return vals.kind || 'tree';
      case 'sha': return vals.sha || '';
      default: return m;
    }
  });
  // an empty {path} leaves a slash at the end or two in the middle
  const url = out.replace(/([^:/])\/+$/, '$1').replace(/([^:])\/{2,}/g, '$1/');
  return /^https?:\/\/[^/\s]/i.test(url) ? url : '';
}
/** The page of `rpath` (a file, or a folder: `isDir`) of the link's branch, else ''. */
function webUrlOf(link, rpath = '', isDir = !rpath) {
  const w = webOf(link);
  if (!w || !repoNameOf(link)) return '';
  const vals = { branch: link.branch, path: segsOf(link, rpath).join('/'), kind: isDir ? 'tree' : 'blob' };
  return fillWeb(w.kind ? WEB_KINDS[w.kind].page : w.template, link, vals);
}
/** A commit's page, else '' (only where MDP knows the host's software). */
function commitUrlOf(link, sha) {
  const w = webOf(link);
  if (!w || !w.kind || !repoNameOf(link) || !G.SHA_RE.test(sha || '')) return '';
  return fillWeb(WEB_KINDS[w.kind].commit, link, { sha });
}
/** The command that makes a clone of the link's branch (to change its files with a git tool). */
function cloneCommandOf(link) {
  const q = (v) => (/^[\w@%+=:,./~-]+$/.test(v) ? v : `"${String(v).replace(/["\\$`]/g, '\\$&')}"`);
  // an HTTPS address without what the file may hold before the host (never a password)
  const url = link.remote.proto === 'http' ? link.remote.url : link.url;
  return `git clone --branch ${q(link.branch)} ${q(url)}`;
}

const repoKey = (link) => {
  const r = link.remote;
  const id = r.proto === 'ssh' ? ['ssh', r.host.toLowerCase(), r.port, r.repoPath.replace(/\.git$/i, '').replace(/^\/+/, '')] : ['http', r.url.toLowerCase().replace(/\.git$/i, '').replace(/\/+$/, '')];
  return crypto.createHash('sha1').update(JSON.stringify(id)).digest('hex').slice(0, 24);
};

// ---- connections ----------------------------------------------------------------------------

function defaultKey() {
  for (const k of KEYS) {
    const p = path.join(require('os').homedir(), '.ssh', k);
    try { if (fs.statSync(p).isFile()) return `~/.ssh/${k}`; } catch { /* next */ }
  }
  return '';
}

/** The SSH settings of the git server and of its bastion (null = direct). */
function sshCfgOf(link) {
  const r = link.remote;
  if (!r.user) throw configError(`Say who signs in to ${r.host}: a user in the url (git@${r.host}:…) or "user" in the link.`);
  const keyPath = link.identityFile || (link.auth === 'key' ? defaultKey() : '');
  if (link.auth === 'key' && !keyPath) throw configError('No SSH key: set "identityFile" in the link (no ~/.ssh/id_ed25519, id_ecdsa or id_rsa was found).');
  const target = { role: 'git', host: r.host, port: r.port, user: r.user, auth: link.auth, keyPath };
  const j = link.proxyJump;
  if (!j || bypassJump()) return { target, via: null };
  const jKey = j.identityFile || keyPath || defaultKey();
  if (!j.user) throw configError(`Say who signs in to the bastion ${j.host}: "user" in proxyJump.`);
  return { target, via: { role: 'bastion', host: j.host, port: j.port, user: j.user, auth: j.auth, keyPath: jKey } };
}

function transportOf(link) {
  const r = link.remote;
  if (publicOnly) {
    // the shared server: no one's user, key, password or bastion — a public repository, or none
    if (r.proto !== 'http' || !r.secure) {
      throw G.gitError('not-public', `${portal ? `This server reads KJPortal (${[...portal.hosts].join(', ')}) as you, and other repositories only when they are public over HTTPS` : 'This server reads only repositories that are public over HTTPS'}: "${link.url}" is ${r.proto === 'ssh' ? 'an SSH address' : 'not HTTPS'}.`);
    }
    return G.httpTransport({ url: r.url, auth: null, open: publicOpen });
  }
  if (!ssh) throw configError('Git links are not available here.');
  if (r.proto === 'ssh') {
    const { target, via } = sshCfgOf(link);
    return G.sshTransport({ exec: (cmd) => ssh.exec(target, cmd, via), repoPath: r.repoPath });
  }
  let via = null;
  if (link.proxyJump && !bypassJump()) {
    const j = link.proxyJump;
    if (!j.user) throw configError(`Say who signs in to the bastion ${j.host}: "user" in proxyJump.`);
    via = { role: 'bastion', host: j.host, port: j.port, user: j.user, auth: j.auth, keyPath: j.identityFile || defaultKey() };
  }
  // a password (an access token) is kept for user@host:port; without a user in the link, "git"
  const user = r.user || 'git';
  const password = ssh.passwordFor({ host: r.host, port: r.port, user });
  return G.httpTransport({
    url: r.url,
    auth: password ? { user, password } : (r.user ? { user: r.user, password: '' } : null),
    open: via ? (h, p) => ssh.openStream(via, h, p) : null,
  });
}

// ---- what is kept on this computer ------------------------------------------------------------

function storeOf(link) {
  const k = repoKey(link);
  let s = stores.get(k);
  if (!s) {
    if (!cacheDir) throw configError('Git links are not available here (no cache folder).');
    s = new G.ObjectStore(path.join(cacheDir, k));
    stores.set(k, s);
  }
  return s;
}
const stateFile = (link) => path.join(cacheDir, repoKey(link), 'state.json');
function readStateFile(link) {
  try { const s = JSON.parse(fs.readFileSync(stateFile(link), 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; }
}
function writeStateFile(link, branch, rec) {
  try {
    const all = readStateFile(link);
    all.url = link.url;
    all.branches = { ...(all.branches || {}), [branch]: rec };
    fs.mkdirSync(path.dirname(stateFile(link)), { recursive: true });
    const tmp = `${stateFile(link)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
    fs.renameSync(tmp, stateFile(link));
  } catch { /* the cache is a convenience */ }
}

// The commit of a branch is the repository's (shared by every link to it, kept on disk); the
// CHECK — when the branch was last asked about, and what went wrong — is the route's: two links
// to one branch with another key, user or bastion connect (and fail) each in their own way.
const stateKey = (link) => `${repoKey(link)}|${link.branch}`;
function stateOf(link) {
  const k = stateKey(link);
  let s = states.get(k);
  if (!s) {
    const rec = (readStateFile(link).branches || {})[link.branch] || {};
    s = { commit: G.SHA_RE.test(rec.commit || '') ? rec.commit : null, fetchedAt: rec.fetchedAt || 0 };
    states.set(k, s);
  }
  return s;
}
function routeOf(link) {
  const r = link.remote;
  const j = link.proxyJump && !bypassJump() ? link.proxyJump : null;
  const via = j ? [j.host.toLowerCase(), j.port, j.user, j.auth, j.identityFile] : null;
  return JSON.stringify(r.proto === 'ssh' ? ['ssh', r.user, link.auth, link.identityFile, via] : ['http', r.user, via]);
}
const checks = new Map();         // repo|branch|route → {checkedAt, problem, offline, error, inflight}
function checkOf(link) {
  const k = `${stateKey(link)}|${routeOf(link)}`;
  let c = checks.get(k);
  if (!c) { c = { checkedAt: 0, problem: null, offline: false, error: null, inflight: null }; checks.set(k, c); }
  return c;
}

const OFFLINE = new Set(['connect', 'forward']);
const problemOf = (e) => (e && (e.gitProblem || e.sshProblem)) || { code: 'other', message: String((e && e.message) || e) };

/** The commit shown for the link now: {commit, checkedAt, fetchedAt, offline, problem}. The
 *  branch is asked about when this route's last check is a minute old, or `force`. Throws
 *  (with `gitProblem` / `sshProblem`) when no commit can be shown. */
async function current(link, { force = false } = {}) {
  if (isPortalLink(link)) return portalCurrent(link, force);
  const s = stateOf(link);
  const c = checkOf(link);
  const store = storeOf(link);
  const view = () => ({ ...s, checkedAt: c.checkedAt, problem: c.problem, offline: c.offline });
  if (!force && c.checkedAt && Date.now() - c.checkedAt < FRESH_MS) {
    if (c.error) throw c.error;
    if (s.commit && store.get(s.commit)) return view();
  }
  if (c.inflight) return c.inflight;
  c.inflight = (async () => {
    const before = s.commit;
    try {
      const tr = transportOf(link);
      const adv = await tr.advertise();
      const sha = adv.refs.get(`refs/heads/${link.branch}`);
      if (!sha) {
        const branches = [...adv.refs.keys()].filter((r) => r.startsWith('refs/heads/')).map((r) => r.slice(11)).sort();
        throw G.gitError('no-branch', `The repository has no branch "${link.branch}"${branches.length ? ` — its branches: ${branches.join(', ')}` : ' (it has no branches yet)'}.`, { branches });
      }
      if (!store.get(sha)) {
        const haves = [s.commit].filter(Boolean);
        await G.fetchCommit(tr, store, sha, haves);
        s.fetchedAt = Date.now();
      }
      s.commit = sha;
      Object.assign(c, { checkedAt: Date.now(), problem: null, offline: false, error: null });
      writeStateFile(link, link.branch, { commit: sha, fetchedAt: s.fetchedAt });
      if (before && before !== sha && onChange) { try { onChange(link, infoOf(link)); } catch { /* the listener's */ } }
      return view();
    } catch (e0) {
      let e = e0;
      // the shared server stores no password: a server that asks for one is not public
      if (publicOnly && problemOf(e).need === 'password') {
        e = G.gitError('not-public', `${link.remote.host} asks who you are: this server reads only repositories that are public${portal ? ' (and KJPortal\'s, as you)' : ''}.`);
      }
      const p = problemOf(e);
      // an HTTPS server that asks for a password: say for whom, so it can be stored
      if (link.remote.proto !== 'ssh' && p.need === 'password' && !p.host) {
        Object.assign(p, { role: 'git', host: link.remote.host, port: link.remote.port, user: link.remote.user || 'git' });
        if (p.code === 'auth') p.wrong = true;
      }
      Object.assign(c, { checkedAt: Date.now(), problem: p, offline: OFFLINE.has(p.code), error: null });
      // a branch that does not exist: never the commit of an earlier reading
      if (p.code !== 'no-branch' && s.commit && store.get(s.commit)) return view();
      c.error = e;
      throw e;
    } finally {
      c.inflight = null;
    }
  })();
  return c.inflight;
}

/** Forget the problems remembered (a host key was trusted, a secret stored, the route
 *  switched): the next access asks the server again. */
function forgetProblems() {
  for (const c of checks.values()) if (c.problem || c.error) { c.checkedAt = 0; c.error = null; }
  for (const s of pstates.values()) if (s.problem || s.error) { s.checkedAt = 0; s.error = null; }
}

/** Where the link's branch and commit are on the web, and how to clone it (not on the shared
 *  server: nobody clones into a space there). */
function pagesOf(link, commit) {
  const out = {};
  const web = webUrlOf(link);
  if (web) out.web = web;
  const cu = commit ? commitUrlOf(link, commit) : '';
  if (cu) out.commitUrl = cu;
  if (!publicOnly) out.clone = cloneCommandOf(link);
  return out;
}

/** What the tree and the panels show about a link: the commit, its subject and time, when it
 *  was checked, offline / the problem (of this link's route), its web pages. */
function infoOf(link) {
  if (isPortalLink(link)) return portalInfoOf(link);
  const s ={ ...stateOf(link), ...(() => { const c = checkOf(link); return { checkedAt: c.checkedAt, problem: c.problem, offline: c.offline }; })() };
  const out = { url: link.url, display: displayOf(link), branch: link.branch, path: link.path, ...pagesOf(link, s.commit) };
  if (link.inFileSecrets && link.inFileSecrets.length) out.inFileSecrets = [...link.inFileSecrets];
  // (the shared server goes through no jump host)
  if (link.proxyJump && !publicOnly) out.jump = `${link.proxyJump.user}@${link.proxyJump.host}${link.proxyJump.port === 22 ? '' : `:${link.proxyJump.port}`}`;
  if (s.commit) {
    out.commit = s.commit;
    out.short = s.commit.slice(0, 7);
    try {
      const c = storeOf(link).get(s.commit);
      if (c) { const p = G.parseCommit(c.data); out.subject = p.subject; out.time = p.time; out.author = p.author; }
    } catch { /* no store */ }
  }
  if (s.checkedAt) out.checkedAt = s.checkedAt;
  if (s.fetchedAt) out.fetchedAt = s.fetchedAt;
  if (s.offline) out.offline = true;
  if (s.problem) out.problem = { ...s.problem };
  return out;
}

// ---- reading -----------------------------------------------------------------------------

const enoent = (where) => Object.assign(new Error(`ENOENT: no such file or directory, '${where}'`), { code: 'ENOENT' });
const segsOf = (link, rpath) => [...(link.path ? link.path.split('/') : []), ...String(rpath || '').split('/').filter(Boolean)];

/** The entries of the folder `rpath` (inside the link's path): [{name, isDir}]. */
async function list(link, rpath) {
  if (isPortalLink(link)) return portalList(link, rpath);
  const s = await current(link);
  const store = storeOf(link);
  const e = G.lookup(store, s.commit, segsOf(link, rpath));
  if (!e) throw enoent(rpath || '/');
  if (e.type !== 'tree') throw Object.assign(new Error(`ENOTDIR: not a directory, '${rpath}'`), { code: 'ENOTDIR' });
  const t = store.get(e.sha);
  return G.parseTree(t.data).filter((x) => x.type === 'tree' || x.type === 'blob').map((x) => ({ name: x.name, isDir: x.type === 'tree' }));
}

/** The bytes of the file `rpath`. A link inside the repository (a symlink) is not followed. */
async function read(link, rpath) {
  if (isPortalLink(link)) return portalRead(link, rpath);
  const s = await current(link);
  const store = storeOf(link);
  const e = G.lookup(store, s.commit, segsOf(link, rpath));
  if (!e || e.type === 'commit' || e.type === 'link') throw enoent(rpath);
  if (e.type === 'tree') throw Object.assign(new Error(`EISDIR: illegal operation on a directory, '${rpath}'`), { code: 'EISDIR' });
  const b = store.get(e.sha);
  if (!b) throw enoent(rpath);
  return Buffer.from(b.data);
}

/** {isDir, size, mtime}: the time is the commit's. */
async function stat(link, rpath) {
  if (isPortalLink(link)) return portalStat(link, rpath);
  const s = await current(link);
  const store = storeOf(link);
  const e = G.lookup(store, s.commit, segsOf(link, rpath));
  if (!e || e.type === 'commit' || e.type === 'link') throw enoent(rpath || '/');
  const c = store.get(s.commit);
  const mtime = c ? G.parseCommit(c.data).time : 0;
  if (e.type === 'tree') return { isDir: true, size: 0, mtime };
  const b = store.get(e.sha);
  return { isDir: false, size: b ? b.data.length : 0, mtime };
}

// ---- the shared server: KJPortal's read API, as the person ------------------------------------

function portalCfgOf(p) {
  if (!p || !p.api) return null;
  let api;
  try {
    const u = new URL(String(p.api));
    if (!/^https?:$/.test(u.protocol)) return null;
    api = u.toString().replace(/\/+$/, '');
  } catch { return null; }
  // the hosts are the administrator's to name (MDP's code names none)
  const hosts = new Set((Array.isArray(p.hosts) ? p.hosts : []).map((h) => String(h).trim().toLowerCase()).filter(Boolean));
  if (!hosts.size) return null;
  return { api, hosts, header: String(p.header || 'X-Preferred-Username') };
}
/** Is the link read through KJPortal's read API here (the shared server, a portal host)? */
function isPortalLink(link) {
  return !!portal && !!link && !!link.remote && portal.hosts.has(String(link.remote.host).toLowerCase());
}

const PORTAL_TIMEOUT = 30 * 1000;
const PORTAL_MAX = 64 * 1024 * 1024;
const OFFLINE_GRACE_MS = 15 * 60 * 1000;   // the portal unreachable: a person's last check still shown this long
const SIGN_IN = 'Sign in to read this link: the shared server reads KJPortal as the person who opens it.';

/** One GET of the read API as the link's person: {status, body}. */
function portalGet(link, what, query) {
  const repo = portalRepoName(link);
  if (!repo) return Promise.reject(configError(`"${link.url}" does not name a repository of KJPortal as owner/name (git@${link.remote.host}:owner/name.git).`));
  if (!link.asUser) return Promise.reject(configError(SIGN_IN));
  const [ns, name] = repo.split('/');
  const u = new URL(`${portal.api}/api/git/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/${what}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, String(v));
  const lib = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.get(u, { headers: { [portal.header]: link.asUser, 'User-Agent': 'MDP' } }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > PORTAL_MAX) { req.destroy(G.gitError('too-large', 'The file is too large to read here.')); return; }
        parts.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(parts, size) }));
      res.on('error', reject);
    });
    req.setTimeout(PORTAL_TIMEOUT, () => req.destroy(G.gitError('connect', 'No answer from KJPortal (timed out).')));
    req.on('error', (e) => reject(e && e.gitProblem ? e : G.gitError('connect', `Cannot reach KJPortal: ${(e && (e.code || e.message)) || e}`)));
  });
}

/** The read API's answer (JSON, or the bytes of `raw`); its refusals as git problems. */
async function portalAsk(link, what, query) {
  const r = await portalGet(link, what, query);
  if (r.status === 200) {
    if (what === 'raw') return r.body;
    try { return JSON.parse(r.body.toString('utf8')); } catch { throw G.gitError('protocol', 'KJPortal\'s answer is not the read API\'s.'); }
  }
  let j = {};
  try { j = JSON.parse(r.body.toString('utf8')) || {}; } catch { /* not the API's answer */ }
  const said = j.error ? ` (${String(j.error)})` : '';
  switch (j.code) {
    case 'denied': throw G.gitError('denied', `KJPortal does not let ${link.asUser} read ${portalRepoName(link)}${said}.`);
    case 'no-repo': throw G.gitError('not-found', `KJPortal has no repository ${portalRepoName(link)}.`);
    case 'no-branch': {
      const branches = Array.isArray(j.branches) ? j.branches.map(String) : [];
      throw G.gitError('no-branch', `The repository has no branch "${link.branch}"${branches.length ? ` — its branches: ${branches.join(', ')}` : ' (it has no branches yet)'}.`, { branches });
    }
    case 'no-path': throw enoent(query.path || '/');
    case 'not-folder': throw Object.assign(new Error(`ENOTDIR: not a directory, '${query.path}'`), { code: 'ENOTDIR' });
    case 'no-commit': throw G.gitError('stale', 'The commit read before is not in the repository any more.');
    case 'too-large': throw G.gitError('too-large', `The file is too large to read here${said}.`);
    default: break;
  }
  if (r.status === 404) throw G.gitError('server', `KJPortal has no read API for MDP at ${portal.api} (404): update KJPortal, or check "gitPortal" in the server's configuration.`);
  throw G.gitError('server', `KJPortal answered ${r.status}${said}.`);
}

// The commit each person sees: their own check (person|repo|branch). A refusal clears it.
const pstates = new Map();
const pkeyOf = (link) => `${link.asUser || ''}|${portalRepoName(link)}|${link.branch}`;
function pstateOf(link) {
  const k = pkeyOf(link);
  let s = pstates.get(k);
  if (!s) {
    s = { commit: null, subject: '', time: 0, author: '', checkedAt: 0, okAt: 0, problem: null, offline: false, error: null, inflight: null };
    pstates.set(k, s);
    if (pstates.size > 5000) pstates.delete(pstates.keys().next().value);
  }
  return s;
}

async function portalCurrent(link, force) {
  if (!link.asUser) throw configError(SIGN_IN);
  if (!portalRepoName(link)) throw configError(`"${link.url}" does not name a repository of KJPortal as owner/name (git@${link.remote.host}:owner/name.git).`);
  const s = pstateOf(link);
  const view = () => ({ commit: s.commit, time: s.time, checkedAt: s.checkedAt, fetchedAt: 0, problem: s.problem, offline: s.offline });
  if (!force && s.checkedAt && Date.now() - s.checkedAt < FRESH_MS) {
    if (s.error) throw s.error;
    if (s.commit) return view();
  }
  if (s.inflight) return s.inflight;
  s.inflight = (async () => {
    const before = s.commit;
    try {
      const j = await portalAsk(link, 'head', { branch: link.branch });
      const sha = String(j.commit || '').toLowerCase();
      if (!G.SHA_RE.test(sha)) throw G.gitError('protocol', 'KJPortal\'s answer names no commit.');
      const now = Date.now();
      Object.assign(s, { commit: sha, subject: String(j.subject || ''), time: Number(j.time) > 0 ? Number(j.time) * 1000 : 0, author: String(j.author || ''), checkedAt: now, okAt: now, problem: null, offline: false, error: null });
      if (before && before !== sha && onChange) { try { onChange(link, infoOf(link)); } catch { /* the listener's */ } }
      return view();
    } catch (e) {
      const p = problemOf(e);
      const offline = OFFLINE.has(p.code);
      Object.assign(s, { checkedAt: Date.now(), problem: p, offline, error: null });
      // the portal out of reach for a while: the person's last check is still shown
      if (offline && s.commit && Date.now() - s.okAt < OFFLINE_GRACE_MS) return view();
      // refused (or the branch gone): nothing read before is shown to them
      Object.assign(s, { commit: null, subject: '', time: 0, author: '', error: e });
      throw e;
    } finally {
      s.inflight = null;
    }
  })();
  return s.inflight;
}

function portalInfoOf(link) {
  const s = link.asUser && portalRepoName(link) ? pstates.get(pkeyOf(link)) : null;
  const out = { url: link.url, display: displayOf(link), branch: link.branch, path: link.path, ...pagesOf(link, s && s.commit) };
  if (link.inFileSecrets && link.inFileSecrets.length) out.inFileSecrets = [...link.inFileSecrets];
  if (!s) return out;
  if (s.commit) {
    out.commit = s.commit;
    out.short = s.commit.slice(0, 7);
    if (s.subject) out.subject = s.subject;
    if (s.time) out.time = s.time;
    if (s.author) out.author = s.author;
  }
  if (s.checkedAt) out.checkedAt = s.checkedAt;
  if (s.offline) out.offline = true;
  if (s.problem) out.problem = { ...s.problem };
  return out;
}

// What a commit holds, kept for everyone (a commit is only reached through one's own check):
// folder listings by commit and path, files by their blob id. Least recently used goes first.
const pcache = new Map();         // key → {value, bytes}
let pcacheBytes = 0;
const PCACHE_MAX = 64 * 1024 * 1024;
function pget(k) {
  const e = pcache.get(k);
  if (!e) return undefined;
  pcache.delete(k);
  pcache.set(k, e);
  return e.value;
}
function pput(k, value, bytes) {
  if (bytes > PCACHE_MAX / 8) return;
  const old = pcache.get(k);
  if (old) { pcache.delete(k); pcacheBytes -= old.bytes; }
  pcache.set(k, { value, bytes });
  pcacheBytes += bytes;
  while (pcacheBytes > PCACHE_MAX && pcache.size) {
    const [k0, e0] = pcache.entries().next().value;
    pcache.delete(k0);
    pcacheBytes -= e0.bytes;
  }
}

/** A commit gone from the repository (rewritten history): the person's next access asks again. */
function staleCheck(link, e) {
  if (problemOf(e).code === 'stale') { const s = pstates.get(pkeyOf(link)); if (s) s.checkedAt = 0; }
  throw e;
}

/** The folder `segs` of the commit: [{name, type: tree|blob|link|submodule, size, sha}]. */
async function portalEntries(link, commit, segs) {
  const p = segs.join('/');
  const k = `t|${portalRepoName(link)}|${commit}|${p}`;
  let v = pget(k);
  if (v === undefined) {
    const j = await portalAsk(link, 'tree', { commit, path: p }).catch((e) => staleCheck(link, e));
    v = (Array.isArray(j.entries) ? j.entries : [])
      .map((e) => ({ name: String(e.name || ''), type: String(e.type || ''), size: Number(e.size) || 0, sha: String(e.sha || '').toLowerCase() }))
      .filter((e) => e.name && !e.name.includes('/') && e.name !== '.' && e.name !== '..');
    pput(k, v, 128 + v.reduce((n, e) => n + e.name.length * 2 + 96, 0));
  }
  return v;
}
/** The entry at `segs` (the root: a folder), null when there is none. */
async function portalEntry(link, commit, segs) {
  if (!segs.length) return { type: 'tree', size: 0 };
  try {
    return (await portalEntries(link, commit, segs.slice(0, -1))).find((e) => e.name === segs[segs.length - 1]) || null;
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    throw e;
  }
}

async function portalList(link, rpath) {
  const s = await portalCurrent(link, false);
  const es = await portalEntries(link, s.commit, segsOf(link, rpath));
  return es.filter((x) => x.type === 'tree' || x.type === 'blob').map((x) => ({ name: x.name, isDir: x.type === 'tree' }));
}

async function portalRead(link, rpath) {
  const s = await portalCurrent(link, false);
  const segs = segsOf(link, rpath);
  const e = await portalEntry(link, s.commit, segs);
  // a link inside the repository (a symlink) or a submodule is not followed
  if (!e || (e.type !== 'blob' && e.type !== 'tree')) throw enoent(rpath);
  if (e.type === 'tree') throw Object.assign(new Error(`EISDIR: illegal operation on a directory, '${rpath}'`), { code: 'EISDIR' });
  const k = `b|${portalRepoName(link)}|${e.sha}`;
  let data = pget(k);
  if (data === undefined) {
    data = await portalAsk(link, 'raw', { commit: s.commit, path: segs.join('/') }).catch((x) => staleCheck(link, x));
    if (G.SHA_RE.test(e.sha) && G.objectId('blob', data) !== e.sha) throw G.gitError('protocol', `KJPortal's answer for ${segs.join('/')} is not the file of the commit.`);
    pput(k, data, data.length);
  }
  return Buffer.from(data);
}

async function portalStat(link, rpath) {
  const s = await portalCurrent(link, false);
  const e = await portalEntry(link, s.commit, segsOf(link, rpath));
  if (!e || (e.type !== 'blob' && e.type !== 'tree')) throw enoent(rpath || '/');
  if (e.type === 'tree') return { isDir: true, size: 0, mtime: s.time };
  return { isDir: false, size: e.size, mtime: s.time };
}

// ---- the shared server: other links, public HTTPS only -------------------------------------------

// Never an address of a private network (the server's own neighbours: the portal's container,
// the database, the NAS...): loopback, private, link-local, shared, documentation, multicast.
const PRIVATE_NETS = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
  PRIVATE_NETS.addSubnet(a, n, 'ipv4');
}
for (const [a, n] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  PRIVATE_NETS.addSubnet(a, n, 'ipv6');
}
/** Is `ip` an address on the public internet? */
function isPublicAddress(ip) {
  const v = net.isIP(String(ip || ''));
  if (!v) return false;
  const mapped = v === 6 ? /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip) : null;
  if (mapped) return isPublicAddress(mapped[1]);
  return !PRIVATE_NETS.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

/** A connection to a public address of `host` (the shared server's `open` for public HTTPS). */
async function publicOpen(host, port) {
  let addrs;
  if (net.isIP(host)) addrs = [host];
  else {
    try { addrs = (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => a.address); }
    catch (e) { throw G.gitError('connect', `Cannot find ${host}: ${e.code || e.message}`); }
  }
  if (!addrs.length || addrs.some((a) => !isPublic(a))) {
    throw G.gitError('not-public', `${host} is not a public address: this server reads only repositories that are public over HTTPS${portal ? ' (and KJPortal\'s, as you)' : ''}.`);
  }
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: addrs[0], port });
    const fail = (e) => { sock.destroy(); reject(e && e.gitProblem ? e : G.gitError('connect', `Cannot reach ${host}: ${(e && (e.code || e.message)) || 'timed out'}`)); };
    sock.setTimeout(PORTAL_TIMEOUT, () => fail(null));
    sock.once('error', fail);
    sock.once('connect', () => {
      sock.setTimeout(0);
      sock.removeListener('error', fail);
      sock.on('error', () => { /* the request on top reports it */ });
      resolve(sock);
    });
  });
}

module.exports = {
  init, parseGitLink, remoteOf, displayOf, webUrlOf, commitUrlOf, cloneCommandOf, repoNameOf, repoKey, current,
  forgetProblems, infoOf, list, read, stat, problemOf, isPortalLink, isPublicAddress, FRESH_MS, SECRET_FIELDS,
};

'use strict';
// A small READ-ONLY git client — what the read-only git link (`.mdpgitrepos`, app/gitLink.cjs)
// needs and nothing more (docs/spec-knowledge-graph.md §5.1; the author, 2026-12-23: any git
// repository can be put in the workspace as a link that is only read). No git is needed on
// the computer:
//   * the "smart" protocol, version 0 (git-upload-pack): the refs a server advertises, and a
//     fetch of ONE commit at depth 1 (with the commit fetched before as a `have`, only what
//     changed comes) — over SSH (an ssh2 connection: app/sshTunnel.cjs, the same pinned host
//     keys and secrets as the bastion) or HTTP(S) (also through the bastion, TLS end to end);
//   * the pack read here: objects inflated one by one (zlib tells how many bytes each used),
//     deltas (by offset or by id) applied, every object checked by its id;
//   * the objects kept as git's loose objects in a folder of this computer (userData), so a
//     commit fetched once is read offline, and two commits can be compared later.
// Reading: a commit's tree, a tree's entries, a blob — by path from a commit.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const tls = require('tls');
const net = require('net');

const AGENT = 'mdp/1';
const SHA_RE = /^[0-9a-f]{40}$/;
const ZERO = '0'.repeat(40);
const MAX_PACK = 1024 * 1024 * 1024;   // a depth-1 pack larger than this is refused (1 GiB)
const MAX_ADVERT = 16 * 1024 * 1024;   // refs of a huge repository still fit
const HTTP_TIMEOUT = 60 * 1000;

/** An error the person can be told about (`code` stable, `message` shown as is). */
function gitError(code, message, extra) {
  const e = new Error(message);
  e.gitProblem = { code, message, ...(extra || {}) };
  return e;
}

// ---- pkt-lines -------------------------------------------------------------------------

const FLUSH = Buffer.from('0000');
function pkt(text) {
  const body = Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8');
  const len = body.length + 4;
  if (len > 65520) throw new Error('pkt-line too long');
  return Buffer.concat([Buffer.from(len.toString(16).padStart(4, '0')), body]);
}

/** pkt-lines read from a stream (SSH) or a whole body (HTTP): `read()` → {kind: 'data', data}
 *  | {kind: 'flush'} | {kind: 'delim'} | {kind: 'end'}; `rest()` → every byte left (a pack
 *  sent without side-band). Chunks are kept in a list (no copying per chunk). */
class PktReader {
  constructor() { this.chunks = []; this.size = 0; this.ended = false; this.error = null; this.waiters = []; }
  push(chunk) { if (chunk && chunk.length) { this.chunks.push(chunk); this.size += chunk.length; this.wake(); } }
  end() { this.ended = true; this.wake(); }
  fail(e) { if (!this.error) this.error = e; this.wake(); }
  wake() { const w = this.waiters; this.waiters = []; for (const f of w) f(); }
  wait() { return new Promise((r) => this.waiters.push(r)); }
  take(n) {
    const out = Buffer.allocUnsafe(n);
    let o = 0;
    while (o < n) {
      const c = this.chunks[0];
      const k = Math.min(c.length, n - o);
      c.copy(out, o, 0, k);
      o += k;
      if (k === c.length) this.chunks.shift(); else this.chunks[0] = c.subarray(k);
    }
    this.size -= n;
    return out;
  }
  peek(n) {
    if (this.chunks[0] && this.chunks[0].length >= n) return this.chunks[0].subarray(0, n);
    const b = this.take(n);
    this.chunks.unshift(b);
    this.size += n;
    return b;
  }
  async read() {
    for (;;) {
      if (this.error) throw this.error;
      if (this.size >= 4) {
        const head = this.peek(4).toString('ascii');
        if (!/^[0-9a-f]{4}$/i.test(head)) throw gitError('protocol', `The server did not speak git (it sent "${head.replace(/[^\x20-\x7e]/g, '?')}…").`);
        const len = parseInt(head, 16);
        if (len === 0) { this.take(4); return { kind: 'flush' }; }
        if (len === 1) { this.take(4); return { kind: 'delim' }; }
        if (len === 2) { this.take(4); return { kind: 'end' }; }
        if (len < 4) throw gitError('protocol', 'The server sent a broken pkt-line.');
        if (this.size >= len) { this.take(4); return { kind: 'data', data: this.take(len - 4) }; }
      }
      if (this.ended) {
        if (this.size) throw gitError('protocol', 'The server\'s answer was cut off.');
        return { kind: 'end' };
      }
      await this.wait();
    }
  }
  async rest() {
    while (!this.ended) { if (this.error) throw this.error; await this.wait(); }
    if (this.error) throw this.error;
    return this.take(this.size);
  }
}

/** A server's own error line (`ERR …`) → an error. */
function checkErr(data) {
  const s = data.toString('utf8');
  if (s.startsWith('ERR ')) throw gitError('server', `The git server says: ${s.slice(4).trim()}`);
  return s;
}

// ---- the refs a server advertises (protocol v0) -----------------------------------------

/** The advertisement up to its flush → {refs: Map name → sha, caps: Set, symrefs: {HEAD: …}}. */
async function readAdvertisement(reader) {
  const refs = new Map();
  const caps = new Set();
  const symrefs = {};
  let first = true;
  let bytes = 0;
  for (;;) {
    const p = await reader.read();
    if (p.kind === 'flush' || p.kind === 'end') break;
    if (p.kind !== 'data') continue;
    bytes += p.data.length;
    if (bytes > MAX_ADVERT) throw gitError('protocol', 'The server advertised too many refs.');
    let line = checkErr(p.data).replace(/\n$/, '');
    if (first && /^version \d/.test(line)) continue;      // "version 1" before the refs
    if (first) {
      const z = line.indexOf('\0');
      if (z >= 0) {
        for (const c of line.slice(z + 1).split(' ').filter(Boolean)) {
          caps.add(c.replace(/=.*$/, ''));
          const m = /^symref=([^:]+):(.+)$/.exec(c);
          if (m) symrefs[m[1]] = m[2];
        }
        line = line.slice(0, z);
      }
      first = false;
    }
    const sp = line.indexOf(' ');
    const sha = line.slice(0, sp);
    const name = line.slice(sp + 1);
    if (sha === 'shallow' || !SHA_RE.test(sha) || name === 'capabilities^{}') continue;
    refs.set(name, sha);
  }
  return { refs, caps, symrefs };
}

/** The request for ONE commit: at depth 1 (when the server can), with the commits we already
 *  have as `have` (and as our shallow boundary), so only what changed is sent.
 *  `thin-pack`: a delta may then name a base we have instead of one in the pack — readPack takes
 *  those from the store. dulwich's upload-pack (KJPortal's git over SSH) refuses a client that
 *  does not say it ("Client does not support required capability b'thin-pack'"), as it does
 *  for side-band-64k and ofs-delta; git's own clients always say it. */
function fetchRequest(want, caps, haves = []) {
  const use = ['side-band-64k', 'thin-pack', 'ofs-delta', 'shallow', 'no-progress', 'agent'].filter((c) => caps.has(c) || (c === 'side-band-64k' && caps.has('side-band')));
  const words = use.map((c) => (c === 'agent' ? `agent=${AGENT}` : c === 'side-band-64k' && !caps.has('side-band-64k') ? 'side-band' : c));
  const deepen = caps.has('shallow');
  const parts = [pkt(`want ${want}${words.length ? ` ${words.join(' ')}` : ''}\n`)];
  if (deepen) {
    for (const h of haves) parts.push(pkt(`shallow ${h}\n`));
    parts.push(pkt('deepen 1\n'));
  }
  parts.push(FLUSH);
  for (const h of haves) parts.push(pkt(`have ${h}\n`));
  parts.push(pkt('done\n'));
  return { body: Buffer.concat(parts), deepen, sideband: use.includes('side-band-64k') };
}

/** The server's answer to a fetch (upload-pack, v0, no multi_ack): with `deepen 1` the shallow
 *  lines and a flush, then ONE line — `ACK <sha>` (a commit we have is common) or `NAK` —, then
 *  the pack (in side-band pkt-lines, or raw). */
async function readFetchResponse(reader, { deepen, sideband }) {
  let ackRead = false;
  if (deepen) {
    for (;;) {
      const p = await reader.read();
      if (p.kind === 'flush') break;
      if (p.kind === 'end') throw gitError('protocol', 'The server ended before sending anything.');
      if (p.kind !== 'data') continue;
      const s = checkErr(p.data);
      if (/^(shallow|unshallow) [0-9a-f]{40}/.test(s)) continue;
      if (/^(NAK|ACK )/.test(s)) { ackRead = true; break; }   // a server that sent no shallow section
      throw gitError('protocol', `Unexpected line from the server: ${s.trim().slice(0, 80)}`);
    }
  }
  if (!ackRead) {
    const p = await reader.read();
    if (p.kind !== 'data') throw gitError('protocol', 'The server ended before the pack.');
    const s = checkErr(p.data);
    if (!/^(NAK|ACK )/.test(s)) throw gitError('protocol', `Unexpected line from the server: ${s.trim().slice(0, 80)}`);
  }
  if (!sideband) {
    const pack = await reader.rest();
    if (pack.length > MAX_PACK) throw gitError('too-large', 'The repository is too large to read here.');
    return pack;
  }
  const parts = [];
  let size = 0;
  for (;;) {
    const p = await reader.read();
    if (p.kind === 'flush' || p.kind === 'end') break;
    if (p.kind !== 'data' || !p.data.length) continue;
    const band = p.data[0];
    if (band === 1) {
      parts.push(p.data.subarray(1));
      size += p.data.length - 1;
      if (size > MAX_PACK) throw gitError('too-large', 'The repository is too large to read here.');
    } else if (band === 3) {
      throw gitError('server', `The git server says: ${p.data.subarray(1).toString('utf8').trim()}`);
    } else if (band !== 2) {
      checkErr(p.data);
    }
  }
  return Buffer.concat(parts, size);
}

// ---- packs -----------------------------------------------------------------------------

const TYPES = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' };

/** A delta applied to its base (git's delta format: sizes, then copy / insert). */
function applyDelta(base, delta) {
  let p = 0;
  const varint = () => {
    let r = 0;
    let s = 0;
    let c;
    do { c = delta[p++]; r += (c & 0x7f) * 2 ** s; s += 7; } while (c & 0x80);
    return r;
  };
  const src = varint();
  if (src !== base.length) throw gitError('pack', 'A delta does not fit its base.');
  const size = varint();
  const out = Buffer.allocUnsafe(size);
  let o = 0;
  while (p < delta.length) {
    const op = delta[p++];
    if (op & 0x80) {
      let off = 0;
      let n = 0;
      if (op & 0x01) off += delta[p++];
      if (op & 0x02) off += delta[p++] * 0x100;
      if (op & 0x04) off += delta[p++] * 0x10000;
      if (op & 0x08) off += delta[p++] * 0x1000000;
      if (op & 0x10) n += delta[p++];
      if (op & 0x20) n += delta[p++] * 0x100;
      if (op & 0x40) n += delta[p++] * 0x10000;
      if (n === 0) n = 0x10000;
      if (off + n > base.length || o + n > size) throw gitError('pack', 'A delta copies outside its base.');
      base.copy(out, o, off, off + n);
      o += n;
    } else if (op) {
      if (o + op > size || p + op > delta.length) throw gitError('pack', 'A delta inserts too much.');
      delta.copy(out, o, p, p + op);
      p += op;
      o += op;
    } else {
      throw gitError('pack', 'A delta has an unknown instruction.');
    }
  }
  if (o !== size) throw gitError('pack', 'A delta gave the wrong size.');
  return out;
}

const objectId = (type, data) => crypto.createHash('sha1').update(`${type} ${data.length}\0`).update(data).digest('hex');

/** A pack read whole → Map sha → {type, data}. `baseOf(sha)` gives an object we already have
 *  (a delta against it, in a thin pack). */
function readPack(buf, baseOf = () => null) {
  if (buf.length < 32 || buf.toString('ascii', 0, 4) !== 'PACK') throw gitError('pack', 'The server sent no pack.');
  const version = buf.readUInt32BE(4);
  if (version !== 2 && version !== 3) throw gitError('pack', `Unknown pack version ${version}.`);
  const count = buf.readUInt32BE(8);
  let pos = 12;
  const entries = [];
  for (let i = 0; i < count; i++) {
    const offset = pos;
    let c = buf[pos++];
    const type = (c >> 4) & 7;
    let size = c & 15;
    let shift = 4;
    while (c & 0x80) { c = buf[pos++]; size += (c & 0x7f) * 2 ** shift; shift += 7; }
    let baseOffset = null;
    let baseSha = null;
    if (type === 6) {
      c = buf[pos++];
      let ofs = c & 0x7f;
      while (c & 0x80) { c = buf[pos++]; ofs = (ofs + 1) * 128 + (c & 0x7f); }
      baseOffset = offset - ofs;
    } else if (type === 7) {
      baseSha = buf.toString('hex', pos, pos + 20);
      pos += 20;
    } else if (!TYPES[type]) {
      throw gitError('pack', `Unknown object type ${type} in the pack.`);
    }
    let r;
    try { r = zlib.inflateSync(buf.subarray(pos), { info: true }); } catch (e) { throw gitError('pack', `An object of the pack cannot be read (${e.message}).`); }
    if (r.buffer.length !== size) throw gitError('pack', 'An object of the pack has the wrong size.');
    pos += r.engine.bytesWritten;
    entries.push({ offset, type, data: r.buffer, baseOffset, baseSha });
  }
  const sum = crypto.createHash('sha1').update(buf.subarray(0, pos)).digest('hex');
  if (buf.toString('hex', pos, pos + 20) !== sum) throw gitError('pack', 'The pack\'s checksum does not match.');

  const byOffset = new Map(entries.map((e) => [e.offset, e]));
  const out = new Map();
  const at = new Map();          // offset → {type, data}
  const resolve = (e, depth = 0) => {
    if (at.has(e.offset)) return at.get(e.offset);
    if (depth > 10000) throw gitError('pack', 'A delta chain is too long.');
    let r = null;
    if (TYPES[e.type]) {
      r = { type: TYPES[e.type], data: e.data };
    } else if (e.type === 6) {
      const b = byOffset.get(e.baseOffset);
      if (!b) throw gitError('pack', 'A delta\'s base is not in the pack.');
      const base = resolve(b, depth + 1);
      if (!base) return null;
      r = { type: base.type, data: applyDelta(base.data, e.data) };
    } else {
      const base = out.get(e.baseSha) || baseOf(e.baseSha);
      if (!base) return null;        // its base comes later in the pack
      r = { type: base.type, data: applyDelta(base.data, e.data) };
    }
    at.set(e.offset, r);
    out.set(objectId(r.type, r.data), r);
    return r;
  };
  let left = entries;
  while (left.length) {
    const next = left.filter((e) => !resolve(e));
    if (next.length === left.length) throw gitError('pack', 'A delta\'s base is missing from the pack.');
    left = next;
  }
  return out;
}

// ---- the objects kept on this computer ----------------------------------------------------

/** git's loose objects in `dir/objects` (zlib of "type size\0data"), and a small memory. */
class ObjectStore {
  constructor(dir) { this.dir = dir; this.mem = new Map(); }
  file(sha) { return path.join(this.dir, 'objects', sha.slice(0, 2), sha.slice(2)); }
  has(sha) { return this.mem.has(sha) || fs.existsSync(this.file(sha)); }
  remember(sha, obj) {
    if (obj.data.length > 256 * 1024) return obj;
    this.mem.set(sha, obj);
    if (this.mem.size > 4000) this.mem.delete(this.mem.keys().next().value);
    return obj;
  }
  /** {type, data} or null. */
  get(sha) {
    if (!SHA_RE.test(String(sha || ''))) return null;
    const m = this.mem.get(sha);
    if (m) return m;
    let raw;
    try { raw = zlib.inflateSync(fs.readFileSync(this.file(sha))); } catch { return null; }
    const z = raw.indexOf(0);
    const [type] = raw.toString('ascii', 0, z).split(' ');
    return this.remember(sha, { type, data: raw.subarray(z + 1) });
  }
  /** Every object written (the ones already here skipped); `objects` = Map sha → {type, data}. */
  async putAll(objects) {
    const list = [...objects].filter(([sha]) => !fs.existsSync(this.file(sha)));
    let i = 0;
    const worker = async () => {
      while (i < list.length) {
        const [sha, o] = list[i++];
        const f = this.file(sha);
        await fsp.mkdir(path.dirname(f), { recursive: true });
        const tmp = `${f}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmp, zlib.deflateSync(Buffer.concat([Buffer.from(`${o.type} ${o.data.length}\0`), o.data])));
        await fsp.rename(tmp, f).catch(async (e) => { await fsp.rm(tmp, { force: true }); if (!fs.existsSync(f)) throw e; });
      }
    };
    await Promise.all(Array.from({ length: Math.min(16, list.length) }, worker));
    return list.length;
  }
}

/** A commit's fields: tree, parents, the committer's time (ms), its message's first line. */
function parseCommit(data) {
  const text = data.toString('utf8');
  const head = text.split('\n\n')[0];
  const tree = (/^tree ([0-9a-f]{40})$/m.exec(head) || [])[1] || null;
  const parents = [...head.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((m) => m[1]);
  const t = /^committer .* (\d+) [+-]\d{4}$/m.exec(head);
  const author = /^author (.*) <[^>]*> \d+ [+-]\d{4}$/m.exec(head);
  const body = text.slice(head.length + 2);
  return { tree, parents, time: t ? Number(t[1]) * 1000 : 0, author: author ? author[1] : '', subject: body.split('\n')[0] || '' };
}

/** A tree's entries: {name, mode, sha, type: 'tree' | 'blob' | 'link' | 'commit'}. */
function parseTree(data) {
  const out = [];
  let p = 0;
  while (p < data.length) {
    const sp = data.indexOf(0x20, p);
    const z = data.indexOf(0, sp);
    const mode = data.toString('ascii', p, sp);
    const name = data.toString('utf8', sp + 1, z);
    const sha = data.toString('hex', z + 1, z + 21);
    p = z + 21;
    const type = mode === '40000' || mode === '040000' ? 'tree' : mode === '160000' ? 'commit' : mode === '120000' ? 'link' : 'blob';
    out.push({ name, mode, sha, type });
  }
  return out;
}

/** What `segs` names in `commit`: {type: 'tree' | 'blob' | …, sha, mode, size?} or null. */
function lookup(store, commitSha, segs) {
  const c = store.get(commitSha);
  if (!c || c.type !== 'commit') return null;
  let cur = { type: 'tree', sha: parseCommit(c.data).tree, mode: '40000' };
  for (const s of segs) {
    if (cur.type !== 'tree') return null;
    const t = store.get(cur.sha);
    if (!t || t.type !== 'tree') return null;
    const e = parseTree(t.data).find((x) => x.name === s);
    if (!e) return null;
    cur = e;
  }
  return cur;
}

// ---- transports -------------------------------------------------------------------------

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** What a server wrote on stderr, in a few words: of a Python traceback only its last line (the
 *  exception), and Python's noise at exit ("Exception ignored in: …" with its traceback) left
 *  out — a dulwich server that failed printed its real reason first and then such noise (an
 *  unclosed pack warned about while Python shut down), and the last lines shown were only that. */
function serverWords(stderr) {
  const ls = String(stderr).replace(/\r\n?/g, '\n').split('\n');
  const TB = /^Traceback \(most recent call last\):/;
  const out = [];
  for (let i = 0; i < ls.length; i++) {
    const ignored = /^Exception ignored /.test(ls[i]);
    if (!ignored && !TB.test(ls[i])) {
      if (ls[i].trim()) out.push(ls[i].trim());
      continue;
    }
    let j = ignored ? i + 1 : i;
    if (j < ls.length && TB.test(ls[j])) {
      j += 1;
      while (j < ls.length && /^\s/.test(ls[j])) j += 1;   // the frames (and their ^^^ marks)
    }
    if (!ignored && j < ls.length && ls[j].trim()) out.push(ls[j].trim());
    i = j;
  }
  const words = out.slice(-3).join(' ');
  return words || String(stderr).trim().split('\n').slice(-3).join(' ');
}

/** git over an SSH connection: `exec` = (command) → Promise<channel>. One channel per call:
 *  `advertise()` reads the refs and says goodbye (a flush); `fetch(want, haves)` reads them
 *  again and asks for the commit. */
function sshTransport({ exec, repoPath }) {
  const said = (stderr) => gitError('server', `The git server says: ${serverWords(stderr)}`);
  const run = async () => {
    const ch = await exec(`git-upload-pack ${shellQuote(repoPath)}`);
    const reader = new PktReader();
    let stderr = '';
    let code = null;
    ch.on('data', (d) => reader.push(d));
    if (ch.stderr) ch.stderr.on('data', (d) => { if (stderr.length < 4000) stderr += d.toString('utf8'); });
    ch.on('exit', (c) => { code = c; });
    ch.on('close', () => {
      // a server that refused (no such repository, no access) says why on stderr and exits
      if (code && stderr.trim()) reader.fail(said(stderr));
      reader.end();
    });
    ch.on('error', (e) => reader.fail(e));
    let adv;
    try {
      adv = await readAdvertisement(reader);
    } catch (e) {
      if (stderr.trim() && (!e.gitProblem || e.gitProblem.code === 'protocol')) throw said(stderr);
      throw e;
    }
    if (!adv.refs.size && !adv.caps.size && stderr.trim()) throw said(stderr);
    return { ch, reader, adv };
  };
  return {
    kind: 'ssh',
    async advertise() {
      const { ch, adv } = await run();
      try { ch.end(FLUSH); } catch { /* closed */ }
      return adv;
    },
    async fetch(want, haves) {
      const { ch, reader, adv } = await run();
      const req = fetchRequest(want, adv.caps, haves);
      ch.write(req.body);
      try {
        return await readFetchResponse(reader, req);
      } finally {
        try { ch.end(); } catch { /* closed */ }
      }
    },
  };
}

/** A socket through the bastion's stream (TLS end to end for https) — as app/ttsRelay.cjs. */
function tunnelSocket(stream, u, host) {
  if (u.protocol === 'https:') {
    const sock = tls.connect({ socket: stream, ...(net.isIP(host) ? { host } : { servername: host }), ALPNProtocols: ['http/1.1'] });
    const resume = () => { if (stream.isPaused()) stream.resume(); };
    sock.once('end', resume).once('close', resume);
    return sock;
  }
  const self = () => stream;
  return Object.assign(stream, { setKeepAlive: self, setNoDelay: self, setTimeout: self, ref: self, unref: self, destroySoon: () => stream.destroy() });
}

/** One HTTP(S) request, the body collected (≤ max). `open(host, port)` = a stream through the
 *  bastion, or null to connect directly. */
function httpRequest(urlStr, { method = 'GET', headers = {}, body = null, open = null, max = MAX_PACK } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch { reject(gitError('config', `Not a URL: ${urlStr}`)); return; }
    const lib = u.protocol === 'https:' ? https : http;
    const send = (socket, channel) => {
      const r = lib.request(u, { method, headers: { ...headers, ...(body ? { 'Content-Length': body.length } : {}) }, ...(socket ? { createConnection: () => socket } : {}) }, (res) => {
        const parts = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > max) { r.destroy(gitError('too-large', 'The repository is too large to read here.')); return; }
          parts.push(c);
        });
        res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(parts, size) }));
        res.on('error', reject);
      });
      r.setTimeout(HTTP_TIMEOUT, () => r.destroy(gitError('connect', `No answer from ${u.host} (timed out).`)));
      r.on('error', (e) => reject(e.gitProblem || e.sshProblem ? e : gitError('connect', `Cannot reach ${u.host}: ${e.code || e.message}`)));
      r.on('close', () => { if (channel) { try { channel.destroy(); } catch { /* closed */ } } });
      if (body) r.write(body);
      r.end();
    };
    if (!open) { send(null, null); return; }
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    open(host, port).then((ch) => send(tunnelSocket(ch, u, host), ch), reject);
  });
}

/** git over HTTP(S), the smart protocol (`info/refs`, then a POST to `git-upload-pack`).
 *  `auth` = {user, password} or null; `open` = the bastion's stream, or null. Redirects are
 *  followed (≤ 5; the credentials only to the same host). */
function httpTransport({ url, auth = null, open = null }) {
  let base = String(url).replace(/\/+$/, '');
  const authHeader = (u) => (auth && auth.password && new URL(u).host === new URL(url).host
    ? { Authorization: `Basic ${Buffer.from(`${auth.user || ''}:${auth.password}`).toString('base64')}` } : {});
  const ask = async (target, opts) => {
    let u = target;
    for (let hop = 0; hop < 6; hop++) {
      const r = await httpRequest(u, { ...opts, headers: { 'User-Agent': `git/${AGENT}`, ...authHeader(u), ...(opts.headers || {}) }, open });
      if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
        const next = new URL(r.headers.location, u).toString();
        if (opts.method === 'GET' && /\/info\/refs\?service=git-upload-pack$/.test(next)) base = next.replace(/\/info\/refs\?service=git-upload-pack$/, '');
        u = next;
        continue;
      }
      if (r.status === 401 || r.status === 403) {
        throw gitError(auth && auth.password ? 'auth' : 'no-secret',
          auth && auth.password ? `${new URL(url).host} did not accept the password (token) for ${auth.user || '(no user)'}.` : `${new URL(url).host} asks who you are: enter the password (or token) for this repository.`,
          { need: 'password', status: r.status });
      }
      if (r.status === 404) throw gitError('not-found', `No repository at ${new URL(url).host}${new URL(url).pathname} (404).`);
      if (r.status < 200 || r.status >= 300) throw gitError('server', `${new URL(url).host} answered ${r.status}.`);
      return r;
    }
    throw gitError('server', 'Too many redirects.');
  };
  let lastAdv = null;
  return {
    kind: 'http',
    async advertise() {
      lastAdv = await this.readRefs();
      return lastAdv;
    },
    async readRefs() {
      const r = await ask(`${base}/info/refs?service=git-upload-pack`, { method: 'GET', max: MAX_ADVERT });
      const ct = String(r.headers['content-type'] || '');
      if (!/application\/x-git-upload-pack-advertisement/.test(ct)) {
        throw gitError('protocol', `${new URL(url).host} is not a git server that MDP can read (no smart HTTP).`);
      }
      const reader = new PktReader();
      reader.push(r.body);
      reader.end();
      const first = await reader.read();
      if (first.kind !== 'data' || !/^# service=git-upload-pack/.test(first.data.toString('utf8'))) throw gitError('protocol', 'The server\'s answer is not git\'s.');
      const f = await reader.read();
      if (f.kind !== 'flush') throw gitError('protocol', 'The server\'s answer is not git\'s.');
      return readAdvertisement(reader);
    },
    async fetch(want, haves) {
      const adv = lastAdv || await this.advertise();
      const req = fetchRequest(want, adv.caps, haves);
      const r = await ask(`${base}/git-upload-pack`, {
        method: 'POST', body: req.body,
        headers: { 'Content-Type': 'application/x-git-upload-pack-request', Accept: 'application/x-git-upload-pack-result' },
      });
      const reader = new PktReader();
      reader.push(r.body);
      reader.end();
      return readFetchResponse(reader, req);
    },
  };
}

// ---- fetching a commit ------------------------------------------------------------------

/** The commit `want` and everything it needs put into `store` (a depth-1 fetch; `haves` =
 *  commits already here, so only what changed comes). Returns {objects: count written}. */
async function fetchCommit(transport, store, want, haves = []) {
  const usable = haves.filter((h) => h !== want && store.get(h) && store.get(h).type === 'commit');
  let pack = await transport.fetch(want, usable.slice(0, 8));
  let objects;
  try {
    objects = readPack(pack, (sha) => store.get(sha));
  } catch (e) {
    // a thin pack whose delta names a base this computer no longer has: ask again for the whole commit
    if (!usable.length || !e.gitProblem || e.gitProblem.code !== 'pack') throw e;
    pack = await transport.fetch(want, []);
    objects = readPack(pack, (sha) => store.get(sha));
  }
  const written = await store.putAll(objects);
  const c = store.get(want);
  if (!c || c.type !== 'commit') throw gitError('pack', 'The server did not send the commit asked for.');
  // every tree and blob of the commit must be here now
  const missing = [];
  const walk = (treeSha, depth) => {
    if (depth > 64 || missing.length) return;
    const t = store.get(treeSha);
    if (!t || t.type !== 'tree') { missing.push(treeSha); return; }
    for (const e of parseTree(t.data)) {
      if (e.type === 'tree') walk(e.sha, depth + 1);
      else if (e.type === 'blob' || e.type === 'link') { if (!store.has(e.sha)) missing.push(e.sha); }
    }
  };
  walk(parseCommit(c.data).tree, 0);
  if (missing.length) throw gitError('pack', `The server's pack lacks objects of the commit (${missing[0].slice(0, 8)}…).`);
  return { objects: written };
}

module.exports = {
  AGENT, ZERO, SHA_RE, gitError, pkt, FLUSH, PktReader, readAdvertisement, fetchRequest, readFetchResponse,
  applyDelta, readPack, objectId, ObjectStore, parseCommit, parseTree, lookup,
  sshTransport, httpTransport, httpRequest, tunnelSocket, fetchCommit, shellQuote, serverWords,
};

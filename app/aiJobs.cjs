'use strict';
// AI jobs: work for an AI — a check, a story to build, an icon to draw — queued by the
// person (a click, after a confirmation) or started by an AI itself, and done by
// whoever picks it up: MDP's own `claude -p` runner (desktop: app/aiRunner.cjs) or any
// AI client through MCP (get_ai_jobs → start_ai_job → … update_ai_job … →
// finish_ai_job). The procedure for each kind is MDP's (app/aiJobKinds.cjs); what is
// good is the folder's skills' (the procedure tells the AI to read them).
//
// One store per process (the desktop's main process — where the MCP bridge runs — or
// the shared web server), a queue per workspace: the bridge's workspace key (the
// desktop: the workspace folder; a shared server: the user). The desktop keeps it in
// userData (`file`), so a queued job waits across a restart; a web server keeps it in
// memory.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled'];
const ENDED = new Set(['done', 'failed', 'cancelled']);
const MAX_LOG = 400;          // log lines kept per job
const KEEP_ENDED = 80;        // ended jobs kept per workspace (the newest)
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// The TRANSCRIPT (what the AI wrote, its thinking, its tool calls, the person's
// messages, the pictures it looked at) is kept apart from the job: a line per entry in
// `<transcriptDir>/<id>.jsonl` (in memory when the store has no folder), pictures beside
// it as `<id>-<n>.<ext>`; gone with the job.
const ENTRY_MAX = 20000;              // characters of one entry's text
const TRANSCRIPT_MAX = 3 * 1024 * 1024; // bytes of one job's transcript
const IMAGES_MAX = 40;
const IMAGE_MAX = 2 * 1024 * 1024;
const IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

const now = () => new Date().toISOString();
const newId = () => `j${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const safeId = (id) => /^j[0-9a-z]+$/.test(String(id || ''));
const clip = (s, n) => { const t = String(s == null ? '' : s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** A job's own run settings: the model (an alias or a full name) and the effort. */
function cleanOptions(o) {
  if (!o || typeof o !== 'object') return null;
  const out = {};
  const model = String(o.model || '').trim();
  if (model && /^[A-Za-z0-9._:[\]-]{1,80}$/.test(model)) out.model = model;
  if (EFFORTS.includes(o.effort)) out.effort = o.effort;
  return Object.keys(out).length ? out : null;
}

function createJobStore({ file = null, transcriptDir = null } = {}) {
  const events = new EventEmitter();
  events.setMaxListeners(50);
  let spaces = {};
  let saveTimer = null;
  const memory = new Map();   // id → {entries, images} when there is no transcriptDir
  const tFile = (id) => path.join(transcriptDir, `${id}.jsonl`);
  function dropTranscript(id) {
    memory.delete(id);
    if (!transcriptDir || !safeId(id)) return;
    try { fs.rmSync(tFile(id), { force: true }); } catch { /* gone */ }
    try {
      for (const f of fs.readdirSync(transcriptDir)) if (f.startsWith(`${id}-`)) fs.rmSync(path.join(transcriptDir, f), { force: true });
    } catch { /* no folder */ }
  }

  if (file) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      spaces = raw && typeof raw.spaces === 'object' && raw.spaces ? raw.spaces : {};
      // a job MDP's own runner had running when MDP stopped did not finish: the child
      // went with it (an AI client's may still finish it — that one stays running)
      for (const list of Object.values(spaces)) {
        for (const j of list) {
          if (j.status === 'running' && j.runner === 'claude-p') {
            j.status = 'failed';
            j.error = 'MDP was closed while claude -p ran it.';
            j.endedAt = now();
          }
          delete j.awaiting;
          delete j.pid;
        }
      }
    } catch { spaces = {}; }
  }

  function save() {
    if (!file) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, spaces }, null, 1));
        fs.renameSync(tmp, file);
      } catch (e) { console.error('[MDP] could not save the AI jobs:', e.message); }
    }, 300);
  }
  const listOf = (key) => {
    const k = String(key || 'local');
    if (!spaces[k]) spaces[k] = [];
    return spaces[k];
  };
  const changed = (key, job, what) => { save(); events.emit('change', { key: String(key || 'local'), id: job ? job.id : null, what }); };
  function trim(list) {
    const ended = list.filter((j) => ENDED.has(j.status));
    if (ended.length <= KEEP_ENDED) return;
    const drop = new Set(ended.sort((a, b) => String(b.endedAt || b.createdAt).localeCompare(String(a.endedAt || a.createdAt))).slice(KEEP_ENDED).map((j) => j.id));
    for (let i = list.length - 1; i >= 0; i--) if (drop.has(list[i].id)) { dropTranscript(list[i].id); list.splice(i, 1); }
  }
  const find = (key, id) => {
    const j = listOf(key).find((x) => x.id === id);
    if (!j) throw Object.assign(new Error(`No AI job "${id}" (get_ai_jobs lists them).`), { status: 404 });
    return j;
  };

  const store = {
    events,
    STATUSES,
    list(key, { status, deck } = {}) {
      const wanted = status ? new Set([].concat(status)) : null;
      return listOf(key)
        .filter((j) => (!wanted || wanted.has(j.status)) && (!deck || j.deck === deck))
        .slice()
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },
    get: (key, id) => find(key, id),
    /** A new job: `{kind, deck?, params?, title, startedBy: 'user'|'ai', lang?}`. */
    create(key, spec) {
      const job = {
        id: newId(),
        kind: String(spec.kind),
        title: clip(spec.title || spec.kind, 160),
        deck: spec.deck || null,
        params: spec.params && typeof spec.params === 'object' ? spec.params : {},
        status: 'queued',
        startedBy: spec.startedBy === 'ai' ? 'ai' : 'user',
        runner: null,
        createdAt: now(),
        log: [],
        ...(spec.lang ? { lang: spec.lang } : {}),
        ...(cleanOptions(spec.options) ? { options: cleanOptions(spec.options) } : {}),
      };
      const list = listOf(key);
      list.push(job);
      trim(list);
      changed(key, job, 'create');
      return job;
    },
    /** queued → running, by `runner` ('claude-p' | 'mcp-client'). A job already running
     *  for the same runner is handed back (a retry of the same call). */
    claim(key, id, runner) {
      const j = find(key, id);
      if (j.status === 'running' && j.runner === runner) return j;
      if (j.status !== 'queued') throw Object.assign(new Error(`The AI job "${id}" is ${j.status}${j.runner ? ` (${j.runner})` : ''} — only a queued job can be started.`), { status: 409 });
      j.status = 'running';
      j.runner = runner;
      j.startedAt = now();
      changed(key, j, 'claim');
      return j;
    },
    log(key, id, text, extra) {
      const j = find(key, id);
      j.log.push({ at: now(), text: clip(text, 600), ...(extra || {}) });
      if (j.log.length > MAX_LOG) j.log.splice(0, j.log.length - MAX_LOG);
      changed(key, j, 'log');
      return j;
    },
    /** progress {done, total, label} and/or fields the runner keeps (pid, usage, auth,
     *  the session and the working folder it ran in, `awaiting` = the AI ended its turn
     *  without finishing and waits for the person). null removes a field. */
    update(key, id, patch) {
      const j = find(key, id);
      for (const [k, v] of Object.entries(patch || {})) {
        if (!['progress', 'usage', 'auth', 'pid', 'model', 'note', 'result', 'sessionId', 'workDir', 'awaiting', 'effort', 'mdpServer'].includes(k)) continue;
        if (v == null) delete j[k];
        else j[k] = v;
      }
      changed(key, j, 'update');
      return j;
    },
    /** An ended job that kept its session, running again (the person continues it). */
    reopen(key, id, runner) {
      const j = find(key, id);
      if (!ENDED.has(j.status)) throw Object.assign(new Error(`The AI job "${id}" is ${j.status}.`), { status: 409 });
      j.status = 'running';
      j.runner = runner || j.runner;
      j.rounds = (j.rounds || 1) + 1;
      j.startedAt = now();
      delete j.endedAt;
      delete j.error;
      changed(key, j, 'reopen');
      return j;
    },
    /** One entry of the transcript: {kind: text|thinking|tool|error|image|you|prompt|note,
     *  text?, agent?, …}. Over the size limit: one note, then nothing more. */
    transcriptAppend(key, id, entry) {
      const j = find(key, id);
      const t = j.transcript || (j.transcript = { count: 0, bytes: 0, images: 0 });
      if (t.full) return null;
      let e = { i: t.count, at: now(), ...entry };
      if (typeof e.text === 'string' && e.text.length > ENTRY_MAX) { e.text = `${e.text.slice(0, ENTRY_MAX)}\n\n…`; e.cut = true; }
      let line = JSON.stringify(e);
      if (t.bytes + line.length > TRANSCRIPT_MAX) {
        e = { i: t.count, at: now(), kind: 'note', text: 'The transcript reached its size limit — the rest of the run is in the log only.' };
        line = JSON.stringify(e);
        t.full = true;
      }
      if (transcriptDir && safeId(id)) {
        try { fs.mkdirSync(transcriptDir, { recursive: true }); fs.appendFileSync(tFile(id), `${line}\n`); } catch (err) { console.error('[MDP] AI job transcript:', err.message); return null; }
      } else {
        if (!memory.has(id)) memory.set(id, { entries: [], images: [] });
        memory.get(id).entries.push(e);
      }
      t.count += 1;
      t.bytes += line.length + 1;
      changed(key, j, 'transcript');
      return e;
    },
    /** Entries from `from` on (at most `max`), and how many there are. */
    transcriptRead(key, id, from = 0, max = 400) {
      const j = find(key, id);
      let all = [];
      if (transcriptDir && safeId(id)) {
        try {
          all = fs.readFileSync(tFile(id), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        } catch { all = []; }
      } else all = (memory.get(id) || { entries: [] }).entries;
      const start = Math.max(0, Number(from) || 0);
      const entries = all.filter((e) => e.i >= start).slice(0, Math.max(1, Math.min(2000, Number(max) || 400)));
      return { entries, total: (j.transcript && j.transcript.count) || all.length };
    },
    /** A picture the AI looked at (base64 from a tool result) → its number, or null when
     *  it is not a picture MDP keeps (type, size, count). */
    imageSave(key, id, base64, mime) {
      const j = find(key, id);
      const t = j.transcript || (j.transcript = { count: 0, bytes: 0, images: 0 });
      const ext = IMAGE_EXT[mime];
      const b64 = String(base64 || '');
      if (!ext || !b64 || t.images >= IMAGES_MAX || Math.floor(b64.length * 0.75) > IMAGE_MAX) return null;
      const n = t.images + 1;
      if (transcriptDir && safeId(id)) {
        try { fs.mkdirSync(transcriptDir, { recursive: true }); fs.writeFileSync(path.join(transcriptDir, `${id}-${n}.${ext}`), Buffer.from(b64, 'base64')); } catch { return null; }
      } else {
        if (!memory.has(id)) memory.set(id, { entries: [], images: [] });
        memory.get(id).images.push({ n, mime, base64: b64 });
      }
      t.images = n;
      return n;
    },
    imageRead(key, id, n) {
      find(key, id);
      const k = Number(n);
      if (transcriptDir && safeId(id)) {
        for (const [mime, ext] of Object.entries(IMAGE_EXT)) {
          const p = path.join(transcriptDir, `${id}-${k}.${ext}`);
          if (fs.existsSync(p)) return { mime, base64: fs.readFileSync(p).toString('base64') };
        }
        return null;
      }
      const img = ((memory.get(id) || { images: [] }).images).find((x) => x.n === k);
      return img ? { mime: img.mime, base64: img.base64 } : null;
    },
    /** running → done | failed. A job that ended already is left as it is (reported). */
    finish(key, id, { status = 'done', summary, error, result, usage } = {}) {
      const j = find(key, id);
      if (ENDED.has(j.status)) return { job: j, already: true };
      j.status = status === 'failed' ? 'failed' : 'done';
      if (summary != null) j.summary = clip(summary, 20000);
      if (error != null) j.error = clip(error, 4000);
      if (result != null) j.result = result;
      if (usage != null) j.usage = usage;
      j.endedAt = now();
      delete j.pid;
      trim(listOf(key));
      changed(key, j, 'finish');
      return { job: j, already: false };
    },
    /** queued / running → cancelled (the runner, listening, stops its process). */
    cancel(key, id, by = 'user') {
      const j = find(key, id);
      if (ENDED.has(j.status)) return j;
      j.status = 'cancelled';
      j.endedAt = now();
      j.error = by === 'user' ? 'Cancelled by the person.' : `Cancelled (${by}).`;
      delete j.pid;
      changed(key, j, 'cancel');
      events.emit('cancel', { key: String(key || 'local'), id });
      return j;
    },
    remove(key, id) {
      const list = listOf(key);
      const i = list.findIndex((x) => x.id === id);
      if (i < 0) return false;
      if (!ENDED.has(list[i].status)) throw Object.assign(new Error('Cancel the job first.'), { status: 409 });
      const [j] = list.splice(i, 1);
      dropTranscript(j.id);
      changed(key, j, 'remove');
      return true;
    },
    clearEnded(key) {
      const list = listOf(key);
      const before = list.length;
      for (let i = list.length - 1; i >= 0; i--) if (ENDED.has(list[i].status)) { dropTranscript(list[i].id); list.splice(i, 1); }
      if (list.length !== before) changed(key, null, 'clear');
      return before - list.length;
    },
    flush() {
      if (!file || !saveTimer) return;
      clearTimeout(saveTimer);
      saveTimer = null;
      try { fs.writeFileSync(file, JSON.stringify({ version: 1, spaces }, null, 1)); } catch { /* best effort */ }
    },
  };
  return store;
}

/** A job as a list shows it (no log, the last few lines only). */
function brief(j, lines = 3) {
  const { log, params, result, ...rest } = j;
  return { ...rest, ...(params && Object.keys(params).length ? { params } : {}), lastLog: lines > 0 ? (log || []).slice(-lines) : [], logCount: (log || []).length };
}

module.exports = { createJobStore, brief, cleanOptions, STATUSES, ENDED, EFFORTS };

// ONE store per process — the IPC / web endpoint and the MCP tools (the bridge) share
// it. The desktop configures it with its file at start-up; a web server gets a store in
// memory the first time it is asked for.
let shared = null;
function configure(opts) { shared = createJobStore(opts); return shared; }
function sharedStore() { if (!shared) shared = createJobStore({}); return shared; }

module.exports.configure = configure;
module.exports.sharedStore = sharedStore;

'use strict';
// MDP's own runner for AI jobs (app/aiJobs.cjs): Claude Code in print mode (`claude -p`)
// on THIS computer, signed in as the person — the author's choice (2026-12-17) for when
// no AI client is at hand. Off unless the person turns it on (Settings → AI support);
// desktop only (a shared web server never runs it).
//
// What it never does: read or write Claude's credentials, offer a login of its own, or
// run with `--bare` (which ignores the subscription's login). What it does to keep a
// run inside the subscription: the child's environment drops the variables that would
// make Claude Code use an API key, a gateway or a cloud account (`stripKeys`, on by
// default), and `claude auth status` — asked with that same environment — must say
// `authMethod: "claude.ai"` before it starts (else the person confirms).
//
// A run: MDP's MCP server (and only the person's own servers they picked in Settings),
// no built-in tools (`--tools ""`; the Agent tool when a kind uses subagents),
// `--permission-mode dontAsk`, the working folder the person chose (the workspace by
// default: where the session is kept, so it can be continued — in MDP, in a terminal,
// with Remote Control), and one message: start the job with start_ai_job and follow
// what it says. Input and output are stream-json: the person can write to the AI while
// it runs, and everything it writes — its words, its thinking (summaries), its tool
// calls, the pictures it looked at — becomes the job's transcript. One job at a time;
// Cancel kills its process tree.

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const kinds = require('./aiJobKinds.cjs');

// variables that route Claude Code to an API key, a gateway or a cloud account
const KEY_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? 'claude.exe' : 'claude';
const AWAIT_MS = 10 * 60 * 1000;   // an AI waiting for the person's answer, at most
// MDP's own tools the transcript leaves out (the job's own reports are in the job)
const JOB_TOOLS = /^(start_ai_job|update_ai_job|finish_ai_job)$/;

const exists = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const clip = (s, n) => { const t = String(s == null ? '' : s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const cmpVer = (a, b) => {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};
const run = (file, args, opts = {}) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024, ...opts }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
});

/** The environment a run gets: the process's, without the key variables when asked. */
function runEnv(stripKeys = true) {
  const env = { ...process.env };
  if (stripKeys) for (const k of KEY_VARS) delete env[k];
  // a run started from inside a Claude Code session must not look like a nested one
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}
const keysPresent = () => KEY_VARS.filter((k) => process.env[k]);

/** Where Claude Code is: the setting, the PATH, the native installer's place, then the
 *  newest copy a VS Code / Cursor extension brought (the same Claude Code). */
async function findClaude(setting) {
  const tried = [];
  if (setting) {
    tried.push(setting);
    if (exists(setting)) return { exe: setting, source: 'setting', tried };
    return { exe: null, source: 'setting', tried, error: `Not found: ${setting}` };
  }
  const which = await run(IS_WIN ? 'where.exe' : 'which', ['claude']);
  for (const line of which.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    tried.push(line);
    if (!IS_WIN || /\.exe$/i.test(line)) { if (exists(line)) return { exe: line, source: 'PATH', tried }; }
  }
  const home = os.homedir();
  const local = path.join(home, '.local', 'bin', EXE);
  tried.push(local);
  if (exists(local)) return { exe: local, source: 'installer', tried };
  const found = [];
  for (const base of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf']) {
    const dir = path.join(home, base, 'extensions');
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const m = /^anthropic\.claude-code-(\d+\.\d+\.\d+)/.exec(n);
      if (!m) continue;
      const exe = path.join(dir, n, 'resources', 'native-binary', EXE);
      if (exists(exe)) found.push({ exe, version: m[1], base });
    }
  }
  found.sort((a, b) => cmpVer(b.version, a.version));
  if (found.length) return { exe: found[0].exe, source: `${found[0].base} extension`, tried: [...tried, ...found.map((f) => f.exe)] };
  return { exe: null, tried, error: 'Claude Code was not found. Install it (https://claude.com/claude-code) or give the path of claude' + (IS_WIN ? '.exe' : '') + ' in Settings → AI support.' };
}

// How a program is started: the program itself (`launch` is replaced only by a test,
// which runs a script with node instead of claude.exe).
const directLaunch = (exe) => ({ file: exe, pre: [] });

/** Claude Code's version and how a run would sign in — only the fields MDP needs
 *  (never the account's e-mail or organisation). */
async function inspect(settings = {}, launch = directLaunch) {
  const where = await findClaude(settings.exe || '');
  if (!where.exe) return { available: false, ...where, keysInEnvironment: keysPresent() };
  const env = runEnv(settings.stripKeys !== false);
  const l = launch(where.exe);
  const [ver, auth] = await Promise.all([
    run(l.file, [...l.pre, '--version'], { env }),
    run(l.file, [...l.pre, 'auth', 'status', '--json'], { env }),
  ]);
  const version = (/(\d+\.\d+\.\d+)/.exec(ver.stdout) || [])[1] || null;
  let a = null;
  try {
    const j = JSON.parse(auth.stdout);
    a = { loggedIn: !!j.loggedIn, authMethod: j.authMethod || null, apiProvider: j.apiProvider || null, subscriptionType: j.subscriptionType || null };
  } catch { a = { loggedIn: false, authMethod: null, error: (auth.stderr || auth.stdout || '').trim().slice(0, 300) || 'claude auth status gave no answer' }; }
  return {
    available: !!version,
    exe: where.exe,
    source: where.source,
    version,
    auth: a,
    subscription: !!(a && a.loggedIn && a.authMethod === 'claude.ai'),
    keysInEnvironment: keysPresent(),
    stripKeys: settings.stripKeys !== false,
  };
}

/** A server's name as its tools are named (`mcp__<prefix>__tool`). */
const serverPrefix = (name) => String(name || '').replace(/[^A-Za-z0-9_-]/g, '_');

/** The MCP servers this Claude Code knows (`claude mcp list`): NAMES and states only —
 *  the command / URL between them (which may carry a key) is never kept. */
async function listServers(settings = {}, launch = directLaunch, cwd = null) {
  const where = await findClaude(settings.exe || '');
  if (!where.exe) return { servers: [], error: where.error };
  const l = launch(where.exe);
  const r = await run(l.file, [...l.pre, 'mcp', 'list'], { env: runEnv(settings.stripKeys !== false), cwd: cwd && isDir(cwd) ? cwd : os.tmpdir(), timeout: 60000 });
  const servers = [];
  for (const raw of r.stdout.split(/\r?\n/)) {
    const m = /^(.+?): .* - (.+)$/.exec(raw.trim());
    if (!m) continue;
    const st = m[2];
    const status = /failed|✗/i.test(st) ? 'failed' : /pending/i.test(st) ? 'pending' : /not checked/i.test(st) ? 'not checked' : /connected|✔|✓/i.test(st) ? 'connected' : 'unknown';
    servers.push({ name: m[1].trim(), prefix: serverPrefix(m[1].trim()), status });
  }
  return { servers, ...(r.err && !servers.length ? { error: (r.stderr || r.err.message || '').trim().slice(0, 300) } : {}) };
}

// a tool call as a log line: "read_deck (slides 1-3)" / "KJPortal · search (…)"
function toolLine(name, input, own = 'mdp') {
  const m = /^mcp__(.+?)__(.+)$/.exec(String(name || ''));
  const server = m ? m[1] : null;
  const tool = m ? m[2] : String(name || '');
  const i = input && typeof input === 'object' ? input : {};
  const bits = [];
  for (const k of ['slides', 'slide', 'name', 'kind', 'node', 'op', 'status', 'query']) if (i[k] != null && typeof i[k] !== 'object') bits.push(`${k} ${String(i[k]).slice(0, 40)}`);
  if (Array.isArray(i.ops)) bits.push(`${i.ops.length} op${i.ops.length === 1 ? '' : 's'}`);
  if (Array.isArray(i.edits)) bits.push(`${i.edits.length} edit${i.edits.length === 1 ? '' : 's'}`);
  if (tool === 'Agent' || tool === 'Task') bits.push(String(i.description || i.subagent_type || '').slice(0, 60));
  const who = server && server !== own && server.toLowerCase() !== 'mdp' ? `${server} · ` : '';
  return `→ ${who}${tool}${bits.length ? ` (${bits.join(', ')})` : ''}`;
}

/** The text of a tool result (for an error line). */
const resultText = (c) => (Array.isArray(c.content) ? c.content.map((x) => (x && x.type === 'text' ? x.text : '')).join(' ') : String(c.content || ''));

/** One run's use. Checked with Claude Code 2.1.348 (two messages to one `-p` process):
 *  `num_turns`, `duration_ms` and `usage` are per message (summed in `acc`), while
 *  `total_cost_usd` and `modelUsage` are the PROCESS's totals so far — `modelUsage` covers
 *  every model, the subagents' too, so its tokens win over the summed main-thread ones. */
function runUsage(acc, result, init) {
  const models = result.modelUsage && typeof result.modelUsage === 'object' ? Object.entries(result.modelUsage) : [];
  const sum = (k) => models.reduce((s, [, m]) => s + (Number(m && m[k]) || 0), 0);
  return {
    turns: acc.turns,
    durationMs: acc.durationMs,
    costUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,   // Claude Code's estimate, not a bill
    inputTokens: models.length ? sum('inputTokens') : acc.inputTokens,
    outputTokens: models.length ? sum('outputTokens') : acc.outputTokens,
    cacheReadTokens: models.length ? sum('cacheReadInputTokens') : acc.cacheReadTokens,
    ...(models.length ? { models: models.map(([name]) => name) } : {}),
    apiKeySource: init ? init.apiKeySource ?? null : null,
    runs: 1,
  };
}

/** A continued job's use = its earlier runs' + this one's. */
function addUsage(prior, now) {
  if (!prior) return now;
  if (!now) return prior;
  const add = (k) => (prior[k] == null && now[k] == null ? null : (Number(prior[k]) || 0) + (Number(now[k]) || 0));
  return {
    turns: add('turns'),
    durationMs: add('durationMs'),
    costUsd: add('costUsd'),
    inputTokens: add('inputTokens'),
    outputTokens: add('outputTokens'),
    cacheReadTokens: add('cacheReadTokens'),
    ...((prior.models || now.models) ? { models: [...new Set([...(prior.models || []), ...(now.models || [])])] } : {}),
    apiKeySource: now.apiKeySource ?? prior.apiKeySource ?? null,
    runs: (Number(prior.runs) || 1) + (Number(now.runs) || 1),
  };
}

function killTree(child) {
  if (!child || child.exitCode != null) return;
  if (IS_WIN) {
    try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* gone */ }
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  }
}

/** A command line the person can paste (PowerShell on Windows, sh elsewhere). */
function shellCommand(exe, args, cwd) {
  if (IS_WIN) {
    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    return `Set-Location -LiteralPath ${q(cwd)}; & ${q(exe)} ${args.map((a) => (/^[A-Za-z0-9_./:=-]+$/.test(a) ? a : q(a))).join(' ')}`;
  }
  const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  return `cd ${q(cwd)} && ${q(exe)} ${args.map((a) => (/^[A-Za-z0-9_./:=-]+$/.test(a) ? a : q(a))).join(' ')}`;
}

/** Opens Claude Code in a console window of its own (Windows: a detached console
 *  program gets one). Elsewhere MDP only gives the command to paste. */
const defaultConsole = IS_WIN
  ? async (exe, args, cwd, env) => { const c = spawn(exe, args, { cwd, env, detached: true, stdio: 'ignore', windowsHide: false }); c.unref(); }
  : null;

/**
 * The runner. `store` = the jobs; `mcpServer()` = the spec that starts MDP's stdio MCP
 * server ({command, args, env}); `ensureBridge()` = start MDP's MCP bridge when it is
 * off (resolves to a function that stops it again, or null); `agentDefs(job)` = the
 * subagents a kind uses ({name: {description, prompt, tools}}) or null; `workDirFor(job,
 * settings)` = the folder a run works in ({kind: workspace|deck|isolated, dir?, note?});
 * `terminalMcpFile()` = a lasting MCP config with MDP's server, for a session opened in
 * a terminal; `openConsole(exe, args, cwd, env)` opens one (a test passes a stub).
 */
function createRunner({
  store, mcpServer, ensureBridge, agentDefs = () => null, log = () => {}, launch = directLaunch,
  workDirFor = async () => ({ kind: 'isolated' }), terminalMcpFile = null, openConsole = defaultConsole,
}) {
  let current = null;   // {key, id, child, stopBridge, send(text), end()}
  const sameKey = (a, b) => String(a || 'local') === String(b || 'local');
  const isCurrent = (key, id) => current && sameKey(current.key, key) && current.id === id;

  store.events.on('cancel', ({ key, id }) => {
    if (isCurrent(key, id)) killTree(current.child);
  });

  // One run at a time: a job asked for while another runs (or starts) waits here and is
  // started when that one ends (cancelled meanwhile → skipped).
  let starting = null;
  const pending = [];
  function next() {
    if (current || starting) return;
    while (pending.length) {
      const p = pending.shift();
      let j;
      try { j = store.get(p.key, p.id); } catch { continue; }
      if (j.status !== 'queued') continue;
      start(p.key, p.id, p.settings)
        .then((r) => { if (r && r.confirm) store.log(p.key, p.id, `claude -p did not start it: ${r.message}`, { level: 'warn' }); })
        .catch((e) => { try { store.log(p.key, p.id, `claude -p could not start it: ${e.message}`, { level: 'warn' }); } catch { /* removed */ } });
      return;
    }
  }

  async function start(key, id, settings = {}) {
    const job = store.get(key, id);
    if (job.status !== 'queued') throw Object.assign(new Error(`The job is ${job.status}.`), { status: 409 });
    if (current || starting) {
      if (!pending.some((p) => sameKey(p.key, key) && p.id === id)) pending.push({ key, id, settings });
      const behind = current ? current.id : starting;
      store.update(key, id, { note: `waits for claude -p — after ${behind}` });
      // a run that only waits for the person's answer gives way to the next job
      try {
        if (current && store.get(current.key, current.id).awaiting) {
          store.log(current.key, current.id, 'Another job was started — this one ends with the AI\'s last message.');
          current.end();
        }
      } catch { /* removed */ }
      return { started: false, waiting: true, behind, job: store.get(key, id) };
    }
    starting = id;
    try {
      return await launchJob(key, id, settings, job);
    } finally {
      starting = null;
      if (!current) setImmediate(next);
    }
  }

  /** The person continues an ended job whose session was kept: the same conversation,
   *  their message first. */
  async function continueJob(key, id, text, settings = {}) {
    const job = store.get(key, id);
    const msg = String(text || '').trim();
    if (!msg) throw Object.assign(new Error('Write what the AI should do next.'), { status: 400 });
    if (!job.sessionId || !job.workDir || !job.workDir.dir) throw Object.assign(new Error('This job kept no session to continue (it ran in an isolated folder, or sessions are not kept — Settings → AI support).'), { status: 400 });
    if (job.status === 'running' || job.status === 'queued') throw Object.assign(new Error(`The job is ${job.status}.`), { status: 409 });
    if (current || starting) throw Object.assign(new Error('claude -p is running another job — continue this one when it has ended.'), { status: 409 });
    starting = id;
    try {
      store.reopen(key, id, 'claude-p');
      store.transcriptAppend(key, id, { kind: 'you', text: msg });
      store.log(key, id, `You: ${clip(msg, 300)}`);
      const r = await launchJob(key, id, settings, store.get(key, id), {
        resume: job.sessionId,
        message: `${msg}\n\n(MDP: the person continues AI job ${id}. When this is done, call finish_ai_job {"id": "${id}"} again with the updated summary.)`,
      });
      if (r && r.started === false) {
        // not run after all (asked to confirm): the job ends again as it was
        store.finish(key, id, { status: 'done', summary: job.summary || '' });
      }
      return r;
    } catch (e) {
      try { if (store.get(key, id).status === 'running') store.finish(key, id, { status: 'failed', error: e.message }); } catch { /* removed */ }
      throw e;
    } finally {
      starting = null;
      if (!current) setImmediate(next);
    }
  }

  async function launchJob(key, id, settings, job, { resume = null, message = null } = {}) {
    const kind = kinds.kindOf(job.kind);
    // the job's own model and effort (chosen when it was asked for) over the settings'
    const opts = { ...settings, ...(job.options || {}) };
    const info = await inspect(opts, launch);
    if (!info.available) throw Object.assign(new Error(info.error || 'Claude Code could not be started.'), { status: 400, info });
    if (!info.auth || !info.auth.loggedIn) throw Object.assign(new Error('Claude Code is not signed in. Sign in once in Claude Code (claude, then /login) — MDP never signs in for you.'), { status: 400, info });
    // not the subscription: the person decides (an answer, not an error — an IPC error
    // keeps only its message)
    if (!info.subscription && !opts.allowNonSubscription) {
      return { started: false, confirm: 'not-subscription', message: `This run would sign in with "${info.auth.authMethod}", not your claude.ai subscription — it may be billed by the API. Run it anyway?`, info };
    }

    // the working folder: a continued job's is the one its session was kept under
    let wd = resume ? { ...job.workDir } : await Promise.resolve(workDirFor(job, opts)).catch(() => ({ kind: 'isolated' }));
    if (!wd || typeof wd !== 'object') wd = { kind: 'isolated' };
    if (wd.kind !== 'isolated' && !(wd.dir && isDir(wd.dir))) {
      if (resume) throw Object.assign(new Error(`The folder this job's session was kept in is gone: ${wd.dir}`), { status: 400 });
      wd = { kind: 'isolated', note: `${wd.dir || 'The folder'} is not there — an empty temporary folder is used.` };
    }
    const stopBridge = await ensureBridge();
    const files = fs.mkdtempSync(path.join(os.tmpdir(), 'mdp-ai-job-'));
    let cwd = wd.dir;
    if (wd.kind === 'isolated') { cwd = path.join(files, 'work'); fs.mkdirSync(cwd); }
    const keep = wd.kind !== 'isolated' && opts.keepSessions !== false;
    const sessionId = resume || (keep ? crypto.randomUUID() : null);

    // which MCP servers: MDP's own always; the person's own only when picked — then
    // Claude Code loads its user configuration and every server it knows that was not
    // picked is left out of the model's sight (`--disallowedTools`)
    const known = Array.isArray(opts.knownServers) ? opts.knownServers.map(String) : [];
    const chosen = Array.isArray(opts.mcpServers) ? opts.mcpServers.map(String).filter(Boolean) : [];
    // (a continued session keeps the name its tool calls used)
    const own = resume && job.mdpServer ? job.mdpServer : known.some((n) => serverPrefix(n).toLowerCase() === 'mdp') ? 'mdp_app' : 'mdp';
    const mcpFile = path.join(files, 'mcp.json');
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { [own]: mcpServer() } }, null, 1));
    const agents = kind.subagents ? agentDefs(job, own) : null;
    const allowed = [`mcp__${own}`, `mcp__${own}__*`, ...chosen.flatMap((n) => [`mcp__${serverPrefix(n)}`, `mcp__${serverPrefix(n)}__*`]), ...(agents ? ['Agent'] : [])];
    const denied = chosen.length ? known.filter((n) => !chosen.includes(n) && serverPrefix(n) !== own).flatMap((n) => [`mcp__${serverPrefix(n)}`, `mcp__${serverPrefix(n)}__*`]) : [];

    // what a run needs; without one of these it cannot work as MDP means it to
    const args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--mcp-config', mcpFile, ...(chosen.length ? [] : ['--strict-mcp-config']),
      '--permission-mode', 'dontAsk',
      '--tools', agents ? 'Agent' : '',
      '--allowedTools', ...allowed,
      ...(denied.length ? ['--disallowedTools', ...denied] : []),
    ];
    if (agents) {
      const agentsFile = path.join(files, 'agents.json');
      fs.writeFileSync(agentsFile, JSON.stringify(agents, null, 1));
      args.push('--agents', agentsFile);
    }
    if (opts.model) args.push('--model', String(opts.model));
    if (resume) args.push('--resume', resume);
    else if (sessionId) args.push('--session-id', sessionId);
    const maxTurns = Number(opts.maxTurns) || 0;
    // what keeps a run quiet and apart from the person's own Claude Code (none of their
    // skills / commands; their user settings only when their own MCP servers are wanted;
    // no saved session when it runs isolated), and what it may show (thinking summaries,
    // the subagents' words). An older Claude Code without one of these: dropped, and the
    // run started again (`unknown option`).
    const optional = new Map([
      ['--disable-slash-commands', null],
      ['--setting-sources', chosen.length ? 'user,project,local' : 'project,local'],
    ]);
    if (!sessionId) optional.set('--no-session-persistence', null);
    if (sessionId && !resume) optional.set('--name', clip(`MDP: ${job.title}`, 80));
    if (EFFORTS.includes(opts.effort)) optional.set('--effort', opts.effort);
    if (maxTurns > 0) optional.set('--max-turns', String(Math.min(500, Math.round(maxTurns))));
    if (opts.thinking !== false) optional.set('--settings', JSON.stringify({ showThinkingSummaries: true }));
    if (agents) optional.set('--forward-subagent-text', null);
    const argsNow = () => [...args, ...[...optional].flatMap(([f, v]) => (v == null ? [f] : [f, v]))];

    const first = message || `Run the MDP AI job ${job.id}: call the MDP tool start_ai_job with {"id": "${job.id}"} first and follow the instructions it returns. Use only the MDP tools${chosen.length ? ` and the tools of ${chosen.join(', ')}` : ''}${agents ? ' and the subagents it names' : ''}. End with finish_ai_job.`;
    store.claim(key, id, 'claude-p');
    store.update(key, id, {
      auth: { authMethod: info.auth.authMethod, subscriptionType: info.auth.subscriptionType },
      note: `Claude Code ${info.version}`,
      sessionId: sessionId || null,
      workDir: wd.kind === 'isolated' ? { kind: 'isolated', ...(wd.note ? { note: wd.note } : {}) } : { kind: wd.kind, dir: wd.dir, ...(wd.note ? { note: wd.note } : {}) },
      effort: EFFORTS.includes(opts.effort) ? opts.effort : null,
      mdpServer: own,
      awaiting: null,
    });
    store.log(key, id, `claude -p ${resume ? 'continues the session' : 'started'} (Claude Code ${info.version}, ${info.subscription ? `subscription: ${info.auth.subscriptionType || 'claude.ai'}` : `sign-in: ${info.auth.authMethod}`}${opts.model ? `, model ${opts.model}` : ''}${EFFORTS.includes(opts.effort) ? `, effort ${opts.effort}` : ''}${chosen.length ? `, also ${chosen.join(', ')}` : ''}).`);
    if (wd.note) store.log(key, id, wd.note, { level: 'warn' });
    if (!resume) store.transcriptAppend(key, id, { kind: 'prompt', text: first });
    // a continued job adds this run's use to what its earlier runs used
    let prior = null;
    try { prior = resume ? store.get(key, id).usage || null : null; } catch { /* removed */ }
    launchOnce();
    return { started: true, job: store.get(key, id), info };

    function launchOnce() {
      const l = launch(info.exe);
      const child = spawn(l.file, [...l.pre, ...argsNow()], { cwd, env: runEnv(opts.stripKeys !== false), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], detached: !IS_WIN });
      let buf = '';
      let stderr = '';
      let result = null;
      let init = null;
      let lastText = '';
      let turnsOpen = 1;           // messages sent whose turn has not ended
      // each `result` (one per message) gives that message's turns, time and tokens; its
      // cost and `modelUsage` (every model, the subagents' too) are the run's totals so far
      const acc = { turns: 0, durationMs: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
      let inputEnded = false;
      let awaitTimer = null;
      const agentsById = new Map();  // an Agent call's id → its label (for its subagent's words)
      const agentOf = (ev) => (ev.parent_tool_use_id ? (agentsById.get(ev.parent_tool_use_id) || 'subagent') : null);
      const add = (entry) => { try { store.transcriptAppend(key, id, entry); } catch { /* removed */ } };
      const writeMsg = (text) => { child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`); };
      const endInput = () => {
        if (inputEnded) return;
        inputEnded = true;
        clearTimeout(awaitTimer);
        try { child.stdin.end(); } catch { /* gone */ }
      };
      child.stdin.on('error', () => { /* the child is gone */ });
      current = {
        key, id, child, stopBridge,
        send(text) {
          if (inputEnded) throw Object.assign(new Error('The run is ending — continue the job when it has ended.'), { status: 409 });
          writeMsg(text);
          turnsOpen += 1;
          clearTimeout(awaitTimer);
          try { store.update(key, id, { awaiting: null }); } catch { /* removed */ }
        },
        end: endInput,
      };
      store.update(key, id, { pid: child.pid });
      writeMsg(first);

      // a turn has ended: go on waiting (the person wrote meanwhile), end (the job is
      // finished or cancelled), or wait for the person (the AI stopped without finishing)
      const afterTurn = () => {
        if (turnsOpen > 0 || inputEnded) return;
        let st = null;
        try { st = store.get(key, id).status; } catch { endInput(); return; }
        if (st !== 'running') { endInput(); return; }
        try {
          store.update(key, id, { awaiting: { since: new Date().toISOString(), text: clip(lastText, 4000) } });
          add({ kind: 'note', text: 'The AI ended its turn without finishing the job — answer it, or end the job.' });
        } catch { /* removed */ }
        awaitTimer = setTimeout(() => {
          try { store.update(key, id, { awaiting: null }); store.log(key, id, 'Nobody answered for 10 minutes — the job ends with the AI\'s last message.'); } catch { /* removed */ }
          endInput();
        }, AWAIT_MS);
      };

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let ev;
          try { ev = JSON.parse(line); } catch { continue; }
          try {
            if (ev.type === 'system' && ev.subtype === 'init') {
              if (!init) {
                const m = (ev.mcp_servers || []).find((s) => s.name === own);
                store.update(key, id, { model: ev.model || null });
                if (!m || m.status !== 'connected') store.log(key, id, `MDP's MCP server is ${m ? m.status : 'missing'} in the run — its tools may fail.`, { level: 'warn' });
                for (const n of chosen) {
                  const s = (ev.mcp_servers || []).find((x) => x.name === n);
                  if (!s || s.status !== 'connected') store.log(key, id, `${n} is ${s ? s.status : 'not configured in Claude Code'} — its tools are not available.`, { level: 'warn' });
                }
              }
              init = ev;
            } else if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
              const agent = agentOf(ev);
              for (const c of ev.message.content) {
                if (c.type === 'tool_use') {
                  const name = String(c.name || '');
                  const short = (/^mcp__.+?__(.+)$/.exec(name) || [])[1] || name;
                  if (name === 'Agent' || name === 'Task') agentsById.set(c.id, clip((c.input && (c.input.description || c.input.subagent_type)) || 'subagent', 60));
                  // the job's own reports are in the job already
                  if (JOB_TOOLS.test(short)) continue;
                  const lineText = toolLine(name, c.input, own);
                  store.log(key, id, agent ? `${agent}: ${lineText}` : lineText, { tool: true });
                  let input = '';
                  try { input = clip(JSON.stringify(c.input || {}), 1500); } catch { /* not JSON */ }
                  add({ kind: 'tool', tool: short, line: lineText, input, toolId: c.id, ...(agent ? { agent } : {}) });
                } else if (c.type === 'text' && c.text) {
                  if (!agent) lastText = String(c.text);
                  add({ kind: 'text', text: String(c.text), ...(agent ? { agent } : {}) });
                } else if (c.type === 'thinking' && c.thinking) {
                  add({ kind: 'thinking', text: String(c.thinking), ...(agent ? { agent } : {}) });
                }
              }
            } else if (ev.type === 'user' && ev.message) {
              const agent = agentOf(ev);
              const content = Array.isArray(ev.message.content) ? ev.message.content : [];
              for (const c of content) {
                if (c.type === 'tool_result') {
                  if (c.is_error) {
                    const t = resultText(c).replace(/\s+/g, ' ').slice(0, 300);
                    store.log(key, id, `✗ ${t}`, { level: 'warn' });
                    add({ kind: 'error', text: t, toolId: c.tool_use_id, ...(agent ? { agent } : {}) });
                  }
                  for (const x of Array.isArray(c.content) ? c.content : []) {
                    if (x && x.type === 'image' && x.source && x.source.type === 'base64') {
                      const n = store.imageSave(key, id, x.source.data, x.source.media_type);
                      if (n) add({ kind: 'image', n, mime: x.source.media_type, toolId: c.tool_use_id, ...(agent ? { agent } : {}) });
                    }
                  }
                } else if (c.type === 'text' && c.text && agent) {
                  add({ kind: 'prompt', text: clip(c.text, 3000), agent });
                }
              }
              if (typeof ev.message.content === 'string' && agent) add({ kind: 'prompt', text: clip(ev.message.content, 3000), agent });
            } else if (ev.type === 'rate_limit_event') {
              const r = ev.rate_limit_info || ev.info || {};
              if (r.status && r.status !== 'allowed') add({ kind: 'note', text: `Usage limit: ${r.status}${r.resetsAt ? ` (resets ${r.resetsAt})` : ''}` });
            } else if (ev.type === 'result') {
              result = ev;
              acc.turns += Number(ev.num_turns) || 0;
              acc.durationMs += Number(ev.duration_ms) || 0;
              if (ev.usage) {
                acc.inputTokens += Number(ev.usage.input_tokens) || 0;
                acc.outputTokens += Number(ev.usage.output_tokens) || 0;
                acc.cacheReadTokens += Number(ev.usage.cache_read_input_tokens) || 0;
              }
              turnsOpen = Math.max(0, turnsOpen - 1);
              afterTurn();
            }
          } catch (e) { log(`[MDP] AI job stream: ${e.message}`); }
        }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-8000); });
      const done = (code, spawnError) => {
        if (!current || current.child !== child) return;
        clearTimeout(awaitTimer);
        // an older Claude Code that does not know an optional flag: once more without it
        const unknown = !init && !result && !spawnError && /unknown option '?(--[a-z-]+)/i.exec(stderr);
        let still = false;
        try { still = store.get(key, id).status === 'running'; } catch { /* removed */ }
        if (unknown && still && optional.has(unknown[1])) {
          optional.delete(unknown[1]);
          store.log(key, id, `This Claude Code does not know ${unknown[1]} — starting it again without it.`, { level: 'warn' });
          launchOnce();
          return;
        }
        current = null;
        const usage = addUsage(prior, result ? runUsage(acc, result, init) : null);
        try {
          const j = store.get(key, id);
          store.update(key, id, { awaiting: null });
          if (j.status === 'running') {
            if (result && result.subtype === 'success' && !result.is_error) {
              store.finish(key, id, { status: 'done', summary: `${String(result.result || lastText || '').trim()}\n\n(The AI ended without finish_ai_job — this is its last message.)`, usage });
            } else {
              const why = spawnError ? spawnError.message
                : result ? (result.subtype === 'error_max_turns' ? `It reached the turn limit (${maxTurns}) — raise it in Settings → AI support, or run the job again.` : `claude -p ended: ${result.subtype}${result.result ? ` — ${String(result.result).slice(0, 400)}` : ''}`)
                  : `claude -p exited with code ${code}${stderr.trim() ? `: ${stderr.trim().split(/\r?\n/).slice(-3).join(' ')}` : ''}`;
              store.finish(key, id, { status: 'failed', error: why, usage });
            }
          } else if (usage) {
            store.update(key, id, { usage });
          }
        } catch (e) { log(`[MDP] AI job end: ${e.message}`); }
        try { fs.rmSync(files, { recursive: true, force: true }); } catch { /* temp */ }
        if (stopBridge) { try { stopBridge(); } catch { /* off */ } }
        // the panel learns the runner is free (and the next waiting job starts)
        try { store.update(key, id, {}); } catch { /* removed */ }
        setImmediate(next);
      };
      child.on('error', (e) => done(null, e));
      child.on('close', (code) => done(code));
    }
  }

  /** The person writes to the AI of a running job (a stream-json message). */
  function send(key, id, text) {
    const msg = String(text || '').trim();
    if (!msg) throw Object.assign(new Error('Write something to send.'), { status: 400 });
    if (!isCurrent(key, id)) throw Object.assign(new Error('This job is not running in claude -p.'), { status: 409 });
    current.send(msg);
    store.transcriptAppend(key, id, { kind: 'you', text: msg });
    store.log(key, id, `You: ${clip(msg, 300)}`);
    return { sent: true };
  }

  /** Lets the AI's run end (the job waits for the person and they are done with it). */
  function end(key, id) {
    if (!isCurrent(key, id)) return false;
    current.end();
    return true;
  }

  /** The job's kept session, opened in Claude Code itself — in a console window (with
   *  Remote Control: reachable from claude.ai and the Claude app). Always the command
   *  too, for the person to paste. */
  async function terminal(key, id, { remote = false, settings = {}, open = true } = {}) {
    const job = store.get(key, id);
    if (!job.sessionId || !job.workDir || !job.workDir.dir) throw Object.assign(new Error('This job kept no session (it ran in an isolated folder, or sessions are not kept — Settings → AI support).'), { status: 400 });
    if (job.status === 'running' || job.status === 'queued') throw Object.assign(new Error('Wait until the job has ended — a session cannot run in two places.'), { status: 409 });
    const where = await findClaude(settings.exe || '');
    if (!where.exe) throw Object.assign(new Error(where.error || 'Claude Code was not found.'), { status: 400 });
    const args = ['--resume', job.sessionId];
    // MDP's server under the name the run gave it (the session's tool calls use it)
    const known = Array.isArray(settings.knownServers) ? settings.knownServers.map(String) : [];
    const mcp = terminalMcpFile ? terminalMcpFile(job.mdpServer || (known.some((n) => serverPrefix(n).toLowerCase() === 'mdp') ? 'mdp_app' : 'mdp')) : null;
    if (mcp) args.push('--mcp-config', mcp);
    if (remote) args.push('--remote-control', clip(`MDP: ${job.title}`, 60));
    const command = shellCommand(where.exe, args, job.workDir.dir);
    if (!open || !openConsole) return { opened: false, command };
    await openConsole(where.exe, args, job.workDir.dir, runEnv(settings.stripKeys !== false));
    return { opened: true, command };
  }

  return {
    inspect: (settings) => inspect(settings, launch),
    servers: (settings, cwd) => listServers(settings, launch, cwd),
    start,
    continueJob,
    send,
    end,
    terminal,
    busy: () => (current ? { key: current.key, id: current.id, waiting: pending.map((p) => p.id) } : null),
    stop(key, id) { if (isCurrent(key, id)) { killTree(current.child); return true; } return false; },
    stopAll() { pending.length = 0; if (current) killTree(current.child); },
  };
}

module.exports = { createRunner, inspect, findClaude, listServers, runEnv, serverPrefix, shellCommand, KEY_VARS, EFFORTS, toolLine };

'use strict';
// The MCP side of AI jobs (app/aiJobs.cjs): how ANY AI client — Claude Code in VS Code,
// Claude Desktop, MDP's own claude -p runner — finds the work the person queued in MDP
// and does it, and how an AI records work it starts on its own:
//   get_ai_jobs → start_ai_job {id} (the procedure comes back) → update_ai_job … →
//   finish_ai_job {id, summary}; start_ai_job {kind, path} starts a new one; cancel_ai_job.
// The person sees every job (queued, running, its notes, the summary) in the Jobs panel.

const jobsLib = require('./aiJobs.cjs');
const kinds = require('./aiJobKinds.cjs');

const METHODS = new Set(['get_ai_jobs', 'start_ai_job', 'update_ai_job', 'finish_ai_job', 'cancel_ai_job']);

function createJobTools(h) {
  const { wsKeyOf, requireDeckPath, activeDeckPath } = h;
  const store = () => jobsLib.sharedStore();
  const keyOf = (baseDir) => wsKeyOf(baseDir);

  async function handle(method, p, baseDir) {
    const key = keyOf(baseDir);
    const s = store();
    switch (method) {
      case 'get_ai_jobs': {
        if (p.id) return { job: s.get(key, String(p.id)) };
        const deck = p.deck || p.path ? requireDeckPath(p.deck || p.path) : null;
        const jobs = s.list(key, { status: p.status || undefined, deck });
        const queued = jobs.filter((j) => j.status === 'queued');
        return {
          jobs: jobs.slice(0, Number(p.limit) || 30).map((j) => jobsLib.brief(j, 2)),
          queued: queued.length,
          note: queued.length
            ? `Queued jobs wait for an AI: start one with start_ai_job {id} — it returns the procedure — and end it with finish_ai_job. Oldest first: ${queued.slice().reverse().map((j) => j.id).join(', ')}.`
            : 'No queued job. start_ai_job {kind, path} records work you start on your own (kinds: ' + Object.keys(kinds.KINDS).join(', ') + ').',
        };
      }
      case 'start_ai_job': {
        let job;
        if (p.id) {
          job = s.get(key, String(p.id));
          // MDP's runner claimed it before starting the AI that now asks for it
          if (!(job.status === 'running' && job.runner === 'claude-p')) job = s.claim(key, job.id, 'mcp-client');
        } else {
          if (!p.kind) throw new Error('Give the `id` of a queued job (get_ai_jobs), or the `kind` of a new one.');
          const kind = kinds.kindOf(String(p.kind));
          let deck = p.deck || p.path ? requireDeckPath(p.deck || p.path) : null;
          if (!deck && kind.needsDeck) deck = await activeDeckPath(baseDir).catch(() => null);
          if (!deck && kind.needsDeck) throw new Error(`A "${p.kind}" job needs the deck: give \`path\`.`);
          job = s.create(key, {
            kind: p.kind, deck, params: p.params || {}, startedBy: 'ai',
            title: p.title || `${kind.label}${deck ? `: ${deck.split('/').pop()}` : ''}`,
            lang: p.lang === 'en' ? 'en' : 'ja',
          });
          job = s.claim(key, job.id, 'mcp-client');
        }
        return {
          job: jobsLib.brief(job, 0),
          instructions: kinds.instructions(job),
          note: 'Follow the instructions; say what you are doing with update_ai_job; end with finish_ai_job {id, summary}.',
        };
      }
      case 'update_ai_job': {
        const job = s.get(key, String(p.id || ''));
        if (job.status !== 'running') throw new Error(`The job is ${job.status} — ${job.status === 'cancelled' ? 'the person cancelled it: stop now.' : 'nothing to update.'}`);
        if (p.note) {
          s.log(key, job.id, String(p.note), { by: 'ai' });
          s.transcriptAppend(key, job.id, { kind: 'note', text: String(p.note).slice(0, 600) });
        }
        // the reasoning behind a step (Markdown + TeX) — the person reads it in the job's
        // transcript; an AI client's own words reach MDP no other way
        if (p.thought) s.transcriptAppend(key, job.id, { kind: 'text', text: String(p.thought).slice(0, 8000), by: 'ai' });
        if (p.progress && typeof p.progress === 'object') {
          const pr = p.progress;
          s.update(key, job.id, { progress: { done: Number(pr.done) || 0, total: Number(pr.total) || 0, ...(pr.label ? { label: String(pr.label).slice(0, 120) } : {}) } });
        }
        return { ok: true, status: 'running' };
      }
      case 'finish_ai_job': {
        const job = s.get(key, String(p.id || ''));
        if (job.status === 'cancelled') return { ok: false, status: 'cancelled', note: 'The person cancelled this job — nothing was recorded.' };
        if (!p.summary && p.status !== 'failed') throw new Error('Give `summary`: what you did and what is left, for the person (2–8 lines).');
        const r = s.finish(key, job.id, { status: p.status === 'failed' ? 'failed' : 'done', summary: p.summary, error: p.status === 'failed' ? (p.reason || p.summary || 'failed') : undefined, result: p.result });
        return { ok: true, status: r.job.status, ...(r.already ? { note: `It had already ended (${r.job.status}).` } : {}) };
      }
      case 'cancel_ai_job': {
        const job = s.cancel(key, String(p.id || ''), 'ai');
        return { ok: true, status: job.status };
      }
      default:
        throw new Error(`Unknown method ${method}`);
    }
  }
  return { handles: (m) => METHODS.has(m), handle };
}

module.exports = { createJobTools, METHODS };

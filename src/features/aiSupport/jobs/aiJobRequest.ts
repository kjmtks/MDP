import type { AppSettings } from '../../settings/types';
import type { JobRequest } from './jobTypes';

// Starting an AI job from anywhere in the app: the panel asks, ONE dialog (mounted by
// EditorPage, `RunAiJobDialog`) confirms — what, on what, about how long, where it
// runs — and queues it / runs it with claude -p. A heavy job is never started without
// that confirmation (the author, 2026-12-17).

export const AI_JOB_REQUEST_EVENT = 'mdp-ai-job-request';

export function requestAiJob(req: JobRequest): void {
  window.dispatchEvent(new CustomEvent<JobRequest>(AI_JOB_REQUEST_EVENT, { detail: req }));
}

/** Japanese text in it → the job writes for the person in Japanese. */
export const langOf = (text: string): 'ja' | 'en' => (/[぀-ヿ㐀-鿿]/.test(text) ? 'ja' : 'en');

/** What the runner (app/aiRunner.cjs) is told of Settings → AI support → AI runner —
 *  everything a run, a continuation, a terminal or a look at the servers needs. A job's
 *  own model / effort (the confirmation's) are kept with the job and win over these. */
export function runnerSettings(r: AppSettings['aiRunner'], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    exe: r.exe, model: r.model, effort: r.effort, maxTurns: r.maxTurns, thinking: r.thinking,
    workDir: r.workDir, keepSessions: r.keepSessions, mcpServers: r.mcpServers, knownServers: r.knownServers,
    stripKeys: r.stripKeys, ...extra,
  };
}

/** The models offered by name (Claude Code's aliases); any other id can be typed. */
export const MODEL_ALIASES = ['opus', 'sonnet', 'haiku'] as const;

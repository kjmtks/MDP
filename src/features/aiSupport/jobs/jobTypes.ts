// AI jobs as the renderer sees them (app/aiJobs.cjs `brief`, app/aiService.cjs area
// 'jobs'). The work is done by an AI client over MCP or by claude -p (app/aiRunner.cjs).

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface JobLogLine { at: string; text: string; level?: 'warn'; tool?: boolean; by?: string }

export interface JobUsage {
  turns?: number | null;
  durationMs?: number | null;
  costUsd?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  apiKeySource?: string | null;
  models?: string[];
  runs?: number;   // a continued job: how many claude -p runs it took
}

/** One entry of a job's transcript (app/aiJobs.cjs transcriptAppend; app/aiRunner.cjs). */
export interface TranscriptEntry {
  i: number;
  at: string;
  kind: 'prompt' | 'text' | 'thinking' | 'tool' | 'error' | 'image' | 'note' | 'you';
  text?: string;
  /** tool: its short name, the log line, its input as JSON */
  tool?: string;
  line?: string;
  input?: string;
  /** image: its number (op 'image') and type */
  n?: number;
  mime?: string;
  /** a subagent's words / calls: its label */
  agent?: string;
  /** an AI client's own reasoning (update_ai_job {thought}) */
  by?: string;
}

export interface McpServerEntry { name: string; status: 'connected' | 'failed' | 'needs auth' | 'not checked' | 'pending' | string }

export interface AiJob {
  id: string;
  kind: string;
  title: string;
  deck: string | null;
  status: JobStatus;
  startedBy: 'user' | 'ai';
  runner: 'claude-p' | 'mcp-client' | null;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  progress?: { done: number; total: number; label?: string };
  summary?: string;
  error?: string;
  usage?: JobUsage;
  model?: string | null;
  note?: string;
  auth?: { authMethod: string | null; subscriptionType: string | null };
  lang?: 'ja' | 'en';
  params?: Record<string, unknown>;
  lastLog?: JobLogLine[];
  log?: JobLogLine[];
  logCount?: number;
  /** the job's own model / effort (the confirmation's choice), over the settings' */
  options?: { model?: string; effort?: string } | null;
  effort?: string | null;
  /** claude -p: the kept session (continue it, open it in Claude Code) and where it ran */
  sessionId?: string | null;
  workDir?: { kind: 'workspace' | 'deck' | 'isolated'; dir?: string; note?: string } | null;
  /** the AI ended its turn without finishing: its last words, waiting for the person */
  awaiting?: { since: string; text: string } | null;
  rounds?: number;
  transcript?: { count: number; bytes: number; images: number; full?: boolean };
}

export interface JobList {
  jobs: AiJob[];
  runner: { available: boolean; busy: { key: string; id: string; waiting?: string[] } | null };
  reachable: boolean;
}

export interface RunnerInfo {
  available: boolean;
  error?: string;
  exe?: string | null;
  source?: string;
  version?: string | null;
  auth?: { loggedIn: boolean; authMethod: string | null; apiProvider?: string | null; subscriptionType: string | null; error?: string } | null;
  subscription?: boolean;
  keysInEnvironment?: string[];
  stripKeys?: boolean;
}

/** What the confirmation shows and the queue records for a new job. */
export interface JobRequest {
  kind: string;
  title: string;
  deck?: string | null;
  params?: Record<string, unknown>;
  /** one line each: what the AI will do, on what */
  what: string[];
  /** rough minutes [low, high] */
  minutes?: [number, number];
  lang?: 'ja' | 'en';
  /** a free request: the confirmation asks the person to write what the AI should do */
  freePrompt?: boolean;
}

export const JOB_KIND_MINUTES: Record<string, [number, number]> = {
  knowledgeBuild: [3, 15],
  storyTags: [2, 10],
  storyRoute: [3, 12],
  storyPlan: [2, 10],
  storyGenerate: [5, 30],
  knowledgeCheck: [3, 15],
  tagCheck: [2, 8],
  storyCheck: [3, 10],
  planCheck: [2, 8],
  slideCheck: [3, 12],
  storyBuild: [3, 10],
  storyReorganize: [5, 20],
  storySuggest: [2, 6],
  personaIcon: [1, 2],
  audienceCheck: [4, 15],
  presenterCheck: [3, 12],
  strategyRun: [15, 90],
  custom: [1, 15],
};

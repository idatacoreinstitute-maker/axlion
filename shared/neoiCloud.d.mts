// Types for shared/neoiCloud.mjs (pure core, see that file).
export const NEOI_CLOUD_MAX_NEOS: number;
export const NEOI_CLOUD_MAX_FILES: number;
export const NEOI_CLOUD_MAX_FILE_CHARS: number;
export const NEOI_CLOUD_MAX_TOTAL_FILE_CHARS: number;
export const NEOI_CLOUD_MAX_JOBS: number;
export const NEOI_CLOUD_MAX_DRAFTS: number;
export const NEOI_CLOUD_MAX_AUDIT: number;
export const NEOI_CLOUD_MAX_OUTPUT_CHARS: number;
export const NEOI_CLOUD_PROFILE: {
  ramProfileGB: number; cpu: string; graphics: string;
  display: string; label: string;
};
export const NEOI_CLOUD_NOTE: string;
export const NEOI_CLOUD_TOOLS: Record<string, { label: string; runner: boolean; heavy?: boolean }>;
export const NEOI_CLOUD_TOOL_NAMES: string[];
export const NEOI_CLOUD_LANES: string[];
export const NEOI_CLOUD_JOB_STATUSES: string[];
export const TEXT_TRANSFORM_OPS: string[];

export interface NeoiCloudNeoi {
  id: string; name: string; specialty: string; home: string; createdAt: number;
}
export interface NeoiCloudFile { content: string; updatedAt: number; updatedBy: string }
export interface NeoiCloudJob {
  id: string; neoiId: string; tool: string; args: Record<string, unknown>;
  reason: string; lane: string; status: string; output: string;
  error: string; outputHash: string; claimedBy: string;
  checkpoint?: {seq:number;step:string;summary:string;next:string;updatedAt:number}|null;
  checkpointRequestedAt?: number; attempts?: number; leaseExpiresAt?: number; sessionDeadlineAt?: number;
  createdAt: number; updatedAt: number;
}
export interface NeoiCloudDraft {
  id: string; neoiId: string; to: string; subject: string;
  body: string; status: string; createdAt: number;
}
export interface NeoiCloudAudit {
  id: string; at: number; actor: string; action: string; detail: string;
}
export interface SharedComputerState {
  version: number; ownerId: string; computerId: string; display: string;
  profile: typeof NEOI_CLOUD_PROFILE;
  neois: NeoiCloudNeoi[];
  files: Record<string, NeoiCloudFile>;
  jobs: NeoiCloudJob[];
  drafts: NeoiCloudDraft[];
  audit: NeoiCloudAudit[];
}
export type CloudResult<T> = { state: SharedComputerState } & T | { error: string };

export function neoiCloudId(prefix: string, now?: number): string;
export function neoiSlug(id: string): string;
export function neoiCloudHome(neoiId: string): string;
export function sanitizeCloudText(raw: string): string;
export function capCloudOutput(raw: string, max?: number): string;
export function outputHash(text: string): string;
export function validateJailPath(
  neoiId: string, rawPath: string, scope?: string,
  opts?: { allowEmpty?: boolean },
): { path: string; rel: string } | { error: string };
export function isJailedPath(path: string): boolean;
export function validateToolCall(
  neoiId: string, tool: string, args?: Record<string, unknown>,
): { tool: string; args: Record<string, unknown> } | { error: string };
export function createSharedComputer(ownerId: string, now?: number): SharedComputerState;
export function appendAudit(
  state: SharedComputerState, actor: string, action: string,
  detail: string, now?: number,
): SharedComputerState;
export function registerNeois(
  state: SharedComputerState,
  roster: { id: string; name?: string; specialty?: string }[],
  now?: number,
): { state: SharedComputerState } | { error: string };
export function proposeJob(
  state: SharedComputerState,
  input: { neoiId: string; tool: string; args?: Record<string, unknown>; reason?: string; lane?: string; id?: string },
  now?: number,
): { state: SharedComputerState; job: NeoiCloudJob } | { error: string };
export function approveJob(
  state: SharedComputerState, jobId: string, now?: number,
): { state: SharedComputerState; job: NeoiCloudJob } | { error: string };
export function rejectJob(
  state: SharedComputerState, jobId: string, reason?: string, now?: number,
): { state: SharedComputerState; job: NeoiCloudJob } | { error: string };
export function claimRunnerJob(
  state: SharedComputerState, runnerId: string, now?: number,
): { state: SharedComputerState; job: NeoiCloudJob | null } | { error: string };
export function completeRunnerJob(
  state: SharedComputerState, jobId: string,
  result: { output?: string }, now?: number,
): { state: SharedComputerState; job: NeoiCloudJob } | { error: string };
export function completeApprovedJob(
  state: SharedComputerState, jobId: string, output: string, now?: number,
): { state: SharedComputerState; job: NeoiCloudJob } | { error: string };
export function failApprovedJob(
  state: SharedComputerState, jobId: string, error: string, now?: number,
): { state: SharedComputerState; job: NeoiCloudJob } | { error: string };
export function failRunnerJob(
  state: SharedComputerState, jobId: string, error: string, now?: number,
): { state: SharedComputerState; job: NeoiCloudJob } | { error: string };
export function htmlToText(html: string): string;
export function fetchTextGuarded(
  url: string, deps?: Record<string, unknown>,
): Promise<{ url: string; text: string }>;
export function parseSearchResults(
  html: string, max?: number,
): { title: string; url: string; snippet: string }[];
export function webSearch(query: string, deps?: Record<string, unknown>): Promise<string>;
export function transformText(op: string, text: string): string;
export function executeToolCall(
  state: SharedComputerState, neoiId: string, tool: string,
  args: Record<string, unknown>, deps?: Record<string, unknown>,
): Promise<{ state: SharedComputerState; output: string }>;
export function executeApprovedJob(
  state: SharedComputerState, jobId: string, deps?: Record<string, unknown>,
): Promise<{ state: SharedComputerState; job: NeoiCloudJob } | { error: string }>;
export function parseSharedComputer(
  raw: unknown, ownerId: string, opts?: { keepRunning?: boolean },
): SharedComputerState | null;
export function stateToRows(
  state: SharedComputerState, userId: string,
): Record<string, Record<string, unknown>[]>;
export function rowsToState(
  rows: Record<string, Record<string, unknown>[]>, ownerId: string,
): SharedComputerState;
export const NEOI_HEAVY_SESSION_MS:number; export const NEOI_HEAVY_LEASE_MS:number;
export function claimHeavyJob(state:SharedComputerState,workerId:string,now?:number):{state:SharedComputerState;job:NeoiCloudJob|null}|{error:string};
export function requestHeavyCheckpoint(state:SharedComputerState,jobId:string,now?:number):{state:SharedComputerState;job:NeoiCloudJob}|{error:string};
export function checkpointHeavyJob(state:SharedComputerState,jobId:string,workerId:string,checkpoint:Record<string,unknown>,now?:number):{state:SharedComputerState;job:NeoiCloudJob}|{error:string};
export function requeueHeavyJob(state:SharedComputerState,jobId:string,workerId:string,reason?:string,now?:number):{state:SharedComputerState;job:NeoiCloudJob}|{error:string};
export function completeHeavyJob(state:SharedComputerState,jobId:string,workerId:string,result:{output?:string},now?:number):{state:SharedComputerState;job:NeoiCloudJob}|{error:string};
export function failHeavyJob(state:SharedComputerState,jobId:string,workerId:string,error:string,now?:number):{state:SharedComputerState;job:NeoiCloudJob}|{error:string};

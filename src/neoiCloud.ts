// Arkon shared cloud family computer — client layer.
//
// Cloud mode: home/files/queue/audit in Supabase via the gated
// /api/neoi-cloud function (route 1 serverless execution, Render
// runner lane for longer jobs). Local fallback: same shared
// allowlist core (shared/neoiCloud.mjs) with state on this
// device; web search/fetch still go through the gated stateless
// tool route after approval. Either way: one shared computer,
// max 12 Arkons, Approve/Reject per job, headless text only,
// no raw shell.
import { callFunction, load, save } from './lib';
import { supabaseAccessToken } from './supabase';
import {
  approveJob,
  completeApprovedJob,
  createSharedComputer,
  executeApprovedJob,
  failApprovedJob,
  parseSharedComputer,
  proposeJob,
  registerNeois,
  requestHeavyCheckpoint,
  rejectJob,
  type NeoiCloudJob,
  type SharedComputerState,
} from '../shared/neoiCloud.mjs';

export type {
  NeoiCloudAudit, NeoiCloudDraft, NeoiCloudFile, NeoiCloudJob,
  NeoiCloudNeoi, SharedComputerState,
} from '../shared/neoiCloud.mjs';
export {
  NEOI_CLOUD_MAX_NEOS, NEOI_CLOUD_NOTE, NEOI_CLOUD_PROFILE,
  NEOI_CLOUD_TOOLS, NEOI_CLOUD_TOOL_NAMES, TEXT_TRANSFORM_OPS,
} from '../shared/neoiCloud.mjs';

export type NeoiCloudMode = 'cloud' | 'local-fallback';

export interface NeoiCloudStatus {
  mode: string;
  cloudConfigured: boolean;
  runnerConfigured: boolean;
  runnerMissingEnv?: string[];
  emailConfigured?: boolean;
  emailProvider?: string | null;
  emailMissingEnv?: string[];
  runnerWakeNote: string; heavyLane?: {configured:boolean;verified:boolean;note:string};
}

export interface NeoiCloudResponse {
  mode: NeoiCloudMode;
  state?: SharedComputerState;
  job?: NeoiCloudJob;
  reason?: string;
  wakeNote?: string;
  output?: string;
  sent?: boolean | null;
}

export function neoiCloudLocalKey(ownerId: string): string {
  return `neoi-family-computer:${ownerId}`;
}

export function loadLocalFamilyComputer(ownerId: string): SharedComputerState {
  return parseSharedComputer(load(neoiCloudLocalKey(ownerId), null), ownerId)
    ?? createSharedComputer(ownerId);
}

export function saveLocalFamilyComputer(
  ownerId: string, state: SharedComputerState,
): void {
  save(neoiCloudLocalKey(ownerId), state);
}

async function cloudCall(
  body: Record<string, unknown>,
): Promise<NeoiCloudResponse> {
  const jwt = await supabaseAccessToken();
  return callFunction<NeoiCloudResponse>('neoi-cloud', {
    body,
    headers: jwt ? { 'x-supabase-access-token': jwt } : {},
  });
}

export async function fetchNeoiCloudStatus(): Promise<NeoiCloudStatus> {
  return callFunction<NeoiCloudStatus>('neoi-cloud', {
    body: { action: 'status' },
  });
}

/**
 * Load the family computer: cloud state when Supabase is wired
 * and Afraz is signed in (roster synced, max 12), otherwise the
 * honest local fallback with the reason.
 */
export async function loadFamilyComputer(
  ownerId: string,
  roster: { id: string; name: string; specialty?: string }[],
): Promise<{ mode: NeoiCloudMode; state: SharedComputerState; reason?: string }> {
  try {
    const res = await cloudCall({ action: 'sync-roster', roster });
    if (res.mode === 'cloud' && res.state) {
      const state = parseSharedComputer(res.state, res.state.ownerId) ?? res.state;
      return { mode: 'cloud', state };
    }
    return {
      mode: 'local-fallback',
      state: syncLocalRoster(ownerId, roster),
      reason: res.reason,
    };
  } catch (err) {
    return {
      mode: 'local-fallback',
      state: syncLocalRoster(ownerId, roster),
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function syncLocalRoster(
  ownerId: string,
  roster: { id: string; name: string; specialty?: string }[],
): SharedComputerState {
  const local = loadLocalFamilyComputer(ownerId);
  const synced = registerNeois(local, roster);
  const state = 'error' in synced ? local : synced.state;
  saveLocalFamilyComputer(ownerId, state);
  return state;
}

export interface ProposeInput {
  neoiId: string;
  tool: string;
  args: Record<string, unknown>;
  reason?: string;
  lane?: string;
  roster: { id: string; name: string; specialty?: string }[];
}

/** Propose a job (cloud or local). Nothing runs until approved. */
export async function proposeFamilyJob(
  mode: NeoiCloudMode, ownerId: string,
  state: SharedComputerState, input: ProposeInput,
): Promise<{ state: SharedComputerState; job: NeoiCloudJob }> {
  if (mode === 'cloud') {
    const res = await cloudCall({
      action: 'propose', neoiId: input.neoiId, tool: input.tool,
      args: input.args, reason: input.reason ?? '',
      lane: input.lane ?? 'route1', roster: input.roster,
    });
    if (!res.state || !res.job) throw new Error(res.reason || 'Cloud propose failed.');
    return { state: res.state, job: res.job };
  }
  const proposed = proposeJob(state, input);
  if ('error' in proposed) throw new Error(proposed.error);
  saveLocalFamilyComputer(ownerId, proposed.state);
  return proposed;
}

/**
 * Approve a job. Route-1 jobs execute right away (cloud:
 * serverless; local: this device, web tools via the gated
 * stateless route). Runner jobs stay approved-queued for the
 * Render runner to claim.
 */
export async function approveFamilyJob(
  mode: NeoiCloudMode, ownerId: string,
  state: SharedComputerState, jobId: string,
): Promise<{ state: SharedComputerState; job: NeoiCloudJob; wakeNote?: string }> {
  if (mode === 'cloud') {
    const res = await cloudCall({ action: 'approve', jobId });
    if (!res.state || !res.job) throw new Error(res.reason || 'Cloud approve failed.');
    return { state: res.state, job: res.job, wakeNote: res.wakeNote };
  }
  const approved = approveJob(state, jobId);
  if ('error' in approved) throw new Error(approved.error);
  if (approved.job.lane === 'runner' || approved.job.lane === 'heavy') {
    saveLocalFamilyComputer(ownerId, approved.state);
    return {
      state: approved.state, job: approved.job,
      wakeNote: 'Local fallback: runner/heavy jobs need cloud mode (Supabase signed in) so Render can claim them. Stays approved-queued on this device.',
    };
  }
  // Web tools in local mode run through the gated server route
  // (SSRF guard server-side); files/text/draft run locally.
  if (approved.job.tool === 'web.search' || approved.job.tool === 'web.fetch' || approved.job.tool === 'email.send') {
    try {
      const res = await cloudCall({
        action: 'tool', tool: approved.job.tool,
        neoiId: approved.job.neoiId, args: approved.job.args,
      });
      let baseState = approved.state;
      if (approved.job.tool === 'email.send' && res.sent === false) {
        // Provider env missing: keep an honest local draft.
        const drafted = await executeApprovedJob(
          { ...approved.state, jobs: approved.state.jobs.map((j) =>
            j.id === jobId ? { ...j, tool: 'email.draft' } : j) },
          jobId,
        );
        if (!('error' in drafted)) {
          baseState = {
            ...drafted.state,
            jobs: drafted.state.jobs.map((j) =>
              j.id === jobId ? { ...j, tool: 'email.send', status: 'approved' } : j),
          };
        }
      }
      const done = completeApprovedJob(baseState, jobId, res.output ?? '');
      if ('error' in done) throw new Error(done.error);
      saveLocalFamilyComputer(ownerId, done.state);
      return done;
    } catch (err) {
      const failed = failApprovedJob(
        approved.state, jobId,
        err instanceof Error ? err.message : String(err),
      );
      if ('error' in failed) throw new Error(failed.error);
      saveLocalFamilyComputer(ownerId, failed.state);
      return failed;
    }
  }
  const executed = await executeApprovedJob(approved.state, jobId);
  if ('error' in executed) throw new Error(executed.error);
  saveLocalFamilyComputer(ownerId, executed.state);
  return executed;
}

export async function rejectFamilyJob(
  mode: NeoiCloudMode, ownerId: string,
  state: SharedComputerState, jobId: string, reason = '',
): Promise<{ state: SharedComputerState; job: NeoiCloudJob }> {
  if (mode === 'cloud') {
    const res = await cloudCall({ action: 'reject', jobId, reason });
    if (!res.state || !res.job) throw new Error(res.reason || 'Cloud reject failed.');
    return { state: res.state, job: res.job };
  }
  const rejected = rejectJob(state, jobId, reason);
  if ('error' in rejected) throw new Error(rejected.error);
  saveLocalFamilyComputer(ownerId, rejected.state);
  return rejected;
}

/** 1-click checkpoint request before manual Lightning restart. */
export async function requestFamilyCheckpoint(
  mode: NeoiCloudMode, ownerId: string,
  state: SharedComputerState, jobId: string,
): Promise<{ state: SharedComputerState; job: NeoiCloudJob }> {
  if (mode === 'cloud') {
    const res = await cloudCall({ action: 'heavy-checkpoint-request', jobId });
    if (!res.state || !res.job) throw new Error(res.reason || 'Checkpoint request failed.');
    return { state: res.state, job: res.job };
  }
  const req = requestHeavyCheckpoint(state, jobId);
  if ('error' in req) throw new Error(req.error);
  saveLocalFamilyComputer(ownerId, req.state);
  return req;
}

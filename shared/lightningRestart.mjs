// Lightning free-Studio 4h restart: 1-click checkpoint request +
// open the Lightning page for a MANUAL Restart click by Afraz.
// Never auto-clicks / automates Lightning UI (ToS-safe). After
// the manual restart, Render re-claims the heavy job from its
// checkpoint automatically; the UI polls for that resume.
export const LIGHTNING_STUDIOS_URL =
  'https://platform.lightning.ai/idatacoreinstitute-org/my-studios';
export const LIGHTNING_WARN_MS = 15 * 60 * 1000;
export const LIGHTNING_RESUME_POLL_MS = 15 * 1000;

export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Pure restart plan for one job. No side effects, no clicking. */
export function lightningRestartPlan(job, now = Date.now()) {
  const base = {
    url: LIGHTNING_STUDIOS_URL, manualClickOnly: true, autoClick: false,
    pollMs: LIGHTNING_RESUME_POLL_MS,
    steps: [
      'Checkpoint is requested in the queue (worker saves at its next checkpoint boundary).',
      'Lightning Studios opens — you click Restart yourself. Axlion never auto-clicks it.',
      'Render auto-resumes the heavy job from the checkpoint after the Studio is back.',
    ],
  };
  if (!job || job.lane !== 'heavy') return { ...base, phase: 'not-heavy', msLeft: null, countdown: '', canCheckpoint: false };
  const requestedAt = Number(job.checkpointRequestedAt) || 0;
  const checkpointAt = Number(job.checkpoint?.updatedAt) || 0;
  const checkpointSaved = requestedAt > 0 && checkpointAt >= requestedAt;
  if (job.status === 'done' || job.status === 'failed' || job.status === 'rejected') {
    return { ...base, phase: 'finished', msLeft: null, countdown: '', canCheckpoint: false, checkpointSaved };
  }
  if (job.status === 'approved') {
    return { ...base, phase: 'queued-resume', msLeft: null, countdown: '', canCheckpoint: true,
      checkpointSaved, note: 'Approved-queued: Render claims/resumes it automatically once the Studio is back.' };
  }
  if (job.status !== 'running') {
    return { ...base, phase: 'waiting-approval', msLeft: null, countdown: '', canCheckpoint: false, checkpointSaved };
  }
  const deadline = Number(job.sessionDeadlineAt) || 0;
  const msLeft = deadline ? deadline - now : null;
  const phase = msLeft === null ? 'running-unknown-deadline'
    : msLeft <= 0 ? 'overdue'
    : msLeft <= LIGHTNING_WARN_MS ? 'due-soon' : 'running';
  return { ...base, phase, msLeft, canCheckpoint: true, checkpointSaved,
    countdown: msLeft === null ? '' : formatCountdown(msLeft),
    note: requestedAt && !checkpointSaved
      ? 'Checkpoint requested — waiting for the worker to save it (not saved yet).'
      : checkpointSaved ? 'Checkpoint saved. Safe to click Restart on Lightning.' : '' };
}

/** Next auto-resume poll countdown from a watch start time. */
export function resumePollCountdown(watchStartedAt, now = Date.now()) {
  if (!watchStartedAt) return { msLeft: LIGHTNING_RESUME_POLL_MS, countdown: formatCountdown(LIGHTNING_RESUME_POLL_MS), due: false };
  const elapsed = (now - watchStartedAt) % LIGHTNING_RESUME_POLL_MS;
  const msLeft = LIGHTNING_RESUME_POLL_MS - elapsed;
  return { msLeft, countdown: formatCountdown(msLeft), due: msLeft >= LIGHTNING_RESUME_POLL_MS - 1000 };
}

/** Cluster Lightning computer lane: approval-gated, manual restart only.
 * Approving only opens Lightning Studios for Afraz's own Restart click
 * and points at the Arkons heavy lane for checkpoint/resume jobs.
 * Never auto-clicks, never starts compute by itself. */
export function planLightningComputerLane({ task, approved } = {}) {
  const clean = String(task ?? '').trim();
  const base = { url: LIGHTNING_STUDIOS_URL, manualClickOnly: true, autoClick: false,
    lane: 'heavy', checkpointResume: true,
    note: 'Free Lightning Studio computer lane (4h sessions). Heavy jobs checkpoint and resume; Restart is your manual click, Axlion never auto-clicks Lightning.' };
  if (approved !== true) return { ...base, status: 'awaiting-approval', action: null,
    approvalQuestion: `Open Lightning Studios for the computer lane${clean ? ` ("${clean.slice(0,80)}")` : ''}? You click Restart/start yourself; heavy jobs run approval-gated in Arkons.` };
  return { ...base, status: 'ready', action: { type: 'open-lightning-manual', url: LIGHTNING_STUDIOS_URL, task: clean.slice(0, 1600) } };
}

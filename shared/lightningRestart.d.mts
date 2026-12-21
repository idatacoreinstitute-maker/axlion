export const LIGHTNING_STUDIOS_URL: string;
export const LIGHTNING_WARN_MS: number;
export const LIGHTNING_RESUME_POLL_MS: number;
export function formatCountdown(ms: number): string;
export interface LightningRestartPlan {
  url: string; manualClickOnly: true; autoClick: false; pollMs: number;
  steps: string[]; phase: string; msLeft: number | null; countdown: string;
  canCheckpoint: boolean; checkpointSaved?: boolean; note?: string;
}
export function lightningRestartPlan(job: unknown, now?: number): LightningRestartPlan;
export function resumePollCountdown(watchStartedAt: number, now?: number):
  { msLeft: number; countdown: string; due: boolean };
export function planLightningComputerLane(input?: { task?: string; approved?: boolean }): any;

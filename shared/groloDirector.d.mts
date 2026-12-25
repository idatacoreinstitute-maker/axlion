export const GROLO_DIRECTOR_LABEL: string;
export const DIRECTOR_ROLES: Readonly<{ director: string; camera: string; stills: string; voice: string; altEngine: string }>;
export const GROLO_CLIP_MIN_SECONDS: number;
export const GROLO_CLIP_MAX_SECONDS: number;
export const GROLO_MAX_REFS_PER_CLIP: number;
export const GROLO_DIRECTOR_DEFAULT_DAILY_CAP: number;
export const GROLO_CLOUD_LIST_USD_PER_SECOND: number;
export const GROLO_DIRECTOR_CHECKPOINT_VERSION: number;
export const FICTIONAL_ONLY_NOTE: string;
export const DRIFT_KINDS: readonly string[];
export const CLIP_MODES: readonly string[];
export const CLIP_STATUSES: readonly string[];

export interface DirectorCharacter {
  id: string; name: string; face: string; hair: string; clothes: string;
  voice: string; referenceImageIds: string[];
}
export interface DirectorWorld {
  location: string; timeOfDay: string;
  props: { name: string; heldBy: string }[];
  injuries: string[]; mood: string;
}
export interface DirectorClip {
  index: number; scene: number; durationSeconds: number;
  startSecond?: number; endSecond?: number;
  mode: string; status: string; summary?: string;
  lastFrameId?: string | null;
  drift?: { kind: string; note: string }[];
  driftHistory?: { kind: string; note: string }[];
  attempts?: number; referenceImageIds?: string[];
}
export interface ContinuityLedger {
  version: number; id: string; title: string;
  bible: { premise: string; tone: string; ending: string; neverChange: string[] };
  characters: DirectorCharacter[];
  world: DirectorWorld;
  timeline: { scene: number; clipIndex?: number; summary: string; cut?: boolean }[];
  openThreads: string[];
  lastFrame: { clipIndex: number; frameId: string; scene: number } | null;
  clips: DirectorClip[];
  fictionalOnlyNote: string;
  createdAt: string; updatedAt: string;
  error?: string;
}
export interface DirectorPlan {
  targetSeconds: number; clipCount: number; clipSeconds: number;
  scenes: { scene: number; title: string; summary: string; targetSeconds: number; clipIndexes: number[] }[];
  clips: DirectorClip[];
  error?: string;
}
export interface DailyCapCheck {
  ok: boolean; plannedClips: number; usedToday: number;
  defaultCap: number; effectiveCap: number; explicitlyRaised: boolean;
  remainingToday: number; remainingAfter: number; overBy: number;
  needsExplicitRaise: boolean; error?: string;
}
export interface DirectorBatchEstimate {
  clipCount: number; totalSeconds: number; durations: number[];
  trialActive: boolean; hardStop: boolean; usd: number;
  label: string | null; listUsdPerSecond: number; listUsd: number;
  listLabel: string; cap: DailyCapCheck; capBlocked: boolean;
  fictionalOnlyNote: string; note?: string; error?: string;
}

export function createContinuityLedger(input?: any): ContinuityLedger;
export function planDirectorClips(input?: any): DirectorPlan;
export function checkDailyCap(input?: any): DailyCapCheck;
export function estimateDirectorBatch(input?: any): DirectorBatchEstimate;
export function validateDirectorBatchConfirm(estimate: any, confirmation?: any): any;
export function buildClipPrompt(input?: any): any;
export function updateLedgerAfterClip(ledger: ContinuityLedger, result?: any): any;
export function resolveDrift(ledger: ContinuityLedger, input?: any): any;
export function resumeFromLastGood(ledger: ContinuityLedger, plan?: DirectorPlan | null): any;
export function directorShipCheck(ledger: ContinuityLedger, plan?: DirectorPlan | null): any;
export function serializeDirectorCheckpoint(input?: any): string | { error: string };
export function resumeDirectorCheckpoint(checkpoint: string | object): any;

export const CLUSTER_ROWS: number;
export const CLUSTER_COLS: number;
export const CLUSTER_SLOT_COUNT: number;
export const CLUSTER_TEXT_MODELS: { value: string; label: string }[];
export const CLUSTER_MODEL_VALUES: string[];
export const CLUSTER_ROW_DEFS: {
  key: string;
  label: string;
  job: string;
  lenses: string[];
  role: string;
}[];
export const CLUSTER_CAPS: {
  task: number;
  digest: number;
  digestPerSlot: number;
  output: number;
};
export const CLUSTER_HONEST_NOTE: string;

export interface ClusterSlot {
  id: string;
  row: number;
  col: number;
  lens: string;
  /** One of CLUSTER_MODEL_VALUES, or 'off' (makes no call). */
  model: string;
}

export type ClusterSlotStatus =
  | 'off'
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped'
  | 'stopped';

export interface ClusterSlotResult extends ClusterSlot {
  status: ClusterSlotStatus;
  output: string;
  error: string;
  actualModel: string;
  providerLabel: string;
  elapsedMs: number | null;
}

export interface ClusterRunResult {
  task: string;
  results: ClusterSlotResult[];
  final: { text: string; source: string } | null;
  callsMade: number;
  stopped: boolean;
}

export function defaultClusterSlots(preset?: 'lean' | 'full' | 'clear'): ClusterSlot[];
export function normalizeClusterSlots(input: unknown): ClusterSlot[];
export function activeClusterSlots(slots: unknown): ClusterSlot[];
export function clusterCallCount(slots: unknown): number;
export function clusterDigest(
  results: Partial<ClusterSlotResult>[],
  maxChars?: number,
): string;
export function clusterSlotPrompt(
  task: string,
  slot: ClusterSlot,
  priorResults?: Partial<ClusterSlotResult>[],
): string;
export function finalClusterAnswer(
  results: Partial<ClusterSlotResult>[],
): { text: string; source: string } | null;
export function runClusterOrchestration(options: {
  task: string;
  slots: unknown;
  callSlot: (
    slot: ClusterSlot,
    prompt: string,
    signal?: AbortSignal,
  ) => Promise<{ output: string; actualModel?: string; providerLabel?: string }>;
  signal?: AbortSignal;
  staggerMs?: number;
  onUpdate?: (results: ClusterSlotResult[]) => void;
}): Promise<ClusterRunResult>;

export const CLUSTER_CONDUCTOR: { label:string; role:string; mergeRules:string[] };
export const CLUSTER_GROLO_CELL: { id:string; label:string; role:string; note:string; lengths:number[] };
export function planClusterGroloCell(input?: { prompt?:string; durationSeconds?:number; approved?:boolean }): any;
export function tidyClusterText(text:unknown, maxChars?:number): string;
export function conductorMerge(results: Partial<ClusterSlotResult>[]): { text:string; source:string } | null;

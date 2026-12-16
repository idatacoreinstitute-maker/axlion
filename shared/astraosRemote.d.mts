export const REMOTE_HOSTS: Record<string, { id: string; role: string; cpu: number | null; ramMb: number | null; restartHours: number | null; sleepsWhenIdle: boolean; frameRelay: string; outboundGbPerMonth?: number }>;
export function pickRemoteHost(opts?: { lightningAwake?: boolean; lightningConfigured?: boolean }): { host: string; state: string; wakeVia: string | null };
export const SESSION_STATES: string[];
export function canTransition(from: string, to: string): boolean;
export function latencyBudget(opts?: { rttMs?: number; encodeMs?: number; decodeMs?: number; jitterMs?: number }): { inputToPhotonMs: number; feel: string; estimate: boolean };
export function bandwidthEstimate(opts?: { kbps?: number; hoursPerDay?: number }): { gbPerMonth: number; renderRelayHoursPerMonth: number; renderRelayViable: boolean };
export function dirtyTiles(prev: Uint8Array | null, next: Uint8Array, width: number, height: number, tile?: number): { cols: number; rows: number; tiles: number[]; full: boolean };
export function sanitizeInput(ev: unknown, opts?: { width?: number; height?: number }): Record<string, unknown> | null;
export function restartPlan(opts: { sessionStartedAt: number; now?: number; restartHours?: number; warnMinutes?: number }): { deadline: number; msLeft: number; action: string };

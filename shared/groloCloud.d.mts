export const GROLO_CLOUD_LABEL: string;
export const GROLO_FREE_LABEL: string;
export interface CloudRate { kind: string; creditsPerSecond: number | null; longCreditsPerSecond?: number; flatCredits?: number; maxCredits?: number; usdPerSecond: number }
export const GROLO_CLOUD_RATES: CloudRate[];
export const GROLO_CLOUD_MAX_USD: number;
export const GROLO_CLOUD_MAX_CREDITS: number;
export interface CloudEstimate { kind: string; durationSeconds: number; credits: number | null; usd: number; label: string }
export function cloudEstimate(rate: CloudRate, durationSeconds: number): CloudEstimate;
export function allCloudEstimates(durationSeconds: number): CloudEstimate[];
export function validateGroloCloudRequest(body: unknown, chosen?: { provider: string; maxCredits?: number; estimate: CloudEstimate } | null): any;
export function cloudStatusCopy(rawStatus: string, detail?: string): { status: string; note: string };
export function cloudHttpErrorCopy(httpStatus: number): { status: string; error: string };

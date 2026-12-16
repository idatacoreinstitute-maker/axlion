export const QUOTA_SSD_PATH: string;
export const QUOTA_GUEST_PATH: string;
export const QUOTA_MAX_BYTES: number;
export const QUOTA_REFRESH_MS: number;
export const QUOTA_COPY_COMMAND: string;
export function quotaFetchInit(code?: string): {
  method: string; headers: Record<string, string>;
};
export function shouldRefreshQuota(lastOkAt: number, now?: number): boolean;
export function validateQuotaText(raw: unknown):
  | { ok: true; text: string; bytes: number; lines: number }
  | { ok: false; error: string };

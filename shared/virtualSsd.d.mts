export const SSD_CAPACITY_BYTES: number;
export const SSD_GUEST_DIR: string;
export const SSD_MAX_FILES: number;
export const SSD_MAX_FILE_BYTES: number;
export const SSD_NOTE: string;
export function normalizeSsdPath(raw: unknown): string | null;
export function guestPathFor(relPath: string): string | null;
export function relPathForGuest(guestPath: string): string | null;
export function formatSsdBytes(bytes: number): string;
export function effectiveCapacity(quotaBytes?: number): number;
export interface SsdUsage {
  usedBytes: number; totalBytes: number; freeBytes: number;
  percent: number; fileCount: number;
}
export function ssdUsage(
  records: Array<{ path: string; size: number }>, totalBytes?: number,
): SsdUsage;
export function canFitSsd(
  records: Array<{ path: string; size: number }>,
  incomingBytes: number, replacingBytes?: number, totalBytes?: number,
): boolean;
export function validateSsdFile(
  relPath: string, sizeBytes: number,
  records?: Array<{ path: string; size: number }>, totalBytes?: number,
): { ok: true; path: string } | { ok: false; error: string };
export function sortSsdRecords<T extends { path: string }>(records: T[]): T[];
export function ssdDirsFor(records: Array<{ path: string }>): string[];
export function ssdMkdirCommand(records: Array<{ path: string }>): string;
export const SSD_FIND_START: string;
export const SSD_FIND_END: string;
export function ssdFindCommand(): string;
export function parseSsdFindOutput(text: string): string[] | null;
export function ssdSyncPlan(
  storedRecords: Array<{ path: string; size: number }>,
  guestRelPaths: string[],
): { extract: string[]; missing: string[]; unchangedCount: number };
export const SSD_SEED_README: { path: string; text: string };
export const TINY_SSD_GUEST_DIR: string;
export const SSD_MANIFEST: string;
export function tinyGuestPathFor(relPath: string): string | null;
export function parseSsdManifest(text: string): string[];

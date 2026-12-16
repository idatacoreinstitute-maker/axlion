// After unlock, fetch gated /api/quota?format=text and write it to
// the virtual SSD as quota.txt (tiny-os Quota app: /root/quota.txt,
// SSD mounts at /root there). Best-effort: never blocks unlock or
// boot, never overwrites a good file with an error, code stays in
// the header/memory only. Single-flight + 60s freshness, so the
// unlock call and the AstraOS inject call share one fetch.

import {
  QUOTA_SSD_PATH,
  quotaFetchInit,
  shouldRefreshQuota,
  validateQuotaText,
} from '../shared/quotaWriter.mjs';
import { getMemoryAccessCode } from './lib';
import { putSsdFile, ssdStore, type SsdStore } from './virtualSsd';

export interface QuotaWriteResult {
  ok: boolean;
  bytes: number;
  note: string;
}

let inFlight: Promise<QuotaWriteResult> | null = null;
let lastOkAt = 0;

export function writeQuotaToVirtualSsd(
  store: SsdStore = ssdStore(),
  fetchFn: typeof fetch = fetch,
): Promise<QuotaWriteResult> {
  if (inFlight) return inFlight;
  if (!shouldRefreshQuota(lastOkAt)) {
    return Promise.resolve({ ok: true, bytes: 0, note: 'quota.txt already fresh on virtual SSD.' });
  }
  inFlight = (async (): Promise<QuotaWriteResult> => {
    try {
      const code = getMemoryAccessCode();
      if (!code) return { ok: false, bytes: 0, note: 'Locked — quota.txt not fetched.' };
      const res = await fetchFn('/api/quota?format=text', {
        ...quotaFetchInit(code),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return { ok: false, bytes: 0, note: `Quota fetch failed (${res.status}) — existing quota.txt kept.` };
      }
      const check = validateQuotaText(await res.text());
      if (!check.ok) {
        return { ok: false, bytes: 0, note: `Quota text rejected (${check.error}) — existing quota.txt kept.` };
      }
      const data = new TextEncoder().encode(check.text);
      await putSsdFile(QUOTA_SSD_PATH, data.buffer as ArrayBuffer, store);
      lastOkAt = Date.now();
      return { ok: true, bytes: check.bytes, note: `quota.txt written to virtual SSD (${check.lines} services).` };
    } catch (e) {
      return {
        ok: false, bytes: 0,
        note: `Quota writer failed (${e instanceof Error ? e.message : 'unknown'}) — existing quota.txt kept.`,
      };
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

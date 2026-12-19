// AstraOS virtual SSD (Afraz 2026-12-15): a persistent guest disk
// backed by IndexedDB on this device. Files live in the guest at
// /home/axlion/ssd (injected with v86 create_file, extracted with
// read_file), so AstraOS apps' own file pickers/save dialogs see
// them naturally. The Axlion-side file manager manages ONLY this
// virtual SSD; importing a real device file is a separate,
// explicit action, never the default picker.
//
// Pure logic only — IndexedDB + emulator wiring is src/virtualSsd.ts.

/** Virtual capacity. Real ceiling is the browser storage quota;
 * the UI caps the displayed total at quota when estimate() says
 * less (see effectiveCapacity). */
export const SSD_CAPACITY_BYTES = 4 * 1024 * 1024 * 1024;
export const SSD_GUEST_DIR = '/home/axlion/ssd';
export const SSD_MAX_FILES = 2000;
export const SSD_MAX_FILE_BYTES = 256 * 1024 * 1024;
export const SSD_NOTE =
  'Virtual SSD: files in ~/ssd inside AstraOS persist on this ' +
  'device (IndexedDB) between boots. Everything else in the ' +
  'guest still resets at power off. Save/sync before powering ' +
  'off — Axlion also syncs on Power off.';

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._ -]*$/;

/** Jail a user/guest path to a relative SSD path, or null.
 * No absolute paths, no .., no backslashes, no control chars. */
export function normalizeSsdPath(raw) {
  const text = String(raw ?? '').trim().replace(/\\/g, '/');
  if (!text || text.startsWith('/') || /[\0-\x1f\x7f]/.test(text)) return null;
  const parts = text.split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.length > 8) return null;
  for (const part of parts) {
    if (part === '..' || part.length > 96 || !SEGMENT.test(part)) return null;
  }
  const joined = parts.join('/');
  return joined.length <= 240 ? joined : null;
}

export function guestPathFor(relPath) {
  const rel = normalizeSsdPath(relPath);
  return rel ? `${SSD_GUEST_DIR}/${rel}` : null;
}

/** Guest absolute path -> SSD relative path, or null if outside. */
export function relPathForGuest(guestPath) {
  const text = String(guestPath ?? '').trim();
  if (!text.startsWith(`${SSD_GUEST_DIR}/`)) return null;
  return normalizeSsdPath(text.slice(SSD_GUEST_DIR.length + 1));
}

export function formatSsdBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = n / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
}

/** Displayed total: virtual capacity, capped by real quota. */
export function effectiveCapacity(quotaBytes) {
  const quota = Number(quotaBytes) || 0;
  if (quota > 0 && quota < SSD_CAPACITY_BYTES) return Math.floor(quota);
  return SSD_CAPACITY_BYTES;
}

/** records: [{path, size}] -> {usedBytes, totalBytes, freeBytes,
 * percent, fileCount}. Percent is real, by bytes. */
export function ssdUsage(records, totalBytes = SSD_CAPACITY_BYTES) {
  const list = Array.isArray(records) ? records : [];
  const usedBytes = list.reduce(
    (sum, r) => sum + Math.max(0, Number(r?.size) || 0), 0);
  const total = Math.max(1, Number(totalBytes) || SSD_CAPACITY_BYTES);
  return {
    usedBytes,
    totalBytes: total,
    freeBytes: Math.max(0, total - usedBytes),
    percent: Math.min(100, Math.round((usedBytes / total) * 1000) / 10),
    fileCount: list.length,
  };
}

/** Can `incoming` bytes replace `replacing` bytes within total? */
export function canFitSsd(records, incomingBytes, replacingBytes = 0,
  totalBytes = SSD_CAPACITY_BYTES) {
  const { usedBytes } = ssdUsage(records, totalBytes);
  return usedBytes - Math.max(0, replacingBytes || 0)
    + Math.max(0, incomingBytes || 0) <= totalBytes;
}

export function validateSsdFile(relPath, sizeBytes, records = [],
  totalBytes = SSD_CAPACITY_BYTES) {
  const rel = normalizeSsdPath(relPath);
  if (!rel) return { ok: false, error: 'Invalid SSD file name.' };
  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size < 0) {
    return { ok: false, error: 'Invalid file size.' };
  }
  if (size > SSD_MAX_FILE_BYTES) {
    return { ok: false, error: `File over the ${formatSsdBytes(SSD_MAX_FILE_BYTES)} per-file limit.` };
  }
  const existing = records.find((r) => r.path === rel);
  if (!existing && records.length >= SSD_MAX_FILES) {
    return { ok: false, error: `SSD file limit reached (${SSD_MAX_FILES}).` };
  }
  if (!canFitSsd(records, size, existing?.size ?? 0, totalBytes)) {
    return { ok: false, error: 'Not enough space on the virtual SSD.' };
  }
  return { ok: true, path: rel };
}

export function sortSsdRecords(records) {
  return [...records].sort((a, b) =>
    String(a.path).localeCompare(String(b.path)));
}

/** Directories (relative) that must exist in the guest before
 * injecting these files, shallowest first. */
export function ssdDirsFor(records) {
  const dirs = new Set();
  for (const r of records) {
    const parts = String(r.path).split('/');
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join('/'));
    }
  }
  return [...dirs].sort((a, b) =>
    a.split('/').length - b.split('/').length || a.localeCompare(b));
}

/** Serial command that prepares the guest SSD folder. Root serial
 * console; quoted paths are ours (jailed), never user shell text. */
export function ssdMkdirCommand(records) {
  const dirs = [SSD_GUEST_DIR, ...ssdDirsFor(records)
    .map((d) => `${SSD_GUEST_DIR}/${d}`)];
  const quoted = dirs.map((d) => `'${d}'`).join(' ');
  return `mkdir -p ${quoted} && chown -R axlion:axlion '${SSD_GUEST_DIR}'`
    + ' && echo SSD_MKDIR_DONE';
}

export const SSD_FIND_START = 'SSD_FIND_START';
export const SSD_FIND_END = 'SSD_FIND_END';
export function ssdFindCommand() {
  return `echo ${SSD_FIND_START}; find '${SSD_GUEST_DIR}' -type f 2>/dev/null;`
    + ` echo ${SSD_FIND_END}`;
}

/** Parse serial output between the LAST start/end marker lines
 * (the echoed command itself contains the marker words, but not
 * as whole lines). Returns jailed relative paths, deduped. */
export function parseSsdFindOutput(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim());
  let start = -1;
  let end = -1;
  lines.forEach((line, i) => {
    if (line === SSD_FIND_START) start = i;
    if (line === SSD_FIND_END && start >= 0 && i > start) end = i;
  });
  if (start < 0 || end < 0) return null; // not finished / no shell
  const seen = new Set();
  const paths = [];
  for (const line of lines.slice(start + 1, end)) {
    const rel = relPathForGuest(line);
    if (rel && !seen.has(rel)) { seen.add(rel); paths.push(rel); }
  }
  return paths.slice(0, SSD_MAX_FILES);
}

/** Diff stored manifest vs guest listing for sync-out:
 * extract = in guest (new or changed size unknown -> extract all
 * listed; read_file is the truth), missing = stored but deleted
 * in guest (only pruned when caller confirms a full listing). */
export function ssdSyncPlan(storedRecords, guestRelPaths) {
  const stored = new Map(storedRecords.map((r) => [r.path, r]));
  const guest = new Set(guestRelPaths ?? []);
  return {
    extract: [...guest].sort(),
    missing: [...stored.keys()].filter((p) => !guest.has(p)).sort(),
    unchangedCount: [...guest].filter((p) => stored.has(p)).length,
  };
}

export const SSD_SEED_README = {
  path: 'README-AstraOS-SSD.txt',
  text: 'This is your AstraOS virtual SSD (~/ssd).\n'
    + 'Files saved here persist on this device between boots.\n'
    + 'Everything outside ~/ssd resets when AstraOS powers off.\n'
    + 'Use the SSD button in Axlion to see used/total space,\n'
    + 'sync, or explicitly import/export device files.\n',
};

// Tiny AstraOS: 9p host root mounts at /root/ssd in guest, so
// create_file/read_file paths are '/'+rel. Guest writes a
// manifest (.astra-manifest) listing SSD files for host extract.
export const TINY_SSD_GUEST_DIR = '/root/ssd';
export const SSD_MANIFEST = '.astra-manifest';
export function tinyGuestPathFor(relPath) {
  const rel = normalizeSsdPath(relPath);
  return rel ? `/${rel}` : null;
}
export function parseSsdManifest(text) {
  const seen = new Set(); const paths = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const rel = normalizeSsdPath(line.trim());
    if (rel && rel !== SSD_MANIFEST && !seen.has(rel)) { seen.add(rel); paths.push(rel); }
  }
  return paths.slice(0, SSD_MAX_FILES);
}

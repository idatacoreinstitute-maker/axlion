import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SSD_CAPACITY_BYTES,
  SSD_GUEST_DIR,
  canFitSsd,
  effectiveCapacity,
  formatSsdBytes,
  guestPathFor,
  normalizeSsdPath,
  parseSsdFindOutput,
  relPathForGuest,
  ssdDirsFor,
  ssdFindCommand,
  ssdMkdirCommand,
  ssdSyncPlan,
  ssdUsage,
  validateSsdFile,
} from '../shared/virtualSsd.mjs';

test('ssd path jail rejects escapes and absolutes', () => {
  assert.equal(normalizeSsdPath('notes.txt'), 'notes.txt');
  assert.equal(normalizeSsdPath('docs/my file.pdf'), 'docs/my file.pdf');
  assert.equal(normalizeSsdPath('../etc/passwd'), null);
  assert.equal(normalizeSsdPath('/etc/passwd'), null);
  assert.equal(normalizeSsdPath('a/../../b'), null);
  assert.equal(normalizeSsdPath('a\\b'), 'a/b');
  assert.equal(normalizeSsdPath(''), null);
  assert.equal(normalizeSsdPath('.hidden'), null);
  assert.equal(guestPathFor('a/b.txt'), `${SSD_GUEST_DIR}/a/b.txt`);
  assert.equal(relPathForGuest(`${SSD_GUEST_DIR}/a/b.txt`), 'a/b.txt');
  assert.equal(relPathForGuest('/home/axlion/other.txt'), null);
  assert.equal(relPathForGuest('/etc/passwd'), null);
});

test('ssd usage used/total is real by bytes', () => {
  const usage = ssdUsage(
    [{ path: 'a', size: 1024 }, { path: 'b', size: 2048 }], 10240);
  assert.equal(usage.usedBytes, 3072);
  assert.equal(usage.totalBytes, 10240);
  assert.equal(usage.freeBytes, 7168);
  assert.equal(usage.percent, 30);
  assert.equal(usage.fileCount, 2);
  assert.equal(SSD_CAPACITY_BYTES, 4 * 1024 * 1024 * 1024);
  assert.equal(effectiveCapacity(0), SSD_CAPACITY_BYTES);
  assert.equal(effectiveCapacity(1024), 1024);
  assert.equal(effectiveCapacity(SSD_CAPACITY_BYTES * 2), SSD_CAPACITY_BYTES);
  assert.equal(formatSsdBytes(512), '512 B');
  assert.equal(formatSsdBytes(1536), '1.5 KB');
  assert.equal(formatSsdBytes(4 * 1024 ** 3), '4.0 GB');
});

test('ssd fit + validate enforce capacity and per-file cap', () => {
  const records = [{ path: 'a', size: 900 }];
  assert.equal(canFitSsd(records, 100, 0, 1000), true);
  assert.equal(canFitSsd(records, 101, 0, 1000), false);
  assert.equal(canFitSsd(records, 1000, 900, 1000), true); // replace
  assert.equal(validateSsdFile('b.txt', 50, records, 1000).ok, true);
  assert.equal(validateSsdFile('b.txt', 200, records, 1000).ok, false);
  assert.equal(validateSsdFile('../x', 1, [], 1000).ok, false);
  assert.equal(validateSsdFile('big.bin', 300 * 1024 * 1024, []).ok, false);
});

test('ssd dirs + mkdir command are jailed and ordered', () => {
  const records = [{ path: 'a/b/c.txt' }, { path: 'a/d.txt' }, { path: 'top.txt' }];
  assert.deepEqual(ssdDirsFor(records), ['a', 'a/b']);
  const cmd = ssdMkdirCommand(records);
  assert.match(cmd, /mkdir -p '\/home\/axlion\/ssd' '\/home\/axlion\/ssd\/a' '\/home\/axlion\/ssd\/a\/b'/);
  assert.match(cmd, /SSD_MKDIR_DONE/);
  assert.doesNotMatch(cmd, /;/);
});

test('ssd find parse ignores echoed command, dedupes, jails', () => {
  const out = [
    `echo SSD_FIND_START; find '${SSD_GUEST_DIR}' -type f 2>/dev/null; echo SSD_FIND_END`,
    'SSD_FIND_START',
    `${SSD_GUEST_DIR}/notes.txt`,
    `${SSD_GUEST_DIR}/docs/a.pdf`,
    `${SSD_GUEST_DIR}/notes.txt`,
    '/etc/passwd',
    'SSD_FIND_END',
    'root@astraos:~#',
  ].join('\r\n');
  assert.deepEqual(parseSsdFindOutput(out), ['notes.txt', 'docs/a.pdf']);
  assert.equal(parseSsdFindOutput('no markers'), null);
  assert.equal(parseSsdFindOutput('SSD_FIND_START\n/x'), null);
  assert.match(ssdFindCommand(), /SSD_FIND_START/);
});

test('ssd sync plan extracts guest, prunes only missing', () => {
  const plan = ssdSyncPlan(
    [{ path: 'keep.txt', size: 1 }, { path: 'gone.txt', size: 1 }],
    ['keep.txt', 'new.txt']);
  assert.deepEqual(plan.extract, ['keep.txt', 'new.txt']);
  assert.deepEqual(plan.missing, ['gone.txt']);
  assert.equal(plan.unchangedCount, 1);
});

test('ssd UI is SSD-only manager, device import explicit separate', () => {
  const panel = readFileSync(new URL('../src/VirtualSsdPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /used of/);
  assert.match(panel, /Import from device \(explicit\)/);
  assert.match(panel, /Export to device/);
  assert.match(panel, /AstraOS pickers only see ~\/ssd/);
  // Exactly one device file input, behind the explicit import.
  assert.equal((panel.match(/type="file"/g) ?? []).length, 1);
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  assert.match(app, /injectSsdToGuest/);
  assert.match(app, /extractSsdFromGuest/);
  assert.match(app, /💾 SSD/);
  assert.doesNotMatch(app, /Nothing is saved between boots/);
  const store = readFileSync(new URL('../src/virtualSsd.ts', import.meta.url), 'utf8');
  assert.match(store, /axlion-astraos-ssd/);
  assert.match(store, /create_file/);
  assert.match(store, /read_file/);
});

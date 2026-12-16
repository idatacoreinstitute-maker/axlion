// quota.txt writer: gated text -> virtual SSD quota.txt
// (/root/quota.txt in tiny-os). Pure logic + wiring asserts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  QUOTA_COPY_COMMAND,
  QUOTA_GUEST_PATH,
  QUOTA_SSD_PATH,
  quotaFetchInit,
  shouldRefreshQuota,
  validateQuotaText,
} from '../shared/quotaWriter.mjs';
import { quotaText } from '../netlify/lib/quota.mjs';

test('quota writer: real quotaText round-trips validation', () => {
  const text = quotaText({ services: [
    { label: 'Groq', used: null, total: null, unit: null, note: 'unknown — no usage API' },
    { label: 'Kaggle GPU', used: 5, total: 10, unit: 'gpu-seconds', note: 'refresh x' },
  ] });
  const check = validateQuotaText(text);
  assert.equal(check.ok, true);
  assert.equal(check.lines, 2);
  assert.ok(check.text.endsWith('\n'));
  assert.equal(QUOTA_SSD_PATH, 'quota.txt');
  assert.equal(QUOTA_GUEST_PATH, '/root/quota.txt');
});

test('quota writer: error/HTML/JSON never overwrites good file', () => {
  for (const bad of ['', '{"error":"nope"}', '<html>hi</html>',
    'Groq|1|2', 'a|1|2|u|n\x07', 'x'.repeat(20_000)]) {
    assert.equal(validateQuotaText(bad).ok, false, JSON.stringify(bad.slice(0, 20)));
  }
});

test('quota writer: code in header only, 60s freshness', () => {
  assert.deepEqual(quotaFetchInit('sekret'),
    { method: 'GET', headers: { 'x-axlion-access-code': 'sekret' } });
  assert.deepEqual(quotaFetchInit(''), { method: 'GET', headers: {} });
  assert.equal(shouldRefreshQuota(0, 1000), true);
  assert.equal(shouldRefreshQuota(1000, 30_000), false);
  assert.equal(shouldRefreshQuota(1000, 61_000), true);
  assert.match(QUOTA_COPY_COMMAND, /ssd\/quota\.txt' \/root\/quota\.txt/);
});

test('quota writer wiring: after unlock + before SSD inject', () => {
  const writer = readFileSync(new URL('../src/quotaWriter.ts', import.meta.url), 'utf8');
  assert.match(writer, /\/api\/quota\?format=text/);
  assert.match(writer, /getMemoryAccessCode/);
  assert.match(writer, /putSsdFile\(QUOTA_SSD_PATH/);
  assert.match(writer, /existing quota\.txt kept/);
  assert.doesNotMatch(writer, /localStorage|sessionStorage/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /gate === 'unlocked'[\s\S]{0,200}writeQuotaToVirtualSsd\(\)/);
  const linux = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  const writeAt = linux.indexOf('await writeQuotaToVirtualSsd()');
  const injectAt = linux.indexOf('await injectSsdToGuest(emu)');
  assert.ok(writeAt > 0 && injectAt > writeAt, 'quota written before inject');
  assert.match(linux, /QUOTA_COPY_COMMAND/);
});

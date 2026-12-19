import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessLink } from '../shared/linkProtector.mjs';

test('normal and official links pass without warning', () => {
  for (const u of [
    'https://example.com',
    'https://www.google.com/search?q=cats',
    'https://accounts.google.com/ServiceLogin?service=youtube',
    'https://www.paypal.com/signin',
    'https://en.wikipedia.org/wiki/Cat',
    'example.com/page',
  ]) {
    const a = assessLink(u);
    assert.equal(a.level, 'safe', `${u} scored ${a.score}: ${JSON.stringify(a.reasons)}`);
    assert.equal(a.shouldWarn, false);
  }
});

test('fake brand login is danger', () => {
  const a = assessLink('https://paypal-secure-login.verify-account.xyz/signin');
  assert.equal(a.level, 'danger');
  assert.ok(a.reasons.some((r) => r.code === 'brand-impersonation'));
  const leet = assessLink('https://paypa1-login.top/verify');
  assert.equal(leet.shouldWarn, true);
  assert.ok(leet.reasons.some((r) => r.code === 'brand-impersonation'));
});

test('executable and double-extension downloads warn as virus pattern', () => {
  const exe = assessLink('https://files.example.net/invoice.pdf.exe');
  assert.equal(exe.level, 'danger');
  assert.ok(exe.reasons.some((r) => r.code === 'executable-download'));
  assert.ok(exe.reasons.some((r) => r.code === 'double-extension'));
  assert.equal(assessLink('https://example.com/setup.msi').shouldWarn, true);
  // Even an official host cannot silently serve an installer.
  assert.equal(assessLink('https://www.google.com/chrome.exe').shouldWarn, true);
});

test('dangerous schemes, shorteners, IP hosts, credentials trick', () => {
  assert.equal(assessLink('javascript:alert(1)').level, 'danger');
  assert.equal(assessLink('data:text/html;base64,PHNjcmlwdD4=').level, 'danger');
  assert.equal(assessLink('file:///etc/passwd').level, 'danger');
  assert.equal(assessLink('https://bit.ly/3abcXYZ').shouldWarn, true);
  assert.equal(assessLink('http://185.220.10.4/login').level, 'danger');
  const at = assessLink('https://google.com@evil-host.example/login');
  assert.equal(at.shouldWarn, true);
  assert.ok(at.reasons.some((r) => r.code === 'credentials'));
});

test('browser panel warns before opening address-bar and page links', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /assessLink/);
  assert.match(app, /linkWarning/);
  assert.match(app, /Don't open/);
  assert.match(app, /Open anyway/);
  assert.match(app, /guardedBrowse\(browserUrl\)/);
  assert.match(app, /guardedBrowse\(link\.href\)/);
  // Honest scope, and never branded Anti-Ultron (scrapped 2026-12-18).
  assert.match(app, /not an antivirus scan/);
  assert.doesNotMatch(app, /Anti-Ultron|antiUltron/i);
});

// Accountless headless browser tests: URL/SSRF validation, action
// parsing, DNS-rebinding guard, and the security gate. Mocked — no real
// Chromium launch, no network, no spend.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  checkResolvedHost,
  isBlockedHost,
  normalizeBrowseRequest,
  validateBrowseUrl,
} from '../netlify/lib/browse.mjs';
import { handler as browse } from '../netlify/functions/browse.mjs';

test('validateBrowseUrl: accepts public http/https', () => {
  assert.equal(validateBrowseUrl('https://example.com/page').url, 'https://example.com/page');
  assert.equal(validateBrowseUrl('http://en.wikipedia.org/wiki/Cat').error, undefined);
});

test('validateBrowseUrl: blocks private, loopback, metadata, local hosts', () => {
  for (const url of [
    'http://localhost:3000/',
    'http://127.0.0.1/admin',
    'http://10.0.0.5/',
    'http://172.16.1.1/',
    'http://192.168.1.1/router',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[fe80::1]/',
    'http://[fd00::1]/',
    'https://metadata.google.internal/',
    'https://printer.local/',
    'https://db.internal/',
  ]) {
    assert.match(validateBrowseUrl(url).error, /Blocked host/, url);
  }
});

test('validateBrowseUrl: blocks non-http schemes and embedded credentials', () => {
  assert.match(validateBrowseUrl('file:///etc/passwd').error, /Only http\/https/);
  assert.match(validateBrowseUrl('javascript:alert(1)').error, /Only http\/https/);
  assert.match(
    validateBrowseUrl('https://user:pass@example.com/').error,
    /accountless engine/,
  );
  assert.match(validateBrowseUrl('not a url').error, /Not a valid URL/);
  assert.match(validateBrowseUrl('').error, /Enter a URL/);
});

test('isBlockedHost: public hosts pass', () => {
  assert.equal(isBlockedHost('example.com'), false);
  assert.equal(isBlockedHost('8.8.8.8'), false);
  assert.equal(isBlockedHost('172.32.0.1'), false);
});

test('checkResolvedHost: DNS answers pointing private are blocked', async () => {
  const evil = async () => [{ address: '127.0.0.1', family: 4 }];
  assert.match(await checkResolvedHost('evil.example', evil), /resolves to a private address/);
  const good = async () => [{ address: '93.184.216.34', family: 4 }];
  assert.equal(await checkResolvedHost('example.com', good), null);
  const broken = async () => {
    throw new Error('ENOTFOUND');
  };
  assert.match(await checkResolvedHost('nope.example', broken), /Could not resolve/);
});

test('normalizeBrowseRequest: goto defaults + clamps', () => {
  const { request } = normalizeBrowseRequest({ url: 'https://example.com', waitMs: 99999 });
  assert.equal(request.action, 'goto');
  assert.equal(request.waitMs, 5000);
  assert.equal(request.scrollY, 0);
});

test('normalizeBrowseRequest: click needs selector or coords, coords clamped to viewport', () => {
  assert.match(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'click' }).error,
    /click needs/,
  );
  const { request } = normalizeBrowseRequest({
    url: 'https://example.com',
    action: 'click',
    x: 99999,
    y: -5,
  });
  assert.equal(request.x, 1279);
  assert.equal(request.y, 0);
});

test('normalizeBrowseRequest: type needs text + target, text capped', () => {
  assert.match(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'type', selector: '#q' }).error,
    /needs text/,
  );
  assert.match(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'type', text: 'hi' }).error,
    /selector or x\/y/,
  );
  assert.match(
    normalizeBrowseRequest({
      url: 'https://example.com',
      action: 'type',
      selector: '#q',
      text: 'x'.repeat(501),
    }).error,
    /500 characters/,
  );
  const { request } = normalizeBrowseRequest({
    url: 'https://example.com',
    action: 'type',
    selector: '#q',
    text: 'cats',
    submit: true,
  });
  assert.equal(request.text, 'cats');
  assert.equal(request.submit, true);
});

test('normalizeBrowseRequest: key action accepts named keys, rejects others', () => {
  for (const key of ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowDown']) {
    const { request } = normalizeBrowseRequest({
      url: 'https://example.com',
      action: 'key',
      key,
      x: 100,
      y: 200,
    });
    assert.equal(request.key, key);
    assert.equal(request.x, 100);
  }
  assert.match(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'key', key: 'F12' }).error,
    /key must be one of/,
  );
  assert.match(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'key' }).error,
    /key must be one of/,
  );
  // Key without a target is allowed (arrows/Escape on the page itself).
  assert.equal(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'key', key: 'Escape' })
      .request.key,
    'Escape',
  );
});

test('normalizeBrowseRequest: unknown action rejected exactly', () => {
  assert.match(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'login' }).error,
    /Unknown browse action "login"/,
  );
});

const post = (body, headers = {}) => ({
  httpMethod: 'POST',
  headers,
  body: JSON.stringify(body),
});

test('browse handler: fail-closed when security code not set', async () => {
  delete process.env.AXLION_ACCESS_CODE;
  const res = await browse(post({ url: 'https://example.com' }));
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).codeConfigured, false);
});

test('browse handler: wrong code blocked, right code reaches validation', async () => {
  process.env.AXLION_ACCESS_CODE = 'test-code';
  const wrong = await browse(
    post({ url: 'https://example.com' }, { 'x-axlion-access-code': 'nope' }),
  );
  assert.equal(wrong.statusCode, 401);
  // Blocked URL is rejected before any Chromium launch.
  const blockedUrl = await browse(
    post({ url: 'http://127.0.0.1/' }, { 'x-axlion-access-code': 'test-code' }),
  );
  assert.equal(blockedUrl.statusCode, 400);
  assert.match(JSON.parse(blockedUrl.body).error, /Blocked host/);
  delete process.env.AXLION_ACCESS_CODE;
});

test('browse handler: GET rejected', async () => {
  const res = await browse({ httpMethod: 'GET', headers: {}, body: null });
  assert.equal(res.statusCode, 405);
});

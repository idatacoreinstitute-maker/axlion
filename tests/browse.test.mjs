// Alta controlled login browser tests: URL/SSRF validation, action
// parsing, session jar validation, DNS-rebinding guard, and the
// security gate. Mocked — no real Chromium launch, no network, no spend.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  checkResolvedHost,
  isBlockedHost,
  jarCookiesFromCollected,
  normalizeBrowseRequest,
  normalizeSession,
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
    /Log in through Alta/,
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


test('normalizeSession: empty/missing jar is fine', () => {
  assert.deepEqual(normalizeSession(undefined).session, { cookies: [], localStorage: {} });
  assert.deepEqual(normalizeSession(null).session, { cookies: [], localStorage: {} });
});

test('normalizeSession: valid cookies + localStorage round-trip', () => {
  const { session, error } = normalizeSession({
    cookies: [{
      name: 'sid', value: 'abc', domain: '.example.com', path: '/',
      secure: true, httpOnly: true, sameSite: 'Lax', expires: 1893456000,
    }],
    localStorage: { 'https://example.com': { theme: 'dark' } },
  });
  assert.equal(error, undefined);
  assert.equal(session.cookies[0].name, 'sid');
  assert.equal(session.localStorage['https://example.com'].theme, 'dark');
});

test('normalizeSession: caps and tamper guards', () => {
  const cookie = (over) => ({
    name: 'sid', value: 'v', domain: 'example.com', path: '/', secure: true, ...over,
  });
  // Too many cookies / oversized value / bad name / blocked domain
  assert.match(normalizeSession({ cookies: Array(201).fill(cookie()) }).error, /too many cookies/);
  assert.match(normalizeSession({ cookies: [cookie({ value: 'x'.repeat(4097) })] }).error, /too large/);
  assert.match(normalizeSession({ cookies: [cookie({ name: 'bad;name' })] }).error, /invalid name/);
  assert.match(normalizeSession({ cookies: [cookie({ domain: '127.0.0.1' })] }).error, /blocked domain/);
  assert.match(normalizeSession({ cookies: [cookie({ domain: 'db.internal' })] }).error, /blocked domain/);
  // __Host- / __Secure- prefix tampering
  assert.match(
    normalizeSession({ cookies: [cookie({ name: '__Host-sid', domain: '.example.com' })] }).error,
    /__Host-/,
  );
  assert.match(
    normalizeSession({ cookies: [cookie({ name: '__Host-sid', path: '/app' })] }).error,
    /__Host-/,
  );
  assert.match(
    normalizeSession({ cookies: [cookie({ name: '__Secure-sid', secure: false })] }).error,
    /__Secure-/,
  );
  assert.equal(
    normalizeSession({ cookies: [cookie({ name: '__Host-sid' })] }).error,
    undefined,
  );
  // sameSite=None without Secure
  assert.match(
    normalizeSession({ cookies: [cookie({ sameSite: 'None', secure: false })] }).error,
    /sameSite=None must be Secure/,
  );
  // localStorage origin guards
  assert.match(
    normalizeSession({ localStorage: { 'http://127.0.0.1': { a: 'b' } } }).error,
    /not an allowed/,
  );
  assert.match(
    normalizeSession({ localStorage: { 'https://example.com/path': { a: 'b' } } }).error,
    /not an allowed/,
  );
  assert.match(
    normalizeSession({ localStorage: { 'https://example.com': { k: 'x'.repeat(8193) } } }).error,
    /too large/,
  );
});

test('normalizeBrowseRequest: session jar rides along, bad jar rejected', () => {
  const { request } = normalizeBrowseRequest({
    url: 'https://example.com',
    session: { cookies: [{ name: 'sid', value: 'v', domain: 'example.com', path: '/', secure: true }] },
  });
  assert.equal(request.session.cookies.length, 1);
  assert.match(
    normalizeBrowseRequest({
      url: 'https://example.com',
      session: { cookies: [{ name: 'sid', value: 'v', domain: 'localhost', path: '/' }] },
    }).error,
    /blocked domain/,
  );
});

test('normalizeBrowseRequest: atomic multi-field type for Alta login', () => {
  const { request } = normalizeBrowseRequest({
    url: 'https://example.com/login',
    action: 'type',
    submit: true,
    fields: [
      { selector: 'input[type="email"]', text: 'a@axlionbot.anonaddy.me' },
      { selector: 'input[type="password"]', text: 'hunter2-example' },
    ],
  });
  assert.equal(request.fields.length, 2);
  assert.equal(request.submit, true);
  assert.match(
    normalizeBrowseRequest({ url: 'https://example.com', action: 'type', fields: [] }).error,
    /1-4/,
  );
  assert.match(
    normalizeBrowseRequest({
      url: 'https://example.com', action: 'type',
      fields: [{ selector: '#pw', text: '' }],
    }).error,
    /needs text/,
  );
  // Errors never echo field text (password safety).
  const err = normalizeBrowseRequest({
    url: 'https://example.com', action: 'type',
    fields: [{ selector: '', text: 'hunter2-example' }],
  }).error;
  assert.equal(err.includes('hunter2'), false);
});

test('jarCookiesFromCollected: keeps valid, drops blocked/oversized', () => {
  const jar = jarCookiesFromCollected([
    { name: 'sid', value: 'v', domain: 'example.com', path: '/', secure: true, httpOnly: true, expires: -1 },
    { name: 'evil', value: 'v', domain: '127.0.0.1', path: '/', secure: false },
    { name: 'big', value: 'x'.repeat(5000), domain: 'example.com', path: '/', secure: true },
  ]);
  assert.equal(jar.length, 1);
  assert.equal(jar[0].name, 'sid');
  assert.equal(jar[0].expires, undefined); // session cookie, no expiry
});

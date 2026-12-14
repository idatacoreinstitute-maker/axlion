// No-refresh browser + OAuth PLUS Alta tests. Pure logic only —
// no Chromium launch, no network, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  altaChoiceLabel,
  altaConfirmWarning,
  canConfirmAlta,
  coalesceScrollY,
  detectOAuthProviders,
  isDuplicateBrowseClick,
  mergeSessionJar,
  nextAddressBarValue,
  oauthClickSelector,
  screenshotSwap,
  ALTA_OAUTH_WARNING,
} from '../src/lib.ts';
import { detectOAuthButtons, normalizeBrowseRequest } from '../netlify/lib/browse.mjs';

test('oauth detection: server buttons, dedupe, cap, href guard', () => {
  const out = detectOAuthButtons([
    { text: 'Continue with Google', href: 'https://accounts.google.com/o/oauth2' },
    { text: 'Continue with Google', href: '' },
    { text: 'Sign in with GitHub', href: 'https://github.com/login/oauth' },
    { text: 'Continue with Email', href: '' },
    { text: 'Log in', href: '' },
    { text: 'Continue with Apple', href: 'http://127.0.0.1/evil' },
  ]);
  assert.deepEqual(out.map((o) => o.provider), ['Google', 'GitHub', 'Apple']);
  assert.equal(out[0].href, 'https://accounts.google.com/o/oauth2');
  assert.equal(out[2].href, undefined); // blocked host href dropped
});

test('oauth detection: client links/text fallback', () => {
  const fromLinks = detectOAuthProviders({
    links: [{ text: 'Continue with Discord', href: 'https://discord.com/oauth2' }],
    text: 'Continue with Google',
  });
  assert.deepEqual(fromLinks.map((o) => o.provider), ['Discord']);
  const fromText = detectOAuthProviders({ text: 'Welcome. Sign up with GitHub or email.' });
  assert.deepEqual(fromText.map((o) => o.provider), ['GitHub']);
  assert.equal(detectOAuthProviders(null).length, 0);
  assert.equal(detectOAuthProviders({ text: 'Continue with Email' }).length, 0);
});

test('oauth picker route: choice, confirm, warning, label', () => {
  const choice = { kind: 'oauth', provider: 'Google', label: 'Continue with Google' };
  assert.equal(canConfirmAlta(choice), true);
  assert.equal(canConfirmAlta({ kind: 'oauth', provider: '', label: '' }), false);
  assert.equal(altaConfirmWarning(choice), ALTA_OAUTH_WARNING);
  assert.match(ALTA_OAUTH_WARNING, /No alias is created/);
  assert.match(ALTA_OAUTH_WARNING, /CAPTCHA\/2FA/);
  assert.equal(altaChoiceLabel(choice), 'Continue with Google');
  assert.equal(altaChoiceLabel({ kind: 'new' }), 'Create a new alias');
  assert.equal(oauthClickSelector('Continue with Google'), '::-p-text(Continue with Google)');
});

test('no-refresh: duplicate tap guard, wheel coalesce, address bar', () => {
  const first = { x: 100, y: 200, url: 'https://example.com/', at: 1000 };
  assert.equal(isDuplicateBrowseClick(first, { ...first, x: 104, at: 1200 }), true);
  assert.equal(isDuplicateBrowseClick(first, { ...first, x: 300, at: 1200 }), false);
  assert.equal(isDuplicateBrowseClick(first, { ...first, at: 2000 }), false);
  assert.equal(
    isDuplicateBrowseClick(first, { ...first, url: 'https://example.com/a', at: 1100 }),
    false,
  );
  assert.equal(coalesceScrollY(500, 240), 740);
  assert.equal(coalesceScrollY(100, -999), 0);
  assert.equal(nextAddressBarValue('typing…', 'https://x.com/', true), 'typing…');
  assert.equal(nextAddressBarValue('old', 'https://x.com/', false), 'https://x.com/');
});

test('no-refresh: screenshot swaps in place, old frame under until decode', () => {
  const swapping = screenshotSwap('data:old', 'data:new', false);
  assert.equal(swapping.underSrc, 'data:old');
  assert.equal(swapping.topOpacity, 0);
  const decoded = screenshotSwap('data:old', 'data:new', true);
  assert.equal(decoded.topOpacity, 1);
  const first = screenshotSwap(null, 'data:new', false);
  assert.equal(first.underSrc, null);
  assert.equal(first.topOpacity, 1);
});

test('no-refresh: click actions settle less than goto server-side', () => {
  const gotoReq = normalizeBrowseRequest({ url: 'https://example.com' }).request;
  const clickReq = normalizeBrowseRequest({
    url: 'https://example.com', action: 'click', x: 10, y: 10,
  }).request;
  assert.equal(gotoReq.waitMs, 800);
  assert.equal(clickReq.waitMs, 300);
});

test('session capture caps: merged jar capped at 200 cookies', () => {
  const cookies = Array.from({ length: 250 }, (_, i) => ({
    name: `c${i}`, value: 'v', domain: 'example.com', path: '/',
    secure: true, httpOnly: true,
  }));
  const merged = mergeSessionJar(
    { cookies: [], localStorage: {} },
    { cookies, localStorage: { 'https://example.com': { a: 'b' } } },
  );
  assert.equal(merged.cookies.length, 200);
  assert.equal(merged.localStorage['https://example.com'].a, 'b');
});

test('source guards: no 5s click navigation wait, oauth in picker + directive', () => {
  const browseFn = readFileSync(new URL('../netlify/functions/browse.mjs', import.meta.url), 'utf8');
  assert.match(browseFn, /waitAfterAction/);
  assert.doesNotMatch(browseFn, /timeout: 5_000 \}\)\s*\n\s*\.catch/);
  assert.match(browseFn, /oauthProviders: detectOAuthButtons/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /OAuth PLUS Alta/);
  assert.match(app, /enterOAuth/);
  assert.match(app, /screenshotSwap\(prevScreenshotSrc/);
  const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(chat, /OAUTH PLUS ALTA/);
});

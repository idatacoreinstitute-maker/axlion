// Alta picker logic tests. Pure functions from src/lib.ts (type-stripped).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  adoptUntagged,
  altaConfirmWarning,
  altaPageKind,
  altaTabBlocked,
  altaSubmitSafe,
  canConfirmAlta,
  clearSessionForUrl,
  identityCookieValue,
  looksLikeLoginPage,
  looksLikeSignupPage,
  mergeSessionJar,
  parseIdentityCookie,
  scopeToOwner,
  sessionOrigins,
  sessionStatusForUrl,
  ALTA_SESSION_WARNING,
  ALTA_NEW_ALIAS_WARNING,
  ALTA_EXISTING_ALIAS_WARNING,
  ALTA_TAB_BLOCKED_NOTE,
  ALTA_TAB_TARGET,
} from '../src/lib.ts';

test('no choice cannot confirm, no warning', () => {
  assert.equal(canConfirmAlta(null), false);
  assert.equal(altaConfirmWarning(null), null);
});

test('new alias warns it takes addy plan space', () => {
  assert.equal(canConfirmAlta({ kind: 'new' }), true);
  assert.match(altaConfirmWarning({ kind: 'new' }), /takes space on your addy plan/);
  assert.ok(altaConfirmWarning({ kind: 'new' }).startsWith(ALTA_NEW_ALIAS_WARNING));
  assert.match(ALTA_NEW_ALIAS_WARNING, /takes space on your addy plan/);
  assert.match(ALTA_NEW_ALIAS_WARNING, /10 shared-domain aliases, 10MB/);
});

test('existing alias warns no new space, needs a real email', () => {
  assert.equal(canConfirmAlta({ kind: 'existing', email: 'a@axlionbot.anonaddy.me' }), true);
  assert.equal(canConfirmAlta({ kind: 'existing', email: 'not-an-email' }), false);
  assert.ok(
    altaConfirmWarning({ kind: 'existing', email: 'a@axlionbot.anonaddy.me' })
      .startsWith(ALTA_EXISTING_ALIAS_WARNING),
  );
  assert.match(ALTA_EXISTING_ALIAS_WARNING, /no new space/);
});

test('signup page detection needs signup + email', () => {
  assert.equal(looksLikeSignupPage(null), false);
  assert.equal(
    looksLikeSignupPage({ url: 'https://x.example/signup', title: 'Sign Up', text: 'Email address' }),
    true,
  );
  assert.equal(
    looksLikeSignupPage({ url: 'https://x.example/', title: 'Home', text: 'Email us' }),
    false,
  );
  assert.equal(
    looksLikeSignupPage({ url: 'https://x.example/register', title: 'Register', text: 'Username' }),
    false,
  );
});

test('submit only when form looks email-only', () => {
  assert.equal(altaSubmitSafe({ text: 'Sign up with your email' }), true);
  assert.equal(altaSubmitSafe({ text: 'Email Password Create account' }), false);
  assert.equal(altaSubmitSafe(null), true);
});

test('Alta opens a plain about:blank TAB, not an OS window/popup', () => {
  // Afraz correction: "A ABOUT BLANK TAB NOT A FULL ANOTHER WINDOW IN
  // THE REAL OPERATING SYSTEM" — plain '_blank', no popup/size features.
  assert.equal(ALTA_TAB_TARGET, '_blank');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const chat = readFileSync(
    new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  // Opener is exactly a plain new tab: no third features argument, so
  // no 'popup', no width/height, no noopener/noreferrer severing the
  // opener's document access to the picker tab.
  assert.match(app, /window\.open\('about:blank', ALTA_TAB_TARGET\)/);
  assert.doesNotMatch(app, /window\.open\([^)]*popup/);
  assert.doesNotMatch(app + lib, /axlion-alta|popup,width|width=520|height=640/);
  assert.doesNotMatch(app, /window\.open\([^)]*(noopener|noreferrer)/);
  // One Alta tab per request: an already-open tab is focused, not
  // duplicated; closing the tab manually still resolves cancelled
  // via the closed-poll, and confirm/cancel close the tab.
  assert.match(app, /existingTab\.focus\(\)/);
  assert.match(app, /win\.closed && !altaSettledRef\.current/);
  assert.match(app, /settleAlta\(null\)/);
  assert.match(app, /closeAltaTab\(\)/);
  // User-facing copy says tab, never Alta window.
  assert.match(app, /about:blank · Alta tab/);
  assert.match(app, /new about:blank tab/);
  assert.doesNotMatch(app + readme + chat, /Alta window|about:blank window/);
  assert.match(readme, /plain new browser tab at\s+about:blank/);
  // window.open returns null / closed tab when a blocker stops it;
  // fallback note tells him to allow popups/new tabs.
  assert.equal(altaTabBlocked(null), true);
  assert.equal(altaTabBlocked(undefined), true);
  assert.equal(altaTabBlocked({ closed: true }), true);
  assert.equal(altaTabBlocked({ closed: false }), false);
  assert.match(ALTA_TAB_BLOCKED_NOTE, /New tab blocked/);
  assert.match(ALTA_TAB_BLOCKED_NOTE, /popups\/new tabs/);
  assert.match(ALTA_TAB_BLOCKED_NOTE, /about:blank tab/);
});

import { altaTriggerSite, SIDEBAR_VIEWS } from '../src/lib.ts';
import { ASTRAOS_APPS } from '../src/astraos.ts';

const signupPage = {
  url: 'https://app.example.com/register',
  title: 'Create account',
  text: 'Sign up Email address Password',
};
const homePage = {
  url: 'https://example.com/',
  title: 'Home',
  text: 'Welcome to Example. Read our story.',
};

test('sidebar is one AstraOS button, no Alta/Email option anywhere', () => {
  assert.equal(SIDEBAR_VIEWS.includes('email'), false);
  assert.equal(SIDEBAR_VIEWS.includes('alta'), false);
  // Every AstraOS feature combines into ONE sidebar button; the apps
  // themselves live as icons/windows inside the AstraOS desktop.
  assert.deepEqual([...SIDEBAR_VIEWS], ['astraos']);
  assert.deepEqual([...ASTRAOS_APPS],
    ['cluster', 'animatus', 'selfheal', 'neois', 'maker', 'browser', 'terminal', 'linux', 'appstore', 'minicad', 'files', 'settings']);
  assert.equal(ASTRAOS_APPS.includes('alta'), false);
  assert.equal(ASTRAOS_APPS.includes('email'), false);
});

test('Alta appears only when a Sign Up click lands on a signup page', () => {
  assert.equal(
    altaTriggerSite({ action: 'click', origin: 'user', previous: homePage, page: signupPage }),
    'app.example.com',
  );
  // AI browse landing on signup also triggers.
  assert.equal(
    altaTriggerSite({ action: 'goto', origin: 'ai', previous: null, page: signupPage }),
    'app.example.com',
  );
});

test('no Alta prompt on ordinary pages or address-bar navigation', () => {
  assert.equal(
    altaTriggerSite({ action: 'click', origin: 'user', previous: null, page: homePage }),
    null,
  );
  assert.equal(
    altaTriggerSite({ action: 'goto', origin: 'user', previous: null, page: signupPage }),
    null,
  );
  assert.equal(
    altaTriggerSite({ action: 'scroll', origin: 'user', previous: null, page: signupPage }),
    null,
  );
  assert.equal(
    altaTriggerSite({ action: 'type', origin: 'internal', previous: null, page: signupPage }),
    null,
  );
});

test('no re-prompt inside signup page, when staged, or same URL twice', () => {
  assert.equal(
    altaTriggerSite({ action: 'click', origin: 'user', previous: signupPage, page: signupPage }),
    null,
  );
  assert.equal(
    altaTriggerSite({
      action: 'click', origin: 'user', previous: homePage, page: signupPage,
      hasStagedAlias: true,
    }),
    null,
  );
  assert.equal(
    altaTriggerSite({
      action: 'click', origin: 'user', previous: homePage, page: signupPage,
      alreadyPromptedUrl: signupPage.url,
    }),
    null,
  );
});


const loginPage = {
  url: 'https://app.example.com/login',
  title: 'Log In',
  text: 'Welcome back Email address Password Log in',
};

test('login page detection + Alta page kind', () => {
  assert.equal(looksLikeLoginPage(loginPage), true);
  assert.equal(looksLikeLoginPage(homePage), false);
  assert.equal(altaPageKind(signupPage), 'signup');
  assert.equal(altaPageKind(loginPage), 'login');
  assert.equal(altaPageKind(homePage), null);
});

test('Alta appears on Log In click too; staged alias still prompts for login', () => {
  assert.equal(
    altaTriggerSite({ action: 'click', origin: 'user', previous: homePage, page: loginPage }),
    'app.example.com',
  );
  assert.equal(
    altaTriggerSite({ action: 'goto', origin: 'ai', previous: null, page: loginPage }),
    'app.example.com',
  );
  // Staged alias auto-enters on signup, but login needs the password
  // typed in Alta — so it still prompts.
  assert.equal(
    altaTriggerSite({
      action: 'click', origin: 'user', previous: homePage, page: loginPage,
      hasStagedAlias: true,
    }),
    'app.example.com',
  );
  // Address-bar navigation to a login page does not summon Alta.
  assert.equal(
    altaTriggerSite({ action: 'goto', origin: 'user', previous: null, page: loginPage }),
    null,
  );
});

test('confirm warning covers addy space + session saved on device', () => {
  assert.match(altaConfirmWarning({ kind: 'new' }), /takes space on your addy plan/);
  assert.match(altaConfirmWarning({ kind: 'new' }), /session/);
  assert.match(ALTA_SESSION_WARNING, /saved on this device|session \(cookies/);
  assert.match(ALTA_SESSION_WARNING, /password itself is never stored/);
});

test('session jar merge: cookies replace, localStorage per origin', () => {
  const existing = {
    cookies: [{ name: 'old', value: '1', domain: 'example.com', path: '/', secure: true, httpOnly: true }],
    localStorage: {
      'https://example.com': { a: '1' },
      'https://other.example': { b: '2' },
    },
  };
  const merged = mergeSessionJar(existing, {
    cookies: [{ name: 'sid', value: 'v', domain: 'example.com', path: '/', secure: true, httpOnly: true }],
    localStorage: { 'https://example.com': {} }, // cleared there
  });
  assert.equal(merged.cookies[0].name, 'sid');
  assert.equal(merged.localStorage['https://example.com'], undefined);
  assert.deepEqual(merged.localStorage['https://other.example'], { b: '2' });
  assert.equal(mergeSessionJar(existing, undefined), existing);
});

test('session status + clear one site (log out there only)', () => {
  const jar = {
    cookies: [
      { name: 'sid', value: 'v', domain: '.example.com', path: '/', secure: true, httpOnly: true },
      { name: 'sid', value: 'v', domain: 'other.example', path: '/', secure: true, httpOnly: true },
    ],
    localStorage: { 'https://app.example.com': { k: 'v' } },
  };
  const status = sessionStatusForUrl(jar, 'https://app.example.com/home');
  assert.equal(status.saved, true);
  assert.equal(status.cookieCount, 1);
  assert.equal(status.hasLocalStorage, true);
  assert.equal(sessionStatusForUrl(jar, 'https://nope.example/').saved, false);
  const cleared = clearSessionForUrl(jar, 'https://app.example.com/home');
  assert.equal(cleared.cookies.length, 1);
  assert.equal(cleared.cookies[0].domain, 'other.example');
  assert.deepEqual(cleared.localStorage, {});
  assert.ok(sessionOrigins(jar).includes('example.com'));
});

test('identity cookie + owner scoping: chats belong to who', () => {
  const value = identityCookieValue('local:abc123');
  assert.match(value, /^axlion_owner=local%3Aabc123;/);
  assert.match(value, /SameSite=Lax/);
  assert.equal(parseIdentityCookie(`other=1; ${value.split(';')[0]}; x=y`), 'local:abc123');
  assert.equal(parseIdentityCookie(''), null);
  const chats = [
    { id: '1', ownerId: 'local:abc123' },
    { id: '2', ownerId: 'someone-else' },
    { id: '3' }, // legacy untagged
  ];
  assert.deepEqual(scopeToOwner(chats, 'local:abc123').map((c) => c.id), ['1', '3']);
  const adopted = adoptUntagged(chats, 'local:abc123');
  assert.equal(adopted[2].ownerId, 'local:abc123');
  assert.equal(adopted[1].ownerId, 'someone-else'); // never steals others
});

// Alta picker logic tests. Pure functions from src/lib.ts (type-stripped).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  altaConfirmWarning,
  altaPopupBlocked,
  altaSubmitSafe,
  canConfirmAlta,
  looksLikeSignupPage,
  ALTA_NEW_ALIAS_WARNING,
  ALTA_EXISTING_ALIAS_WARNING,
  ALTA_POPUP_BLOCKED_NOTE,
  ALTA_WINDOW_FEATURES,
  ALTA_WINDOW_NAME,
} from '../src/lib.ts';

test('no choice cannot confirm, no warning', () => {
  assert.equal(canConfirmAlta(null), false);
  assert.equal(altaConfirmWarning(null), null);
});

test('new alias warns it takes addy plan space', () => {
  assert.equal(canConfirmAlta({ kind: 'new' }), true);
  assert.equal(altaConfirmWarning({ kind: 'new' }), ALTA_NEW_ALIAS_WARNING);
  assert.match(ALTA_NEW_ALIAS_WARNING, /takes space on your addy plan/);
  assert.match(ALTA_NEW_ALIAS_WARNING, /10 shared-domain aliases, 10MB/);
});

test('existing alias warns no new space, needs a real email', () => {
  assert.equal(canConfirmAlta({ kind: 'existing', email: 'a@axlionbot.anonaddy.me' }), true);
  assert.equal(canConfirmAlta({ kind: 'existing', email: 'not-an-email' }), false);
  assert.equal(
    altaConfirmWarning({ kind: 'existing', email: 'a@axlionbot.anonaddy.me' }),
    ALTA_EXISTING_ALIAS_WARNING,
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

test('Alta opens a real about:blank window; blocked popup falls back', () => {
  assert.equal(ALTA_WINDOW_NAME, 'axlion-alta');
  assert.match(ALTA_WINDOW_FEATURES, /popup/);
  assert.match(ALTA_WINDOW_FEATURES, /width=520/);
  assert.match(ALTA_WINDOW_FEATURES, /height=640/);
  // window.open returns null / closed window when a blocker stops it.
  assert.equal(altaPopupBlocked(null), true);
  assert.equal(altaPopupBlocked(undefined), true);
  assert.equal(altaPopupBlocked({ closed: true }), true);
  assert.equal(altaPopupBlocked({ closed: false }), false);
  assert.match(ALTA_POPUP_BLOCKED_NOTE, /Popup blocked/);
  assert.match(ALTA_POPUP_BLOCKED_NOTE, /about:blank/);
});

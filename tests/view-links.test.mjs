// MCP visible view links: roundtrip, secret scrubbing, size cap,
// hostile-link decoding, and frontend wiring (gate untouched).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildViewLink,
  decodeViewPayload,
  encodeViewPayload,
  sanitizeViewPayload,
  MAX_VIEW_URL_CHARS,
} from '../shared/viewLinks.mjs';

const payloadOf = (url) => decodeViewPayload(new URL(url).searchParams.get('s'));

test('minicad/animatus specs roundtrip through the link', () => {
  const spec = {
    name: 'Rocket',
    category: 'cad',
    parts: [
      { id: 'x', label: 'body', shape: 'cylinder', position: [0, 0, 0], rotation: [0, 0, 0], scale: [0.6, 1.6, 0.6], color: '#d9dee6', opacity: 1 },
    ],
    createdAt: 1,
    updatedAt: 2,
  };
  const { viewUrl, openUrl, viewUrlTruncated } = buildViewLink('minicad', { v: 1, k: 'minicad', spec });
  assert.equal(viewUrl, openUrl);
  assert.equal(viewUrlTruncated, false);
  assert.ok(viewUrl.startsWith('https://axlion.vercel.app/?app=minicad&s='));
  const back = payloadOf(viewUrl);
  assert.equal(back.k, 'minicad');
  assert.equal(back.spec.name, 'Rocket');
  assert.equal(back.spec.parts[0].label, 'body');
  assert.equal(back.spec.parts[0].id, undefined, 'ids stripped');
  assert.equal(back.spec.createdAt, undefined, 'timestamps stripped');

  const anim = buildViewLink('animatus', {
    v: 1, k: 'animatus',
    spec: { title: 'Cat wave', fps: 12, frames: [{ durationMs: 500, background: '#fff', shapes: [] }] },
  });
  assert.equal(payloadOf(anim.viewUrl).spec.title, 'Cat wave');
});

test('no secrets in URL: sensitive keys, query params, forbidden code', () => {
  const { viewUrl } = buildViewLink(
    'browser',
    {
      v: 1, k: 'browse',
      url: 'https://example.com/page?token=abc123&ok=1',
      title: 'code is hunter2secret',
      access_code: 'hunter2secret',
      nested: { apiKey: 'sk-nope', session: { cookie: 'x' }, keep: 'yes' },
    },
    { forbidden: ['hunter2secret'] },
  );
  const back = payloadOf(viewUrl);
  assert.ok(!viewUrl.includes('hunter2secret'));
  assert.ok(!JSON.stringify(back).includes('abc123'));
  assert.ok(!JSON.stringify(back).includes('sk-nope'));
  assert.equal(back.access_code, undefined);
  assert.equal(back.nested.keep, 'yes');
  assert.match(back.url, /ok=1/);
  assert.deepEqual(
    sanitizeViewPayload({ password: 'x', a: 1.23456 }),
    { a: 1.23 },
  );
});

test('oversized spec degrades to truncated app link within cap', () => {
  const huge = {
    v: 1, k: 'animatus',
    spec: {
      title: 'Huge',
      frames: Array.from({ length: 60 }, () => ({
        shapes: Array.from({ length: 200 }, () => ({ kind: 'rect', text: 'x'.repeat(100) })),
      })),
    },
  };
  const { viewUrl, viewUrlTruncated } = buildViewLink('animatus', huge);
  assert.equal(viewUrlTruncated, true);
  assert.ok(viewUrl.length <= MAX_VIEW_URL_CHARS, String(viewUrl.length));
  const back = payloadOf(viewUrl);
  assert.equal(back.truncated, true);
  assert.equal(back.title, 'Huge');
  assert.equal(back.spec, undefined);
});

test('hostile/garbage s params decode to null, never throw', () => {
  for (const bad of ['', null, undefined, '!!!', 'a'.repeat(MAX_VIEW_URL_CHARS + 1),
    encodeViewPayload({ v: 2, k: 'minicad' }),
    encodeViewPayload({ hello: 'world' }),
    Buffer.from('not json').toString('base64url')]) {
    assert.equal(decodeViewPayload(bad), null, String(bad).slice(0, 40));
  }
});

test('base URL override is origin-only and https (except localhost)', () => {
  const a = buildViewLink('neois', { v: 1, k: 'neois', task: 'x' },
    { baseUrl: 'https://axlion.vercel.app/some/path?code=evil' });
  assert.ok(a.viewUrl.startsWith('https://axlion.vercel.app/?app=neois&s='));
  const b = buildViewLink(null, { v: 1, k: 'chat', reply: 'hi' },
    { baseUrl: 'http://evil.example' });
  assert.ok(b.viewUrl.startsWith('https://axlion.vercel.app/?s='));
});

test('frontend wiring: parse after gate, specs re-validated, panel', () => {
  const deeplink = readFileSync(new URL('../src/deeplink.ts', import.meta.url), 'utf8');
  assert.match(deeplink, /viewStateFromSearch/);
  assert.match(deeplink, /mcpViewSummary/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /viewStateFromSearch\(window\.location\.search\)/);
  assert.match(app, /validateMiniCadModel\(mcpViewState\.spec\)/);
  assert.match(app, /Opened from MCP link/);
  // Gate still renders before the shell/panel.
  assert.ok(app.indexOf("if (gate !== 'unlocked')") < app.indexOf('Opened from MCP link'));
  const anim = readFileSync(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(anim, /validateSceneSpec\(externalProject\.spec\)/);
  const store = readFileSync(new URL('../src/AppStore.tsx', import.meta.url), 'utf8');
  assert.match(store, /initialQuery/);
});

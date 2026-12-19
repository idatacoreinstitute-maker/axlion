import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('security headers present on Vercel and Netlify (SmartScreen guidance)', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const all = vercel.headers.find((h) => h.source === '/(.*)');
  assert.ok(all, 'vercel catch-all headers');
  const keys = Object.fromEntries(all.headers.map((h) => [h.key, h.value]));
  assert.match(keys['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.match(keys['Content-Security-Policy'], /object-src 'none'/);
  assert.equal(keys['X-Content-Type-Options'], 'nosniff');
  assert.equal(keys['X-Frame-Options'], 'DENY');
  assert.ok(keys['Referrer-Policy']);
  assert.ok(keys['Permissions-Policy']);
  const netlify = read('netlify.toml');
  for (const k of ['Content-Security-Policy', 'X-Content-Type-Options', 'X-Frame-Options']) {
    assert.ok(netlify.includes(k), `netlify ${k}`);
  }
});

test('legitimacy signals: canonical, description, noscript, robots, security.txt', () => {
  const html = read('index.html');
  assert.match(html, /rel="canonical" href="https:\/\/axlion\.vercel\.app\/"/);
  assert.match(html, /<noscript>/);
  assert.match(html, /never asks for payment/);
  assert.match(read('public/robots.txt'), /Disallow: \/api\//);
  assert.match(read('public/.well-known/security.txt'), /Contact:/);
});

test('gate and fullscreen do not mimic system/scareware prompts', () => {
  assert.match(read('src/App.tsx'), /private personal app/);
  const linux = read('src/LinuxApp.tsx');
  assert.match(linux, /AstraOS in Axlion \(in your browser\)/);
  assert.match(linux, /Fullscreen \(Esc exits\)/);
  // Fullscreen only from the explicit button handler, never on boot.
  assert.equal((linux.match(/requestFullscreen/g) || []).length, 1);
});

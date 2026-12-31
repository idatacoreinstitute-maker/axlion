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

test('public landing root, lock screen at /unlock, real public pages', () => {
  const main = read('src/main.tsx');
  assert.match(main, /PublicSite/);
  assert.match(main, /publicPathFor/);
  assert.match(main, /\/unlock/);
  const pub = read('src/PublicSite.tsx');
  for (const p of ['/', '/about', '/privacy', '/contact']) {
    assert.ok(pub.includes(`'${p}'`), `public path ${p}`);
  }
  // No code field anywhere on public pages.
  assert.doesNotMatch(pub, /type="password"|Security code<\/span>/);
  assert.match(pub, /private personal AI app/);
  assert.match(pub, /officiaxlion@atomicmail\.io/);
  // App names its locked path /unlock.
  assert.match(read('src/App.tsx'), /pathname !== '\/unlock'/);
});

test('descriptive title/meta, Bing slot, robots + sitemap public only', () => {
  const html = read('index.html');
  assert.match(html, /<title>Axlion — private personal AI app<\/title>/);
  assert.match(html, /og:title" content="Axlion — private personal AI app"/);
  assert.match(html, /Bing Webmaster Tools verification slot/);
  assert.doesNotMatch(html, /name="msvalidate\.01" content="(?!PLACEHOLDER)/);
  // Static root fallback explains Axlion, no password field.
  assert.match(html, /Static public landing fallback/);
  assert.doesNotMatch(html, /type="password"/);
  const robots = read('public/robots.txt');
  assert.match(robots, /Sitemap: https:\/\/axlion\.vercel\.app\/sitemap\.xml/);
  assert.match(robots, /Disallow: \/unlock/);
  const sitemap = read('public/sitemap.xml');
  for (const u of ['/', '/about', '/privacy', '/contact']) {
    assert.ok(sitemap.includes(`https://axlion.vercel.app${u}<`), `sitemap ${u}`);
  }
  assert.doesNotMatch(sitemap, /unlock|api/);
});

test('HSTS header present alongside CSP/nosniff/referrer/frame DENY', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const all = vercel.headers.find((h) => h.source === '/(.*)');
  const keys = Object.fromEntries(all.headers.map((h) => [h.key, h.value]));
  assert.match(keys['Strict-Transport-Security'], /max-age=31536000/);
  assert.match(keys['Referrer-Policy'], /strict-origin/);
});

test('per-route static fallback: distinct titles/meta/content, no-JS', async () => {
  const { PUBLIC_PAGES, renderPublicPage } = await import(
    '../scripts/prerender-public.mjs'
  );
  const shell = read('index.html');
  const titles = new Set(['Axlion — private personal AI app']);
  const bodies = new Set();
  for (const page of PUBLIC_PAGES) {
    const html = renderPublicPage(shell, page);
    assert.ok(html.includes(`<title>${page.title}</title>`), page.route);
    assert.ok(!titles.has(page.title), `distinct title ${page.route}`);
    titles.add(page.title);
    assert.ok(
      html.includes(`rel="canonical" href="https://axlion.vercel.app/${page.route}"`),
      `canonical ${page.route}`,
    );
    assert.ok(html.includes(`Static ${page.route} fallback`), page.route);
    assert.doesNotMatch(html, /type="password"/);
    // Absolute assets so /<route>/ depth cannot break the JS boot.
    assert.doesNotMatch(html, /"\.\/assets\//);
    bodies.add(page.body);
  }
  assert.equal(bodies.size, 3);
  // Build runs the prerender; hosts route public paths to their files
  // before the SPA catch-all.
  assert.match(read('package.json'), /prerender-public\.mjs/);
  const vercel = JSON.parse(read('vercel.json'));
  const sources = vercel.rewrites.map((r) => r.source);
  for (const r of ['/about', '/privacy', '/contact']) {
    assert.ok(sources.indexOf(r) < sources.length - 1, `rewrite ${r} before catch-all`);
    assert.equal(
      vercel.rewrites[sources.indexOf(r)].destination,
      `${r}/index.html`,
    );
  }
  const netlify = read('netlify.toml');
  assert.ok(netlify.indexOf('from = "/about"') < netlify.indexOf('from = "/*"'));
});

test('landing Updates: ITS NEW!!! with Windows + DMG downloads', () => {
  const pub = read('src/PublicSite.tsx');
  assert.match(pub, /id="updates"/);
  assert.match(pub, /ITS NEW!!!/);
  assert.match(pub, /Axlion-Self-Host-0\.2\.0\.dmg/);
  assert.match(pub, /Axlion-Self-Host-0\.1\.0-win\.zip/);
  assert.match(pub, /never Mac App Store/);
  const html = read('index.html');
  assert.match(html, /Updates — ITS NEW!!!/);
  assert.match(html, /Axlion-Self-Host-0\.2\.0\.dmg/);
  assert.match(html, /Axlion-Self-Host-0\.1\.0-win\.zip/);
});

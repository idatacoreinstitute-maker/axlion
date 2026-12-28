import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../src/browserTanstack.tsx', import.meta.url), 'utf8');
const start = app.indexOf("      case 'browser':");
const end = app.indexOf("      case 'terminal':", start);
const panel = app.slice(start, end);

test('browser panel goes straight to tabs, address, screen', () => {
  assert.ok(start >= 0 && end > start);
  const tabs = panel.indexOf('<BrowserTanstackShell');
  const address = panel.indexOf('aria-label="Browser address"');
  const screen = panel.indexOf('className={`browser-head');
  assert.ok(tabs >= 0 && address > tabs && screen > address, 'tabs -> address -> screen order');
  // Nothing explanatory before the screen: no heading/intro/session/reco.
  const beforeScreen = panel.slice(0, screen);
  assert.doesNotMatch(beforeScreen, /<h2>Browser<\/h2>/);
  assert.doesNotMatch(beforeScreen, /Alta controlled login browser: the AI drives/);
  assert.doesNotMatch(beforeScreen, /browser-session|Recommended pages|browser-tanstack-note/);
  assert.doesNotMatch(shell, /browser-tanstack-note/);
});

test('explanatory text lives behind the help toggle', () => {
  const help = panel.indexOf('<details className="browser-help">');
  const screen = panel.indexOf('className={`browser-head');
  assert.ok(help > screen, 'help toggle after the screen');
  assert.match(panel, /<summary aria-label="Browser help">\? Help<\/summary>/);
  const inHelp = panel.slice(help);
  assert.match(inHelp, /Alta controlled login browser: the AI drives/);
  assert.match(inHelp, /Tap to click · swipe to scroll · type to type/);
  assert.match(inHelp, /browser-tanstack-note/);
  assert.match(inHelp, /browser-session/);
  // Starter/recommended cards removed entirely — no half-screen rail.
  assert.doesNotMatch(panel, /RecoRail|PAGE_CATALOG|Recommended pages/);
  // Help is a closed details by default (no open attribute).
  assert.doesNotMatch(panel, /<details className="browser-help" open/);
});

test('api adapter returns exact JSON on handler crash, never HTML', () => {
  const api = readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8');
  assert.match(api, /Backend function \$\{name\} crashed/);
  assert.match(api, /res\.statusCode = 500/);
  const browse = readFileSync(new URL('../netlify/functions/browse.mjs', import.meta.url), 'utf8');
  // Screenshot payload cap so Vercel 413 cannot kill browse.
  assert.match(browse, /screenshot\.length <= 1_800_000/);
});

test('callFunction reports non-JSON status exactly, not unreachable', async () => {
  const { callFunction } = await import('../src/lib.ts');
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('<html>FUNCTION_PAYLOAD_TOO_LARGE</html>', { status: 413 });
    await assert.rejects(
      callFunction('browse', { body: { url: 'https://example.com' } }),
      /Backend function browse returned HTTP 413 \(not JSON\).*too large/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('browser screen is normal 16:9 laptop, fits panel readable', async () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  const server = await import('../netlify/lib/browse.mjs');
  assert.deepEqual(server.BROWSER_VIEWPORT, { width: 1280, height: 720 });
  assert.match(lib, /BROWSER_VIEWPORT = \{ width: 1280, height: 720 \}/);
  assert.match(css, /\.browser-panel \{ max-width: min\(1440px, 100%\); padding: 1rem; \}/);
  assert.match(css, /\.browser-panel \.browser-head \{ width: 100%; aspect-ratio: 16 \/ 9; \}/);
  assert.match(css, /\.browser-head img \{[^}]*height: 100%; object-fit: contain;/);
  assert.doesNotMatch(panel, /objectFit: 'cover'/);
});

test('browser loads on open, searches words, errors get Retry (2026-12-28)', () => {
  // Auto-load effect wired to the pure guard, once per tab+url.
  assert.match(app, /shouldAutoLoadBrowser\(\{/);
  assert.match(app, /browserAutoLoadKeyRef\.current = `\$\{activeBrowserTabId\}\|\$\{tab\?\.url\}`/);
  // Omnibox: search words vs hosts, empty address explains itself.
  assert.match(app, /resolveBrowserAddress\(rawUrl\)/);
  assert.match(app, /Type a website \(wikipedia\.org\) or search words/);
  assert.match(panel, /Search words or a website/);
  // Visible loading state instead of a blank screen while Chromium runs.
  assert.match(panel, /Loading page…/);
  assert.match(panel, /browser-head-loading-state/);
  assert.doesNotMatch(panel, /!browserLoading && \(\s*<div className="browser-head browser-head-empty"/);
  // Error box with a real Retry of the last attempt.
  assert.match(panel, /browser-error-box/);
  assert.match(panel, /guardedBrowse\(lastBrowseAttemptRef\.current \|\| browserUrl\)/);
  // Start page is actionable, not a dead "No page loaded".
  assert.match(panel, /Load example\.com|Load address above/);
  assert.match(panel, /data-browser-build=\{BROWSER_BUILD_MARKER\}/);
  // Hard timeout so a hung browse surfaces instead of spinning forever.
  assert.match(app, /timeoutMs: 55_000/);
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  assert.match(lib, /timed out after/);
  // Server: slow page screenshots what loaded; dead warm Chromium relaunches.
  const browse = readFileSync(new URL('../netlify/functions/browse.mjs', import.meta.url), 'utf8');
  assert.match(browse, /page\.url\(\) === 'about:blank'\) throw err/);
  assert.match(browse, /warmBrowserPromise = null;\s*\n\s*browser = await getWarmBrowser\(\)/);
});

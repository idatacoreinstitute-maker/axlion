import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BROWSER_BUILD_MARKER,
  MAX_BROWSER_TABS,
  NEW_TAB_URL,
  resolveBrowserAddress,
  shouldAutoLoadBrowser,
  browseCacheKey,
  cacheableBrowseResult,
  closeBrowserTab,
  makeBrowserTab,
  openBrowserTab,
  pushBrowserHistory,
  stepBrowserHistory,
  updateActiveTab,
} from '../shared/browserTabs.mjs';

test('tabs open up to the cap and refuse beyond it', () => {
  let tabs = [makeBrowserTab('a', 'https://example.com')];
  for (let i = 0; i < MAX_BROWSER_TABS; i++) {
    const r = openBrowserTab(tabs, `t${i}`);
    tabs = r.tabs;
    if (i < MAX_BROWSER_TABS - 1) assert.equal(r.opened, true);
    else assert.equal(r.opened, false);
  }
  assert.equal(tabs.length, MAX_BROWSER_TABS);
  assert.equal(tabs[1].url, NEW_TAB_URL);
  assert.equal(tabs[1].title, 'New tab');
});

test('closing active tab activates neighbour, never empties', () => {
  const tabs = [makeBrowserTab('a'), makeBrowserTab('b'), makeBrowserTab('c')];
  const closed = closeBrowserTab(tabs, 'b', 'b', 'fallback');
  assert.deepEqual(closed.tabs.map((t) => t.id), ['a', 'c']);
  assert.equal(closed.activeId, 'c');
  const last = closeBrowserTab([makeBrowserTab('only')], 'only', 'only', 'fresh');
  assert.equal(last.tabs.length, 1);
  assert.equal(last.activeId, 'fresh');
  const inactive = closeBrowserTab(tabs, 'a', 'c', 'x');
  assert.equal(inactive.activeId, 'a');
});

test('active tab follows loaded page url/title', () => {
  const tabs = [makeBrowserTab('a'), makeBrowserTab('b')];
  const next = updateActiveTab(tabs, 'b', 'https://example.org/page', 'Example Page');
  assert.equal(next[1].url, 'https://example.org/page');
  assert.equal(next[1].title, 'Example Page');
  assert.equal(next[0].url, NEW_TAB_URL);
});

test('history pushes, dedupes, truncates forward, steps', () => {
  let h = { entries: [], index: -1 };
  h = pushBrowserHistory(h, 'https://a.example', 'A');
  h = pushBrowserHistory(h, 'https://b.example', 'B');
  h = pushBrowserHistory(h, 'https://b.example', 'B2');
  assert.equal(h.entries.length, 2);
  assert.equal(h.entries[1].title, 'B2');
  const back = stepBrowserHistory(h, -1);
  assert.equal(back.moved, true);
  assert.equal(back.entry.url, 'https://a.example');
  h = pushBrowserHistory(back.history, 'https://c.example', 'C');
  assert.deepEqual(h.entries.map((e) => e.url), ['https://a.example', 'https://c.example']);
  const fwd = stepBrowserHistory(h, 1);
  assert.equal(fwd.moved, false);
  const blank = pushBrowserHistory(h, NEW_TAB_URL);
  assert.equal(blank.entries.length, 2);
});

test('cache snapshot strips session jar, key is stable', () => {
  const snap = cacheableBrowseResult({
    url: 'https://example.com',
    title: 'Ex',
    session: { cookies: [{ name: 'secret' }] },
  });
  assert.equal(snap.session, undefined);
  assert.equal(snap.title, 'Ex');
  assert.deepEqual(browseCacheKey(' https://example.com '), [
    'axlion-browse',
    'https://example.com',
  ]);
  assert.equal(cacheableBrowseResult({ title: 'no url' }), null);
});

test('browser session persists tabs/history/closed stack and restores safely', async () => {
  const { serializeBrowserSession, restoreBrowserSession, closeBrowserTabWithStack, reopenClosedTab, withTabThumbnail } =
    await import('../shared/browserTabs.mjs');
  let tabs = [makeBrowserTab('a', 'https://example.com', 'Example'), makeBrowserTab('b', 'https://wikipedia.org', 'Wiki')];
  tabs = withTabThumbnail(tabs, 'a', 'data:image/png;base64,abc');
  const closed = closeBrowserTabWithStack(tabs, 'a', 'b', 'c', []);
  assert.equal(closed.closedTabs.length, 1);
  const json = serializeBrowserSession({ tabs: closed.tabs, activeId: 'a',
    history: { entries: [{ url: 'https://example.com', title: 'Example' }], index: 0 }, closedTabs: closed.closedTabs });
  const restored = restoreBrowserSession(json);
  assert.equal(restored.tabs[0].thumbnail, 'data:image/png;base64,abc');
  assert.equal(restored.history.entries.length, 1);
  const reopened = reopenClosedTab(restored.tabs, restored.closedTabs, 'd');
  assert.equal(reopened.opened, true);
  assert.equal(reopened.tabs.at(-1).url, 'https://wikipedia.org');
  assert.equal(restoreBrowserSession('{corrupt').tabs.length, 1);
  assert.equal(withTabThumbnail(tabs, 'a', 'data:image/png;base64,' + 'x'.repeat(70000))[0].thumbnail, 'data:image/png;base64,abc');
});

test('duplicate ids are refused; duplicate tab copies after source', async () => {
  const { duplicateBrowserTab } = await import('../shared/browserTabs.mjs');
  const tabs = [makeBrowserTab('a', 'https://a.example', 'A'), makeBrowserTab('b', 'https://b.example', 'B')];
  const dupId = openBrowserTab(tabs, 'a', 'https://evil.example');
  assert.equal(dupId.opened, false);
  assert.equal(dupId.tabs.length, 2);
  assert.equal(dupId.activeId, 'a');
  const copy = duplicateBrowserTab(tabs, 'a', 'a2');
  assert.equal(copy.opened, true);
  assert.deepEqual(copy.tabs.map((t) => t.id), ['a', 'a2', 'b']);
  assert.equal(copy.tabs[1].url, 'https://a.example');
  assert.equal(copy.activeId, 'a2');
  assert.equal(duplicateBrowserTab(tabs, 'nope', 'x').opened, false);
  assert.equal(duplicateBrowserTab(tabs, 'a', 'b').opened, false);
  const full = Array.from({ length: MAX_BROWSER_TABS }, (_, i) => makeBrowserTab(`f${i}`));
  assert.equal(duplicateBrowserTab(full, 'f0', 'new').opened, false);
});

test('pin sorts first, protects from close and close-others, persists', async () => {
  const { togglePinBrowserTab, closeOtherBrowserTabs, serializeBrowserSession, restoreBrowserSession, closeBrowserTabWithStack } =
    await import('../shared/browserTabs.mjs');
  let tabs = [makeBrowserTab('a', 'https://a.example', 'A'), makeBrowserTab('b', 'https://b.example', 'B'),
    makeBrowserTab('c', 'https://c.example', 'C')];
  tabs = togglePinBrowserTab(tabs, 'c');
  assert.deepEqual(tabs.map((t) => t.id), ['c', 'a', 'b']);
  assert.equal(tabs[0].pinned, true);
  // Pinned tab refuses close and is not pushed to the reopen stack.
  const refused = closeBrowserTabWithStack(tabs, 'a', 'c', 'x', []);
  assert.equal(refused.tabs.length, 3);
  assert.equal(refused.closedTabs.length, 0);
  assert.equal(refused.activeId, 'a');
  // Close-others keeps pinned + keeper, stacks the rest in order.
  const others = closeOtherBrowserTabs(tabs, 'a', []);
  assert.deepEqual(others.tabs.map((t) => t.id), ['c', 'a']);
  assert.equal(others.activeId, 'a');
  assert.equal(others.closedCount, 1);
  assert.deepEqual(others.closedTabs.map((t) => t.url), ['https://b.example']);
  assert.equal(closeOtherBrowserTabs(tabs, 'nope', []).closedCount, 0);
  // Pin survives a session round-trip; unpin drops it to front of rest.
  const restored = restoreBrowserSession(serializeBrowserSession({ tabs, activeId: 'a' }));
  assert.deepEqual(restored.tabs.map((t) => t.id), ['c', 'a', 'b']);
  assert.equal(restored.tabs[0].pinned, true);
  const unpinned = togglePinBrowserTab(restored.tabs, 'c');
  assert.deepEqual(unpinned.map((t) => t.id), ['c', 'a', 'b']);
  assert.equal(unpinned[0].pinned, undefined);
  assert.equal(closeBrowserTab(unpinned, 'a', 'c', 'x').tabs.length, 2);
});

test('move/reorder clamps and never crosses the pinned boundary', async () => {
  const { moveBrowserTab, moveBrowserTabBy, togglePinBrowserTab } = await import('../shared/browserTabs.mjs');
  let tabs = ['a', 'b', 'c', 'd'].map((id) => makeBrowserTab(id, `https://${id}.example`));
  assert.deepEqual(moveBrowserTab(tabs, 'a', 2).map((t) => t.id), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveBrowserTab(tabs, 'd', -99).map((t) => t.id), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveBrowserTabBy(tabs, 'b', 1).map((t) => t.id), ['a', 'c', 'b', 'd']);
  assert.deepEqual(moveBrowserTab(tabs, 'nope', 0).map((t) => t.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(moveBrowserTab(tabs, 'a', Number.NaN).map((t) => t.id), ['a', 'b', 'c', 'd']);
  tabs = togglePinBrowserTab(tabs, 'b'); // [b(pinned), a, c, d]
  assert.deepEqual(moveBrowserTab(tabs, 'd', 0).map((t) => t.id), ['b', 'd', 'a', 'c']);
  assert.deepEqual(moveBrowserTab(tabs, 'b', 3).map((t) => t.id), ['b', 'a', 'c', 'd']);
});

test('tab search matches all tokens, ranks title before url', async () => {
  const { searchBrowserTabs } = await import('../shared/browserTabs.mjs');
  const tabs = [
    makeBrowserTab('a', 'https://example.com/wiki', 'Random page'),
    makeBrowserTab('b', 'https://other.example', 'Wiki home'),
    makeBrowserTab('c', 'https://wiki.example.org', 'Something else'),
    makeBrowserTab('d', 'https://news.example', 'Daily news'),
  ];
  assert.deepEqual(searchBrowserTabs(tabs, 'wiki').map((t) => t.id), ['b', 'a', 'c']);
  assert.deepEqual(searchBrowserTabs(tabs, 'wiki home').map((t) => t.id), ['b']);
  assert.deepEqual(searchBrowserTabs(tabs, '  ').map((t) => t.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(searchBrowserTabs(tabs, 'zzz'), []);
});

test('restore survives corruption: dup ids, junk entries, NaN history index', async () => {
  const { restoreBrowserSession, serializeBrowserSession } = await import('../shared/browserTabs.mjs');
  const corrupt = JSON.stringify({
    v: 1,
    tabs: [null, { id: 'a', url: 'https://a.example', title: 'A' },
      { id: 'a', url: 'https://dupe.example', title: 'Dupe' },
      { id: { evil: 1 }, url: 'https://x.example' },
      { id: 7, url: 'https://seven.example', title: 'Seven' },
      ...Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, url: `https://t${i}.example` }))],
    activeId: 'missing',
    history: { entries: [{ url: '' }, { url: 'https://a.example', title: 'A' },
      null, { url: 'https://b.example', title: 'B' }], index: 'banana' },
    closedTabs: [null, { url: 'about:blank' }, { url: 'https://gone.example', title: 'Gone' }],
  });
  const r = restoreBrowserSession(corrupt);
  assert.equal(r.tabs.length, MAX_BROWSER_TABS);
  assert.equal(new Set(r.tabs.map((t) => t.id)).size, r.tabs.length);
  assert.equal(r.tabs[0].id, 'a');
  assert.equal(r.tabs[1].id, '7');
  assert.equal(r.activeId, 'a');
  assert.deepEqual(r.history.entries.map((e) => e.url), ['https://a.example', 'https://b.example']);
  assert.equal(r.history.index, 1);
  assert.deepEqual(r.closedTabs.map((t) => t.url), ['https://gone.example']);
  // History index remaps across filtered entries instead of sliding.
  const remapped = restoreBrowserSession(JSON.stringify({
    tabs: [{ id: 'a', url: 'https://a.example' }],
    history: { entries: [{ url: 'https://a.example' }, { url: '' },
      { url: 'https://b.example' }, { url: 'https://c.example' }], index: 2 },
  }));
  assert.equal(remapped.history.entries[remapped.history.index].url, 'https://b.example');
  // Serialize clamps a wild history index the same way.
  const ser = JSON.parse(serializeBrowserSession({
    tabs: [makeBrowserTab('a')], activeId: 'a',
    history: { entries: [{ url: 'https://a.example', title: 'A' }], index: 99 },
  }));
  assert.equal(ser.history.index, 0);
  assert.equal(restoreBrowserSession('null').tabs.length, 1);
  assert.equal(restoreBrowserSession(42).tabs.length, 1);
});

test('thumbnail budget caps total, active first; navigation clears stale thumb', async () => {
  const { serializeBrowserSession, restoreBrowserSession, withTabThumbnail, MAX_TOTAL_THUMBNAIL_CHARS } =
    await import('../shared/browserTabs.mjs');
  const big = 'data:image/png;base64,' + 'x'.repeat(59_000);
  let tabs = Array.from({ length: 8 }, (_, i) => makeBrowserTab(`t${i}`, `https://t${i}.example`));
  for (const t of tabs) tabs = withTabThumbnail(tabs, t.id, big);
  const json = serializeBrowserSession({ tabs, activeId: 't7' });
  const restored = restoreBrowserSession(json);
  const total = restored.tabs.reduce((n, t) => n + (t.thumbnail?.length ?? 0), 0);
  assert.ok(total <= MAX_TOTAL_THUMBNAIL_CHARS, `total ${total}`);
  assert.ok(restored.tabs.find((t) => t.id === 't7').thumbnail, 'active thumb kept');
  // Navigating the active tab elsewhere drops the old page thumbnail;
  // reloading the same url keeps it; explicit clear works too.
  const nav = updateActiveTab(restored.tabs, 't7', 'https://new.example', 'New');
  assert.equal(nav.find((t) => t.id === 't7').thumbnail, undefined);
  const reload = updateActiveTab(restored.tabs, 't7', 'https://t7.example', 'T7');
  assert.ok(reload.find((t) => t.id === 't7').thumbnail);
  assert.equal(withTabThumbnail(restored.tabs, 't7', null)
    .find((t) => t.id === 't7').thumbnail, undefined);
});

test('history index corruption clamps in push/step; active invariant helper', async () => {
  const { resolveActiveTabId } = await import('../shared/browserTabs.mjs');
  const h = { entries: [{ url: 'https://a.example', title: 'A' },
    { url: 'https://b.example', title: 'B' }], index: Number.NaN };
  assert.equal(stepBrowserHistory(h, -1).entry.url, 'https://a.example');
  assert.equal(stepBrowserHistory(h, Number.NaN).moved, false);
  const pushed = pushBrowserHistory({ ...h, index: -99 }, 'https://c.example', 'C');
  assert.deepEqual(pushed.entries.map((e) => e.url),
    ['https://a.example', 'https://c.example']);
  const tabs = [makeBrowserTab('a'), makeBrowserTab('b')];
  assert.equal(resolveActiveTabId(tabs, 'b'), 'b');
  assert.equal(resolveActiveTabId(tabs, 'gone'), 'a');
  assert.equal(resolveActiveTabId([], 'gone'), null);
});

test('omnibox: words search, hosts navigate, schemes pass to protector', () => {
  assert.equal(resolveBrowserAddress('').kind, 'empty');
  assert.equal(resolveBrowserAddress('   ').kind, 'empty');
  // The reported dead path: bare words used to become https://cats.
  const bare = resolveBrowserAddress('cats');
  assert.equal(bare.kind, 'search');
  assert.match(bare.url, /^https:\/\/lite\.duckduckgo\.com\/lite\/\?q=cats$/);
  const phrase = resolveBrowserAddress('how do cats purr?');
  assert.equal(phrase.kind, 'search');
  assert.equal(phrase.query, 'how do cats purr?');
  assert.deepEqual(resolveBrowserAddress('wikipedia.org/wiki/Cat'),
    { kind: 'url', url: 'https://wikipedia.org/wiki/Cat', query: '' });
  assert.equal(resolveBrowserAddress('example.com:8080/x').url,
    'https://example.com:8080/x');
  assert.equal(resolveBrowserAddress('https://example.com').kind, 'url');
  assert.equal(resolveBrowserAddress('javascript:alert(1)').kind, 'scheme');
  assert.equal(resolveBrowserAddress('file:///etc/passwd').kind, 'scheme');
});

test('auto-load: opening Browser loads active tab once, never loops', () => {
  const base = { view: 'browser', gate: 'unlocked', loading: false,
    hasResult: false, hasError: false, tabId: 'a',
    tabUrl: 'https://example.com', lastAutoKey: '' };
  assert.equal(shouldAutoLoadBrowser(base), true);
  assert.equal(shouldAutoLoadBrowser({ ...base, lastAutoKey: 'a|https://example.com' }), false);
  assert.equal(shouldAutoLoadBrowser({ ...base, gate: 'locked' }), false);
  assert.equal(shouldAutoLoadBrowser({ ...base, view: 'comms' }), false);
  assert.equal(shouldAutoLoadBrowser({ ...base, loading: true }), false);
  assert.equal(shouldAutoLoadBrowser({ ...base, hasResult: true }), false);
  // Error waits for Retry tap instead of hammering the server.
  assert.equal(shouldAutoLoadBrowser({ ...base, hasError: true }), false);
  assert.equal(shouldAutoLoadBrowser({ ...base, tabUrl: NEW_TAB_URL }), false);
  assert.equal(shouldAutoLoadBrowser({ ...base, tabUrl: '' }), false);
  assert.match(BROWSER_BUILD_MARKER, /browser-autoload-search-retry/);
});

test('omnibox: spaces always search, even glued onto a host', () => {
  assert.equal(resolveBrowserAddress('https://example.comhow do cats purr').kind, 'search');
  assert.equal(resolveBrowserAddress('example.com cats').kind, 'search');
});

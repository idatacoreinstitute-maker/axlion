import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_BROWSER_TABS,
  NEW_TAB_URL,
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

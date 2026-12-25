// Browser tabs + history (Afraz 2026-12-15: TanStack for the
// browser inside Axlion/AstraOS). Pure logic, shared by the React
// panel (TanStack Router search state + TanStack Query page cache)
// and tests. Honest scope: TanStack Start is a full-stack web
// framework, not a browser engine — it cannot run inside the
// Alpine guest or replace Epiphany. The Axlion Browser panel that
// the AstraOS desktop icon opens (?app=browser) is what TanStack
// Router + Query now power: tabs, route/search state, history,
// and cached page snapshots. Page rendering stays server Chromium.

export const MAX_BROWSER_TABS = 8;
export const MAX_BROWSER_HISTORY = 50;
export const NEW_TAB_URL = 'about:blank';

const cleanUrl = (url) =>
  typeof url === 'string' ? url.trim().slice(0, 2000) : '';
const cleanTitle = (title, url) =>
  (typeof title === 'string' && title.trim()
    ? title.trim().slice(0, 120)
    : url === NEW_TAB_URL || !url
      ? 'New tab'
      : url.replace(/^https?:\/\//, '').slice(0, 120));

export function makeBrowserTab(id, url = NEW_TAB_URL, title = '') {
  const u = cleanUrl(url) || NEW_TAB_URL;
  return { id: String(id), url: u, title: cleanTitle(title, u) };
}

/** Open a tab (cap MAX). Returns {tabs, activeId, opened}. */
export function openBrowserTab(tabs, id, url = NEW_TAB_URL, title = '') {
  const list = Array.isArray(tabs) ? tabs : [];
  if (list.length >= MAX_BROWSER_TABS) {
    return { tabs: list, activeId: list[list.length - 1]?.id ?? null, opened: false };
  }
  const tab = makeBrowserTab(id, url, title);
  return { tabs: [...list, tab], activeId: tab.id, opened: true };
}

/** Close a tab; active falls to the neighbour. Never empties. */
export function closeBrowserTab(tabs, activeId, closeId, fallbackId) {
  const list = (Array.isArray(tabs) ? tabs : []).filter((t) => t.id !== closeId);
  if (list.length === 0) {
    const tab = makeBrowserTab(fallbackId);
    return { tabs: [tab], activeId: tab.id };
  }
  if (activeId !== closeId && list.some((t) => t.id === activeId)) {
    return { tabs: list, activeId };
  }
  const idx = Math.min(
    Math.max(0, (tabs ?? []).findIndex((t) => t.id === closeId)),
    list.length - 1,
  );
  return { tabs: list, activeId: list[idx].id };
}

/** Point the active tab at a loaded page (url + title from result). */
export function updateActiveTab(tabs, activeId, url, title) {
  const u = cleanUrl(url);
  if (!u) return tabs;
  return (tabs ?? []).map((t) =>
    t.id === activeId ? { ...t, url: u, title: cleanTitle(title, u) } : t,
  );
}

/**
 * History stack {entries:[{url,title}], index}. Pushing truncates
 * any forward entries, dedupes consecutive same-url, caps length.
 */
export function pushBrowserHistory(history, url, title = '') {
  const u = cleanUrl(url);
  const entries = Array.isArray(history?.entries) ? history.entries : [];
  const index = Number.isInteger(history?.index) ? history.index : entries.length - 1;
  if (!u || u === NEW_TAB_URL) return { entries, index };
  if (entries[index]?.url === u) {
    const next = entries.slice();
    next[index] = { url: u, title: cleanTitle(title, u) };
    return { entries: next, index };
  }
  let next = [...entries.slice(0, index + 1), { url: u, title: cleanTitle(title, u) }];
  if (next.length > MAX_BROWSER_HISTORY) {
    next = next.slice(next.length - MAX_BROWSER_HISTORY);
  }
  return { entries: next, index: next.length - 1 };
}

export function stepBrowserHistory(history, delta) {
  const entries = Array.isArray(history?.entries) ? history.entries : [];
  const index = Number.isInteger(history?.index) ? history.index : entries.length - 1;
  const nextIndex = Math.min(Math.max(0, index + delta), entries.length - 1);
  return {
    history: { entries, index: entries.length ? nextIndex : -1 },
    entry: entries[nextIndex] ?? null,
    moved: entries.length > 0 && nextIndex !== index,
  };
}

/** TanStack Query key for a cached page snapshot. */
export const browseCacheKey = (url) => ['axlion-browse', cleanUrl(url)];

/** Strip the session jar before caching a snapshot (never cache cookies). */
export function cacheableBrowseResult(data) {
  if (!data || typeof data !== 'object' || !cleanUrl(data.url)) return null;
  const { session: _session, ...rest } = data;
  return rest;
}

/** Persistent multi-tab session (phone+laptop restore, 2026-12-24).
 * Serializes tabs/active/history/closed-stack; thumbnails are small
 * data-URLs only (capped, dropped if oversized — never cookies). */
export const MAX_CLOSED_TABS = 10;
export const MAX_THUMBNAIL_CHARS = 60_000;
const cleanThumbnail = (t) =>
  typeof t === 'string' && t.startsWith('data:image/') && t.length <= MAX_THUMBNAIL_CHARS ? t : undefined;
export function withTabThumbnail(tabs, tabId, thumbnail) {
  const thumb = cleanThumbnail(thumbnail);
  return (tabs ?? []).map((t) => (t.id === tabId ? { ...t, ...(thumb ? { thumbnail: thumb } : {}) } : t));
}
export function serializeBrowserSession({ tabs, activeId, history, closedTabs } = {}) {
  const list = (Array.isArray(tabs) ? tabs : []).slice(0, MAX_BROWSER_TABS).map((t) => ({
    id: String(t.id), url: cleanUrl(t.url) || NEW_TAB_URL, title: cleanTitle(t.title, t.url),
    ...(cleanThumbnail(t.thumbnail) ? { thumbnail: cleanThumbnail(t.thumbnail) } : {}),
  }));
  return JSON.stringify({ v: 1, tabs: list,
    activeId: list.some((t) => t.id === activeId) ? activeId : list[0]?.id ?? null,
    history: { entries: (history?.entries ?? []).slice(-MAX_BROWSER_HISTORY)
      .map((e) => ({ url: cleanUrl(e.url), title: cleanTitle(e.title, e.url) })).filter((e) => e.url),
      index: Number.isInteger(history?.index) ? history.index : -1 },
    closedTabs: (Array.isArray(closedTabs) ? closedTabs : []).slice(-MAX_CLOSED_TABS)
      .map((t) => ({ url: cleanUrl(t.url), title: cleanTitle(t.title, t.url) })).filter((t) => t.url && t.url !== NEW_TAB_URL) });
}
export function restoreBrowserSession(json, fallbackId = 'tab-1') {
  let data = null;
  try { data = typeof json === 'string' ? JSON.parse(json) : json; } catch { data = null; }
  const tabs = (Array.isArray(data?.tabs) ? data.tabs : []).slice(0, MAX_BROWSER_TABS)
    .filter((t) => t && t.id).map((t) => ({ ...makeBrowserTab(t.id, t.url, t.title),
      ...(cleanThumbnail(t.thumbnail) ? { thumbnail: cleanThumbnail(t.thumbnail) } : {}) }));
  if (!tabs.length) { const tab = makeBrowserTab(fallbackId); return { tabs: [tab], activeId: tab.id,
    history: { entries: [], index: -1 }, closedTabs: [] }; }
  const entries = (Array.isArray(data?.history?.entries) ? data.history.entries : [])
    .slice(-MAX_BROWSER_HISTORY).map((e) => ({ url: cleanUrl(e?.url), title: cleanTitle(e?.title, e?.url) })).filter((e) => e.url);
  return { tabs,
    activeId: tabs.some((t) => t.id === data?.activeId) ? data.activeId : tabs[0].id,
    history: { entries, index: entries.length ? Math.min(Math.max(0, data?.history?.index ?? entries.length - 1), entries.length - 1) : -1 },
    closedTabs: (Array.isArray(data?.closedTabs) ? data.closedTabs : []).slice(-MAX_CLOSED_TABS)
      .map((t) => ({ url: cleanUrl(t?.url), title: cleanTitle(t?.title, t?.url) })).filter((t) => t.url && t.url !== NEW_TAB_URL) };
}
/** Close keeping a reopen stack; reopen restores last closed tab. */
export function closeBrowserTabWithStack(tabs, activeId, closeId, fallbackId, closedTabs = []) {
  const closing = (tabs ?? []).find((t) => t.id === closeId);
  const closed = closeBrowserTab(tabs, activeId, closeId, fallbackId);
  const stack = closing && closing.url !== NEW_TAB_URL
    ? [...(closedTabs ?? []), { url: closing.url, title: closing.title }].slice(-MAX_CLOSED_TABS)
    : (closedTabs ?? []);
  return { ...closed, closedTabs: stack };
}
export function reopenClosedTab(tabs, closedTabs, newId) {
  const stack = Array.isArray(closedTabs) ? closedTabs : [];
  if (!stack.length) return { tabs, activeId: null, closedTabs: stack, opened: false };
  const last = stack[stack.length - 1];
  const opened = openBrowserTab(tabs, newId, last.url, last.title);
  return { ...opened, closedTabs: opened.opened ? stack.slice(0, -1) : stack };
}

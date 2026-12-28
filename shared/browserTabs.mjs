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
/** Visible build marker: proves production serves the Browser fix. */
export const BROWSER_BUILD_MARKER = 'browser-autoload-search-retry-2026-12-28';

/**
 * Omnibox resolution (2026-12-28 fix: typing words did nothing useful —
 * "cats" became https://cats and died in DNS). A real host/path is a
 * URL; anything else is a search. Dangerous schemes pass through
 * untouched so the link protector can warn on them explicitly.
 * Returns { kind: 'empty'|'url'|'search'|'scheme', url, query }.
 */
export function resolveBrowserAddress(raw) {
  const input = typeof raw === 'string' ? raw.trim().slice(0, 2000) : '';
  if (!input) return { kind: 'empty', url: '', query: '' };
  // "example.com:8080/path" is host:port, not a scheme.
  const hostPort = /^[a-z0-9.-]+\.[a-z]{2,}:\d+(?:[/?#]|$)/i.test(input);
  const scheme = hostPort
    ? null
    : input.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme && !['http', 'https'].includes(scheme)) {
    return { kind: 'scheme', url: input, query: '' };
  }
  // Spaces mean search words, even glued onto a scheme/host by
  // typing over an address that never got selected.
  if (/\s/.test(input)) {
    return {
      kind: 'search',
      url: `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(input)}`,
      query: input,
    };
  }
  if (scheme) return { kind: 'url', url: input, query: '' };
  // Host-like: no spaces, a dot in the host part (or localhost/IP),
  // optional port/path/query. "wikipedia.org/wiki/Cat" is a URL;
  // "how do cats purr" and bare "cats" are searches.
  const hostPart = input.split(/[/?#]/)[0];
  const hostOnly = hostPart.split(':')[0];
  const hostLike = !/\s/.test(input) && (
    hostOnly === 'localhost' ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(hostOnly) ||
    /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(hostOnly)
  );
  if (hostLike) return { kind: 'url', url: `https://${input}`, query: '' };
  return {
    kind: 'search',
    url: `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(input)}`,
    query: input,
  };
}

/**
 * Should opening the Browser auto-load the active tab? (2026-12-28:
 * opening Browser showed "No page loaded" and did nothing — the
 * restored tab never loaded until Go was tapped.) Yes exactly once
 * per tab+url when unlocked, idle, no result, no error, real URL.
 * New-tab/blank stays blank; an error waits for the Retry tap.
 */
export function shouldAutoLoadBrowser({
  view, gate, loading, hasResult, hasError, tabId, tabUrl, lastAutoKey,
} = {}) {
  if (view !== 'browser' || gate !== 'unlocked') return false;
  if (loading || hasResult || hasError) return false;
  const url = cleanUrl(tabUrl);
  if (!url || url === NEW_TAB_URL) return false;
  return `${tabId ?? ''}|${url}` !== (lastAutoKey ?? '');
}

const cleanUrl = (url) =>
  typeof url === 'string' ? url.trim().slice(0, 2000) : '';
const cleanTitle = (title, url) =>
  (typeof title === 'string' && title.trim()
    ? title.trim().slice(0, 120)
    : url === NEW_TAB_URL || !url
      ? 'New tab'
      : url.replace(/^https?:\/\//, '').slice(0, 120));

const cleanTabId = (id) =>
  (typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id)))
    ? String(id).trim().slice(0, 64) : '';
const isPinned = (t) => t?.pinned === true;
/** Stable partition: pinned tabs first, relative order kept. */
const pinnedFirst = (tabs) => [
  ...tabs.filter(isPinned), ...tabs.filter((t) => !isPinned(t)),
];

export function makeBrowserTab(id, url = NEW_TAB_URL, title = '', pinned = false) {
  const u = cleanUrl(url) || NEW_TAB_URL;
  return { id: cleanTabId(id) || String(id), url: u, title: cleanTitle(title, u),
    ...(pinned === true ? { pinned: true } : {}) };
}

/** Active-id invariant: the given id if it exists, else first tab, else null. */
export function resolveActiveTabId(tabs, activeId) {
  const list = Array.isArray(tabs) ? tabs : [];
  return list.some((t) => t.id === activeId) ? activeId : list[0]?.id ?? null;
}

/** Open a tab (cap MAX). Returns {tabs, activeId, opened}. */
export function openBrowserTab(tabs, id, url = NEW_TAB_URL, title = '') {
  const list = Array.isArray(tabs) ? tabs : [];
  // Duplicate ids break React keys, closing (removes both) and the
  // active-tab invariant — refuse instead of creating a twin.
  if (list.some((t) => t.id === cleanTabId(id))) {
    return { tabs: list, activeId: cleanTabId(id), opened: false };
  }
  if (list.length >= MAX_BROWSER_TABS) {
    return { tabs: list, activeId: list[list.length - 1]?.id ?? null, opened: false };
  }
  const tab = makeBrowserTab(id, url, title);
  return { tabs: [...list, tab], activeId: tab.id, opened: true };
}

/** Close a tab; active falls to the neighbour. Never empties. */
export function closeBrowserTab(tabs, activeId, closeId, fallbackId) {
  const all = Array.isArray(tabs) ? tabs : [];
  // Pinned tabs are protected from accidental close; unpin first.
  if (all.some((t) => t.id === closeId && isPinned(t))) {
    return { tabs: all, activeId: resolveActiveTabId(all, activeId) ?? closeId };
  }
  const list = all.filter((t) => t.id !== closeId);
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
  return (tabs ?? []).map((t) => {
    if (t.id !== activeId) return t;
    // A thumbnail belongs to the page it was captured from; navigating
    // elsewhere must not keep showing the previous page's thumbnail.
    const { thumbnail: _stale, ...rest } = t;
    return { ...rest, url: u, title: cleanTitle(title, u),
      ...(t.url === u && t.thumbnail ? { thumbnail: t.thumbnail } : {}) };
  });
}

/**
 * History stack {entries:[{url,title}], index}. Pushing truncates
 * any forward entries, dedupes consecutive same-url, caps length.
 */
export function pushBrowserHistory(history, url, title = '') {
  const u = cleanUrl(url);
  const entries = Array.isArray(history?.entries) ? history.entries : [];
  const index = clampHistoryIndex(entries, history?.index);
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

const clampHistoryIndex = (entries, index) =>
  entries.length === 0 ? -1
    : Number.isInteger(index)
      ? Math.min(Math.max(0, index), entries.length - 1)
      : entries.length - 1;

export function stepBrowserHistory(history, delta) {
  const entries = Array.isArray(history?.entries) ? history.entries : [];
  const index = clampHistoryIndex(entries, history?.index);
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  const nextIndex = Math.min(Math.max(0, index + step), entries.length - 1);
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
/** Total thumbnail budget per session: 8 x 60k would bloat localStorage
 * (~480k chars) and risk quota eviction of the whole session. */
export const MAX_TOTAL_THUMBNAIL_CHARS = 240_000;
const cleanThumbnail = (t) =>
  typeof t === 'string' && t.startsWith('data:image/') && t.length <= MAX_THUMBNAIL_CHARS ? t : undefined;
/** Set a tab thumbnail. Oversized/invalid keeps the old one; pass
 * null or '' to explicitly clear it. */
export function withTabThumbnail(tabs, tabId, thumbnail) {
  const thumb = cleanThumbnail(thumbnail);
  const clear = thumbnail === null || thumbnail === '';
  return (tabs ?? []).map((t) => {
    if (t.id !== tabId) return t;
    if (clear) { const { thumbnail: _gone, ...rest } = t; return rest; }
    return thumb ? { ...t, thumbnail: thumb } : t;
  });
}
/** Drop thumbnails past the total budget, active tab's first. */
function budgetThumbnails(tabs, activeId) {
  let remaining = MAX_TOTAL_THUMBNAIL_CHARS;
  const keep = new Set();
  const priority = [...tabs.filter((t) => t.id === activeId),
    ...tabs.filter((t) => t.id !== activeId)];
  for (const t of priority) {
    if (t.thumbnail && t.thumbnail.length <= remaining) {
      keep.add(t.id); remaining -= t.thumbnail.length;
    }
  }
  return tabs.map((t) => {
    if (!t.thumbnail || keep.has(t.id)) return t;
    const { thumbnail: _dropped, ...rest } = t; return rest;
  });
}
/** Clean a raw tab list: valid ids only, first of each id wins (later
 * duplicates dropped), capped AFTER filtering so corrupt entries at
 * the front cannot evict valid tabs behind them. Pinned first. */
function cleanTabList(raw, activeId) {
  const seen = new Set(); const out = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    const id = cleanTabId(t?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ ...makeBrowserTab(id, t.url, t.title, isPinned(t)),
      ...(cleanThumbnail(t.thumbnail) ? { thumbnail: cleanThumbnail(t.thumbnail) } : {}) });
    if (out.length >= MAX_BROWSER_TABS) break;
  }
  return budgetThumbnails(pinnedFirst(out), activeId);
}
/** Clean history: filter invalid entries, cap, and REMAP the index so
 * it still points at the same entry (or the nearest kept one before
 * it) instead of whatever slid into its old position. Non-integer /
 * NaN / out-of-range indexes clamp instead of propagating. */
function cleanHistory(rawEntries, rawIndex) {
  const raw = (Array.isArray(rawEntries) ? rawEntries : []).slice(-1000);
  const offset = (Array.isArray(rawEntries) ? rawEntries.length : 0) - raw.length;
  const valid = raw.map((e, pos) => ({ url: cleanUrl(e?.url),
    title: cleanTitle(e?.title, e?.url), pos })).filter((e) => e.url);
  const kept = valid.slice(-MAX_BROWSER_HISTORY);
  if (!kept.length) return { entries: [], index: -1 };
  const wanted = Number.isInteger(rawIndex) ? rawIndex - offset : raw.length - 1;
  const clamped = Math.min(Math.max(0, wanted), raw.length - 1);
  const index = Math.max(0, kept.filter((e) => e.pos <= clamped).length - 1);
  return { entries: kept.map(({ url, title }) => ({ url, title })), index };
}
const cleanClosedTabs = (raw) =>
  (Array.isArray(raw) ? raw : [])
    .map((t) => ({ url: cleanUrl(t?.url), title: cleanTitle(t?.title, t?.url) }))
    .filter((t) => t.url && t.url !== NEW_TAB_URL).slice(-MAX_CLOSED_TABS);
export function serializeBrowserSession({ tabs, activeId, history, closedTabs } = {}) {
  const list = cleanTabList(tabs, activeId);
  return JSON.stringify({ v: 1, tabs: list,
    activeId: resolveActiveTabId(list, activeId),
    history: cleanHistory(history?.entries, history?.index),
    closedTabs: cleanClosedTabs(closedTabs) });
}
export function restoreBrowserSession(json, fallbackId = 'tab-1') {
  let data = null;
  try { data = typeof json === 'string' ? JSON.parse(json) : json; } catch { data = null; }
  if (!data || typeof data !== 'object') data = null;
  const tabs = cleanTabList(data?.tabs, data?.activeId);
  if (!tabs.length) { const tab = makeBrowserTab(fallbackId); return { tabs: [tab], activeId: tab.id,
    history: { entries: [], index: -1 }, closedTabs: [] }; }
  return { tabs,
    activeId: resolveActiveTabId(tabs, data?.activeId),
    history: cleanHistory(data?.history?.entries, data?.history?.index),
    closedTabs: cleanClosedTabs(data?.closedTabs) };
}
/** Close keeping a reopen stack; reopen restores last closed tab. */
export function closeBrowserTabWithStack(tabs, activeId, closeId, fallbackId, closedTabs = []) {
  const closing = (tabs ?? []).find((t) => t.id === closeId);
  const closed = closeBrowserTab(tabs, activeId, closeId, fallbackId);
  const actuallyClosed = closing && !closed.tabs.some((t) => t.id === closeId);
  const stack = actuallyClosed && closing.url !== NEW_TAB_URL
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

/** Duplicate a tab right after its source (url/title/thumbnail/pin
 * copied), activating the copy. Refuses at cap, on unknown source,
 * or if newId is already taken. */
export function duplicateBrowserTab(tabs, sourceId, newId) {
  const list = Array.isArray(tabs) ? tabs : [];
  const idx = list.findIndex((t) => t.id === sourceId);
  if (idx < 0 || list.length >= MAX_BROWSER_TABS ||
      list.some((t) => t.id === cleanTabId(newId)) || !cleanTabId(newId)) {
    return { tabs: list, activeId: idx >= 0 ? sourceId : null, opened: false };
  }
  const src = list[idx];
  const copy = { ...makeBrowserTab(newId, src.url, src.title, isPinned(src)),
    ...(cleanThumbnail(src.thumbnail) ? { thumbnail: src.thumbnail } : {}) };
  return { tabs: [...list.slice(0, idx + 1), copy, ...list.slice(idx + 1)],
    activeId: copy.id, opened: true };
}

/** Pin/unpin a tab. Pinned tabs sort first (stable): pinning lands at
 * the end of the pinned group, unpinning at the front of the rest.
 * Unknown id is a no-op. Returns the new tab list. */
export function togglePinBrowserTab(tabs, tabId) {
  const list = Array.isArray(tabs) ? tabs : [];
  if (!list.some((t) => t.id === tabId)) return list;
  return pinnedFirst(list.map((t) => {
    if (t.id !== tabId) return t;
    if (isPinned(t)) { const { pinned: _off, ...rest } = t; return rest; }
    return { ...t, pinned: true };
  }));
}

/** Move a tab to an index (clamped). A tab cannot cross the
 * pinned/unpinned boundary — pinned stay in the pinned region and
 * vice versa. Unknown id / non-finite index is a no-op. */
export function moveBrowserTab(tabs, tabId, toIndex) {
  const list = pinnedFirst(Array.isArray(tabs) ? tabs : []);
  const from = list.findIndex((t) => t.id === tabId);
  if (from < 0 || !Number.isFinite(toIndex)) return list;
  const pinnedCount = list.filter(isPinned).length;
  const [lo, hi] = isPinned(list[from])
    ? [0, pinnedCount - 1] : [pinnedCount, list.length - 1];
  const to = Math.min(hi, Math.max(lo, Math.trunc(toIndex)));
  if (to === from) return list;
  const next = list.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Move a tab by a relative offset (keyboard / tap arrows). */
export function moveBrowserTabBy(tabs, tabId, delta) {
  const list = Array.isArray(tabs) ? tabs : [];
  const from = list.findIndex((t) => t.id === tabId);
  if (from < 0 || !Number.isFinite(delta)) return pinnedFirst(list);
  return moveBrowserTab(list, tabId, from + Math.trunc(delta));
}

/** Close every tab except keepId and pinned tabs. Closed non-blank
 * tabs go onto the reopen stack in tab order (capped). Unknown
 * keepId closes nothing. */
export function closeOtherBrowserTabs(tabs, keepId, closedTabs = []) {
  const list = Array.isArray(tabs) ? tabs : [];
  const stack = Array.isArray(closedTabs) ? closedTabs : [];
  if (!list.some((t) => t.id === keepId)) {
    return { tabs: list, activeId: null, closedTabs: stack, closedCount: 0 };
  }
  const kept = list.filter((t) => t.id === keepId || isPinned(t));
  const closed = list.filter((t) => t.id !== keepId && !isPinned(t));
  const reopenable = closed.filter((t) => t.url && t.url !== NEW_TAB_URL)
    .map((t) => ({ url: t.url, title: t.title }));
  return { tabs: kept, activeId: keepId,
    closedTabs: [...stack, ...reopenable].slice(-MAX_CLOSED_TABS),
    closedCount: closed.length };
}

/** Search tabs by title/url: every whitespace-separated token must
 * match (case-insensitive). Ranked title-prefix, then title, then
 * url-only; stable within a rank. Empty query returns all tabs. */
export function searchBrowserTabs(tabs, query) {
  const list = Array.isArray(tabs) ? tabs : [];
  const tokens = (typeof query === 'string' ? query : '')
    .toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return list.slice();
  const rank = (t) => {
    const title = (t.title ?? '').toLowerCase();
    const url = (t.url ?? '').toLowerCase();
    if (!tokens.every((tok) => title.includes(tok) || url.includes(tok))) return -1;
    if (title.startsWith(tokens[0])) return 0;
    return tokens.every((tok) => title.includes(tok)) ? 1 : 2;
  };
  return list.map((t, i) => ({ t, i, r: rank(t) })).filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.t);
}

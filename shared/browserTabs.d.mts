export const MAX_BROWSER_TABS: number;
export const MAX_BROWSER_HISTORY: number;
export const NEW_TAB_URL: string;
export const BROWSER_BUILD_MARKER: string;
export function resolveBrowserAddress(raw: string):
  { kind: 'empty' | 'url' | 'search' | 'scheme'; url: string; query: string };
export function shouldAutoLoadBrowser(state: {
  view?: string; gate?: string; loading?: boolean; hasResult?: boolean;
  hasError?: boolean; tabId?: string; tabUrl?: string; lastAutoKey?: string;
}): boolean;
export interface BrowserTab { id: string; url: string; title: string; thumbnail?: string; pinned?: boolean }
export interface BrowserHistoryEntry { url: string; title: string }
export interface BrowserHistory { entries: BrowserHistoryEntry[]; index: number }
export function makeBrowserTab(id: string, url?: string, title?: string, pinned?: boolean): BrowserTab;
export function resolveActiveTabId(tabs: BrowserTab[], activeId: string | null | undefined): string | null;
export function openBrowserTab(tabs: BrowserTab[], id: string, url?: string, title?: string):
  { tabs: BrowserTab[]; activeId: string | null; opened: boolean };
export function closeBrowserTab(tabs: BrowserTab[], activeId: string, closeId: string, fallbackId: string):
  { tabs: BrowserTab[]; activeId: string };
export function updateActiveTab(tabs: BrowserTab[], activeId: string, url: string, title?: string): BrowserTab[];
export function pushBrowserHistory(history: BrowserHistory, url: string, title?: string): BrowserHistory;
export function stepBrowserHistory(history: BrowserHistory, delta: number):
  { history: BrowserHistory; entry: BrowserHistoryEntry | null; moved: boolean };
export function browseCacheKey(url: string): string[];
export function cacheableBrowseResult<T extends object>(data: T): Omit<T, 'session'> | null;

export const MAX_CLOSED_TABS: number;
export const MAX_THUMBNAIL_CHARS: number;
export const MAX_TOTAL_THUMBNAIL_CHARS: number;
export interface BrowserSession { tabs: BrowserTab[]; activeId: string; history: BrowserHistory; closedTabs: BrowserHistoryEntry[] }
export function withTabThumbnail(tabs: BrowserTab[], tabId: string, thumbnail?: string | null): BrowserTab[];
export function serializeBrowserSession(session: Partial<BrowserSession>): string;
export function restoreBrowserSession(json: unknown, fallbackId?: string): BrowserSession;
export function closeBrowserTabWithStack(tabs: BrowserTab[], activeId: string, closeId: string, fallbackId: string, closedTabs?: BrowserHistoryEntry[]): { tabs: BrowserTab[]; activeId: string; closedTabs: BrowserHistoryEntry[] };
export function reopenClosedTab(tabs: BrowserTab[], closedTabs: BrowserHistoryEntry[], newId: string): { tabs: BrowserTab[]; activeId: string | null; closedTabs: BrowserHistoryEntry[]; opened: boolean };
export function duplicateBrowserTab(tabs: BrowserTab[], sourceId: string, newId: string):
  { tabs: BrowserTab[]; activeId: string | null; opened: boolean };
export function togglePinBrowserTab(tabs: BrowserTab[], tabId: string): BrowserTab[];
export function moveBrowserTab(tabs: BrowserTab[], tabId: string, toIndex: number): BrowserTab[];
export function moveBrowserTabBy(tabs: BrowserTab[], tabId: string, delta: number): BrowserTab[];
export function closeOtherBrowserTabs(tabs: BrowserTab[], keepId: string, closedTabs?: BrowserHistoryEntry[]):
  { tabs: BrowserTab[]; activeId: string | null; closedTabs: BrowserHistoryEntry[]; closedCount: number };
export function searchBrowserTabs(tabs: BrowserTab[], query: string): BrowserTab[];

export const MAX_BROWSER_TABS: number;
export const MAX_BROWSER_HISTORY: number;
export const NEW_TAB_URL: string;
export interface BrowserTab { id: string; url: string; title: string; thumbnail?: string }
export interface BrowserHistoryEntry { url: string; title: string }
export interface BrowserHistory { entries: BrowserHistoryEntry[]; index: number }
export function makeBrowserTab(id: string, url?: string, title?: string): BrowserTab;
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
export interface BrowserSession { tabs: BrowserTab[]; activeId: string; history: BrowserHistory; closedTabs: BrowserHistoryEntry[] }
export function withTabThumbnail(tabs: BrowserTab[], tabId: string, thumbnail?: string): BrowserTab[];
export function serializeBrowserSession(session: Partial<BrowserSession>): string;
export function restoreBrowserSession(json: unknown, fallbackId?: string): BrowserSession;
export function closeBrowserTabWithStack(tabs: BrowserTab[], activeId: string, closeId: string, fallbackId: string, closedTabs?: BrowserHistoryEntry[]): { tabs: BrowserTab[]; activeId: string; closedTabs: BrowserHistoryEntry[] };
export function reopenClosedTab(tabs: BrowserTab[], closedTabs: BrowserHistoryEntry[], newId: string): { tabs: BrowserTab[]; activeId: string | null; closedTabs: BrowserHistoryEntry[]; opened: boolean };

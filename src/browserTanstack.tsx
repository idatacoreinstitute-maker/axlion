// TanStack-powered Browser panel shell (Afraz 2026-12-15).
//
// Honest scope: TanStack Start is a full-stack React framework
// (routing + SSR + server functions). It is NOT a browser engine
// and cannot run inside the AstraOS Alpine guest or replace
// Epiphany there. What CAN run here — and now does — is the
// TanStack stack Start is built on: TanStack Router (memory
// history + validated search params for the active tab) and
// TanStack Query (cached page snapshots, so switching back to a
// tab is instant instead of a fresh server Chromium launch).
// The main Axlion app stays plain Vite + React, as Afraz chose.
// The AstraOS desktop Browser icon opens ?app=browser, i.e. this
// panel; Epiphany inside the guest is unchanged.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useNavigate,
  useSearch,
} from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  browseCacheKey,
  cacheableBrowseResult,
  searchBrowserTabs,
  type BrowserTab,
} from '../shared/browserTabs.mjs';
import type { BrowseResponse } from './lib';

/** One QueryClient for the Browser panel: page-snapshot cache. */
export const browserQueryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5 * 60_000, gcTime: 10 * 60_000, retry: false },
  },
});

/** Cache a loaded page (session jar stripped — never cache cookies). */
export function cacheBrowseResult(data: BrowseResponse): void {
  const snapshot = cacheableBrowseResult(data);
  if (snapshot) {
    browserQueryClient.setQueryData(browseCacheKey(data.url), snapshot);
  }
}

/** Instant snapshot for a tab/history revisit, or null. */
export function cachedBrowseResult(url: string): BrowseResponse | null {
  if (!url || url === 'about:blank') return null;
  return (
    browserQueryClient.getQueryData<BrowseResponse>(browseCacheKey(url)) ??
    null
  );
}

export function cachedBrowseCount(): number {
  return browserQueryClient
    .getQueryCache()
    .getAll()
    .filter((q) => q.queryKey[0] === 'axlion-browse').length;
}

interface BrowserSearch {
  tab?: string;
}

// Route tree is module-level; the panel component reads the tab id
// from validated search params and reports changes up to App.
const rootRoute = createRootRoute({ component: () => <Outlet /> });
const browserRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/browser',
  validateSearch: (search: Record<string, unknown>): BrowserSearch => ({
    tab: typeof search.tab === 'string' ? search.tab.slice(0, 64) : undefined,
  }),
  component: BrowserRouteSync,
});
const routeTree = rootRoute.addChildren([browserRoute]);

// App registers its tab-select handler + navigate handle here so
// the module-level route component can talk to it without
// recreating the router on every render.
const bridge: {
  onRouteTab: ((tabId: string) => void) | null;
  navigateToTab: ((tabId: string) => void) | null;
} = { onRouteTab: null, navigateToTab: null };

function BrowserRouteSync() {
  const search = useSearch({ from: browserRoute.id });
  const navigate = useNavigate({ from: browserRoute.id });
  const lastTabRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    bridge.navigateToTab = (tabId: string) => {
      void navigate({ search: { tab: tabId } });
    };
    return () => {
      bridge.navigateToTab = null;
    };
  }, [navigate]);
  useEffect(() => {
    // Router history back/forward lands here with a different tab.
    if (search.tab && search.tab !== lastTabRef.current) {
      lastTabRef.current = search.tab;
      bridge.onRouteTab?.(search.tab);
    }
  }, [search.tab]);
  return null;
}

/** Tell the TanStack Router the active tab changed (pushes history). */
export function navigateBrowserTab(tabId: string): void {
  bridge.navigateToTab?.(tabId);
}

export interface BrowserTanstackShellProps {
  tabs: BrowserTab[];
  activeTabId: string;
  canBack: boolean;
  canForward: boolean;
  loading: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  canReopenClosed?: boolean;
  onReopenClosed?: () => void;
  onBack: () => void;
  onForward: () => void;
  onDuplicateTab?: (tabId: string) => void;
  onTogglePinTab?: (tabId: string) => void;
  onMoveTab?: (tabId: string, delta: number) => void;
  onCloseOtherTabs?: (tabId: string) => void;
}

/**
 * Tab strip + history buttons, wrapped in Query + Router providers.
 * Selecting a tab updates both App state and Router search state;
 * Router back/forward re-selects tabs through the bridge.
 */
export function BrowserTanstackShell(props: BrowserTanstackShellProps) {
  const router = useMemo(
    () =>
      createRouter({
        routeTree,
        history: createMemoryHistory({
          initialEntries: [`/browser?tab=${encodeURIComponent(props.activeTabId)}`],
        }),
      }),
    // Router is created once for the panel's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [tabQuery, setTabQuery] = useState('');
  const visibleTabs = searchBrowserTabs(props.tabs, tabQuery);
  const activeTab = props.tabs.find((tab) => tab.id === props.activeTabId);
  const selectRef = useRef(props.onSelectTab);
  selectRef.current = props.onSelectTab;
  const activeRef = useRef(props.activeTabId);
  activeRef.current = props.activeTabId;
  useEffect(() => {
    bridge.onRouteTab = (tabId) => {
      if (tabId !== activeRef.current) selectRef.current(tabId);
    };
    return () => {
      bridge.onRouteTab = null;
    };
  }, []);

  return (
    <QueryClientProvider client={browserQueryClient}>
      <RouterProvider router={router} />
      <div className="browser-tabs" role="tablist" aria-label="Browser tabs">
        <button
          type="button"
          className="ghost-button browser-nav-button"
          disabled={!props.canBack || props.loading}
          onClick={props.onBack}
          aria-label="Back"
        >
          ←
        </button>
        <button
          type="button"
          className="ghost-button browser-nav-button"
          disabled={!props.canForward || props.loading}
          onClick={props.onForward}
          aria-label="Forward"
        >
          →
        </button>
        {visibleTabs.map((tab) => (
          <span
            key={tab.id}
            className={`browser-tab${tab.id === props.activeTabId ? ' browser-tab-active' : ''}`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === props.activeTabId}
              className="browser-tab-label"
              title={tab.url}
              disabled={props.loading && tab.id !== props.activeTabId}
              onClick={() => {
                props.onSelectTab(tab.id);
                navigateBrowserTab(tab.id);
              }}
            >
              {tab.thumbnail ? (
                <img className="browser-tab-thumb" src={tab.thumbnail} alt="" />
              ) : null}
              {tab.pinned ? '📌 ' : ''}{tab.title}
            </button>
            {!tab.pinned && (
              <button
                type="button"
                className="browser-tab-close"
                aria-label={`Close tab ${tab.title}`}
                onClick={() => props.onCloseTab(tab.id)}
              >
                ×
              </button>
            )}
          </span>
        ))}
        <button
          type="button"
          className="ghost-button browser-nav-button"
          onClick={props.onNewTab}
          aria-label="New tab"
          title="New tab (max 8)"
        >
          +
        </button>
        <button
          type="button"
          className="ghost-button browser-nav-button"
          disabled={!props.canReopenClosed}
          onClick={props.onReopenClosed}
          aria-label="Reopen closed tab"
          title="Reopen closed tab"
        >
          ↩
        </button>
      </div>
      <div className="field-row" aria-label="Tab tools">
        <input
          className="grow"
          value={tabQuery}
          onChange={(e) => setTabQuery(e.target.value)}
          placeholder="Search tabs"
          aria-label="Search tabs"
        />
        {activeTab && props.onDuplicateTab && (
          <button type="button" className="ghost-button"
            onClick={() => props.onDuplicateTab?.(activeTab.id)}>Duplicate</button>
        )}
        {activeTab && props.onTogglePinTab && (
          <button type="button" className="ghost-button" aria-pressed={!!activeTab.pinned}
            onClick={() => props.onTogglePinTab?.(activeTab.id)}>
            {activeTab.pinned ? 'Unpin' : 'Pin'}
          </button>
        )}
        {activeTab && props.onMoveTab && (
          <>
            <button type="button" className="ghost-button" aria-label="Move tab left"
              onClick={() => props.onMoveTab?.(activeTab.id, -1)}>← Move</button>
            <button type="button" className="ghost-button" aria-label="Move tab right"
              onClick={() => props.onMoveTab?.(activeTab.id, 1)}>Move →</button>
          </>
        )}
        {activeTab && props.onCloseOtherTabs && props.tabs.length > 1 && (
          <button type="button" className="ghost-button"
            onClick={() => props.onCloseOtherTabs?.(activeTab.id)}>Close others</button>
        )}
      </div>
      {tabQuery && visibleTabs.length === 0 && (
        <p className="muted small" role="status">No tabs match “{tabQuery}”.</p>
      )}
    </QueryClientProvider>
  );
}

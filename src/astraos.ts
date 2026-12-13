// AstraOS desktop shell (Afraz 2026-12-13): every AstraOS feature
// lives behind ONE sidebar button. Clicking it opens an actual OS
// desktop inside Axlion — app icons, a dock, draggable windows, and
// AstraOS's own cursor. This module is the pure window-manager logic
// (open/close/focus/minimize/maximize/move/resize) so it can be unit
// tested without a DOM. It is an OS shell in the web app: real apps,
// real windows, real cursor — not a bootable OS or a VM (The Computer
// VM backend is separate and still not connected).

export const ASTRAOS_APPS = [
  'cluster', 'animatus', 'selfheal', 'neois', 'maker', 'browser',
  'terminal', 'files', 'settings',
] as const;
export type AstraAppId = (typeof ASTRAOS_APPS)[number];

export const ASTRAOS_APP_LABELS: Record<AstraAppId, string> = {
  cluster: 'Model Cluster',
  animatus: 'Animatus',
  selfheal: 'Self-Heal',
  neois: 'Neois',
  maker: 'Live Maker',
  browser: 'Browser',
  terminal: 'Terminal',
  files: 'Files',
  settings: 'Settings',
};

export function isAstraApp(value: string): value is AstraAppId {
  return (ASTRAOS_APPS as readonly string[]).includes(value);
}

export interface OsWindowState {
  app: AstraAppId;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  minimized: boolean;
  maximized: boolean;
  /** Rect to restore to when un-maximizing. */
  restore?: { x: number; y: number; width: number; height: number };
}

export interface OsState {
  windows: Partial<Record<AstraAppId, OsWindowState>>;
  focused: AstraAppId | null;
  zCounter: number;
}

export const EMPTY_OS_STATE: OsState = { windows: {}, focused: null, zCounter: 0 };

export interface OsViewport { width: number; height: number }

export const OS_DOCK_HEIGHT = 64;
export const OS_MOBILE_MAX_WIDTH = 820;
export const OS_MIN_WINDOW_WIDTH = 300;
export const OS_MIN_WINDOW_HEIGHT = 240;

export function isMobileViewport(viewport: OsViewport): boolean {
  return viewport.width <= OS_MOBILE_MAX_WIDTH;
}

/**
 * Where a newly opened window lands. Desktop: a large calm window,
 * cascaded by how many are already open. Mobile (Afraz's iPhone):
 * near-full-screen with a small margin, above the dock.
 */
export function defaultWindowRect(
  openCount: number,
  viewport: OsViewport,
): { x: number; y: number; width: number; height: number } {
  const usableHeight = Math.max(240, viewport.height - OS_DOCK_HEIGHT);
  if (isMobileViewport(viewport)) {
    return {
      x: 8,
      y: 8,
      width: Math.max(280, viewport.width - 16),
      height: Math.max(320, usableHeight - 16),
    };
  }
  const width = Math.min(980, Math.max(560, viewport.width - 180));
  const height = Math.min(760, Math.max(420, usableHeight - 56));
  const cascade = (openCount % 6) * 34;
  return {
    x: clamp(28 + cascade, 0, Math.max(0, viewport.width - width - 8)),
    y: clamp(20 + cascade, 0, Math.max(0, usableHeight - height - 8)),
    width,
    height,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Keep a window reachable: title bar never leaves the desktop. */
export function clampWindowPosition(
  rect: { x: number; y: number; width: number; height: number },
  viewport: OsViewport,
): { x: number; y: number } {
  const usableHeight = Math.max(240, viewport.height - OS_DOCK_HEIGHT);
  return {
    // At least 120px of the window (and its title bar) stays on-screen.
    x: clamp(rect.x, -(rect.width - 120), Math.max(0, viewport.width - 120)),
    y: clamp(rect.y, 0, Math.max(0, usableHeight - 44)),
  };
}

export function clampWindowSize(
  size: { width: number; height: number },
  viewport: OsViewport,
): { width: number; height: number } {
  const usableHeight = Math.max(240, viewport.height - OS_DOCK_HEIGHT);
  return {
    width: clamp(size.width, OS_MIN_WINDOW_WIDTH, Math.max(OS_MIN_WINDOW_WIDTH, viewport.width - 8)),
    height: clamp(size.height, OS_MIN_WINDOW_HEIGHT, Math.max(OS_MIN_WINDOW_HEIGHT, usableHeight - 8)),
  };
}

function withWindow(state: OsState, win: OsWindowState, focused: AstraAppId | null): OsState {
  return {
    windows: { ...state.windows, [win.app]: win },
    focused,
    zCounter: Math.max(state.zCounter, win.z),
  };
}

/** Open an app window, or focus + un-minimize it if already open. */
export function openWindow(state: OsState, app: AstraAppId, viewport: OsViewport): OsState {
  const z = state.zCounter + 1;
  const existing = state.windows[app];
  if (existing) {
    return withWindow(state, { ...existing, z, minimized: false }, app);
  }
  const rect = defaultWindowRect(Object.keys(state.windows).length, viewport);
  return withWindow(
    state,
    { app, ...rect, z, minimized: false, maximized: false },
    app,
  );
}

export function focusWindow(state: OsState, app: AstraAppId): OsState {
  const existing = state.windows[app];
  if (!existing) return state;
  if (state.focused === app && !existing.minimized) return state;
  return withWindow(state, { ...existing, z: state.zCounter + 1, minimized: false }, app);
}

/** Closing unmounts that app; persisted data (Files, projects) is untouched. */
export function closeWindow(state: OsState, app: AstraAppId): OsState {
  if (!state.windows[app]) return state;
  const windows = { ...state.windows };
  delete windows[app];
  const remaining = Object.values(windows).filter(
    (w): w is OsWindowState => Boolean(w) && !w!.minimized,
  );
  const focused = remaining.length
    ? remaining.reduce((top, w) => (w.z > top.z ? w : top)).app
    : null;
  return { windows, focused, zCounter: state.zCounter };
}

/** Minimize keeps the app mounted (hidden) so its state survives. */
export function minimizeWindow(state: OsState, app: AstraAppId): OsState {
  const existing = state.windows[app];
  if (!existing) return state;
  const next = withWindow(state, { ...existing, minimized: true }, state.focused);
  if (state.focused !== app) return next;
  const remaining = Object.values(next.windows).filter(
    (w): w is OsWindowState => Boolean(w) && !w!.minimized,
  );
  return {
    ...next,
    focused: remaining.length
      ? remaining.reduce((top, w) => (w.z > top.z ? w : top)).app
      : null,
  };
}

export function toggleMaximizeWindow(state: OsState, app: AstraAppId): OsState {
  const existing = state.windows[app];
  if (!existing) return state;
  if (existing.maximized && existing.restore) {
    return withWindow(
      state,
      { ...existing, ...existing.restore, maximized: false, restore: undefined, minimized: false, z: state.zCounter + 1 },
      app,
    );
  }
  return withWindow(
    state,
    {
      ...existing,
      maximized: true,
      minimized: false,
      z: state.zCounter + 1,
      restore: { x: existing.x, y: existing.y, width: existing.width, height: existing.height },
    },
    app,
  );
}

export function moveWindow(
  state: OsState,
  app: AstraAppId,
  x: number,
  y: number,
  viewport: OsViewport,
): OsState {
  const existing = state.windows[app];
  if (!existing || existing.maximized) return state;
  const pos = clampWindowPosition({ ...existing, x, y }, viewport);
  return withWindow(state, { ...existing, ...pos }, state.focused);
}

export function resizeWindow(
  state: OsState,
  app: AstraAppId,
  width: number,
  height: number,
  viewport: OsViewport,
): OsState {
  const existing = state.windows[app];
  if (!existing || existing.maximized) return state;
  const size = clampWindowSize({ width, height }, viewport);
  return withWindow(state, { ...existing, ...size }, state.focused);
}

/** Open apps in dock order (the fixed app order, only those open). */
export function openApps(state: OsState): AstraAppId[] {
  return ASTRAOS_APPS.filter((app) => Boolean(state.windows[app]));
}

/** Windows sorted back-to-front for rendering. */
export function windowsByZ(state: OsState): OsWindowState[] {
  return Object.values(state.windows)
    .filter((w): w is OsWindowState => Boolean(w))
    .sort((a, b) => a.z - b.z);
}

export type OsCursorKind = 'default' | 'pointer' | 'text' | 'grab' | 'grabbing' | 'crosshair';

/**
 * Which AstraOS cursor to show for a hovered element, described by
 * plain facts so it is testable without a DOM. The desktop component
 * gathers these from the real event target.
 */
export function cursorKindForTarget(facts: {
  tagName?: string;
  isTitleBar?: boolean;
  isBrowserHead?: boolean;
  isAnimatusStage?: boolean;
  isClickable?: boolean;
  dragging?: boolean;
}): OsCursorKind {
  if (facts.dragging) return 'grabbing';
  const tag = (facts.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return 'text';
  if (facts.isTitleBar) return 'grab';
  if (facts.isBrowserHead || facts.isAnimatusStage) return 'crosshair';
  if (facts.isClickable || tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || tag === 'LABEL') {
    return 'pointer';
  }
  return 'default';
}

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  ASTRAOS_APPS,
  ASTRAOS_APP_LABELS,
  WINDOW_CONTROL_ORDER,
  applySnap,
  closeWindow,
  cursorKindForTarget,
  cycleFocus,
  filterApps,
  focusWindow,
  minimizeWindow,
  moveWindow,
  openWindow,
  recentApps,
  resizeWindow,
  snapRect,
  snapZoneForPointer,
  toggleMaximizeWindow,
  windowsByZ,
  type AstraAppId,
  type OsCursorKind,
  type OsSnapZone,
  type OsState,
  type OsWindowState,
} from './astraos';

// AstraOS desktop (Afraz 2026-12-13): ONE sidebar button opens an
// actual OS inside Axlion. Afraz asked for a Windows 11 feel
// specifically ("ELEVEN"): centered taskbar with Start, centered
// Start menu with pinned apps + search, desktop icons in left
// columns, acrylic/frosted light surfaces, bloom-style soft
// wallpaper, rounded windows with controls top-right, snap to
// edges, system tray clock/date bottom-right, and AstraOS's own
// Windows-style cursor. AstraOS branding throughout — no Microsoft
// logos, assets, or trademarks — and Axlion's white, peaceful
// palette. Honest limit: this is an OS shell in the web app (real
// apps, windows, cursor), not a bootable OS/VM and not Windows.
// The Computer VM backend is separate and still not connected.

export const ASTRAOS_APP_GLYPHS: Record<AstraAppId, string> = {
  cluster: '◉',
  animatus: '✎',
  selfheal: '✚',
  neois: '⬡',
  maker: '◆',
  browser: '◎',
  terminal: '>_',
  linux: '🐧',
  appstore: '▦',
  minicad: '⬢',
  files: '▭',
  settings: '⚙',
};

interface Ripple { id: number; x: number; y: number }

/** App Store launcher installed in AstraOS: desktop/Start icon that
 * opens the app's homepage in the Browser. Not the Linux binary. */
export interface OsInstalledLauncher {
  id: string;
  name: string;
  icon: string | null;
  homepage: string | null;
}

export default function AstraOS({
  state,
  onState,
  renderApp,
  selfHealPending,
  onExitToComms,
  ownerLabel,
  hidden,
  installedLaunchers = [],
  onLaunchInstalled,
}: {
  state: OsState;
  onState: (next: OsState) => void;
  renderApp: (app: AstraAppId) => ReactNode;
  selfHealPending: number;
  onExitToComms: () => void;
  ownerLabel?: string;
  hidden: boolean;
  installedLaunchers?: OsInstalledLauncher[];
  onLaunchInstalled?: (launcher: OsInstalledLauncher) => void;
}) {
  const desktopRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const resizingRef = useRef(false);
  const [cursorKind, setCursorKind] = useState<OsCursorKind>('default');
  const [cursorVisible, setCursorVisible] = useState(false);
  const [cursorPressed, setCursorPressed] = useState(false);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [startOpen, setStartOpen] = useState(false);
  const [startQuery, setStartQuery] = useState('');
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [selectedIcon, setSelectedIcon] = useState<AstraAppId | null>(null);
  const [snapPreview, setSnapPreview] = useState<OsSnapZone | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(timer);
  }, []);

  // Esc closes Start / context menu; Alt+Tab cycles windows
  // (browsers may reserve Alt+Tab at OS level — then it just never
  // reaches us, which is fine and honest).
  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStartOpen(false);
        setStartQuery('');
        setContextMenu(null);
      } else if (e.altKey && e.key === 'Tab') {
        e.preventDefault();
        onState(cycleFocus(state, e.shiftKey ? -1 : 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hidden, state, onState]);

  function viewport() {
    const el = desktopRef.current;
    return {
      width: el?.clientWidth || window.innerWidth,
      height: el?.clientHeight || window.innerHeight,
    };
  }

  function openApp(app: AstraAppId) {
    setStartOpen(false);
    setStartQuery('');
    setContextMenu(null);
    setSelectedIcon(app);
    onState(openWindow(state, app, viewport()));
  }

  function taskbarAppClick(app: AstraAppId) {
    setStartOpen(false);
    setContextMenu(null);
    if (state.focused === app && !state.windows[app]?.minimized) {
      onState(minimizeWindow(state, app));
    } else {
      onState(openWindow(state, app, viewport()));
    }
  }

  // Snap while dragging a title bar (desktop pointer only; touch
  // drags never snap, so iPhone window moves stay predictable).
  function snapZoneAt(clientX: number, clientY: number): OsSnapZone | null {
    const desktop = desktopRef.current;
    if (!desktop) return null;
    const rect = desktop.getBoundingClientRect();
    return snapZoneForPointer(clientX - rect.left, clientY - rect.top, viewport());
  }

  // ---- AstraOS's own cursor ----
  // Native cursor is hidden inside the OS (CSS); this element is the
  // cursor. Transform-only updates via ref so it never lags behind a
  // React re-render, and pointer-events: none so it never blocks a
  // click. Touch gets a tap ripple/dot instead of a floating cursor.
  function onDesktopPointerMove(e: ReactPointerEvent) {
    if (e.pointerType === 'touch') return;
    const desktop = desktopRef.current;
    const cursor = cursorRef.current;
    if (!desktop || !cursor) return;
    const rect = desktop.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    cursor.style.transform = `translate(${x}px, ${y}px)`;
    if (!cursorVisible) setCursorVisible(true);
    const target = e.target as HTMLElement;
    const kind = cursorKindForTarget({
      // The Browser head's transparent keyboard overlay is an <input>,
      // but over the head the cursor is a crosshair, not an I-beam.
      tagName: target.classList?.contains('browser-key-overlay') ? 'DIV' : target.tagName,
      isTitleBar: Boolean(target.closest('.os-titlebar')),
      isBrowserHead: Boolean(target.closest('.browser-head')),
      isAnimatusStage: Boolean(target.closest('.animatus-stage')),
      isResizeHandle: Boolean(target.closest('.os-resize-handle')),
      isClickable: Boolean(
        target.closest('button, a, summary, label, [role="button"], .os-icon, .os-taskbar-item'),
      ),
      dragging: draggingRef.current,
      resizing: resizingRef.current,
    });
    if (kind !== cursorKind) setCursorKind(kind);
  }

  function onDesktopPointerDown(e: ReactPointerEvent) {
    const desktop = desktopRef.current;
    if (!desktop) return;
    const target = e.target as HTMLElement;
    // Clicking outside Start / the context menu closes them, like Windows.
    if (!target.closest('.os-start-menu, .os-start-button')) {
      setStartOpen(false);
      setStartQuery('');
    }
    if (!target.closest('.os-context-menu')) setContextMenu(null);
    if (target === desktop || target.classList.contains('os-wallpaper')) {
      setSelectedIcon(null);
    }
    const rect = desktop.getBoundingClientRect();
    setCursorPressed(true);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      const ripple = { id: Date.now() + Math.random(), x: e.clientX - rect.left, y: e.clientY - rect.top };
      setRipples((prev) => [...prev.slice(-5), ripple]);
      setTimeout(() => setRipples((prev) => prev.filter((r) => r.id !== ripple.id)), 600);
    }
  }

  function onDesktopContextMenu(e: React.MouseEvent) {
    const target = e.target as HTMLElement;
    // Only on the desktop itself — windows/taskbar/Start keep theirs.
    if (target.closest('.os-window, .os-taskbar, .os-start-menu, .os-context-menu')) return;
    e.preventDefault();
    const desktop = desktopRef.current;
    if (!desktop) return;
    const rect = desktop.getBoundingClientRect();
    setStartOpen(false);
    setContextMenu({
      x: Math.min(e.clientX - rect.left, Math.max(8, rect.width - 220)),
      y: Math.min(e.clientY - rect.top, Math.max(8, rect.height - 190)),
    });
  }

  const recent = recentApps(state);
  const startResults = filterApps(startQuery);
  const clock = formatClock(now);
  const dateLabel = now.toLocaleDateString([], { month: 'numeric', day: 'numeric', year: 'numeric' });

  return (
    <div
      ref={desktopRef}
      className={`astraos-desktop${hidden ? ' astraos-hidden' : ''}`}
      aria-label="AstraOS desktop"
      onPointerMove={onDesktopPointerMove}
      onPointerDown={onDesktopPointerDown}
      onPointerUp={() => setCursorPressed(false)}
      onPointerLeave={() => {
        setCursorVisible(false);
        setCursorPressed(false);
      }}
      onContextMenu={onDesktopContextMenu}
    >
      <div className="os-wallpaper" aria-hidden="true" key={refreshTick} />

      <div className="os-desktop-icons" role="list" aria-label="AstraOS apps">
        {ASTRAOS_APPS.map((app) => (
          <button
            key={app}
            type="button"
            role="listitem"
            className={`os-icon${selectedIcon === app ? ' selected' : ''}`}
            data-app={app}
            onClick={() => openApp(app)}
            onFocus={() => setSelectedIcon(app)}
            aria-label={`Open ${ASTRAOS_APP_LABELS[app]}`}
          >
            <span className="os-icon-glyph" aria-hidden="true">{ASTRAOS_APP_GLYPHS[app]}</span>
            <span className="os-icon-label">
              {ASTRAOS_APP_LABELS[app]}
              {app === 'terminal' && <span className="sim-tag">simulated</span>}
            </span>
            {app === 'selfheal' && selfHealPending > 0 && (
              <span className="badge badge-failed os-icon-badge">{selfHealPending}</span>
            )}
            {state.windows[app] && <span className="os-running-dot" aria-hidden="true" />}
          </button>
        ))}
        {installedLaunchers.map((launcher) => (
          <button
            key={launcher.id}
            type="button"
            role="listitem"
            className="os-icon os-installed-icon"
            data-installed-app={launcher.id}
            onClick={() => onLaunchInstalled?.(launcher)}
            aria-label={`Open ${launcher.name} launcher (homepage in Browser)`}
            title={`${launcher.name} — App Store launcher, opens its homepage in Browser`}
          >
            {launcher.icon ? (
              <img className="os-icon-img" src={launcher.icon} alt="" loading="lazy" />
            ) : (
              <span className="os-icon-glyph" aria-hidden="true">▦</span>
            )}
            <span className="os-icon-label">{launcher.name}</span>
          </button>
        ))}
      </div>

      {snapPreview && (
        <div
          className="os-snap-preview"
          aria-hidden="true"
          style={snapRect(snapPreview, viewport())}
        />
      )}

      {windowsByZ(state).map((win, index) => (
        <OsWindow
          key={win.app}
          win={win}
          zIndex={10 + index}
          focused={state.focused === win.app}
          badge={win.app === 'selfheal' ? selfHealPending : 0}
          onFocus={() => onState(focusWindow(state, win.app))}
          onClose={() => onState(closeWindow(state, win.app))}
          onMinimize={() => onState(minimizeWindow(state, win.app))}
          onToggleMaximize={() => onState(toggleMaximizeWindow(state, win.app))}
          onMove={(x, y) => onState(moveWindow(state, win.app, x, y, viewport()))}
          onResize={(w, h) => onState(resizeWindow(state, win.app, w, h, viewport()))}
          onDragState={(dragging) => {
            draggingRef.current = dragging;
            setCursorKind(dragging ? 'grabbing' : 'grab');
            if (!dragging) setSnapPreview(null);
          }}
          onResizeState={(resizing) => {
            resizingRef.current = resizing;
            setCursorKind(resizing ? 'resize-nwse' : 'default');
          }}
          onSnapDrag={(clientX, clientY) => setSnapPreview(snapZoneAt(clientX, clientY))}
          onSnapDrop={(clientX, clientY) => {
            const zone = snapZoneAt(clientX, clientY);
            setSnapPreview(null);
            if (!zone) return false;
            onState(applySnap(state, win.app, zone, viewport()));
            return true;
          }}
        >
          {renderApp(win.app)}
        </OsWindow>
      ))}

      {contextMenu && (
        <div
          className="os-context-menu"
          role="menu"
          aria-label="Desktop menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              // Real refresh: re-render wallpaper/icons, clear
              // selection, update the clock. Nothing fake.
              setContextMenu(null);
              setSelectedIcon(null);
              setNow(new Date());
              setRefreshTick((t) => t + 1);
            }}
          >
            Refresh
          </button>
          <button type="button" role="menuitem" onClick={() => openApp('settings')}>
            Open Settings
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              onExitToComms();
            }}
          >
            Back to COMMS
          </button>
        </div>
      )}

      {startOpen && (
        <div className="os-start-menu" role="dialog" aria-label="Start menu">
          <div className="os-start-search">
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              value={startQuery}
              placeholder="Search apps"
              aria-label="Search apps"
              autoFocus={typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches}
              onChange={(e) => setStartQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && startResults[0]) openApp(startResults[0]);
                if (e.key === 'Escape' && startQuery) {
                  e.stopPropagation();
                  setStartQuery('');
                }
              }}
            />
          </div>

          <p className="os-start-heading">{startQuery ? 'Results' : 'Pinned'}</p>
          {startResults.length === 0 ? (
            <p className="os-start-empty">No apps match “{startQuery}”.</p>
          ) : (
            <div className="os-start-grid">
              {startResults.map((app) => (
                <button
                  key={app}
                  type="button"
                  className="os-start-app"
                  data-app={app}
                  onClick={() => openApp(app)}
                  aria-label={`Open ${ASTRAOS_APP_LABELS[app]}`}
                >
                  <span className="os-icon-glyph" aria-hidden="true">{ASTRAOS_APP_GLYPHS[app]}</span>
                  <span className="os-start-app-label">
                    {ASTRAOS_APP_LABELS[app]}
                    {app === 'terminal' && <span className="sim-tag">simulated</span>}
                  </span>
                  {app === 'selfheal' && selfHealPending > 0 && (
                    <span className="badge badge-failed os-icon-badge">{selfHealPending}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {!startQuery && installedLaunchers.length > 0 && (
            <>
              <p className="os-start-heading">Installed from App Store</p>
              <div className="os-start-grid">
                {installedLaunchers.map((launcher) => (
                  <button
                    key={launcher.id}
                    type="button"
                    className="os-start-app"
                    data-installed-app={launcher.id}
                    onClick={() => {
                      setStartOpen(false);
                      onLaunchInstalled?.(launcher);
                    }}
                    aria-label={`Open ${launcher.name} launcher (homepage in Browser)`}
                  >
                    {launcher.icon ? (
                      <img className="os-icon-img" src={launcher.icon} alt="" loading="lazy" />
                    ) : (
                      <span className="os-icon-glyph" aria-hidden="true">▦</span>
                    )}
                    <span className="os-start-app-label">{launcher.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {!startQuery && recent.length > 0 && (
            <>
              <p className="os-start-heading">Recommended</p>
              <div className="os-start-recent">
                {recent.map((app) => (
                  <button
                    key={app}
                    type="button"
                    className="os-start-recent-item"
                    data-app={app}
                    onClick={() => openApp(app)}
                  >
                    <span className="os-icon-glyph" aria-hidden="true">{ASTRAOS_APP_GLYPHS[app]}</span>
                    <span>
                      <span className="os-start-recent-name">{ASTRAOS_APP_LABELS[app]}</span>
                      <span className="os-start-recent-sub">
                        {state.windows[app]?.minimized ? 'Minimized — tap to restore' : 'Recently opened'}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="os-start-footer">
            <span className="os-start-owner">
              <span className="os-start-avatar" aria-hidden="true">✦</span>
              {ownerLabel || 'This device'}
            </span>
            <span className="os-start-footer-actions">
              <button type="button" onClick={() => openApp('settings')}>Settings</button>
              <button
                type="button"
                onClick={() => {
                  setStartOpen(false);
                  onExitToComms();
                }}
              >
                COMMS
              </button>
            </span>
          </div>
        </div>
      )}

      <div className="os-taskbar" aria-label="AstraOS taskbar">
        <div className="os-taskbar-side" aria-hidden="true" />
        <div className="os-taskbar-center">
          <button
            type="button"
            className={`os-taskbar-item os-start-button${startOpen ? ' active' : ''}`}
            aria-label="Start"
            aria-expanded={startOpen}
            onClick={() => {
              setContextMenu(null);
              setStartOpen((open) => !open);
              setStartQuery('');
            }}
          >
            <span className="os-start-mark" aria-hidden="true">✦</span>
            <span className="os-taskbar-label">Start</span>
          </button>
          {ASTRAOS_APPS.map((app) => {
            const win = state.windows[app];
            const isActive = state.focused === app && !win?.minimized;
            return (
              <button
                key={app}
                type="button"
                className={`os-taskbar-item${isActive ? ' active' : ''}${win ? ' running' : ''}`}
                data-app={app}
                aria-label={`${ASTRAOS_APP_LABELS[app]}${win ? (win.minimized ? ' (minimized)' : ' (running)') : ''}`}
                onClick={() => taskbarAppClick(app)}
              >
                <span className="os-icon-glyph" aria-hidden="true">{ASTRAOS_APP_GLYPHS[app]}</span>
                {app === 'selfheal' && selfHealPending > 0 && (
                  <span className="badge badge-failed os-taskbar-badge">{selfHealPending}</span>
                )}
                {win && <span className="os-running-dot" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <div className="os-tray">
          <button
            type="button"
            className="os-tray-comms"
            onClick={onExitToComms}
            aria-label="Back to COMMS chat"
          >
            COMMS
          </button>
          <span className="os-clock" aria-label={`Time ${clock}, ${dateLabel}`}>
            <span>{clock}</span>
            <span className="os-clock-date">{dateLabel}</span>
          </span>
        </div>
      </div>

      {ripples.map((ripple) => (
        <span
          key={ripple.id}
          className="os-cursor-ripple"
          style={{ left: ripple.x, top: ripple.y }}
          aria-hidden="true"
        />
      ))}

      <div
        ref={cursorRef}
        className={`os-cursor os-cursor-${cursorKind}${cursorPressed ? ' os-cursor-pressed' : ''}`}
        style={{ opacity: cursorVisible ? 1 : 0 }}
        aria-hidden="true"
      >
        <OsCursorGlyph kind={cursorKind} />
      </div>
    </div>
  );
}

/** Windows-style cursor glyphs, drawn by AstraOS (no MS assets):
 * white arrow with dark outline, hand over clickable, I-beam,
 * crosshair, resize arrows, busy spinner ring. */
function OsCursorGlyph({ kind }: { kind: OsCursorKind }) {
  if (kind === 'text') {
    return (
      <svg width="18" height="24" viewBox="0 0 18 24">
        <path d="M4 3h10M9 3v18M4 21h10" stroke="#1f2321" strokeWidth="2" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'crosshair') {
    return (
      <svg width="24" height="24" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="6" fill="none" stroke="#2f7d6b" strokeWidth="1.8" />
        <path d="M12 1v6M12 17v6M1 12h6M17 12h6" stroke="#1f2321" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'pointer') {
    // Link-select hand.
    return (
      <svg width="24" height="26" viewBox="0 0 24 26">
        <path
          d="M9 11V4.5a1.8 1.8 0 0 1 3.6 0V10l.7-2.2a1.7 1.7 0 0 1 3.3.9l.5-1.4a1.7 1.7 0 0 1 3.2 1l.4 4.2c.3 4.6-2.4 9.5-7.2 9.5-3.9 0-5.6-1.9-7.6-5L3.6 13c-.6-1-.2-2.2.8-2.7.8-.4 1.8-.1 2.3.7L9 14z"
          fill="#ffffff"
          stroke="#1f2321"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === 'resize-nwse') {
    return (
      <svg width="24" height="24" viewBox="0 0 24 24">
        <path
          d="M4 4l5 1-3.5 3.5L9 12l-3.5 3.5L9 19l-5 1 1-5 3.5 3.5L12 15l3.5 3.5L19 15l1 5-5-1 3.5-3.5L15 12l3.5-3.5L15 5l5-1-1 5-3.5-3.5L12 9 8.5 5.5 5 9z"
          fill="#ffffff"
          stroke="#1f2321"
          strokeWidth="1.3"
          strokeLinejoin="round"
          transform="rotate(45 12 12) scale(0.92) translate(1 1)"
        />
      </svg>
    );
  }
  if (kind === 'busy') {
    return (
      <svg width="24" height="24" viewBox="0 0 24 24" className="os-cursor-spinner">
        <circle cx="12" cy="12" r="8" fill="none" stroke="rgba(31,35,33,0.25)" strokeWidth="3" />
        <path d="M20 12a8 8 0 0 0-8-8" fill="none" stroke="#2f7d6b" strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }
  // Default / grab / grabbing: the classic arrow, tip at top-left.
  return (
    <svg width="22" height="26" viewBox="0 0 22 26">
      <path
        d="M3 1.5 19 13.5l-7.2 1.1 3.4 7-3.4 1.7-3.5-7L3 21z"
        fill="#ffffff"
        stroke="#1f2321"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {(kind === 'grab' || kind === 'grabbing') && (
        <circle cx="16" cy="5" r="3.4" fill={kind === 'grabbing' ? '#2f7d6b' : 'none'} stroke="#2f7d6b" strokeWidth="1.6" />
      )}
    </svg>
  );
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function OsWindow({
  win,
  zIndex,
  focused,
  badge,
  onFocus,
  onClose,
  onMinimize,
  onToggleMaximize,
  onMove,
  onResize,
  onDragState,
  onResizeState,
  onSnapDrag,
  onSnapDrop,
  children,
}: {
  win: OsWindowState;
  zIndex: number;
  focused: boolean;
  badge: number;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onMove: (x: number, y: number) => void;
  onResize: (width: number, height: number) => void;
  onDragState: (dragging: boolean) => void;
  onResizeState: (resizing: boolean) => void;
  onSnapDrag: (clientX: number, clientY: number) => void;
  onSnapDrop: (clientX: number, clientY: number) => boolean;
  children: ReactNode;
}) {
  const windowRef = useRef<HTMLElement | null>(null);
  const label = ASTRAOS_APP_LABELS[win.app];

  // Drag by the title bar: move the element directly during the drag
  // (no re-render lag), commit the clamped position on release.
  // Desktop pointer only: dragging to a screen edge shows a snap
  // preview and dropping snaps (top = maximize, sides = half).
  function onTitlePointerDown(e: ReactPointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    onFocus();
    if (win.maximized) return;
    const el = windowRef.current;
    if (!el) return;
    const canSnap = e.pointerType !== 'touch';
    const startX = e.clientX;
    const startY = e.clientY;
    let dx = 0;
    let dy = 0;
    let lastX = e.clientX;
    let lastY = e.clientY;
    onDragState(true);
    const move = (ev: PointerEvent) => {
      dx = ev.clientX - startX;
      dy = ev.clientY - startY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      if (canSnap) onSnapDrag(ev.clientX, ev.clientY);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.style.transform = '';
      onDragState(false);
      if (canSnap && (dx || dy) && onSnapDrop(lastX, lastY)) return;
      if (dx || dy) onMove(win.x + dx, win.y + dy);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function onResizePointerDown(e: ReactPointerEvent) {
    e.stopPropagation();
    onFocus();
    if (win.maximized) return;
    const el = windowRef.current;
    if (!el) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let width = win.width;
    let height = win.height;
    onResizeState(true);
    const move = (ev: PointerEvent) => {
      width = win.width + (ev.clientX - startX);
      height = win.height + (ev.clientY - startY);
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onResizeState(false);
      onResize(width, height);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  const controlHandlers = {
    minimize: onMinimize,
    maximize: onToggleMaximize,
    close: onClose,
  } as const;
  const controlLabels = {
    minimize: `Minimize ${label}`,
    maximize: win.maximized ? `Restore ${label}` : `Maximize ${label}`,
    close: `Close ${label}`,
  } as const;
  const controlGlyphs = {
    minimize: '–',
    maximize: win.maximized ? '❐' : '□',
    close: '×',
  } as const;

  return (
    <section
      ref={windowRef}
      className={`os-window${focused ? ' focused' : ' unfocused'}${win.maximized ? ' maximized' : ''}${win.snapped ? ` snapped snapped-${win.snapped}` : ''}`}
      data-app={win.app}
      aria-label={`${label} window`}
      style={{
        left: win.maximized ? 0 : win.x,
        top: win.maximized ? 0 : win.y,
        width: win.maximized ? '100%' : win.width,
        height: win.maximized ? 'calc(100% - 56px)' : win.height,
        zIndex,
        // Minimized windows stay mounted (state survives), just hidden.
        display: win.minimized ? 'none' : undefined,
      }}
      onPointerDown={onFocus}
    >
      <header
        className="os-titlebar"
        onPointerDown={onTitlePointerDown}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          onToggleMaximize();
        }}
      >
        <span className="os-titlebar-glyph" aria-hidden="true">{ASTRAOS_APP_GLYPHS[win.app]}</span>
        <span className="os-titlebar-title">
          {label}
          {win.app === 'terminal' && <span className="sim-tag">simulated</span>}
          {badge > 0 && <span className="badge badge-failed">{badge}</span>}
        </span>
        <span className="os-window-controls">
          {WINDOW_CONTROL_ORDER.map((control) => (
            <button
              key={control}
              type="button"
              className={`os-control os-control-${control}`}
              aria-label={controlLabels[control]}
              onClick={controlHandlers[control]}
            >
              {controlGlyphs[control]}
            </button>
          ))}
        </span>
      </header>
      <div className="os-window-body">{children}</div>
      {!win.maximized && (
        <span
          className="os-resize-handle"
          aria-hidden="true"
          onPointerDown={onResizePointerDown}
        />
      )}
    </section>
  );
}

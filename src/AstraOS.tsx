import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  ASTRAOS_APPS,
  ASTRAOS_APP_LABELS,
  closeWindow,
  cursorKindForTarget,
  focusWindow,
  minimizeWindow,
  moveWindow,
  openApps,
  openWindow,
  resizeWindow,
  toggleMaximizeWindow,
  windowsByZ,
  type AstraAppId,
  type OsCursorKind,
  type OsState,
  type OsWindowState,
} from './astraos';

// AstraOS desktop (Afraz 2026-12-13): ONE sidebar button opens an
// actual OS inside Axlion — desktop icons for every feature app, a
// dock with running indicators + clock, a window manager (drag,
// focus, minimize, maximize, close, resize), and AstraOS's own
// cursor. White, minimal, peaceful — no dark sci-fi, no Win11 clone.
// Honest limit: this is an OS shell in the web app (real apps,
// windows, cursor), not a bootable OS/VM. The Computer VM backend is
// separate and still not connected.

export const ASTRAOS_APP_GLYPHS: Record<AstraAppId, string> = {
  cluster: '◉',
  animatus: '✎',
  selfheal: '✚',
  neois: '⬡',
  maker: '◆',
  browser: '◎',
  terminal: '>_',
  files: '▭',
  settings: '⚙',
};

interface Ripple { id: number; x: number; y: number }

export default function AstraOS({
  state,
  onState,
  renderApp,
  selfHealPending,
  onExitToComms,
  hidden,
}: {
  state: OsState;
  onState: (next: OsState) => void;
  renderApp: (app: AstraAppId) => ReactNode;
  selfHealPending: number;
  onExitToComms: () => void;
  hidden: boolean;
}) {
  const desktopRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [cursorKind, setCursorKind] = useState<OsCursorKind>('default');
  const [cursorVisible, setCursorVisible] = useState(false);
  const [cursorPressed, setCursorPressed] = useState(false);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [clock, setClock] = useState(() => formatClock(new Date()));

  useEffect(() => {
    const timer = setInterval(() => setClock(formatClock(new Date())), 20_000);
    return () => clearInterval(timer);
  }, []);

  function viewport() {
    const el = desktopRef.current;
    return {
      width: el?.clientWidth || window.innerWidth,
      height: el?.clientHeight || window.innerHeight,
    };
  }

  function openApp(app: AstraAppId) {
    onState(openWindow(state, app, viewport()));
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
      isClickable: Boolean(
        target.closest('button, a, summary, label, [role="button"], .os-icon, .os-dock-item'),
      ),
      dragging: draggingRef.current,
    });
    if (kind !== cursorKind) setCursorKind(kind);
  }

  function onDesktopPointerDown(e: ReactPointerEvent) {
    const desktop = desktopRef.current;
    if (!desktop) return;
    const rect = desktop.getBoundingClientRect();
    setCursorPressed(true);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      const ripple = { id: Date.now() + Math.random(), x: e.clientX - rect.left, y: e.clientY - rect.top };
      setRipples((prev) => [...prev.slice(-5), ripple]);
      setTimeout(() => setRipples((prev) => prev.filter((r) => r.id !== ripple.id)), 600);
    }
  }

  const running = openApps(state);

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
    >
      <div className="os-desktop-icons" role="list" aria-label="AstraOS apps">
        {ASTRAOS_APPS.map((app) => (
          <button
            key={app}
            type="button"
            role="listitem"
            className="os-icon"
            data-app={app}
            onClick={() => openApp(app)}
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
      </div>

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
          }}
        >
          {renderApp(win.app)}
        </OsWindow>
      ))}

      <div className="os-dock" aria-label="AstraOS dock">
        <button type="button" className="os-dock-item os-dock-comms" onClick={onExitToComms}>
          <span className="os-icon-glyph" aria-hidden="true">✦</span>
          <span>COMMS</span>
        </button>
        <span className="os-dock-separator" aria-hidden="true" />
        {running.length === 0 && <span className="os-dock-hint">Tap an app to open it</span>}
        {running.map((app) => (
          <button
            key={app}
            type="button"
            className={`os-dock-item${state.focused === app && !state.windows[app]?.minimized ? ' active' : ''}`}
            data-app={app}
            aria-label={`${ASTRAOS_APP_LABELS[app]}${state.windows[app]?.minimized ? ' (minimized)' : ''}`}
            onClick={() =>
              onState(
                state.focused === app && !state.windows[app]?.minimized
                  ? minimizeWindow(state, app)
                  : focusWindow(state, app),
              )
            }
          >
            <span className="os-icon-glyph" aria-hidden="true">{ASTRAOS_APP_GLYPHS[app]}</span>
            <span className="os-dock-label">{ASTRAOS_APP_LABELS[app]}</span>
            {app === 'selfheal' && selfHealPending > 0 && (
              <span className="badge badge-failed">{selfHealPending}</span>
            )}
            <span className="os-running-dot" aria-hidden="true" />
          </button>
        ))}
        <span className="os-clock" aria-label={`Time ${clock}`}>{clock}</span>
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
        {cursorKind === 'text' ? (
          <svg width="18" height="24" viewBox="0 0 18 24">
            <path d="M4 3h10M9 3v18M4 21h10" stroke="#1f2321" strokeWidth="2" fill="none" strokeLinecap="round" />
          </svg>
        ) : cursorKind === 'crosshair' ? (
          <svg width="24" height="24" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="6" fill="none" stroke="#2f7d6b" strokeWidth="1.8" />
            <path d="M12 1v6M12 17v6M1 12h6M17 12h6" stroke="#1f2321" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        ) : (
          <svg width="24" height="24" viewBox="0 0 24 24">
            <path
              d="M5 3l14 8-6.2 1.4L16 19l-2.8 1.4-3-6.2L5 18z"
              fill="#ffffff"
              stroke="#1f2321"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            {cursorKind === 'pointer' && <circle cx="18.5" cy="5.5" r="3" fill="#2f7d6b" />}
            {(cursorKind === 'grab' || cursorKind === 'grabbing') && (
              <circle cx="12" cy="12" r="4.5" fill="none" stroke="#2f7d6b" strokeWidth="1.8" />
            )}
          </svg>
        )}
      </div>
    </div>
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
  children: ReactNode;
}) {
  const windowRef = useRef<HTMLElement | null>(null);
  const label = ASTRAOS_APP_LABELS[win.app];

  // Drag by the title bar: move the element directly during the drag
  // (no re-render lag), commit the clamped position on release.
  function onTitlePointerDown(e: ReactPointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    onFocus();
    if (win.maximized) return;
    const el = windowRef.current;
    if (!el) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let dx = 0;
    let dy = 0;
    onDragState(true);
    const move = (ev: PointerEvent) => {
      dx = ev.clientX - startX;
      dy = ev.clientY - startY;
      el.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.style.transform = '';
      onDragState(false);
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
    const move = (ev: PointerEvent) => {
      width = win.width + (ev.clientX - startX);
      height = win.height + (ev.clientY - startY);
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onResize(width, height);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return (
    <section
      ref={windowRef}
      className={`os-window${focused ? ' focused' : ''}${win.maximized ? ' maximized' : ''}`}
      data-app={win.app}
      aria-label={`${label} window`}
      style={{
        left: win.maximized ? 0 : win.x,
        top: win.maximized ? 0 : win.y,
        width: win.maximized ? '100%' : win.width,
        height: win.maximized ? 'calc(100% - 64px)' : win.height,
        zIndex,
        // Minimized windows stay mounted (state survives), just hidden.
        display: win.minimized ? 'none' : undefined,
      }}
      onPointerDown={onFocus}
    >
      <header className="os-titlebar" onPointerDown={onTitlePointerDown}>
        <span className="os-titlebar-glyph" aria-hidden="true">{ASTRAOS_APP_GLYPHS[win.app]}</span>
        <span className="os-titlebar-title">
          {label}
          {win.app === 'terminal' && <span className="sim-tag">simulated</span>}
          {badge > 0 && <span className="badge badge-failed">{badge}</span>}
        </span>
        <span className="os-window-controls">
          <button type="button" aria-label={`Minimize ${label}`} onClick={onMinimize}>–</button>
          <button
            type="button"
            aria-label={win.maximized ? `Restore ${label}` : `Maximize ${label}`}
            onClick={onToggleMaximize}
          >
            {win.maximized ? '❐' : '□'}
          </button>
          <button type="button" aria-label={`Close ${label}`} onClick={onClose}>×</button>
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

import { useEffect, useRef, useState } from 'react';
import {
  PRECOMPUTED_APP_FRAME_NOTE,
  PRECOMPUTED_DESKTOP_ICONS,
  PRECOMPUTED_FRAME_NOTE,
  PRECOMPUTED_TASKBAR_APPS,
  appFrameFor,
  desktopTileGrid,
  formatDesktopClock,
  readPrecomputed,
  shouldShowAppFrame,
  writePrecomputed,
  type DesktopTilesRecord,
  type PrefetchProgress,
} from './precompute';

// Instant pre-drawn AstraOS desktop frame (Afraz precomputation
// idea): the finished picture, drawn procedurally in CSS/SVG with
// no external assets, shown the moment AstraOS opens and swapped
// for the real guest when the pixel gate confirms paint. Honest
// by design: a "Starting AstraOS…" pill is always visible, icon
// clicks only toast that it's still starting (never fake-launch),
// and Snake/Terminal stay one tap away.

export default function PrecomputedDesktop({
  stageLabel,
  onTerminal,
  onShowDesktop,
  onToggleSnake,
  snakeOpen,
  cacheProgress,
}: {
  stageLabel: string;
  onTerminal: () => void;
  onShowDesktop: () => void;
  onToggleSnake: () => void;
  snakeOpen: boolean;
  cacheProgress?: PrefetchProgress | null;
}) {
  const [now, setNow] = useState(() => new Date());
  const [toast, setToast] = useState('');
  const [openApp, setOpenApp] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tileCanvasRef = useRef<HTMLCanvasElement | null>(null);
  // Pixel tiles: paint cached tiles instantly on repeat opens;
  // first open slices the rendered frame into IndexedDB tiles.
  useEffect(() => {
    let cancelled = false;
    const root = rootRef.current;
    const canvas = tileCanvasRef.current;
    if (!root || !canvas) return;
    const w = Math.min(root.clientWidth, 1280);
    const h = Math.min(root.clientHeight, 720);
    if (w < 100 || h < 100) return;
    canvas.width = w; canvas.height = h;
    void (async () => {
      const cached = await readPrecomputed<DesktopTilesRecord>('desktop-tiles');
      if (cancelled) return;
      if (cached && cached.width === w && cached.height === h) {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        for (const t of cached.tiles) {
          try {
            const bmp = await createImageBitmap(t.blob);
            ctx.drawImage(bmp, t.x, t.y); bmp.close?.();
          } catch { /* tile is a speedup */ }
        }
        return;
      }
      // Capture: serialize the bloom SVG, draw, slice to tiles.
      try {
        const svg = root.querySelector('svg.precomputed-bloom');
        if (!svg) return;
        const text = new XMLSerializer().serializeToString(svg);
        const img = new Image();
        const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
        await new Promise<void>((res, rej) => {
          img.onload = () => res(); img.onerror = () => rej(new Error('svg'));
          img.src = url;
        });
        const full = document.createElement('canvas');
        full.width = w; full.height = h;
        full.getContext('2d')?.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        const tiles: DesktopTilesRecord['tiles'] = [];
        for (const t of desktopTileGrid(w, h)) {
          const c = document.createElement('canvas');
          c.width = t.w; c.height = t.h;
          c.getContext('2d')?.drawImage(full, t.x, t.y, t.w, t.h, 0, 0, t.w, t.h);
          const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
          if (blob) tiles.push({ ...t, blob });
        }
        if (!cancelled && tiles.length) {
          void writePrecomputed('desktop-tiles', {
            width: w, height: h, tileSize: 256, tiles,
          } satisfies DesktopTilesRecord);
        }
      } catch { /* tiles are a speedup, frame still shows */ }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2600);
    return () => clearTimeout(t);
  }, [toast]);
  const clock = formatDesktopClock(now);
  const starting = (label: string) => {
    if (appFrameFor(label)) { setOpenApp(label); return; }
    setToast(`${label} opens when AstraOS finishes starting…`);
  };
  const appFrame = shouldShowAppFrame({ selected: openApp, desktopReady: false })
    ? appFrameFor(openApp!) : null;

  return (
    <div
      ref={rootRef}
      className="precomputed-desktop"
      role="img"
      aria-label="Pre-drawn AstraOS desktop picture while the real desktop starts"
      onClick={() => starting('AstraOS')}
    >
      <canvas ref={tileCanvasRef} className="precomputed-tiles" aria-hidden="true" />
      {/* Procedural bloom wallpaper, matching guest theme family. */}
      <svg className="precomputed-bloom" viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id="astra-bloom-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#dbeeff" />
            <stop offset="0.55" stopColor="#8fc7ee" />
            <stop offset="1" stopColor="#5ea8d8" />
          </linearGradient>
          <radialGradient id="astra-bloom-a" cx="0.72" cy="0.3" r="0.55">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.85" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="astra-bloom-b" cx="0.25" cy="0.85" r="0.6">
            <stop offset="0" stopColor="#7fe0d4" stopOpacity="0.55" />
            <stop offset="1" stopColor="#7fe0d4" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="1280" height="720" fill="url(#astra-bloom-bg)" />
        <rect width="1280" height="720" fill="url(#astra-bloom-a)" />
        <rect width="1280" height="720" fill="url(#astra-bloom-b)" />
        <path d="M-80 560 C 320 420, 620 660, 1360 470 L1360 720 L-80 720 Z" fill="#3d7ab8" opacity="0.35" />
        <path d="M-80 620 C 360 520, 700 700, 1360 560 L1360 720 L-80 720 Z" fill="#2c5f96" opacity="0.35" />
      </svg>

      <div className="precomputed-icons" aria-hidden="true">
        {PRECOMPUTED_DESKTOP_ICONS.map((icon) => (
          <button
            key={icon.label}
            type="button"
            className="precomputed-icon"
            tabIndex={-1}
            onClick={(e) => { e.stopPropagation(); starting(icon.label); }}
          >
            <span
              className="precomputed-icon-tile"
              style={{ background: `linear-gradient(145deg, hsl(${icon.hue} 75% 62%), hsl(${icon.hue} 70% 42%))` }}
            >
              {icon.glyph}
            </span>
            <span className="precomputed-icon-label">{icon.label}</span>
          </button>
        ))}
      </div>

      <div className="precomputed-starting" role="status">
        <span className="astraos-boot-spinner precomputed-spinner" aria-hidden="true" />
        <span>
          <strong>Starting AstraOS…</strong>
          <small>{stageLabel} · {PRECOMPUTED_FRAME_NOTE}
            {cacheProgress && !cacheProgress.done
              ? ` · Cache ${cacheProgress.percent}% (${cacheProgress.cachedCount}/${cacheProgress.totalCount})`
              : cacheProgress?.done
                ? ` · Cache ready ${cacheProgress.percent}%`
                : ''}</small>
        </span>
      </div>

      {appFrame && (
        <div className="precomputed-app-frame" role="status"
          onClick={(e) => e.stopPropagation()}>
          <div className="precomputed-app-titlebar">
            <span>{appFrame.glyph} {appFrame.title}</span>
            <button type="button" aria-label="Close pre-drawn window"
              onClick={() => setOpenApp(null)}>✕</button>
          </div>
          <div className="precomputed-app-body">
            {appFrame.lines.map((line) => <p key={line}>{line}</p>)}
            <small>⏳ {PRECOMPUTED_APP_FRAME_NOTE}</small>
          </div>
        </div>
      )}
      {toast && <div className="precomputed-toast" role="status">{toast}</div>}

      <div className="precomputed-controls" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="precomputed-control" aria-pressed={snakeOpen} onClick={onToggleSnake}>
          🐍 Snake
        </button>
        <button type="button" className="precomputed-control" onClick={onTerminal}>
          ⌨ Terminal
        </button>
        <button type="button" className="precomputed-control" onClick={onShowDesktop}>
          Show desktop
        </button>
      </div>

      <div className="precomputed-taskbar" aria-hidden="true">
        <div className="precomputed-taskbar-apps">
          {PRECOMPUTED_TASKBAR_APPS.map((app) => (
            <button
              key={app.label}
              type="button"
              className="precomputed-taskbar-app"
              tabIndex={-1}
              onClick={(e) => { e.stopPropagation(); starting(app.label); }}
            >
              <span
                className="precomputed-taskbar-tile"
                style={{ background: `linear-gradient(145deg, hsl(${app.hue} 75% 62%), hsl(${app.hue} 70% 42%))` }}
              >
                {app.glyph}
              </span>
            </button>
          ))}
        </div>
        <div className="precomputed-clock">
          <span>{clock.time}</span>
          <span>{clock.day}</span>
        </div>
      </div>
    </div>
  );
}

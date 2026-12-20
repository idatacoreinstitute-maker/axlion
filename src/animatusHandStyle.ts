// Copy-then-invent imperfection training from Afraz's sample drawings.
//
// Afraz 2026-12-19: train the digital hand's imperfection on HIS sample
// drawings — first COPY his drawing stroke-for-stroke with his own
// wobble/pressure/overshoot signature, then INVENT new scenes (Starry
// Night, anything) drawn with that same hand.
//
// Samples come from three free routes:
//   1. strokes he paints in the Animatus paint studio (points +
//      pressure + timing recorded per stroke),
//   2. a photo/scan of his paper drawing, traced into stroke paths
//      (marching-squares contours, on-device),
//   3. Osmo Pocket 3 hand-tracking strokes (animatusHandTracking).
// extractImperfectionStyle() measures the signature; styleToHandOpts()
// feeds it into planHandDrawing() for both copy and invent modes.

export interface SamplePoint {
  x: number;
  y: number;
  tMs?: number;
  pressure?: number;
  width?: number;
}
export interface SampleStroke { points: SamplePoint[] }

export interface ImperfectionStyle {
  /** RMS wobble away from the smoothed path, stage px. */
  wobbleAmpPx: number;
  /** Dominant wobble frequency when timestamps exist, else 9.5. */
  wobbleHz: number;
  avgPressure: number;
  pressureVar: number;
  avgSpeed: number;
  /** How far strokes overshoot/hook past their end, px. */
  overshootPx: number;
  /** Fraction of strokes that retrace/correct an earlier stroke. */
  correctionRate: number;
  /** Stroke-width variation (coefficient of variation). */
  widthVar: number;
  /** Line-boil amount derived from wobble, px. */
  boilPx: number;
  sampleStrokes: number;
  samplePoints: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const std = (a: number[]) => {
  const m = mean(a);
  return a.length ? Math.sqrt(mean(a.map((v) => (v - m) ** 2))) : 0;
};

function smoothPath(points: SamplePoint[], win: number): { x: number; y: number }[] {
  return points.map((_, i) => {
    const lo = Math.max(0, i - Math.floor(win / 2));
    const hi = Math.min(points.length, lo + win);
    const slice = points.slice(lo, hi);
    return { x: mean(slice.map((p) => p.x)), y: mean(slice.map((p) => p.y)) };
  });
}

export function extractImperfectionStyle(samples: SampleStroke[]): ImperfectionStyle | null {
  const strokes = samples.filter((s) => s.points.length >= 4);
  if (!strokes.length) return null;
  const residuals: number[] = [];
  const pressures: number[] = [];
  const speeds: number[] = [];
  const widths: number[] = [];
  const overshoots: number[] = [];
  let samplePoints = 0;

  for (const stroke of strokes) {
    const pts = stroke.points;
    samplePoints += pts.length;
    const smoothed = smoothPath(pts, 9);
    pts.forEach((p, i) => {
      residuals.push(Math.hypot(p.x - smoothed[i].x, p.y - smoothed[i].y));
      if (p.pressure !== undefined) pressures.push(p.pressure);
      if (p.width !== undefined) widths.push(p.width);
      if (i > 0 && p.tMs !== undefined && pts[i - 1].tMs !== undefined) {
        const dt = Math.max(1, p.tMs - (pts[i - 1].tMs ?? p.tMs)) / 1000;
        speeds.push(Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) / dt);
      }
    });
    // Overshoot hook: direction reversal / curl in the last points.
    const n = pts.length;
    if (n >= 6) {
      const a = pts[n - 6]; const b = pts[n - 3]; const c = pts[n - 1];
      const v1 = [b.x - a.x, b.y - a.y];
      const v2 = [c.x - b.x, c.y - b.y];
      const l1 = Math.hypot(...v1) || 1;
      const l2 = Math.hypot(...v2) || 1;
      const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2);
      if (cos < 0.35) overshoots.push(l2 * (1 - cos));
    }
  }

  // Correction rate: strokes whose centroid+length closely match an
  // earlier stroke = the artist retraced/corrected that line.
  const signatures = strokes.map((s) => ({
    cx: mean(s.points.map((p) => p.x)),
    cy: mean(s.points.map((p) => p.y)),
    len: s.points.reduce(
      (sum, p, i) => (i ? sum + Math.hypot(p.x - s.points[i - 1].x, p.y - s.points[i - 1].y) : 0), 0,
    ),
  }));
  let corrections = 0;
  signatures.forEach((sig, i) => {
    const dup = signatures.slice(0, i).some((prev) =>
      Math.hypot(sig.cx - prev.cx, sig.cy - prev.cy) < 26
      && Math.abs(sig.len - prev.len) < Math.max(30, prev.len * 0.45));
    if (dup) corrections += 1;
  });

  // Wobble frequency from timestamped residual zero-crossings.
  let wobbleHz = 9.5;
  const timed = strokes.flatMap((s) => s.points).filter((p) => p.tMs !== undefined);
  if (timed.length > 40) {
    const durationS = (timed[timed.length - 1].tMs! - timed[0].tMs!) / 1000;
    if (durationS > 0.5) {
      const smoothed = smoothPath(timed, 9);
      let crossings = 0;
      for (let i = 1; i < timed.length; i++) {
        const prev = timed[i - 1].x - smoothed[i - 1].x;
        const cur = timed[i].x - smoothed[i].x;
        if ((prev < 0 && cur >= 0) || (prev > 0 && cur <= 0)) crossings += 1;
      }
      wobbleHz = clamp(crossings / 2 / durationS, 3, 16);
    }
  }

  const wobbleAmpPx = Math.sqrt(mean(residuals.map((r) => r * r))) * Math.SQRT2;
  return {
    wobbleAmpPx,
    wobbleHz,
    avgPressure: pressures.length ? mean(pressures) : 0.57,
    pressureVar: pressures.length ? std(pressures) : 0.15,
    avgSpeed: speeds.length ? mean(speeds) : 620,
    overshootPx: overshoots.length ? mean(overshoots) : 3,
    correctionRate: corrections / strokes.length,
    widthVar: widths.length && mean(widths) > 0 ? std(widths) / mean(widths) : 0.25,
    boilPx: clamp(wobbleAmpPx * 0.55, 0.3, 2.4),
    sampleStrokes: strokes.length,
    samplePoints,
  };
}

/** Style -> planHandDrawing options (copy mode AND invent mode). */
export function styleToHandOpts(style: ImperfectionStyle): {
  imperfection: number;
  tremorScale: number;
  pressureScale: number;
  overshootScale: number;
  correctionRate: number;
  boilPx: number;
} {
  return {
    imperfection: clamp(0.45 + style.wobbleAmpPx / 2.2, 0.25, 2),
    tremorScale: clamp(style.wobbleAmpPx / 1.2, 0.3, 2.5),
    pressureScale: clamp(style.avgPressure / 0.57, 0.6, 1.5),
    overshootScale: clamp(style.overshootPx / 4, 0.3, 2.5),
    correctionRate: clamp(style.correctionRate, 0, 0.6),
    boilPx: style.boilPx,
  };
}

// ---------- trace a sample drawing photo into stroke paths ----------

/**
 * Marching-squares contour tracing on a downscaled pixel grid.
 * Dark-on-light drawings (pen/pencil on paper) become polylines the
 * digital hand can COPY stroke-for-stroke. Pure + testable: takes raw
 * RGBA pixels, no DOM needed.
 */
export function traceImageToStrokes(
  pixels: { width: number; height: number; data: Uint8ClampedArray },
  opts: { threshold?: number; step?: number; minLength?: number } = {},
): SampleStroke[] {
  const threshold = opts.threshold ?? 150;
  const step = opts.step ?? 4;
  const minLength = opts.minLength ?? 24;
  const { width, height, data } = pixels;
  const dark = (x: number, y: number): boolean => {
    const cx = clamp(Math.round(x), 0, width - 1);
    const cy = clamp(Math.round(y), 0, height - 1);
    const i = (cy * width + cx) * 4;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    return lum < threshold;
  };
  // Contour segments between edge midpoints of each grid cell.
  type Pt = [number, number];
  const segments: [Pt, Pt][] = [];
  for (let y = 0; y + step < height; y += step) {
    for (let x = 0; x + step < width; x += step) {
      const corners = [dark(x, y), dark(x + step, y), dark(x + step, y + step), dark(x, y + step)];
      const edges: Pt[] = [
        [x + step / 2, y], [x + step, y + step / 2],
        [x + step / 2, y + step], [x, y + step / 2],
      ];
      const crossings: Pt[] = [];
      for (let e = 0; e < 4; e++) {
        if (corners[e] !== corners[(e + 1) % 4]) crossings.push(edges[e]);
      }
      if (crossings.length === 2) segments.push([crossings[0], crossings[1]]);
      else if (crossings.length === 4) {
        segments.push([crossings[0], crossings[1]], [crossings[2], crossings[3]]);
      }
    }
  }
  // Chain segments sharing endpoints into polylines.
  const key = (p: Pt) => `${p[0]},${p[1]}`;
  const byEndpoint = new Map<string, number[]>();
  segments.forEach((seg, i) => {
    for (const p of seg) {
      const list = byEndpoint.get(key(p)) ?? [];
      list.push(i);
      byEndpoint.set(key(p), list);
    }
  });
  const used = new Set<number>();
  const strokes: SampleStroke[] = [];
  segments.forEach((seg, i) => {
    if (used.has(i)) return;
    used.add(i);
    const line: Pt[] = [seg[0], seg[1]];
    let extended = true;
    while (extended) {
      extended = false;
      for (const end of [0, 1] as const) {
        const tip = end === 0 ? line[0] : line[line.length - 1];
        for (const nextIdx of byEndpoint.get(key(tip)) ?? []) {
          if (used.has(nextIdx)) continue;
          const next = segments[nextIdx];
          const other = key(next[0]) === key(tip) ? next[1] : next[0];
          if (end === 0) line.unshift(other); else line.push(other);
          used.add(nextIdx);
          extended = true;
          break;
        }
      }
    }
    const length = line.reduce(
      (s, p, j) => (j ? s + Math.hypot(p[0] - line[j - 1][0], p[1] - line[j - 1][1]) : 0), 0,
    );
    if (length >= minLength && line.length >= 4) {
      // Simplify: keep every 2nd point, contours are dense.
      const points = line
        .filter((_, j) => j % 2 === 0 || j === line.length - 1)
        .map(([x, y]) => ({ x, y }));
      strokes.push({ points });
    }
  });
  return strokes.sort((a, b) => b.points.length - a.points.length).slice(0, 220);
}

// Pure logic for the Clock / Notes / Paint / Calendar sidebar
// utilities (Afraz 2026-12-25 AstraOS disassembly). Honest scope:
// Tiny AstraOS has a taskbar clock but no guest Clock/Notes/Paint/
// Calendar app,
// so these run locally in Axlion and are labelled as local
// utilities in the UI — never faked as guest installs.

const DAY_MS = 24 * 60 * 60 * 1000;

/** mm:ss.t under an hour, h:mm:ss at/above it. Negatives clamp. */
export function formatClockDuration(ms) {
  const total = Math.max(0, Math.floor(Number(ms) || 0));
  const tenths = Math.floor((total % 1000) / 100);
  const seconds = Math.floor(total / 1000) % 60;
  const minutes = Math.floor(total / 60000) % 60;
  const hours = Math.floor(total / 3600000);
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  return `${String(minutes).padStart(2, '0')}:${ss}.${tenths}`;
}

/** Accept "5" (minutes), "5:30", "1:02:03", "90s", "2m", "1h".
 * Returns ms capped at 24h, or null when unparseable/zero. */
export function parseTimerInput(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  let ms = null;
  const unit = s.match(/^(\d+(?:\.\d+)?)\s*(h|m|s)$/);
  const colon = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (unit) {
    const n = Number(unit[1]);
    ms = n * (unit[2] === 'h' ? 3600000 : unit[2] === 'm' ? 60000 : 1000);
  } else if (colon) {
    const h = Number(colon[1] ?? 0);
    const m = Number(colon[2]);
    const sec = Number(colon[3]);
    if (m > 59 || sec > 59) return null;
    ms = ((h * 60 + m) * 60 + sec) * 1000;
  } else if (/^\d+(?:\.\d+)?$/.test(s)) {
    ms = Number(s) * 60000; // bare number = minutes
  }
  if (ms === null || !(ms > 0)) return null;
  return Math.min(Math.round(ms), DAY_MS);
}

export function timerRemainingMs(endAt, now) {
  if (!Number.isFinite(endAt)) return 0;
  return Math.max(0, endAt - now);
}

/** Stopwatch: accumulated ms plus the live stretch when running. */
export function stopwatchElapsedMs({ startedAt = null, accumulatedMs = 0 } = {}, now) {
  const base = Math.max(0, Number(accumulatedMs) || 0);
  if (!Number.isFinite(startedAt)) return base;
  return base + Math.max(0, now - startedAt);
}

/** Lap split times from cumulative lap marks. */
export function lapDeltas(laps) {
  const marks = (Array.isArray(laps) ? laps : [])
    .filter((n) => Number.isFinite(n) && n >= 0);
  return marks.map((mark, i) => mark - (i === 0 ? 0 : marks[i - 1]));
}

// ---- Notes (local, multi-note; Editor stays the single scratchpad) ----

export const NOTES_MAX = 100;
export const NOTE_BODY_MAX = 20000;

export function noteTitle(body) {
  const first = String(body ?? '').split('\n').map((l) => l.trim()).find(Boolean);
  return first ? first.slice(0, 60) : 'Untitled note';
}

/** Validate whatever came out of localStorage; drop junk, cap sizes. */
export function sanitizeNotes(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id ?? '').slice(0, 64);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      body: String(item.body ?? '').slice(0, NOTE_BODY_MAX),
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : 0,
    });
    if (out.length >= NOTES_MAX) break;
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function upsertNote(notes, note) {
  const clean = sanitizeNotes([note])[0];
  if (!clean) return sanitizeNotes(notes);
  return sanitizeNotes([clean, ...sanitizeNotes(notes).filter((n) => n.id !== clean.id)]);
}

export function deleteNote(notes, id) {
  return sanitizeNotes(notes).filter((n) => n.id !== id);
}

export function searchNotes(notes, query) {
  const q = String(query ?? '').trim().toLowerCase();
  const all = sanitizeNotes(notes);
  if (!q) return all;
  return all.filter((n) => n.body.toLowerCase().includes(q));
}

// ---- Paint (local sketchpad; strokes are plain data) ----

export const PAINT_WIDTH = 960;
export const PAINT_HEIGHT = 540;
export const PAINT_STROKES_MAX = 300;

export function normalizePaintColor(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : '#111111';
}

export function normalizePaintWidth(raw) {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) ? Math.min(40, Math.max(1, n)) : 4;
}

/** Map a pointer position into canvas coordinates, clamped inside. */
export function paintPoint(clientX, clientY, rect) {
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  const x = ((clientX - rect.left) / rect.width) * PAINT_WIDTH;
  const y = ((clientY - rect.top) / rect.height) * PAINT_HEIGHT;
  return {
    x: Math.round(Math.min(PAINT_WIDTH, Math.max(0, x)) * 10) / 10,
    y: Math.round(Math.min(PAINT_HEIGHT, Math.max(0, y)) * 10) / 10,
  };
}

export function sanitizeStrokes(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const stroke of raw) {
    if (!stroke || typeof stroke !== 'object' || !Array.isArray(stroke.points)) continue;
    const points = stroke.points
      .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
      .map((p) => ({
        x: Math.min(PAINT_WIDTH, Math.max(0, p.x)),
        y: Math.min(PAINT_HEIGHT, Math.max(0, p.y)),
      }))
      .slice(0, 2000);
    if (!points.length) continue;
    out.push({
      color: normalizePaintColor(stroke.color),
      width: normalizePaintWidth(stroke.width),
      points,
    });
    if (out.length >= PAINT_STROKES_MAX) break;
  }
  return out;
}

export function strokeLength(points) {
  const pts = Array.isArray(points) ? points : [];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return Math.round(total);
}

// ---- Calendar (local month view + on-device events) ----
// Honest scope like Clock/Notes/Paint: Tiny AstraOS has no guest
// Calendar app, so this is a local utility. Events never leave
// this device; nothing is synced or sent anywhere.

export const CALENDAR_EVENTS_MAX = 500;
export const CALENDAR_TITLE_MAX = 120;

const pad2 = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' from parts (month is 0-based, like Date). */
export function calendarDateKey(year, month, day) {
  return `${String(year).padStart(4, '0')}-${pad2(month + 1)}-${pad2(day)}`;
}

export function daysInMonth(year, month) {
  // Day 0 of next month = last day of this month (UTC, no TZ drift).
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** Parse + validate a date key; rejects fakes like 2026-02-30. */
export function parseCalendarDateKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ''));
  if (!m) return null;
  const year = Number(m[1]); const month = Number(m[2]) - 1; const day = Number(m[3]);
  if (month < 0 || month > 11 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function isCalendarDateKey(key) {
  return parseCalendarDateKey(key) !== null;
}

/** Move a {year, month} cursor by delta months (wraps years). */
export function shiftCalendarMonth(year, month, delta) {
  const total = year * 12 + month + (Number(delta) || 0);
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
}

/**
 * 42 cells (6 weeks, Sunday-first) covering the month, with
 * leading/trailing days from neighbours. todayKey is injected
 * ('YYYY-MM-DD' or null) so this stays pure and testable.
 */
export function calendarMonthGrid(year, month, todayKey = null) {
  const cursor = shiftCalendarMonth(year, month, 0);
  const firstWeekday = new Date(Date.UTC(cursor.year, cursor.month, 1)).getUTCDay();
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(Date.UTC(cursor.year, cursor.month, 1 - firstWeekday + i));
    const y = d.getUTCFullYear(); const mo = d.getUTCMonth(); const day = d.getUTCDate();
    const key = calendarDateKey(y, mo, day);
    cells.push({
      key, year: y, month: mo, day,
      weekday: d.getUTCDay(),
      inMonth: y === cursor.year && mo === cursor.month,
      isToday: todayKey !== null && key === todayKey,
    });
  }
  return cells;
}

/** Validate whatever came out of localStorage; drop junk, cap sizes. */
export function sanitizeCalendarEvents(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id ?? '').slice(0, 64);
    const date = String(item.date ?? '');
    const title = String(item.title ?? '').trim().slice(0, CALENDAR_TITLE_MAX);
    if (!id || seen.has(id) || !title || !isCalendarDateKey(date)) continue;
    seen.add(id);
    out.push({
      id, date, title,
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
    });
    if (out.length >= CALENDAR_EVENTS_MAX) break;
  }
  return out.sort((a, b) =>
    a.date.localeCompare(b.date) || a.createdAt - b.createdAt
    || a.title.localeCompare(b.title));
}

export function upsertCalendarEvent(events, event) {
  const clean = sanitizeCalendarEvents([event])[0];
  if (!clean) return sanitizeCalendarEvents(events);
  return sanitizeCalendarEvents(
    [clean, ...sanitizeCalendarEvents(events).filter((e) => e.id !== clean.id)]);
}

export function deleteCalendarEvent(events, id) {
  return sanitizeCalendarEvents(events).filter((e) => e.id !== id);
}

export function calendarEventsForDay(events, dateKey) {
  if (!isCalendarDateKey(dateKey)) return [];
  return sanitizeCalendarEvents(events).filter((e) => e.date === dateKey);
}

/** { 'YYYY-MM-DD': count } for the visible month, for grid badges. */
export function calendarEventCounts(events, year, month) {
  const counts = {};
  for (const e of sanitizeCalendarEvents(events)) {
    const p = parseCalendarDateKey(e.date);
    if (p && p.year === year && p.month === month) {
      counts[e.date] = (counts[e.date] ?? 0) + 1;
    }
  }
  return counts;
}

// ---- Tasks (local to-do list) ----
// Same honest scope as Clock/Notes/Paint/Calendar: a local utility
// on the sidebar, not a faked guest app. Tasks never leave this
// device; nothing is synced or sent anywhere. Status language is
// the shared one: open tasks are Waiting, finished ones are Done.

export const TASKS_MAX = 300;
export const TASK_TITLE_MAX = 160;

/** Validate whatever came out of localStorage; drop junk, cap sizes. */
export function sanitizeTasks(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id ?? '').slice(0, 64);
    const title = String(item.title ?? '').trim().slice(0, TASK_TITLE_MAX);
    if (!id || seen.has(id) || !title) continue;
    seen.add(id);
    out.push({
      id, title,
      done: item.done === true,
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
      doneAt: Number.isFinite(item.doneAt) ? item.doneAt : null,
    });
    if (out.length >= TASKS_MAX) break;
  }
  // Waiting first (oldest first), then Done (most recently done first).
  return out.sort((a, b) =>
    (a.done === b.done
      ? (a.done ? (b.doneAt ?? 0) - (a.doneAt ?? 0) : a.createdAt - b.createdAt)
      : (a.done ? 1 : -1))
    || a.title.localeCompare(b.title));
}

export function upsertTask(tasks, task) {
  const clean = sanitizeTasks([task])[0];
  if (!clean) return sanitizeTasks(tasks);
  return sanitizeTasks(
    [clean, ...sanitizeTasks(tasks).filter((t) => t.id !== clean.id)]);
}

/** Flip Waiting <-> Done, stamping doneAt when finishing. */
export function toggleTask(tasks, id, now = Date.now()) {
  return sanitizeTasks(tasks.map((t) => (t.id === id
    ? { ...t, done: !t.done, doneAt: !t.done ? now : null }
    : t)));
}

export function deleteTask(tasks, id) {
  return sanitizeTasks(tasks).filter((t) => t.id !== id);
}

/** Remove every Done task; Waiting tasks are untouched. */
export function clearDoneTasks(tasks) {
  return sanitizeTasks(tasks).filter((t) => !t.done);
}

/** { waiting, done, status } in the shared status language. */
export function taskSummary(tasks) {
  const clean = sanitizeTasks(tasks);
  const done = clean.filter((t) => t.done).length;
  const waiting = clean.length - done;
  return {
    waiting, done,
    status: clean.length === 0 ? 'Ready' : waiting > 0 ? 'Waiting' : 'Done',
  };
}

// ---- Converter (local unit converter) ----
// Same honest scope: a local sidebar utility, not a faked guest
// app. Exact defined factors only (inch = 25.4mm, lb = 0.45359237kg,
// US gallon = 3.785411784L); temperature is affine via Celsius.
// Data uses decimal SI (1 KB = 1000 B) and says so in the UI.

export const CONVERTER_CATEGORIES = [
  { id: 'length', label: 'Length', base: 'm', units: [
    { id: 'mm', label: 'Millimeters (mm)', factor: 0.001 },
    { id: 'cm', label: 'Centimeters (cm)', factor: 0.01 },
    { id: 'm', label: 'Meters (m)', factor: 1 },
    { id: 'km', label: 'Kilometers (km)', factor: 1000 },
    { id: 'in', label: 'Inches (in)', factor: 0.0254 },
    { id: 'ft', label: 'Feet (ft)', factor: 0.3048 },
    { id: 'yd', label: 'Yards (yd)', factor: 0.9144 },
    { id: 'mi', label: 'Miles (mi)', factor: 1609.344 },
  ] },
  { id: 'mass', label: 'Mass', base: 'kg', units: [
    { id: 'g', label: 'Grams (g)', factor: 0.001 },
    { id: 'kg', label: 'Kilograms (kg)', factor: 1 },
    { id: 't', label: 'Tonnes (t)', factor: 1000 },
    { id: 'oz', label: 'Ounces (oz)', factor: 0.028349523125 },
    { id: 'lb', label: 'Pounds (lb)', factor: 0.45359237 },
  ] },
  { id: 'temperature', label: 'Temperature', base: 'c', units: [
    { id: 'c', label: 'Celsius (°C)' },
    { id: 'f', label: 'Fahrenheit (°F)' },
    { id: 'k', label: 'Kelvin (K)' },
  ] },
  { id: 'volume', label: 'Volume', base: 'l', units: [
    { id: 'ml', label: 'Milliliters (mL)', factor: 0.001 },
    { id: 'l', label: 'Liters (L)', factor: 1 },
    { id: 'gal', label: 'US gallons (gal)', factor: 3.785411784 },
    { id: 'cup', label: 'US cups', factor: 0.2365882365 },
    { id: 'floz', label: 'US fluid ounces (fl oz)', factor: 0.0295735295625 },
  ] },
  { id: 'data', label: 'Data (decimal)', base: 'b', units: [
    { id: 'b', label: 'Bytes (B)', factor: 1 },
    { id: 'kb', label: 'Kilobytes (KB)', factor: 1e3 },
    { id: 'mb', label: 'Megabytes (MB)', factor: 1e6 },
    { id: 'gb', label: 'Gigabytes (GB)', factor: 1e9 },
    { id: 'tb', label: 'Terabytes (TB)', factor: 1e12 },
  ] },
  { id: 'speed', label: 'Speed', base: 'mps', units: [
    { id: 'mps', label: 'Meters/second (m/s)', factor: 1 },
    { id: 'kmh', label: 'Kilometers/hour (km/h)', factor: 1000 / 3600 },
    { id: 'mph', label: 'Miles/hour (mph)', factor: 1609.344 / 3600 },
    { id: 'kn', label: 'Knots (kn)', factor: 1852 / 3600 },
  ] },
];

export function converterCategory(id) {
  return CONVERTER_CATEGORIES.find((c) => c.id === id) ?? null;
}

function toCelsius(value, unit) {
  if (unit === 'c') return value;
  if (unit === 'f') return (value - 32) * 5 / 9;
  if (unit === 'k') return value - 273.15;
  return null;
}
function fromCelsius(value, unit) {
  if (unit === 'c') return value;
  if (unit === 'f') return value * 9 / 5 + 32;
  if (unit === 'k') return value + 273.15;
  return null;
}

/** Convert within one category; null for junk/cross-category. */
export function convertUnit(value, categoryId, fromId, toId) {
  const n = Number(value);
  const cat = converterCategory(categoryId);
  if (!cat || !Number.isFinite(n)) return null;
  const from = cat.units.find((u) => u.id === fromId);
  const to = cat.units.find((u) => u.id === toId);
  if (!from || !to) return null;
  if (cat.id === 'temperature') {
    const c = toCelsius(n, from.id);
    return c === null ? null : fromCelsius(c, to.id);
  }
  return n * from.factor / to.factor;
}

/** Trim float noise: up to 10 significant digits, no trailing zeros. */
export function formatConverted(value) {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const rounded = Number(value.toPrecision(10));
  if (Math.abs(rounded) >= 1e15 || Math.abs(rounded) < 1e-9) {
    return rounded.toExponential(6).replace(/\.?0+e/, 'e');
  }
  return String(rounded);
}

/** Validate a persisted converter selection; fall back to defaults. */
export function sanitizeConverterState(raw) {
  const fallback = { category: 'length', from: 'm', to: 'ft', value: '1' };
  if (!raw || typeof raw !== 'object') return fallback;
  const cat = converterCategory(raw.category);
  if (!cat) return fallback;
  const ids = new Set(cat.units.map((u) => u.id));
  return {
    category: cat.id,
    from: ids.has(raw.from) ? raw.from : cat.units[0].id,
    to: ids.has(raw.to) ? raw.to : cat.units[1].id,
    value: String(raw.value ?? '1').slice(0, 32),
  };
}

// ---- Colors (local color picker / palette) ----
// Honest local utility: hex/RGB/HSL math on this device only,
// saved palette in localStorage. No guest app is faked.
export const COLORS_MAX = 48;
export function parseHexColor(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  const m = s.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return { hex: '#' + h, r: parseInt(h.slice(0,2),16),
    g: parseInt(h.slice(2,4),16), b: parseInt(h.slice(4,6),16) };
}
export function rgbToHsl(r, g, b) {
  const vals = [r,g,b].map((v) => Number(v) / 255);
  if (vals.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) return null;
  const [rn, gn, bn] = vals;
  const max = Math.max(rn,gn,bn), min = Math.min(rn,gn,bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return { h: Math.round(h) % 360, s: Math.round(s * 100),
    l: Math.round(l * 100) };
}
export function colorInfo(raw) {
  const c = parseHexColor(raw);
  if (!c) return null;
  const hsl = rgbToHsl(c.r, c.g, c.b);
  // WCAG relative luminance, for honest black/white text choice.
  const lin = [c.r,c.g,c.b].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126*lin[0] + 0.7152*lin[1] + 0.0722*lin[2];
  return { ...c, hsl, luminance,
    textOn: luminance > 0.179 ? '#000000' : '#ffffff' };
}
export function sanitizeColors(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [], seen = new Set();
  for (const item of raw) {
    const c = parseHexColor(item);
    if (!c || seen.has(c.hex)) continue;
    seen.add(c.hex); out.push(c.hex);
    if (out.length >= COLORS_MAX) break;
  }
  return out;
}
export function addColor(colors, raw) {
  const c = parseHexColor(raw);
  const clean = sanitizeColors(colors);
  if (!c) return clean;
  return sanitizeColors([c.hex, ...clean]);
}
export function removeColor(colors, raw) {
  const c = parseHexColor(raw);
  return sanitizeColors(colors).filter((h) => !c || h !== c.hex);
}

// ---- Focus (local short-chunk sessions + movement breaks) ----
// Honest local utility: focus/break timing on this device only,
// tally in localStorage. Short chunks first (5/10/15/25), break
// is a real break — stand up and move — not more screen.
export const FOCUS_PRESETS = [5, 10, 15, 25];
export const BREAK_PRESETS = [2, 5, 10];
export const FOCUS_DEFAULT = {
  focusMinutes: 10, breakMinutes: 2, phase: 'idle',
  endAt: null, pausedRemainingMs: null,
  completedSessions: 0, totalFocusMinutes: 0,
};
function clampInt(v, lo, hi, fallback) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}
export function sanitizeFocusState(raw) {
  if (!raw || typeof raw !== 'object') return { ...FOCUS_DEFAULT };
  const phase = ['idle', 'focus', 'break'].includes(raw.phase)
    ? raw.phase : 'idle';
  const endAt = phase !== 'idle' && Number.isFinite(raw.endAt)
    ? raw.endAt : null;
  const paused = phase !== 'idle' && endAt === null
    && Number.isFinite(raw.pausedRemainingMs)
    ? Math.min(4 * 3600000, Math.max(0, Math.floor(raw.pausedRemainingMs)))
    : null;
  return {
    focusMinutes: FOCUS_PRESETS.includes(raw.focusMinutes)
      ? raw.focusMinutes : FOCUS_DEFAULT.focusMinutes,
    breakMinutes: BREAK_PRESETS.includes(raw.breakMinutes)
      ? raw.breakMinutes : FOCUS_DEFAULT.breakMinutes,
    phase: phase !== 'idle' && endAt === null && paused === null
      ? 'idle' : phase,
    endAt, pausedRemainingMs: paused,
    completedSessions: clampInt(raw.completedSessions, 0, 100000, 0),
    totalFocusMinutes: clampInt(raw.totalFocusMinutes, 0, 10000000, 0),
  };
}
export function focusRemainingMs(state, now) {
  const s = sanitizeFocusState(state);
  if (s.phase === 'idle') return s.focusMinutes * 60000;
  if (s.endAt !== null) return Math.max(0, s.endAt - now);
  return s.pausedRemainingMs ?? 0;
}
export function focusStatus(state, now) {
  const s = sanitizeFocusState(state);
  const remainingMs = focusRemainingMs(s, now);
  const expired = s.phase !== 'idle' && s.endAt !== null && remainingMs === 0;
  const status = expired ? 'Done'
    : s.phase === 'focus' && s.endAt !== null ? 'Working'
    : s.phase === 'idle' ? 'Ready' : 'Waiting';
  return { phase: s.phase, remainingMs, expired, status,
    running: s.endAt !== null && !expired };
}
export function startFocus(state, now) {
  const s = sanitizeFocusState(state);
  return { ...s, phase: 'focus', pausedRemainingMs: null,
    endAt: now + s.focusMinutes * 60000 };
}
export function startBreak(state, now) {
  const s = sanitizeFocusState(state);
  return { ...s, phase: 'break', pausedRemainingMs: null,
    endAt: now + s.breakMinutes * 60000 };
}
export function pauseFocus(state, now) {
  const s = sanitizeFocusState(state);
  if (s.phase === 'idle' || s.endAt === null) return s;
  return { ...s, endAt: null,
    pausedRemainingMs: Math.max(0, s.endAt - now) };
}
export function resumeFocus(state, now) {
  const s = sanitizeFocusState(state);
  if (s.phase === 'idle' || s.endAt !== null
    || s.pausedRemainingMs === null) return s;
  return { ...s, endAt: now + s.pausedRemainingMs,
    pausedRemainingMs: null };
}
/** Expired phase -> next phase ready (never auto-starts), tally kept. */
export function advanceFocus(state, now) {
  const s = sanitizeFocusState(state);
  if (!focusStatus(s, now).expired) return s;
  if (s.phase === 'focus') {
    return { ...s, phase: 'break', endAt: null,
      pausedRemainingMs: s.breakMinutes * 60000,
      completedSessions: s.completedSessions + 1,
      totalFocusMinutes: s.totalFocusMinutes + s.focusMinutes };
  }
  return { ...s, phase: 'idle', endAt: null, pausedRemainingMs: null };
}
export function resetFocus(state) {
  const s = sanitizeFocusState(state);
  return { ...s, phase: 'idle', endAt: null, pausedRemainingMs: null };
}

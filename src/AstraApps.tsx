import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { calculate } from '../shared/calculator.mjs';
import {
  PAINT_HEIGHT, PAINT_WIDTH, calendarDateKey, calendarEventCounts,
  calendarEventsForDay, calendarMonthGrid, deleteCalendarEvent,
  deleteNote, formatClockDuration, lapDeltas, noteTitle,
  normalizePaintColor, normalizePaintWidth, paintPoint,
  parseCalendarDateKey, parseTimerInput, sanitizeCalendarEvents,
  CONVERTER_CATEGORIES, clearDoneTasks, convertUnit, converterCategory,
  deleteTask, formatConverted, sanitizeConverterState,
  addColor, colorInfo, removeColor, sanitizeColors,
  BREAK_PRESETS, FOCUS_PRESETS, advanceFocus, focusRemainingMs,
  focusStatus, pauseFocus, resetFocus, resumeFocus,
  sanitizeFocusState, startBreak, startFocus,
  sanitizeNotes, sanitizeStrokes,
  sanitizeTasks, searchNotes, shiftCalendarMonth, stopwatchElapsedMs,
  taskSummary, timerRemainingMs, toggleTask, upsertCalendarEvent,
  upsertNote, upsertTask,
  type AstraNote, type AstraTask, type CalendarEvent,
  type ConverterState, type FocusState, type PaintStroke,
} from '../shared/astraUtilities.mjs';

// AstraOS features disassembled onto the Axlion sidebar
// (Afraz 2026-12-25): Calculator, Editor, Snake as first-class
// sidebar apps. AstraOS desktop stays as the way back.
const SnakeGame = lazy(() => import('./SnakeGame'));

export function CalculatorApp() {
  const [expr, setExpr] = useState('');
  const [result, setResult] = useState('');
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Calculator</h2>
      <p className="muted">From AstraOS, now on the sidebar. Status: Ready.</p>
      <form className="field-row" onSubmit={(e) => {
        e.preventDefault();
        const r = calculate(expr);
        setResult(r.ok ? `= ${r.value}` : (r.error ?? 'Error'));
      }}>
        <input className="grow mono" value={expr} onChange={(e) => setExpr(e.target.value)}
          placeholder="12 * (3 + 4)" aria-label="Calculator expression" autoFocus />
        <button className="primary-button" type="submit">=</button>
      </form>
      {result && <p className="mono" role="status">{result}</p>}
    </section></div>
  );
}

export function EditorApp() {
  const [text, setText] = useState(() => {
    try { return localStorage.getItem('axlion-editor-v1') ?? ''; } catch { return ''; }
  });
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Editor</h2>
      <p className="muted">From AstraOS, now on the sidebar. Saved on this device as you type.</p>
      <textarea className="grow mono" rows={18} value={text} aria-label="Editor text"
        onChange={(e) => {
          setText(e.target.value);
          try { localStorage.setItem('axlion-editor-v1', e.target.value); } catch { /* private mode */ }
        }} />
      <p className="muted small">{text.length} characters · Status: Done (saved locally)</p>
    </section></div>
  );
}

export function SnakeApp() {
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Snake</h2>
      <p className="muted">From the AstraOS boot screen, now its own sidebar app.</p>
      <Suspense fallback={<p className="muted">Loading Snake…</p>}>
        <SnakeGame active />
      </Suspense>
    </section></div>
  );
}

// Clock / Notes / Paint: Tiny AstraOS has a taskbar clock but no
// guest Clock/Notes/Paint app, so these are honest local utilities
// on the sidebar (labelled local), not faked guest installs. The
// AstraOS desktop stays the way back; its SSD is untouched.
function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
function saveJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

interface ClockState {
  timerEndAt: number | null; timerDone: boolean;
  swStartedAt: number | null; swAccumulatedMs: number; laps: number[];
}

export function ClockApp() {
  const [now, setNow] = useState(() => Date.now());
  const [timerInput, setTimerInput] = useState('5');
  const [state, setState] = useState<ClockState>(() => ({
    timerEndAt: null, timerDone: false, swStartedAt: null,
    swAccumulatedMs: 0, laps: [],
    ...loadJson<Partial<ClockState>>('axlion-clock-v1', {}),
  }));
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, []);
  const update = (next: ClockState) => { setState(next); saveJson('axlion-clock-v1', next); };
  const remaining = state.timerEndAt ? timerRemainingMs(state.timerEndAt, now) : 0;
  const timerStatus = state.timerDone || (state.timerEndAt && remaining === 0)
    ? 'Done' : state.timerEndAt ? 'Waiting' : 'Ready';
  const elapsed = stopwatchElapsedMs(
    { startedAt: state.swStartedAt, accumulatedMs: state.swAccumulatedMs }, now);
  const date = new Date(now);
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Clock</h2>
      <p className="muted">The AstraOS taskbar clock, now a sidebar app. Timer and
        stopwatch run locally on this device. Status: {timerStatus}.</p>
      <p className="mono" role="status">
        {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
        {' · '}{date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
      </p>
      <h3>Timer</h3>
      <form className="field-row" onSubmit={(e) => {
        e.preventDefault();
        const ms = parseTimerInput(timerInput);
        if (ms) update({ ...state, timerEndAt: Date.now() + ms, timerDone: false });
      }}>
        <input className="grow mono" value={timerInput} aria-label="Timer length"
          onChange={(e) => setTimerInput(e.target.value)}
          placeholder="5, 5:30, 90s, 2m" />
        <button className="primary-button" type="submit">Start</button>
        <button className="primary-button" type="button"
          onClick={() => update({ ...state, timerEndAt: null, timerDone: false })}>
          Cancel
        </button>
      </form>
      <p className="mono" role="status">
        {timerStatus === 'Done' ? '⏰ Timer done' : state.timerEndAt
          ? formatClockDuration(remaining) : 'No timer running'}
      </p>
      <h3>Stopwatch</h3>
      <p className="mono" role="status">{formatClockDuration(elapsed)}</p>
      <div className="field-row">
        {state.swStartedAt === null ? (
          <button className="primary-button" type="button"
            onClick={() => update({ ...state, swStartedAt: Date.now() })}>Start</button>
        ) : (
          <button className="primary-button" type="button" onClick={() => update({
            ...state, swStartedAt: null, swAccumulatedMs: elapsed,
          })}>Pause</button>
        )}
        <button className="primary-button" type="button"
          onClick={() => update({ ...state, laps: [...state.laps, elapsed] })}>Lap</button>
        <button className="primary-button" type="button" onClick={() => update({
          ...state, swStartedAt: null, swAccumulatedMs: 0, laps: [],
        })}>Reset</button>
      </div>
      {state.laps.length > 0 && (
        <p className="mono">{lapDeltas(state.laps)
          .map((d, i) => `Lap ${i + 1}: ${formatClockDuration(d)}`).join(' · ')}</p>
      )}
    </section></div>
  );
}

export function NotesApp() {
  const [notes, setNotes] = useState<AstraNote[]>(() =>
    sanitizeNotes(loadJson('axlion-notes-v1', [])));
  const [activeId, setActiveId] = useState<string | null>(() => notes[0]?.id ?? null);
  const [query, setQuery] = useState('');
  const persist = (next: AstraNote[]) => { setNotes(next); saveJson('axlion-notes-v1', next); };
  const active = notes.find((n) => n.id === activeId) ?? null;
  const visible = searchNotes(notes, query);
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Notes</h2>
      <p className="muted">Local utility, saved on this device as you type.
        Status: Done (saved locally).</p>
      <div className="field-row">
        <input className="grow" value={query} aria-label="Search notes"
          onChange={(e) => setQuery(e.target.value)} placeholder="Search notes" />
        <button className="primary-button" type="button" onClick={() => {
          const note = { id: `note-${Date.now()}`, body: '', updatedAt: Date.now() };
          persist(upsertNote(notes, note)); setActiveId(note.id);
        }}>New note</button>
      </div>
      {visible.length === 0 && <p className="muted">No notes yet. Tap New note.</p>}
      {visible.map((note) => (
        <div className="field-row" key={note.id}>
          <button className="primary-button grow" type="button"
            aria-pressed={note.id === activeId}
            onClick={() => setActiveId(note.id)}>{noteTitle(note.body)}</button>
          <button className="primary-button" type="button" aria-label={`Delete ${noteTitle(note.body)}`}
            onClick={() => {
              const next = deleteNote(notes, note.id);
              persist(next);
              if (activeId === note.id) setActiveId(next[0]?.id ?? null);
            }}>Delete</button>
        </div>
      ))}
      {active && (
        <textarea className="grow mono" rows={14} value={active.body}
          aria-label="Note text" placeholder="Write your note…"
          onChange={(e) => persist(upsertNote(notes, {
            ...active, body: e.target.value, updatedAt: Date.now(),
          }))} />
      )}
    </section></div>
  );
}

export function PaintApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef<PaintStroke | null>(null);
  const [strokes, setStrokes] = useState<PaintStroke[]>(() =>
    sanitizeStrokes(loadJson('axlion-paint-v1', [])));
  const [color, setColor] = useState('#111111');
  const [width, setWidth] = useState(4);

  const drawAll = (all: PaintStroke[]) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAINT_WIDTH, PAINT_HEIGHT);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of all) {
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke.points[0].x, stroke.points[0].y, stroke.width / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      stroke.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    }
  };
  useEffect(() => { drawAll(strokes); }, [strokes]);
  const persist = (next: PaintStroke[]) => {
    const clean = sanitizeStrokes(next);
    setStrokes(clean); saveJson('axlion-paint-v1', clean);
  };
  const pointAt = (e: React.PointerEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return rect ? paintPoint(e.clientX, e.clientY, rect) : null;
  };
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Paint</h2>
      <p className="muted">Local sketchpad on this device. For animation,
        Animatus is the studio. Status: Ready.</p>
      <div className="field-row">
        <input type="color" value={normalizePaintColor(color)} aria-label="Brush color"
          onChange={(e) => setColor(e.target.value)} />
        <input className="grow" type="range" min={1} max={40} value={width}
          aria-label="Brush width"
          onChange={(e) => setWidth(normalizePaintWidth(e.target.value))} />
        <button className="primary-button" type="button"
          onClick={() => persist(strokes.slice(0, -1))}>Undo</button>
        <button className="primary-button" type="button"
          onClick={() => persist([])}>Clear</button>
        <button className="primary-button" type="button" onClick={() => {
          const url = canvasRef.current?.toDataURL('image/png');
          if (!url) return;
          const a = document.createElement('a');
          a.href = url; a.download = 'axlion-paint.png'; a.click();
        }}>Download PNG</button>
      </div>
      <canvas ref={canvasRef} width={PAINT_WIDTH} height={PAINT_HEIGHT}
        aria-label="Paint canvas" role="img"
        style={{ width: '100%', height: 'auto', touchAction: 'none', background: '#ffffff' }}
        onPointerDown={(e) => {
          const p = pointAt(e);
          if (!p) return;
          (e.target as Element).setPointerCapture(e.pointerId);
          drawingRef.current = {
            color: normalizePaintColor(color),
            width: normalizePaintWidth(width), points: [p],
          };
          drawAll([...strokes, drawingRef.current]);
        }}
        onPointerMove={(e) => {
          if (!drawingRef.current) return;
          const p = pointAt(e);
          if (!p) return;
          drawingRef.current.points.push(p);
          drawAll([...strokes, drawingRef.current]);
        }}
        onPointerUp={() => {
          if (drawingRef.current) persist([...strokes, drawingRef.current]);
          drawingRef.current = null;
        }}
        onPointerCancel={() => { drawingRef.current = null; drawAll(strokes); }} />
      <p className="muted">{strokes.length} strokes · saved on this device</p>
    </section></div>
  );
}

export function CalendarApp() {
  const today = new Date();
  const todayKey = calendarDateKey(
    today.getFullYear(), today.getMonth(), today.getDate());
  const [events, setEvents] = useState<CalendarEvent[]>(() =>
    sanitizeCalendarEvents(loadJson('axlion-calendar-v1', [])));
  const [cursor, setCursor] = useState(
    { year: today.getFullYear(), month: today.getMonth() });
  const [selectedKey, setSelectedKey] = useState(todayKey);
  const [newTitle, setNewTitle] = useState('');
  const persist = (next: CalendarEvent[]) => {
    const clean = sanitizeCalendarEvents(next);
    setEvents(clean); saveJson('axlion-calendar-v1', clean);
  };
  const cells = calendarMonthGrid(cursor.year, cursor.month, todayKey);
  const counts = calendarEventCounts(events, cursor.year, cursor.month);
  const selected = parseCalendarDateKey(selectedKey);
  const dayEvents = calendarEventsForDay(events, selectedKey);
  const monthLabel = new Date(cursor.year, cursor.month, 1)
    .toLocaleDateString([], { month: 'long', year: 'numeric' });
  const selectedLabel = selected
    ? new Date(selected.year, selected.month, selected.day)
      .toLocaleDateString([], {
        weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      })
    : selectedKey;
  const move = (delta: number) =>
    setCursor(shiftCalendarMonth(cursor.year, cursor.month, delta));
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Calendar</h2>
      <p className="muted">Local utility, saved on this device only —
        events are not synced or sent anywhere.
        Status: Done (saved locally).</p>
      <div className="field-row">
        <button className="primary-button" type="button" aria-label="Previous month"
          onClick={() => move(-1)}>‹ Prev</button>
        <strong className="grow" role="status">{monthLabel}</strong>
        <button className="primary-button" type="button"
          onClick={() => {
            const t = new Date();
            setCursor({ year: t.getFullYear(), month: t.getMonth() });
            setSelectedKey(calendarDateKey(
              t.getFullYear(), t.getMonth(), t.getDate()));
          }}>Today</button>
        <button className="primary-button" type="button" aria-label="Next month"
          onClick={() => move(1)}>Next ›</button>
      </div>
      <div aria-hidden="true" style={{
        display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4,
        textAlign: 'center',
      }}>
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
          <span className="muted small" key={d}>{d}</span>
        ))}
      </div>
      <div role="grid" aria-label={monthLabel} style={{
        display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4,
      }}>
        {cells.map((cell) => (
          <button key={cell.key} type="button" className="primary-button"
            aria-pressed={cell.key === selectedKey}
            aria-label={`${cell.key}${cell.isToday ? ' (today)' : ''}`
              + `${counts[cell.key] ? `, ${counts[cell.key]} event(s)` : ''}`}
            onClick={() => {
              setSelectedKey(cell.key);
              if (!cell.inMonth) setCursor({ year: cell.year, month: cell.month });
            }}
            style={{
              minHeight: 48, padding: 4,
              opacity: cell.inMonth ? 1 : 0.45,
              outline: cell.key === selectedKey ? '2px solid currentColor' : undefined,
              fontWeight: cell.isToday ? 700 : undefined,
            }}>
            {cell.day}
            {counts[cell.key] ? (
              <span aria-hidden="true">{' '}{'•'.repeat(Math.min(3, counts[cell.key]))}</span>
            ) : null}
          </button>
        ))}
      </div>
      <h3>{selectedLabel}</h3>
      {dayEvents.length === 0 && <p className="muted">No events this day.</p>}
      {dayEvents.map((event) => (
        <div className="field-row" key={event.id}>
          <span className="grow">{event.title}</span>
          <button className="primary-button" type="button"
            aria-label={`Delete ${event.title}`}
            onClick={() => persist(deleteCalendarEvent(events, event.id))}>
            Delete
          </button>
        </div>
      ))}
      <form className="field-row" onSubmit={(e) => {
        e.preventDefault();
        const title = newTitle.trim();
        if (!title) return;
        persist(upsertCalendarEvent(events, {
          id: `event-${Date.now()}`, date: selectedKey,
          title, createdAt: Date.now(),
        }));
        setNewTitle('');
      }}>
        <input className="grow" value={newTitle} aria-label="New event title"
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Add an event for this day" />
        <button className="primary-button" type="submit">Add event</button>
      </form>
      <p className="muted small">{events.length} event(s) saved on this device</p>
    </section></div>
  );
}

export function TasksApp() {
  const [tasks, setTasks] = useState<AstraTask[]>(() =>
    sanitizeTasks(loadJson('axlion-tasks-v1', [])));
  const [newTitle, setNewTitle] = useState('');
  const persist = (next: AstraTask[]) => {
    setTasks(next); saveJson('axlion-tasks-v1', next);
  };
  const summary = taskSummary(tasks);
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Tasks</h2>
      <p className="muted">Local utility, saved on this device only —
        not synced or sent anywhere. Status: {summary.status}
        {' '}({summary.waiting} waiting · {summary.done} done).</p>
      <form className="field-row" onSubmit={(e) => {
        e.preventDefault();
        const title = newTitle.trim();
        if (!title) return;
        persist(upsertTask(tasks, {
          id: `task-${Date.now()}`, title, done: false,
          createdAt: Date.now(), doneAt: null,
        }));
        setNewTitle('');
      }}>
        <input className="grow" value={newTitle} aria-label="New task"
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Add a task" />
        <button className="primary-button" type="submit"
          style={{ minHeight: 48 }}>Add task</button>
      </form>
      {tasks.length === 0 && (
        <p className="muted">No tasks yet. Add your first one above.</p>)}
      {tasks.map((task) => (
        <div className="field-row" key={task.id}>
          <button className="primary-button grow" type="button"
            aria-pressed={task.done}
            aria-label={`${task.done ? 'Reopen' : 'Mark done'}: ${task.title}`}
            onClick={() => persist(toggleTask(tasks, task.id))}
            style={{
              minHeight: 48, textAlign: 'left',
              textDecoration: task.done ? 'line-through' : undefined,
              opacity: task.done ? 0.6 : undefined,
            }}>
            {task.done ? '☑ Done · ' : '☐ Waiting · '}{task.title}
          </button>
          <button className="primary-button" type="button"
            aria-label={`Delete ${task.title}`}
            style={{ minHeight: 48 }}
            onClick={() => persist(deleteTask(tasks, task.id))}>
            Delete
          </button>
        </div>
      ))}
      {summary.done > 0 && (
        <button className="primary-button" type="button"
          style={{ minHeight: 48 }}
          onClick={() => persist(clearDoneTasks(tasks))}>
          Clear {summary.done} done task{summary.done === 1 ? '' : 's'}
        </button>
      )}
      <p className="muted small">{tasks.length} task(s) saved on this device</p>
    </section></div>
  );
}

export function ConverterApp() {
  const [state, setState] = useState<ConverterState>(() =>
    sanitizeConverterState(loadJson('axlion-converter-v1', null)));
  const persist = (next: ConverterState) => {
    const clean = sanitizeConverterState(next);
    setState(clean); saveJson('axlion-converter-v1', clean);
  };
  const cat = converterCategory(state.category) ?? CONVERTER_CATEGORIES[0];
  const parsed = state.value.trim() === '' ? NaN : Number(state.value);
  const result = convertUnit(parsed, state.category, state.from, state.to);
  const fromLabel = cat.units.find((u) => u.id === state.from)?.label ?? state.from;
  const toLabel = cat.units.find((u) => u.id === state.to)?.label ?? state.to;
  const selectStyle = { minHeight: 48 } as const;
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Converter</h2>
      <p className="muted">Local utility — converts on this device only,
        nothing is sent anywhere. Data uses decimal SI (1 KB = 1000 B).
        Status: {result === null ? 'Needs input' : 'Done'}.</p>
      <div className="field-row">
        <select className="grow" aria-label="Converter category"
          style={selectStyle} value={state.category}
          onChange={(e) => {
            const next = converterCategory(e.target.value);
            if (!next) return;
            persist({ category: next.id, from: next.units[0].id,
              to: next.units[1].id, value: state.value });
          }}>
          {CONVERTER_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>))}
        </select>
      </div>
      <div className="field-row">
        <input className="grow mono" inputMode="decimal" aria-label="Value to convert"
          style={selectStyle} value={state.value}
          onChange={(e) => persist({ ...state, value: e.target.value })}
          placeholder="1" />
        <select className="grow" aria-label="Convert from" style={selectStyle}
          value={state.from}
          onChange={(e) => persist({ ...state, from: e.target.value })}>
          {cat.units.map((u) => (
            <option key={u.id} value={u.id}>{u.label}</option>))}
        </select>
      </div>
      <div className="field-row">
        <button className="primary-button" type="button" style={selectStyle}
          aria-label="Swap units"
          onClick={() => persist({ ...state, from: state.to, to: state.from })}>
          ⇄ Swap
        </button>
        <select className="grow" aria-label="Convert to" style={selectStyle}
          value={state.to}
          onChange={(e) => persist({ ...state, to: e.target.value })}>
          {cat.units.map((u) => (
            <option key={u.id} value={u.id}>{u.label}</option>))}
        </select>
      </div>
      {result === null
        ? <p className="muted" role="status">Type a number to convert.</p>
        : <p className="mono" role="status">
            {formatConverted(parsed)} {fromLabel} ={' '}
            <strong>{formatConverted(result)} {toLabel}</strong>
          </p>}
    </section></div>
  );
}

export function ColorsApp() {
  const [hex, setHex] = useState('#e63946');
  const [palette, setPalette] = useState<string[]>(() =>
    sanitizeColors(loadJson('axlion-colors-v1', null)));
  const info = colorInfo(hex);
  const persist = (next: string[]) => {
    const clean = sanitizeColors(next);
    setPalette(clean); saveJson('axlion-colors-v1', clean);
  };
  const btn = { minHeight: 48 } as const;
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Colors</h2>
      <p className="muted">Local utility — picks and saves colors on
        this device only, nothing is sent anywhere.
        Status: {info ? 'Done' : 'Needs input'}.</p>
      <div className="field-row">
        <input type="color" aria-label="Pick a color" style={{ ...btn, width: 72 }}
          value={info?.hex ?? '#000000'}
          onChange={(e) => setHex(e.target.value)} />
        <input className="grow mono" aria-label="Hex color" style={btn}
          value={hex} onChange={(e) => setHex(e.target.value)}
          placeholder="#e63946" />
        <button className="primary-button" type="button" style={btn}
          disabled={!info}
          onClick={() => info && persist(addColor(palette, info.hex))}>
          Save
        </button>
      </div>
      {info
        ? <div role="status" className="mono"
            style={{ background: info.hex, color: info.textOn,
              borderRadius: 12, padding: 16, minHeight: 48 }}>
            {info.hex} · rgb({info.r}, {info.g}, {info.b}) ·{' '}
            hsl({info.hsl.h}, {info.hsl.s}%, {info.hsl.l}%)
          </div>
        : <p className="muted" role="status">
            Type a hex color like #e63946 or #f00.</p>}
      {palette.length > 0 && (
        <div className="field-row" style={{ flexWrap: 'wrap' }}>
          {palette.map((h) => {
            const c = colorInfo(h);
            return (
              <span key={h} style={{ display: 'inline-flex', gap: 4 }}>
                <button type="button" className="mono" style={{
                    ...btn, background: h, color: c?.textOn ?? '#000',
                    borderRadius: 10, padding: '0 12px' }}
                  aria-label={`Use color ${h}`}
                  onClick={() => setHex(h)}>{h}</button>
                <button type="button" style={btn}
                  aria-label={`Remove color ${h}`}
                  onClick={() => persist(removeColor(palette, h))}>×</button>
              </span>
            );
          })}
        </div>
      )}
      <p className="muted small">{palette.length} saved color(s) on this device</p>
    </section></div>
  );
}

export function FocusApp() {
  const [state, setState] = useState<FocusState>(() =>
    sanitizeFocusState(loadJson('axlion-focus-v1', null)));
  const [now, setNow] = useState(() => Date.now());
  const persist = (next: FocusState) => {
    const clean = sanitizeFocusState(next);
    setState(clean); saveJson('axlion-focus-v1', clean);
  };
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const info = focusStatus(state, now);
  useEffect(() => {
    if (info.expired) persist(advanceFocus(state, Date.now()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.expired]);
  const remaining = focusRemainingMs(state, now);
  const mmss = formatClockDuration(remaining).split('.')[0];
  const btn = { minHeight: 48 } as const;
  const phaseLabel = state.phase === 'focus' ? 'Focus'
    : state.phase === 'break' ? 'Break — stand up, move, water'
    : 'Ready when you are';
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Focus</h2>
      <p className="muted">Local utility — short sessions on this
        device only, nothing is sent anywhere. Small chunks,
        real movement breaks. Status: {info.status}.</p>
      <p className="mono" role="status" style={{ fontSize: 48 }}>
        {mmss}</p>
      <p role="status">{phaseLabel}
        {state.phase !== 'idle' && !info.running
          ? ' (paused — tap Resume)' : ''}</p>
      <div className="field-row" style={{ flexWrap: 'wrap' }}>
        {FOCUS_PRESETS.map((m) => (
          <button key={m} type="button" className="primary-button"
            style={btn} aria-pressed={state.focusMinutes === m}
            aria-label={`Focus ${m} minutes`}
            onClick={() => persist({ ...resetFocus(state),
              focusMinutes: m })}>
            {m} min
          </button>
        ))}
      </div>
      <div className="field-row" style={{ flexWrap: 'wrap' }}>
        {BREAK_PRESETS.map((m) => (
          <button key={m} type="button" className="primary-button"
            style={btn} aria-pressed={state.breakMinutes === m}
            aria-label={`Break ${m} minutes`}
            onClick={() => persist({ ...state, breakMinutes: m })}>
            Break {m} min
          </button>
        ))}
      </div>
      <div className="field-row" style={{ flexWrap: 'wrap' }}>
        {state.phase === 'idle' && (
          <button type="button" className="primary-button" style={btn}
            onClick={() => persist(startFocus(state, Date.now()))}>
            Start focus
          </button>
        )}
        {state.phase === 'break' && !info.running && (
          <button type="button" className="primary-button" style={btn}
            onClick={() => persist(
              state.pausedRemainingMs !== null
                && state.pausedRemainingMs < state.breakMinutes * 60000
                ? resumeFocus(state, Date.now())
                : startBreak(state, Date.now()))}>
            {state.pausedRemainingMs !== null
              && state.pausedRemainingMs < state.breakMinutes * 60000
              ? 'Resume break' : 'Start break'}
          </button>
        )}
        {info.running && (
          <button type="button" className="primary-button" style={btn}
            onClick={() => persist(pauseFocus(state, Date.now()))}>
            Pause
          </button>
        )}
        {state.phase !== 'idle' && !info.running
          && state.phase === 'focus' && (
          <button type="button" className="primary-button" style={btn}
            onClick={() => persist(resumeFocus(state, Date.now()))}>
            Resume
          </button>
        )}
        {state.phase !== 'idle' && (
          <button type="button" className="primary-button" style={btn}
            onClick={() => persist(resetFocus(state))}>
            Reset
          </button>
        )}
      </div>
      <p className="muted small">
        {state.completedSessions} session(s) done ·{' '}
        {state.totalFocusMinutes} focus minute(s) total, saved
        on this device</p>
    </section></div>
  );
}

export default function AstraApps({ view }: { view: string }) {
  if (view === 'calculator') return <CalculatorApp />;
  if (view === 'editor') return <EditorApp />;
  if (view === 'clock') return <ClockApp />;
  if (view === 'notes') return <NotesApp />;
  if (view === 'paint') return <PaintApp />;
  if (view === 'calendar') return <CalendarApp />;
  if (view === 'tasks') return <TasksApp />;
  if (view === 'converter') return <ConverterApp />;
  if (view === 'colors') return <ColorsApp />;
  if (view === 'focus') return <FocusApp />;
  return <SnakeApp />;
}

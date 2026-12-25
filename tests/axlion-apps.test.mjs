import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculate } from '../shared/calculator.mjs';
import {
  CALENDAR_EVENTS_MAX, calendarDateKey, calendarEventCounts,
  calendarEventsForDay, calendarMonthGrid, daysInMonth,
  deleteCalendarEvent, deleteNote, formatClockDuration,
  isCalendarDateKey, lapDeltas, noteTitle, parseCalendarDateKey,
  sanitizeCalendarEvents, shiftCalendarMonth, upsertCalendarEvent,
  normalizePaintColor, normalizePaintWidth, paintPoint,
  parseTimerInput, sanitizeNotes, sanitizeStrokes, searchNotes,
  stopwatchElapsedMs, strokeLength, timerRemainingMs, upsertNote,
  TASKS_MAX, clearDoneTasks, deleteTask, sanitizeTasks, taskSummary,
  toggleTask, upsertTask,
  CONVERTER_CATEGORIES, convertUnit, converterCategory,
  formatConverted, sanitizeConverterState,
  COLORS_MAX, addColor, colorInfo, parseHexColor, removeColor,
  rgbToHsl, sanitizeColors,
} from '../shared/astraUtilities.mjs';
import {
  APP_STATUSES, AXLION_APPS, appLabel, axlionApp, handoffsFor,
  normalizeStatus, searchApps, sidebarApps,
} from '../shared/axlionApps.mjs';

test('one registry: core first, unique views, valid handoffs', () => {
  const views = AXLION_APPS.map((a) => a.view);
  assert.equal(new Set(views).size, views.length);
  assert.deepEqual(views.slice(0, 4), ['comms', 'n4m', 'astraos', 'browser']);
  for (const app of AXLION_APPS) {
    assert.ok(app.label && app.glyph && app.hint && app.keywords, app.id);
    assert.ok(['core', 'create', 'astraos', 'system'].includes(app.group), app.id);
    for (const h of app.handoffs) assert.ok(axlionApp(h), `${app.id}->${h}`);
  }
  assert.equal(appLabel('linux'), 'AstraOS');
  assert.equal(appLabel('cluster'), 'Ironits');
  assert.ok(!sidebarApps().some((a) => a.view === 'comms'));
  assert.ok(handoffsFor('cluster').some((a) => a.view === 'browser'));
});

test('shared status language maps every feature wording', () => {
  assert.deepEqual(APP_STATUSES,
    ['Ready', 'Waiting', 'Working', 'Needs input', 'Needs attention', 'Done']);
  assert.equal(normalizeStatus('queued'), 'Waiting');
  assert.equal(normalizeStatus('rendering'), 'Working');
  assert.equal(normalizeStatus('Needs your input'), 'Needs input');
  assert.equal(normalizeStatus('failed'), 'Needs attention');
  assert.equal(normalizeStatus('completed'), 'Done');
  assert.equal(normalizeStatus(''), 'Ready');
  assert.equal(normalizeStatus('whatever'), 'Needs attention');
});

test('search + shell derive from registry, no second catalog', () => {
  assert.ok(searchApps('ironits').some((a) => a.view === 'cluster'));
  assert.ok(searchApps('arkon').some((a) => a.view === 'neois'));
  assert.equal(searchApps('').length, sidebarApps().length);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /from '..\/shared\/axlionApps\.mjs'/);
  assert.match(app, /const SIDEBAR_APPS = sidebarApps\(\)/);
  assert.match(app, /searchApps\(sidebarQuery\)/);
  assert.match(app, /\.\.\.AXLION_APPS\.map/);
  assert.doesNotMatch(app, /const SIDEBAR_APPS: \{ view: View/);
});

test('disassembled AstraOS features are sidebar apps', () => {
  for (const v of ['calculator', 'editor', 'snake', 'browser', 'files',
    'terminal', 'appstore', 'settings', 'animatus']) {
    assert.ok(sidebarApps().some((a) => a.view === v), v);
  }
  assert.ok(searchApps('calculator').some((a) => a.view === 'calculator'));
  assert.equal(calculate('12 * (3 + 4)').value, 84);
  assert.equal(calculate('1/0').ok, false);
  assert.equal(calculate('alert(1)').ok, false);
});

test('clock utility: timer parsing, stopwatch, laps (local, honest)', () => {
  for (const v of ['clock', 'notes', 'paint']) {
    assert.ok(sidebarApps().some((a) => a.view === v), v);
  }
  assert.ok(searchApps('timer').some((a) => a.view === 'clock'));
  assert.ok(searchApps('sketch').some((a) => a.view === 'paint'));
  assert.equal(parseTimerInput('5'), 300000);
  assert.equal(parseTimerInput('5:30'), 330000);
  assert.equal(parseTimerInput('1:02:03'), 3723000);
  assert.equal(parseTimerInput('90s'), 90000);
  assert.equal(parseTimerInput('2m'), 120000);
  assert.equal(parseTimerInput('0'), null);
  assert.equal(parseTimerInput('5:99'), null);
  assert.equal(parseTimerInput('soon'), null);
  assert.equal(parseTimerInput('999h'), 24 * 60 * 60 * 1000);
  assert.equal(timerRemainingMs(10000, 4000), 6000);
  assert.equal(timerRemainingMs(10000, 20000), 0);
  assert.equal(stopwatchElapsedMs({ startedAt: 1000, accumulatedMs: 500 }, 3000), 2500);
  assert.equal(stopwatchElapsedMs({ startedAt: null, accumulatedMs: 500 }, 3000), 500);
  assert.deepEqual(lapDeltas([1000, 2500, 6000]), [1000, 1500, 3500]);
  assert.equal(formatClockDuration(75400), '01:15.4');
  assert.equal(formatClockDuration(3723000), '1:02:03');
  assert.equal(formatClockDuration(-5), '00:00.0');
});

test('notes utility: sanitize, upsert, delete, search', () => {
  const notes = sanitizeNotes([
    { id: 'a', body: 'Buy pencils\nred ones', updatedAt: 2 },
    { id: 'a', body: 'dupe', updatedAt: 9 },
    { id: '', body: 'junk' }, 'junk', null,
    { id: 'b', body: 'Surah practice', updatedAt: 5 },
  ]);
  assert.deepEqual(notes.map((n) => n.id), ['b', 'a']);
  assert.equal(noteTitle('Buy pencils\nred'), 'Buy pencils');
  assert.equal(noteTitle('  \n '), 'Untitled note');
  const edited = upsertNote(notes, { id: 'a', body: 'Buy pens', updatedAt: 10 });
  assert.equal(edited[0].body, 'Buy pens');
  assert.equal(edited.length, 2);
  assert.deepEqual(deleteNote(edited, 'a').map((n) => n.id), ['b']);
  assert.deepEqual(searchNotes(edited, 'surah').map((n) => n.id), ['b']);
  assert.equal(searchNotes(edited, '').length, 2);
  assert.deepEqual(sanitizeNotes('nope'), []);
});

test('paint utility: points clamp, strokes sanitize, no fake guest app', () => {
  const rect = { left: 0, top: 0, width: 480, height: 270 };
  assert.deepEqual(paintPoint(240, 135, rect), { x: 480, y: 270 });
  assert.deepEqual(paintPoint(-50, 9999, rect), { x: 0, y: 540 });
  assert.equal(paintPoint(0, 0, { left: 0, top: 0, width: 0, height: 0 }), null);
  assert.equal(normalizePaintColor('#FF0000'), '#ff0000');
  assert.equal(normalizePaintColor('red'), '#111111');
  assert.equal(normalizePaintWidth(999), 40);
  assert.equal(normalizePaintWidth('x'), 4);
  const strokes = sanitizeStrokes([
    { color: '#00ff00', width: 3, points: [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 'a', y: 1 }] },
    { color: 'bad', width: 0, points: [] },
    'junk',
  ]);
  assert.equal(strokes.length, 1);
  assert.equal(strokeLength(strokes[0].points), 5);
  // Honest labelling: local utilities, AstraOS desktop kept.
  const ui = readFileSync(new URL('../src/AstraApps.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Local utility/);
  assert.match(ui, /Local sketchpad/);
  assert.ok(axlionApp('astraos'));
  assert.equal(axlionApp('clock').group, 'astraos');
});

test('calendar utility: grid offset, leap Feb, today flag (local, honest)', () => {
  assert.ok(sidebarApps().some((a) => a.view === 'calendar'));
  assert.equal(axlionApp('calendar').group, 'astraos');
  assert.ok(searchApps('calendar').some((a) => a.view === 'calendar'));
  assert.ok(searchApps('schedule').some((a) => a.view === 'calendar'));
  // Dec 2026: the 1st is a Tuesday, so 2 leading Nov cells (Sun-first).
  const dec = calendarMonthGrid(2026, 11, '2026-12-25');
  assert.equal(dec.length, 42);
  assert.equal(dec[0].key, '2026-11-29');
  assert.equal(dec[0].weekday, 0);
  assert.equal(dec[2].key, '2026-12-01');
  assert.equal(dec[2].weekday, 2);
  assert.equal(dec.filter((c) => c.inMonth).length, 31);
  assert.equal(dec[41].key, '2027-01-09');
  assert.deepEqual(dec.filter((c) => c.isToday).map((c) => c.key), ['2026-12-25']);
  assert.equal(calendarMonthGrid(2026, 11).some((c) => c.isToday), false);
  // Leap Feb 2024 has 29 days; Feb 2026 has 28 and starts Sunday.
  assert.equal(daysInMonth(2024, 1), 29);
  assert.equal(daysInMonth(2026, 1), 28);
  const leap = calendarMonthGrid(2024, 1, '2024-02-29');
  assert.equal(leap.filter((c) => c.inMonth).length, 29);
  assert.ok(leap.some((c) => c.key === '2024-02-29' && c.isToday));
  const feb26 = calendarMonthGrid(2026, 1);
  assert.equal(feb26[0].key, '2026-02-01');
  assert.equal(feb26[0].weekday, 0);
  // Date keys + month shifting across year edges.
  assert.equal(calendarDateKey(2027, 0, 5), '2027-01-05');
  assert.deepEqual(parseCalendarDateKey('2024-02-29'), { year: 2024, month: 1, day: 29 });
  assert.equal(parseCalendarDateKey('2026-02-29'), null);
  assert.equal(parseCalendarDateKey('2026-13-01'), null);
  assert.equal(isCalendarDateKey('garbage'), false);
  assert.deepEqual(shiftCalendarMonth(2026, 11, 1), { year: 2027, month: 0 });
  assert.deepEqual(shiftCalendarMonth(2027, 0, -1), { year: 2026, month: 11 });
  assert.deepEqual(shiftCalendarMonth(2026, 0, 25), { year: 2028, month: 1 });
});

test('calendar utility: event sanitize caps, upsert, delete, day filter', () => {
  const events = sanitizeCalendarEvents([
    { id: 'a', date: '2026-12-25', title: '  Family day  ', createdAt: 2 },
    { id: 'a', date: '2026-12-25', title: 'dupe', createdAt: 9 },
    { id: 'b', date: '2026-02-30', title: 'fake date' },
    { id: 'c', date: '2026-12-25', title: '   ' },
    { id: '', date: '2026-12-25', title: 'junk' }, 'junk', null,
    { id: 'd', date: '2026-12-26', title: 'x'.repeat(500), createdAt: 'no' },
  ]);
  assert.deepEqual(events.map((e) => e.id), ['a', 'd']);
  assert.equal(events[0].title, 'Family day');
  assert.equal(events[1].title.length, 120);
  assert.equal(events[1].createdAt, 0);
  assert.deepEqual(sanitizeCalendarEvents('nope'), []);
  // Cap: never more than CALENDAR_EVENTS_MAX survive.
  const many = Array.from({ length: CALENDAR_EVENTS_MAX + 50 }, (_, i) => ({
    id: `e${i}`, date: '2026-12-25', title: `t${i}`, createdAt: i,
  }));
  assert.equal(sanitizeCalendarEvents(many).length, CALENDAR_EVENTS_MAX);
  const edited = upsertCalendarEvent(events,
    { id: 'a', date: '2026-12-27', title: 'Moved', createdAt: 3 });
  assert.equal(edited.length, 2);
  assert.deepEqual(calendarEventsForDay(edited, '2026-12-27').map((e) => e.title),
    ['Moved']);
  assert.deepEqual(calendarEventsForDay(edited, '2026-12-25'), []);
  assert.deepEqual(calendarEventsForDay(edited, 'not-a-date'), []);
  // Invalid upsert is a no-op, not a crash or a junk row.
  assert.equal(upsertCalendarEvent(events,
    { id: 'z', date: '2026-99-99', title: 'bad' }).length, 2);
  assert.deepEqual(deleteCalendarEvent(edited, 'a').map((e) => e.id), ['d']);
  assert.deepEqual(calendarEventCounts(edited, 2026, 11),
    { '2026-12-26': 1, '2026-12-27': 1 });
  assert.deepEqual(calendarEventCounts(edited, 2027, 0), {});
  // Honest labelling + wiring, same as Notes/Clock siblings.
  const ui = readFileSync(new URL('../src/AstraApps.tsx', import.meta.url), 'utf8');
  assert.match(ui, /CalendarApp/);
  assert.match(ui, /not synced or sent anywhere/);
  assert.match(ui, /axlion-calendar-v1/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case 'calendar':/);
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  assert.match(lib, /\| 'calendar'/);
});

test('tasks utility: sanitize, toggle, clear done, status language', () => {
  assert.ok(sidebarApps().some((a) => a.view === 'tasks'));
  assert.equal(axlionApp('tasks').group, 'astraos');
  assert.ok(searchApps('todo').some((a) => a.view === 'tasks'));
  assert.ok(searchApps('checklist').some((a) => a.view === 'tasks'));
  const tasks = sanitizeTasks([
    { id: 'a', title: '  Practice Surah  ', done: false, createdAt: 2 },
    { id: 'a', title: 'dupe', createdAt: 9 },
    { id: 'b', title: 'Finished thing', done: true, createdAt: 1, doneAt: 50 },
    { id: 'c', title: '   ' },
    { id: '', title: 'junk' }, 'junk', null,
    { id: 'd', title: 'x'.repeat(500), done: 'yes', createdAt: 'no' },
  ]);
  // Waiting first (oldest first), Done last; junk/dupe/blank dropped.
  assert.deepEqual(tasks.map((t) => t.id), ['d', 'a', 'b']);
  assert.equal(tasks[1].title, 'Practice Surah');
  assert.equal(tasks[0].title.length, 160);
  assert.equal(tasks[0].done, false); // only literal true is Done
  assert.equal(tasks[0].createdAt, 0);
  assert.deepEqual(sanitizeTasks('nope'), []);
  const many = Array.from({ length: TASKS_MAX + 50 }, (_, i) => ({
    id: `t${i}`, title: `task ${i}`, createdAt: i,
  }));
  assert.equal(sanitizeTasks(many).length, TASKS_MAX);
  // Toggle Waiting -> Done stamps doneAt; toggling back clears it.
  const done = toggleTask(tasks, 'a', 100);
  assert.equal(done.find((t) => t.id === 'a').done, true);
  assert.equal(done.find((t) => t.id === 'a').doneAt, 100);
  const reopened = toggleTask(done, 'a', 200);
  assert.equal(reopened.find((t) => t.id === 'a').done, false);
  assert.equal(reopened.find((t) => t.id === 'a').doneAt, null);
  // Unknown id is a no-op, not a crash.
  assert.deepEqual(toggleTask(tasks, 'zzz').map((t) => t.id),
    tasks.map((t) => t.id));
  const added = upsertTask(tasks,
    { id: 'e', title: 'New one', done: false, createdAt: 3, doneAt: null });
  assert.equal(added.length, 4);
  assert.equal(upsertTask(tasks, { id: 'z', title: ' ' }).length, 3);
  assert.deepEqual(deleteTask(added, 'e').map((t) => t.id),
    tasks.map((t) => t.id));
  assert.deepEqual(clearDoneTasks(done).map((t) => t.done), [false]);
  // Shared status language: Ready / Waiting / Done.
  assert.deepEqual(taskSummary([]), { waiting: 0, done: 0, status: 'Ready' });
  assert.deepEqual(taskSummary(tasks), { waiting: 2, done: 1, status: 'Waiting' });
  assert.equal(taskSummary(clearDoneTasks(tasks).map(
    (t) => ({ ...t, done: true, doneAt: 1 }))).status, 'Done');
  // Honest labelling + wiring, same as Calendar/Notes siblings.
  const ui = readFileSync(new URL('../src/AstraApps.tsx', import.meta.url), 'utf8');
  assert.match(ui, /TasksApp/);
  assert.match(ui, /axlion-tasks-v1/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case 'tasks':/);
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  assert.match(lib, /\| 'tasks'/);
});

test('registry drift guard: every app view is typed and routed', () => {
  // One registry means a new app must land in all three places:
  // registry, View union, and the render switch (comms/astraos are
  // the shell surfaces, routed outside renderAppContent).
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  for (const a of AXLION_APPS) {
    assert.match(lib, new RegExp(`\\| '${a.view}'`), `View union: ${a.view}`);
    if (a.view === 'comms' || a.view === 'astraos') continue;
    assert.match(app, new RegExp(`case '${a.view}':`), `route: ${a.view}`);
  }
});

test('converter utility: exact factors, temperature, junk rejected', () => {
  assert.ok(sidebarApps().some((a) => a.view === 'converter'));
  assert.equal(axlionApp('converter').group, 'astraos');
  assert.ok(searchApps('units').some((a) => a.view === 'converter'));
  assert.ok(searchApps('temperature').some((a) => a.view === 'converter'));
  // Exact defined factors.
  assert.equal(convertUnit(1, 'length', 'in', 'mm'), 25.4);
  assert.equal(convertUnit(1, 'length', 'mi', 'km'), 1.609344);
  assert.equal(convertUnit(1, 'mass', 'lb', 'kg'), 0.45359237);
  assert.equal(convertUnit(1, 'volume', 'gal', 'l'), 3.785411784);
  assert.equal(convertUnit(1, 'data', 'gb', 'mb'), 1000); // decimal SI
  assert.ok(Math.abs(convertUnit(60, 'speed', 'mph', 'kmh') - 96.56064) < 1e-9);
  // Temperature is affine, not a factor.
  assert.equal(convertUnit(32, 'temperature', 'f', 'c'), 0);
  assert.equal(convertUnit(100, 'temperature', 'c', 'f'), 212);
  assert.equal(convertUnit(0, 'temperature', 'c', 'k'), 273.15);
  assert.equal(convertUnit(-40, 'temperature', 'c', 'f'), -40);
  // Round trip + junk/cross-category rejection.
  const there = convertUnit(3.5, 'length', 'ft', 'm');
  assert.ok(Math.abs(convertUnit(there, 'length', 'm', 'ft') - 3.5) < 1e-12);
  assert.equal(convertUnit(1, 'length', 'm', 'kg'), null);
  assert.equal(convertUnit('x', 'length', 'm', 'ft'), null);
  assert.equal(convertUnit(1, 'nope', 'm', 'ft'), null);
  assert.equal(convertUnit(Infinity, 'length', 'm', 'ft'), null);
  // Formatting trims float noise.
  assert.equal(formatConverted(0), '0');
  assert.equal(formatConverted(1.609344), '1.609344');
  assert.equal(formatConverted(0.30000000000000004), '0.3');
  assert.equal(formatConverted(NaN), '');
  // Every category has unique units and a real base unit.
  for (const c of CONVERTER_CATEGORIES) {
    const ids = c.units.map((u) => u.id);
    assert.equal(new Set(ids).size, ids.length, c.id);
    assert.ok(ids.includes(c.base), c.id);
    assert.equal(converterCategory(c.id), c);
  }
  assert.equal(converterCategory('nope'), null);
  // Persisted state sanitizes to valid units only.
  assert.deepEqual(sanitizeConverterState(null),
    { category: 'length', from: 'm', to: 'ft', value: '1' });
  assert.deepEqual(sanitizeConverterState(
    { category: 'mass', from: 'zzz', to: 'lb', value: '2' }),
    { category: 'mass', from: 'g', to: 'lb', value: '2' });
  assert.equal(sanitizeConverterState(
    { category: 'nope', from: 'm', to: 'ft', value: '1' }).category, 'length');
  // Honest labelling + wiring, same as Tasks/Calendar siblings.
  const ui = readFileSync(new URL('../src/AstraApps.tsx', import.meta.url), 'utf8');
  assert.match(ui, /ConverterApp/);
  assert.match(ui, /axlion-converter-v1/);
  assert.match(ui, /decimal SI/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case 'converter':/);
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  assert.match(lib, /\| 'converter'/);
});

test('colors utility: hex/rgb/hsl, palette sanitize, junk rejected', () => {
  assert.ok(sidebarApps().some((a) => a.view === 'colors'));
  assert.equal(axlionApp('colors').group, 'astraos');
  assert.ok(searchApps('palette').some((a) => a.view === 'colors'));
  assert.ok(searchApps('hex').some((a) => a.view === 'colors'));
  assert.deepEqual(parseHexColor('#F00'), { hex: '#ff0000', r: 255, g: 0, b: 0 });
  assert.deepEqual(parseHexColor('00ff80'), { hex: '#00ff80', r: 0, g: 255, b: 128 });
  assert.equal(parseHexColor('#12345'), null);
  assert.equal(parseHexColor('red'), null);
  assert.equal(parseHexColor(null), null);
  assert.deepEqual(rgbToHsl(255, 0, 0), { h: 0, s: 100, l: 50 });
  assert.deepEqual(rgbToHsl(128, 128, 128), { h: 0, s: 0, l: 50 });
  assert.equal(rgbToHsl(999, 0, 0), null);
  const white = colorInfo('#ffffff');
  assert.equal(white.textOn, '#000000');
  assert.ok(Math.abs(white.luminance - 1) < 1e-9);
  assert.equal(colorInfo('#000000').textOn, '#ffffff');
  assert.equal(colorInfo('junk'), null);
  assert.deepEqual(sanitizeColors(['#F00', '#ff0000', 'junk', '#00f']),
    ['#ff0000', '#0000ff']);
  assert.deepEqual(sanitizeColors('nope'), []);
  assert.equal(sanitizeColors(Array.from({ length: 99 },
    (_, i) => '#' + i.toString(16).padStart(6, '0'))).length, COLORS_MAX);
  assert.deepEqual(addColor(['#0000ff'], '#f00'), ['#ff0000', '#0000ff']);
  assert.deepEqual(addColor(['#ff0000'], 'junk'), ['#ff0000']);
  assert.deepEqual(removeColor(['#ff0000', '#0000ff'], '#F00'), ['#0000ff']);
  const ui = readFileSync(new URL('../src/AstraApps.tsx', import.meta.url), 'utf8');
  assert.match(ui, /ColorsApp/);
  assert.match(ui, /axlion-colors-v1/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case 'colors':/);
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  assert.match(lib, /\| 'colors'/);
});

test('focus utility: short chunks, breaks, tally, junk sanitized', async () => {
  const {
    BREAK_PRESETS, FOCUS_PRESETS, advanceFocus, focusRemainingMs,
    focusStatus, pauseFocus, resetFocus, resumeFocus,
    sanitizeFocusState, startBreak, startFocus,
  } = await import('../shared/astraUtilities.mjs');
  assert.ok(sidebarApps().some((a) => a.view === 'focus'));
  assert.equal(axlionApp('focus').group, 'astraos');
  assert.ok(searchApps('pomodoro').some((a) => a.view === 'focus'));
  assert.ok(searchApps('memorize').some((a) => a.view === 'focus'));
  assert.deepEqual(FOCUS_PRESETS, [5, 10, 15, 25]);
  assert.deepEqual(BREAK_PRESETS, [2, 5, 10]);
  // Junk state falls back to honest defaults.
  assert.deepEqual(sanitizeFocusState(null), {
    focusMinutes: 10, breakMinutes: 2, phase: 'idle', endAt: null,
    pausedRemainingMs: null, completedSessions: 0,
    totalFocusMinutes: 0 });
  assert.equal(sanitizeFocusState(
    { focusMinutes: 999, phase: 'focus' }).phase, 'idle');
  assert.equal(sanitizeFocusState(
    { completedSessions: -5 }).completedSessions, 0);
  const t0 = 1_000_000;
  const running = startFocus(sanitizeFocusState(null), t0);
  assert.equal(focusStatus(running, t0).status, 'Working');
  assert.equal(focusRemainingMs(running, t0 + 60000), 9 * 60000);
  // Pause/resume keeps exact remaining time.
  const paused = pauseFocus(running, t0 + 60000);
  assert.equal(focusStatus(paused, t0 + 999999).status, 'Waiting');
  assert.equal(focusRemainingMs(paused, t0 + 999999), 9 * 60000);
  const resumed = resumeFocus(paused, t0 + 1000000);
  assert.equal(focusRemainingMs(resumed, t0 + 1000000), 9 * 60000);
  // Expiry advances to a ready break, tally +1, never auto-starts.
  const done = advanceFocus(running, t0 + 10 * 60000);
  assert.equal(done.phase, 'break');
  assert.equal(done.endAt, null);
  assert.equal(done.completedSessions, 1);
  assert.equal(done.totalFocusMinutes, 10);
  assert.equal(focusRemainingMs(done, t0), 2 * 60000);
  // Break expiry returns to idle; reset keeps the tally.
  const brk = startBreak(done, t0);
  assert.equal(focusStatus(brk, t0).status, 'Waiting');
  assert.equal(advanceFocus(brk, t0 + 2 * 60000).phase, 'idle');
  assert.equal(resetFocus(running).phase, 'idle');
  assert.equal(resetFocus(done).completedSessions, 1);
  // Not expired yet: advance is a no-op.
  assert.equal(advanceFocus(running, t0 + 1000).phase, 'focus');
  const ui = readFileSync(new URL('../src/AstraApps.tsx', import.meta.url), 'utf8');
  assert.match(ui, /FocusApp/);
  assert.match(ui, /axlion-focus-v1/);
  assert.match(ui, /stand up, move, water/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case 'focus':/);
  const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
  assert.match(lib, /\| 'focus'/);
});

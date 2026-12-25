export function formatClockDuration(ms: number): string;
export function parseTimerInput(raw: unknown): number | null;
export function timerRemainingMs(endAt: number, now: number): number;
export function stopwatchElapsedMs(
  state: { startedAt?: number | null; accumulatedMs?: number }, now: number): number;
export function lapDeltas(laps: number[]): number[];
export const NOTES_MAX: number;
export const NOTE_BODY_MAX: number;
export interface AstraNote { id: string; body: string; updatedAt: number }
export function noteTitle(body: unknown): string;
export function sanitizeNotes(raw: unknown): AstraNote[];
export function upsertNote(notes: AstraNote[], note: AstraNote): AstraNote[];
export function deleteNote(notes: AstraNote[], id: string): AstraNote[];
export function searchNotes(notes: AstraNote[], query: unknown): AstraNote[];
export const PAINT_WIDTH: number;
export const PAINT_HEIGHT: number;
export const PAINT_STROKES_MAX: number;
export interface PaintPoint { x: number; y: number }
export interface PaintStroke { color: string; width: number; points: PaintPoint[] }
export function normalizePaintColor(raw: unknown): string;
export function normalizePaintWidth(raw: unknown): number;
export function paintPoint(
  clientX: number, clientY: number,
  rect: { left: number; top: number; width: number; height: number }): PaintPoint | null;
export function sanitizeStrokes(raw: unknown): PaintStroke[];
export function strokeLength(points: PaintPoint[]): number;
export const CALENDAR_EVENTS_MAX: number;
export const CALENDAR_TITLE_MAX: number;
export interface CalendarCell {
  key: string; year: number; month: number; day: number;
  weekday: number; inMonth: boolean; isToday: boolean;
}
export interface CalendarEvent {
  id: string; date: string; title: string; createdAt: number;
}
export function calendarDateKey(year: number, month: number, day: number): string;
export function daysInMonth(year: number, month: number): number;
export function parseCalendarDateKey(
  key: unknown): { year: number; month: number; day: number } | null;
export function isCalendarDateKey(key: unknown): boolean;
export function shiftCalendarMonth(
  year: number, month: number, delta: number): { year: number; month: number };
export function calendarMonthGrid(
  year: number, month: number, todayKey?: string | null): CalendarCell[];
export function sanitizeCalendarEvents(raw: unknown): CalendarEvent[];
export function upsertCalendarEvent(
  events: CalendarEvent[], event: CalendarEvent): CalendarEvent[];
export function deleteCalendarEvent(
  events: CalendarEvent[], id: string): CalendarEvent[];
export function calendarEventsForDay(
  events: CalendarEvent[], dateKey: string): CalendarEvent[];
export function calendarEventCounts(
  events: CalendarEvent[], year: number, month: number): Record<string, number>;
export const TASKS_MAX: number;
export const TASK_TITLE_MAX: number;
export interface AstraTask {
  id: string; title: string; done: boolean;
  createdAt: number; doneAt: number | null;
}
export function sanitizeTasks(raw: unknown): AstraTask[];
export function upsertTask(tasks: AstraTask[], task: AstraTask): AstraTask[];
export function toggleTask(
  tasks: AstraTask[], id: string, now?: number): AstraTask[];
export function deleteTask(tasks: AstraTask[], id: string): AstraTask[];
export function clearDoneTasks(tasks: AstraTask[]): AstraTask[];
export function taskSummary(tasks: AstraTask[]):
  { waiting: number; done: number; status: string };
export interface ConverterUnit { id: string; label: string; factor?: number }
export interface ConverterCategory {
  id: string; label: string; base: string; units: ConverterUnit[];
}
export const CONVERTER_CATEGORIES: ConverterCategory[];
export function converterCategory(id: string): ConverterCategory | null;
export function convertUnit(value: number, categoryId: string,
  fromId: string, toId: string): number | null;
export function formatConverted(value: number): string;
export interface ConverterState {
  category: string; from: string; to: string; value: string;
}
export function sanitizeConverterState(raw: unknown): ConverterState;

export const COLORS_MAX: number;
export interface ColorInfo {
  hex: string; r: number; g: number; b: number;
  hsl: { h: number; s: number; l: number };
  luminance: number; textOn: string;
}
export function parseHexColor(raw: unknown):
  { hex: string; r: number; g: number; b: number } | null;
export function rgbToHsl(r: number, g: number, b: number):
  { h: number; s: number; l: number } | null;
export function colorInfo(raw: unknown): ColorInfo | null;
export function sanitizeColors(raw: unknown): string[];
export function addColor(colors: string[], raw: unknown): string[];
export function removeColor(colors: string[], raw: unknown): string[];

export const FOCUS_PRESETS: number[];
export const BREAK_PRESETS: number[];
export interface FocusState {
  focusMinutes: number; breakMinutes: number;
  phase: 'idle' | 'focus' | 'break';
  endAt: number | null; pausedRemainingMs: number | null;
  completedSessions: number; totalFocusMinutes: number;
}
export const FOCUS_DEFAULT: FocusState;
export function sanitizeFocusState(raw: unknown): FocusState;
export function focusRemainingMs(state: FocusState, now: number): number;
export function focusStatus(state: FocusState, now: number): {
  phase: string; remainingMs: number; expired: boolean;
  status: string; running: boolean;
};
export function startFocus(state: FocusState, now: number): FocusState;
export function startBreak(state: FocusState, now: number): FocusState;
export function pauseFocus(state: FocusState, now: number): FocusState;
export function resumeFocus(state: FocusState, now: number): FocusState;
export function advanceFocus(state: FocusState, now: number): FocusState;
export function resetFocus(state: FocusState): FocusState;

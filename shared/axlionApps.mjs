// Axlion unified app system (Afraz 2026-12-25: sidebar features
// felt "disunified" — separate features on a sidebar). ONE registry
// drives sidebar, pinned row, search, command palette, labels and
// status language, so every feature is the same kind of app.
// n4m + chat + settings-icon minimalism preserved: registry order
// keeps core first, the rest stays behind search/palette/pins.

export const APP_STATUSES = [
  'Ready', 'Waiting', 'Working', 'Needs input', 'Needs attention', 'Done',
];
/** Map any feature's raw status words onto the one shared language. */
export function normalizeStatus(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return 'Ready';
  if (['ready', 'idle', 'configured', 'ok', 'available'].includes(s)) return 'Ready';
  if (['waiting', 'queued', 'pending', 'rate-limited'].includes(s)) return 'Waiting';
  if (['working', 'running', 'rendering', 'generating', 'loading', 'sending'].includes(s)) return 'Working';
  if (s.includes('your input') || s === 'needs input' || s === 'needs-input') return 'Needs input';
  if (['done', 'complete', 'completed', 'success'].includes(s)) return 'Done';
  return 'Needs attention'; // failed/error/missing/unavailable/unknown
}

// group: core | create | astraos (disassembled AstraOS features) | system
export const AXLION_APPS = [
  { id: 'comms', view: 'comms', label: 'COMMS', glyph: '✦', group: 'core',
    hint: 'Chat with models', keywords: 'chat comms grolo stillmin vono',
    handoffs: ['cluster', 'browser', 'files'] },
  { id: 'n4m', view: 'n4m', label: 'n4m 1.1', glyph: 'n4', group: 'core',
    hint: 'personal agent · chat + memory + approvals',
    keywords: 'n4m agent memory tools approvals personal',
    handoffs: ['comms', 'neois', 'settings'] },
  { id: 'astraos', view: 'astraos', label: 'AstraOS', glyph: '◎', group: 'core',
    hint: 'Tiny Linux desktop', keywords: 'linux os desktop tiny',
    handoffs: ['browser', 'appstore', 'files'] },
  { id: 'browser', view: 'browser', label: 'Browser', glyph: '◐', group: 'core',
    hint: 'Alta Veyra 1.0 web', keywords: 'web alta veyra links protector',
    handoffs: ['comms', 'cluster'] },
  { id: 'cluster', view: 'cluster', label: 'Ironits', glyph: '⬡', group: 'create',
    hint: 'Agents make websites & previews',
    keywords: 'ironits models vexeno team debate websites previews cluster grolo',
    handoffs: ['browser', 'maker', 'files'] },
  { id: 'neois', view: 'neois', label: 'Arkons', glyph: '⬢', group: 'create',
    hint: 'Your AI team', keywords: 'arkon arkons agents webi family computer',
    handoffs: ['n4m', 'browser', 'files'] },
  { id: 'animatus', view: 'animatus', label: 'Animatus 2.1', glyph: '▶', group: 'create',
    hint: 'Animation studio', keywords: 'animation cartoon frames grolo',
    handoffs: ['comms', 'files'] },
  { id: 'grolo-director', view: 'grolo-director', label: 'Grolo Director', glyph: '🎬', group: 'create',
    hint: 'Plan long-form Grolo stories (planning only)',
    keywords: 'grolo director long-form story clips plan continuity',
    handoffs: ['comms', 'files'] },
  { id: 'minicad', view: 'minicad', label: 'Sculptor 1.5', glyph: '◆', group: 'create',
    hint: 'Press & sculpt 3D', keywords: '3d sculptor mesh cad',
    handoffs: ['files', 'comms'] },
  { id: 'hearing', view: 'hearing', label: 'Audion 1.0', glyph: '∿', group: 'create',
    hint: 'Audio hearing', keywords: 'audion music sound listen',
    handoffs: ['comms', 'files'] },
  { id: 'maker', view: 'maker', label: 'Live Maker', glyph: '✦', group: 'create',
    hint: 'Build & ship apps', keywords: 'dextram code deploy live maker',
    handoffs: ['browser', 'cluster', 'files'] },
  { id: 'files', view: 'files', label: 'Files', glyph: '▤', group: 'system',
    hint: 'Chats, clips, apps', keywords: 'files ssd storage downloads',
    handoffs: ['comms', 'browser'] },
  { id: 'terminal', view: 'terminal', label: 'Terminal', glyph: '›_', group: 'system',
    hint: 'Terminal fixer', keywords: 'terminal shell commands',
    handoffs: ['astraos', 'selfheal'] },
  { id: 'appstore', view: 'appstore', label: 'App Store', glyph: '▦', group: 'system',
    hint: 'Install in AstraOS', keywords: 'store install apps apk',
    handoffs: ['astraos'] },
  { id: 'selfheal', view: 'selfheal', label: 'Mendex 1.0', glyph: '✚', group: 'system',
    hint: 'Self-heal inbox', keywords: 'mendex heal fix bugs',
    handoffs: ['terminal', 'settings'] },
  { id: 'calculator', view: 'calculator', label: 'Calculator', glyph: '＋', group: 'astraos',
    hint: 'AstraOS calculator', keywords: 'calculator math numbers astraos',
    handoffs: ['editor', 'comms'] },
  { id: 'editor', view: 'editor', label: 'Editor', glyph: '✎', group: 'astraos',
    hint: 'AstraOS text editor', keywords: 'editor text notes write astraos',
    handoffs: ['files', 'comms'] },
  { id: 'snake', view: 'snake', label: 'Snake', glyph: '🐍', group: 'astraos',
    hint: 'AstraOS boot Snake', keywords: 'snake game play astraos',
    handoffs: ['astraos'] },
  { id: 'clock', view: 'clock', label: 'Clock', glyph: '◷', group: 'astraos',
    hint: 'Clock, timer & stopwatch (local)',
    keywords: 'clock timer stopwatch time alarm astraos',
    handoffs: ['notes', 'astraos'] },
  { id: 'notes', view: 'notes', label: 'Notes', glyph: '✐', group: 'astraos',
    hint: 'Notes saved on this device (local)',
    keywords: 'notes note write list remember astraos',
    handoffs: ['editor', 'files'] },
  { id: 'paint', view: 'paint', label: 'Paint', glyph: '🎨', group: 'astraos',
    hint: 'Sketchpad on this device (local)',
    keywords: 'paint draw sketch doodle art astraos',
    handoffs: ['animatus', 'files'] },
  { id: 'calendar', view: 'calendar', label: 'Calendar', glyph: '📅', group: 'astraos',
    hint: 'Calendar & events on this device (local)',
    keywords: 'calendar month schedule events dates plan astraos',
    handoffs: ['clock', 'notes'] },
  { id: 'tasks', view: 'tasks', label: 'Tasks', glyph: '☑', group: 'astraos',
    hint: 'To-do list on this device (local)',
    keywords: 'tasks todo to-do list checklist done waiting astraos',
    handoffs: ['calendar', 'notes'] },
  { id: 'converter', view: 'converter', label: 'Converter', glyph: '⇄', group: 'astraos',
    hint: 'Unit converter on this device (local)',
    keywords: 'converter convert units length mass temperature volume data speed astraos',
    handoffs: ['calculator', 'notes'] },
  { id: 'colors', view: 'colors', label: 'Colors', glyph: '◑', group: 'astraos',
    hint: 'Color picker & palette on this device (local)',
    keywords: 'colors color picker palette hex rgb hsl paint astraos',
    handoffs: ['paint', 'animatus'] },
  { id: 'focus', view: 'focus', label: 'Focus', glyph: '◉', group: 'astraos',
    hint: 'Short focus sessions & movement breaks (local)',
    keywords: 'focus pomodoro session break timer study memorize chunks astraos',
    handoffs: ['clock', 'tasks'] },
  { id: 'settings', view: 'settings', label: 'Settings', glyph: '⚙', group: 'system',
    hint: 'Profile & connections', keywords: 'settings profile keys mcp sync',
    handoffs: ['n4m'] },
];

const BY_VIEW = new Map(AXLION_APPS.map((a) => [a.view, a]));
export function axlionApp(view) { return BY_VIEW.get(view) ?? null; }
export function appLabel(view) {
  if (view === 'linux') return 'AstraOS'; // legacy alias, one app
  return axlionApp(view)?.label ?? view;
}
/** Sidebar list: every app except COMMS (chat is the home surface). */
export function sidebarApps() {
  return AXLION_APPS.filter((a) => a.view !== 'comms');
}
export function searchApps(query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return sidebarApps();
  return sidebarApps().filter((a) =>
    a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    || a.keywords.includes(q) || a.group.includes(q));
}
/** Cross-feature handoffs that actually exist in the registry. */
export function handoffsFor(view) {
  return (axlionApp(view)?.handoffs ?? [])
    .map((v) => axlionApp(v)).filter(Boolean);
}

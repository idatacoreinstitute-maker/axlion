// Each Arkon's own PERSONAL HEADLESS virtual machine (Afraz
// 2026-12-14: "give it its own personal virtual machine so it
// has enough hardware for stuff", then: low-rank CPU, 4GB RAM,
// NO graphics not even integrated, display invisible, personal
// to itself only; earlier: "Make neoi computer headless so it's
// not bombarded with a TON of images and pixel data").
//
// Architecture: every Arkon owns a separate v86 emulator instance
// (src/neoiVm.ts), powered on demand, ONE Arkon VM at a time
// (browser RAM honesty). Guest is the light Buildroot Linux ISO
// (5.7MB, BusyBox, measured login prompt ~9.2s headless local at
// 512MB) — not the Alpine Xfce snapshot (fixed 1GB state, GUI
// waste for an invisible display). No screen_container is ever
// attached: display invisible, no VGA canvas, no screenshots, no
// pixel frames reach the Arkon model or this UI. v86 still needs
// a VGA memory floor (0 hangs after shell, measured); 1MB is
// allocated and never rendered. Keyboard/mouse/speaker disabled.
// State snapshot per Arkon in IndexedDB (versioned, RAM-keyed).
//
// 4GB honesty: profile requests 4096MB, but a 32-bit guest +
// wasm32 emulator in a browser tab may not allocate it (tab
// limits, phone RAM). Default is device-aware (laptop 4GB,
// phone/low-memory lower, labelled); allocation/boot failure
// falls back down the RAM ladder with a visible warning, never
// a silent claim of 4GB. Guest-visible RAM is shown via free.
//
// Safety: NOTHING auto-runs. Every command — typed by Afraz,
// requested by an Arkon in a team run, file sync, headless check —
// lands as pending-approval. Afraz taps Approve/Reject per
// command. Approved commands run via the Arkon VM serial when it
// is powered on, or stay approved-queued (honest status) until
// it is. Destructive / secret / network-exfil commands are hard
// blocked on top of the terminal-fixer blocklist.
import { blockedFixerCommand } from './terminalFixer.ts';
import type { LinuxNetMode } from './linux.ts';

export const NEOI_COMPUTER_RUNTIME = 'personal-vm' as const;
export const NEOI_COMPUTER_DISPLAY = 'headless' as const;
export const NEOI_VM_GUEST_LABEL = 'Buildroot Linux (32-bit, BusyBox, terminal-only)';
export const NEOI_VM_CPU_LABEL = 'Low-rank x86 CPU (v86 JIT, 1 vCPU)';
export const NEOI_VM_RAM_REQUESTED_MB = 4096;
export const NEOI_VM_RAM_OPTIONS_MB = [256, 512, 1024, 4096] as const;
export type NeoiVmRamMb = (typeof NEOI_VM_RAM_OPTIONS_MB)[number];
/** v86 VGA memory floor; no display is attached or rendered. */
export const NEOI_VM_VGA_MEMORY_MB = 1;
export const NEOI_VM_SNAPSHOT_VERSION = 'buildroot-v1';
export const NEOI_COMPUTER_NOTE =
  'Personal Arkon VM: each Arkon has its own headless virtual machine ' +
  '(low-rank x86 CPU, 4GB RAM profile, no graphics, display invisible) ' +
  'with its own home, files, command queue, and saved state on this ' +
  'device. Only one Arkon VM is powered at a time. No screen, ' +
  'screenshots, or pixel data: the Arkon sees capped text state only. ' +
  '4GB may exceed browser tab limits, especially on phones — if the ' +
  'browser cannot allocate it, the VM falls back to less RAM with a ' +
  'warning and shows the real guest RAM. Nothing runs without your ' +
  'approval per command.';

/** Device-aware default RAM: 4GB laptop, lower on phone/low RAM. */
export function defaultNeoiVmRamMb(input: {
  deviceMemoryGb?: number;
  mobile?: boolean;
} = {}): NeoiVmRamMb {
  if (input.mobile) return 512;
  const mem = input.deviceMemoryGb;
  if (typeof mem === 'number' && mem > 0) {
    if (mem >= 8) return 4096;
    if (mem >= 4) return 1024;
    return 512;
  }
  return 4096;
}

export function isNeoiVmRamMb(value: unknown): value is NeoiVmRamMb {
  return (NEOI_VM_RAM_OPTIONS_MB as readonly number[]).includes(value as number);
}

/** RAM fallback ladder below a failed allocation, largest first. */
export function neoiVmRamFallbacks(ramMb: NeoiVmRamMb): NeoiVmRamMb[] {
  return NEOI_VM_RAM_OPTIONS_MB.filter((r) => r < ramMb).slice().reverse();
}

export type NeoiVmPowerState = 'off' | 'booting' | 'running' | 'stopping' | 'error';
export const NEOI_VM_POWER_TRANSITIONS: Record<NeoiVmPowerState, NeoiVmPowerState[]> = {
  off: ['booting'],
  booting: ['running', 'error', 'stopping'],
  running: ['stopping', 'error'],
  stopping: ['off', 'error'],
  error: ['booting', 'off'],
};
export function canTransitionNeoiVm(
  from: NeoiVmPowerState,
  to: NeoiVmPowerState,
): boolean {
  return NEOI_VM_POWER_TRANSITIONS[from].includes(to);
}

/** One-active rule: only one Arkon VM powered at a time. */
export function neoiVmPowerOnDecision(
  activeNeoiId: string | null,
  neoiId: string,
): { ok: true } | { ok: false; error: string } {
  if (!activeNeoiId || activeNeoiId === neoiId) return { ok: true };
  return {
    ok: false,
    error:
      'Another Arkon VM is already powered on. Only one Arkon VM runs ' +
      'at a time (browser RAM) — power it off first.',
  };
}

/** Per-Arkon snapshot key: owner + Arkon + RAM + guest version. */
export function neoiVmSnapshotKey(
  ownerId: string,
  neoiId: string,
  ramMb: NeoiVmRamMb,
): string {
  const slug = (s: string) =>
    String(s ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 64) || 'x';
  return `neoi-vm:${slug(ownerId)}:${slug(neoiId)}:${ramMb}mb@${NEOI_VM_SNAPSHOT_VERSION}`;
}

export interface NeoiVmProfile {
  ramMb: NeoiVmRamMb;
  netMode: LinuxNetMode;
}
export const MAX_COMPUTER_QUEUE = 30;
export const MAX_COMPUTER_FILES = 40;
export const MAX_COMPUTER_FILE_CHARS = 8000;
export const MAX_COMPUTER_LOG = 60;
export const MAX_COMPUTER_OUTPUT_CHARS = 6000;
/** Headless context payload caps (chars). Total stays small. */
export const MAX_HEADLESS_TERMINAL_CHARS = 4000;
export const MAX_HEADLESS_PROCESS_CHARS = 2000;
export const MAX_HEADLESS_RESULT_CHARS = 2000;
export const MAX_HEADLESS_CONTEXT_CHARS = 12000;
export const HEADLESS_TRUNCATION_MARKER = '[truncated: headless text cap]';


const IMAGE_PAYLOAD_RE =
  /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+/gi;
const LONG_BASE64_RE = /\b[a-z0-9+/]{200,}={0,2}\b/gi;
const ANSI_RE = /\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g;

/**
 * Strip anything pixel-shaped from text bound for an Arkon:
 * data:image URIs, long base64 blobs, ANSI escapes, NULs.
 * Replaced with an explicit marker, never silently kept.
 */
export function sanitizeHeadlessText(raw: string): string {
  return String(raw ?? '')
    .replace(IMAGE_PAYLOAD_RE, '[image removed: headless]')
    .replace(LONG_BASE64_RE, '[base64 blob removed: headless]')
    .replace(ANSI_RE, '')
    .replace(/\0/g, '');
}

/** Cap text to maxChars, keeping the tail, with a marker. */
export function capHeadlessText(raw: string, maxChars: number): string {
  const clean = sanitizeHeadlessText(raw);
  if (clean.length <= maxChars) return clean;
  return `${HEADLESS_TRUNCATION_MARKER}\n${clean.slice(-maxChars)}`;
}

/** Guard: true if text carries screenshot/pixel payloads. */
export function containsPixelData(raw: string): boolean {
  const text = String(raw ?? '');
  return (
    /data:image\//i.test(text) ||
    /\b[a-z0-9+/]{200,}={0,2}\b/i.test(text) ||
    /"(screenshot|pixels|frame|imageData|vga)"\s*:/i.test(text)
  );
}

export interface NeoiHeadlessContext {
  display: typeof NEOI_COMPUTER_DISPLAY;
  vm: { guest: string; cpu: string; ramMb: NeoiVmRamMb; graphics: 'none' };
  home: string;
  terminalTail: string;
  files: { path: string; chars: number }[];
  processes: string;
  results: {
    command: string;
    status: NeoiCommandStatus;
    output: string;
  }[];
  queued: number;
}

/**
 * The ONLY state an Arkon model receives about its computer:
 * structured, capped, text-only JSON. No canvas, screenshot,
 * or pixel fields exist in this shape by construction.
 */
export function buildNeoiHeadlessContext(
  computer: NeoiComputer,
  input: { terminalTail?: string; processes?: string } = {},
): NeoiHeadlessContext {
  const results = computer.queue
    .filter((r) => r.status === 'done' || r.status === 'error')
    .slice(-5)
    .map((r) => ({
      command: r.command.slice(0, 300),
      status: r.status,
      output: capHeadlessText(r.output ?? r.error ?? '', MAX_HEADLESS_RESULT_CHARS),
    }));
  const ctx: NeoiHeadlessContext = {
    display: NEOI_COMPUTER_DISPLAY,
    vm: {
      guest: NEOI_VM_GUEST_LABEL,
      cpu: NEOI_VM_CPU_LABEL,
      ramMb: computer.vm.ramMb,
      graphics: 'none',
    },
    home: computer.home,
    terminalTail: capHeadlessText(input.terminalTail ?? '', MAX_HEADLESS_TERMINAL_CHARS),
    files: computer.files.map((f) => ({ path: f.path, chars: f.content.length })),
    processes: capHeadlessText(input.processes ?? '', MAX_HEADLESS_PROCESS_CHARS),
    results,
    queued: computer.queue.filter(
      (r) => r.status === 'pending-approval' || r.status === 'approved-queued',
    ).length,
  };
  // Final belt: serialized payload must fit the total cap.
  if (JSON.stringify(ctx).length > MAX_HEADLESS_CONTEXT_CHARS) {
    ctx.terminalTail = capHeadlessText(ctx.terminalTail, 1000);
    ctx.processes = capHeadlessText(ctx.processes, 500);
    for (const r of ctx.results) r.output = capHeadlessText(r.output, 500);
  }
  return ctx;
}

/** Same hosts as the netproxy allowlist (netlify/functions/netproxy.mjs). */
export const NEOI_FETCH_ALLOWED_HOSTS = [
  'cdn.alpinelinux.org',
  'dl-cdn.alpinelinux.org',
  'mirrors.alpinelinux.org',
  'example.org',
  'example.com',
  'neverssl.com',
] as const;

export type NeoiCommandStatus =
  | 'pending-approval'
  | 'approved-queued'
  | 'sent'
  | 'done'
  | 'rejected'
  | 'blocked'
  | 'error';

export type NeoiCommandSource = 'afraz' | 'neoi' | 'ai-tool' | 'file-sync' | 'launch';

export interface NeoiCommandRequest {
  id: string;
  neoiId: string;
  command: string;
  reason: string;
  source: NeoiCommandSource;
  status: NeoiCommandStatus;
  createdAt: number;
  output?: string;
  error?: string;
}

export interface NeoiComputerFile {
  path: string;
  content: string;
  updatedAt: number;
}

export interface NeoiComputerLogEntry {
  at: number;
  text: string;
}

export interface NeoiComputer {
  neoiId: string;
  ownerId: string;
  runtime: typeof NEOI_COMPUTER_RUNTIME;
  display: typeof NEOI_COMPUTER_DISPLAY;
  instanceId: string;
  vm: NeoiVmProfile;
  home: string;
  files: NeoiComputerFile[];
  queue: NeoiCommandRequest[];
  log: NeoiComputerLogEntry[];
}

/** Per-Arkon home inside the guest. Id is sanitized, never raw. */
export function neoiHomeDir(neoiId: string): string {
  const slug = String(neoiId ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'neoi';
  return `/home/axlion/neois/${slug}`;
}

export function createNeoiComputer(
  neoiId: string,
  ownerId: string,
  profile: Partial<NeoiVmProfile> = {},
): NeoiComputer {
  return {
    neoiId,
    ownerId,
    runtime: NEOI_COMPUTER_RUNTIME,
    display: NEOI_COMPUTER_DISPLAY,
    instanceId: `personal-vm:${neoiHomeDir(neoiId)}`,
    vm: {
      ramMb: isNeoiVmRamMb(profile.ramMb) ? profile.ramMb : NEOI_VM_RAM_REQUESTED_MB,
      netMode: profile.netMode ?? 'off',
    },
    home: neoiHomeDir(neoiId),
    files: [],
    queue: [],
    log: [],
  };
}

/** Workspace-relative file path: no absolute, no traversal, no NUL. */
export function validateWorkspacePath(
  raw: string,
): { path: string } | { error: string } {
  const path = String(raw ?? '').trim().replace(/\\/g, '/');
  if (!path) return { error: 'File path is empty.' };
  if (path.length > 120) return { error: 'File path is too long (120 chars max).' };
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) {
    return { error: 'File path must be inside the Arkon workspace (relative, not absolute).' };
  }
  if (path.split('/').some((seg) => seg === '..' || seg === '' || seg === '.')) {
    return { error: 'File path cannot contain .., . or empty segments.' };
  }
  if (!/^[A-Za-z0-9._\-/]+$/.test(path)) {
    return { error: 'File path may use letters, numbers, dot, dash, underscore and / only.' };
  }
  return { path };
}

const EXTRA_BLOCKED: Array<[RegExp, string]> = [
  [/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/i, 'recursive force delete'],
  [/\b(sudo|doas|su)\b/i, 'privilege escalation'],
  [/\b(nc|ncat|socat|ssh|scp|sftp|ftp|telnet|rsync)\b/i, 'network shell/transfer tool'],
  [/\b(env|printenv|set)\s*($|[|;>])/i, 'environment dump (secrets)'],
  [/\b(cat|less|more|head|tail)\b[^|;]*(\.env|\.ssh|id_rsa|id_ed25519|\/etc\/shadow|credentials)/i, 'secret file read'],
  [/\b(mount|umount|insmod|modprobe|killall|pkill)\b/i, 'system control'],
  [/\b(chown|chmod\s+(-R\s+)?[0-7]*7[0-7]*\s+\/)/i, 'ownership/permission change on system path'],
  [/\b(python3?|node|perl|ruby)\b[^|;]*(-c|-e)\b[^|;]*(socket|urllib|requests|fetch|http)/i, 'scripted network access'],
  [/(^|[\s;|&])\.\.(\/|\s|$)/, 'path traversal outside workspace'],
];

/**
 * Hard blocklist: terminal-fixer rules + Arkon-computer rules.
 * Network fetch (curl/wget) only to netproxy-allowlist hosts
 * over http; apk is allowed (approval-gated, repos are the
 * Alpine CDNs). Writes via redirect/tee must stay in home.
 */
export function blockedNeoiCommand(command: string, home: string): string | null {
  const fixer = blockedFixerCommand(command);
  if (fixer) return fixer;
  const c = command.trim();
  for (const [re, why] of EXTRA_BLOCKED) if (re.test(c)) return why;
  // Personal VM: absolute cd only inside this Arkon's own home;
  // any reference to another Arkon's home is blocked.
  for (const m of c.matchAll(/\bcd\s+(\/[^\s;|&]+|~|\$HOME)/gi)) {
    const target = m[1].replace(/^['"]|['"]$/g, '');
    if (target !== home && !target.startsWith(`${home}/`)) {
      return 'cd outside the Arkon workspace';
    }
  }
  for (const m of c.matchAll(/\/home\/axlion\/neois\/([a-z0-9_-]+)/gi)) {
    if (`/home/axlion/neois/${m[1].toLowerCase()}` !== home) {
      return 'another Arkon\'s home (personal VM is private to its Arkon)';
    }
  }
  // curl/wget: every URL must be http + allowlisted host.
  if (/\b(curl|wget)\b/i.test(c)) {
    const urls = c.match(/https?:\/\/[^\s'"]+/gi) ?? [];
    if (!urls.length) return 'network fetch without an allowlisted URL';
    for (const raw of urls) {
      let url: URL;
      try { url = new URL(raw); } catch { return 'network fetch with an unparseable URL'; }
      if (url.protocol !== 'http:') return 'network fetch is http + allowlist only (netproxy route)';
      if (!(NEOI_FETCH_ALLOWED_HOSTS as readonly string[]).includes(url.hostname.toLowerCase())) {
        return `network fetch host "${url.hostname}" is not on the allowlist`;
      }
    }
    if (/\s(-d|--data|--upload-file|-T|-F|--form)\b/i.test(c)) {
      return 'network upload/exfiltration';
    }
  }
  // Redirect / tee writes must stay inside this Arkon's home.
  const writes = [
    ...c.matchAll(/>>?\s*(\/[^\s;|&]+)/g),
    ...c.matchAll(/\btee\s+(?:-a\s+)?(\/[^\s;|&]+)/g),
  ];
  for (const m of writes) {
    const target = m[1].replace(/^['"]|['"]$/g, '');
    if (target !== '/dev/null' && !target.startsWith(`${home}/`) && target !== home) {
      return `write outside the Arkon workspace (${target})`;
    }
  }
  return null;
}

let seq = 0;
export function newCommandId(now = Date.now()): string {
  seq += 1;
  return `cmd-${now.toString(36)}-${seq.toString(36)}`;
}

/**
 * Enqueue a request. Blocked commands are recorded as blocked
 * (visible, never runnable); clean ones wait for Afraz approval.
 * Returns the updated computer (pure; caller persists).
 */
export function enqueueNeoiCommand(
  computer: NeoiComputer,
  input: { command: string; reason?: string; source: NeoiCommandSource; id?: string; now?: number },
): { computer: NeoiComputer; request: NeoiCommandRequest } {
  const now = input.now ?? Date.now();
  const command = String(input.command ?? '').trim().slice(0, 2000);
  const blocked = blockedNeoiCommand(command, computer.home);
  const request: NeoiCommandRequest = {
    id: input.id ?? newCommandId(now),
    neoiId: computer.neoiId,
    command,
    reason: String(input.reason ?? '').slice(0, 300),
    source: input.source,
    status: blocked ? 'blocked' : 'pending-approval',
    createdAt: now,
    ...(blocked ? { error: `Blocked: ${blocked}. This command will not run.` } : {}),
  };
  const queue = [...computer.queue, request].slice(-MAX_COMPUTER_QUEUE);
  const log = [
    ...computer.log,
    {
      at: now,
      text: blocked
        ? `Blocked (${blocked}): ${command}`
        : `Queued for approval (${input.source}): ${command}`,
    },
  ].slice(-MAX_COMPUTER_LOG);
  return { computer: { ...computer, queue, log }, request };
}

function transition(
  computer: NeoiComputer,
  id: string,
  from: NeoiCommandStatus[],
  patch: Partial<NeoiCommandRequest>,
  logText?: string,
  now = Date.now(),
): NeoiComputer {
  let changed = false;
  const queue = computer.queue.map((r) => {
    if (r.id !== id || !from.includes(r.status)) return r;
    changed = true;
    return { ...r, ...patch };
  });
  if (!changed) return computer;
  return {
    ...computer,
    queue,
    log: logText
      ? [...computer.log, { at: now, text: logText }].slice(-MAX_COMPUTER_LOG)
      : computer.log,
  };
}

/** Afraz approves: pending -> approved-queued (runs when guest is up). */
export function approveNeoiCommand(computer: NeoiComputer, id: string): NeoiComputer {
  const req = computer.queue.find((r) => r.id === id);
  return transition(computer, id, ['pending-approval'],
    { status: 'approved-queued' },
    req ? `Approved: ${req.command}` : undefined);
}

export function rejectNeoiCommand(computer: NeoiComputer, id: string): NeoiComputer {
  const req = computer.queue.find((r) => r.id === id);
  return transition(computer, id, ['pending-approval', 'approved-queued'],
    { status: 'rejected' },
    req ? `Rejected: ${req.command}` : undefined);
}

export function markNeoiCommandSent(computer: NeoiComputer, id: string): NeoiComputer {
  return transition(computer, id, ['approved-queued'], { status: 'sent' });
}

export function completeNeoiCommand(
  computer: NeoiComputer,
  id: string,
  output: string,
  ok = true,
): NeoiComputer {
  const req = computer.queue.find((r) => r.id === id);
  return transition(computer, id, ['sent', 'approved-queued'],
    {
      status: ok ? 'done' : 'error',
      output: capHeadlessText(String(output ?? ''), MAX_COMPUTER_OUTPUT_CHARS),
    },
    req ? `${ok ? 'Done' : 'Error'}: ${req.command}` : undefined);
}

/** Next approved command waiting for the guest, oldest first. */
export function nextApprovedCommand(
  computer: NeoiComputer,
): NeoiCommandRequest | null {
  return computer.queue.find((r) => r.status === 'approved-queued') ?? null;
}

export function computerStatus(
  computer: NeoiComputer,
  vmOnline: boolean,
): 'online' | 'queued-offline' | 'offline' {
  if (vmOnline) return 'online';
  return computer.queue.some(
    (r) => r.status === 'approved-queued' || r.status === 'pending-approval',
  )
    ? 'queued-offline'
    : 'offline';
}

/**
 * Wrap an approved command for guest serial: cwd pinned to the
 * Arkon home, start/end markers so output can be captured back
 * to this Arkon (and only this Arkon) from the shared serial log.
 */
export function wrapGuestCommand(computer: NeoiComputer, request: NeoiCommandRequest): string {
  const marker = request.id.replace(/[^A-Za-z0-9_-]/g, '');
  return (
    `mkdir -p '${computer.home}' && cd '${computer.home}' && ` +
    `echo __NEOI_START_${marker}__ && { ${request.command}; }; ` +
    `echo __NEOI_DONE_${marker}__:$?`
  );
}

/** Extract this command's output from accumulated serial text. */
export function extractCommandOutput(
  serialText: string,
  requestId: string,
): { done: boolean; ok: boolean; output: string } {
  const marker = requestId.replace(/[^A-Za-z0-9_-]/g, '');
  const startTag = `__NEOI_START_${marker}__`;
  const doneRe = new RegExp(`__NEOI_DONE_${marker}__:(\\d+)`);
  const start = serialText.lastIndexOf(startTag);
  if (start < 0) return { done: false, ok: false, output: '' };
  const rest = serialText.slice(start + startTag.length);
  const m = rest.match(doneRe);
  if (!m || m.index === undefined) return { done: false, ok: false, output: '' };
  return {
    done: true,
    ok: m[1] === '0',
    output: rest.slice(0, m.index).replace(/^\r?\n/, '').trimEnd(),
  };
}

/** Guest command that writes a mirrored file into the workspace. */
export function fileSyncCommand(
  computer: NeoiComputer,
  file: NeoiComputerFile,
): { command: string } | { error: string } {
  const checked = validateWorkspacePath(file.path);
  if ('error' in checked) return checked;
  if (file.content.length > MAX_COMPUTER_FILE_CHARS) {
    return { error: `File is too large to sync (${MAX_COMPUTER_FILE_CHARS} chars max).` };
  }
  const bytes = new TextEncoder().encode(file.content);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const b64 = btoa(binary);
  const dir = checked.path.includes('/')
    ? `${computer.home}/${checked.path.slice(0, checked.path.lastIndexOf('/'))}`
    : computer.home;
  return {
    command:
      `mkdir -p '${dir}' && printf '%s' '${b64}' | base64 -d > ` +
      `'${computer.home}/${checked.path}' && echo synced ${checked.path}`,
  };
}

export function upsertComputerFile(
  computer: NeoiComputer,
  path: string,
  content: string,
  now = Date.now(),
): { computer: NeoiComputer } | { error: string } {
  const checked = validateWorkspacePath(path);
  if ('error' in checked) return checked;
  if (content.length > MAX_COMPUTER_FILE_CHARS) {
    return { error: `File is too large (${MAX_COMPUTER_FILE_CHARS} chars max).` };
  }
  const files = [
    ...computer.files.filter((f) => f.path !== checked.path),
    { path: checked.path, content, updatedAt: now },
  ].slice(-MAX_COMPUTER_FILES);
  return { computer: { ...computer, files } };
}

/**
 * Headless quick commands (text only). GUI app launches were
 * removed: a headless Arkon never opens windows or receives
 * pixels; it inspects state as text instead.
 */
export const NEOI_HEADLESS_TOOLS: Record<string, { label: string; command: string }> = {
  files: { label: 'List files', command: 'ls -la' },
  processes: { label: 'Processes', command: 'ps aux | head -30' },
  disk: { label: 'Disk', command: 'df -h .' },
  whereami: { label: 'Where am I', command: 'pwd && whoami && uname -a' },
};

/** Back-compat name; values are headless text commands now. */
export const NEOI_LAUNCH_APPS = NEOI_HEADLESS_TOOLS;

export function launchAppRequest(
  computer: NeoiComputer,
  app: string,
): { computer: NeoiComputer; request: NeoiCommandRequest } | { error: string } {
  const entry = NEOI_HEADLESS_TOOLS[app];
  if (!entry) return { error: `Unknown headless tool "${app}". Allowed: ${Object.keys(NEOI_HEADLESS_TOOLS).join(', ')}.` };
  return enqueueNeoiCommand(computer, {
    command: entry.command,
    reason: `Headless check: ${entry.label}`,
    source: 'launch',
  });
}

/**
 * Computer requests an Arkon makes in its team-run output:
 * ```neoi-computer {"command":"ls","reason":"..."}``` blocks or
 * `COMPUTER: <command>` lines. Capped; each still needs approval.
 */
export function extractComputerRequests(
  text: string,
): { command: string; reason: string }[] {
  const out: { command: string; reason: string }[] = [];
  const raw = String(text ?? '');
  for (const m of raw.matchAll(/```neoi-computer\s*([\s\S]*?)```/g)) {
    try {
      const o = JSON.parse(m[1].trim()) as { command?: unknown; reason?: unknown };
      if (o.command) {
        out.push({
          command: String(o.command).trim().slice(0, 2000),
          reason: String(o.reason ?? '').slice(0, 300),
        });
      }
    } catch { /* unparseable request block: ignored, never run */ }
  }
  for (const m of raw.matchAll(/^COMPUTER:\s*(.+)$/gm)) {
    out.push({ command: m[1].trim().slice(0, 2000), reason: 'Requested in team run' });
  }
  return out.slice(0, 3);
}

/** Prompt lines teaching a computer-capable Arkon the request format. */
export function neoiComputerPromptLines(neoiName: string, home: string): string {
  return [
    `You (${neoiName}) have your own PERSONAL HEADLESS virtual machine at ${home} ` +
      '(low-rank CPU, 4GB RAM profile, no graphics, display invisible, private to you). ' +
      'It is text/serial only: no screen, screenshots, or pixel data will ever be sent to you; ' +
      'you see capped text state (terminal tail, file list, processes, command results). ' +
      'Only one Arkon VM is powered at a time; yours may be off until Afraz powers it on.',
    'To request a terminal command there, end your reply with exactly one block: ' +
      '```neoi-computer {"command":"<one shell command>","reason":"<why>"}```',
    'Afraz must approve it before anything runs; never claim it ran or invent its output. ' +
      'Stay inside your workspace, no destructive commands, no secrets, no network except allowlisted http fetch.',
  ].join('\n');
}

/**
 * Parse stored computers with isolation: only this owner's
 * records, only for known Arkon ids, home recomputed from the id
 * (stored home is never trusted), caps re-applied.
 */
export function parseNeoiComputers(
  raw: unknown,
  ownerId: string,
  neoiIds: string[],
): Record<string, NeoiComputer> {
  const out: Record<string, NeoiComputer> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!neoiIds.includes(key) || !value || typeof value !== 'object') continue;
    const v = value as Partial<NeoiComputer>;
    if (v.ownerId !== ownerId || v.neoiId !== key) continue;
    const base = createNeoiComputer(key, ownerId);
    const files = (Array.isArray(v.files) ? v.files : [])
      .filter((f): f is NeoiComputerFile =>
        Boolean(f) && typeof f.path === 'string' &&
        !('error' in validateWorkspacePath(f.path)) &&
        typeof f.content === 'string')
      .map((f) => ({
        path: f.path,
        content: f.content.slice(0, MAX_COMPUTER_FILE_CHARS),
        updatedAt: Number(f.updatedAt) || 0,
      }))
      .slice(-MAX_COMPUTER_FILES);
    const queue = (Array.isArray(v.queue) ? v.queue : [])
      .filter((r): r is NeoiCommandRequest =>
        Boolean(r) && typeof r.id === 'string' && typeof r.command === 'string' &&
        r.neoiId === key)
      .map((r) => ({
        ...r,
        // A command left 'sent' across reloads never reports back;
        // honest error instead of pretending it is still running.
        ...(r.status === 'sent'
          ? { status: 'error' as NeoiCommandStatus, error: 'Arkon VM session ended before output returned.' }
          : {}),
      }))
      .slice(-MAX_COMPUTER_QUEUE);
    // Migrate shared-workspace records to personal VM: keep
    // files/queue/log, take stored VM profile only if valid.
    const storedVm = (v as { vm?: Partial<NeoiVmProfile> }).vm;
    out[key] = {
      ...base,
      vm: {
        ramMb: isNeoiVmRamMb(storedVm?.ramMb) ? storedVm.ramMb : base.vm.ramMb,
        netMode: (['relay', 'fetch', 'off'] as LinuxNetMode[]).includes(
          storedVm?.netMode as LinuxNetMode,
        )
          ? (storedVm!.netMode as LinuxNetMode)
          : 'off',
      },
      files,
      queue,
      log: (Array.isArray(v.log) ? v.log : [])
        .filter((e) => Boolean(e) && typeof e.text === 'string')
        .slice(-MAX_COMPUTER_LOG),
    };
  }
  return out;
}

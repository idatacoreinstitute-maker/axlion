// Axlion shared types + constants. No secrets ever live in the browser;
// every Groq / ElevenLabs / Kaggle call goes through a Netlify Function.

export const GROQ_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
] as const;
export type GroqModel = (typeof GROQ_MODELS)[number];

export const GROLO_MAX_DURATION_SECONDS = 20;
export const GROLO_LENGTHS = [5, 10, 15, 20] as const;
export const GROLO_OVER_LIMIT_MESSAGE =
  'Grolo clips are limited to 20 seconds for now.';

export type View =
  | 'comms'
  | 'cluster'
  | 'browser'
  | 'maker'
  | 'files'
  | 'terminal'
  | 'settings';

export interface DisplayMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
}

export interface ApiMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface Chat {
  id: string;
  title: string;
  createdAt: number;
  messages: DisplayMessage[];
  api: ApiMessage[];
}

export type FileKind = 'app' | 'model3d' | 'video' | 'text';

export interface AxlionFile {
  id: string;
  name: string;
  kind: FileKind;
  content: string;
  createdAt: number;
  /** Playable URL for finished Grolo clips. */
  videoUrl?: string;
  /** For model3d files: the extruded polygon. */
  points?: [number, number][];
  depth?: number;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface GroloJob {
  id: string;
  prompt: string;
  durationSeconds: number;
  steps: number;
  dialogue: string;
  status: JobStatus;
  createdAt: number;
  /** Exact error from the backend, shown on the job. Never hidden. */
  error?: string;
  /** Real backend job ID, only when the backend actually issued one. */
  backendJobId?: string;
  videoUrl?: string;
}

export interface Preferences {
  model: GroqModel;
  spokenReplies: boolean;
}

export interface SecretStatus {
  GROQ_API_KEY: boolean;
  ELEVENLABS_API_KEY: boolean;
  KAGGLE_API_TOKEN: boolean;
  KAGGLE_USERNAME: boolean;
  KAGGLE_KEY: boolean;
  ADDY_API_KEY?: boolean;
  kaggleReady: boolean;
}

export interface StatusResponse {
  app: string;
  secrets: SecretStatus;
  groqModels: string[];
  grolo: {
    notebook: string;
    maxDurationSeconds: number;
    kaggleSubmissionWired: boolean;
  };
}

/**
 * Accountless headless browser engine result. The AI drives headless
 * Chromium server-side; the screenshot is "the head" Afraz sees and can
 * click. Fresh clean profile every action — no account session, no
 * cookies stored. Page content is untrusted reference data.
 */
export const BROWSER_VIEWPORT = { width: 1280, height: 800 } as const;

export interface BrowseResponse {
  ok: boolean;
  url: string;
  title: string;
  screenshotBase64: string;
  screenshotContentType: string;
  text: string;
  links: { text: string; href: string }[];
  scrollY: number;
  viewport: { width: number; height: number };
}

export interface BrowseRequest {
  url: string;
  action?: 'goto' | 'click' | 'type' | 'scroll' | 'key';
  selector?: string;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  submit?: boolean;
  scrollY?: number;
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

const PREFIX = 'axlion.';

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage full/blocked: the app keeps working in-memory.
  }
}

export const BACKEND_UNREACHABLE_MESSAGE =
  'Could not reach the Axlion backend functions (/api/*). ' +
  'If you are running plain `npm run dev`, the functions are not served — ' +
  'run `netlify dev` / `vercel dev` instead, or use the deployed site. ' +
  'The server needs these secret names set in the host environment: GROQ_API_KEY, ' +
  'ELEVENLABS_API_KEY, KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY). ' +
  'No reply was faked.';

/** Fired when the stored security code stops working: App shows the lock screen. */
export const LOCK_EVENT = 'axlion:lock';

export function getStoredAccessCode(): string {
  return load<string>('accessCode', '');
}

export function clearAccessCode(): void {
  try {
    localStorage.removeItem(PREFIX + 'accessCode');
  } catch {
    // ignore
  }
}

export interface VerifyResult {
  ok: boolean;
  codeConfigured: boolean;
  error?: string;
}

/**
 * Check a security code against the server. Stores it in this browser
 * only after the server says ok. Wrong code / not-configured / unreachable
 * all return ok:false with an exact error — Axlion stays locked.
 */
export async function verifyAccessCode(code: string): Promise<VerifyResult> {
  let res: Response;
  let data: VerifyResult;
  try {
    res = await fetch('/api/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    data = (await res.json()) as VerifyResult;
  } catch {
    return { ok: false, codeConfigured: true, error: BACKEND_UNREACHABLE_MESSAGE };
  }
  if (res.ok && data.ok) {
    save('accessCode', code);
    return { ok: true, codeConfigured: true };
  }
  return {
    ok: false,
    codeConfigured: data.codeConfigured !== false,
    error: data.error || 'Wrong security code.',
  };
}

/** POST/GET a backend function (/api/* on Vercel or Netlify) and return parsed JSON, or throw an exact error. */
export async function callFunction<T>(
  name: string,
  options: { method?: string; body?: unknown; query?: string } = {},
): Promise<T> {
  const attempt = async (): Promise<{ res: Response; data: unknown }> => {
    let res: Response;
    try {
      const code = load<string>('accessCode', '');
      res = await fetch(`/api/${name}${options.query ?? ''}`, {
        method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
        headers: {
          ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(code ? { 'x-axlion-access-code': code } : {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      throw new Error(BACKEND_UNREACHABLE_MESSAGE);
    }
    const text = await res.text();
    try {
      return { res, data: JSON.parse(text) };
    } catch {
      // e.g. Vite dev server returning index.html for the function path.
      throw new Error(BACKEND_UNREACHABLE_MESSAGE);
    }
  };
  const { res, data } = await attempt();
  if (
    (res.status === 401 || res.status === 503) &&
    (data as { codeRequired?: boolean })?.codeRequired
  ) {
    // Stored code no longer works (or server code not set): clear it and
    // send the app back to the lock screen. No window.prompt anymore.
    clearAccessCode();
    window.dispatchEvent(new CustomEvent(LOCK_EVENT));
  }
  if (!res.ok) {
    const message =
      (data as { error?: string })?.error ||
      `Backend function ${name} failed with status ${res.status}.`;
    throw new Error(message);
  }
  return data as T;
}

/**
 * Isometric extrusion of a 2D polygon (points in 0-100 space) into SVG
 * polygon point strings: back face, side walls, front face.
 */
export function extrudePolygon(
  points: [number, number][],
  depth: number,
): { front: string; back: string; sides: string[]; viewBox: string } {
  const dx = depth * 0.55;
  const dy = -depth * 0.38;
  const frontPts = points.map(([x, y]) => [x, y] as [number, number]);
  const backPts = points.map(([x, y]) => [x + dx, y + dy] as [number, number]);
  const fmt = (pts: [number, number][]) =>
    pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const sides: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    sides.push(fmt([frontPts[i], frontPts[j], backPts[j], backPts[i]]));
  }
  const all = [...frontPts, ...backPts];
  const minX = Math.min(...all.map((p) => p[0])) - 6;
  const minY = Math.min(...all.map((p) => p[1])) - 6;
  const maxX = Math.max(...all.map((p) => p[0])) + 6;
  const maxY = Math.max(...all.map((p) => p[1])) + 6;
  return {
    front: fmt(frontPts),
    back: fmt(backPts),
    sides,
    viewBox: `${minX} ${minY} ${maxX - minX} ${maxY - minY}`,
  };
}

export interface AltaAlias {
  id: string | null;
  email: string;
  active: boolean;
  description: string | null;
  emails_forwarded: number;
}

// Alta picker (Afraz 2026-12-13): Alta lives in a REAL new browser
// window opened at about:blank in Afraz's own browser — he picks an
// alias himself there and confirms. Nothing is created or used without
// his confirm. Creating a new alias takes space on the addy plan. The
// in-app overlay picker is only a fallback for popup blockers.
export const ALTA_WINDOW_NAME = 'axlion-alta';
export const ALTA_WINDOW_FEATURES = 'popup,width=520,height=640';
export const ALTA_POPUP_BLOCKED_NOTE =
  'Popup blocked — Alta opened here in Axlion instead. Allow popups for ' +
  'this site and Alta will open in its own real about:blank window.';

/** window.open returns null (or a closed window) when a popup blocker stops it. */
export function altaPopupBlocked(win: { closed?: boolean } | null | undefined): boolean {
  return !win || win.closed === true;
}
export type AltaChoice =
  | { kind: 'existing'; email: string }
  | { kind: 'new' };

export const ALTA_NEW_ALIAS_WARNING =
  'Creating a new alias takes space on your addy plan ' +
  '(free: 10 shared-domain aliases, 10MB of forwarded mail/month).';
export const ALTA_EXISTING_ALIAS_WARNING =
  'Using an existing alias takes no new space on your addy plan ' +
  '(its mail still counts toward the free 10MB/month).';

export function altaConfirmWarning(choice: AltaChoice | null): string | null {
  if (!choice) return null;
  return choice.kind === 'new' ? ALTA_NEW_ALIAS_WARNING : ALTA_EXISTING_ALIAS_WARNING;
}

export function canConfirmAlta(choice: AltaChoice | null): boolean {
  return choice !== null && (choice.kind === 'new' || choice.email.includes('@'));
}

/** Does the open Browser page look like a Sign Up page with an email field? */
export function looksLikeSignupPage(page: {
  url?: string;
  title?: string;
  text?: string;
} | null): boolean {
  if (!page) return false;
  const hay = `${page.url ?? ''} ${page.title ?? ''} ${page.text ?? ''}`.toLowerCase();
  const signup =
    /sign[\s-]?up|create (an |your )?account|register|join now/.test(hay);
  const email = /e-?mail/.test(hay);
  return signup && email;
}

/**
 * Enter submits only when the page looks email-only. If a password field
 * is part of the form, typing the alias and stopping is the safe move —
 * Afraz sets the password himself.
 */
export function altaSubmitSafe(page: { text?: string } | null): boolean {
  return !/password/.test((page?.text ?? '').toLowerCase());
}

export const ALTA_EMAIL_SELECTOR =
  'input[type="email"], input[autocomplete="email"], ' +
  'input[name*="email" i], input[id*="email" i]';

// Alta trigger (Afraz 2026-12-13): no standing Alta/Email option in the
// sidebar — Alta appears ONLY when a Sign Up button is clicked (the tap
// lands on a signup page) or the AI's browse lands on a signup page /
// fires alta_alias. Ordinary pages and a user typing a signup URL into
// the address bar do not summon Alta.
export const SIDEBAR_VIEWS = [
  'cluster', 'maker', 'browser', 'terminal', 'files', 'settings',
] as const;

export type BrowseOrigin = 'user' | 'ai' | 'internal';

export interface AltaTriggerInput {
  action?: string;
  origin?: BrowseOrigin;
  previous?: { url?: string; title?: string; text?: string } | null;
  page: { url?: string; title?: string; text?: string } | null;
  hasStagedAlias?: boolean;
  alreadyPromptedUrl?: string | null;
}

/** Site label for the Alta prompt, from the signup page URL. */
export function altaSiteLabel(page: { url?: string } | null): string {
  try {
    return new URL(page?.url ?? '').hostname.replace(/^www\./, '') || 'this site';
  } catch {
    return 'this site';
  }
}

/**
 * Should the "Sign Up detected — Open Alta" prompt appear for this browse
 * result? Returns the site label, or null for no prompt. A staged
 * (already-confirmed) alias is auto-entered instead of prompting, and
 * the same signup URL is never prompted twice in a row.
 */
export function altaTriggerSite(input: AltaTriggerInput): string | null {
  if (input.hasStagedAlias) return null;
  if (!looksLikeSignupPage(input.page)) return null;
  const clickedSignup = input.action === 'click';
  const aiLandedOnSignup = input.origin === 'ai' && input.action === 'goto';
  if (!clickedSignup && !aiLandedOnSignup) return null;
  // A tap inside an already-open signup page (e.g. into the email field)
  // is not a fresh Sign Up click.
  if (
    clickedSignup &&
    looksLikeSignupPage(input.previous ?? null) &&
    input.previous?.url === input.page?.url
  ) return null;
  if (input.alreadyPromptedUrl && input.alreadyPromptedUrl === input.page?.url) {
    return null;
  }
  return altaSiteLabel(input.page);
}

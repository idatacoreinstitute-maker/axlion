// Axlion shared types + constants. Server secrets never live in the
// browser; every Groq / ElevenLabs / Kaggle call goes through a backend
// function. Two things DO live on Afraz's device by design, behind the
// security gate: the Alta session jar (site cookies/localStorage so
// logins persist) and the Axlion identity profile that scopes
// chats/files/jobs to an owner. Neither can bypass the gate: gate-always
// (src/gate.ts) asks for the security code on every fresh load and
// keeps it in memory only. The Supabase anon key (when configured)
// is browser-safe with RLS; the service-role key never ships.

import {
  createGateSession,
  purgeBrowserPersistedUnlock,
} from './gate.ts';

export const GROQ_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
] as const;
export type GroqModel = (typeof GROQ_MODELS)[number];
// Nemo variants: exact Gemini ids (free tier), main chat only.
export const GEMINI_NEMO_MODELS = ['gemini-helium', 'gemini-4-hydrogen'] as const;
export const CHAT_MODELS = [...GROQ_MODELS, ...GEMINI_NEMO_MODELS] as const;
export type ChatModel = (typeof CHAT_MODELS)[number];

export const GROLO_MAX_DURATION_SECONDS = 20;
export const GROLO_LENGTHS = [5, 10, 15, 20] as const;
export const GROLO_OVER_LIMIT_MESSAGE =
  'Grolo clips are limited to 20 seconds for now.';

export type View =
  | 'comms'
  | 'astraos'
  | 'cluster'
  | 'browser'
  | 'animatus'
  | 'selfheal'
  | 'neois'
  | 'maker'
  | 'files'
  | 'terminal'
  | 'linux'
  | 'appstore'
  | 'minicad'
  | 'hearing'
  | 'n4m'
  | 'settings'
  | 'calculator'
  | 'editor'
  | 'snake'
  | 'clock'
  | 'notes'
  | 'paint'
  | 'calendar'
  | 'tasks'
  | 'converter'
  | 'colors'
  | 'focus'
  | 'grolo-director';

export interface DisplayMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  /** Honest provider label when a fallback provider answered. */
  providerLabel?: string;
  /** Dextram website ready to publish via Ironits Cloudflare Pages route. */
  dextramPublish?: { html: string; name: string };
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
  /** Owner profile id (identity cookie / Supabase user). Chats belong to an owner. */
  ownerId?: string;
  title: string;
  createdAt: number;
  /** Pinned to the top of the chat list. Local-only for now: the
   * Supabase chats table has no pinned column yet, so pins persist
   * on this device and do not sync. */
  pinned?: boolean;
  messages: DisplayMessage[];
  api: ApiMessage[];
}

export type FileKind = 'app' | 'model3d' | 'video' | 'text' | 'animation';

export interface AxlionFile {
  id: string;
  ownerId?: string;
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

export type JobStatus = 'queued' | 'running' | 'awaiting-approval' | 'done' | 'failed' | 'rejected';

export interface GroloJob {
  id: string;
  ownerId?: string;
  prompt: string;
  durationSeconds: number;
  steps: number;
  dialogue: string;
  /** Settings watermark toggle at queue time; undefined = on (default). */
  watermark?: boolean;
  status: JobStatus;
  createdAt: number;
  /** Exact error from the backend, shown on the job. Never hidden. */
  error?: string;
  /** Real backend job ID, only when the backend actually issued one. */
  backendJobId?: string;
  videoUrl?: string;
  /** Macher strategy: 240p grainy preview -> approval -> upscale+refine. */
  preview240?: boolean;
  stage?: 'preview240' | 'approval' | 'refine' | 'final' | 'ab';
  previewBackendJobId?: string;
  previewUrl?: string;
  previewError?: string;
  /** Honest A/B verdict after refine; quality is unproven until judged. */
  abVerdict?: 'refined-good' | 'direct-needed' | 'preview-better';
  /** 'cloud' = Grolo Cloud provider chain (primary); 'free' = Kaggle GPU lane. */
  lane?: 'cloud' | 'free';
  cloudProvider?: string;
  cloudStatusUrl?: string;
  /** Exact confirmed cost label, e.g. '24 credits' or '$0.80'. */
  costLabel?: string;
  cloudNote?: string;
  cloudEngine?: 'primary' | 'lite' | 'flow';
}

export interface Preferences {
  model: ChatModel;
  /** Branded picker selection (shared/modelPicker.mjs). Chat brands
   * keep `model` in sync; app brands leave the last chat model. */
  brandedModel?: string;
  spokenReplies: boolean;
  /** Grolo/Stillmin watermark; undefined = on (default). */
  groloWatermark?: boolean;
}

export interface SecretStatus {
  GROQ_API_KEY: boolean;
  GEMINI_API_KEY?: boolean;
  CLOUDFLARE_API_TOKEN?: boolean;
  CLOUDFLARE_WORKERS_AI_TOKEN?: boolean;
  CLOUDFLARE_ACCOUNT_ID?: boolean;
  OPENROUTER_API_KEY?: boolean;
  SAMBANOVA_API_KEY?: boolean;
  NVIDIA_API_KEY?: boolean;
  MISTRAL_API_KEY?: boolean;
  CEREBRAS_API_KEY?: boolean;
  ELEVENLABS_API_KEY: boolean;
  KAGGLE_API_TOKEN: boolean;
  KAGGLE_USERNAME: boolean;
  KAGGLE_KEY: boolean;
  ADDY_API_KEY?: boolean;
  AXLION_GITHUB_TOKEN?: boolean;
  kaggleReady: boolean;
}

export interface BrandedConfigStatus {
  id: string; label: string; kind: string; role: string; route: string;
  underlyingLabel: string; availability: 'ready' | 'unavailable';
  configured: boolean; missingEnv: string[]; afrazStep: string | null;
}
export interface ConfigGroupStatus {
  id: string; label: string; configured: boolean;
  missingEnv: string[]; afrazStep: string | null; provider?: string | null;
}
export interface AiProviderCatalogEntry {
  id: string; label: string; order: number; primary: boolean;
  configured: boolean; missingEnv: string[]; afrazStep: string | null;
}
export interface StatusResponse {
  app: string;
  secrets: SecretStatus;
  groqModels: string[];
  aiProviders?: { id: string; label: string }[];
  aiProviderCatalog?: AiProviderCatalogEntry[];
  config?: { groups: ConfigGroupStatus[]; missing: ConfigGroupStatus[] };
  brandedModels?: BrandedConfigStatus[];
  grolo: {
    notebook: string;
    maxDurationSeconds: number;
    kaggleSubmissionWired: boolean;
  };
  stillmin?: { notebook: string; model: string; composerWired: boolean };
  sonaris?: { availability: string; note: string; afrazStep?: string };
}

/**
 * Alta controlled login browser result. The AI drives headless Chromium
 * server-side; the screenshot is "the head" Afraz sees and can click.
 * Directive changed 2026-12-13: accountless could not log in, so Alta
 * controls login — the session jar below lives only on Afraz's device,
 * is restored into Chromium per action, and the updated jar comes back
 * to be saved. Server stores nothing. Page content is untrusted data.
 */
export const BROWSER_VIEWPORT = { width: 1280, height: 720 } as const;

export interface BrowseSessionCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  expires?: number;
}

export interface BrowseSession {
  cookies: BrowseSessionCookie[];
  localStorage: Record<string, Record<string, string>>;
}

export const EMPTY_SESSION: BrowseSession = { cookies: [], localStorage: {} };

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
  /** Updated session jar to save on this device. Never show to the model. */
  session?: BrowseSession;
  /** OAuth buttons detected on the page (Continue with Google/GitHub…). */
  oauthProviders?: OAuthProviderOption[];
}

export interface BrowseRequest {
  url: string;
  action?: 'goto' | 'click' | 'type' | 'scroll' | 'key';
  selector?: string;
  x?: number;
  y?: number;
  text?: string;
  /** Atomic multi-field type (Alta login email+password in one action). */
  fields?: { selector: string; text: string }[];
  key?: string;
  submit?: boolean;
  scrollY?: number;
  waitMs?: number;
  session?: BrowseSession;
}

/**
 * Merge a returned jar into the saved one: cookies replace wholesale
 * (server collected the full context, deletions included); localStorage
 * merges per origin, and an empty object for an origin clears it
 * (logged out there) while other origins are preserved.
 */
export function mergeSessionJar(
  existing: BrowseSession,
  returned: BrowseSession | undefined,
): BrowseSession {
  if (!returned) return existing;
  const localStorage: Record<string, Record<string, string>> = {
    ...existing.localStorage,
  };
  for (const [origin, items] of Object.entries(returned.localStorage ?? {})) {
    if (items && Object.keys(items).length) localStorage[origin] = items;
    else delete localStorage[origin];
  }
  return { cookies: (returned.cookies ?? existing.cookies).slice(0, 200), localStorage };
}

function cookieDomainMatches(cookieDomain: string, hostname: string): boolean {
  const domain = cookieDomain.replace(/^\./, '').toLowerCase();
  const host = hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

/** Saved-session summary for a URL: does this site have a session on device? */
export function sessionStatusForUrl(
  jar: BrowseSession,
  rawUrl: string,
): { origin: string; hostname: string; cookieCount: number; hasLocalStorage: boolean; saved: boolean } {
  let origin = '';
  let hostname = '';
  try {
    const url = new URL(rawUrl);
    origin = url.origin;
    hostname = url.hostname;
  } catch {
    return { origin, hostname, cookieCount: 0, hasLocalStorage: false, saved: false };
  }
  const cookieCount = jar.cookies.filter((c) => cookieDomainMatches(c.domain, hostname)).length;
  const hasLocalStorage = Boolean(
    jar.localStorage[origin] && Object.keys(jar.localStorage[origin]).length,
  );
  return { origin, hostname, cookieCount, hasLocalStorage, saved: cookieCount > 0 || hasLocalStorage };
}

/** Remove one site's session (log out there); other sites untouched. */
export function clearSessionForUrl(jar: BrowseSession, rawUrl: string): BrowseSession {
  let hostname = '';
  let origin = '';
  try {
    const url = new URL(rawUrl);
    hostname = url.hostname;
    origin = url.origin;
  } catch {
    return jar;
  }
  const localStorage = { ...jar.localStorage };
  delete localStorage[origin];
  return {
    cookies: jar.cookies.filter((c) => !cookieDomainMatches(c.domain, hostname)),
    localStorage,
  };
}

/** Origins with a saved session, for the Browser panel list. */
export function sessionOrigins(jar: BrowseSession): string[] {
  const origins = new Set<string>(Object.keys(jar.localStorage));
  for (const c of jar.cookies) origins.add(c.domain.replace(/^\./, ''));
  return [...origins].sort();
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

// Bug-scan fix: corrupt/old localStorage with the wrong shape (object
// instead of array) used to crash the app on .filter/.map. Always array.
export function loadArray<T>(key: string): T[] {
  const v = load<unknown>(key, []);
  return Array.isArray(v) ? (v as T[]) : [];
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage full/blocked: the app keeps working in-memory.
  }
}

// User-facing only: plain English, no dev-server instructions, no
// secret env names (Afraz screenshot 2026-12-30 showed both on the
// deployed site when a slow request died).
export const BACKEND_UNREACHABLE_MESSAGE =
  'Could not reach Axlion just now — check your connection and tap Retry. No reply was faked.';

export type BackendErrorKind = 'timeout' | 'network' | 'server';
export interface FreeLaneBudget {
  used: number; limit: number; remaining: number;
  mediaUsed: number; mediaCap: number;
  chatWaitSeconds: number; mediaWaitSeconds: number;
  label: string; bestEffort: boolean;
}
export interface BackendError extends Error {
  kind?: BackendErrorKind; status?: number;
  /** Shared free-lane budget Waiting state (countdown + meter). */
  waitSeconds?: number; budget?: FreeLaneBudget; state?: string;
}
export function backendError(message: string, kind: BackendErrorKind, status?: number): BackendError {
  const err = new Error(message) as BackendError;
  err.kind = kind;
  if (status !== undefined) err.status = status;
  return err;
}

/** Fired when the in-memory security code stops working: App shows the lock screen. */
export const LOCK_EVENT = 'axlion:lock';

// Gate-always: one memory-only session per page load. Legacy persisted
// unlock keys are purged immediately so an old saved code, cookie, or
// device profile can never silently unlock Axlion again.
const gateSession = createGateSession();
purgeBrowserPersistedUnlock();

/** The code for this page session only. Empty until Afraz unlocks. */
export function getMemoryAccessCode(): string {
  return gateSession.code();
}

export function clearAccessCode(): void {
  gateSession.lock();
  purgeBrowserPersistedUnlock();
}

export interface VerifyResult {
  ok: boolean;
  codeConfigured: boolean;
  error?: string;
}

/**
 * Check a security code against the server. On ok it is kept in memory
 * for this page session only — never localStorage/sessionStorage/
 * cookies/IndexedDB — so reload or tab close asks again. Wrong code /
 * not-configured / unreachable all return ok:false — Axlion stays locked.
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
  if (res.ok && data.ok && code) {
    gateSession.unlock(code);
    purgeBrowserPersistedUnlock();
    return { ok: true, codeConfigured: true };
  }
  return {
    ok: false,
    codeConfigured: data.codeConfigured !== false,
    error: data.error || 'Wrong security code.',
  };
}

/** True when an error is a user-initiated abort (Stop generating). */
export function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message === 'The operation was aborted.')
  );
}

function abortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/** POST/GET a backend function (/api/* on Vercel or Netlify) and return parsed JSON, or throw an exact error. */
export async function fetchGateBlob(path: string): Promise<string> {
  const code = gateSession.code();
  const res = await fetch(path, { headers: code ? { 'x-axlion-access-code': code } : {} });
  if (!res.ok) throw new Error('Could not download the finished clip. Your job is safe — try again.');
  return URL.createObjectURL(await res.blob());
}

export async function callFunction<T>(
  name: string,
  options: {
    method?: string; body?: unknown; query?: string;
    headers?: Record<string, string>;
    /** Stop-generating: aborts the fetch; the abort is rethrown as-is,
     * never disguised as a backend-unreachable error. */
    signal?: AbortSignal;
    /** Hard client timeout: a hung function must surface an exact
     * error + Retry, never spin forever (Browser "does nothing"). */
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const attempt = async (): Promise<{ res: Response; data: unknown }> => {
    // Merge caller signal + timeout into one controller. No timeout
    // = pass the caller's signal through untouched (identity kept).
    const controller = options.timeoutMs ? new AbortController() : null;
    let timedOut = false;
    const timer = options.timeoutMs && controller
      ? setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs)
      : null;
    const onCallerAbort = () => controller?.abort();
    if (controller && options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
    const timeoutError = () => backendError(
      `That timed out after ${Math.round((options.timeoutMs ?? 0) / 1000)}s with no answer. ` +
      'Nothing was faked — tap Retry.',
      'timeout',
    );
    let res: Response;
    try {
      const code = gateSession.code();
      res = await fetch(`/api/${name}${options.query ?? ''}`, {
        method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
        headers: {
          ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(code ? { 'x-axlion-access-code': code } : {}),
          ...(options.headers ?? {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller ? controller.signal : options.signal,
      });
    } catch (err) {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onCallerAbort);
      if (timedOut) throw timeoutError();
      if (options.signal?.aborted || isAbortError(err)) throw abortError();
      throw backendError(BACKEND_UNREACHABLE_MESSAGE, 'network');
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      if (timedOut) throw timeoutError();
      if (options.signal?.aborted || isAbortError(err)) throw abortError();
      throw backendError(BACKEND_UNREACHABLE_MESSAGE, 'network');
    } finally {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onCallerAbort);
    }
    try {
      return { res, data: JSON.parse(text) };
    } catch {
      // Server answered but not with JSON (Vercel HTML error page,
      // payload-too-large, timeout, Vite dev index.html). Say exactly
      // that with the status — never mask it as unreachable.
      const snippet = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
      throw backendError(
        `Axlion hit a server problem (HTTP ${res.status})` +
          (snippet ? `: ${snippet}` : '.') +
          (res.status === 413
            ? ' The page/response was too large for the host limit — try a lighter page.'
            : res.status === 504
              ? ' It timed out — tap Retry.'
              : ''),
        res.status === 504 ? 'timeout' : 'server', res.status,
      );
    }
  };
  const { res, data } = await attempt();
  if (
    (res.status === 401 || res.status === 503) &&
    (data as { codeRequired?: boolean })?.codeRequired
  ) {
    // In-memory code no longer works (or server code not set): clear it
    // and send the app back to the lock screen. No window.prompt anymore.
    clearAccessCode();
    window.dispatchEvent(new CustomEvent(LOCK_EVENT));
  }
  if (!res.ok) {
    const message =
      (data as { error?: string })?.error ||
      `Axlion hit a server problem (HTTP ${res.status}). Tap Retry.`;
    const err = backendError(message, res.status === 504 ? 'timeout' : 'server', res.status);
    const d = data as { waitSeconds?: number; budget?: FreeLaneBudget; status?: string };
    if (typeof d?.waitSeconds === 'number') err.waitSeconds = d.waitSeconds;
    if (d?.budget) err.budget = d.budget;
    if (d?.status) err.state = d.status;
    throw err;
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

// Alta picker (Afraz 2026-12-13): Alta lives in a plain new browser
// TAB at about:blank in Afraz's own browser — NOT a separate OS
// window/popup (his correction: "A ABOUT BLANK TAB NOT A FULL ANOTHER
// WINDOW IN THE REAL OPERATING SYSTEM"). He picks an alias himself
// there and confirms. Nothing is created or used without his confirm.
// Creating a new alias takes space on the addy plan. The in-app
// overlay picker is only a fallback when the browser blocks the tab.
// No popup/size features and no noopener/noreferrer: a plain '_blank'
// tab, and the opener keeps document access to render the picker and
// receive confirm/cancel.
export const ALTA_TAB_TARGET = '_blank';
export const ALTA_TAB_BLOCKED_NOTE =
  'New tab blocked — Alta opened here in Axlion instead. Allow ' +
  'popups/new tabs for this site and Alta will open in its own ' +
  'about:blank tab.';

/** window.open returns null (or a closed tab) when a blocker stops it. */
export function altaTabBlocked(tab: { closed?: boolean } | null | undefined): boolean {
  return !tab || tab.closed === true;
}
export type AltaChoice =
  | { kind: 'existing'; email: string }
  | { kind: 'new' }
  | { kind: 'oauth'; provider: string; label: string; href?: string };

export const ALTA_NEW_ALIAS_WARNING =
  'Creating a new alias takes space on your addy plan ' +
  '(free: 10 shared-domain aliases, 10MB of forwarded mail/month).';
export const ALTA_EXISTING_ALIAS_WARNING =
  'Using an existing alias takes no new space on your addy plan ' +
  '(its mail still counts toward the free 10MB/month).';
export const ALTA_SESSION_WARNING =
  'Alta controlled login: after confirm, Axlion enters the alias (and the ' +
  'password you type here, if any) into the page and saves the login ' +
  'session (cookies + localStorage) on this device only, behind the ' +
  'Axlion security code. The password itself is never stored or shown ' +
  'to the AI. Clearing the saved session logs you out.';

export const ALTA_OAUTH_WARNING =
  'OAuth PLUS Alta: the provider sign-in opens inside the Axlion Browser ' +
  'head (not your own browser tab) so the login session can be saved on ' +
  'this device — cookies from your own tab cannot be captured. You type ' +
  'your provider email/password yourself in the head; Axlion never stores ' +
  'or sees the password. Providers may block headless browsers or alias ' +
  'emails (Google often does), and any CAPTCHA/2FA step is yours and stops ' +
  'the flow. No alias is created and no addy space is used.';

export function altaConfirmWarning(choice: AltaChoice | null): string | null {
  if (!choice) return null;
  if (choice.kind === 'oauth') return ALTA_OAUTH_WARNING;
  const aliasWarning =
    choice.kind === 'new' ? ALTA_NEW_ALIAS_WARNING : ALTA_EXISTING_ALIAS_WARNING;
  return `${aliasWarning} ${ALTA_SESSION_WARNING}`;
}

export function canConfirmAlta(choice: AltaChoice | null): boolean {
  if (!choice) return false;
  if (choice.kind === 'new') return true;
  if (choice.kind === 'oauth') return Boolean(choice.provider && choice.label);
  return choice.email.includes('@');
}

export function altaChoiceLabel(choice: AltaChoice | null): string {
  if (!choice) return '';
  if (choice.kind === 'new') return 'Create a new alias';
  if (choice.kind === 'oauth') return choice.label;
  return choice.email;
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

/** Does the open Browser page look like a Log In page with an email field? */
export function looksLikeLoginPage(page: {
  url?: string;
  title?: string;
  text?: string;
} | null): boolean {
  if (!page) return false;
  const hay = `${page.url ?? ''} ${page.title ?? ''} ${page.text ?? ''}`.toLowerCase();
  const login = /log[\s-]?in|sign[\s-]?in|welcome back/.test(hay);
  const email = /e-?mail|username/.test(hay);
  const password = /password/.test(hay);
  return login && email && password;
}

export type AltaPageKind = 'signup' | 'login';

/** Sign Up or Log In page? Alta controls both. Signup wins on mixed pages. */
export function altaPageKind(page: {
  url?: string;
  title?: string;
  text?: string;
} | null): AltaPageKind | null {
  if (looksLikeSignupPage(page)) return 'signup';
  if (looksLikeLoginPage(page)) return 'login';
  return null;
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
  'input[autocomplete="username"], input[name*="email" i], input[id*="email" i]';
export const ALTA_PASSWORD_SELECTOR =
  'input[type="password"], input[autocomplete="current-password"], ' +
  'input[autocomplete="new-password"]';

// Alta trigger (Afraz 2026-12-13): no standing Alta/Email option in the
// sidebar — Alta appears ONLY when a Sign Up or Log In button is clicked
// (the tap lands on an auth page) or the AI's browse lands on one /
// fires alta_alias. Alta is the controlled login browser: he picks the
// alias and types the password himself in the Alta tab, Axlion
// enters both, and the session jar keeps him logged in. Ordinary pages
// and typing an auth URL into the address bar do not summon Alta.
// Afraz 2026-12-13 correction: AstraOS IS the real Linux desktop
// (Win11-feel shell inside the guest), not a web OS shell. One
// sidebar button boots Linux fullscreen; feature apps are
// fullscreen deep links (?app=<name>, src/deeplink.ts) and desktop
// icons inside the guest.
export const SIDEBAR_VIEWS = [
  'astraos', 'browser', 'cluster', 'animatus', 'minicad', 'hearing',
  'n4m', 'neois', 'maker', 'selfheal', 'files', 'terminal', 'appstore', 'settings',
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
 * Should the "Sign Up/Log In detected — Open Alta" prompt appear for
 * this browse result? Returns the site label, or null for no prompt.
 * A staged (already-confirmed) alias auto-enters on Sign Up instead of
 * prompting — but a Log In page still prompts, because the password is
 * entered by Afraz in the Alta tab, never stored. The same auth URL
 * is never prompted twice in a row.
 */
export function altaTriggerSite(input: AltaTriggerInput): string | null {
  const kind = altaPageKind(input.page);
  if (!kind) return null;
  if (input.hasStagedAlias && kind === 'signup') return null;
  const clickedAuth = input.action === 'click';
  const aiLandedOnAuth = input.origin === 'ai' && input.action === 'goto';
  if (!clickedAuth && !aiLandedOnAuth) return null;
  // A tap inside an already-open auth page (e.g. into the email field)
  // is not a fresh Sign Up / Log In click.
  if (
    clickedAuth &&
    altaPageKind(input.previous ?? null) &&
    input.previous?.url === input.page?.url
  ) return null;
  if (input.alreadyPromptedUrl && input.alreadyPromptedUrl === input.page?.url) {
    return null;
  }
  return altaSiteLabel(input.page);
}


// ---------- OAuth PLUS Alta + no-refresh browser helpers ----------
// Afraz 2026-12-13: "make browser NOT refresh every click and use
// oauth PLUS alta". OAuth buttons detected on Sign Up/Log In pages are
// offered in the Alta picker next to the alias route.

export interface OAuthProviderOption {
  provider: string;
  label: string;
  href?: string;
}

export const OAUTH_PROVIDERS = [
  'Google', 'GitHub', 'Apple', 'Microsoft', 'Facebook', 'Discord',
  'GitLab', 'X', 'Twitter', 'LinkedIn', 'Spotify', 'Twitch', 'Steam',
  'Amazon', 'Yahoo', 'Slack', 'Notion', 'Figma',
] as const;

const OAUTH_LABEL_RE = new RegExp(
  `\\b(?:continue|sign\\s*(?:in|up)|log\\s*in|login|register|join)(?:\\s+with)?\\s+(${OAUTH_PROVIDERS.join('|')})\\b`,
  'gi',
);

/**
 * Detect OAuth options from server-collected buttons, page links, or
 * plain page text (fallback). Deduped by provider, capped at 8.
 * Page content is untrusted: labels are display/click text only.
 */
export function detectOAuthProviders(page: {
  text?: string;
  links?: { text: string; href: string }[];
  oauthProviders?: OAuthProviderOption[];
} | null): OAuthProviderOption[] {
  if (!page) return [];
  const out: OAuthProviderOption[] = [];
  const seen = new Set<string>();
  const add = (providerRaw: string, labelRaw?: string, href?: string) => {
    const provider = OAUTH_PROVIDERS.find(
      (p) => p.toLowerCase() === providerRaw.trim().toLowerCase(),
    );
    if (!provider || seen.has(provider) || out.length >= 8) return;
    seen.add(provider);
    const label = (labelRaw || `Continue with ${provider}`).trim().slice(0, 80);
    out.push({ provider, label, ...(href && /^https?:\/\//.test(href) ? { href } : {}) });
  };
  for (const o of page.oauthProviders ?? []) add(o.provider, o.label, o.href);
  for (const link of page.links ?? []) {
    for (const m of String(link.text || '').matchAll(OAUTH_LABEL_RE)) {
      add(m[1], link.text, link.href);
    }
  }
  if (!out.length) {
    for (const m of String(page.text || '').matchAll(OAUTH_LABEL_RE)) {
      add(m[1], `Continue with ${m[1]}`);
    }
  }
  return out;
}

/** Puppeteer text selector for clicking an OAuth button by its label. */
export function oauthClickSelector(label: string): string {
  return `::-p-text(${label.replace(/[()]/g, '').trim().slice(0, 80)})`;
}

// No-refresh click flow: rapid duplicate taps on the same point are one
// click, wheel deltas coalesce, and the screenshot swaps in place
// (previous frame stays under the new one until it decodes).
export interface BrowseClickMark { x: number; y: number; url: string; at: number }

export function isDuplicateBrowseClick(
  last: BrowseClickMark | null,
  next: BrowseClickMark,
  windowMs = 450,
): boolean {
  if (!last || last.url !== next.url) return false;
  return next.at - last.at < windowMs &&
    Math.abs(next.x - last.x) <= 8 && Math.abs(next.y - last.y) <= 8;
}

export function coalesceScrollY(currentScrollY: number, pendingDelta: number): number {
  return Math.max(0, Math.round(currentScrollY + pendingDelta));
}

/** Keep the old screenshot visible until the new one has decoded. */
export function screenshotSwap(
  previousSrc: string | null,
  nextSrc: string,
  nextDecoded: boolean,
): { underSrc: string | null; topSrc: string; topOpacity: number } {
  return {
    underSrc: previousSrc && previousSrc !== nextSrc ? previousSrc : null,
    topSrc: nextSrc,
    topOpacity: nextDecoded || !previousSrc ? 1 : 0,
  };
}

/** Address bar: never clobber what Afraz is typing with a result URL. */
export function nextAddressBarValue(
  currentValue: string,
  resultUrl: string,
  userEditing: boolean,
): string {
  return userEditing ? currentValue : resultUrl;
}

// ---------- Axlion identity: whose chats are whose ----------
// Afraz 2026-12-13: "Add cookies as well because it needs to know what
// chats belong to who". Every device gets a local profile id in an
// identity cookie (plus localStorage mirror); chats/files/jobs are
// tagged ownerId and scoped to the current owner, even before Supabase.
// When Supabase is configured and Afraz signs in (Alta alias email),
// the Supabase user id becomes the owner and data syncs per user.

export interface AxlionProfile {
  /** Stable owner id: 'local:<id>' on device, Supabase user id when signed in. */
  ownerId: string;
  label: string;
  email?: string;
}

export const IDENTITY_COOKIE = 'axlion_owner';
export const IDENTITY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

export function makeLocalProfile(id: string): AxlionProfile {
  return { ownerId: `local:${id}`, label: 'This device' };
}

/** Parse the identity cookie value out of a document.cookie string. */
export function parseIdentityCookie(cookieString: string): string | null {
  for (const part of String(cookieString || '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === IDENTITY_COOKIE && rest.length) {
      try {
        const value = decodeURIComponent(rest.join('='));
        return value || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function identityCookieValue(ownerId: string): string {
  return (
    `${IDENTITY_COOKIE}=${encodeURIComponent(ownerId)}; ` +
    `Max-Age=${IDENTITY_COOKIE_MAX_AGE}; Path=/; SameSite=Lax`
  );
}

/** Items belonging to an owner. Untagged legacy items adopt the current owner. */
export function scopeToOwner<T extends { ownerId?: string }>(
  items: T[],
  ownerId: string,
): T[] {
  return items.filter((item) => !item.ownerId || item.ownerId === ownerId);
}

/** Tag untagged items with an owner (legacy adoption, no data loss). */
export function adoptUntagged<T extends { ownerId?: string }>(
  items: T[],
  ownerId: string,
): T[] {
  return items.map((item) => (item.ownerId ? item : { ...item, ownerId }));
}

// ---------- Delete chat (Afraz: delete from the chat list) ----------
// Deletions leave a local tombstone (the deleted chat id) so a chat
// removed while signed out — or whose Supabase delete failed — can
// never resurrect from a later pull/merge or a stale sync snapshot.
// The tombstone is also what the next signed-in sync uses to finish
// deleting the row in Supabase, so deletions propagate.

/** Remove one chat (or any id-bearing item) by id. */
export function removeChatById<T extends { id: string }>(items: T[], id: string): T[] {
  return items.filter((item) => item.id !== id);
}

/** Drop every tombstoned id from a list. */
export function filterDeletedById<T extends { id: string }>(
  items: T[],
  deletedIds: readonly string[],
): T[] {
  if (!deletedIds.length) return items;
  const deleted = new Set(deletedIds);
  return items.filter((item) => !deleted.has(item.id));
}

/** Add a tombstone: deduped, sanitized, capped so storage stays small. */
export function addDeletedChatId(
  deletedIds: readonly string[],
  id: string,
  cap = 500,
): string[] {
  const clean = [...new Set(deletedIds.filter((d) => typeof d === 'string' && d))];
  if (id && !clean.includes(id)) clean.push(id);
  return clean.slice(-Math.max(1, cap));
}

/**
 * Merge local + remote rows for one owner by id (remote wins), never
 * bringing back a tombstoned id. Local rows of other owners drop out,
 * untagged legacy rows stay (adopted on sync).
 */
export function mergeOwnedById<T extends { id: string; ownerId?: string }>(
  local: T[],
  remote: T[] | undefined,
  ownerId: string,
  deletedIds: readonly string[] = [],
): T[] {
  const deleted = new Set(deletedIds);
  const byId = new Map<string, T>();
  for (const item of local) {
    if (deleted.has(item.id)) continue;
    if (!item.ownerId || item.ownerId === ownerId) byId.set(item.id, item);
  }
  for (const item of remote ?? []) {
    if (deleted.has(item.id)) continue;
    byId.set(item.id, item);
  }
  return [...byId.values()];
}

// ---------- Chat basics: rename + search (basics audit 2026-12-15) ----------
// Rename goes through the same setChats path as every other chat
// mutation, so it persists locally and syncs to Supabase like the
// rest. Search is a pure filter over the already-visible chats.

/** Rename one chat by id. Blank titles keep the old title. */
export function renameChatById<T extends { id: string; title: string }>(
  items: T[],
  id: string,
  title: string,
): T[] {
  const clean = title.trim().slice(0, 120);
  if (!clean) return items;
  return items.map((item) => (item.id === id ? { ...item, title: clean } : item));
}

/** Filter chats by title or message text (case-insensitive). */
export function searchChats<T extends { title: string; messages?: { content: string }[] }>(
  items: T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter(
    (item) =>
      item.title.toLowerCase().includes(needle) ||
      (item.messages ?? []).some((m) => m.content.toLowerCase().includes(needle)),
  );
}

/** Toggle one chat's pinned flag. Unknown id returns the list as-is. */
export function togglePinChatById<T extends { id: string; pinned?: boolean }>(
  items: T[],
  id: string,
): T[] {
  if (!items.some((item) => item.id === id)) return items;
  return items.map((item) =>
    item.id === id ? { ...item, pinned: !item.pinned } : item,
  );
}

/** Pinned chats first, original order kept inside each group. */
export function sortChatsPinnedFirst<T extends { pinned?: boolean }>(items: T[]): T[] {
  return [...items.filter((i) => i.pinned), ...items.filter((i) => !i.pinned)];
}

// ---------- Edit / regenerate (basics audit 2026-12-15) ----------
// Display messages and the api array diverge (tool chips vs tool
// calls/results), so truncation maps a display user message to the
// api array by user-message ordinal: the nth user bubble is the nth
// user api entry. If a legacy/synced chat's counts disagree, the api
// history is rebuilt from the kept display messages instead of
// guessing — tool context is dropped, never invented.

function apiUpToUserOrdinal(
  chat: Chat,
  keptMessages: DisplayMessage[],
  userOrdinal: number,
  includeThatUser: boolean,
): ApiMessage[] {
  const displayUsers = chat.messages.filter((m) => m.role === 'user').length;
  const apiUsers = chat.api.filter((m) => m.role === 'user').length;
  if (displayUsers === apiUsers) {
    let seen = -1;
    for (let i = 0; i < chat.api.length; i++) {
      if (chat.api[i].role !== 'user') continue;
      seen += 1;
      if (seen === userOrdinal) {
        return chat.api.slice(0, includeThatUser ? i + 1 : i);
      }
    }
  }
  return keptMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
}

/**
 * Chat truncated to just before one user message (edit & resend):
 * that message and everything after it are removed from both the
 * display list and the api history. Null when the id is not a user
 * message in this chat. The original chat is not mutated.
 */
export function truncateChatBeforeUserMessage(
  chat: Chat,
  messageId: string,
): Chat | null {
  const idx = chat.messages.findIndex((m) => m.id === messageId);
  if (idx < 0 || chat.messages[idx].role !== 'user') return null;
  const userOrdinal = chat.messages
    .slice(0, idx)
    .filter((m) => m.role === 'user').length;
  const kept = chat.messages.slice(0, idx);
  return { ...chat, messages: kept, api: apiUpToUserOrdinal(chat, kept, userOrdinal, false) };
}

/**
 * Chat truncated to just after its last user message (regenerate):
 * the last user turn stays, the reply (and any tool chips/results
 * after it) is removed so the model answers that turn again. Null
 * when the chat has no user message. Original is not mutated.
 */
export function truncateChatAfterLastUserMessage(chat: Chat): Chat | null {
  let idx = -1;
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    if (chat.messages[i].role === 'user') { idx = i; break; }
  }
  if (idx < 0) return null;
  const userOrdinal = chat.messages
    .slice(0, idx)
    .filter((m) => m.role === 'user').length;
  const kept = chat.messages.slice(0, idx + 1);
  return { ...chat, messages: kept, api: apiUpToUserOrdinal(chat, kept, userOrdinal, true) };
}

/**
 * Drop a trailing assistant tool_calls entry whose tool results never
 * landed (Stop pressed mid-tool-round). Providers reject a history
 * where tool_calls are not followed by tool results, so a stopped
 * chat must not carry that dangling entry into the next send.
 */
export function dropDanglingToolCalls(api: ApiMessage[]): ApiMessage[] {
  let end = api.length;
  let preserved: ApiMessage | null = null;
  // Trailing tool results belong to the calls before them; only an
  // assistant tool_calls entry at the very end (or followed only by
  // fewer results than calls) is dangling. Its plain text, if any,
  // is kept as a normal assistant entry.
  while (end > 0) {
    const last = api[end - 1];
    if (last.role === 'assistant' && (last.tool_calls?.length ?? 0) > 0) {
      if (last.content.trim()) {
        preserved = { role: 'assistant', content: last.content };
      }
      end -= 1;
      break;
    }
    if (last.role === 'tool') {
      // Count the run of tool results and the calls they answer.
      let runStart = end;
      while (runStart > 0 && api[runStart - 1].role === 'tool') runStart -= 1;
      const caller = api[runStart - 1];
      const calls = caller?.role === 'assistant' ? caller.tool_calls?.length ?? 0 : 0;
      if (calls > end - runStart) {
        if (caller?.content.trim()) {
          preserved = { role: 'assistant', content: caller.content };
        }
        end = runStart - 1;
      }
    }
    break;
  }
  if (end === api.length && !preserved) return api;
  const kept = api.slice(0, end);
  return preserved ? [...kept, preserved] : kept;
}

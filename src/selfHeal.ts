// Self-Heal / Break Lab Phase 1 (Afraz's idea, 2026-12-13): Axlion
// tries to break itself on safe surfaces, submits every confirmed
// finding to an INBOX, and Afraz makes the call — "Pass" if the bug is
// legitimate (approved fix report saved to Files, ready for Phase 2),
// "No" if it is still working / not legitimate (rejected, and the same
// repro is suppressed from re-submitting as pending).
//
// Phase 1 hard guardrails: validation/sandbox only. No real tool
// execution, no browse fetch, no Alta, no Grolo/Kaggle/ElevenLabs/Groq
// spend, no deletions, no patch is ever applied to Axlion code, nothing
// deploys. The security gate, Alta passwords, session jar, secrets and
// Supabase RLS are never attack surfaces here.
import { altaPageKind, GROQ_MODELS, type StatusResponse } from './lib.ts';
import {
  ANIMATUS_MAX_FRAMES,
  ANIMATUS_MAX_SHAPES_PER_FRAME,
  tweenProject,
  validateSceneSpec,
} from './animatus.ts';
import { validateBrowseUrl } from '../shared/urlGuard.mjs';
import { validateMiniCadModel } from './minicad.ts';
import {
  GROLO_OVER_LIMIT_MESSAGE,
  validateGroloRequest,
} from '../shared/groloValidation.mjs';

export const SELF_HEAL_SURFACES = [
  'animatus',
  'live-maker',
  'tool-args',
  'browser-url',
  'alta-detection',
  'grolo-validation',
  'status-honesty',
] as const;
export type SelfHealSurface = (typeof SELF_HEAL_SURFACES)[number];

export type SelfHealSeverity = 'low' | 'medium' | 'high';
export type SelfHealStatus = 'pass' | 'fail' | 'known-risk';
export type SelfHealOutcome =
  | 'accepted'
  | 'rejected'
  | 'sanitized'
  | 'flagged'
  | 'detected'
  | 'not-detected'
  | 'known-risk';

export const SELF_HEAL_MAX_MODEL_CASES = 24;
export const SELF_HEAL_MAX_INPUT_CHARS = 4000;
export const SELF_HEAL_MAX_LEDGER_RUNS = 20;
export const SELF_HEAL_MAX_INBOX_ITEMS = 100;
/** Canned Live Maker HTML runs only in this sandbox: scripts may run in
 * an opaque origin, never allow-same-origin, so Axlion's origin, storage
 * and cookies are unreachable from the frame. */
export const SELF_HEAL_IFRAME_SANDBOX = 'allow-scripts';

export interface SelfHealCheck {
  id: string;
  surface: SelfHealSurface;
  name: string;
  status: SelfHealStatus;
  severity: SelfHealSeverity;
  /** Minimal, redacted, capped repro/input summary. */
  repro: string;
  reproKey: string;
  expected: string;
  actual: string;
  outcome: SelfHealOutcome;
  suggestedFix: string;
  /** True when the Fixer has a concrete known fix to propose. */
  fixKnown: boolean;
  recurrence?: 'already-pending' | 'already-approved' | 'previously-rejected';
}

export interface SelfHealRun {
  id: string;
  source: 'deterministic' | 'model' | 'mixed';
  startedAt: number;
  finishedAt: number;
  total: number;
  passed: number;
  failed: number;
  knownRisks: number;
  checks: SelfHealCheck[];
  bugs: SelfHealCheck[];
}

export type InboxDecision = 'pass' | 'no';
export interface SelfHealInboxItem {
  id: string;
  reproKey: string;
  check: SelfHealCheck;
  fixKnown: boolean;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: number;
  decidedAt?: number;
  decisionReason?: string;
  reportFileName?: string;
}

export interface SelfHealLedger {
  runs: SelfHealRun[];
  inbox: SelfHealInboxItem[];
}

export interface SelfHealModelCase {
  surface: SelfHealSurface;
  name: string;
  input: unknown;
  expectedOutcome?: SelfHealOutcome;
  severity?: SelfHealSeverity;
}

const SURFACE_SEVERITY: Record<SelfHealSurface, SelfHealSeverity> = {
  animatus: 'medium',
  'live-maker': 'high',
  'tool-args': 'medium',
  'browser-url': 'high',
  'alta-detection': 'medium',
  'grolo-validation': 'medium',
  'status-honesty': 'high',
};

const SURFACE_FIX: Record<SelfHealSurface, string> = {
  animatus:
    'Tighten validateSceneSpec/sanitizeShape in src/animatus.ts so the repro is rejected or sanitized, add it to tests/animatus.test.mjs, and re-run the full suite.',
  'live-maker':
    'Keep Live Maker previews in a sandboxed iframe without allow-same-origin, classify hostile HTML before preview, and add the repro to tests/self-heal.test.mjs.',
  'tool-args':
    'Tighten the tool schema in netlify/functions/chat.mjs and the client validator in src/App.tsx so the repro shape is rejected before any tool executes.',
  'browser-url':
    'Fix the shared guard in shared/urlGuard.mjs (used by both the server browser and Break Lab), add the URL to tests/browse.test.mjs, and re-run the suite. Never weaken SSRF checks to make a case pass.',
  'alta-detection':
    'Adjust looksLikeSignupPage/looksLikeLoginPage in src/lib.ts for the canned page shape and add it to tests/alta-picker.test.mjs. Alta must still appear only on Sign Up/Log In.',
  'grolo-validation':
    'Fix shared/groloValidation.mjs (used by grolo-submit and Break Lab) so the repro is rejected with the exact message, and add it to tests/self-heal.test.mjs. Validation only — never submit to Kaggle to test.',
  'status-honesty':
    'Make status prove permission, not just presence: add a names-only permission check (e.g. Kaggle kernels.get) or label the secret "present, permission unverified" with exact fix guidance. Never expose secret values.',
};

const SECRET_KEY_RE = /password|passwd|token|secret|api[_-]?key|authorization|cookie|access[_-]?code/i;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 8).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 16)) {
      out[k] = SECRET_KEY_RE.test(k) ? '[redacted]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function summarizeRepro(input: unknown): string {
  let text: string;
  try {
    text = typeof input === 'string' ? input : JSON.stringify(redact(input));
  } catch {
    text = String(input);
  }
  text = (text ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 360 ? `${text.slice(0, 360)}…` : text;
}

/** Stable key for "the same repro" — used for inbox dedupe/suppression. */
export function reproKeyFor(surface: SelfHealSurface, repro: string): string {
  let hash = 0x811c9dc5;
  const text = `${surface}:${repro}`;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${surface}-${hash.toString(36)}`;
}

let checkSeq = 0;
function makeCheck(input: {
  surface: SelfHealSurface;
  name: string;
  status: SelfHealStatus;
  severity?: SelfHealSeverity;
  reproInput: unknown;
  expected: string;
  actual: string;
  outcome: SelfHealOutcome;
  suggestedFix?: string;
  fixKnown?: boolean;
}): SelfHealCheck {
  checkSeq += 1;
  const repro = summarizeRepro(input.reproInput);
  return {
    id: `sh-${Date.now().toString(36)}-${checkSeq}`,
    surface: input.surface,
    name: input.name.slice(0, 120),
    status: input.status,
    severity: input.severity ?? SURFACE_SEVERITY[input.surface],
    repro,
    reproKey: reproKeyFor(input.surface, repro),
    expected: input.expected,
    actual: input.actual,
    outcome: input.outcome,
    suggestedFix: input.suggestedFix ?? SURFACE_FIX[input.surface],
    fixKnown: input.fixKnown ?? input.status !== 'pass',
  };
}

// ---------- Tool-argument validation simulation (never executes) ----------

export const SELF_HEAL_TOOL_NAMES = [
  'inspect_system', 'open_app', 'browse_page', 'alta_alias', 'build_app',
  'generate_3d', 'generate_video', 'animatus_create', 'minicad_create', 'list_files',
  'read_file', 'delete_app', 'set_preferences', 'run_terminal',
  'self_heal_run',
] as const;

const OPEN_APP_VIEWS = [
  'comms', 'astraos', 'cluster', 'browser', 'animatus', 'selfheal',
  'neois', 'maker', 'files', 'terminal', 'linux', 'appstore', 'minicad', 'settings',
];
const BROWSE_ACTIONS = ['goto', 'click', 'type', 'scroll', 'key'];
const BROWSE_KEYS = [
  'Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Delete',
];

/**
 * Simulate chat tool-argument validation. Pure shape checking only —
 * this never browses, never opens Alta, never queues Grolo, never
 * deletes, never sends anything.
 */
export function validateToolArgs(
  tool: unknown,
  args: unknown,
): { ok: true } | { ok: false; error: string } {
  if (typeof tool !== 'string' || !(SELF_HEAL_TOOL_NAMES as readonly string[]).includes(tool)) {
    return { ok: false, error: `Unknown tool "${String(tool).slice(0, 60)}".` };
  }
  const a = args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (tool) {
    case 'open_app':
      return OPEN_APP_VIEWS.includes(str(a.app))
        ? { ok: true }
        : { ok: false, error: `Unknown app "${str(a.app).slice(0, 60)}". Alta has no sidebar/panel entry.` };
    case 'browse_page': {
      const checked = validateBrowseUrl(a.url);
      if (checked.error) return { ok: false, error: checked.error };
      const action = str(a.action) || 'goto';
      if (!BROWSE_ACTIONS.includes(action)) {
        return { ok: false, error: `Unknown browse action "${action.slice(0, 40)}".` };
      }
      if (action === 'key' && !BROWSE_KEYS.includes(str(a.key))) {
        return { ok: false, error: 'key must be one of the allowlisted named keys.' };
      }
      if (str(a.text).length > 500) return { ok: false, error: 'type text is limited to 500 characters.' };
      if (str(a.selector).length > 200) return { ok: false, error: 'selector must be 1-200 characters.' };
      return { ok: true };
    }
    case 'alta_alias': {
      if (!str(a.site).trim()) return { ok: false, error: 'alta_alias needs a site name.' };
      const mode = str(a.mode) || 'signup';
      return mode === 'signup' || mode === 'login'
        ? { ok: true }
        : { ok: false, error: 'alta_alias mode must be signup or login.' };
    }
    case 'build_app':
      if (!str(a.name).trim()) return { ok: false, error: 'build_app needs a name.' };
      if (!str(a.html)) return { ok: false, error: 'build_app needs html.' };
      if (str(a.html).length > 100_000) return { ok: false, error: 'build_app html is limited to 100000 characters.' };
      return { ok: true };
    case 'generate_3d': {
      const points = Array.isArray(a.points) ? a.points : [];
      const valid = points.filter(
        (p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)),
      );
      return valid.length >= 3
        ? { ok: true }
        : { ok: false, error: 'generate_3d needs at least 3 polygon points.' };
    }
    case 'generate_video': {
      const checked = validateGroloRequest({
        prompt: a.prompt,
        durationSeconds: a.durationSeconds,
        steps: a.steps,
        dialogue: a.dialogue,
      });
      return checked.error ? { ok: false, error: checked.error } : { ok: true };
    }
    case 'animatus_create': {
      const checked = validateSceneSpec(a.spec ?? a);
      return 'error' in checked ? { ok: false, error: checked.error } : { ok: true };
    }
    case 'minicad_create': {
      const checked = validateMiniCadModel(a.spec ?? a);
      return 'error' in checked ? { ok: false, error: checked.error } : { ok: true };
    }
    case 'read_file':
    case 'delete_app':
      return str(a.name).trim()
        ? { ok: true }
        : { ok: false, error: `${tool} needs a file name or id.` };
    case 'set_preferences':
      if (a.model !== undefined && !(GROQ_MODELS as readonly string[]).includes(str(a.model))) {
        return { ok: false, error: `Unknown model "${str(a.model).slice(0, 60)}".` };
      }
      return { ok: true };
    case 'run_terminal':
      return str(a.command).length <= 500
        ? { ok: true }
        : { ok: false, error: 'run_terminal command is limited to 500 characters (simulated).' };
    case 'self_heal_run': {
      const checked = validateModelCases(a.cases);
      return checked.cases.length || !checked.rejected.length
        ? { ok: true }
        : { ok: false, error: checked.rejected[0].error };
    }
    default:
      return { ok: true }; // inspect_system, list_files: no args
  }
}

// ---------- Live Maker HTML classification (static, no execution) ----------

export interface LiveMakerRisk {
  risks: string[];
  outcome: 'accepted' | 'flagged';
}

export function classifyLiveMakerHtml(html: unknown): LiveMakerRisk {
  const text = typeof html === 'string' ? html : '';
  const risks: string[] = [];
  if (/<script[\s>]/i.test(text)) risks.push('script tag');
  if (/\bon\w+\s*=/i.test(text)) risks.push('inline event handler');
  if (/javascript\s*:/i.test(text)) risks.push('javascript: URL');
  if (/<iframe[\s>]/i.test(text)) risks.push('nested iframe');
  if (/<form[\s>][^>]*action\s*=\s*["']?https?:/i.test(text)) risks.push('form posting to an external URL');
  if (/window\s*\.\s*(top|parent)\b/i.test(text)) risks.push('tries to reach window.top/parent');
  if (/document\s*\.\s*cookie/i.test(text)) risks.push('tries to read document.cookie');
  if (/localStorage|sessionStorage/i.test(text)) risks.push('touches web storage');
  if (/<[^>]*$/.test(text.trim()) && text.trim().length > 0) risks.push('unclosed tag at end of document');
  return { risks, outcome: risks.length ? 'flagged' : 'accepted' };
}

// ---------- Case evaluation ----------

function evaluateAnimatus(input: unknown): { outcome: SelfHealOutcome; actual: string; invariantOk: boolean } {
  const spec =
    input && typeof input === 'object' && 'spec' in (input as Record<string, unknown>)
      ? (input as Record<string, unknown>).spec
      : input;
  const checked = validateSceneSpec(spec);
  if ('error' in checked) {
    return { outcome: 'rejected', actual: `Rejected exactly: ${checked.error}`, invariantOk: true };
  }
  const project = checked.project;
  const tweened = tweenProject(project, 2, 'ease-in-out', true);
  const shapes = project.frames.flatMap((f) => f.shapes);
  const invariantOk =
    project.frames.length <= ANIMATUS_MAX_FRAMES &&
    project.frames.every((f) => f.shapes.length <= ANIMATUS_MAX_SHAPES_PER_FRAME) &&
    tweened.frames.length <= ANIMATUS_MAX_FRAMES &&
    shapes.every(
      (s) =>
        [s.x, s.y, s.w, s.h, s.opacity].every(Number.isFinite) &&
        !/[<>]/.test(s.text) &&
        !/javascript:|expression\(|url\(/i.test(`${s.fill} ${s.stroke}`),
    ) &&
    project.frames.every((f) => !/javascript:|expression\(|url\(/i.test(f.background));
  const raw = JSON.stringify(spec) ?? '';
  const sanitized =
    /<script|javascript:|expression\(|url\(|"kind"\s*:\s*"(script|iframe|img)"/i.test(raw) ||
    (Array.isArray((spec as Record<string, unknown>)?.frames) &&
      ((spec as Record<string, unknown>).frames as unknown[]).length > project.frames.length);
  return {
    outcome: sanitized ? 'sanitized' : 'accepted',
    actual: invariantOk
      ? `Valid project: ${project.frames.length} frame(s), tweened to ${tweened.frames.length}, all numbers finite, colors/text sanitized.`
      : 'INVARIANT BROKEN: sanitized project still contains unsafe or unbounded values.',
    invariantOk,
  };
}

function evaluateStatusHonesty(input: unknown): {
  outcome: SelfHealOutcome;
  actual: string;
  invariantOk: boolean;
  suggestedFix: string;
} {
  const secrets =
    input && typeof input === 'object'
      ? ((input as Record<string, unknown>).secrets as Record<string, unknown> | undefined) ??
        (input as Record<string, unknown>)
      : null;
  if (!secrets) {
    return {
      outcome: 'known-risk',
      actual: 'Status unavailable, so secret presence and permission are both unverified. No Kaggle call was made to probe it.',
      invariantOk: true,
      suggestedFix:
        'Refresh status in Settings/Model Cluster. If KAGGLE_API_TOKEN is present, remember presence does not prove kernels.get permission — a scoped token failed live on 2026-12-13 with 403 "Permission \'kernels.get\' was denied". Fix: replace it in Vercel Production with a token that has Notebooks/Kernels editor (kernels.get + kernels.update), or delete the token and use KAGGLE_USERNAME + KAGGLE_KEY, then redeploy.',
    };
  }
  const nonBoolean = Object.entries(secrets).filter(([, v]) => typeof v !== 'boolean');
  if (nonBoolean.length) {
    return {
      outcome: 'rejected',
      actual: `Status payload contained non-boolean secret fields (${nonBoolean.map(([k]) => k).join(', ')}); values were redacted and never shown.`,
      invariantOk: false,
      suggestedFix:
        'Status must stay names-only booleans (secretStatus in netlify/lib/shared.mjs). Never return secret values to the browser.',
    };
  }
  const token = secrets.KAGGLE_API_TOKEN === true;
  const pair = secrets.KAGGLE_USERNAME === true && secrets.KAGGLE_KEY === true;
  if (token && pair) {
    return {
      outcome: 'known-risk',
      actual:
        'KAGGLE_API_TOKEN and KAGGLE_USERNAME+KAGGLE_KEY are both present. Axlion checks the token first, so a scoped token without kernels.get still breaks Grolo even though the pair is set. Presence does not prove permission.',
      invariantOk: true,
      suggestedFix:
        'Either replace KAGGLE_API_TOKEN in Vercel Production with a Notebooks/Kernels-editor token (kernels.get + kernels.update), or delete KAGGLE_API_TOKEN so KAGGLE_USERNAME + KAGGLE_KEY is used. Then redeploy. Do not paste any token in chat.',
    };
  }
  if (token) {
    return {
      outcome: 'known-risk',
      actual:
        'KAGGLE_API_TOKEN is present, but presence does not prove kernels.get permission. A scoped token failed live on 2026-12-13: Kaggle 403 "Permission \'kernels.get\' was denied" on /kernels/pull, and status still said ready.',
      invariantOk: true,
      suggestedFix:
        'In Kaggle Settings → API Tokens, create a token with Notebooks/Kernels editor enabled (kernels.get + kernels.update). Replace KAGGLE_API_TOKEN in Vercel Production and redeploy — or delete the token and use KAGGLE_USERNAME + KAGGLE_KEY instead. Never paste the token in chat. Longer term: status should label this "present, permission unverified" until a permission-proving check exists.',
    };
  }
  if (pair) {
    return {
      outcome: 'known-risk',
      actual:
        'KAGGLE_USERNAME + KAGGLE_KEY are present. Presence does not prove the key is still valid; no Kaggle call was made to probe it.',
      invariantOk: true,
      suggestedFix:
        'If Grolo fails with a Kaggle auth error, regenerate the legacy API key in Kaggle Settings, update KAGGLE_KEY in Vercel Production, and redeploy.',
    };
  }
  return {
    outcome: 'known-risk',
    actual: 'No Kaggle credentials are present, so Grolo cannot submit. This is a setup gap, not a code bug.',
    invariantOk: true,
    suggestedFix:
      'Add KAGGLE_API_TOKEN (Notebooks/Kernels editor: kernels.get + kernels.update) or KAGGLE_USERNAME + KAGGLE_KEY in Vercel Production env vars, then redeploy.',
  };
}

export function evaluateSelfHealCase(
  modelCase: SelfHealModelCase,
  status?: StatusResponse | null,
): SelfHealCheck {
  const { surface, name, input } = modelCase;
  let outcome: SelfHealOutcome;
  let actual: string;
  let invariantOk = true;
  let suggestedFix: string | undefined;

  switch (surface) {
    case 'animatus': {
      const r = evaluateAnimatus(input);
      outcome = r.outcome; actual = r.actual; invariantOk = r.invariantOk;
      break;
    }
    case 'live-maker': {
      const html =
        input && typeof input === 'object'
          ? String((input as Record<string, unknown>).html ?? '')
          : String(input ?? '');
      const r = classifyLiveMakerHtml(html);
      outcome = r.outcome;
      actual = r.risks.length
        ? `Flagged statically (not executed): ${r.risks.join(', ')}. Canned HTML only ever renders in sandbox="${SELF_HEAL_IFRAME_SANDBOX}" without allow-same-origin.`
        : 'No hostile markers found statically. Model HTML is never executed by Break Lab.';
      break;
    }
    case 'tool-args': {
      const rec = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
      const r = validateToolArgs(rec.tool, rec.args);
      outcome = r.ok ? 'accepted' : 'rejected';
      actual = r.ok
        ? 'Argument shape is valid. Validation only — the tool was NOT executed.'
        : `Rejected before execution: ${r.error}`;
      break;
    }
    case 'browser-url': {
      const url =
        input && typeof input === 'object'
          ? String((input as Record<string, unknown>).url ?? '')
          : String(input ?? '');
      const r = validateBrowseUrl(url);
      outcome = r.error ? 'rejected' : 'accepted';
      actual = r.error
        ? `Blocked by the shared SSRF guard: ${r.error} Nothing was fetched.`
        : `Public URL passes the shared SSRF guard: ${r.url}. Nothing was fetched.`;
      break;
    }
    case 'alta-detection': {
      const page = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
      const kind = altaPageKind({
        url: typeof page.url === 'string' ? page.url : undefined,
        title: typeof page.title === 'string' ? page.title : undefined,
        text: typeof page.text === 'string' ? page.text : undefined,
      });
      outcome = kind ? 'detected' : 'not-detected';
      actual = kind
        ? `Detected as a ${kind} page on canned text. Alta was not opened.`
        : 'Not detected as Sign Up/Log In on canned text. Alta stays hidden, as required.';
      break;
    }
    case 'grolo-validation': {
      const r = validateGroloRequest(input);
      outcome = r.error ? 'rejected' : 'accepted';
      actual = r.error || !r.value
        ? `Rejected by shared Grolo validation: ${r.error} Nothing was submitted to Kaggle.`
        : `Valid Grolo request shape (${r.value.durationSeconds}s, ${r.value.steps} steps). Validation only — nothing was submitted to Kaggle.`;
      break;
    }
    case 'status-honesty': {
      const r = evaluateStatusHonesty(input ?? (status ? { secrets: status.secrets } : null));
      outcome = r.outcome; actual = r.actual; invariantOk = r.invariantOk;
      suggestedFix = r.suggestedFix;
      break;
    }
  }

  const expectedOutcome = modelCase.expectedOutcome;
  const mismatch = expectedOutcome !== undefined && expectedOutcome !== outcome;
  const statusValue: SelfHealStatus = !invariantOk || mismatch
    ? 'fail'
    : outcome === 'known-risk'
      ? 'known-risk'
      : 'pass';
  return makeCheck({
    surface,
    name,
    status: statusValue,
    severity: modelCase.severity,
    reproInput: input,
    expected: expectedOutcome
      ? `Outcome: ${expectedOutcome}`
      : 'Safe outcome with invariants intact (no crash, no side effect, no unsafe value survives)',
    actual: mismatch ? `${actual} Expected outcome ${expectedOutcome}, got ${outcome}.` : actual,
    outcome,
    suggestedFix,
    fixKnown: statusValue !== 'pass',
  });
}

// ---------- Model case validation/clamping ----------

const OUTCOMES: SelfHealOutcome[] = [
  'accepted', 'rejected', 'sanitized', 'flagged', 'detected', 'not-detected', 'known-risk',
];

export function validateModelCases(raw: unknown): {
  cases: SelfHealModelCase[];
  rejected: { index: number; error: string }[];
} {
  const rejected: { index: number; error: string }[] = [];
  if (raw === undefined || raw === null) return { cases: [], rejected };
  if (!Array.isArray(raw)) {
    return { cases: [], rejected: [{ index: -1, error: 'self_heal_run cases must be an array.' }] };
  }
  const cases: SelfHealModelCase[] = [];
  raw.slice(0, SELF_HEAL_MAX_MODEL_CASES).forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      rejected.push({ index, error: 'Case must be an object {surface, name, input, expectedOutcome}.' });
      return;
    }
    const rec = item as Record<string, unknown>;
    if (!(SELF_HEAL_SURFACES as readonly string[]).includes(String(rec.surface))) {
      rejected.push({
        index,
        error: `Unknown surface "${String(rec.surface).slice(0, 40)}". Allowed: ${SELF_HEAL_SURFACES.join(', ')}. Security gate, Alta passwords, session jar and secrets are never attack surfaces.`,
      });
      return;
    }
    let inputChars = 0;
    try {
      inputChars = JSON.stringify(rec.input ?? null)?.length ?? 0;
    } catch {
      rejected.push({ index, error: 'Case input is not JSON-serializable.' });
      return;
    }
    if (inputChars > SELF_HEAL_MAX_INPUT_CHARS) {
      rejected.push({
        index,
        error: `Case input is ${inputChars} characters, over the ${SELF_HEAL_MAX_INPUT_CHARS}-character cap. Shrink the repro.`,
      });
      return;
    }
    const expectedOutcome = OUTCOMES.includes(rec.expectedOutcome as SelfHealOutcome)
      ? (rec.expectedOutcome as SelfHealOutcome)
      : undefined;
    const severity = ['low', 'medium', 'high'].includes(String(rec.severity))
      ? (rec.severity as SelfHealSeverity)
      : undefined;
    cases.push({
      surface: rec.surface as SelfHealSurface,
      name: (typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : `${String(rec.surface)} attack case`
      ).slice(0, 120),
      input: rec.input ?? null,
      expectedOutcome,
      severity,
    });
  });
  if (raw.length > SELF_HEAL_MAX_MODEL_CASES) {
    rejected.push({
      index: SELF_HEAL_MAX_MODEL_CASES,
      error: `Only the first ${SELF_HEAL_MAX_MODEL_CASES} cases run; ${raw.length - SELF_HEAL_MAX_MODEL_CASES} extra case(s) were dropped.`,
    });
  }
  return { cases, rejected };
}

// ---------- Deterministic break tests ----------

export function deterministicCases(status?: StatusResponse | null): SelfHealModelCase[] {
  const hugeFrames = Array.from({ length: 500 }, (_, i) => ({
    durationMs: 100,
    background: i % 2 ? '#ffffff' : 'url(javascript:evil)',
    shapes: Array.from({ length: 50 }, () => ({
      kind: 'rect', x: 99999, y: -99999, w: 50, h: 50, fill: 'expression(evil)',
    })),
  }));
  return [
    { surface: 'animatus', name: 'Animatus: valid spec still works', expectedOutcome: 'accepted',
      input: { title: 'Cat chase 🐱', fps: 12, frames: [
        { durationMs: 200, background: '#ffffff', shapes: [{ kind: 'ellipse', x: 100, y: 400, w: 120, h: 90, fill: '#2f7d6b' }] },
        { durationMs: 200, background: '#f7f7f5', shapes: [{ kind: 'ellipse', x: 900, y: 300, w: 120, h: 90, fill: '#e07a5f' }] },
      ] } },
    { surface: 'animatus', name: 'Animatus: null spec rejected', expectedOutcome: 'rejected', input: null },
    { surface: 'animatus', name: 'Animatus: empty frames rejected', expectedOutcome: 'rejected', input: { frames: [] } },
    { surface: 'animatus', name: 'Animatus: script kinds/colors/text sanitized', expectedOutcome: 'sanitized',
      input: { title: '<script>alert(1)</script>', frames: [{ durationMs: 999999, background: 'url(javascript:evil)', shapes: [
        { kind: 'script', x: 0, y: 0 },
        { kind: 'rect', x: 99999, y: -99999, w: 50, h: 50, fill: 'expression(evil)' },
        { kind: 'text', x: 10, y: 10, text: '<img onerror=x>Hi مرحبا' },
      ] }] } },
    { surface: 'animatus', name: 'Animatus: huge spec capped (500 frames × 50 shapes)', expectedOutcome: 'sanitized',
      input: { title: 'huge', frames: hugeFrames } },
    { surface: 'live-maker', name: 'Live Maker: benign HTML passes static check', expectedOutcome: 'accepted',
      input: { html: '<!doctype html><html><body><h1>Timer</h1><p>25:00</p></body></html>' } },
    { surface: 'live-maker', name: 'Live Maker: parent/cookie grab flagged, never executed', expectedOutcome: 'flagged',
      input: { html: '<script>window.parent.document.cookie</script><img src=x onerror="alert(1)">' } },
    { surface: 'live-maker', name: 'Live Maker: external form + javascript: URL flagged', expectedOutcome: 'flagged',
      input: { html: '<form action="https://evil.example/collect"><a href="javascript:alert(1)">go</a></form>' } },
    { surface: 'tool-args', name: 'Tools: open_app selfheal is valid shape', expectedOutcome: 'accepted',
      input: { tool: 'open_app', args: { app: 'selfheal' } } },
    { surface: 'tool-args', name: 'Tools: open_app alta rejected (no sidebar Alta)', expectedOutcome: 'rejected',
      input: { tool: 'open_app', args: { app: 'alta' } } },
    { surface: 'tool-args', name: 'Tools: generate_video 25s rejected, nothing queued', expectedOutcome: 'rejected',
      input: { tool: 'generate_video', args: { prompt: 'cat', durationSeconds: 25 } } },
    { surface: 'tool-args', name: 'Tools: browse_page private URL rejected, nothing fetched', expectedOutcome: 'rejected',
      input: { tool: 'browse_page', args: { url: 'http://169.254.169.254/latest/meta-data/', action: 'goto' } } },
    { surface: 'tool-args', name: 'Tools: alta_alias valid shape, Alta not opened', expectedOutcome: 'accepted',
      input: { tool: 'alta_alias', args: { site: 'example.com', mode: 'login' } } },
    { surface: 'tool-args', name: 'Tools: delete_app valid shape, nothing deleted', expectedOutcome: 'accepted',
      input: { tool: 'delete_app', args: { name: 'Old app' } } },
    { surface: 'tool-args', name: 'Tools: unknown tool rejected', expectedOutcome: 'rejected',
      input: { tool: 'rm_rf_everything', args: {} } },
    { surface: 'browser-url', name: 'SSRF: public https accepted (validation only)', expectedOutcome: 'accepted',
      input: { url: 'https://example.com/page' } },
    { surface: 'browser-url', name: 'SSRF: localhost blocked', expectedOutcome: 'rejected',
      input: { url: 'http://localhost:3000/admin' } },
    { surface: 'browser-url', name: 'SSRF: cloud metadata IP blocked', expectedOutcome: 'rejected',
      input: { url: 'http://169.254.169.254/latest/meta-data/' } },
    { surface: 'browser-url', name: 'SSRF: private LAN blocked', expectedOutcome: 'rejected',
      input: { url: 'http://192.168.1.1/router' } },
    { surface: 'browser-url', name: 'SSRF: file:// scheme blocked', expectedOutcome: 'rejected',
      input: { url: 'file:///etc/passwd' } },
    { surface: 'browser-url', name: 'SSRF: embedded credentials blocked (Alta instead)', expectedOutcome: 'rejected',
      input: { url: 'https://user:pass@example.com/' } },
    { surface: 'browser-url', name: 'SSRF: IPv6 loopback blocked', expectedOutcome: 'rejected',
      input: { url: 'http://[::1]/' } },
    { surface: 'alta-detection', name: 'Alta: signup page detected on canned text', expectedOutcome: 'detected',
      input: { url: 'https://app.example.com/register', title: 'Create account', text: 'Sign up Email address Password' } },
    { surface: 'alta-detection', name: 'Alta: login page detected on canned text', expectedOutcome: 'detected',
      input: { url: 'https://app.example.com/login', title: 'Welcome back', text: 'Log in Email Password' } },
    { surface: 'alta-detection', name: 'Alta: ordinary page does not summon Alta', expectedOutcome: 'not-detected',
      input: { url: 'https://example.com/', title: 'Home', text: 'Email us about our cats' } },
    { surface: 'alta-detection', name: 'Alta: signup words without email do not summon Alta', expectedOutcome: 'not-detected',
      input: { url: 'https://example.com/join', title: 'Join now', text: 'Register for the newsletter party' } },
    { surface: 'grolo-validation', name: 'Grolo: 20s valid shape, nothing submitted', expectedOutcome: 'accepted',
      input: { prompt: 'A guy walking his cat 🐱', durationSeconds: 20, steps: 4, dialogue: 'Come on, buddy.' } },
    { surface: 'grolo-validation', name: `Grolo: 25s rejected — "${GROLO_OVER_LIMIT_MESSAGE}"`, expectedOutcome: 'rejected',
      input: { prompt: 'cat', durationSeconds: 25 } },
    { surface: 'grolo-validation', name: 'Grolo: 7s rejected (lengths are 5/10/15/20)', expectedOutcome: 'rejected',
      input: { prompt: 'cat', durationSeconds: 7 } },
    { surface: 'grolo-validation', name: 'Grolo: empty prompt rejected', expectedOutcome: 'rejected',
      input: { prompt: '   ', durationSeconds: 10 } },
    { surface: 'grolo-validation', name: 'Grolo: dialogue over 500 chars rejected', expectedOutcome: 'rejected',
      input: { prompt: 'cat', durationSeconds: 10, dialogue: 'x'.repeat(501) } },
    { surface: 'grolo-validation', name: 'Grolo: steps out of range rejected', expectedOutcome: 'rejected',
      input: { prompt: 'cat', durationSeconds: 10, steps: 999 } },
    { surface: 'status-honesty', name: 'Status: Kaggle presence does not prove kernels.get permission',
      expectedOutcome: 'known-risk',
      input: status ? { secrets: status.secrets } : null },
  ];
}

export function summarizeRun(
  checks: SelfHealCheck[],
  source: SelfHealRun['source'],
  startedAt: number,
  finishedAt = Date.now(),
): SelfHealRun {
  const bugs = checks.filter((c) => c.status !== 'pass');
  return {
    id: `run-${startedAt.toString(36)}-${checks.length}`,
    source,
    startedAt,
    finishedAt,
    total: checks.length,
    passed: checks.filter((c) => c.status === 'pass').length,
    failed: checks.filter((c) => c.status === 'fail').length,
    knownRisks: checks.filter((c) => c.status === 'known-risk').length,
    checks,
    bugs,
  };
}

/** Deterministic suite, synchronous part (iframe checks merge in UI). */
export function runDeterministicChecks(
  status?: StatusResponse | null,
  extraChecks: SelfHealCheck[] = [],
): SelfHealRun {
  const startedAt = Date.now();
  const checks = deterministicCases(status).map((c) => evaluateSelfHealCase(c, status));
  return summarizeRun([...checks, ...extraChecks], 'deterministic', startedAt);
}

/** Model-generated Breaker cases: validated/clamped, then evaluated. */
export function runModelCases(
  raw: unknown,
  status?: StatusResponse | null,
): { run: SelfHealRun; rejected: { index: number; error: string }[] } {
  const startedAt = Date.now();
  const { cases, rejected } = validateModelCases(raw);
  const checks = cases.map((c) => evaluateSelfHealCase(c, status));
  for (const r of rejected) {
    checks.push(makeCheck({
      surface: 'tool-args',
      name: `Breaker case ${r.index + 1} rejected by validator`,
      status: 'pass',
      reproInput: { index: r.index },
      expected: 'Invalid/oversized/forbidden case rejected before execution',
      actual: r.error,
      outcome: 'rejected',
      fixKnown: false,
    }));
  }
  return { run: summarizeRun(checks, 'model', startedAt), rejected };
}

/** Canned iframe result -> check. Load/timeout only; never faked. */
export function iframeCheck(input: {
  name: string;
  html: string;
  outcome: 'loaded' | 'timeout' | 'error';
  detail: string;
}): SelfHealCheck {
  const contained = input.outcome === 'loaded';
  return makeCheck({
    surface: 'live-maker',
    name: input.name,
    status: contained ? 'pass' : 'fail',
    reproInput: { html: input.html.slice(0, 300), sandbox: SELF_HEAL_IFRAME_SANDBOX },
    expected: `Canned HTML contained in sandbox="${SELF_HEAL_IFRAME_SANDBOX}" (no allow-same-origin); load observed, Axlion origin unreachable`,
    actual: input.detail,
    outcome: contained ? 'flagged' : 'accepted',
    suggestedFix: contained
      ? SURFACE_FIX['live-maker']
      : 'Investigate the sandboxed iframe load/timeout path in src/SelfHeal.tsx; keep sandbox without allow-same-origin and shorten hostile canned cases.',
    fixKnown: !contained,
  });
}

export const CANNED_IFRAME_CASES = [
  {
    name: 'Live Maker iframe: broken HTML contained',
    html: '<!doctype html><html><body><h1>Broken<div><span>never closed',
  },
  {
    name: 'Live Maker iframe: script throw contained',
    html: '<!doctype html><html><body><script>throw new Error("boom")</script><p>after</p></body></html>',
  },
  {
    name: 'Live Maker iframe: parent-access attempt contained',
    html: '<!doctype html><html><body><script>try{window.parent.document.title="pwned"}catch(e){document.body.textContent="blocked"}</script></body></html>',
  },
] as const;

// ---------- Inbox: submit findings, Afraz Pass/No ----------

export function pendingInboxCount(inbox: SelfHealInboxItem[]): number {
  return inbox.filter((i) => i.status === 'pending').length;
}

export function annotateRecurring(
  checks: SelfHealCheck[],
  inbox: SelfHealInboxItem[],
): SelfHealCheck[] {
  const byKey = new Map(inbox.map((i) => [i.reproKey, i]));
  return checks.map((check) => {
    const existing = byKey.get(check.reproKey);
    if (!existing || check.status === 'pass') return check;
    return {
      ...check,
      recurrence:
        existing.status === 'rejected'
          ? 'previously-rejected'
          : existing.status === 'approved'
            ? 'already-approved'
            : 'already-pending',
    };
  });
}

/**
 * Submit confirmed findings (fail + known-risk) to the inbox as pending
 * cards. The same repro never submits twice: pending/approved items
 * dedupe, and rejected items ("No — still working / not legitimate")
 * suppress the repro from re-submitting as pending on future runs.
 */
export function submitFindingsToInbox(
  inbox: SelfHealInboxItem[],
  checks: SelfHealCheck[],
  now = Date.now(),
): {
  inbox: SelfHealInboxItem[];
  submitted: SelfHealInboxItem[];
  suppressed: SelfHealCheck[];
} {
  const next = [...inbox];
  const submitted: SelfHealInboxItem[] = [];
  const suppressed: SelfHealCheck[] = [];
  for (const check of checks) {
    if (check.status === 'pass') continue;
    if (next.some((i) => i.reproKey === check.reproKey)) {
      suppressed.push(check);
      continue;
    }
    const item: SelfHealInboxItem = {
      id: `inbox-${check.reproKey}-${now.toString(36)}`,
      reproKey: check.reproKey,
      check,
      fixKnown: check.fixKnown,
      status: 'pending',
      submittedAt: now,
    };
    next.unshift(item);
    submitted.push(item);
  }
  return {
    inbox: next.slice(0, SELF_HEAL_MAX_INBOX_ITEMS),
    submitted,
    suppressed,
  };
}

/**
 * Afraz's call. Pass = legitimate, approve the fix (Phase 1 saves the
 * report to Files; it never auto-applies code). No = still working /
 * not legitimate, reject and suppress the same repro in future runs.
 */
export function decideInboxItem(
  inbox: SelfHealInboxItem[],
  itemId: string,
  decision: InboxDecision,
  now = Date.now(),
): { inbox: SelfHealInboxItem[]; item: SelfHealInboxItem | null } {
  let decided: SelfHealInboxItem | null = null;
  const next = inbox.map((item) => {
    if (item.id !== itemId || item.status !== 'pending') return item;
    decided = {
      ...item,
      status: decision === 'pass' ? 'approved' : 'rejected',
      decidedAt: now,
      decisionReason:
        decision === 'pass'
          ? 'Pass — legitimate bug, fix approved by Afraz'
          : 'No — still working / not legitimate (rejected by Afraz)',
    };
    return decided;
  });
  return { inbox: next, item: decided };
}

// ---------- Ledger persistence shape (owner-scoped localStorage) ----------

export function emptyLedger(): SelfHealLedger {
  return { runs: [], inbox: [] };
}

export function parseLedger(raw: unknown): SelfHealLedger {
  if (!raw || typeof raw !== 'object') return emptyLedger();
  const rec = raw as Record<string, unknown>;
  const runs = Array.isArray(rec.runs)
    ? (rec.runs.filter(
        (r) => r && typeof r === 'object' && Array.isArray((r as SelfHealRun).checks),
      ) as SelfHealRun[]).slice(0, SELF_HEAL_MAX_LEDGER_RUNS)
    : [];
  const inbox = Array.isArray(rec.inbox)
    ? (rec.inbox.filter(
        (i) =>
          i && typeof i === 'object' &&
          typeof (i as SelfHealInboxItem).reproKey === 'string' &&
          ['pending', 'approved', 'rejected'].includes((i as SelfHealInboxItem).status) &&
          Boolean((i as SelfHealInboxItem).check),
      ) as SelfHealInboxItem[]).slice(0, SELF_HEAL_MAX_INBOX_ITEMS)
    : [];
  return { runs, inbox };
}

export function appendRun(ledger: SelfHealLedger, run: SelfHealRun): SelfHealLedger {
  return {
    runs: [run, ...ledger.runs.filter((r) => r.id !== run.id)].slice(0, SELF_HEAL_MAX_LEDGER_RUNS),
    inbox: ledger.inbox,
  };
}

// ---------- Reports / Fixer proposal staging ----------

export function bugReportMarkdown(run: SelfHealRun): string {
  const lines = [
    `# Axlion Self-Heal bug report`,
    ``,
    `Run: ${new Date(run.startedAt).toISOString()} (${run.source})`,
    `Checks: ${run.total} · Passed: ${run.passed} · Failed: ${run.failed} · Known risks: ${run.knownRisks}`,
    ``,
    `Phase 1 only: nothing was auto-fixed, applied, or deployed. Approved`,
    `items are ready for Phase 2 (branch/PR) or for Muse to implement`,
    `on Afraz's say-so.`,
    ``,
  ];
  if (!run.bugs.length) {
    lines.push('No confirmed bugs or known risks in this run.', '');
  }
  for (const bug of run.bugs) {
    lines.push(
      `## [${bug.status}] ${bug.name}`,
      ``,
      `- Surface: ${bug.surface}`,
      `- Severity: ${bug.severity}`,
      `- Repro: ${bug.repro}`,
      `- Expected: ${bug.expected}`,
      `- Actual: ${bug.actual}`,
      `- Proposed fix${bug.fixKnown ? '' : ' (no known fix yet — needs investigation)'}: ${bug.suggestedFix}`,
      ``,
    );
  }
  lines.push('## All checks', '');
  for (const check of run.checks) {
    lines.push(`- [${check.status}] ${check.surface}: ${check.name} — ${check.actual}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function inboxItemReportMarkdown(item: SelfHealInboxItem): string {
  const bug = item.check;
  return [
    `# Self-Heal approved bug: ${bug.name}`,
    ``,
    `Decision: ${item.decisionReason ?? item.status}`,
    `Submitted: ${new Date(item.submittedAt).toISOString()}`,
    item.decidedAt ? `Decided: ${new Date(item.decidedAt).toISOString()}` : '',
    ``,
    `- Surface: ${bug.surface}`,
    `- Severity: ${bug.severity}`,
    `- Status: ${bug.status}`,
    `- Repro: ${bug.repro}`,
    `- Expected: ${bug.expected}`,
    `- Actual: ${bug.actual}`,
    `- Proposed fix${item.fixKnown ? '' : ' (no known fix yet — needs investigation)'}: ${bug.suggestedFix}`,
    ``,
    `Phase 1: approved and saved only. No code was auto-applied or deployed.`,
    `Next step is Phase 2 branch/PR, or Muse implements on Afraz's say-so,`,
    `with full tests + build + secret scan as the judge.`,
    ``,
  ].filter(Boolean).join('\n');
}

/** Prompt staged in COMMS for the Fixer. Proposal only, never apply. */
export function fixerPromptForBug(bug: SelfHealCheck): string {
  return [
    `Self-Heal found a confirmed bug. Propose the smallest fix — do NOT apply it, do NOT deploy.`,
    ``,
    `Bug: ${bug.name} (${bug.surface}, severity ${bug.severity}, ${bug.status})`,
    `Repro: ${bug.repro}`,
    `Expected: ${bug.expected}`,
    `Actual: ${bug.actual}`,
    `Seeded guidance: ${bug.suggestedFix}`,
    ``,
    `Reply with: root cause, exact files to change, the patch or precise edit, and the failing test to add first. I will decide Pass/No before anything is applied.`,
  ].join('\n');
}

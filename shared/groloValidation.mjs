// Pure Grolo request validation shared by the server submit function
// (netlify/functions/grolo-submit.mjs) and Self-Heal Break Lab
// (src/selfHeal.ts). One implementation, so break tests attack the real
// 20-second cap and field limits instead of a copy that can drift.
// Validation only — this module never calls Kaggle, ElevenLabs, or Groq.
import { MACHER_LANES, routeMacherTask } from './macherLanes.mjs';
import { planMacher2 } from './macher2.mjs';

export { planMacher2, estimateMacher2, macher2Confirm81Plan, MACHER2_MEASURED } from './macher2.mjs';

export const GROLO_MAX_DURATION_SECONDS = 20;
export const GROLO_LENGTHS = [5, 10, 15, 20];
export const GROLO_OVER_LIMIT_MESSAGE =
  'Grolo clips are limited to 20 seconds for now.';
export const GROLO_MAX_PROMPT_CHARS = 2000;
export const GROLO_MAX_DIALOGUE_CHARS = 500;

// Macher generation strategy (Afraz correction): generate a grainy 240p
// preview FIRST, stop for his approval, only then upscale + refine.
// Honest limits, stated everywhere this plan is shown:
// - Preview is 416x240 (240p class, dimensions divisible by 16), first
//   81 frames (~5.06s), 2 steps, silent. It is NOT final quality.
// - "Upscale + refine" re-generates at the exact final settings
//   (832x480 raw -> 720x480/24fps finished, user's steps/dialogue) and
//   post-process upscales/sharpens. Preview frames are NOT pixel input
//   to refine, so composition can drift from the preview.
// - Refine quality vs a direct exact final is UNPROVEN until an A/B
//   against the direct route / sunny-park reference frame is judged.
export const GROLO_STAGES = ['preview240', 'refine', 'final'];
export const GROLO_MACHER_PREVIEW_240 = Object.freeze({
  stage: 'preview240',
  label: 'Macher 240p grainy preview — NOT final quality',
  width: 416, height: 240, frames: 81, seconds: 5.0625, steps: 2,
  silent: true, approvalRequired: true,
  note: 'First ~5s only, 416x240, 2 steps, grain added in post. Approve it before any upscale + refine GPU burn.',
});
export const GROLO_MACHER_REFINE = Object.freeze({
  stage: 'refine',
  label: 'Upscale + refine — exact final settings, A/B unproven',
  rawWidth: 832, rawHeight: 480, finishedWidth: 720, finishedHeight: 480,
  finishedFps: 24,
  method: 'Exact-settings re-generation (same prompt/seed family) + lanczos/unsharp post upscale. Preview frames are not pixel input, so composition can drift.',
  qualityClaim: 'Unproven until A/B vs direct exact final / quality-reference frame.',
});
export function groloStagePlan({ preview240 = true, durationSeconds = 10, steps = 4 } = {}) {
  if (!preview240) {
    return [{ stage: 'final', label: 'Direct exact final (no 240p preview)', durationSeconds, steps }];
  }
  return [
    { ...GROLO_MACHER_PREVIEW_240 },
    { stage: 'approval', label: 'Your approval — refine does not start without it' },
    { ...GROLO_MACHER_REFINE, durationSeconds, steps },
    { stage: 'ab', label: 'A/B: 240p preview vs refined — judge quality honestly' },
  ];
}

// --- Dialogue cleaning: ElevenLabs must never read speaker labels aloud ---
// Afraz heard "THE man:" and "cat:" spoken in the v28 clip. Dialogue is
// often written as a script ("The man: Come on. Cat: Meow."), so before
// any TTS (and before it is stored as GROLO_DIALOGUE) we strip speaker
// labels and stage directions, drop animal/narrator turns entirely (real
// animal audio covers animals; there is never a narrator), and keep only
// the human character's actual lines. Colons inside normal sentences
// ("Remember: we leave at five"), times (3:30), and URLs survive because
// only known speaker labels are recognised.
const HUMAN_SPEAKERS = [
  'the man', 'man', 'guy', 'the guy', 'woman', 'the woman', 'lady', 'boy',
  'girl', 'kid', 'child', 'person', 'character', 'owner', 'voice',
  'he', 'she', 'dad', 'mom', 'father', 'mother', 'friend', 'human',
];
const ANIMAL_SPEAKERS = [
  'cat', 'the cat', 'kitten', 'dog', 'the dog', 'puppy', 'bird', 'horse',
  'cow', 'pig', 'sheep', 'goat', 'duck', 'chicken', 'lion', 'tiger',
  'bear', 'wolf', 'fox', 'mouse', 'rabbit', 'frog', 'monkey', 'elephant',
  'animal', 'pet',
];
const NARRATOR_SPEAKERS = ['narrator', 'voiceover', 'voice-over', 'v.o.'];
const ALL_SPEAKERS = [...NARRATOR_SPEAKERS, ...ANIMAL_SPEAKERS, ...HUMAN_SPEAKERS]
  .sort((a, b) => b.length - a.length)
  .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
  .join('|');
// A label is: [Man] / (Man) / **Man:** / Man: / Speaker 1: / ALL-CAPS NAME:
// It only counts at the start, after a newline, or after sentence
// punctuation — plus, for capitalised labels, after a plain space
// ("...hi Cat: meow"). Lowercase labels mid-sentence ("I saw the man: he
// smiled") are ordinary prose and are left alone.
const LABEL_RE = new RegExp(
  '(^|[\\n.!?…]+\\s+|\\s+)' +
    '(?:\\*{0,2}(?:' +
    `\\[\\s*(${ALL_SPEAKERS})\\s*\\]\\s*:?` +
    `|\\(\\s*(${ALL_SPEAKERS})\\s*\\)\\s*:?` +
    `|(${ALL_SPEAKERS})\\s*:` +
    '|(speaker\\s+\\d+)\\s*:' +
    '|([A-Z][A-Z]+(?: [A-Z][A-Z]+){0,2})\\s*:' +
    ')\\*{0,2}\\s*)',
  'gi',
);
const STAGE_PAREN_RE =
  /\(([^)]*\b(?:meow\w*|bark\w*|woof|purr\w*|growl\w*|chirp\w*|laugh\w*|chuckl\w*|sigh\w*|gasp\w*|whisper\w*|shout\w*|yell\w*|scream\w*|cry\w*|pause|beat|silence|music|sounds?|walks?|walking|runs?|running|looks?|smil\w*|nods?|waves?|points?|turns?|sits?|stands?|opens?|closes?|ambience|offscreen|off-screen|voiceover|softly|quietly|loudly|happily|sadly|excitedly)\b[^)]*)\)/gi;

function speakerKind(label) {
  const name = label.toLowerCase().replace(/\s+/g, ' ').trim();
  if (NARRATOR_SPEAKERS.includes(name)) return 'narrator';
  if (ANIMAL_SPEAKERS.includes(name)) return 'animal';
  return 'human';
}

function stripStageDirections(text) {
  return text
    // Protect **Man:** bold labels from asterisk-action removal below.
    .replace(new RegExp(`\\*\\*\\s*(${ALL_SPEAKERS})\\s*:\\s*\\*\\*`, 'gi'), '$1:')
    .replace(new RegExp(`\\*\\*\\s*(${ALL_SPEAKERS})\\s*\\*\\*\\s*:`, 'gi'), '$1:')
    .replace(/\*[^*\n]+\*/g, ' ') // *meows* asterisk actions
    .replace(/_[^_\n]+_/g, ' ') // _meows_ underscore actions
    .replace(STAGE_PAREN_RE, ' ') // (cat meows) stage directions
    .replace(/\[([^\]]+)\]/g, (whole, inner) =>
      // Keep [Man]-style labels for the turn parser; drop [softly] etc.
      new RegExp(`^\\s*(?:${ALL_SPEAKERS})\\s*$`, 'i').test(inner) ? whole : ' ',
    );
}

/**
 * Clean script-style dialogue down to the human lines ElevenLabs should
 * actually speak. Returns '' when nothing speakable remains (e.g. the
 * dialogue was only "Cat: meow") — callers must then skip TTS entirely.
 */
export function cleanGroloDialogue(raw) {
  const text = stripStageDirections(String(raw ?? '').replace(/\r\n?/g, '\n'));
  const turns = [];
  let current = { kind: 'human', start: 0 };
  LABEL_RE.lastIndex = 0;
  let m;
  while ((m = LABEL_RE.exec(text)) !== null) {
    const [whole, prefix, bracket, paren, named, speakerN, allCaps] = m;
    const label = bracket || paren || named || speakerN || allCaps || '';
    const labelStart = m.index + prefix.length;
    const afterPunctuation = /[\n.!?…]/.test(prefix);
    const atStart = m.index === 0;
    // Mid-sentence lowercase labels are prose, not script turns.
    if (!atStart && !afterPunctuation && label === label.toLowerCase() && !bracket && !paren) {
      continue;
    }
    turns.push({ kind: current.kind, text: text.slice(current.start, labelStart) });
    current = { kind: speakerKind(label), start: m.index + whole.length };
  }
  turns.push({ kind: current.kind, text: text.slice(current.start) });

  const lines = turns
    .filter((t) => t.kind === 'human')
    .map((t) =>
      t.text
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-–—:;,.]+/, '')
        .trim(),
    )
    .filter(Boolean);
  // Join turns with a spoken pause: existing terminal punctuation is
  // enough; otherwise an ellipsis gives TTS a beat between turns.
  let out = '';
  for (const line of lines) {
    if (!out) out = line;
    else out += /[.!?…]["'”’)]?$/.test(out) ? ` ${line}` : ` ... ${line}`;
  }
  return out.trim();
}

/**
 * Validate a Grolo submit body. Returns { value } with normalized
 * prompt/durationSeconds/steps/dialogue, or { error } with the exact
 * message the submit function has always returned. Check order is
 * preserved from the original inline validation.
 */
export function validateGroloRequest(body) {
  const input = body && typeof body === 'object' ? body : {};

  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) return { error: 'A Grolo prompt is required.' };
  if (prompt.length > GROLO_MAX_PROMPT_CHARS) {
    return { error: 'prompt is too long (max 2000 characters).' };
  }

  const durationSeconds = Number(input.durationSeconds ?? 10);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { error: 'durationSeconds must be a positive number.' };
  }
  if (durationSeconds > GROLO_MAX_DURATION_SECONDS) {
    return { error: GROLO_OVER_LIMIT_MESSAGE };
  }
  if (!GROLO_LENGTHS.includes(durationSeconds)) {
    return {
      error: `Grolo lengths are ${GROLO_LENGTHS.join(' / ')} seconds for now.`,
    };
  }

  const steps = Number(input.steps ?? 4);
  if (!Number.isInteger(steps) || steps < 1 || steps > 50) {
    return { error: 'steps must be a whole number between 1 and 50 (default 4).' };
  }

  const rawDialogue = typeof input.dialogue === 'string' ? input.dialogue.trim() : '';
  if (rawDialogue.length > GROLO_MAX_DIALOGUE_CHARS) {
    return { error: 'dialogue is too long (max 500 characters).' };
  }
  // Speaker labels / stage directions / animal turns never reach TTS or
  // the notebook: the stored GROLO_DIALOGUE is exactly what gets spoken.
  // May become '' (e.g. only "Cat: meow") — that means ambience-only.
  const dialogue = cleanGroloDialogue(rawDialogue);

  // Watermark is optional in Settings, default ON: only an explicit
  // boolean false disables it; omitted/garbage never silently opts out.
  if (input.watermark !== undefined && typeof input.watermark !== 'boolean') {
    return { error: 'watermark must be true or false.' };
  }
  const watermark = input.watermark !== false;

  // 240p-first strategy is default ON. Default stage is the preview;
  // refine is approval-gated here server-side, not just in the UI.
  if (input.preview240 !== undefined && typeof input.preview240 !== 'boolean') {
    return { error: 'preview240 must be true or false.' };
  }
  const preview240 = input.preview240 !== false;
  const stage = input.stage ?? (preview240 ? 'preview240' : 'final');
  if (!GROLO_STAGES.includes(stage)) {
    return { error: `stage must be one of: ${GROLO_STAGES.join(', ')}.` };
  }
  if (input.previewApproved !== undefined && typeof input.previewApproved !== 'boolean') {
    return { error: 'previewApproved must be true or false.' };
  }
  const previewApproved = input.previewApproved === true;
  if (stage === 'preview240' && !preview240) {
    return { error: 'stage preview240 needs preview240:true.' };
  }
  if (stage === 'refine' && (!preview240 || !previewApproved)) {
    return { error: 'Approve the 240p preview before upscale + refine.' };
  }
  if (stage === 'final' && preview240) {
    return {
      error:
        '240p preview is on: submit stage preview240 first, approve it, then stage refine — ' +
        'or set preview240:false for a direct exact final.',
    };
  }

  // Triple-arch compute lane for GENERATION itself. Default GPU (T4 x2).
  // CPU is generation-adjacent only and TPU is blocked/unproven, so both
  // are refused here with the honest reason instead of silently rerouting.
  const computeLane = input.computeLane ?? 'gpu';
  if (!MACHER_LANES.includes(computeLane)) {
    return { error: `computeLane must be one of: ${MACHER_LANES.join(', ')}.` };
  }
  const routed = routeMacherTask('diffusion', { preferLane: computeLane });
  if (routed.error) return { error: routed.error };

  // Macher 2.0 strategy guard: measured at 17f (1.821x, grain-inheriting)
  // but NOT wired into the submit notebook yet, and 81f scaling awaits the
  // approved confirm burn. Refuse honestly instead of silently running
  // the Macher 1.0 route under a 2.0 label (provenance rule).
  const strategy = input.strategy ?? 'macher1';
  if (!['macher1', 'macher2'].includes(strategy)) {
    return { error: 'strategy must be one of: macher1, macher2.' };
  }
  if (strategy === 'macher2') {
    const plan = planMacher2({ durationSeconds });
    return {
      error:
        'Grolo Macher 2.0 is measured (17f segment 203.7s vs 371.0s exact, 1.821x) ' +
        'but not wired into submit yet — 81-frame confirm burn first, then wiring. ' +
        `Plan estimate for ${durationSeconds}s: ~${plan.estimate.macher2WallMinutes} min wall ` +
        `(extrapolation, approval-gated grain first). Submit as macher1 for the live route.`,
    };
  }

  return {
    value: { prompt, durationSeconds, steps, dialogue, watermark, preview240, stage, previewApproved, computeLane, strategy },
  };
}

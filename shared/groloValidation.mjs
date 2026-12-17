// Pure Grolo request validation shared by the server submit function
// (netlify/functions/grolo-submit.mjs) and Self-Heal Break Lab
// (src/selfHeal.ts). One implementation, so break tests attack the real
// 20-second cap and field limits instead of a copy that can drift.
// Validation only — this module never calls Kaggle, ElevenLabs, or Groq.

export const GROLO_MAX_DURATION_SECONDS = 20;
export const GROLO_LENGTHS = [5, 10, 15, 20];
export const GROLO_OVER_LIMIT_MESSAGE =
  'Grolo clips are limited to 20 seconds for now.';
export const GROLO_MAX_PROMPT_CHARS = 2000;
export const GROLO_MAX_DIALOGUE_CHARS = 500;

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

  return { value: { prompt, durationSeconds, steps, dialogue, watermark } };
}

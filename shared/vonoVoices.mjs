// Vono voice registry — picker slots, honest status, consent rules.
// Afraz asked 2026-12-22 for more voices like his or others.
// Rules: no fake voices, no cloning real people without consent,
// open-license or consented samples only. A voice is only 'ready'
// when a real trained adapter + real samples exist.
import { VONO_ADAPTER } from './vono.mjs';

export const VONO_VOICE_STATUSES = ['ready', 'training', 'needs-sample', 'reference-received', 'sample-ready'];

export const AFRAZ_RECORDING_SCRIPT = [
  'Hi, I am Afraz, and this is my voice for Axlion.',
  'Today we are building something awesome with Grolo and Vono.',
  'The quick brown fox jumps over the lazy dog near the river.',
  'One, two, three, four, five — counting is easy when you practice.',
  'Wow, that goal was amazing! Did you see how fast it went?',
  'Sometimes I speak quietly, and sometimes I get really excited!',
  'Thank you for listening. This sample stays private, just for my voice.',
];

export const AFRAZ_SAMPLE_GUIDE = {
  minSeconds: 30,
  idealSeconds: 120,
  maxSeconds: 300,
  maxBytes: 25 * 1024 * 1024,
  acceptedTypes: ['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/webm', 'audio/ogg'],
  instructions:
    'Quiet room, phone/laptop mic about a hand away, normal voice. ' +
    'Read every script line slowly, pause between lines. ' +
    'Minimum 30 seconds, best about 2 minutes. ' +
    'Your sample stays private on this device until you approve ' +
    'sending it for training, and you can delete it any time.',
};

export const VONO_VOICES = [
  {
    id: 'vono-0-2',
    label: 'Vono 0.2 (Phase E)',
    kind: 'trained-adapter',
    status: 'ready',
    isDefault: true,
    source: 'LibriTTS-R CC-BY-4.0, own trained LoRA',
    consent: 'open-license',
    adapterSha256: VONO_ADAPTER.adapterSha256,
    samples: VONO_ADAPTER.samples,
    note: 'Approved 2026-12-21. Samples playable now; new lines queue ' +
      'to a GPU runner after approval (awaiting runner, never faked).',
  },
  {
    id: 'afraz',
    label: "Afraz's voice",
    kind: 'personal',
    status: 'sample-ready',
    isDefault: false,
    source: 'Your own recorded sample',
    consent: 'self-only',
    // Breath-reduced retrain 2026-12-22, best step 280, val 4.8479.
    // Afraz verdict: B plain is target; A confident-instruct slurred,
    // rejected — never use confident-instruct mode for this voice.
    adapterSha256: '13e2434271d2c9fd44d77d1e42eac4fdf6a14f8ed861101cc0133c157fd0d76e',
    mode: 'plain',
    samples: [],
    note: 'Trained on 34.53 usable minutes (breath reduced). Plain ' +
      'samples are your target voice; samples stay private (not in ' +
      'repo/public) until you approve serving them. New lines need ' +
      'the GPU runner. Delete any time by asking.',
  },
  {
    id: 'narrator',
    label: 'Vono Narrator',
    kind: 'open-license',
    status: 'needs-sample',
    isDefault: false,
    source: 'Open-license narration data only (e.g. LibriTTS-R CC-BY)',
    consent: 'open-license',
    adapterSha256: null,
    samples: [],
    note: 'Planned storyteller voice. Not trained yet — no fake sample.',
  },
  {
    id: 'character',
    label: 'Vono Character',
    kind: 'consented',
    status: 'needs-sample',
    isDefault: false,
    source: 'A real person who agreed, with their own sample',
    consent: 'explicit-consent-required',
    adapterSha256: null,
    samples: [],
    note: 'Only with that person\u2019s clear permission + their sample. ' +
      'Never clone anyone without consent.',
  },
];

export function getVonoVoice(id) {
  return VONO_VOICES.find((v) => v.id === id) || null;
}

export function defaultVonoVoice() {
  return VONO_VOICES.find((v) => v.isDefault) || VONO_VOICES[0];
}

// Only a ready voice can synthesize. Selecting a not-ready voice in
// the picker shows its instructions; synthesis honestly falls back
// to the default ready voice and says so.
export function resolveVonoVoice(id) {
  const voice = getVonoVoice(id);
  if (voice && voice.status === 'ready') return { voice, fellBack: false };
  return { voice: defaultVonoVoice(), fellBack: true, requested: voice };
}

export function validateVoiceSample({ type, size, durationSeconds, consent } = {}) {
  if (consent !== true) {
    return { error: 'Consent required: confirm this is your voice, or the person gave clear permission.' };
  }
  if (!AFRAZ_SAMPLE_GUIDE.acceptedTypes.includes(String(type || '').toLowerCase())) {
    return { error: 'Use a WAV, MP3, M4A, WebM or OGG audio file.' };
  }
  if (!Number.isFinite(size) || size <= 0) return { error: 'That audio file looks empty.' };
  if (size > AFRAZ_SAMPLE_GUIDE.maxBytes) return { error: 'Sample too big (max 25 MB). Record a shorter one.' };
  if (Number.isFinite(durationSeconds) && durationSeconds > 0) {
    if (durationSeconds < AFRAZ_SAMPLE_GUIDE.minSeconds) {
      return { error: `Too short: ${Math.round(durationSeconds)}s. Read the whole script — minimum 30 seconds, best about 2 minutes.` };
    }
    if (durationSeconds > AFRAZ_SAMPLE_GUIDE.maxSeconds) {
      return { error: 'Too long (max 5 minutes). Trim it and try again.' };
    }
  }
  return { value: { ok: true } };
}

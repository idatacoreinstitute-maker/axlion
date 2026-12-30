// Audio hearing: FFT / loudness / pitch / tempo / spectrogram /
// transcription representation, on synthetic signals with known truth.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HEARING_BANDS,
  analyzeAudio,
  analyzeFrame,
  estimateTempo,
  fftMagnitudes,
  hearingRepresentation,
  HEARING_MAX_SECONDS,
  analyzeAudioAsync,
  normalizeTranscript,
  noteForHz,
  spectrogramAscii,
} from '../shared/audioHearing.mjs';
import { HEARING_FILE_ACCEPT, isVideoFile, videoMimeForName, downsampleMono, WAV_STORE_RATE } from '../shared/hearingMedia.mjs';
import { sectionEnergies, formatSectionReading, buildFeelPrompt, danceProfile } from '../shared/hearingFeel.mjs';
import { brandedModelById } from '../shared/modelPicker.mjs';

const sine = (hz, seconds, sr = 44100, amp = 0.5) => {
  const out = new Float32Array(Math.floor(seconds * sr));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr);
  return out;
};

test('hearing FFT: 440 Hz sine peaks at the 440 bin', () => {
  const sr = 44100;
  const mags = fftMagnitudes(sine(440, 2048 / sr, sr));
  let peak = 1;
  for (let i = 1; i < mags.length; i++) if (mags[i] > mags[peak]) peak = i;
  assert.ok(Math.abs(peak * (sr / 2048) - 440) < sr / 2048);
  assert.throws(() => fftMagnitudes(new Float32Array(1000)), /power of two/);
});

test('hearing loudness + pitch: A4 sine at known dBFS', () => {
  const a = analyzeAudio(sine(440, 2), 44100);
  assert.equal(a.loudness.rmsDb, -9); // 0.5 amp sine: RMS 0.354
  assert.equal(a.loudness.peakDb, -6);
  assert.ok(Math.abs(a.pitch.medianHz - 440) < 3, String(a.pitch.medianHz));
  assert.equal(a.pitch.note.name, 'A4');
  assert.ok(a.pitch.voicedRatio > 0.9);
  assert.equal(a.tempo.bpm, null); // steady tone: no onsets, no fake tempo
  assert.deepEqual(noteForHz(261.63).name, 'C4');
});

test('hearing tempo: 120 BPM click track, silence has none', () => {
  const sr = 8000;
  const click = new Float32Array(sr * 8);
  for (let t = 0; t < 8; t += 0.5) {
    const s = Math.floor(t * sr);
    for (let i = 0; i < 80; i++) click[s + i] = (1 - i / 80) * 0.9 * Math.sin((2 * Math.PI * 1000 * i) / sr);
  }
  const a = analyzeAudio(click, sr, { frameSize: 1024, hopSize: 256 });
  assert.ok(Math.abs(a.tempo.bpm - 120) <= 4, String(a.tempo.bpm));
  assert.ok(a.tempo.confidence > 0.3);
  assert.equal(estimateTempo([0, 0, 0], 0.03).bpm, null);
  const sil = analyzeAudio(new Float32Array(44100), 44100);
  assert.equal(sil.classification.kind, 'silence');
  assert.equal(sil.pitch.medianHz, null);
  assert.equal(sil.tempo.bpm, null);
});

test('hearing spectrogram + chroma: shape and A dominance', () => {
  const a = analyzeAudio(sine(440, 1), 44100);
  assert.equal(a.spectrogram.bands, HEARING_BANDS);
  assert.ok(a.spectrogram.frames.length > 30);
  assert.equal(a.spectrogram.frames[0].length, HEARING_BANDS);
  assert.ok(a.spectrogram.frames.flat().every((v) => v >= 0 && v <= 1));
  const topChroma = a.chroma.indexOf(Math.max(...a.chroma));
  assert.equal(topChroma, 9); // A
  const ascii = spectrogramAscii(a, 24, 6);
  assert.equal(ascii.split('\n').length, 6);
  const frame = analyzeFrame(sine(440, 2048 / 44100), 44100);
  assert.ok(Math.abs(frame.dominantHz - 440) < 25);
  assert.equal(frame.bands.length, HEARING_BANDS);
});

test('hearing representation: aligned transcript, honest no-transcript', () => {
  const a = analyzeAudio(sine(220, 2), 44100);
  const withText = hearingRepresentation(a, [
    { start: 0.2, end: 1.2, text: 'hello axlion', confidence: 0.9 },
    { start: -5, end: 999, text: '  clamped  ' },
    { start: 0, end: 1, text: '   ' },
  ]);
  assert.equal(withText.hasTranscript, true);
  assert.equal(withText.segments.length, 2);
  assert.equal(withText.segments[0].end, 2); // clamped + sorted first
  assert.match(withText.text, /\[0\.2–1\.2s, -9 dB, ~22\d Hz\] hello axlion/);
  assert.match(withText.text, /pitch: 22\d/);
  assert.match(withText.text, /spectrogram/);
  const bare = hearingRepresentation(a, []);
  assert.equal(bare.hasTranscript, false);
  assert.match(bare.text, /do not invent words/);
  assert.deepEqual(normalizeTranscript('nope'), []);
});

test('hearing wiring: Web Audio mic/file, deep link, send to chat', () => {
  const ts = readFileSync(new URL('../src/audioHearing.ts', import.meta.url), 'utf8');
  assert.match(ts, /getUserMedia/);
  assert.match(ts, /createAnalyser/);
  assert.match(ts, /getFloatTimeDomainData/);
  assert.match(ts, /decodeAudioData/);
  assert.match(ts, /SpeechRecognition/);
  assert.match(ts, /getTracks\(\)\.forEach/); // mic released on stop
  const panel = readFileSync(new URL('../src/Hearing.tsx', import.meta.url), 'utf8');
  assert.match(panel, /hearing-spectrogram/);
  assert.match(panel, /Send to chat/);
  assert.match(panel, /Nothing is uploaded/);
  const deeplink = readFileSync(new URL('../src/deeplink.ts', import.meta.url), 'utf8');
  assert.match(deeplink, /'hearing'/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case 'hearing':/);
  assert.match(app, /onUseRepresentation/);
});

test('hearing video files: iPhone MOV detection + picker accept', () => {
  assert.equal(isVideoFile({ name: 'IMG_7204.MOV', type: 'video/quicktime' }), true);
  assert.equal(isVideoFile({ name: 'clip.mp4', type: '' }), true); // iOS picker: empty type
  assert.equal(isVideoFile({ name: 'clip.m4v', type: 'video/x-m4v' }), true);
  assert.equal(isVideoFile({ name: 'clip.webm', type: 'video/webm' }), true);
  assert.equal(isVideoFile({ name: 'song.mp3', type: 'audio/mpeg' }), false);
  assert.equal(isVideoFile({ name: 'voice.m4a', type: 'audio/mp4' }), false);
  assert.equal(isVideoFile({ name: 'https://x.example.com/a.mov?dl=1', type: '' }), true);
  assert.equal(isVideoFile(null), false);
  assert.equal(videoMimeForName('IMG_1.MOV'), 'video/quicktime');
  assert.equal(videoMimeForName('a.m4v'), 'video/x-m4v');
  for (const part of ['audio/*', 'video/*', '.mov', '.mp4', '.m4v']) {
    assert.ok(HEARING_FILE_ACCEPT.includes(part), part);
  }
});

test('hearing wiring: video extraction fallback, never silent', () => {
  const ts = readFileSync(new URL('../src/audioHearing.ts', import.meta.url), 'utf8');
  assert.match(ts, /createMediaElementSource/);
  assert.match(ts, /captureStream/); // fallback route
  assert.match(ts, /silent\.gain\.value = 0/); // not element.muted
  assert.doesNotMatch(ts, /\.muted = true/);
  assert.match(ts, /HEARING_MAX_SECONDS/); // 600s cap
  assert.match(ts, /no audio track/);
  assert.match(ts, /Video file spotted — ignoring the graphics/);
  assert.match(ts, /Extracting the audio track/);
  assert.match(ts, /Extracting the audio track to WAV/);
  assert.match(ts, /Hearing the extracted WAV/);
  assert.match(ts, /encodeWav/);
  assert.doesNotMatch(ts, /lamejs|encodeMp3/); // WAV internal, no MP3 encoder
  assert.match(ts, /MOV\/MP4\/M4V\/WebM/);
  const panel = readFileSync(new URL('../src/Hearing.tsx', import.meta.url), 'utf8');
  assert.match(panel, /Hear an audio or video file/);
  assert.match(panel, /accept=\{HEARING_FILE_ACCEPT\}/);
  assert.match(panel, /ignores the graphics/);
  assert.match(panel, /busyLabel/);
  assert.doesNotMatch(panel, /Download extracted/); // no downloadable artifact
  assert.match(ts, /audion-last-extracted-wav/); // single overwritable IDB slot
  assert.match(ts, /storeExtractedWav/);
  assert.match(ts, /wavStored = false/); // storage failure non-fatal
  assert.match(panel, /one overwritable slot/);
});

test('hearing 10-minute cap: constant, truncation, async progress, downsample', async () => {
  assert.equal(HEARING_MAX_SECONDS, 600);
  assert.equal(WAV_STORE_RATE, 22050);
  const sr = 8000;
  const over = new Float32Array(601 * sr);
  for (let i = 0; i < over.length; i++) over[i] = 0.4 * Math.sin(2 * Math.PI * 220 * i / sr);
  const a = analyzeAudio(over, sr);
  assert.equal(a.truncated, true);
  assert.equal(a.durationSeconds, 600);
  assert.match(hearingRepresentation(a, []).text, /truncated at 600s/);
  let last = 0;
  const b = await analyzeAudioAsync(sine(440, 3, 22050), 22050, {
    onProgress: (f) => { assert.ok(f >= last); last = f; },
  });
  assert.equal(last, 1);
  assert.ok(Math.abs(b.pitch.medianHz - 440) < 5);
  const down = downsampleMono(sine(440, 1, 48000), 48000);
  assert.ok(Math.abs(down.length - 22050) <= 1);
  assert.equal(downsampleMono(down, 22050), down); // already capped: untouched
});

// Quiet intro -> loud bass drop -> quiet outro, synthetic truth.
function dropTrack(sr = 22050) {
  const out = new Float32Array(24 * sr);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const amp = t < 8 ? 0.04 : t < 16 ? 0.85 : 0.05;
    const hz = t < 8 ? 440 : t < 16 ? 65 : 330;
    out[i] = amp * Math.sin(2 * Math.PI * hz * t)
      + (t >= 8 && t < 16 && (t % 0.5) < 0.03 ? 0.5 : 0); // 120 BPM thump
  }
  return out;
}

test('feel-it sections: quiet/build/drop read off the spectrogram', () => {
  const a = analyzeAudio(dropTrack(), 22050);
  const secs = sectionEnergies(a);
  assert.ok(secs.length >= 8 && secs.length <= 16, String(secs.length));
  assert.equal(secs[0].start, 0);
  assert.ok(Math.abs(secs.at(-1).end - a.durationSeconds) < 0.2);
  const loud = secs.reduce((m, s) => (s.energy > m.energy ? s : m), secs[0]);
  assert.ok(loud.start >= 6 && loud.start < 18, JSON.stringify(loud)); // drop zone
  assert.ok(loud.bass > secs[0].bass, 'bass jumps at the drop');
  assert.ok(secs.some((s) => s.label === 'quiet'));
  assert.ok(secs.some((s) => ['drop', 'peak', 'building'].includes(s.label)));
  const reading = formatSectionReading(secs);
  assert.match(reading, /\[0\.0–/);
  assert.match(reading, /bass [01]/);
});

test('feel-it prompt: Astra dances, honesty rails, no invented lyrics', () => {
  const a = analyzeAudio(dropTrack(), 22050);
  const rep = hearingRepresentation(a, []);
  const prompt = buildFeelPrompt(a, rep.text, { hasTranscript: false });
  assert.match(prompt, /FEEL it like a human/);
  assert.match(prompt, /Dance map/);
  assert.match(prompt, /goosebumps/i);
  assert.match(prompt, /reading the spectrogram/);
  assert.match(prompt, /never invent lyrics/);
  assert.match(prompt, /Section-by-section spectrogram reading/);
  if (a.tempo.bpm) assert.match(prompt, new RegExp(`${a.tempo.bpm} BPM`));
  const withWords = buildFeelPrompt(a, rep.text, { hasTranscript: true });
  assert.match(withWords, /react to those exact words only/);
  assert.doesNotMatch(prompt, /gpt-oss|groq|gemini/i); // branded only
});

test('feel-it dance profile: BPM sync, honest no-tempo sway', () => {
  const a = analyzeAudio(dropTrack(), 22050);
  const d = danceProfile(a);
  assert.ok(d.amplitude > 0.3 && d.amplitude <= 1);
  if (a.tempo.bpm) {
    assert.equal(d.tempoDetected, true);
    assert.ok(Math.abs(d.beatSeconds - 60 / a.tempo.bpm) < 0.01);
    assert.match(d.label, /Dancing at \d+ BPM/);
  }
  const sil = analyzeAudio(new Float32Array(22050 * 4), 22050);
  const sway = danceProfile(sil);
  assert.equal(sway.tempoDetected, false);
  assert.match(sway.label, /No steady tempo detected/);
  assert.equal(sway.mood, 'sway');
});

test('feel-it wiring: Astra route matches registry, states named, reduced motion', () => {
  const panel = readFileSync(new URL('../src/Hearing.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(panel, /Feel it with Astra/);
  assert.match(panel, /How Astra feels it/);
  assert.match(panel, /Astra is reading the spectrogram/);
  assert.match(panel, /Retry with Astra/);
  assert.match(panel, /Pause dance/);
  assert.match(panel, /Send to chat/); // existing path kept
  const route = panel.match(/ASTRA_ROUTE_MODEL = '([^']+)'/)?.[1];
  assert.equal(route, brandedModelById('axlion-astra-1-0').underlying);
  assert.doesNotMatch(panel, /Spark/); // booted name stays booted
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*hearing-dancer/);
  assert.match(css, /@keyframes hearing-bounce/);
});

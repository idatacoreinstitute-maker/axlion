// Axlion audio hearing — pure DSP, no dependencies.
// Web Audio (src/audioHearing.ts) supplies PCM samples; this module
// turns them into what the AI can actually reason about: FFT
// spectrum, loudness, pitch, tempo, spectrogram, chroma/key, and a
// compact text representation (with transcript alignment when a
// transcript exists). Honest limits: pitch/tempo/key are estimates
// with confidence, classification is a labelled heuristic, and
// without a transcript this NEVER invents words.

export const HEARING_FRAME_SIZE = 2048;
export const HEARING_HOP_SIZE = 1024;
export const HEARING_BANDS = 48;
export const HEARING_MAX_SECONDS = 600; // 10 minutes
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const round = (v, d = 3) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);

/** Iterative radix-2 FFT in place. Length must be a power of two. */
export function fftComplex(re, im, inverse = false) {
  const n = re.length;
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error('FFT length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  return { re, im };
}

/** Hann-windowed magnitude spectrum (size/2+1 bins). */
export function fftMagnitudes(frame) {
  const n = frame.length;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1 || 1));
    re[i] = (frame[i] || 0) * w;
  }
  fftComplex(re, im);
  const mags = new Float64Array(n / 2 + 1);
  for (let i = 0; i < mags.length; i++) mags[i] = Math.hypot(re[i], im[i]) / (n / 2);
  return mags;
}

export function loudnessOf(samples) {
  let sum = 0, peak = 0;
  for (const s of samples) { sum += s * s; peak = Math.max(peak, Math.abs(s)); }
  const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
  return { rms, peak, rmsDb: db(rms), peakDb: db(peak) };
}

export function noteForHz(hz) {
  if (!hz || hz <= 0) return null;
  const midi = 69 + 12 * Math.log2(hz / 440);
  const nearest = Math.round(midi);
  return {
    name: `${NOTE_NAMES[((nearest % 12) + 12) % 12]}${Math.floor(nearest / 12) - 1}`,
    midi: nearest,
    cents: Math.round((midi - nearest) * 100),
  };
}

/** Pitch by FFT autocorrelation, 50–1000 Hz, parabolic interpolation. */
export function estimatePitch(frame, sampleRate) {
  const n = frame.length;
  const { rms } = loudnessOf(frame);
  if (rms < 0.005) return { hz: null, confidence: 0, note: null };
  const size = n * 2;
  const re = new Float64Array(size), im = new Float64Array(size);
  let mean = 0;
  for (const s of frame) mean += s;
  mean /= n || 1;
  for (let i = 0; i < n; i++) re[i] = frame[i] - mean;
  fftComplex(re, im);
  for (let i = 0; i < size; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
  fftComplex(re, im, true);
  const minLag = Math.max(2, Math.floor(sampleRate / 1000));
  const maxLag = Math.min(n - 2, Math.ceil(sampleRate / 50));
  if (!re[0] || maxLag <= minLag) return { hz: null, confidence: 0, note: null };
  let bestLag = -1, best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const v = re[lag] / re[0];
    if (v > best) { best = v; bestLag = lag; }
  }
  if (bestLag < 0 || best < 0.35) return { hz: null, confidence: round(clamp01(best)), note: null };
  // Prefer the earliest near-best peak (avoids octave-down errors).
  for (let lag = minLag; lag < bestLag; lag++) {
    if (re[lag] / re[0] >= best * 0.92 && re[lag] >= re[lag - 1] && re[lag] >= re[lag + 1]) {
      bestLag = lag; break;
    }
  }
  const a = re[bestLag - 1] / re[0], b = re[bestLag] / re[0], c = re[bestLag + 1] / re[0];
  const shift = a - 2 * b + c ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
  const hz = sampleRate / (bestLag + shift);
  return { hz: round(hz, 1), confidence: round(clamp01(b)), note: noteForHz(hz) };
}

/** Log-frequency band energies (for spectrogram), 30 Hz–Nyquist. */
export function bandEnergies(mags, sampleRate, bands = HEARING_BANDS) {
  const out = new Float64Array(bands);
  const lo = Math.log(30), hi = Math.log(sampleRate / 2);
  const binHz = sampleRate / ((mags.length - 1) * 2);
  for (let b = 0; b < bands; b++) {
    const f0 = Math.exp(lo + ((hi - lo) * b) / bands);
    const f1 = Math.exp(lo + ((hi - lo) * (b + 1)) / bands);
    const i0 = Math.max(1, Math.floor(f0 / binHz));
    const i1 = Math.min(mags.length - 1, Math.max(i0 + 1, Math.ceil(f1 / binHz)));
    let peak = 0;
    for (let i = i0; i < i1; i++) peak = Math.max(peak, mags[i]);
    out[b] = peak;
  }
  return out;
}

export function analyzeFrame(frame, sampleRate) {
  const mags = fftMagnitudes(frame);
  const binHz = sampleRate / frame.length;
  let total = 0, weighted = 0, logSum = 0, peakBin = 1;
  const chroma = new Float64Array(12);
  for (let i = 1; i < mags.length; i++) {
    const m = mags[i], f = i * binHz;
    total += m; weighted += m * f; logSum += Math.log(m + 1e-12);
    if (m > mags[peakBin]) peakBin = i;
    if (f >= 50 && f <= 5000) {
      const pc = ((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12;
      chroma[pc] += m;
    }
  }
  let acc = 0, rolloff = sampleRate / 2;
  for (let i = 1; i < mags.length; i++) {
    acc += mags[i];
    if (acc >= total * 0.85) { rolloff = i * binHz; break; }
  }
  let crossings = 0;
  for (let i = 1; i < frame.length; i++) if ((frame[i] >= 0) !== (frame[i - 1] >= 0)) crossings++;
  const loud = loudnessOf(frame);
  const chromaMax = Math.max(...chroma, 1e-12);
  return {
    rms: round(loud.rms), peak: round(loud.peak),
    rmsDb: round(loud.rmsDb, 1), peakDb: round(loud.peakDb, 1),
    zeroCrossingRate: round(crossings / Math.max(1, frame.length)),
    centroidHz: total ? Math.round(weighted / total) : 0,
    rolloffHz: Math.round(rolloff),
    flatness: total ? round(clamp01(Math.exp(logSum / (mags.length - 1)) / (total / (mags.length - 1)))) : 0,
    dominantHz: Math.round(peakBin * binHz),
    pitch: estimatePitch(frame, sampleRate),
    chroma: [...chroma].map((v) => round(v / chromaMax)),
    bands: bandEnergies(mags, sampleRate),
    mags,
  };
}

/** Tempo from an onset-strength envelope (spectral flux per hop). */
export function estimateTempo(onsets, hopSeconds) {
  if (!onsets?.length || hopSeconds <= 0) return { bpm: null, confidence: 0 };
  const mean = onsets.reduce((a, b) => a + b, 0) / onsets.length;
  const env = onsets.map((v) => Math.max(0, v - mean));
  // A steady tone has near-constant flux: no onsets, no tempo.
  // Require real peaks above the mean envelope before autocorrelating.
  let envMax = 0;
  for (const v of env) if (v > envMax) envMax = v;
  if (!env.some((v) => v > 0) || envMax < mean * 1.5) {
    return { bpm: null, confidence: 0 };
  }
  const minLag = Math.max(1, Math.floor(60 / 200 / hopSeconds));
  const maxLag = Math.min(env.length - 1, Math.ceil(60 / 40 / hopSeconds));
  let bestLag = -1, best = -Infinity;
  const scores = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    s /= env.length - lag;
    const bpm = 60 / (lag * hopSeconds);
    // Mild preference for the human tap range; raw score still rules.
    const prior = bpm >= 70 && bpm <= 160 ? 1 : 0.82;
    scores.push(s * prior);
    if (s * prior > best) { best = s * prior; bestLag = lag; }
  }
  if (bestLag < 0) return { bpm: null, confidence: 0 };
  const sorted = [...scores].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  const confidence = best > 0 ? clamp01(1 - median / best) : 0;
  // Parabolic interpolation around the best lag (hop quantization
  // alone turns 120 BPM into 117 at a 32 ms hop).
  const idx = bestLag - minLag;
  const a = scores[idx - 1] ?? best, c = scores[idx + 1] ?? best;
  const shift = a - 2 * best + c ? (0.5 * (a - c)) / (a - 2 * best + c) : 0;
  const lag = bestLag + Math.max(-1, Math.min(1, shift));
  return { bpm: Math.round(60 / (lag * hopSeconds)), confidence: round(confidence) };
}

const KEY_PROFILES = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};
export function estimateKey(chroma) {
  let best = null;
  for (const [mode, profile] of Object.entries(KEY_PROFILES)) {
    for (let root = 0; root < 12; root++) {
      let s = 0;
      for (let i = 0; i < 12; i++) s += chroma[(root + i) % 12] * profile[i];
      if (!best || s > best.score) best = { key: `${NOTE_NAMES[root]} ${mode}`, score: s };
    }
  }
  return best?.key ?? null;
}

/**
 * Full-clip analysis. Samples: mono Float32Array-like in [-1, 1].
 * Caps at HEARING_MAX_SECONDS and says so (truncated flag).
 */
function* analyzeAudioGen(samples, sampleRate, opts = {}) {
  const frameSize = opts.frameSize ?? HEARING_FRAME_SIZE;
  // Long files (up to 10 min): widen the hop so frame count stays
  // bounded (~7500) instead of freezing on ~28k FFTs at 48 kHz.
  // 80-100 ms hop still resolves song tempo/pitch/key sanely.
  const hop = opts.hopSize ?? Math.max(
    HEARING_HOP_SIZE,
    Math.ceil(Math.min(samples.length, HEARING_MAX_SECONDS * sampleRate) / 7500),
  );
  const maxSamples = Math.floor(HEARING_MAX_SECONDS * sampleRate);
  const truncated = samples.length > maxSamples;
  const data = truncated ? samples.slice(0, maxSamples) : samples;
  const duration = data.length / sampleRate;
  const frames = [];
  const onsets = [];
  let prevMags = null;
  for (let start = 0; start + frameSize <= data.length; start += hop) {
    const frame = typeof data.subarray === 'function'
      ? data.subarray(start, start + frameSize) : data.slice(start, start + frameSize);
    const f = analyzeFrame(frame, sampleRate);
    let flux = 0;
    if (prevMags) for (let i = 1; i < f.mags.length; i++) flux += Math.max(0, f.mags[i] - prevMags[i]);
    onsets.push(flux);
    prevMags = f.mags;
    frames.push({
      t: round(start / sampleRate, 3), rmsDb: f.rmsDb, peakDb: f.peakDb,
      centroidHz: f.centroidHz, dominantHz: f.dominantHz, flatness: f.flatness,
      pitchHz: f.pitch.hz, pitchConfidence: f.pitch.confidence,
      bands: f.bands, chroma: f.chroma,
    });
    if (frames.length % 250 === 0) {
      yield Math.min(1, (start + frameSize) / Math.max(1, data.length));
    }
  }
  const loud = loudnessOf(data);
  const voiced = frames.filter((f) => f.pitchHz && f.pitchConfidence >= 0.5);
  const pitches = voiced.map((f) => f.pitchHz).sort((a, b) => a - b);
  const medianPitch = pitches.length ? pitches[Math.floor(pitches.length / 2)] : null;
  const silent = frames.filter((f) => (f.rmsDb ?? -Infinity) < -50).length;
  const chromaMean = new Array(12).fill(0);
  for (const f of frames) f.chroma.forEach((v, i) => { chromaMean[i] += v / Math.max(1, frames.length); });
  let bandMax = 1e-9;
  for (const f of frames) for (const v of f.bands) if (v > bandMax) bandMax = v;
  const spectrogram = frames.map((f) => [...f.bands].map((v) =>
    round(clamp01((20 * Math.log10(v / bandMax + 1e-9) + 60) / 60), 2)));
  const tempo = estimateTempo(onsets, hop / sampleRate);
  const meanFlat = frames.length ? frames.reduce((a, f) => a + f.flatness, 0) / frames.length : 0;
  const voicedRatio = frames.length ? voiced.length / frames.length : 0;
  // Labelled heuristic, not a classifier model.
  let kind = 'sound', reason = 'mixed acoustic features';
  if (!frames.length || silent / Math.max(1, frames.length) > 0.9) { kind = 'silence'; reason = 'over 90% of frames below -50 dBFS'; }
  else if (meanFlat > 0.45) { kind = 'noise-like'; reason = `high spectral flatness ${round(meanFlat, 2)}`; }
  else if (tempo.confidence >= 0.35 && voicedRatio > 0.25) { kind = 'music-like'; reason = `steady tempo + pitched frames ${(voicedRatio * 100).toFixed(0)}%`; }
  else if (voicedRatio > 0.2) { kind = 'voice-or-tonal'; reason = `pitched frames ${(voicedRatio * 100).toFixed(0)}%, no steady tempo`; }
  return {
    durationSeconds: round(duration, 2), sampleRate, truncated,
    frameSize, hopSize: hop, frameCount: frames.length,
    loudness: {
      rmsDb: round(loud.rmsDb, 1), peakDb: round(loud.peakDb, 1),
      silenceRatio: round(silent / Math.max(1, frames.length)),
      frameDb: frames.map((f) => f.rmsDb),
    },
    pitch: {
      medianHz: medianPitch ? round(medianPitch, 1) : null,
      note: medianPitch ? noteForHz(medianPitch) : null,
      voicedRatio: round(voicedRatio),
      track: frames.map((f) => ({ t: f.t, hz: f.pitchHz, confidence: f.pitchConfidence })),
    },
    tempo, key: frames.length ? estimateKey(chromaMean) : null,
    chroma: chromaMean.map((v) => round(v)),
    centroidHz: frames.length ? Math.round(frames.reduce((a, f) => a + f.centroidHz, 0) / frames.length) : 0,
    spectrogram: { bands: HEARING_BANDS, hopSeconds: round(hop / sampleRate, 4), frames: spectrogram },
    frames: frames.map(({ bands, chroma, ...rest }) => rest),
    classification: { kind, reason, heuristic: true },
  };
}

export function analyzeAudio(samples, sampleRate, opts = {}) {
  const gen = analyzeAudioGen(samples, sampleRate, opts);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

/** Chunked analysis that yields to the event loop so a 10-minute
 * song never freezes the page. onProgress(fraction 0..1). */
export async function analyzeAudioAsync(samples, sampleRate, opts = {}) {
  const gen = analyzeAudioGen(samples, sampleRate, opts);
  let step = gen.next();
  while (!step.done) {
    opts.onProgress?.(step.value);
    await new Promise((resolve) => setTimeout(resolve, 0));
    step = gen.next();
  }
  opts.onProgress?.(1);
  return step.value;
}

/** Validate/clamp transcript segments from Web Speech or manual entry. */
export function normalizeTranscript(segments, durationSeconds = Infinity) {
  if (!Array.isArray(segments)) return [];
  return segments
    .map((s) => ({
      start: Math.max(0, Number(s?.start) || 0),
      end: Math.min(durationSeconds, Math.max(Number(s?.start) || 0, Number(s?.end) || 0)),
      text: String(s?.text ?? '').trim().slice(0, 2000),
      confidence: s?.confidence == null ? null : round(clamp01(Number(s.confidence) || 0)),
    }))
    .filter((s) => s.text)
    .sort((a, b) => a.start - b.start)
    .slice(0, 500);
}

const ASCII_RAMP = ' .:-=+*#%@';
/** Downsampled ASCII spectrogram thumbnail (time →, pitch ↑). */
export function spectrogramAscii(analysis, cols = 48, rows = 12) {
  const frames = analysis.spectrogram.frames;
  if (!frames.length) return '';
  const lines = [];
  for (let r = rows - 1; r >= 0; r--) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      const f0 = Math.floor((c / cols) * frames.length);
      const f1 = Math.max(f0 + 1, Math.floor(((c + 1) / cols) * frames.length));
      const b0 = Math.floor((r / rows) * HEARING_BANDS);
      const b1 = Math.max(b0 + 1, Math.floor(((r + 1) / rows) * HEARING_BANDS));
      let peak = 0;
      for (let f = f0; f < f1; f++) for (let b = b0; b < b1; b++) peak = Math.max(peak, frames[f][b] || 0);
      line += ASCII_RAMP[Math.min(ASCII_RAMP.length - 1, Math.floor(peak * ASCII_RAMP.length))];
    }
    lines.push(line);
  }
  return lines.join('\n');
}

/**
 * Compact representation the text model can reason over. Transcript
 * segments are aligned with the acoustic frames they overlap; with
 * no transcript it says so instead of inventing words.
 */
export function hearingRepresentation(analysis, transcriptSegments = []) {
  const segments = normalizeTranscript(transcriptSegments, analysis.durationSeconds);
  const aligned = segments.map((s) => {
    const inside = analysis.frames.filter((f) => f.t >= s.start && f.t <= s.end);
    const pitched = inside.filter((f) => f.pitchHz);
    return {
      ...s,
      meanDb: inside.length ? round(inside.reduce((a, f) => a + (f.rmsDb ?? -60), 0) / inside.length, 1) : null,
      meanPitchHz: pitched.length ? Math.round(pitched.reduce((a, f) => a + f.pitchHz, 0) / pitched.length) : null,
    };
  });
  const lines = [
    `[Axlion audio hearing] ${analysis.durationSeconds}s @ ${analysis.sampleRate}Hz` +
      (analysis.truncated ? ` (truncated at ${HEARING_MAX_SECONDS}s)` : ''),
    `kind: ${analysis.classification.kind} (heuristic: ${analysis.classification.reason})`,
    `loudness: RMS ${analysis.loudness.rmsDb} dBFS, peak ${analysis.loudness.peakDb} dBFS, silence ${(analysis.loudness.silenceRatio * 100).toFixed(0)}%`,
    `pitch: ${analysis.pitch.medianHz ? `${analysis.pitch.medianHz} Hz (${analysis.pitch.note.name}, ${analysis.pitch.note.cents >= 0 ? '+' : ''}${analysis.pitch.note.cents} cents), voiced ${(analysis.pitch.voicedRatio * 100).toFixed(0)}%` : 'none detected'}`,
    `tempo: ${analysis.tempo.bpm ? `${analysis.tempo.bpm} BPM (confidence ${analysis.tempo.confidence})` : 'none detected'}`,
    `key estimate: ${analysis.key ?? 'unknown'}; spectral centroid ${analysis.centroidHz} Hz`,
    'spectrogram (time →, low pitch bottom → high top):',
    spectrogramAscii(analysis),
  ];
  if (aligned.length) {
    lines.push('transcript (aligned):');
    for (const s of aligned) {
      lines.push(`[${s.start.toFixed(1)}–${s.end.toFixed(1)}s${s.meanDb != null ? `, ${s.meanDb} dB` : ''}${s.meanPitchHz ? `, ~${s.meanPitchHz} Hz` : ''}] ${s.text}`);
    }
  } else {
    lines.push('transcript: none — acoustic features only; do not invent words or lyrics.');
  }
  return { text: lines.join('\n'), segments: aligned, hasTranscript: aligned.length > 0 };
}

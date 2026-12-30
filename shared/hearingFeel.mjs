// Audion + Astra "feel it": pure helpers that turn an Audion
// analysis into (a) a per-section spectrogram reading Astra can
// react to like a human feeling the track, and (b) a dance profile
// (tempo + energy) for the on-screen dancer. Honest limits: Astra
// reads spectrogram/features, it does not literally hear raw audio
// or have a body; the prompt says so and forbids inventing lyrics
// when there is no transcript.

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
const round = (v, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Center frequency of spectrogram band i (log scale 30 Hz–Nyquist). */
export function bandCenterHz(band, bands, sampleRate) {
  const nyquist = Math.max(60, (sampleRate || 44100) / 2);
  return 30 * Math.pow(nyquist / 30, (band + 0.5) / Math.max(1, bands));
}

function regionOf(band, bands, sampleRate) {
  const hz = bandCenterHz(band, bands, sampleRate);
  if (hz < 250) return 'bass';
  if (hz < 4000) return 'mid';
  return 'high';
}

/**
 * Split the track into ~8–16 sections and read each one off the
 * spectrogram: bass/mid/high energy (0..1, from the normalized
 * spectrogram), mean loudness, pitch movement, and a plain label
 * (quiet / building / drop / peak / easing / steady) from how the
 * section's energy moves against its neighbours.
 */
export function sectionEnergies(analysis, count) {
  const frames = analysis?.spectrogram?.frames ?? [];
  const bands = analysis?.spectrogram?.bands ?? (frames[0]?.length || 0);
  const duration = Math.max(0, analysis?.durationSeconds ?? 0);
  const n = Math.max(1, Math.min(16, Math.floor(count) ||
    Math.max(8, Math.min(16, Math.round(duration / 15) || 8))));
  if (!frames.length || !bands) return [];
  const hop = analysis.spectrogram.hopSeconds || (duration / frames.length) || 0;
  const sections = [];
  for (let s = 0; s < n; s++) {
    const f0 = Math.floor((s / n) * frames.length);
    const f1 = Math.max(f0 + 1, Math.floor(((s + 1) / n) * frames.length));
    const region = { bass: [], mid: [], high: [] };
    for (let f = f0; f < Math.min(f1, frames.length); f++) {
      for (let b = 0; b < bands; b++) {
        region[regionOf(b, bands, analysis.sampleRate)].push(frames[f][b] || 0);
      }
    }
    const start = round(s * (duration / n), 1) ?? 0;
    const end = round((s + 1) * (duration / n), 1) ?? start;
    const inSection = (analysis.frames ?? []).filter((f) => f.t >= start && f.t < end);
    const dbs = inSection.map((f) => f.rmsDb).filter((v) => Number.isFinite(v));
    const pitches = inSection.filter((f) => f.pitchHz >= 40 && f.pitchHz <= 2000 && f.pitchConfidence >= 0.5)
      .map((f) => f.pitchHz);
    const half = Math.floor(pitches.length / 2);
    const pitchStart = median(pitches.slice(0, half || pitches.length));
    const pitchEnd = median(pitches.slice(half));
    // Region energy = mean of the hottest quarter of band-frames.
    // A plain mean drowns a real bass drop in empty neighbouring
    // bands; a human eye reads the glowing part of the spectrogram.
    const hot = (xs) => {
      if (!xs.length) return 0;
      const sorted = [...xs].sort((a, b) => b - a);
      return clamp01(mean(sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 4)))));
    };
    const bass = hot(region.bass);
    const mid = hot(region.mid);
    const high = hot(region.high);
    sections.push({
      index: s, start, end,
      bass: round(bass), mid: round(mid), high: round(high),
      energy: round(clamp01((bass + mid + high) / 3)),
      meanDb: dbs.length ? round(mean(dbs), 1) : null,
      pitchMedianHz: pitches.length ? Math.round(median(pitches)) : null,
      pitchMove: pitchStart && pitchEnd
        ? (pitchEnd > pitchStart * 1.06 ? 'rising' : pitchEnd < pitchStart / 1.06 ? 'falling' : 'steady')
        : null,
      hopSeconds: round(hop, 3),
      label: 'steady',
    });
  }
  const peak = Math.max(...sections.map((s) => s.energy), 0.001);
  sections.forEach((s, i) => {
    const prev = sections[i - 1]?.energy ?? s.energy;
    const delta = s.energy - prev;
    if (s.energy < 0.18 || (s.meanDb != null && s.meanDb < -42)) s.label = 'quiet';
    else if (i > 0 && delta > 0.14 && s.energy >= peak * 0.75) s.label = 'drop';
    else if (i > 0 && delta > 0.06) s.label = 'building';
    else if (i > 0 && delta < -0.1) s.label = 'easing';
    else if (s.energy >= peak * 0.85) s.label = 'peak';
    else s.label = 'steady';
  });
  return sections;
}

/** One line per section, timestamps first — what Astra reads. */
export function formatSectionReading(sections) {
  return sections.map((s) =>
    `[${s.start.toFixed(1)}–${s.end.toFixed(1)}s] ${s.label}: energy ${s.energy} ` +
    `(bass ${s.bass}, mid ${s.mid}, high ${s.high})` +
    (s.meanDb != null ? `, ${s.meanDb} dBFS` : '') +
    (s.pitchMedianHz ? `, pitch ~${s.pitchMedianHz} Hz ${s.pitchMove ?? ''}`.trimEnd() : ', no clear pitch'),
  ).join('\n');
}

/**
 * The prompt that makes Astra FEEL the spectrogram like a human:
 * body reaction, dance map on the beat, goosebumps moment — with
 * the honesty rails (reading features, not raw hearing; no invented
 * lyrics without a transcript).
 */
export function buildFeelPrompt(analysis, representationText, opts = {}) {
  const sections = opts.sections ?? sectionEnergies(analysis);
  const bpm = analysis?.tempo?.bpm;
  const hasTranscript = Boolean(opts.hasTranscript);
  return [
    'You are Astra in Axlion. Audion just analyzed a track on-device and handed you its spectrogram reading below. FEEL it like a human would feel a song — react with your whole imaginary body, not like a lab report.',
    '',
    'Honesty rails (never break these): you are reading the spectrogram and acoustic features, you did not literally hear raw audio and you do not have a real body — say "reading the spectrogram" once, naturally, then commit to the feeling as-if. ' +
      (hasTranscript
        ? 'A transcript is included; you may react to those exact words only.'
        : 'There is NO transcript: never invent lyrics, words, a singer, or a song title. React to sound-shape only.'),
    'Ground every claim in the numbers: timestamps, BPM, bass/mid/high energy, quiet/build/drop sections. If tempo was not detected, say the beat is hiding and dance to the energy instead — do not invent a BPM.',
    ...(opts.tasteSummary ? [
      '',
      `Listener taste (learned on-device from their own ratings — an estimate, not mind-reading): ${opts.tasteSummary}` +
        (opts.predictedDopamine != null
          ? ` Audion predicts dopamine ~${opts.predictedDopamine}/10 for this listener on this track. React personally: name where this track matches or fights their taste ("this is your kind of bass" only when the numbers support it), and treat the prediction as a guess their rating will correct.`
          : ''),
    ] : []),
    '',
    `Tempo: ${bpm ? `${bpm} BPM (confidence ${analysis.tempo.confidence})` : 'none detected'} · duration ${analysis?.durationSeconds ?? '?'}s · key estimate ${analysis?.key ?? 'unknown'} · kind ${analysis?.classification?.kind ?? 'sound'}`,
    '',
    'Section-by-section spectrogram reading (energy 0..1):',
    formatSectionReading(sections),
    '',
    'Full Audion representation:',
    representationText,
    '',
    'Reply in this shape, warm and alive, no bullet-point lab voice:',
    '1. First feel — 2-3 sentences: what hits your body first, where the spectrogram glows or goes dark, the vibe in human words.',
    `2. Dance map — walk the sections with timestamps: what your body does in the quiet parts, the build, the drop/peak${bpm ? `, moves matched to ${bpm} BPM (head-nod, bounce, air drums, shoulder shimmy, full jump — pick what fits the energy)` : ' (no steady BPM, so sway with the energy)'}. Name the exact second you would lose it.`,
    '3. Body stuff — the goosebumps moment (timestamp + why), singalong urge, chest-thump bass moment, the part that makes you close your eyes or grin. Only what the reading supports.',
    '4. One-line verdict — how this track FEELS, like telling a friend.',
    'Keep it under ~350 words. Dance first, numbers as proof, never a spreadsheet.',
  ].join('\n');
}

/**
 * Dance profile for the on-screen dancer: beat period from BPM
 * (honest fallback sway when no tempo), bounce amplitude from the
 * loudest section's bass+energy, mood from tempo+energy.
 */
export function danceProfile(analysis, sections) {
  const secs = sections ?? sectionEnergies(analysis);
  const bpm = analysis?.tempo?.bpm ?? null;
  const peakEnergy = secs.length ? Math.max(...secs.map((s) => s.energy)) : 0.3;
  const peakBass = secs.length ? Math.max(...secs.map((s) => s.bass)) : 0.3;
  const amplitude = round(0.15 + 0.85 * clamp01(peakEnergy * 0.6 + peakBass * 0.4));
  const mood = !bpm ? 'sway'
    : bpm < 85 || peakEnergy < 0.3 ? 'calm'
    : bpm >= 125 && peakEnergy >= 0.55 ? 'big'
    : 'bouncy';
  return {
    bpm,
    beatSeconds: bpm ? round(60 / bpm, 3) : 0.857, // ~70 BPM honest sway
    tempoDetected: Boolean(bpm),
    amplitude,
    mood,
    peakEnergy: round(peakEnergy),
    label: bpm
      ? `Dancing at ${bpm} BPM · ${mood} moves`
      : 'No steady tempo detected — swaying with the energy instead',
  };
}

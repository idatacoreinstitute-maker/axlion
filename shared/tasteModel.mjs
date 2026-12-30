// Audion taste training: a transparent weighted feature model that
// learns one person's taste from their own ratings. NOT a neural
// net and never labelled as one: prediction = bias + sum of
// weight x (feature - 0.5), and every real rating corrects the
// weights by the prediction error ("trains on itself"). Dopamine
// here is the person's own 0-10 felt hit (their rating), never a
// brain measurement. Reaction-video excitement is an ESTIMATE from
// motion energy + loudness, corrected by the person's real rating.
// Profiles live on-device; trading is manual JSON export/import.
// Blend = average taste across people WITH variance; Invent =
// average plus variation, clearly labelled invented.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const clamp01 = (v) => clamp(v, 0, 1);
const round = (v, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export const TASTE_FEATURES = [
  'bass', 'mid', 'high', 'energy', 'tempo', 'loudness',
  'pitch', 'duration', 'drop', 'quiet',
];
export const FEATURE_LABELS = {
  bass: 'bass', mid: 'mids', high: 'highs', energy: 'overall energy',
  tempo: 'tempo', loudness: 'loudness', pitch: 'pitch height',
  duration: 'track length', drop: 'drops/builds', quiet: 'quiet parts',
};

/** Normalized 0..1 feature vector from an Audion analysis + sections. */
export function trackFeatures(analysis, sections = []) {
  const secs = sections.length ? sections : [];
  const avg = (k) => (secs.length ? mean(secs.map((s) => s[k] ?? 0)) : 0.3);
  const bpm = analysis?.tempo?.bpm ?? null;
  const pitchHz = analysis?.pitch?.medianHz ?? null;
  return {
    bass: round(clamp01(avg('bass'))),
    mid: round(clamp01(avg('mid'))),
    high: round(clamp01(avg('high'))),
    energy: round(clamp01(avg('energy'))),
    tempo: round(bpm ? clamp01((bpm - 50) / 140) : 0.35),
    loudness: round(clamp01(((analysis?.loudness?.rmsDb ?? -30) + 55) / 50)),
    pitch: round(pitchHz ? clamp01(Math.log2(pitchHz / 80) / Math.log2(1600 / 80)) : 0.4),
    duration: round(clamp01((analysis?.durationSeconds ?? 60) / 420)),
    drop: round(clamp01(secs.filter((s) => s.label === 'drop' || s.label === 'building').length /
      Math.max(1, secs.length) * 2.5)),
    quiet: round(clamp01(secs.filter((s) => s.label === 'quiet' || s.label === 'easing').length /
      Math.max(1, secs.length) * 2)),
  };
}

export function newTasteProfile(name, opts = {}) {
  return {
    id: opts.id ?? `taste-${Math.random().toString(36).slice(2, 10)}`,
    name: String(name || 'Me').slice(0, 40),
    createdAt: opts.createdAt ?? new Date().toISOString(),
    invented: Boolean(opts.invented),
    bias: 5,
    weights: Object.fromEntries(TASTE_FEATURES.map((f) => [f, 0])),
    ratings: [],
    reactionCalib: { offset: 0, count: 0, mae: null },
  };
}

export function predictDopamine(profile, features) {
  let score = profile?.bias ?? 5;
  for (const f of TASTE_FEATURES) {
    score += (profile?.weights?.[f] ?? 0) * ((features?.[f] ?? 0.5) - 0.5);
  }
  return round(clamp(score, 0, 10), 1);
}

/**
 * One rating trains the model: prediction error nudges bias and
 * each weight toward what this person actually felt. Returns a new
 * profile (input untouched) plus the before/after numbers.
 */
export function trainOnRating(profile, rating) {
  const features = Object.fromEntries(
    TASTE_FEATURES.map((f) => [f, clamp01(rating.features?.[f] ?? 0.5)]));
  const predicted = predictDopamine(profile, features);
  const actual = clamp(rating.dopamine, 0, 10);
  const error = actual - predicted;
  const n = profile.ratings.length;
  const lr = 0.9 / (1 + n * 0.06);
  const weights = { ...profile.weights };
  for (const f of TASTE_FEATURES) {
    weights[f] = round(clamp((weights[f] ?? 0) + lr * error * (features[f] - 0.5) * 2, -8, 8), 3);
  }
  const entry = {
    at: rating.at ?? new Date().toISOString(),
    sourceName: String(rating.sourceName ?? 'track').slice(0, 120),
    features,
    raw: rating.raw ?? {},
    dopamine: actual,
    danceUrge: clamp(rating.danceUrge ?? actual, 0, 10),
    goosebumps: Boolean(rating.goosebumps),
    replay: Boolean(rating.replay),
    predicted,
    fromReaction: Boolean(rating.fromReaction),
  };
  const next = {
    ...profile,
    bias: round(clamp(profile.bias + lr * error * 0.35, 0, 10), 3),
    weights,
    ratings: [...profile.ratings, entry].slice(-500),
  };
  return { profile: next, predicted, actual, error: round(error, 1) };
}

/** Mean absolute prediction error over the last N rated tracks. */
export function predictionMae(profile, lastN = 10) {
  const rated = (profile?.ratings ?? []).filter((r) => Number.isFinite(r.predicted));
  const slice = rated.slice(-lastN);
  if (!slice.length) return null;
  return round(mean(slice.map((r) => Math.abs(r.dopamine - r.predicted))), 2);
}

/** Plain-words taste summary for Astra + UI. Honest about count. */
export function tasteSummary(profile) {
  const ratings = profile?.ratings ?? [];
  if (!ratings.length) {
    return `${profile?.name ?? 'This person'} has not rated any tracks yet — taste unknown, no guessing.`;
  }
  const sorted = [...TASTE_FEATURES].sort(
    (a, b) => Math.abs(profile.weights[b] ?? 0) - Math.abs(profile.weights[a] ?? 0));
  const loves = sorted.filter((f) => (profile.weights[f] ?? 0) > 0.4).slice(0, 3)
    .map((f) => FEATURE_LABELS[f]);
  const cools = sorted.filter((f) => (profile.weights[f] ?? 0) < -0.4).slice(0, 2)
    .map((f) => FEATURE_LABELS[f]);
  const loved = ratings.filter((r) => r.dopamine >= 7);
  const bpms = loved.map((r) => r.raw?.bpm).filter((b) => Number.isFinite(b));
  const mae = predictionMae(profile);
  const parts = [
    `${profile.name}'s taste from ${ratings.length} rated track${ratings.length === 1 ? '' : 's'} ` +
      `(average dopamine ${round(mean(ratings.map((r) => r.dopamine)), 1)}/10` +
      (mae != null ? `, recent prediction error ±${mae}` : '') + ').',
  ];
  if (loves.length) parts.push(`Lights up for: ${loves.join(', ')}.`);
  if (cools.length) parts.push(`Cools down on: ${cools.join(', ')}.`);
  if (bpms.length) {
    parts.push(`Loved tracks sit around ${Math.round(Math.min(...bpms))}–${Math.round(Math.max(...bpms))} BPM.`);
  }
  const goose = ratings.filter((r) => r.goosebumps).length;
  if (goose) parts.push(`Goosebumps on ${goose} of ${ratings.length}.`);
  return parts.join(' ');
}

/**
 * Reaction-video excitement ESTIMATE from motion energy (frame
 * differencing) + voice/track loudness. Motion 0..1 normalized by
 * the caller. Never mind-reading: confidence says how much signal
 * there was, and the person's real rating corrects the offset.
 */
export function estimateReactionDopamine(signals, calib = { offset: 0 }) {
  const motion = clamp01(signals?.motionScore ?? 0);
  const peak = clamp01(signals?.motionPeak ?? motion);
  const loud = clamp01(((signals?.loudnessDb ?? -35) + 55) / 50);
  const frames = signals?.frames ?? 0;
  const raw = 1.5 + motion * 4.5 + peak * 2 + loud * 2 + (calib?.offset ?? 0);
  const confidence = frames >= 60 ? 'medium' : frames >= 15 ? 'low-medium' : 'low';
  return {
    estimate: round(clamp(raw, 0, 10), 1),
    confidence,
    label: 'Estimate from movement + loudness — not mind-reading. Your real rating corrects it.',
  };
}

/** The person's real rating trains the reaction estimator's offset. */
export function trainReactionCalib(calib, estimate, actual) {
  const count = (calib?.count ?? 0) + 1;
  const err = clamp(actual, 0, 10) - estimate;
  const offset = round(clamp((calib?.offset ?? 0) + err * (0.6 / (1 + count * 0.15)), -4, 4), 3);
  const prevMae = calib?.mae;
  const mae = round(prevMae == null ? Math.abs(err)
    : prevMae + (Math.abs(err) - prevMae) / count, 2);
  return { offset, count, mae };
}

/** What one profile's loved tracks look like, per feature 0..1. */
export function preferredFeatures(profile) {
  const ratings = profile?.ratings ?? [];
  if (!ratings.length) {
    // No ratings: derive a soft preference from weights alone
    // (invented profiles carry weights but no ratings).
    return Object.fromEntries(TASTE_FEATURES.map((f) => [
      f, round(clamp01(0.5 + (profile?.weights?.[f] ?? 0) / 8)),
    ]));
  }
  return Object.fromEntries(TASTE_FEATURES.map((f) => {
    let num = 0; let den = 0;
    for (const r of ratings) {
      const w = 0.15 + (r.dopamine / 10) ** 2;
      num += w * (r.features?.[f] ?? 0.5); den += w;
    }
    return [f, round(clamp01(num / den))];
  }));
}

/**
 * Blend across people: average preferred feature WITH variance.
 * std near 0 = everyone agrees; high std = split taste.
 */
export function blendProfiles(profiles) {
  const prefs = profiles.map(preferredFeatures);
  const features = {};
  for (const f of TASTE_FEATURES) {
    const xs = prefs.map((p) => p[f]);
    const m = mean(xs);
    const variance = mean(xs.map((x) => (x - m) ** 2));
    features[f] = {
      mean: round(m), variance: round(variance, 4), std: round(Math.sqrt(variance)),
      agree: Math.sqrt(variance) < 0.12,
    };
  }
  return {
    people: profiles.map((p) => p.name),
    features,
    avgDopamine: round(mean(profiles.map((p) => (p.ratings.length
      ? mean(p.ratings.map((r) => r.dopamine)) : p.bias))), 1),
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Invent a taste from the blend: average plus variation, so it is
 * related to everyone but identical to nobody. Returns a recipe
 * (what the invented song wants) + a saveable invented profile.
 */
export function inventFromBlend(profiles, seed = Date.now()) {
  const blend = blendProfiles(profiles);
  const rand = mulberry32(Math.floor(seed) || 1);
  const invented = {};
  for (const f of TASTE_FEATURES) {
    const { mean: m, std } = blend.features[f];
    const spread = Math.max(std, 0.09);
    invented[f] = round(clamp01(m + (rand() * 2 - 1) * spread * 1.4));
  }
  const bpm = Math.round(50 + invented.tempo * 140);
  const curve = Array.from({ length: 8 }, (_, i) => {
    const arc = Math.sin((i / 7) * Math.PI); // build then ease
    return round(clamp01(invented.energy * (0.45 + 0.75 * arc) +
      (i === 5 ? invented.drop * 0.25 : 0) - (i === 1 ? invented.quiet * 0.2 : 0)));
  });
  const recipe = {
    bpmRange: [Math.max(50, bpm - 8), Math.min(190, bpm + 8)],
    bass: invented.bass, mid: invented.mid, high: invented.high,
    energy: invented.energy, loudness: invented.loudness,
    pitch: invented.pitch, durationMinutes: round(1 + invented.duration * 6, 1),
    drop: invented.drop, quiet: invented.quiet,
    energyCurve: curve,
    mood: invented.energy > 0.62 ? 'big and bright'
      : invented.energy < 0.35 ? 'calm and warm' : 'groovy and steady',
    fromPeople: blend.people,
  };
  const profile = newTasteProfile(`Invented (${blend.people.join(' + ')})`, { invented: true });
  profile.bias = clamp(blend.avgDopamine ?? 6, 0, 10);
  for (const f of TASTE_FEATURES) profile.weights[f] = round((invented[f] - 0.5) * 6, 3);
  return { recipe, profile, blend };
}

export function buildInventPrompt(recipe) {
  return [
    'You are Astra in Axlion. Audion blended the taste of ' +
      `${recipe.fromPeople.join(', ')} (average taste plus variation) and INVENTED a song recipe nobody has heard. Describe the invented song like a friend hyping a track that does not exist yet — honest that it is invented from their taste, never pretend it is a real song or that you heard it.`,
    `Recipe: ${recipe.bpmRange[0]}–${recipe.bpmRange[1]} BPM, mood ${recipe.mood}, ` +
      `bass ${recipe.bass}, mids ${recipe.mid}, highs ${recipe.high}, energy ${recipe.energy}, ` +
      `about ${recipe.durationMinutes} minutes, drop strength ${recipe.drop}, quiet parts ${recipe.quiet}.`,
    `Energy curve across 8 sections: ${recipe.energyCurve.join(' → ')}.`,
    'Walk the sections: how it opens, where it builds, the drop moment, the quiet breath, the ending. Name why each person in the blend would feel their dopamine hit, and where their tastes split so the invention had to compromise. Under ~300 words, alive, no lab voice.',
  ].join('\n');
}

/** Trading: one profile as a small JSON code, shared manually. */
export function exportProfile(profile) {
  return JSON.stringify({ kind: 'axlion-audion-taste', version: 1, profile });
}

export function importProfile(text) {
  let data;
  try { data = JSON.parse(String(text ?? '')); } catch {
    throw new Error('That taste code is not valid JSON.');
  }
  if (data?.kind !== 'axlion-audion-taste' || !data.profile) {
    throw new Error('That is not an Audion taste code.');
  }
  const p = data.profile;
  const clean = newTasteProfile(p.name || 'Imported', {
    id: `taste-${Math.random().toString(36).slice(2, 10)}`,
    invented: Boolean(p.invented),
  });
  clean.bias = clamp(p.bias ?? 5, 0, 10);
  for (const f of TASTE_FEATURES) clean.weights[f] = clamp(p.weights?.[f] ?? 0, -8, 8);
  clean.ratings = (Array.isArray(p.ratings) ? p.ratings : []).slice(-500).map((r) => ({
    at: String(r.at ?? ''), sourceName: String(r.sourceName ?? 'track').slice(0, 120),
    features: Object.fromEntries(TASTE_FEATURES.map((f) => [f, clamp01(r.features?.[f] ?? 0.5)])),
    raw: (r.raw && typeof r.raw === 'object') ? r.raw : {},
    dopamine: clamp(r.dopamine ?? 5, 0, 10),
    danceUrge: clamp(r.danceUrge ?? r.dopamine ?? 5, 0, 10),
    goosebumps: Boolean(r.goosebumps), replay: Boolean(r.replay),
    predicted: Number.isFinite(r.predicted) ? clamp(r.predicted, 0, 10) : null,
    fromReaction: Boolean(r.fromReaction),
  }));
  clean.reactionCalib = {
    offset: clamp(p.reactionCalib?.offset ?? 0, -4, 4),
    count: Math.max(0, Math.floor(p.reactionCalib?.count ?? 0)),
    mae: Number.isFinite(p.reactionCalib?.mae) ? p.reactionCalib.mae : null,
  };
  return clean;
}

// Axlion recommendation algorithm (Afraz 2026-12-15: "add an
// algorithm in Axlion for recommended web pages in browser or
// recommended CAD tools based on AI inventions").
//
// Privacy first, unlike social-media algorithms: this runs 100%
// on-device. Signals (pages visited, presets/tools used, AI
// inventions created) live only in this browser's localStorage,
// owner-scoped, capped, and are never sent to any server, model,
// or analytics. No engagement bait: the score is transparent
// tag affinity with time decay + a small daily exploration bonus
// for variety, every pick explains WHY, and dismiss/reset/off
// are always one tap away.
//
// Pure logic shared by the React panels and tests.

export const MAX_RECO_EVENTS = 300;
export const MAX_RECO_DISMISSED = 200;
const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000; // taste fades in 2 weeks

const cleanStr = (v, max) =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const cleanTags = (tags) =>
  [...new Set((Array.isArray(tags) ? tags : [])
    .map((t) => cleanStr(t, 32).toLowerCase())
    .filter(Boolean))].slice(0, 12);

/** Strip query/hash (tokens live there) — keep origin + path only. */
export function recoSafeUrl(url) {
  try {
    const u = new URL(cleanStr(url, 2000));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return `${u.origin}${u.pathname}`.slice(0, 500);
  } catch {
    return '';
  }
}

/** Infer topic tags from a page url/title (local keyword rules). */
const TOPIC_RULES = [
  ['video', /youtube|vimeo|twitch|video/],
  ['code', /github|gitlab|stackoverflow|developer|mdn|docs\.|programming|javascript|python/],
  ['science', /nasa|science|physics|space|astronomy|wikipedia/],
  ['biology', /biology|cell|dna|anatomy|khanacademy/],
  ['games', /steam|game|minecraft|roblox/],
  ['music', /spotify|music|soundcloud/],
  ['news', /news|bbc|cnn/],
  ['ai', /\bai\b|openai|anthropic|huggingface|machine learning/],
  ['cad', /cad|3d|blender|tinkercad|onshape/],
  ['linux', /linux|alpine|ubuntu|fedora|arch/],
  ['math', /math|khanacademy|wolfram/],
  ['art', /art|draw|design|figma/],
];
export function inferTags(text) {
  const hay = cleanStr(text, 600).toLowerCase();
  return TOPIC_RULES.filter(([, re]) => re.test(hay)).map(([tag]) => tag);
}

export function emptyRecoState() {
  return { enabled: true, events: [], dismissed: [] };
}

/** Validate whatever came out of localStorage; never throw. */
export function parseRecoState(raw) {
  if (!raw || typeof raw !== 'object') return emptyRecoState();
  const events = (Array.isArray(raw.events) ? raw.events : [])
    .filter((e) => e && typeof e === 'object' && cleanStr(e.id, 500))
    .map((e) => ({
      kind: ['page', 'preset', 'tool', 'invention'].includes(e.kind) ? e.kind : 'page',
      id: cleanStr(e.id, 500),
      title: cleanStr(e.title, 120),
      tags: cleanTags(e.tags),
      ts: Number.isFinite(e.ts) ? e.ts : 0,
      weight: Math.min(5, Math.max(0.1, Number(e.weight) || 1)),
    }))
    .slice(-MAX_RECO_EVENTS);
  const dismissed = [...new Set((Array.isArray(raw.dismissed) ? raw.dismissed : [])
    .map((d) => cleanStr(d, 500)).filter(Boolean))].slice(-MAX_RECO_DISMISSED);
  return { enabled: raw.enabled !== false, events, dismissed };
}

/** Record one local signal. Returns new state (input untouched). */
export function recordRecoEvent(state, event, now = Date.now()) {
  const s = parseRecoState(state);
  if (!s.enabled) return s;
  const id = event?.kind === 'page' ? recoSafeUrl(event.id) : cleanStr(event?.id, 500);
  if (!id) return s;
  const tags = cleanTags([
    ...(Array.isArray(event.tags) ? event.tags : []),
    ...inferTags(`${event.title ?? ''} ${id}`),
  ]);
  const next = {
    kind: ['page', 'preset', 'tool', 'invention'].includes(event.kind) ? event.kind : 'page',
    id,
    title: cleanStr(event.title, 120),
    tags,
    ts: now,
    weight: Math.min(5, Math.max(0.1, Number(event.weight) || 1)),
  };
  // Collapse repeat visits to the same item within 10 minutes.
  const last = s.events[s.events.length - 1];
  const events = last && last.id === id && now - last.ts < 10 * 60_000
    ? [...s.events.slice(0, -1), { ...next, weight: Math.min(5, last.weight + 0.25) }]
    : [...s.events, next];
  return { ...s, events: events.slice(-MAX_RECO_EVENTS) };
}

export function dismissReco(state, id) {
  const s = parseRecoState(state);
  const clean = cleanStr(id, 500);
  if (!clean || s.dismissed.includes(clean)) return s;
  return { ...s, dismissed: [...s.dismissed, clean].slice(-MAX_RECO_DISMISSED) };
}

export function resetReco(state) {
  return { ...emptyRecoState(), enabled: parseRecoState(state).enabled };
}

/** Decayed tag affinity profile from local events. */
export function recoProfile(state, now = Date.now()) {
  const s = parseRecoState(state);
  const tags = new Map();
  const items = new Map();
  for (const e of s.events) {
    const decay = Math.pow(0.5, Math.max(0, now - e.ts) / HALF_LIFE_MS);
    const w = e.weight * decay;
    items.set(e.id, (items.get(e.id) ?? 0) + w);
    for (const t of e.tags) tags.set(t, (tags.get(t) ?? 0) + w);
  }
  return { tags, items, eventCount: s.events.length };
}

// Deterministic daily exploration: same picks all day, rotates
// tomorrow, no randomness stored anywhere.
function explorationBonus(id, now) {
  const day = Math.floor(now / 86_400_000);
  let h = day * 2654435761;
  for (const c of String(id)) h = (h ^ c.charCodeAt(0)) * 16777619;
  return ((h >>> 0) % 1000) / 1000; // 0..1
}

/**
 * Rank candidates [{id,title,tags,url?}] for this device.
 * Returns [{...candidate, score, why}] best first, dismissed and
 * (optionally) just-used items removed. Cold start (no signals)
 * still returns the catalog in a stable daily-rotated order with
 * an honest "starter pick" reason.
 */
export function recommend(state, candidates, { limit = 6, now = Date.now(), excludeIds = [] } = {}) {
  const s = parseRecoState(state);
  if (!s.enabled) return [];
  const { tags, items, eventCount } = recoProfile(s, now);
  const dismissed = new Set(s.dismissed);
  const excluded = new Set(excludeIds);
  const lastEvent = s.events[s.events.length - 1];

  const scored = (Array.isArray(candidates) ? candidates : [])
    .filter((c) => c && cleanStr(c.id, 500) && !dismissed.has(c.id) && !excluded.has(c.id))
    .map((c) => {
      const cTags = cleanTags([...(c.tags ?? []), ...inferTags(`${c.title ?? ''} ${c.id}`)]);
      const matched = cTags
        .map((t) => ({ tag: t, score: tags.get(t) ?? 0 }))
        .filter((m) => m.score > 0)
        .sort((a, b) => b.score - a.score);
      const affinity = matched.reduce((sum, m) => sum + m.score, 0);
      const familiarity = items.get(c.id) ?? 0;
      // Familiar-but-not-just-used is good; the exact last item is
      // boring, so it takes a novelty penalty instead of a boost.
      const justUsed = lastEvent?.id === c.id;
      const score =
        affinity * 2 +
        Math.min(familiarity, 3) * 0.6 -
        (justUsed ? 4 : 0) +
        explorationBonus(c.id, now) * (eventCount ? 0.35 : 1);
      let why;
      if (matched.length && lastEvent && cTags.some((t) => lastEvent.tags.includes(t))) {
        why = `Because you used ${lastEvent.title || lastEvent.id} (${matched[0].tag})`;
      } else if (matched.length) {
        why = `You like ${matched.slice(0, 2).map((m) => m.tag).join(' + ')} on this device`;
      } else if (familiarity > 0) {
        why = 'You opened this before';
      } else {
        why = eventCount ? 'Something new to explore' : 'Starter pick — use Axlion and this learns locally';
      }
      return { ...c, tags: cTags, score: Math.round(score * 100) / 100, why };
    })
    .sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));

  // Diversity: at most 2 picks sharing the same top tag, so one
  // obsession cannot fill the whole rail like a social feed.
  const picked = [];
  const tagCount = new Map();
  for (const c of scored) {
    const top = c.tags[0] ?? '';
    if (top && (tagCount.get(top) ?? 0) >= 2 && picked.length < scored.length - 1) continue;
    picked.push(c);
    if (top) tagCount.set(top, (tagCount.get(top) ?? 0) + 1);
    if (picked.length >= limit) break;
  }
  return picked;
}

/** Curated starter web pages for the Browser rail. */
export const PAGE_CATALOG = [
  { id: 'https://www.youtube.com', title: 'YouTube', tags: ['video'] },
  { id: 'https://en.wikipedia.org', title: 'Wikipedia', tags: ['science', 'history'] },
  { id: 'https://developer.mozilla.org', title: 'MDN Web Docs', tags: ['code'] },
  { id: 'https://github.com', title: 'GitHub', tags: ['code'] },
  { id: 'https://www.khanacademy.org', title: 'Khan Academy', tags: ['math', 'biology', 'science'] },
  { id: 'https://www.nasa.gov', title: 'NASA', tags: ['science', 'space'] },
  { id: 'https://huggingface.co', title: 'Hugging Face', tags: ['ai', 'code'] },
  { id: 'https://www.tinkercad.com', title: 'Tinkercad', tags: ['cad', '3d'] },
  { id: 'https://store.steampowered.com', title: 'Steam', tags: ['games'] },
  { id: 'https://open.spotify.com', title: 'Spotify', tags: ['music'] },
  { id: 'https://www.wolframalpha.com', title: 'WolframAlpha', tags: ['math', 'science'] },
  { id: 'https://alpinelinux.org', title: 'Alpine Linux', tags: ['linux'] },
];

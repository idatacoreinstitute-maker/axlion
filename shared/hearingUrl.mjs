// Pure URL classification/parsing for Axlion hearing-from-URL.
// Fetching lives server-side (netlify/lib/hearingUrl.mjs) behind the
// access gate + SSRF guard; the browser first tries a direct fetch
// (CORS permitting). Honest scope: direct audio files, public
// streams, .m3u/.pls playlists, and public pages embedding an
// <audio>/og:audio source. Platforms that block extraction
// (YouTube, Spotify, TikTok, ...) are named and refused plainly —
// never faked, never circumvented.

export const HEARING_URL_MAX_BYTES = 3 * 1024 * 1024; // server proxy cap (host response limits); direct browser fetch is uncapped here

const BLOCKED_PLATFORMS = [
  [/youtube\.com|youtu\.be|youtube-nocookie\.com/, 'YouTube'],
  [/spotify\.com/, 'Spotify'],
  [/tiktok\.com/, 'TikTok'],
  [/instagram\.com/, 'Instagram'],
  [/facebook\.com|fb\.watch/, 'Facebook'],
  [/(^|\.)x\.com|twitter\.com/, 'X/Twitter'],
  [/music\.apple\.com|podcasts\.apple\.com/, 'Apple Music/Podcasts'],
  [/tidal\.com/, 'Tidal'],
  [/deezer\.com/, 'Deezer'],
  [/soundcloud\.com/, 'SoundCloud'],
  [/vimeo\.com/, 'Vimeo'],
  [/twitch\.tv/, 'Twitch'],
  [/bandcamp\.com/, 'Bandcamp'],
];

const AUDIO_EXT = /\.(mp3|wav|wave|ogg|oga|opus|m4a|aac|flac|webm)(\?|#|$)/i;
const VIDEO_EXT = /\.(mp4|mov|m4v)(\?|#|$)/i; // screen recordings etc: extract audio track, never assume direct audio
const PLAYLIST_EXT = /\.(m3u|pls)(\?|#|$)/i;
const HLS_EXT = /\.m3u8(\?|#|$)/i;

/** Classify a hearing URL. Returns {kind, platform?} kind:
 * blocked | audio | video | playlist | hls | page */
export function classifyHearingUrl(raw) {
  let url;
  try { url = new URL(String(raw ?? '').trim()); } catch { return { kind: 'invalid' }; }
  const host = url.hostname.toLowerCase();
  for (const [re, name] of BLOCKED_PLATFORMS) {
    if (re.test(host)) return { kind: 'blocked', platform: name };
  }
  if (HLS_EXT.test(url.pathname)) return { kind: 'hls' };
  if (PLAYLIST_EXT.test(url.pathname)) return { kind: 'playlist' };
  if (VIDEO_EXT.test(url.pathname)) return { kind: 'video' };
  if (AUDIO_EXT.test(url.pathname)) return { kind: 'audio' };
  return { kind: 'page' };
}

export function blockedPlatformMessage(platform) {
  return `${platform} blocks audio extraction, so Axlion can't hear that link directly. ` +
    'Use a direct audio/video-file link (mp3/wav/ogg/m4a/mov/mp4), a public stream/playlist URL, ' +
    'or download it and use "Hear an audio or video file".';
}

/** First stream URL from an .m3u or .pls playlist body, resolved
 * against base. Returns null when none. */
export function parsePlaylist(body, baseUrl) {
  const text = String(body ?? '');
  const candidates = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith('[')) continue;
    if (/^[A-Za-z]+\d*\s*=/.test(t) && !/^File\d+\s*=/i.test(t)) continue; // pls metadata
    const pls = t.match(/^File\d+\s*=\s*(.+)$/i);
    candidates.push(pls ? pls[1].trim() : t);
  }
  for (const c of candidates) {
    try {
      const u = new URL(c, baseUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    } catch { /* keep looking */ }
  }
  return null;
}

/** Audio source embedded in a public HTML page: og:audio meta,
 * <audio src>, or <source src> inside audio. Resolved vs base. */
export function extractEmbeddedAudio(html, baseUrl) {
  const text = String(html ?? '').slice(0, 512 * 1024);
  const patterns = [
    /<meta[^>]+property=["']og:audio(?::url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:audio(?::url)?["']/i,
    /<audio[^>]+src=["']([^"']+)["']/i,
    /<audio[\s\S]{0,2000}?<source[^>]+src=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (!m) continue;
    try {
      const u = new URL(m[1].replace(/&amp;/g, '&'), baseUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    } catch { /* keep looking */ }
  }
  return null;
}

export function isAudioContentType(ct) {
  const t = String(ct ?? '').toLowerCase().split(';')[0].trim();
  return t.startsWith('audio/') || t === 'application/ogg' ||
    t === 'video/quicktime' || t === 'video/mp4' || t === 'video/x-m4v' ||
    t === 'video/webm' ||
    t === 'application/octet-stream' || t === 'binary/octet-stream';
}
export function isPlaylistContentType(ct) {
  const t = String(ct ?? '').toLowerCase();
  return t.includes('mpegurl') || t.includes('x-scpls') || t.includes('audio/x-mpegurl');
}

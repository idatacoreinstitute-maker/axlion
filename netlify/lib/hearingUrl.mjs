// Server fetch for hearing-from-URL: gated by accessGate in the
// function wrapper, SSRF-guarded (validateBrowseUrl on every hop,
// incl. redirects/playlist/embedded targets), size/time capped.
// Returns base64 audio for the browser to decode+analyze on-device;
// the server never analyzes or stores it.
import { validateBrowseUrl } from '../../shared/urlGuard.mjs';
import {
  HEARING_URL_MAX_BYTES, classifyHearingUrl, blockedPlatformMessage,
  parsePlaylist, extractEmbeddedAudio, isAudioContentType, isPlaylistContentType,
} from '../../shared/hearingUrl.mjs';

const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const MAX_DEPTH = 2; // page -> audio, playlist -> stream

async function fetchCapped(url, fetchFn, maxBytes) {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const checked = validateBrowseUrl(current);
    if (checked.error) throw Object.assign(new Error(checked.error), { status: 400 });
    const res = await fetchFn(checked.url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'audio/*,text/html,application/vnd.apple.mpegurl,*/*;q=0.5', 'user-agent': 'Axlion-Hearing/1.0' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location'), checked.url).toString();
      continue;
    }
    if (!res.ok) throw Object.assign(new Error(`That URL answered HTTP ${res.status}; no audio fetched.`), { status: 422 });
    const reader = res.body?.getReader?.();
    if (!reader) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) throw tooBig();
      return { buf, contentType: res.headers.get('content-type') || '', finalUrl: checked.url };
    }
    const chunks = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        // Live streams never end: keep the capped prefix (mp3/ogg
        // decode fine truncated) instead of failing the hear.
        const ct = res.headers.get('content-type') || '';
        if (isAudioContentType(ct) && !ct.toLowerCase().startsWith('video/')) {
          chunks.push(Buffer.from(value));
          return { buf: Buffer.concat(chunks).subarray(0, maxBytes), contentType: ct, finalUrl: checked.url, truncated: true };
        }
        throw tooBig();
      }
      chunks.push(Buffer.from(value));
    }
    return { buf: Buffer.concat(chunks), contentType: res.headers.get('content-type') || '', finalUrl: checked.url };
  }
  throw Object.assign(new Error('Too many redirects fetching that URL.'), { status: 422 });
}
function tooBig() {
  return Object.assign(new Error(
    `Audio is over the ${Math.round(HEARING_URL_MAX_BYTES / 1048576)} MB server-proxy limit. ` +
    'Try a shorter clip, or download it and use "Hear an audio or video file" (no size limit there).'),
  { status: 413 });
}

/** Resolve a URL to audio bytes. fetchFn injectable for tests. */
export async function fetchHearingAudio(rawUrl, fetchFn = fetch, depth = 0) {
  const cls = classifyHearingUrl(rawUrl);
  if (cls.kind === 'invalid') throw Object.assign(new Error('Enter a full URL like https://example.com/song.mp3.'), { status: 400 });
  if (cls.kind === 'blocked') throw Object.assign(new Error(blockedPlatformMessage(cls.platform)), { status: 422 });
  if (cls.kind === 'hls') throw Object.assign(new Error(
    'That is an HLS (.m3u8) stream — segmented audio Axlion cannot decode yet. ' +
    'Use a direct audio file or an .m3u/.pls playlist instead.'), { status: 422 });

  const { buf, contentType, finalUrl, truncated } = await fetchCapped(String(rawUrl).trim(), fetchFn, HEARING_URL_MAX_BYTES);

  if (cls.kind === 'playlist' || isPlaylistContentType(contentType)) {
    const stream = parsePlaylist(buf.toString('utf8'), finalUrl);
    if (!stream) throw Object.assign(new Error('Playlist had no stream URL in it.'), { status: 422 });
    if (depth >= MAX_DEPTH) throw Object.assign(new Error('Playlist nesting too deep.'), { status: 422 });
    return fetchHearingAudio(stream, fetchFn, depth + 1);
  }
  if (isAudioContentType(contentType) && !contentType.toLowerCase().includes('text/html')) {
    if (!buf.length) throw Object.assign(new Error('That URL returned empty audio.'), { status: 422 });
    return { base64: buf.toString('base64'), contentType: contentType || 'audio/mpeg', sourceUrl: finalUrl, bytes: buf.length, truncated: Boolean(truncated) };
  }
  if (cls.kind === 'page' || (contentType.toLowerCase().includes('text/html') && cls.kind !== 'video')) {
    const embedded = extractEmbeddedAudio(buf.toString('utf8'), finalUrl);
    if (!embedded) throw Object.assign(new Error(
      'No audio found on that page (no embedded <audio> or og:audio). ' +
      'Paste a direct audio-file/stream link, or download the audio and use "Hear an audio or video file".'), { status: 422 });
    if (depth >= MAX_DEPTH) throw Object.assign(new Error('Embedded-audio nesting too deep.'), { status: 422 });
    return fetchHearingAudio(embedded, fetchFn, depth + 1);
  }
  throw Object.assign(new Error(`That URL returned "${contentType || 'unknown type'}", not audio.`), { status: 422 });
}

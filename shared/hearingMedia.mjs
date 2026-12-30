// Pure media-type helpers for Axlion hearing file input.
// iPhone videos are .MOV (video/quicktime); the picker must offer
// video as well as audio, with explicit extensions because iOS
// Safari's picker greys out files it cannot match by MIME alone.

export const HEARING_FILE_ACCEPT =
  'audio/*,video/*,.mov,.mp4,.m4v,.webm,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac';

export const VIDEO_EXTENSIONS = ['mov', 'mp4', 'm4v', 'webm', 'mkv', 'avi'];

const VIDEO_EXT_RE = new RegExp(`\\.(${VIDEO_EXTENSIONS.join('|')})(\\?|#|$)`, 'i');

/** True when a {name, type} pair (File, or URL-derived) is video. */
export function isVideoFile(file) {
  if (!file) return false;
  const type = String(file.type ?? '').toLowerCase();
  if (type.startsWith('video/')) return true;
  if (type.startsWith('audio/')) return false;
  return VIDEO_EXT_RE.test(String(file.name ?? ''));
}

/** MIME guess for a video filename, for Blob construction. */
export function videoMimeForName(name) {
  const ext = String(name ?? '').toLowerCase().match(/\.([a-z0-9]+)(\?|#|$)/)?.[1];
  return {
    mov: 'video/quicktime',
    mp4: 'video/mp4',
    m4v: 'video/x-m4v',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
  }[ext] ?? 'video/mp4';
}

/** Downsample mono PCM to a capped rate (box-average anti-alias).
 * Extracted WAVs are stored at 22050 Hz: 10 min mono 16-bit is
 * ~26.5 MB instead of ~57.6 MB at 48 kHz. */
export const WAV_STORE_RATE = 22050;
export function downsampleMono(samples, fromRate, toRate = WAV_STORE_RATE) {
  if (!samples?.length || fromRate <= toRate) return samples;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

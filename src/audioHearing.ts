// Web Audio side of Axlion hearing: decode files, live mic via
// AnalyserNode (FFT), record-then-analyze, and Web Speech
// transcription where the browser offers it. All DSP lives in
// shared/audioHearing.mjs; nothing leaves the device here.
import {
  analyzeAudio,
  analyzeAudioAsync,
  analyzeFrame,
  HEARING_MAX_SECONDS,
  type AudioAnalysis,
  type TranscriptSegment,
} from '../shared/audioHearing.mjs';
import { isVideoFile, videoMimeForName, downsampleMono, WAV_STORE_RATE } from '../shared/hearingMedia.mjs';

export type { AudioAnalysis, TranscriptSegment };

function audioContext(): AudioContext {
  const Ctor = window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error('Web Audio is not available in this browser.');
  return new Ctor();
}

/** Mix an AudioBuffer down to mono PCM. */
export function bufferToMono(buffer: AudioBuffer): Float32Array {
  const out = new Float32Array(buffer.length);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < buffer.length; i++) out[i] += data[i] / buffer.numberOfChannels;
  }
  return out;
}

export type HearingStatus = (message: string) => void;

const DECODE_FAIL =
  'Could not decode that file in this browser. Audion hears WAV, MP3, M4A, OGG, ' +
  'and the audio track of MOV/MP4/M4V/WebM video — try one of those, or a shorter clip.';

/**
 * Extract a video's audio track entirely on-device: play the blob
 * through a detached <video> routed into Web Audio
 * (MediaElementSource; captureStream fallback), tap PCM with a
 * ScriptProcessor, and silence the output with a zero-gain node —
 * element.muted can starve capture in some browsers, gain-0 cannot.
 * Plays in real time, capped at HEARING_MAX_SECONDS analyzed.
 * Nothing is uploaded.
 */
export async function extractVideoAudio(
  blob: Blob,
  onStatus?: HearingStatus,
): Promise<{ samples: Float32Array; sampleRate: number; truncated: boolean }> {
  const ctx = audioContext();
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  const chunks: Float32Array[] = [];
  let captured = 0;
  const maxSamples = Math.floor(HEARING_MAX_SECONDS * ctx.sampleRate);
  let processor: ScriptProcessorNode | null = null;
  let source: AudioNode | null = null;
  let stream: MediaStream | null = null;
  try {
    onStatus?.('Extracting the audio track…');
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('That video took too long to open. Try a shorter clip.')),
        20_000,
      );
      video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error(
          'This browser could not open that video file. iPhone MOV/MP4 should work — ' +
          'if it is HEVC/H.265 from a newer iPhone, try Settings → Camera → Formats → Most Compatible, or export as MP4.',
        ));
      };
    });
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (duration > 0 && duration < 0.2) {
      throw new Error('That video is too short to hear (under 0.2 seconds).');
    }
    await ctx.resume().catch(() => undefined);
    try {
      source = ctx.createMediaElementSource(video);
    } catch {
      const capture = (video as unknown as {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      });
      const fn = capture.captureStream ?? capture.mozCaptureStream;
      if (!fn) throw new Error('This browser cannot extract audio from video. Try downloading the audio track as M4A/MP3 instead.');
      stream = fn.call(video);
      if (!stream.getAudioTracks().length) {
        throw new Error('That video has no audio track Audion can hear.');
      }
      source = ctx.createMediaStreamSource(stream);
    }
    processor = ctx.createScriptProcessor(4096, 2, 1);
    const silent = ctx.createGain();
    silent.gain.value = 0;
    processor.onaudioprocess = (e) => {
      if (captured >= maxSamples) return;
      const left = e.inputBuffer.getChannelData(0);
      const right = e.inputBuffer.numberOfChannels > 1
        ? e.inputBuffer.getChannelData(1) : left;
      const n = Math.min(left.length, maxSamples - captured);
      const mono = new Float32Array(n);
      for (let i = 0; i < n; i++) mono[i] = (left[i] + right[i]) / 2;
      chunks.push(mono);
      captured += n;
    };
    source.connect(processor);
    processor.connect(silent);
    silent.connect(ctx.destination);

    const analyzeSeconds = Math.min(duration || HEARING_MAX_SECONDS, HEARING_MAX_SECONDS);
    onStatus?.(
      `Extracting the audio track — playing through once (${Math.ceil(analyzeSeconds)}s, nothing uploaded)…`,
    );
    const progress = setInterval(() => {
      onStatus?.(
        `Extracting the audio track — ${Math.min(Math.floor(video.currentTime), HEARING_MAX_SECONDS)}s` +
        `${duration ? ` of ${Math.ceil(analyzeSeconds)}s` : ''}…`,
      );
    }, 1000);
    try {
      await video.play();
    } catch {
      clearInterval(progress);
      throw new Error(
        'The browser blocked Audion from playing that video to extract its audio. ' +
        'Tap Hear again, or try a shorter MOV/MP4 clip.',
      );
    }
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(
        () => resolve(), // stalled tail: analyze what was captured
        (analyzeSeconds + 15) * 1000,
      );
      const done = () => { clearTimeout(deadline); resolve(); };
      video.onended = done;
      video.onerror = () => {
        clearTimeout(deadline);
        if (captured > ctx.sampleRate / 2) resolve();
        else reject(new Error('Playback of that video failed before Audion could hear its audio track.'));
      };
      const watch = setInterval(() => {
        if (video.currentTime >= HEARING_MAX_SECONDS || captured >= maxSamples) {
          clearInterval(watch);
          done();
        } else if (video.ended) {
          clearInterval(watch);
          done();
        }
      }, 250);
      const stopWatch = () => clearInterval(watch);
      video.addEventListener('ended', stopWatch, { once: true });
      setTimeout(stopWatch, (analyzeSeconds + 16) * 1000);
    }).finally(() => clearInterval(progress));

    if (!captured) {
      throw new Error('That video has no audio track Audion can hear (nothing was captured).');
    }
    const samples = new Float32Array(captured);
    let offset = 0;
    let peak = 0;
    for (const chunk of chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
      for (const s of chunk) peak = Math.max(peak, Math.abs(s));
    }
    if (peak === 0) {
      throw new Error('That video\'s audio track is silent or missing — Audion captured only silence.');
    }
    return {
      samples,
      sampleRate: ctx.sampleRate,
      truncated: duration > HEARING_MAX_SECONDS,
    };
  } finally {
    try { video.pause(); } catch { /* already stopped */ }
    video.removeAttribute('src');
    video.load();
    stream?.getTracks().forEach((t) => t.stop());
    try { processor?.disconnect(); } catch { /* noop */ }
    try { source?.disconnect(); } catch { /* noop */ }
    URL.revokeObjectURL(url);
    void ctx.close().catch(() => undefined);
  }
}

export interface HearingResult {
  analysis: AudioAnalysis;
  /** True when the source was a video whose audio track was
   * extracted to WAV internally (no downloadable artifact). */
  extractedFromVideo: boolean;
  /** Extracted WAV saved to the one overwritable IndexedDB slot?
   * null = not a video extraction; false = storage failed, hearing
   * still worked. */
  wavStored: boolean | null;
}

export const AUDION_WAV_DB = 'axlion-audion';
export const AUDION_WAV_KEY = 'audion-last-extracted-wav';

/** Save the extracted WAV in a single overwritable IndexedDB slot
 * (same pattern as VonoVoices samples): every new extraction
 * replaces the last, no growing pile. Throws on quota/private
 * mode; caller treats that as non-fatal. */
export async function storeExtractedWav(wav: Blob, sourceName: string): Promise<void> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB unavailable');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(AUDION_WAV_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('wav')) req.result.createObjectStore('wav');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('wav', 'readwrite');
      tx.objectStore('wav').put(
        { blob: wav, sourceName, savedAt: new Date().toISOString() },
        AUDION_WAV_KEY,
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
  } finally {
    db.close();
  }
}

/** Wrap mono PCM in a lossless WAV blob (16-bit). Audion listens
 * to this extracted WAV; it is internal only, never a download. */
export function encodeWav(samplesIn: Float32Array, sampleRateIn: number): Blob {
  // Stored WAV is capped at 22050 Hz mono: 10 min ≈ 26.5 MB in the
  // one overwritable slot, not ~57.6 MB at 48 kHz.
  const samples = downsampleMono(samplesIn, sampleRateIn, WAV_STORE_RATE);
  const sampleRate = Math.min(sampleRateIn, WAV_STORE_RATE);
  const bytes = 44 + samples.length * 2;
  const buffer = new ArrayBuffer(bytes);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** Decode bytes at the capped store rate where possible, so a
 * 10-minute song does not allocate 48 kHz stereo PCM. Safari
 * decodes MP4/MOV AAC directly here — the fast extraction path. */
async function decodeMono(blob: Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const data = await blob.arrayBuffer();
  try {
    const offline = new OfflineAudioContext(1, 1, WAV_STORE_RATE);
    const buffer = await offline.decodeAudioData(data.slice(0));
    return { samples: bufferToMono(buffer), sampleRate: buffer.sampleRate };
  } catch {
    const ctx = audioContext();
    try {
      const buffer = await ctx.decodeAudioData(data);
      return { samples: bufferToMono(buffer), sampleRate: buffer.sampleRate };
    } finally {
      void ctx.close().catch(() => undefined);
    }
  }
}

async function hearWithProgress(
  samples: Float32Array,
  sampleRate: number,
  label: string,
  onStatus?: HearingStatus,
): Promise<AudioAnalysis> {
  return analyzeAudioAsync(samples, sampleRate, {
    onProgress: (f) => onStatus?.(`${label} ${Math.round(f * 100)}%…`),
  });
}

async function analyzeBlob(
  blob: Blob,
  name: string,
  onStatus?: HearingStatus,
): Promise<HearingResult> {
  if (isVideoFile({ name, type: blob.type })) {
    // Afraz's rule: a video file is not direct audio. Ignore the
    // graphics, extract the audio track into WAV, hear that WAV.
    onStatus?.('Video file spotted — ignoring the graphics');
    let samples: Float32Array;
    let sampleRate: number;
    let truncated = false;
    try {
      // Fast path: direct decode of the audio track (Safari does
      // MP4/MOV AAC natively). No realtime play-through needed.
      onStatus?.('Extracting the audio track to WAV…');
      ({ samples, sampleRate } = await decodeMono(blob));
      truncated = samples.length > HEARING_MAX_SECONDS * sampleRate;
      if (truncated) samples = samples.slice(0, HEARING_MAX_SECONDS * sampleRate);
    } catch {
      // Fallback only: realtime capture. Warn honestly — this
      // takes as long as the clip itself.
      onStatus?.(
        'Fast extraction failed — playing the video through to capture its audio. ' +
        'This takes as long as the clip itself…',
      );
      ({ samples, sampleRate, truncated } = await extractVideoAudio(blob, onStatus));
      onStatus?.('Extracting the audio track to WAV…');
    }
    const wav = encodeWav(samples, sampleRate);
    let wavStored = true;
    try {
      await storeExtractedWav(wav, name);
    } catch {
      wavStored = false; // non-fatal: hearing still works
      onStatus?.('Could not save the extracted WAV on-device (storage full or private mode) — hearing it anyway…');
    }
    const decoded = await decodeMono(wav);
    const analysis = await hearWithProgress(
      decoded.samples, decoded.sampleRate, 'Hearing the extracted WAV…', onStatus);
    return {
      analysis: truncated && !analysis.truncated
        ? { ...analysis, truncated: true }
        : analysis,
      extractedFromVideo: true,
      wavStored,
    };
  }
  try {
    const { samples, sampleRate } = await decodeMono(blob);
    const analysis = await hearWithProgress(samples, sampleRate, 'Hearing…', onStatus);
    return { analysis, extractedFromVideo: false, wavStored: null };
  } catch (decodeError) {
    throw new Error(DECODE_FAIL, { cause: decodeError });
  }
}

export async function analyzeAudioFile(
  file: File,
  onStatus?: HearingStatus,
): Promise<HearingResult> {
  return analyzeBlob(file, file.name, onStatus);
}

/** Decode fetched bytes (URL hearing) and analyze; video bytes go
 * through the same extract-audio-to-WAV pipeline as video files. */
export async function analyzeAudioArrayBuffer(
  data: ArrayBuffer,
  opts?: { name?: string; type?: string; onStatus?: HearingStatus },
): Promise<HearingResult> {
  const name = opts?.name ?? '';
  const type = opts?.type || (isVideoFile({ name }) ? videoMimeForName(name) : '');
  return analyzeBlob(new Blob([data], { type }), name, opts?.onStatus);
}

export interface LiveFrame {
  rmsDb: number | null;
  peakDb: number | null;
  pitchHz: number | null;
  note: string | null;
  dominantHz: number;
  centroidHz: number;
  bands: Float64Array;
}

/**
 * Live microphone hearing: AnalyserNode FFT (2048) + shared DSP per
 * animation frame, while MediaRecorder captures the clip so Stop
 * can run the full offline analysis (tempo/spectrogram/key).
 * SpeechRecognition runs alongside when available; its segments
 * are timestamped from record start. stop() releases the mic.
 */
export class MicHearing {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private raf = 0;
  private startedAt = 0;
  private recognition: { stop: () => void } | null = null;
  readonly transcript: TranscriptSegment[] = [];
  readonly speechAvailable: boolean;

  constructor() {
    const w = window as unknown as Record<string, unknown>;
    this.speechAvailable = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  async start(onFrame: (frame: LiveFrame) => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not available in this browser.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.ctx = audioContext();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.55;
    source.connect(this.analyser);
    this.chunks = [];
    this.transcript.length = 0;
    this.startedAt = performance.now();
    if (typeof MediaRecorder !== 'undefined') {
      this.recorder = new MediaRecorder(this.stream);
      this.recorder.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
      this.recorder.start(250);
    }
    this.startSpeech();
    const samples = new Float32Array(this.analyser.fftSize);
    const tick = () => {
      if (!this.analyser || !this.ctx) return;
      this.analyser.getFloatTimeDomainData(samples);
      const f = analyzeFrame(samples, this.ctx.sampleRate);
      onFrame({
        rmsDb: f.rmsDb, peakDb: f.peakDb, pitchHz: f.pitch.hz,
        note: f.pitch.note?.name ?? null, dominantHz: f.dominantHz,
        centroidHz: f.centroidHz, bands: f.bands,
      });
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  private startSpeech() {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (!result.isFinal) continue;
          const now = (performance.now() - this.startedAt) / 1000;
          const text = result[0]?.transcript?.trim();
          if (text) {
            this.transcript.push({
              start: Math.max(0, now - 3), end: now, text,
              confidence: result[0]?.confidence ?? null,
            });
          }
        }
      };
      rec.onerror = () => undefined; // acoustic hearing still works
      rec.start();
      this.recognition = rec;
    } catch {
      this.recognition = null;
    }
  }

  /** Stop, release the mic, and analyze the recorded clip. */
  async stop(): Promise<{ analysis: AudioAnalysis | null; transcript: TranscriptSegment[] }> {
    cancelAnimationFrame(this.raf);
    this.recognition?.stop();
    this.recognition = null;
    const stopped = new Promise<void>((resolve) => {
      if (!this.recorder || this.recorder.state === 'inactive') return resolve();
      this.recorder.onstop = () => resolve();
      this.recorder.stop();
    });
    await stopped;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    let analysis: AudioAnalysis | null = null;
    if (this.chunks.length && this.ctx) {
      try {
        const blob = new Blob(this.chunks, { type: this.recorder?.mimeType || 'audio/webm' });
        const buffer = await this.ctx.decodeAudioData(await blob.arrayBuffer());
        analysis = analyzeAudio(bufferToMono(buffer), buffer.sampleRate);
      } catch {
        analysis = null; // labelled in UI; live frames already shown
      }
    }
    await this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.analyser = null;
    this.recorder = null;
    return { analysis, transcript: [...this.transcript] };
  }
}

interface SpeechRecLike {
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: {
    resultIndex: number;
    results: {
      length: number;
      [index: number]: {
        isFinal: boolean;
        [alt: number]: { transcript: string; confidence?: number };
      };
    };
  }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

// Web Audio side of Axlion hearing: decode files, live mic via
// AnalyserNode (FFT), record-then-analyze, and Web Speech
// transcription where the browser offers it. All DSP lives in
// shared/audioHearing.mjs; nothing leaves the device here.
import {
  analyzeAudio,
  analyzeFrame,
  type AudioAnalysis,
  type TranscriptSegment,
} from '../shared/audioHearing.mjs';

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

export async function analyzeAudioFile(file: File): Promise<AudioAnalysis> {
  const ctx = audioContext();
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    return analyzeAudio(bufferToMono(buffer), buffer.sampleRate);
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

/** Decode fetched audio bytes (URL hearing) and analyze. */
export async function analyzeAudioArrayBuffer(data: ArrayBuffer): Promise<AudioAnalysis> {
  const ctx = audioContext();
  try {
    const buffer = await ctx.decodeAudioData(data);
    return analyzeAudio(bufferToMono(buffer), buffer.sampleRate);
  } finally {
    void ctx.close().catch(() => undefined);
  }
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

export const HEARING_FRAME_SIZE: number;
export const HEARING_HOP_SIZE: number;
export const HEARING_BANDS: number;
export const HEARING_MAX_SECONDS: number;
export interface PitchEstimate {
  hz: number | null; confidence: number;
  note: { name: string; midi: number; cents: number } | null;
}
export interface HearingFrame {
  t: number; rmsDb: number | null; peakDb: number | null;
  centroidHz: number; dominantHz: number; flatness: number;
  pitchHz: number | null; pitchConfidence: number;
}
export interface AudioAnalysis {
  durationSeconds: number; sampleRate: number; truncated: boolean;
  frameSize: number; hopSize: number; frameCount: number;
  loudness: { rmsDb: number | null; peakDb: number | null; silenceRatio: number; frameDb: (number | null)[] };
  pitch: {
    medianHz: number | null;
    note: { name: string; midi: number; cents: number } | null;
    voicedRatio: number;
    track: { t: number; hz: number | null; confidence: number }[];
  };
  tempo: { bpm: number | null; confidence: number };
  key: string | null; chroma: number[]; centroidHz: number;
  spectrogram: { bands: number; hopSeconds: number; frames: number[][] };
  frames: HearingFrame[];
  classification: { kind: string; reason: string; heuristic: boolean };
}
export interface TranscriptSegment {
  start: number; end: number; text: string; confidence: number | null;
}
export function fftComplex(re: Float64Array, im: Float64Array, inverse?: boolean): { re: Float64Array; im: Float64Array };
export function fftMagnitudes(frame: ArrayLike<number>): Float64Array;
export function loudnessOf(samples: ArrayLike<number>): { rms: number; peak: number; rmsDb: number; peakDb: number };
export function noteForHz(hz: number): { name: string; midi: number; cents: number } | null;
export function estimatePitch(frame: ArrayLike<number>, sampleRate: number): PitchEstimate;
export function bandEnergies(mags: Float64Array, sampleRate: number, bands?: number): Float64Array;
export function analyzeFrame(frame: ArrayLike<number>, sampleRate: number): {
  rms: number; peak: number; rmsDb: number | null; peakDb: number | null;
  zeroCrossingRate: number; centroidHz: number; rolloffHz: number;
  flatness: number; dominantHz: number; pitch: PitchEstimate;
  chroma: number[]; bands: Float64Array; mags: Float64Array;
};
export function estimateTempo(onsets: number[], hopSeconds: number): { bpm: number | null; confidence: number };
export function estimateKey(chroma: number[]): string | null;
export function analyzeAudio(samples: Float32Array, sampleRate: number, opts?: { frameSize?: number; hopSize?: number }): AudioAnalysis;
export function analyzeAudioAsync(samples: Float32Array, sampleRate: number, opts?: { frameSize?: number; hopSize?: number; onProgress?: (fraction: number) => void }): Promise<AudioAnalysis>;
export function normalizeTranscript(segments: unknown, durationSeconds?: number): TranscriptSegment[];
export function spectrogramAscii(analysis: AudioAnalysis, cols?: number, rows?: number): string;
export function hearingRepresentation(
  analysis: AudioAnalysis, transcriptSegments?: TranscriptSegment[],
): {
  text: string; hasTranscript: boolean;
  segments: (TranscriptSegment & { meanDb: number | null; meanPitchHz: number | null })[];
};

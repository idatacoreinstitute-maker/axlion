import type { AudioAnalysis } from './audioHearing.mjs';
export interface FeelSection {
  index: number; start: number; end: number;
  bass: number; mid: number; high: number; energy: number;
  meanDb: number | null; pitchMedianHz: number | null;
  pitchMove: string | null; hopSeconds: number | null; label: string;
}
export interface DanceProfile {
  bpm: number | null; beatSeconds: number; tempoDetected: boolean;
  amplitude: number; mood: string; peakEnergy: number; label: string;
}
export function bandCenterHz(band: number, bands: number, sampleRate: number): number;
export function sectionEnergies(analysis: AudioAnalysis, count?: number): FeelSection[];
export function formatSectionReading(sections: FeelSection[]): string;
export function buildFeelPrompt(
  analysis: AudioAnalysis, representationText: string,
  opts?: { sections?: FeelSection[]; hasTranscript?: boolean; tasteSummary?: string; predictedDopamine?: number | null },
): string;
export function danceProfile(analysis: AudioAnalysis, sections?: FeelSection[]): DanceProfile;

import type { AudioAnalysis } from './audioHearing.mjs';
import type { FeelSection } from './hearingFeel.mjs';
export type TasteFeatures = Record<string, number>;
export interface TasteRating {
  at: string; sourceName: string; features: TasteFeatures;
  raw: Record<string, unknown>; dopamine: number; danceUrge: number;
  goosebumps: boolean; replay: boolean; predicted: number | null;
  fromReaction: boolean;
}
export interface TasteProfile {
  id: string; name: string; createdAt: string; invented: boolean;
  bias: number; weights: Record<string, number>; ratings: TasteRating[];
  reactionCalib: { offset: number; count: number; mae: number | null };
}
export interface BlendFeature { mean: number; variance: number; std: number; agree: boolean }
export interface TasteBlend {
  people: string[]; features: Record<string, BlendFeature>; avgDopamine: number;
}
export interface InventRecipe {
  bpmRange: [number, number]; bass: number; mid: number; high: number;
  energy: number; loudness: number; pitch: number; durationMinutes: number;
  drop: number; quiet: number; energyCurve: number[]; mood: string;
  fromPeople: string[];
}
export const TASTE_FEATURES: string[];
export const FEATURE_LABELS: Record<string, string>;
export function trackFeatures(analysis: AudioAnalysis, sections?: FeelSection[]): TasteFeatures;
export function newTasteProfile(name: string, opts?: { id?: string; createdAt?: string; invented?: boolean }): TasteProfile;
export function predictDopamine(profile: TasteProfile, features: TasteFeatures): number;
export function trainOnRating(profile: TasteProfile, rating: {
  features: TasteFeatures; dopamine: number; danceUrge?: number;
  goosebumps?: boolean; replay?: boolean; sourceName?: string;
  raw?: Record<string, unknown>; at?: string; fromReaction?: boolean;
}): { profile: TasteProfile; predicted: number; actual: number; error: number };
export function predictionMae(profile: TasteProfile, lastN?: number): number | null;
export function tasteSummary(profile: TasteProfile): string;
export function estimateReactionDopamine(
  signals: { motionScore?: number; motionPeak?: number; loudnessDb?: number; frames?: number },
  calib?: { offset: number },
): { estimate: number; confidence: string; label: string };
export function trainReactionCalib(
  calib: TasteProfile['reactionCalib'], estimate: number, actual: number,
): TasteProfile['reactionCalib'];
export function preferredFeatures(profile: TasteProfile): TasteFeatures;
export function blendProfiles(profiles: TasteProfile[]): TasteBlend;
export function inventFromBlend(profiles: TasteProfile[], seed?: number): {
  recipe: InventRecipe; profile: TasteProfile; blend: TasteBlend;
};
export function buildInventPrompt(recipe: InventRecipe): string;
export function exportProfile(profile: TasteProfile): string;
export function importProfile(text: string): TasteProfile;

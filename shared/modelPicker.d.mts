export interface BrandedModel {
  id: string;
  label: string;
  version: string;
  kind: 'chat' | 'app';
  role: string;
  oneLiner?: string;
  underlying: string;
  underlyingLabel: string;
  route: string;
  availability: 'ready' | 'unavailable';
  afrazStep: string;
  note: string;
  instruction?: string;
}
export const BRANDED_MODELS: BrandedModel[];
export const BRANDED_MODEL_IDS: string[];
export const LEGACY_BRANDED_MODEL_IDS: Record<string, string>;
export function brandedModelById(id: unknown): BrandedModel | null;
export function brandForChatModel(model: unknown): string;
export function normalizeBrandedModel(value: unknown, fallbackChatModel?: unknown): string;
export function brandedSelectionAction(id: unknown):
  | { type: 'chat'; id: string; model: string; note: string; availability: string; afrazStep: string; oneLiner: string | null }
  | { type: 'app'; id: string; view: string; note: string; availability: string; afrazStep: string; oneLiner: string | null };
export function brandedOptionLabel(entry: BrandedModel): string;

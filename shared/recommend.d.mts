export const MAX_RECO_EVENTS: number;
export const MAX_RECO_DISMISSED: number;
export interface RecoEvent {
  kind: 'page' | 'preset' | 'tool' | 'invention';
  id: string; title: string; tags: string[]; ts: number; weight: number;
}
export interface RecoState { enabled: boolean; events: RecoEvent[]; dismissed: string[] }
export interface RecoCandidate { id: string; title: string; tags?: string[]; url?: string }
export interface RecoPick extends RecoCandidate { tags: string[]; score: number; why: string }
export function recoSafeUrl(url: string): string;
export function inferTags(text: string): string[];
export function emptyRecoState(): RecoState;
export function parseRecoState(raw: unknown): RecoState;
export function recordRecoEvent(state: RecoState, event: Partial<RecoEvent>, now?: number): RecoState;
export function dismissReco(state: RecoState, id: string): RecoState;
export function resetReco(state: RecoState): RecoState;
export function recoProfile(state: RecoState, now?: number):
  { tags: Map<string, number>; items: Map<string, number>; eventCount: number };
export function recommend(
  state: RecoState, candidates: RecoCandidate[],
  opts?: { limit?: number; now?: number; excludeIds?: string[] },
): RecoPick[];
export const PAGE_CATALOG: RecoCandidate[];

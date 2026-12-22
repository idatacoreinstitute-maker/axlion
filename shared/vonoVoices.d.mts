export const VONO_VOICE_STATUSES: string[];
export const AFRAZ_RECORDING_SCRIPT: string[];
export const AFRAZ_SAMPLE_GUIDE: {
  minSeconds: number; idealSeconds: number; maxSeconds: number;
  maxBytes: number; acceptedTypes: string[]; instructions: string;
};
export type VonoVoice = {
  id: string; label: string; kind: string; status: string;
  isDefault: boolean; source: string; consent: string;
  adapterSha256: string | null;
  samples: { id: string; label: string; url: string }[];
  note: string;
};
export const VONO_VOICES: VonoVoice[];
export function getVonoVoice(id: string): VonoVoice | null;
export function defaultVonoVoice(): VonoVoice;
export function resolveVonoVoice(id: string): {
  voice: VonoVoice; fellBack: boolean; requested?: VonoVoice | null;
};
export function validateVoiceSample(input?: {
  type?: string; size?: number; durationSeconds?: number; consent?: boolean;
}): { error: string } | { value: { ok: boolean } };

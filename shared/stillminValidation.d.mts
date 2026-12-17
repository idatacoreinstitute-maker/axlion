export const STILLMIN_SIZES: { id: string; width: number; height: number }[];
export const STILLMIN_DEFAULT_SIZE: string;
export const STILLMIN_MAX_PROMPT_CHARS: number;
export function validateStillminRequest(body?: unknown):
  | { error: string }
  | { value: { prompt: string; size: string; width: number; height: number; seed: number; steps: number; watermark: boolean } };

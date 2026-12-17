export declare const GROLO_MAX_DURATION_SECONDS: number;
export declare const GROLO_LENGTHS: number[];
export declare const GROLO_OVER_LIMIT_MESSAGE: string;
export declare const GROLO_MAX_PROMPT_CHARS: number;
export declare const GROLO_MAX_DIALOGUE_CHARS: number;

export interface GroloRequestValue {
  prompt: string;
  durationSeconds: number;
  steps: number;
  dialogue: string;
  watermark: boolean;
}

export declare function cleanGroloDialogue(raw: unknown): string;

export declare function validateGroloRequest(
  body: unknown,
): { value: GroloRequestValue; error?: undefined } | { error: string; value?: undefined };

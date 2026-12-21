export declare const GROLO_MAX_DURATION_SECONDS: number;
export declare const GROLO_LENGTHS: number[];
export declare const GROLO_OVER_LIMIT_MESSAGE: string;
export declare const GROLO_MAX_PROMPT_CHARS: number;
export declare const GROLO_MAX_DIALOGUE_CHARS: number;
export declare const GROLO_STAGES: string[];
export declare const GROLO_MACHER_PREVIEW_240: Readonly<Record<string, unknown>>;
export declare const GROLO_MACHER_REFINE: Readonly<Record<string, unknown>>;
export declare function groloStagePlan(opts?: {
  preview240?: boolean; durationSeconds?: number; steps?: number;
}): Array<Record<string, unknown>>;

export interface GroloRequestValue {
  prompt: string;
  durationSeconds: number;
  steps: number;
  dialogue: string;
  watermark: boolean;
  preview240: boolean;
  stage: 'preview240' | 'refine' | 'final';
  previewApproved: boolean;
  computeLane: 'cpu' | 'gpu' | 'tpu';
  strategy: 'macher1' | 'macher2';
}

export declare function cleanGroloDialogue(raw: unknown): string;

export declare function validateGroloRequest(
  body: unknown,
): { value: GroloRequestValue; error?: undefined } | { error: string; value?: undefined };

export declare function planMacher2(opts?: { durationSeconds?: number; quotaHoursLeft?: number; reserveHours?: number }): Record<string, unknown> & { error?: string };
export declare function estimateMacher2(opts?: { durationSeconds?: number; exactSegmentSeconds?: number }): Record<string, unknown> & { error?: string };
export declare function macher2Confirm81Plan(opts?: { quotaHoursLeft?: number }): Record<string, unknown> & { error?: string };
export declare const MACHER2_MEASURED: Readonly<Record<string, unknown>>;

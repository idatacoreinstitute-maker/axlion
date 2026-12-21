export declare const MACHER2_MEASURED: Readonly<Record<string, unknown>>;
export declare const MACHER2_SEGMENT_FRAMES: number;
export declare const MACHER2_FPS: number;
export declare const MACHER2_SESSION_OVERHEAD_SECONDS: number;
export declare function estimateMacher2(opts?: {
  durationSeconds?: number; exactSegmentSeconds?: number;
}): Record<string, unknown> & { error?: string };
export declare function planMacher2(opts?: {
  durationSeconds?: number; quotaHoursLeft?: number; reserveHours?: number;
}): Record<string, unknown> & { error?: string };
export declare function macher2Confirm81Plan(opts?: {
  quotaHoursLeft?: number;
}): Record<string, unknown> & { error?: string };

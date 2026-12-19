export declare const MACHER_LANES: string[];
export declare const MACHER_LANE_INFO: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
export declare const MACHER_TASKS: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
export declare function routeMacherTask(
  taskId: string,
  opts?: { preferLane?: string; tpuAvailable?: boolean; tpuParityProven?: boolean },
): { task: string; lane: string; reason: string; error?: undefined } | { error: string };
export declare function macherLanePlan(opts?: {
  durationSeconds?: number; watermark?: boolean; dialogue?: string;
  tpuAvailable?: boolean; tpuParityProven?: boolean;
}): Record<string, unknown>;

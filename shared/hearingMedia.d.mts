export const HEARING_FILE_ACCEPT: string;
export const VIDEO_EXTENSIONS: string[];
export function isVideoFile(file: { name?: string; type?: string } | null | undefined): boolean;
export function videoMimeForName(name: string): string;
export const WAV_STORE_RATE: number;
export function downsampleMono(samples: Float32Array, fromRate: number, toRate?: number): Float32Array;

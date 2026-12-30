export const HEARING_FILE_ACCEPT: string;
export const VIDEO_EXTENSIONS: string[];
export function isVideoFile(file: { name?: string; type?: string } | null | undefined): boolean;
export function videoMimeForName(name: string): string;

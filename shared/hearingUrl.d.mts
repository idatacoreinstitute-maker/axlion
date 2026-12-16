export const HEARING_URL_MAX_BYTES: number;
export function classifyHearingUrl(raw: string): { kind: string; platform?: string };
export function blockedPlatformMessage(platform: string): string;
export function parsePlaylist(body: string, baseUrl: string): string | null;
export function extractEmbeddedAudio(html: string, baseUrl: string): string | null;
export function isAudioContentType(ct: string): boolean;
export function isPlaylistContentType(ct: string): boolean;

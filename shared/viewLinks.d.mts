// Types for shared/viewLinks.mjs (MCP visible view links).
export const AXLION_PUBLIC_BASE_URL: string;
export const VIEW_LINK_PARAM: string;
export const MAX_VIEW_URL_CHARS: number;
export const VIEW_LINK_GATE_NOTE: string;

export interface ViewLinkPayload {
  v: 1;
  k: string;
  [key: string]: unknown;
}

export function sanitizeViewPayload<T>(value: T, forbidden?: string[]): T;
export function encodeViewPayload(payload: unknown, forbidden?: string[]): string;
export function decodeViewPayload(encoded: string | null | undefined): ViewLinkPayload | null;
export function buildViewLink(
  app: string | null,
  payload: ViewLinkPayload,
  opts?: { baseUrl?: string; forbidden?: string[]; maxChars?: number },
): { viewUrl: string; openUrl: string; viewUrlTruncated: boolean };

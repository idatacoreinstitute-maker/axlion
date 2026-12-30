export const FLOW_CLIP_CREDITS: number;
export const FLOW_DAILY_CREDITS_LAST_KNOWN: number;
export const FLOW_REFRESH_LAST_KNOWN: string;
export const FLOW_SETTINGS: string;
export const FLOW_URL: string;
export function flowClipsPerDay(balance?: number): number;
export function prepareFlowClip(prompt: string): any;
export function approveFlowClip(prepared: any, approved: boolean): any;
export function flowImportReceipt(input: any): any;

export const GOLDEN_STATUSES: string[];
export const PUBLISH_STAGES: { id:string; label:string; status:string; note:string }[];
export const SITE_EXAMPLES: string[];
export function siteSlug(name?:string): string;
export function publishFingerprint(name?:string, html?:string): string;
export interface PublishReceipt { name:string; url:string; fingerprint:string; version:string; verified:boolean; at:number }
export function publishGuard(input?: { inFlightFingerprint?:string; receipts?:PublishReceipt[]; fingerprint?:string }): { allowed:boolean; reason:string; receipt?:PublishReceipt };
export function publishFailureCopy(error?:unknown, stage?:string): { status:string; action:string; what:string; workSafe:string; next:string; detail:string };
export function recoveryDecision(check?: { live?:boolean; matches?:boolean; placeholder?:boolean; unknown?:boolean; error?:unknown; status?:number | null }): { outcome:string; action:string; note:string };
export function makeReceipt(input?: { name?:string; url?:string; fingerprint?:string; version?:string; verified?:boolean; at?:number }): PublishReceipt | null;
export function upsertReceipt(receipts:PublishReceipt[], receipt:PublishReceipt | null, cap?:number): PublishReceipt[];
export function normalizeReceipts(value:unknown): PublishReceipt[];
export function normalizeSiteDraft(value:unknown): { task:string; siteName:string; siteHtml:string };
export function receiptLine(receipt:PublishReceipt | null): string;

export const GOLDEN_COPY: Record<string, { status:string; action:string; what:string; workSafe:string; next:string }>;
export function unfinishedSections(html?:string): string[];
export function liveVsPreview(input?: { receipts?:PublishReceipt[]; siteName?:string; siteHtml?:string }): { state:string; label:string; receipt?:PublishReceipt };
export function vaguePromptHelp(task?:string): { status:string; question:string; assumptions:string } | null;
export function refreshRecovery(input?: { attempt?: { fingerprint:string; name?:string; stage?:string; at?:number } | null; receipts?:PublishReceipt[] }): any;

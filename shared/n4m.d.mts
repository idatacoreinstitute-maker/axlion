export const n4mLabel: string;
export const n4mVersion: string;
export const n4mHonestNote: string;
export interface n4mTool { id: string; label: string; scope: string; approval: string; note: string }
export const n4mTools: n4mTool[];
export interface n4mMemory { id: string; text: string; tag: string; createdAt: number }
export interface n4mApproval { id: string; title: string; detail: string; tool: string; payload?: { memoryId?: string } | null; status: 'pending' | 'approved' | 'rejected' | 'executed'; createdAt: number; decidedAt: number | null; executedAt?: number | null }
export function createMemory(input?: { id?: string; text?: string; tag?: string; now?: number }): { memory?: n4mMemory; error?: string };
export function searchMemories(memories: n4mMemory[], query: string): n4mMemory[];
export function forgetMemory(memories: n4mMemory[], id: string): n4mMemory[];
export function createApproval(input?: { id?: string; title?: string; detail?: string; tool?: string; payload?: { memoryId?: string } | null; now?: number }): { approval?: n4mApproval; error?: string };
export function decideApproval(approvals: n4mApproval[], id: string, decision: string, now?: number): { approvals?: n4mApproval[]; executed?: boolean; note?: string; error?: string };
export function pendingApprovals(approvals: n4mApproval[]): n4mApproval[];
export const n4mChatCap: number;
export const n4mPromptCap: number;
export interface n4mChatMessage { id: string; role: 'user' | 'assistant' | 'system'; text: string; createdAt: number }
export function createChatMessage(input?: { id?: string; role?: string; text?: string; now?: number }): { message?: n4mChatMessage; error?: string };
export function appendChatMessage(messages: n4mChatMessage[], message: n4mChatMessage): n4mChatMessage[];
export function buildn4mPrompt(input?: { messages?: n4mChatMessage[]; memories?: n4mMemory[]; approvals?: n4mApproval[]; text?: string }): string;
export function extractn4mReply(data?: unknown): string;
export function resolven4mReply(data?: unknown): { ok: boolean; text: string; error: string };
export function runn4mLocalCommand(input?: { text?: string; memories?: n4mMemory[]; approvals?: n4mApproval[]; makeId?: () => string; now?: number }): { handled: boolean; reply: string; memories: n4mMemory[]; approvals: n4mApproval[]; action: string | null };
export function executeApprovedLocal(input?: { approvals?: n4mApproval[]; memories?: n4mMemory[]; id?: string; now?: number }): { approvals?: n4mApproval[]; memories?: n4mMemory[]; executed?: boolean; note?: string; error?: string };

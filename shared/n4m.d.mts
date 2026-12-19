export const n4mLabel: string;
export const n4mVersion: string;
export const n4mHonestNote: string;
export interface n4mTool { id: string; label: string; scope: string; approval: string; note: string }
export const n4mTools: n4mTool[];
export interface n4mMemory { id: string; text: string; tag: string; createdAt: number }
export interface n4mApproval { id: string; title: string; detail: string; tool: string; status: 'pending' | 'approved' | 'rejected'; createdAt: number; decidedAt: number | null }
export function createMemory(input?: { id?: string; text?: string; tag?: string; now?: number }): { memory?: n4mMemory; error?: string };
export function searchMemories(memories: n4mMemory[], query: string): n4mMemory[];
export function forgetMemory(memories: n4mMemory[], id: string): n4mMemory[];
export function createApproval(input?: { id?: string; title?: string; detail?: string; tool?: string; now?: number }): { approval?: n4mApproval; error?: string };
export function decideApproval(approvals: n4mApproval[], id: string, decision: string, now?: number): { approvals?: n4mApproval[]; executed?: boolean; note?: string; error?: string };
export function pendingApprovals(approvals: n4mApproval[]): n4mApproval[];

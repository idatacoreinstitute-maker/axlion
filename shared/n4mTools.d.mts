export interface n4mToolProposal {
  tool: string; why: string; action: string; willTouch: string;
  willNotTouch: string; reversible: string;
  target?: string; prompt?: string; seconds?: number; credits?: number; task?: string;
  computerTool?: string; args?: Record<string, unknown>;
}
export const n4mToolNames: string[];
export const n4mToolPromptNote: string;
export function validaten4mTool(raw: unknown): { proposal?: n4mToolProposal; error?: string };
export function parsen4mToolProposal(reply: string): { text: string; proposal: n4mToolProposal | null; error: string | null };

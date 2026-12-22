export const estimateTokens: (text: unknown) => number;
export const messagesTokens: (messages: unknown[]) => number;
export function classifyTask(text: unknown): 'easy' | 'normal' | 'hard';
export function modelTier(model: unknown): 'spark' | 'dextram' | 'nemo';
export function maxTokensFor(opts?: { model?: string; text?: string }): number;
export function reasoningEffortFor(opts?: { providerModel?: string; text?: string }): string | null;
export function routeModel(opts?: { requestedModel?: string; text?: string; autoRoute?: boolean }): string;
export function compactHistory(messages: unknown[], opts?: { keepLast?: number; summaryMaxChars?: number }): { messages: unknown[]; summarized: number; savedTokens: number };
export function cacheableQuestion(text: unknown, messages?: unknown[]): boolean;
export class AnswerCache {
  constructor(opts?: { ttlMs?: number; max?: number; nowImpl?: () => number });
  get(model: string, question: string): string | null;
  set(model: string, question: string, content: string): void;
}

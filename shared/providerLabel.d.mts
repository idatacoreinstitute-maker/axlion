export function sanitizeProviderLabel(label: unknown): string | undefined;
export function sanitizeProviderText(text: unknown): string;
export function sanitizeChats<T>(chats: T[]): T[];
export function sanitizeSteps(steps: unknown): Array<Record<string, unknown>>;
export function brandedModelLabel(model: unknown): string;

export interface AxlionApp {
  id: string; view: string; label: string; glyph: string;
  group: 'core' | 'create' | 'astraos' | 'system';
  hint: string; keywords: string; handoffs: string[];
}
export const APP_STATUSES: string[];
export function normalizeStatus(raw: unknown): string;
export const AXLION_APPS: AxlionApp[];
export function axlionApp(view: string): AxlionApp | null;
export function appLabel(view: string): string;
export function sidebarApps(): AxlionApp[];
export function searchApps(query: string): AxlionApp[];
export function handoffsFor(view: string): AxlionApp[];

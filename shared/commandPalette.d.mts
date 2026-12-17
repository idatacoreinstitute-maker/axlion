export interface PaletteItemLike {
  label: string;
  hint?: string;
  keywords?: string;
}
export function filterPaletteItems<T extends PaletteItemLike>(
  items: T[],
  query: string,
  limit?: number,
): T[];
export function movePaletteIndex(current: number, delta: number, count: number): number;

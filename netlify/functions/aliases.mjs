// GET list / POST create addy.io aliases for Alta signup flow. Gated.
import { accessGate } from '../lib/shared.mjs';
import { aliasesHandler } from '../lib/aliases.mjs';

export async function handler(event) {
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  return aliasesHandler(event);
}

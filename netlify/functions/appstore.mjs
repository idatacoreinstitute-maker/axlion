// POST App Store catalog (Flathub proxy). Gated by the security code.
import { accessGate } from '../lib/shared.mjs';
import { appStoreHandler } from '../lib/appstore.mjs';

export async function handler(event) {
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  return appStoreHandler(event);
}

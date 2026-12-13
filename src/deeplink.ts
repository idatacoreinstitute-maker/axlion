// Deep links (Afraz 2026-12-13 correction): "MAKE LINUX THE REAL
// OS NOT THE OS IN THE APP" + "Linux with win11 shell". AstraOS IS
// the real Alpine Linux desktop (Win11-feel Xfce shell INSIDE the
// guest). There is no web OS shell anymore: the AstraOS sidebar
// button boots Linux fullscreen, and every Axlion feature app is a
// fullscreen deep link (?app=<name>) — the same links the desktop
// icons inside the guest open in Epiphany. The access-code gate
// still applies before any of it.

import type { View } from './lib';

/** Feature apps reachable fullscreen via ?app=<name>. */
export const DEEP_LINK_APPS = [
  'animatus', 'minicad', 'neois', 'selfheal', 'appstore', 'browser',
  'terminal', 'files', 'settings', 'cluster', 'maker',
] as const;
export type DeepLinkApp = (typeof DEEP_LINK_APPS)[number];

/** Guest desktop-icon names -> deep-link app (livemaker = maker). */
export const DEEP_LINK_ALIASES: Record<string, DeepLinkApp | 'astraos'> = {
  livemaker: 'maker',
  'live-maker': 'maker',
  selfheal: 'selfheal',
  'self-heal': 'selfheal',
  linux: 'astraos',
  astraos: 'astraos',
};

export function isDeepLinkApp(value: string): value is DeepLinkApp {
  return (DEEP_LINK_APPS as readonly string[]).includes(value);
}

/**
 * Parse ?app=<name> into a View. Unknown/missing -> null (COMMS).
 * 'astraos'/'linux' boot the real Linux desktop fullscreen.
 */
export function viewFromSearch(search: string): View | null {
  let raw: string | null;
  try {
    raw = new URLSearchParams(search).get('app');
  } catch {
    return null;
  }
  if (!raw) return null;
  const name = raw.trim().toLowerCase();
  if (name === 'comms' || name === 'chat') return 'comms';
  const aliased = DEEP_LINK_ALIASES[name];
  if (aliased) return aliased;
  if (isDeepLinkApp(name)) return name;
  return null;
}

/** Canonical ?app= value for a view (null = plain COMMS URL). */
export function searchForView(view: View): string | null {
  if (view === 'comms') return null;
  if (view === 'astraos' || view === 'linux') return '?app=astraos';
  return `?app=${view}`;
}

export const ASTRAOS_IS_LINUX_LABEL =
  'AstraOS is the real Linux desktop: Alpine 3.25 with a ' +
  'Windows 11-feel shell inside the guest. Axlion apps are ' +
  'desktop icons in there; they open fullscreen and the ' +
  'security code gate still applies.';

export const DEEP_LINK_LABELS: Record<DeepLinkApp, string> = {
  animatus: 'Animatus',
  minicad: 'MiniCAD 3D',
  neois: 'Neois',
  selfheal: 'Self-Heal',
  appstore: 'App Store',
  browser: 'Browser',
  terminal: 'Terminal',
  files: 'Files',
  settings: 'Settings',
  cluster: 'Model Cluster',
  maker: 'Live Maker',
};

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
  'terminal', 'files', 'settings', 'cluster', 'maker', 'hearing', 'n4m',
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
  animatus: 'Animatus 2.1',
  minicad: 'Sculptor 1.5',
  neois: 'Arkons',
  selfheal: 'Mendex 1.0',
  appstore: 'App Store',
  browser: 'Browser',
  terminal: 'Terminal',
  files: 'Files',
  settings: 'Settings',
  cluster: 'Model Cluster',
  maker: 'Live Maker',
  hearing: 'Audion 1.0',
  n4m: 'n4m 1.0',
};

// MCP visible view links (Afraz 2026-12-15): ?app=<app>&s=<payload>
// carries the exact spec/state an MCP tool created, so clicking the
// link Claude shows opens Axlion on that result. The gate still
// applies before anything renders; payloads are re-validated by the
// receiving app (MiniCAD/Animatus validators) and never executed.
import { decodeViewPayload, type ViewLinkPayload } from '../shared/viewLinks.mjs';

export type { ViewLinkPayload };

/** Parse the MCP view-link payload from a query string, or null. */
export function viewStateFromSearch(search: string): ViewLinkPayload | null {
  try {
    return decodeViewPayload(new URLSearchParams(search).get('s'));
  } catch {
    return null;
  }
}

const strField = (payload: ViewLinkPayload, key: string, max = 4000): string =>
  typeof payload[key] === 'string' ? (payload[key] as string).slice(0, max) : '';

export interface McpViewSummary {
  kind: string;
  title: string;
  body: string;
  videoUrl?: string;
}

/** Human summary for the "opened from MCP link" panel. MiniCAD and
 * Animatus load their spec into the real app, so they need no panel. */
export function mcpViewSummary(payload: ViewLinkPayload): McpViewSummary | null {
  if (payload.truncated) {
    return {
      kind: payload.k,
      title: strField(payload, 'title', 120) || 'MCP result',
      body: 'This result was too large to carry in a link. The full spec is in the MCP result Claude received; this link opened the right app.',
    };
  }
  switch (payload.k) {
    case 'minicad':
    case 'animatus':
      return null;
    case 'grolo': {
      const videoUrl = strField(payload, 'videoUrl', 2000);
      return {
        kind: 'grolo',
        title: `Grolo job ${strField(payload, 'jobId', 200)}`.trim(),
        body: [
          strField(payload, 'status', 40) && `Status: ${strField(payload, 'status', 40)}`,
          strField(payload, 'prompt', 1000),
          strField(payload, 'dialogue', 500) && `Dialogue: “${strField(payload, 'dialogue', 500)}”`,
        ].filter(Boolean).join('\n'),
        ...(videoUrl.startsWith('https://') ? { videoUrl } : {}),
      };
    }
    case 'neois': {
      const workers = Array.isArray(payload.workers)
        ? (payload.workers as Record<string, unknown>[])
            .map((w) => `${String(w.role ?? 'Arkon')}: ${String(w.text ?? '').slice(0, 800)}`)
            .join('\n\n')
        : '';
      return {
        kind: 'neois',
        title: 'Arkons run result',
        body: [
          strField(payload, 'task', 1000) && `Task: ${strField(payload, 'task', 1000)}`,
          strField(payload, 'synthesis'),
          workers,
        ].filter(Boolean).join('\n\n'),
      };
    }
    case 'browse':
      return {
        kind: 'browse',
        title: strField(payload, 'title', 200) || 'Browsed page',
        body: `${strField(payload, 'url', 2000)}\nThe Browser address is filled in — press Go to load it here.`,
      };
    case 'appstore':
      return {
        kind: 'appstore',
        title: 'App Store search',
        body: `Searching for “${strField(payload, 'query', 80)}”.`,
      };
    case 'selfheal':
      return {
        kind: 'selfheal',
        title: 'Mendex 1.0 Self-Heal checks',
        body: `${String(payload.passed ?? '?')}/${String(payload.total ?? '?')} passed, ${String(payload.failed ?? '?')} failed.`,
      };
    case 'chat':
      return {
        kind: 'chat',
        title: 'Axlion chat reply',
        body: [
          strField(payload, 'message', 1000) && `You: ${strField(payload, 'message', 1000)}`,
          strField(payload, 'reply', 3000),
        ].filter(Boolean).join('\n\n'),
      };
    case 'voice':
      return {
        kind: 'voice',
        title: 'Spoken text',
        body: strField(payload, 'text', 1000),
      };
    case 'status':
      return { kind: 'status', title: 'Axlion status', body: 'Settings and MCP server info are below.' };
    default:
      return null;
  }
}

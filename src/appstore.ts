// App Store client state: apps "installed in AstraOS" are launcher
// icons (desktop + Start) persisted owner-scoped on this device.
// Launching opens the app's homepage/web version in the AstraOS
// Browser — a launcher, never the Linux binary. The real Flatpak
// command path lives in shared/appstore.mjs and is labelled exactly
// in the store UI. Catalog data itself comes from the gated
// /api/appstore proxy (real Flathub data, no client-side fetching).
import {
  isValidAppId,
  validCatalogImageUrl,
  validLauncherUrl,
  type StoreAppDetail,
  type StoreAppSummary,
} from '../shared/appstore.mjs';

export type { StoreAppDetail, StoreAppSummary };

export interface InstalledStoreApp {
  id: string;
  name: string;
  summary: string;
  icon: string | null;
  homepage: string | null;
  installedAt: number;
}

export function installedStoreKey(ownerId: string): string {
  return `appStoreInstalled:${ownerId}`;
}

/** Parse persisted installed launchers; anything malformed drops. */
export function parseInstalledStoreApps(raw: unknown): InstalledStoreApp[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const apps: InstalledStoreApp[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<InstalledStoreApp>;
    if (!isValidAppId(candidate.id) || seen.has(candidate.id as string)) continue;
    const name = String(candidate.name ?? '').trim().slice(0, 80);
    if (!name) continue;
    seen.add(candidate.id as string);
    apps.push({
      id: candidate.id as string,
      name,
      summary: String(candidate.summary ?? '').slice(0, 200),
      icon: validCatalogImageUrl(candidate.icon),
      homepage: validLauncherUrl(candidate.homepage),
      installedAt: Number.isFinite(candidate.installedAt) ? Number(candidate.installedAt) : 0,
    });
  }
  return apps;
}

export function isStoreAppInstalled(installed: InstalledStoreApp[], id: string): boolean {
  return installed.some((app) => app.id === id);
}

/** Install (or refresh) a launcher from a catalog detail/summary. */
export function installStoreApp(
  installed: InstalledStoreApp[],
  app: StoreAppDetail | (StoreAppSummary & { homepage?: string | null }),
  now = Date.now(),
): InstalledStoreApp[] {
  if (!isValidAppId(app.id)) return installed;
  const entry: InstalledStoreApp = {
    id: app.id,
    name: app.name.slice(0, 80),
    summary: app.summary.slice(0, 200),
    icon: validCatalogImageUrl(app.icon),
    homepage: validLauncherUrl('homepage' in app ? app.homepage : null),
    installedAt: now,
  };
  return [...installed.filter((a) => a.id !== app.id), entry];
}

export function uninstallStoreApp(installed: InstalledStoreApp[], id: string): InstalledStoreApp[] {
  return installed.filter((app) => app.id !== id);
}

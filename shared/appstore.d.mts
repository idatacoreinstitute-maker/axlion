export declare const FLATHUB_API_BASE: string;
export declare const APPSTORE_CREDIT: string;
export declare const APPSTORE_LAUNCHER_LABEL: string;
export declare const APPSTORE_LINUX_LABEL: string;
export declare const APPSTORE_NO_HOMEPAGE_LABEL: string;
export declare const APPSTORE_CATEGORIES: string[];
export declare const APPSTORE_ACTIONS: string[];
export declare const APPSTORE_MAX_QUERY_CHARS: number;

export interface StoreAppSummary {
  id: string;
  name: string;
  summary: string;
  icon: string | null;
  developer: string | null;
  license: string | null;
  installsLastMonth: number | null;
}

export interface StoreAppDetail extends Omit<StoreAppSummary, 'installsLastMonth'> {
  description: string;
  screenshots: string[];
  homepage: string | null;
  version: string | null;
  categories: string[];
  downloadSize: number | null;
  installedSize: number | null;
  flatpakCommand: string | null;
}

export interface StoreRequestValue {
  action: string;
  method: string;
  path: string;
  category?: string;
  query?: string;
  appId?: string;
  upstreamBody?: Record<string, unknown>;
}

export declare function isValidAppId(id: unknown): boolean;
export declare function flatpakInstallCommand(id: unknown): string | null;
export declare function validateStoreQuery(
  raw: unknown,
): { value: string; error?: undefined } | { error: string; value?: undefined };
export declare function isValidStoreCategory(category: unknown): boolean;
export declare function validateStoreRequest(
  body: unknown,
): { value: StoreRequestValue; error?: undefined } | { error: string; value?: undefined };
export declare function validCatalogImageUrl(url: unknown): string | null;
export declare function validLauncherUrl(url: unknown): string | null;
export declare function normalizeStoreHit(hit: unknown): StoreAppSummary | null;
export declare function normalizeStoreHits(payload: unknown): StoreAppSummary[];
export declare function normalizeStoreDetail(
  appstream: unknown,
  summary?: unknown,
): StoreAppDetail | null;
export declare function formatStoreBytes(bytes: unknown): string | null;
export declare const APK_EQUIVALENTS: Record<string, string>;
export declare const APK_NO_PACKAGE: Set<string>;
export declare function apkEquivalentFor(id: unknown, name?: unknown): string | null;
export declare const APPSTORE_BROWSE_ONLY_LABEL: string;
export declare const APPSTORE_NO_APK_LABEL: string;

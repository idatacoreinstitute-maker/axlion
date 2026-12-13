// App Store shared logic (Afraz 2026-12-13, "Back to the app store").
// Real catalog data from Flathub — the app repository Fedora ships
// via Flatpak — proxied by netlify/lib/appstore.mjs. This module is
// the pure validation/normalization layer used by BOTH the server
// proxy and the AstraOS App Store window, so they cannot drift.
//
// Install honesty, two real paths, labelled exactly in the UI:
//  1. "Install in AstraOS" adds a launcher icon to the desktop/Start
//     that opens the app's homepage/web version in the AstraOS
//     Browser. It is a launcher, NOT the Linux binary.
//  2. "Install in Linux" is the real Flatpak command
//     (flatpak install flathub <id>) for a real Linux machine
//     (Fedora included) — flatpak stays real-Linux/Fedora only.
//     Inside AstraOS Linux (32-bit Alpine) there is now a real
//     graphical App Store (apk) and a Browser (Epiphany,
//     multi-tab); Flathub has no 32-bit builds, so the flatpak
//     command still cannot succeed inside the guest, and guest
//     apk installs need an internet mode on (public relay or
//     fetch proxy). Never claim an app installed in Linux from
//     this UI.

export const FLATHUB_API_BASE = 'https://flathub.org/api/v2';
export const APPSTORE_CREDIT =
  'Catalog data: Flathub (the Flatpak repository Fedora ships). ' +
  'App Store is an AstraOS window; no Fedora or Flathub logos are used.';

export const APPSTORE_LAUNCHER_LABEL =
  'Install in AstraOS adds a launcher icon to the desktop and Start ' +
  'that opens this app’s homepage/web version in the AstraOS Browser. ' +
  'It is a launcher, not the Linux binary — the binary cannot run in ' +
  'a browser tab.';
export const APPSTORE_LINUX_LABEL =
  'Install in Linux is the real Flatpak command for a real Linux ' +
  'machine (Fedora included) — flatpak stays Fedora/real-Linux ' +
  'only. Inside AstraOS Linux (32-bit Alpine) there is now a ' +
  'real graphical App Store and a Browser (Epiphany, multi-tab); ' +
  'Flathub has no 32-bit builds, so inside Alpine the store is ' +
  'apk (apk add <package>) and this flatpak command will fail ' +
  'inside the guest. Guest installs need an internet mode on in ' +
  'the Linux window (Public relay or Fetch proxy); with Off ' +
  'they cannot download. Nothing is installed in Linux by ' +
  'tapping here.';
export const APPSTORE_NO_HOMEPAGE_LABEL =
  'No homepage/web version in the catalog, so the AstraOS launcher ' +
  'has nowhere to open yet. The Flatpak command below is still real ' +
  'for a Linux machine.';

/** Freedesktop main categories Flathub exposes as collections. */
export const APPSTORE_CATEGORIES = [
  'AudioVideo', 'Development', 'Education', 'Game', 'Graphics',
  'Network', 'Office', 'Science', 'System', 'Utility',
];

export const APPSTORE_ACTIONS = ['popular', 'trending', 'search', 'category', 'detail'];

// Reverse-DNS Flatpak app id: at least two dot-separated segments of
// letters/digits/underscore/hyphen, each starting with a letter or
// underscore. Rejects paths, shell metacharacters, and whitespace so
// the id is always safe inside the flatpak command.
const APP_ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z_][A-Za-z0-9_-]*)+$/;

export function isValidAppId(id) {
  return typeof id === 'string' && id.length >= 3 && id.length <= 128 && APP_ID_PATTERN.test(id);
}

/** The real Flatpak install command, or null for an invalid id. */
export function flatpakInstallCommand(id) {
  if (!isValidAppId(id)) return null;
  return `flatpak install flathub ${id}`;
}

export const APPSTORE_MAX_QUERY_CHARS = 80;

/**
 * Validate a catalog search query: 1-80 chars, letters/numbers and a
 * small punctuation set only. Returns { value } or { error }.
 */
export function validateStoreQuery(raw) {
  const value = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!value) return { error: 'Search query is empty.' };
  if (value.length > APPSTORE_MAX_QUERY_CHARS) {
    return { error: `Search query is too long (max ${APPSTORE_MAX_QUERY_CHARS} characters).` };
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .+&'_-]*$/u.test(value)) {
    return { error: 'Search query has characters the catalog search does not accept.' };
  }
  return { value };
}

export function isValidStoreCategory(category) {
  return APPSTORE_CATEGORIES.includes(category);
}

/**
 * Validate one proxy request body. Returns { value } with the exact
 * upstream path/method/body to use (fixed flathub.org host only — the
 * client can never choose a URL), or { error }.
 */
export function validateStoreRequest(body) {
  if (!body || typeof body !== 'object') return { error: 'App Store request body must be an object.' };
  const action = body.action;
  if (!APPSTORE_ACTIONS.includes(action)) {
    return { error: `Unknown App Store action "${String(action ?? '')}".` };
  }
  if (action === 'popular' || action === 'trending') {
    return { value: { action, method: 'GET', path: `/collection/${action}?page=1&per_page=24` } };
  }
  if (action === 'category') {
    if (!isValidStoreCategory(body.category)) {
      return { error: `Unknown category "${String(body.category ?? '')}".` };
    }
    return {
      value: {
        action, category: body.category, method: 'GET',
        path: `/collection/category/${body.category}?page=1&per_page=24`,
      },
    };
  }
  if (action === 'search') {
    const query = validateStoreQuery(body.query);
    if (query.error) return query;
    return {
      value: {
        action, query: query.value, method: 'POST', path: '/search',
        upstreamBody: { query: query.value, hitsPerPage: 24, page: 1 },
      },
    };
  }
  // detail
  if (!isValidAppId(body.appId)) {
    return { error: `Invalid app id "${String(body.appId ?? '')}".` };
  }
  return { value: { action, appId: body.appId, method: 'GET', path: `/appstream/${body.appId}` } };
}

function cleanText(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Icon/screenshot URLs only from Flathub's media host over https. */
export function validCatalogImageUrl(url) {
  try {
    const parsed = new URL(String(url ?? ''));
    return parsed.protocol === 'https:' && parsed.hostname === 'dl.flathub.org'
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * Launcher homepage: https only, no embedded credentials, no
 * localhost/private hosts. Returns the URL string or null.
 */
export function validLauncherUrl(url) {
  try {
    const parsed = new URL(String(url ?? ''));
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('.')) return null;
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Normalize one catalog hit (popular/trending/category/search). */
export function normalizeStoreHit(hit) {
  if (!hit || typeof hit !== 'object') return null;
  const id = hit.app_id ?? hit.id;
  if (!isValidAppId(id)) return null;
  const name = cleanText(hit.name, 80);
  if (!name) return null;
  return {
    id,
    name,
    summary: cleanText(hit.summary, 200),
    icon: validCatalogImageUrl(hit.icon),
    developer: cleanText(hit.developer_name, 80) || null,
    license: cleanText(hit.project_license, 60) || null,
    installsLastMonth: Number.isFinite(hit.installs_last_month) ? hit.installs_last_month : null,
  };
}

export function normalizeStoreHits(payload) {
  const hits = Array.isArray(payload?.hits) ? payload.hits : [];
  const seen = new Set();
  const apps = [];
  for (const hit of hits) {
    const app = normalizeStoreHit(hit);
    if (app && !seen.has(app.id)) {
      seen.add(app.id);
      apps.push(app);
    }
  }
  return apps;
}

function stripHtml(html, max = 1200) {
  return cleanText(
    String(html ?? '')
      .replace(/<\/(p|li|ul|ol|div)>/gi, ' ')
      .replace(/<[^>]*>/g, ''),
    max,
  );
}

function normalizeScreenshots(screenshots) {
  if (!Array.isArray(screenshots)) return [];
  const out = [];
  for (const shot of screenshots) {
    const sizes = Array.isArray(shot?.sizes) ? shot.sizes : [];
    // Largest width wins; only Flathub media URLs survive.
    const best = sizes
      .map((s) => ({ url: validCatalogImageUrl(s?.src), width: Number(s?.width) || 0 }))
      .filter((s) => s.url)
      .sort((a, b) => b.width - a.width)[0];
    if (best) out.push(best.url);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Normalize appstream detail (+ optional summary sizes) into the
 * store detail shape. Returns null when the payload is not an app.
 */
export function normalizeStoreDetail(appstream, summary) {
  if (!appstream || typeof appstream !== 'object') return null;
  const id = appstream.id;
  if (!isValidAppId(id)) return null;
  const name = cleanText(appstream.name, 80);
  if (!name) return null;
  const release = Array.isArray(appstream.releases) ? appstream.releases[0] : null;
  return {
    id,
    name,
    summary: cleanText(appstream.summary, 200),
    description: stripHtml(appstream.description),
    icon: validCatalogImageUrl(appstream.icon),
    screenshots: normalizeScreenshots(appstream.screenshots),
    developer: cleanText(appstream.developer_name, 80) || null,
    license: cleanText(appstream.project_license, 60) || null,
    homepage: validLauncherUrl(appstream.urls?.homepage),
    version: cleanText(release?.version, 40) || null,
    categories: Array.isArray(appstream.categories)
      ? appstream.categories.filter((c) => typeof c === 'string').slice(0, 6)
      : [],
    downloadSize: Number.isFinite(summary?.download_size) ? summary.download_size : null,
    installedSize: Number.isFinite(summary?.installed_size) ? summary.installed_size : null,
    flatpakCommand: flatpakInstallCommand(id),
  };
}

export function formatStoreBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// App Store catalog proxy: real Flathub data (the Flatpak
// repository Fedora ships), fetched server-side so the browser never
// talks to Flathub directly and CORS/rate limits stay handled here.
// Fixed upstream host (flathub.org) only — validateStoreRequest in
// shared/appstore.mjs builds every upstream path from an allowlisted
// action/category/app-id, so the client can never choose a URL. No
// user cookies, session jar, or secrets are forwarded; Flathub's API
// is keyless. Gated by the Axlion security code in the function.
import { json, parseBody } from './shared.mjs';
import {
  FLATHUB_API_BASE,
  normalizeStoreDetail,
  normalizeStoreHits,
  validateStoreRequest,
} from '../../shared/appstore.mjs';

export const APPSTORE_TIMEOUT_MS = 10000;

async function fetchUpstream(fetchImpl, path, { method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APPSTORE_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${FLATHUB_API_BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        'User-Agent': 'Axlion-AppStore/1.0',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      redirect: 'error',
    });
    let data = null;
    try { data = await res.json(); } catch { /* handled by caller */ }
    return { res, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function appStoreHandler(event, fetchImpl = fetch) {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed. Use POST.' });
  }
  const body = parseBody(event);
  if (body === null) return json(400, { error: 'Invalid JSON body.' });
  const checked = validateStoreRequest(body);
  if (checked.error) return json(400, { error: checked.error });
  const request = checked.value;

  try {
    if (request.action === 'detail') {
      const [appstream, summary] = await Promise.all([
        fetchUpstream(fetchImpl, request.path),
        // Sizes are best-effort: a missing summary never blocks detail.
        fetchUpstream(fetchImpl, `/summary/${request.appId}`).catch(() => null),
      ]);
      if (!appstream.res.ok) {
        return json(appstream.res.status === 404 ? 404 : 502, {
          error: appstream.res.status === 404
            ? `Flathub has no app "${request.appId}".`
            : `Flathub detail failed (${appstream.res.status}).`,
        });
      }
      const detail = normalizeStoreDetail(
        appstream.data,
        summary?.res?.ok ? summary.data : null,
      );
      if (!detail) return json(502, { error: 'Flathub returned a detail payload Axlion could not read.' });
      return json(200, { ok: true, action: 'detail', app: detail });
    }

    const { res, data } = await fetchUpstream(fetchImpl, request.path, {
      method: request.method,
      body: request.upstreamBody,
    });
    if (!res.ok) {
      return json(502, { error: `Flathub ${request.action} failed (${res.status}).` });
    }
    return json(200, {
      ok: true,
      action: request.action,
      ...(request.category ? { category: request.category } : {}),
      ...(request.query ? { query: request.query } : {}),
      apps: normalizeStoreHits(data),
    });
  } catch (err) {
    const timedOut = err?.name === 'AbortError';
    return json(502, {
      error: timedOut
        ? `Flathub did not answer within ${APPSTORE_TIMEOUT_MS / 1000}s. Try again.`
        : `Flathub request failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
}

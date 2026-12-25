// Real Cloudflare Pages publish via Direct Upload (free pages.dev).
// Server-side only; token from env, never returned. Approval is checked
// by the function/planner before this is called. Flow: create/get project
// -> upload-token JWT -> assets/upload -> upsert-hashes -> deployments
// (multipart manifest as plain text field) -> verify live URL.
import { blake3Hex } from './blake3.mjs';
import { cloudflarePagesManifest, cloudflareContentType, AXLION_PLACEHOLDER_HTML } from '../../shared/cloudflarePages.mjs';

const API = 'https://api.cloudflare.com/client/v4';
export function pagesAssetHash(file) {
  const ext = file.path.includes('.') ? file.path.split('.').pop() : '';
  const b64 = Buffer.from(file.content, 'utf8').toString('base64');
  return blake3Hex(b64 + ext).slice(0, 32);
}
async function cf(fetchImpl, path, token, init = {}) {
  const res = await fetchImpl(API + path, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers||{}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const msg = data.errors?.map(e => e.message).join('; ') || `HTTP ${res.status}`;
    const err = new Error(`Cloudflare Pages ${init.method || 'GET'} ${path}: ${msg}`); err.status = res.status; throw err;
  }
  return data.result;
}
export async function publishCloudflarePages({ slug, files, env = process.env, fetchImpl = fetch }) {
  const token = env.CLOUDFLARE_API_TOKEN, account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) {
    const err = new Error('Missing CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID (token needs Cloudflare Pages: Edit). Afraz pastes them in Vercel Production env, then redeploy. Nothing was published.');
    err.missingSecret = !token ? 'CLOUDFLARE_API_TOKEN' : 'CLOUDFLARE_ACCOUNT_ID'; throw err;
  }
  const base = `/accounts/${encodeURIComponent(account)}/pages/projects`;
  try { await cf(fetchImpl, base, token, { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ name: slug, production_branch: 'main' }) }); }
  catch (e) { if (!/already exists|8000002|taken/i.test(e.message)) throw e; }
  // upload-token is GET in the Direct Upload protocol (wrangler); POST
  // here returns HTTP 405 Method Not Allowed from Cloudflare.
  const { jwt } = await cf(fetchImpl, `${base}/${encodeURIComponent(slug)}/upload-token`, token, { method:'GET' });
  if (!jwt) throw new Error('Cloudflare Pages: no upload token returned. Nothing was published.');
  const { manifest, assets, fields } = cloudflarePagesManifest(files, pagesAssetHash);
  await cf(fetchImpl, '/pages/assets/upload', jwt, { method:'POST', headers:{'content-type':'application/json'},
    body: JSON.stringify(assets.map(a => ({ key:a.hash, value:Buffer.from(a.content,'utf8').toString('base64'), metadata:{ contentType: cloudflareContentType(a.path) }, base64:true }))) });
  await cf(fetchImpl, '/pages/assets/upsert-hashes', jwt, { method:'POST', headers:{'content-type':'application/json'},
    body: JSON.stringify({ hashes: assets.map(a => a.hash) }) });
  const form = new FormData();
  form.append('manifest', JSON.stringify(manifest));
  form.append('branch', 'main');
  if (fields._headers) form.append('_headers', fields._headers);
  if (fields._redirects) form.append('_redirects', fields._redirects);
  const dep = await cf(fetchImpl, `${base}/${encodeURIComponent(slug)}/deployments`, token, { method:'POST', body: form });
  const url = dep?.url || `https://${slug}.pages.dev`;
  let verified = false, verifyStatus = null;
  // Content verify, not status-only: Dec 21 placeholder returned 200.
  const index = files.find(f => f.path.replace(/^\.?\//,'') === 'index.html');
  const title = index?.content.match(/<title>([^<]{1,60})<\/title>/i)?.[1]?.trim();
  try {
    const r = await fetchImpl(url); verifyStatus = r.status;
    const body = await r.text().catch(() => '');
    verified = r.status === 200 && body.trim() !== AXLION_PLACEHOLDER_HTML &&
      !/<h1>\s*Hello from Axlion\s*<\/h1>/i.test(body) &&
      (!title || body.includes(title));
  } catch {}
  return { url, deploymentId: dep?.id || null, verified, verifyStatus,
    note: verified ? 'Live verified: HTTP 200 and page content matches published site.'
      : 'Deployment created; live content not verified yet (propagation or mismatch) — open the URL to confirm.' };
}

/** Read-only live check for connection-drop recovery: is the site at
 * slug.pages.dev actually serving this version? Content match, not
 * status-only (placeholder returned 200 on 2026-12-21). No secrets,
 * publishes nothing. */
export async function checkPagesLive({ slug, html = '', fetchImpl = fetch }) {
  const url = `https://${slug}.pages.dev`;
  const title = String(html).match(/<title>([^<]{1,60})<\/title>/i)?.[1]?.trim();
  try {
    const r = await fetchImpl(url);
    const body = await r.text().catch(() => '');
    const placeholder = body.trim() === AXLION_PLACEHOLDER_HTML ||
      /<h1>\s*Hello from Axlion\s*<\/h1>/i.test(body);
    const live = r.status === 200 && body.trim().length > 0 && !placeholder;
    const matches = live && (!title || body.includes(title));
    return { live, matches, placeholder, url, status: r.status };
  } catch {
    return { live: false, matches: false, placeholder: false, url, status: null };
  }
}

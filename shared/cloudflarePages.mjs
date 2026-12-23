// Cloudflare Pages real websites (free, approval-gated). Pure planner:
// never publishes. Publish happens server-side only after approved===true
// (netlify/lib/cloudflarePages.mjs Direct Upload). Free pages.dev domain,
// no card, no domain purchase. Static sites only here; backend/secrets
// are refused (use Vercel) instead of silently dropping server code.
import { planDeploy, deployArtifacts } from './dextramDeploy.mjs';

export const AXLION_PLACEHOLDER_HTML = '<!doctype html><title>My site</title><h1>Hello from Axlion</h1>';

export const CLOUDFLARE_PAGES_LIMITS = {
  maxFiles: 100, maxTotalBytes: 8 * 1024 * 1024, maxFileBytes: 2 * 1024 * 1024,
  note: 'Free plan: 100 projects, 500 builds/mo, unlimited static requests, https://<name>.pages.dev.',
};

export function planCloudflarePagesWebsite({ name, files, html, approved } = {}) {
  let list = Array.isArray(files) ? files.map(f => ({ path: String(f?.path||''), content: String(f?.content??'') })) : [];
  if (!list.length && typeof html === 'string' && html.trim()) {
    list = [{ path: 'index.html', content: html }];
  }
  if (list.length && !list.some(f => f.path === '_headers')) {
    list = [...list, ...deployArtifacts('cloudflare-pages')];
  }
  const errors = [];
  if (list.length > CLOUDFLARE_PAGES_LIMITS.maxFiles) errors.push(`Too many files: ${list.length} (cap ${CLOUDFLARE_PAGES_LIMITS.maxFiles} for Axlion publish).`);
  for (const f of list) {
    if (f.content.length > CLOUDFLARE_PAGES_LIMITS.maxFileBytes) errors.push(`${f.path} too large (cap 2 MiB/file in Axlion publish).`);
    if (/(^|\/)(_worker\.js|functions\/)/.test(f.path)) errors.push(`${f.path}: Pages Functions/worker code is not published by this static route — refused, not dropped.`);
  }
  // Regression guard (2026-12-21): Ironits publish box used to ship this
  // exact placeholder because generated HTML never loaded into it.
  const normPath = (p) => p.replace(/^\.?\//, '');
  const normHtml = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  if (list.some(f => normPath(f.path) === 'index.html' &&
      (normHtml(f.content) === normHtml(AXLION_PLACEHOLDER_HTML) ||
       /<h1>\s*hello from axlion\s*<\/h1>/i.test(f.content)))) {
    errors.push('That is the Axlion placeholder page, not a generated website — run Ironits/Dextram or paste real HTML first. Nothing was published.');
  }
  const plan = planDeploy({ name, files: list, target: 'cloudflare-pages', approved });
  if (plan.validation?.hasBackend) errors.push('Backend/secret code detected — Cloudflare Pages static website route refuses it; use Vercel for backend apps.');
  if (errors.length) return { ...plan, status: 'invalid', errors: [...(plan.errors||[]), ...errors], action: null, files: list };
  const index = list.find(f => f.path === 'index.html');
  const title = index?.content.match(/<title>([^<]{1,60})<\/title>/i)?.[1]?.trim();
  const approvalQuestion = plan.approvalQuestion
    ? `${plan.approvalQuestion} Publishing index.html (${index?.content.length ?? 0} bytes${title ? `, title "${title}"` : ''}).`
    : plan.approvalQuestion;
  return { ...plan, approvalQuestion, files: list, freeNote: CLOUDFLARE_PAGES_LIMITS.note };
}

/** Manifest for Direct Upload: { "/path": hash32 }. _headers/_redirects
 * are deployment fields, not assets, so they are excluded here. */
export function cloudflarePagesManifest(files, hashAsset) {
  const manifest = {}; const assets = []; const fields = {};
  for (const f of files) {
    if (f.path === '_headers' || f.path === '_redirects') { fields[f.path] = f.content; continue; }
    const hash = hashAsset(f);
    if (!/^[0-9a-f]{32}$/.test(hash)) throw new Error(`Bad asset hash for ${f.path}`);
    manifest['/' + f.path.replace(/^\/+/, '')] = hash;
    assets.push({ ...f, hash });
  }
  return { manifest, assets, fields };
}

export function cloudflareContentType(path) {
  const ext = String(path).split('.').pop().toLowerCase();
  return ({ html:'text/html; charset=utf-8', css:'text/css; charset=utf-8', js:'text/javascript; charset=utf-8',
    json:'application/json', svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg',
    gif:'image/gif', webp:'image/webp', ico:'image/x-icon', txt:'text/plain; charset=utf-8',
    woff2:'font/woff2', woff:'font/woff', mp4:'video/mp4', webm:'video/webm' })[ext] || 'application/octet-stream';
}

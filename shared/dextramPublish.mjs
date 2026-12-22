// Dextram publish-website (Afraz 2026-12-21): Dextram uses the SAME
// Cloudflare Pages route as Ironits — shared planner here, shared
// server Direct Upload (netlify/lib/cloudflarePages.mjs) via
// /api/cloudflare-pages. Approval tap first, name.pages.dev verify,
// exact step errors from the server. Never publishes by itself.
import { planCloudflarePagesWebsite } from './cloudflarePages.mjs';

/** Largest complete HTML doc in a Dextram reply (fenced or raw), else null. */
export function extractWebsiteHtml(reply) {
  const text = String(reply ?? '');
  const candidates = [];
  for (const m of text.matchAll(/```(?:html)?\s*\n([\s\S]*?)```/gi)) candidates.push(m[1]);
  const raw = text.match(/<!doctype html[\s\S]*?<\/html>/i) || text.match(/<html[\s\S]*?<\/html>/i);
  if (raw) candidates.push(raw[0]);
  const html = candidates
    .map((c) => c.trim())
    .filter((c) => /<(html|body|h1|div|main|section)[\s>]/i.test(c))
    .sort((a, b) => b.length - a.length)[0];
  if (!html) return null;
  return /<html[\s>]/i.test(html) ? html : `<!doctype html>\n<html><head><meta charset="utf-8"><title>Axlion site</title></head><body>\n${html}\n</body></html>`;
}

export function websiteNameFromHtml(html, fallback = 'axlion-site') {
  const title = String(html ?? '').match(/<title>([^<]{1,60})<\/title>/i)?.[1]?.trim();
  return title || fallback;
}

/** Approval-gated Dextram -> Cloudflare Pages plan (Ironits route). */
export function planDextramPublish({ name, reply, html, approved } = {}) {
  const siteHtml = html ?? extractWebsiteHtml(reply);
  if (!siteHtml) {
    return { status: 'invalid', source: 'dextram', action: null,
      errors: ['No complete HTML website found in the Dextram reply — ask Dextram for one self-contained HTML page first.'] };
  }
  const plan = planCloudflarePagesWebsite({
    name: name || websiteNameFromHtml(siteHtml), html: siteHtml, approved,
  });
  return { ...plan, source: 'dextram', html: siteHtml };
}

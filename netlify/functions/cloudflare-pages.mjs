// POST /api/cloudflare-pages — real free website on Cloudflare Pages.
// Gated + approval-gated: without approved:true returns the plan and
// publishes nothing. Secrets server-side only.
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { planCloudflarePagesWebsite } from '../../shared/cloudflarePages.mjs';
import { publishCloudflarePages, checkPagesLive } from '../lib/cloudflarePages.mjs';
import { slugifyProject } from '../../shared/dextramDeploy.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event); if (blocked) return blocked;
  const body = parseBody(event); if (!body) return json(400, { error: 'Request body must be valid JSON.' });
  // Connection-drop recovery: read-only "is it live?" check. Publishes
  // nothing, needs no approval, still behind the access gate.
  if (body.action === 'check-live') {
    const slug = slugifyProject(body.name);
    const check = await checkPagesLive({ slug, html: typeof body.html === 'string' ? body.html : '' });
    return json(200, { status: 'checked', slug, ...check });
  }
  const plan = planCloudflarePagesWebsite(body);
  const { files, ...publicPlan } = plan;
  if (plan.status !== 'ready') return json(plan.status === 'invalid' ? 400 : 200, publicPlan);
  try {
    const result = await publishCloudflarePages({ slug: plan.slug, files });
    return json(201, { status:'published', ...result, slug: plan.slug, predictedUrl: plan.action.url });
  } catch (err) {
    return json(err.missingSecret ? 503 : 502, { error: err.message, ...(err.missingSecret ? { missingSecret: err.missingSecret } : {}) });
  }
}

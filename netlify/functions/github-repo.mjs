// POST /api/github-repo — Axlion creates a private GitHub repo.
// Gate + explicit approval: without approved:true returns the plan and
// creates nothing. Token server-side env only; honest setup state when
// AXLION_GITHUB_TOKEN is missing. Private only, no delete route.
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { planGithubRepo, GITHUB_REPO_ENV, GITHUB_REPO_SETUP_STEP, GITHUB_APP_NOTE } from '../../shared/githubRepo.mjs';
import { createGithubRepo } from '../lib/githubRepo.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event); if (blocked) return blocked;
  const body = parseBody(event); if (!body) return json(400, { error: 'Request body must be valid JSON.' });
  const plan = planGithubRepo(body);
  const configured = Boolean(String(process.env[GITHUB_REPO_ENV] ?? '').trim());
  const setup = configured ? null : { missingSecret: GITHUB_REPO_ENV, setupStep: GITHUB_REPO_SETUP_STEP, appNote: GITHUB_APP_NOTE };
  if (plan.status === 'invalid') return json(400, { ...plan, configured, setup });
  if (plan.status !== 'ready') return json(200, { ...plan, configured, setup });
  try {
    const result = await createGithubRepo({ name: plan.name, description: plan.description });
    return json(201, { status: 'created', ...result });
  } catch (err) {
    return json(err.missingSecret ? 503 : 502, {
      error: err.message,
      ...(err.missingSecret ? { missingSecret: err.missingSecret, setupStep: err.setupStep, appNote: GITHUB_APP_NOTE } : {}),
    });
  }
}

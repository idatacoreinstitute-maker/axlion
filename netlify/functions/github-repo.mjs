// POST /api/github-repo — Axlion creates a private GitHub repo and
// imports its own code into it. Gate + explicit approval for both:
// without approved:true returns the plan and writes nothing. Import
// plan shows file count/size manifest; non-empty target additionally
// needs overwriteApproved:true after the warning. Token server env
// only; honest setup state when missing. Private only, no delete.
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { planGithubRepo, planGithubImport, GITHUB_REPO_ENV, GITHUB_REPO_SETUP_STEP, GITHUB_APP_NOTE } from '../../shared/githubRepo.mjs';
import { createGithubRepo, planAxlionImport, importAxlionCode } from '../lib/githubRepo.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event); if (blocked) return blocked;
  const body = parseBody(event); if (!body) return json(400, { error: 'Request body must be valid JSON.' });
  const configured = Boolean(String(process.env[GITHUB_REPO_ENV] ?? '').trim());
  const setup = configured ? null : { missingSecret: GITHUB_REPO_ENV, setupStep: GITHUB_REPO_SETUP_STEP, appNote: GITHUB_APP_NOTE };
  const fail = (err) => json(err.missingSecret ? 503 : err.code === 'overwrite-approval-required' ? 409 : 502, {
    error: err.message,
    ...(err.missingSecret ? { missingSecret: err.missingSecret, setupStep: err.setupStep, appNote: GITHUB_APP_NOTE } : {}),
    ...(err.manifest ? { manifest: err.manifest, target: err.target } : {}),
  });

  if (body.action === 'import-plan' || body.action === 'import') {
    const nameCheck = planGithubImport({ name: body.name });
    if (nameCheck.status === 'invalid') return json(400, { ...nameCheck, configured, setup });
    if (!configured) return json(503, { error: `GitHub import is not set up yet: ${GITHUB_REPO_ENV} is missing.`, configured, setup });
    try {
      const { manifest, target } = await planAxlionImport({ name: nameCheck.name });
      const plan = planGithubImport({ name: body.name, approved: body.approved, overwriteApproved: body.overwriteApproved, manifest, target });
      if (plan.status === 'invalid') return json(400, { ...plan, configured, setup });
      if (plan.status !== 'ready') return json(200, { ...plan, configured, setup });
      const result = await importAxlionCode({ name: plan.name, overwrite: plan.action.overwrite });
      return json(201, { status: 'imported', ...result });
    } catch (err) { return fail(err); }
  }

  const plan = planGithubRepo(body);
  if (plan.status === 'invalid') return json(400, { ...plan, configured, setup });
  if (plan.status !== 'ready') return json(200, { ...plan, configured, setup });
  try {
    const result = await createGithubRepo({ name: plan.name, description: plan.description });
    return json(201, { status: 'created', ...result });
  } catch (err) { return fail(err); }
}

// Axlion creates its own GitHub repos (Afraz, 2026-12-24).
// Pure planner: never creates. Creation happens server-side only after
// approved===true AND the security gate passed (netlify/functions/
// github-repo.mjs). Private only — this route cannot make a public repo,
// cannot delete, and carries no token (server env only).
export const GITHUB_REPO_ENV = 'AXLION_GITHUB_TOKEN';
export const GITHUB_REPO_SETUP_STEP =
  'Afraz step: GitHub → Settings → Developer settings → Personal access tokens → '
  + 'Fine-grained tokens → Generate new token. Resource owner: idatacoreinstitute-maker. '
  + 'Repository access: All repositories (a new repo cannot be picked before it exists). '
  + 'Permissions → Repository permissions → Administration: Read and write '
  + '(+ Contents: Read and write if Axlion should also push code into the new repo). '
  + 'Generate, copy it yourself, paste it in Vercel → axlion → Settings → '
  + 'Environment Variables as AXLION_GITHUB_TOKEN (Production, Secret), then redeploy. '
  + 'Never paste the token in chat or code.';
export const GITHUB_APP_NOTE =
  'The Muse GitHub App cannot create repos for Axlion: its create_repository tool '
  + 'exists but GitHub refused it with 403 "Resource not accessible by integration" '
  + '(2026-12-23) — that App lacks Administration/repository-creation permission, and '
  + 'only its owner (Meta) can change App permissions. Axlion therefore uses its own '
  + 'fine-grained token above.';

export function planGithubRepo({ name, description, approved } = {}) {
  const cleanName = String(name ?? '').trim();
  const cleanDesc = String(description ?? '').trim().slice(0, 350);
  const errors = [];
  if (!cleanName) errors.push('Repo name is required.');
  else if (cleanName.length > 100) errors.push('Repo name is too long (max 100 characters).');
  else if (!/^[A-Za-z0-9._-]+$/.test(cleanName)) errors.push('Repo name may only use letters, numbers, dot, underscore and hyphen.');
  else if (cleanName === '.' || cleanName === '..' || /\.git$/i.test(cleanName)) errors.push('Repo name cannot be "." , ".." or end in .git.');
  if (errors.length) return { status: 'invalid', errors, action: null, name: cleanName, private: true };
  const approvalQuestion =
    `Create private GitHub repo "${cleanName}" under idatacoreinstitute-maker? `
    + 'Private only, empty (no starter files), nothing deleted.';
  if (approved !== true) {
    return { status: 'awaiting-approval', errors: [], action: null, name: cleanName, description: cleanDesc, private: true, approvalQuestion };
  }
  return {
    status: 'ready', errors: [], name: cleanName, description: cleanDesc, private: true,
    approvalQuestion,
    action: { type: 'create-github-repo', name: cleanName, description: cleanDesc, private: true, autoInit: false },
  };
}

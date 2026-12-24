// Server-side GitHub repo creation for Axlion. Token from env only
// (AXLION_GITHUB_TOKEN, fine-grained PAT, Administration read/write).
// Private only, empty repo, no delete route exists here.
import { GITHUB_REPO_ENV, GITHUB_REPO_SETUP_STEP } from '../../shared/githubRepo.mjs';

export async function createGithubRepo({ name, description = '', env = process.env, fetchImpl = fetch } = {}) {
  const token = String(env[GITHUB_REPO_ENV] ?? '').trim();
  if (!token) {
    const err = new Error(`GitHub repo creation is not set up yet: ${GITHUB_REPO_ENV} is missing. ${GITHUB_REPO_SETUP_STEP}`);
    err.missingSecret = GITHUB_REPO_ENV;
    err.setupStep = GITHUB_REPO_SETUP_STEP;
    throw err;
  }
  const res = await fetchImpl('https://api.github.com/user/repos', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      'user-agent': 'axlion',
    },
    body: JSON.stringify({ name, description, private: true, auto_init: false }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = String(data?.message ?? '').slice(0, 300);
    let hint = '';
    if (res.status === 401) hint = ' Token rejected — it may be expired or revoked; generate a new fine-grained token and update AXLION_GITHUB_TOKEN in Vercel, then redeploy.';
    else if (res.status === 403) hint = ' Permission refused — the token needs Repository permissions → Administration: Read and write, resource owner idatacoreinstitute-maker, repository access All repositories. Fix the token on GitHub, update AXLION_GITHUB_TOKEN in Vercel, redeploy.';
    else if (res.status === 422) hint = ' GitHub says that name is taken or invalid — pick another name. Nothing was created.';
    const err = new Error(`GitHub repo creation failed (${res.status})${detail ? `: ${detail}` : ''}.${hint}`);
    err.status = res.status;
    throw err;
  }
  return {
    fullName: data.full_name,
    htmlUrl: data.html_url,
    private: data.private === true,
    defaultBranch: data.default_branch ?? null,
  };
}

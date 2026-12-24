// Server-side GitHub repo creation for Axlion. Token from env only
// (AXLION_GITHUB_TOKEN, fine-grained PAT, Administration read/write).
// Private only, empty repo, no delete route exists here.
import { GITHUB_REPO_ENV, GITHUB_REPO_SETUP_STEP, AXLION_SOURCE_REPO, isExcludedImportPath } from '../../shared/githubRepo.mjs';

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

// Server-side import of Axlion's own code into a new private repo.
// Source tree is read from Axlion's GitHub repo (always current, no
// snapshot baked into the serverless bundle), secrets/build junk are
// excluded, and the snapshot lands as ONE new commit via Git trees.
// Empty target: create ref. Non-empty: only with overwrite approval,
// new commit on top of existing head — history is never force-pushed.
const OWNER = 'idatacoreinstitute-maker';
function tokenOrThrow(env) {
  const token = String(env[GITHUB_REPO_ENV] ?? '').trim();
  if (!token) {
    const err = new Error(`GitHub import is not set up yet: ${GITHUB_REPO_ENV} is missing. ${GITHUB_REPO_SETUP_STEP}`);
    err.missingSecret = GITHUB_REPO_ENV; err.setupStep = GITHUB_REPO_SETUP_STEP;
    throw err;
  }
  return token;
}
async function gh(fetchImpl, token, path, init = {}) {
  const res = await fetchImpl(`https://api.github.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      'user-agent': 'axlion',
      ...(init.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}
function fail(what, res, data) {
  const detail = String(data?.message ?? '').slice(0, 300);
  let hint = '';
  if (res.status === 401) hint = ' Token rejected — regenerate the fine-grained token and update AXLION_GITHUB_TOKEN in Vercel, then redeploy.';
  else if (res.status === 403) hint = ' Permission refused — the token needs Contents: Read and write (plus Administration: Read and write to create repos), All repositories. Fix it on GitHub, update Vercel, redeploy.';
  else if (res.status === 404) hint = ' Not found — create the private repo first (Plan repo → Approve), then import.';
  const err = new Error(`${what} failed (${res.status})${detail ? `: ${detail}` : ''}.${hint}`);
  err.status = res.status;
  return err;
}

export async function planAxlionImport({ name, env = process.env, fetchImpl = fetch } = {}) {
  const token = tokenOrThrow(env);
  const src = await gh(fetchImpl, token, `/repos/${AXLION_SOURCE_REPO}`);
  if (!src.res.ok) throw fail('Reading Axlion source repo', src.res, src.data);
  const branch = src.data.default_branch || 'main';
  const head = await gh(fetchImpl, token, `/repos/${AXLION_SOURCE_REPO}/git/ref/heads/${branch}`);
  if (!head.res.ok) throw fail('Reading Axlion source head', head.res, head.data);
  const tree = await gh(fetchImpl, token, `/repos/${AXLION_SOURCE_REPO}/git/trees/${head.data.object.sha}?recursive=1`);
  if (!tree.res.ok) throw fail('Reading Axlion source tree', tree.res, tree.data);
  if (tree.data.truncated) throw new Error('Axlion source tree was truncated by GitHub — import stopped, nothing written.');
  const entries = (tree.data.tree ?? []).filter((e) => e.type === 'blob' && !isExcludedImportPath(e.path));
  const excluded = (tree.data.tree ?? []).filter((e) => e.type === 'blob' && isExcludedImportPath(e.path)).length;
  const manifest = {
    files: entries.length,
    bytes: entries.reduce((s, e) => s + (e.size ?? 0), 0),
    excluded,
    sourceRepo: AXLION_SOURCE_REPO,
    sourceBranch: branch,
    sourceCommit: head.data.object.sha,
    samplePaths: entries.slice(0, 8).map((e) => e.path),
  };
  const tgt = await gh(fetchImpl, token, `/repos/${OWNER}/${name}`);
  if (!tgt.res.ok) throw fail(`Reading target repo "${name}"`, tgt.res, tgt.data);
  const tBranch = tgt.data.default_branch || 'main';
  const ref = await gh(fetchImpl, token, `/repos/${OWNER}/${name}/git/ref/heads/${tBranch}`);
  const nonempty = ref.res.ok;
  if (!nonempty && ref.res.status !== 404 && ref.res.status !== 409) throw fail('Reading target branch', ref.res, ref.data);
  const target = {
    fullName: tgt.data.full_name, htmlUrl: tgt.data.html_url,
    private: tgt.data.private === true, defaultBranch: tBranch,
    nonempty, headCommit: nonempty ? ref.data.object.sha : null,
  };
  return { manifest, target, entries };
}

export async function importAxlionCode({ name, overwrite = false, env = process.env, fetchImpl = fetch } = {}) {
  const token = tokenOrThrow(env);
  const { manifest, target, entries } = await planAxlionImport({ name, env, fetchImpl });
  if (target.private !== true) throw new Error(`"${name}" is not private — Axlion code only imports into a private repo. Nothing written.`);
  if (target.nonempty && !overwrite) {
    const err = new Error(`WARNING: "${name}" already has commits. Import needs explicit overwrite approval. Nothing written.`);
    err.code = 'overwrite-approval-required'; err.manifest = manifest; err.target = target;
    throw err;
  }
  // Fetch source blobs in parallel batches.
  const files = [];
  for (let i = 0; i < entries.length; i += 10) {
    const batch = await Promise.all(entries.slice(i, i + 10).map(async (e) => {
      const b = await gh(fetchImpl, token, `/repos/${AXLION_SOURCE_REPO}/git/blobs/${e.sha}`);
      if (!b.res.ok) throw fail(`Reading source file ${e.path}`, b.res, b.data);
      return { path: e.path, mode: e.mode === '100755' || e.mode === '120000' ? e.mode : '100644', size: e.size ?? 0, base64: String(b.data.content ?? '').replace(/\n/g, '') };
    }));
    files.push(...batch);
  }
  // Build target tree in size-bounded batches (inline text content;
  // binary files go through blob creation). base_tree chains batches.
  let treeSha = null;
  let batch = []; let batchBytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const body = { tree: batch, ...(treeSha ? { base_tree: treeSha } : {}) };
    const t = await gh(fetchImpl, token, `/repos/${OWNER}/${name}/git/trees`, { method: 'POST', body: JSON.stringify(body) });
    if (!t.res.ok) throw fail('Creating import tree', t.res, t.data);
    treeSha = t.data.sha; batch = []; batchBytes = 0;
  };
  for (const f of files) {
    const buf = Buffer.from(f.base64, 'base64');
    let entry;
    if (buf.includes(0)) {
      const b = await gh(fetchImpl, token, `/repos/${OWNER}/${name}/git/blobs`, {
        method: 'POST', body: JSON.stringify({ content: f.base64, encoding: 'base64' }),
      });
      if (!b.res.ok) throw fail(`Creating blob ${f.path}`, b.res, b.data);
      entry = { path: f.path, mode: f.mode, type: 'blob', sha: b.data.sha };
    } else {
      entry = { path: f.path, mode: f.mode, type: 'blob', content: buf.toString('utf8') };
    }
    if (batch.length && (batchBytes + f.size > 1_500_000 || batch.length >= 40)) await flush();
    batch.push(entry); batchBytes += f.size;
  }
  await flush();
  const commit = await gh(fetchImpl, token, `/repos/${OWNER}/${name}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: `Import Axlion code snapshot\n\nSource: ${AXLION_SOURCE_REPO}@${manifest.sourceCommit}\n${manifest.files} files, ${manifest.bytes} bytes; secrets/.env/node_modules excluded.`,
      tree: treeSha,
      parents: target.nonempty ? [target.headCommit] : [],
      author: { name: 'Axlion', email: 'axlion@users.noreply.github.com' },
      committer: { name: 'Axlion', email: 'axlion@users.noreply.github.com' },
    }),
  });
  if (!commit.res.ok) throw fail('Creating import commit', commit.res, commit.data);
  const refPath = `/repos/${OWNER}/${name}/git/refs/heads/${target.defaultBranch}`;
  const ref = target.nonempty
    ? await gh(fetchImpl, token, refPath, { method: 'PATCH', body: JSON.stringify({ sha: commit.data.sha, force: false }) })
    : await gh(fetchImpl, token, `/repos/${OWNER}/${name}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${target.defaultBranch}`, sha: commit.data.sha }) });
  if (!ref.res.ok) throw fail('Updating target branch', ref.res, ref.data);
  // Verify: target tree file count matches the manifest exactly.
  const verify = await gh(fetchImpl, token, `/repos/${OWNER}/${name}/git/trees/${commit.data.sha}?recursive=1`);
  const verifiedFiles = verify.res.ok ? (verify.data.tree ?? []).filter((e) => e.type === 'blob').length : null;
  return {
    fullName: target.fullName, htmlUrl: target.htmlUrl, private: true,
    commit: commit.data.sha, branch: target.defaultBranch,
    files: manifest.files, bytes: manifest.bytes, excluded: manifest.excluded,
    sourceCommit: manifest.sourceCommit, verifiedFiles,
    verified: verifiedFiles === manifest.files,
  };
}

// Dextram deploy pipeline — pure planner/validator (no network, no secrets).
//
// Axlion Dextram 3.2 (Qwen coder) builds apps in Live Maker; this module
// decides where an app can go live for free and refuses unsafe deploys.
// It never deploys by itself: planDeploy() returns a plan whose final
// step is Afraz's explicit approval, and `action` stays null until
// approved === true. Actual publishing stays with the host route
// (Vercel import / GitHub push / Pages) — never faked here.
//
// Free real domains are provider subdomains. A custom domain is only
// ever "bring a domain you already own + DNS records" — this pipeline
// never buys a domain, never needs a card.

export const DEPLOY_TARGETS = [
  {
    id: 'vercel',
    label: 'Vercel (Hobby, free)',
    domainSuffix: 'vercel.app',
    backend: true,
    staticOnly: false,
    limits: '200 projects, 100 deploys/day, 100 GB transfer/mo; personal/non-commercial use only on Hobby.',
    afrazStep: 'Afraz imports the GitHub repo once in Vercel (Add New -> Project) if the connector cannot create the project; after that, pushes auto-deploy.',
  },
  {
    id: 'github-pages',
    label: 'GitHub Pages (free)',
    domainSuffix: 'github.io',
    backend: false,
    staticOnly: true,
    limits: 'Public repo on free plan (source visible), site <= 1 GB, ~100 GB/mo soft bandwidth, static files only — no server code, no secrets.',
    afrazStep: 'Afraz enables Pages once in repo Settings -> Pages; connector cannot create repos or write workflow files, so that step is his click.',
  },
  {
    id: 'cloudflare-pages',
    label: 'Cloudflare Pages (free)',
    domainSuffix: 'pages.dev',
    backend: true,
    staticOnly: false,
    limits: '100 projects, 500 builds/mo, 20,000 files/site, 25 MiB/file, unlimited static requests; root custom domain needs Cloudflare nameservers.',
    afrazStep: 'Afraz connects the repo once in the Cloudflare dashboard (account email must be verified first).',
  },
  {
    id: 'netlify',
    label: 'Netlify (free)',
    domainSuffix: 'netlify.app',
    backend: true,
    staticOnly: false,
    limits: '300 credits/mo hard cap (production deploy = 15 credits, bandwidth 20 credits/GB); all sites pause when credits run out.',
    afrazStep: 'Afraz imports the repo once in Netlify; watch credits — Axlion production deploys were paused there before.',
  },
];

const SECRET_PATTERNS = [
  [/gsk_[A-Za-z0-9]{20,}/, 'Groq API key'],
  [/sk-[A-Za-z0-9_-]{20,}/, 'API secret key (sk-...)'],
  [/ghp_[A-Za-z0-9]{20,}/, 'GitHub token'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'GitHub fine-grained token'],
  [/AKIA[0-9A-Z]{16}/, 'AWS access key'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
];

const BACKEND_HINTS = [
  /(^|\/)api\/[^/]+\.(mjs|js|ts)$/i,
  /(^|\/)functions\/[^/]+\.(mjs|js|ts)$/i,
  /(^|\/)server\.(mjs|js|ts)$/i,
  /process\.env\.[A-Z_]+/,
];

export function slugifyProject(name) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'axlion-app';
}

/** Scan deploy files. Returns { ok, errors, warnings, hasBackend, totalBytes }. */
export function validateDeployFiles(files) {
  const errors = [];
  const warnings = [];
  let totalBytes = 0;
  let hasBackend = false;
  const list = Array.isArray(files) ? files : [];
  if (!list.length) errors.push('No files to deploy.');
  if (list.length > 2000) errors.push(`Too many files: ${list.length} (cap 2000).`);
  let hasIndex = false;
  for (const f of list) {
    const path = String(f?.path || '');
    const content = typeof f?.content === 'string' ? f.content : '';
    totalBytes += content.length;
    if (!path || path.startsWith('/') || path.split('/').includes('..')) {
      errors.push(`Unsafe path: ${path || '(empty)'}`);
      continue;
    }
    if (/(^|\/)\.env(\.|$)/.test(path)) errors.push(`Secret file must never deploy: ${path}`);
    if (path === 'index.html') hasIndex = true;
    for (const [re, label] of SECRET_PATTERNS) {
      if (re.test(content)) errors.push(`Possible ${label} in ${path} — remove it; secrets live in host env vars only.`);
    }
    if (BACKEND_HINTS.some((re) => re.test(path) || re.test(content))) hasBackend = true;
  }
  if (totalBytes > 16 * 1024 * 1024) errors.push(`Bundle too large: ${totalBytes} bytes (cap 16 MiB for connector snapshot push).`);
  if (!hasIndex && !hasBackend) warnings.push('No index.html at root — static hosts will 404 at /.');
  return { ok: errors.length === 0, errors, warnings, hasBackend, totalBytes, fileCount: list.length };
}

export function recommendTarget({ hasBackend } = {}) {
  // Backend/secrets -> Vercel (already Afraz's live host). Pure static ->
  // GitHub Pages is simplest, Cloudflare Pages if bandwidth matters.
  return hasBackend ? 'vercel' : 'github-pages';
}

/**
 * Build a deploy plan. Never performs the deploy.
 * approved must be exactly true (Afraz tapped approve) before `action`
 * is non-null. Predicted URL is labelled predicted: subdomain
 * availability is only known when the host accepts the project.
 */
export function planDeploy({ name, files, target, customDomain, approved } = {}) {
  const validation = validateDeployFiles(files);
  const targetId = target || recommendTarget(validation);
  const t = DEPLOY_TARGETS.find((x) => x.id === targetId);
  if (!t) return { status: 'invalid', errors: [`Unknown deploy target: ${targetId}`], action: null };
  const slug = slugifyProject(name);
  const errors = [...validation.errors];
  if (t.staticOnly && validation.hasBackend) {
    errors.push(`${t.label} is static-only but this app has backend code/secrets — use Vercel instead.`);
  }
  const domain = customDomain
    ? {
        kind: 'custom',
        host: String(customDomain).toLowerCase(),
        note: 'Custom domain must already be owned by Afraz; pipeline only adds DNS records + host setting, never buys a domain.',
      }
    : {
        kind: 'free-subdomain',
        host: `${slug}.${t.domainSuffix}`,
        note: `Free real domain on ${t.domainSuffix} with HTTPS. Predicted name — availability is confirmed only when ${t.label} accepts the project.`,
      };
  const steps = [
    `Validate ${validation.fileCount} files (${validation.totalBytes} bytes): secret scan, path jail, size caps.`,
    `Publish to ${t.label} as "${slug}" -> https://${domain.host}`,
    t.afrazStep,
    'Verify live: fetch the URL, expect HTTP 200 and the app title; a push alone is not proof of deployment.',
  ];
  if (errors.length) return { status: 'invalid', target: t, slug, domain, validation, errors, steps, action: null };
  if (approved !== true) {
    return {
      status: 'awaiting-approval',
      target: t, slug, domain, validation, errors: [], steps,
      action: null,
      approvalQuestion: `Deploy "${slug}" to ${t.label} at https://${domain.host}?`,
    };
  }
  return {
    status: 'ready',
    target: t, slug, domain, validation, errors: [], steps,
    action: { type: 'publish', targetId: t.id, slug, url: `https://${domain.host}` },
  };
}

/** Host config files Dextram should include with the app. */
export function deployArtifacts(targetId) {
  const headers = [
    'X-Content-Type-Options: nosniff',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'X-Frame-Options: SAMEORIGIN',
  ];
  if (targetId === 'vercel') {
    return [{
      path: 'vercel.json',
      content: JSON.stringify({
        headers: [{ source: '/(.*)', headers: headers.map((h) => {
          const [key, ...rest] = h.split(': ');
          return { key, value: rest.join(': ') };
        }) }],
      }, null, 2) + '\n',
    }];
  }
  if (targetId === 'cloudflare-pages' || targetId === 'netlify') {
    return [{ path: '_headers', content: `/*\n${headers.map((h) => `  ${h}`).join('\n')}\n` }];
  }
  return []; // GitHub Pages: no custom headers on free plan — say so, don't fake it.
}

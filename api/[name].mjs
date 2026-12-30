// Vercel adapter: runs the same handlers as the Netlify Functions, so
// Axlion's backend is host-agnostic. Frontend calls /api/<name> on both
// hosts (Netlify redirects /api/* to /.netlify/functions/*, see netlify.toml).
// Secrets come from the host's environment variables only — never from code.
import { handler as status } from '../netlify/functions/status.mjs';
import { handler as verify } from '../netlify/functions/verify.mjs';
import { handler as chat } from '../netlify/functions/chat.mjs';
import { handler as voice } from '../netlify/functions/voice.mjs';
import { handler as groloSubmit } from '../netlify/functions/grolo-submit.mjs';
import { handler as groloStatus } from '../netlify/functions/grolo-status.mjs';
import { handler as groloCloudSubmit } from '../netlify/functions/grolo-cloud-submit.mjs';
import { handler as groloCloudStatus } from '../netlify/functions/grolo-cloud-status.mjs';
import { handler as browse } from '../netlify/functions/browse.mjs';
import { handler as aliases } from '../netlify/functions/aliases.mjs';
import { handler as appstore } from '../netlify/functions/appstore.mjs';
import { handler as netproxy } from '../netlify/functions/netproxy.mjs';
import { handler as mcp } from '../netlify/functions/mcp.mjs';
import { handler as oauth } from '../netlify/functions/oauth.mjs';
import { handler as neoiCloud } from '../netlify/functions/neoi-cloud.mjs';
import { handler as splitCompute } from '../netlify/functions/split-compute.mjs';
import { handler as quota } from '../netlify/functions/quota.mjs';
import { handler as hearingUrl } from '../netlify/functions/hearing-url.mjs';
import { handler as stillminSubmit } from '../netlify/functions/stillmin-submit.mjs';
import { handler as stillminStatus } from '../netlify/functions/stillmin-status.mjs';
import { handler as cloudflarePages } from '../netlify/functions/cloudflare-pages.mjs';
import { handler as vonoSubmit } from '../netlify/functions/vono-submit.mjs';
import { handler as githubRepo } from '../netlify/functions/github-repo.mjs';
import { handler as vision } from '../netlify/functions/vision.mjs';

const HANDLERS = {
  status,
  verify,
  chat,
  voice,
  browse,
  aliases,
  appstore,
  netproxy,
  mcp,
  oauth,
  'neoi-cloud': neoiCloud,
  'split-compute': splitCompute,
  quota,
  'hearing-url': hearingUrl,
  'grolo-submit': groloSubmit,
  'grolo-status': groloStatus,
  'grolo-cloud-submit': groloCloudSubmit,
  'grolo-cloud-status': groloCloudStatus,
  'stillmin-submit': stillminSubmit,
  'stillmin-status': stillminStatus,
  'cloudflare-pages': cloudflarePages,
  'vono-submit': vonoSubmit,
  'github-repo': githubRepo,
  vision,
};

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export default async function vercelHandler(req, res) {
  const name = req.query?.name;
  const handler = HANDLERS[name];
  if (!handler) {
    res.statusCode = 404;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: `Unknown Axlion function: ${name}` }));
    return;
  }
  const query = { ...(req.query ?? {}) };
  delete query.name;
  const event = {
    httpMethod: req.method,
    headers: req.headers ?? {},
    queryStringParameters: query,
    path: req.url ? String(req.url).split('?')[0] : '',
    body: req.method === 'GET' || req.method === 'HEAD' ? null : await readBody(req),
  };
  let result;
  try {
    result = await handler(event);
  } catch (err) {
    // Never leak Vercel's HTML error page to the client: it masks the
    // real failure as "backend unreachable". Exact JSON instead.
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      ok: false,
      error: `Backend function ${name} crashed: ${err instanceof Error ? err.message : String(err)}`,
    }));
    return;
  }
  res.statusCode = result.statusCode;
  for (const [key, value] of Object.entries(result.headers ?? {})) {
    res.setHeader(key, value);
  }
  // Binary handlers (netproxy) return base64 + isBase64Encoded,
  // which Netlify decodes itself; decode here so Vercel sends the
  // exact bytes too.
  res.end(
    result.isBase64Encoded
      ? Buffer.from(result.body ?? '', 'base64')
      : (result.body ?? ''),
  );
}

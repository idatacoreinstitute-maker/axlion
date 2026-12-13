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
import { handler as browse } from '../netlify/functions/browse.mjs';
import { handler as aliases } from '../netlify/functions/aliases.mjs';
import { handler as appstore } from '../netlify/functions/appstore.mjs';

const HANDLERS = {
  status,
  verify,
  chat,
  voice,
  browse,
  aliases,
  appstore,
  'grolo-submit': groloSubmit,
  'grolo-status': groloStatus,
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
    body: req.method === 'GET' || req.method === 'HEAD' ? null : await readBody(req),
  };
  const result = await handler(event);
  res.statusCode = result.statusCode;
  for (const [key, value] of Object.entries(result.headers ?? {})) {
    res.setHeader(key, value);
  }
  res.end(result.body ?? '');
}

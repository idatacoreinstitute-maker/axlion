// Netproxy: allowlist-only HTTP proxy for the AstraOS Linux
// guest's v86 fetch backend. Mocked upstream fetch — no network.
// Security decision under test: no access code required (v86
// cannot send the header, code-in-URL would leak), strict host
// allowlist instead of an open proxy, optional code header
// checked when present.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NETPROXY_ALLOWED_HOSTS,
  NETPROXY_MAX_BYTES,
  NETPROXY_TIMEOUT_MS,
  netproxyHandler,
  netproxyTargetFromQuery,
  validateNetproxyUrl,
} from '../netlify/functions/netproxy.mjs';

const api = readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8');

const event = (url, headers = {}, method = 'GET') => ({
  httpMethod: method,
  headers,
  queryStringParameters: url === undefined ? {} : { url },
});

function upstream(body, { status = 200, headers = {} } = {}) {
  return async () =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/vnd.alpine.package', ...headers },
    });
}

test('validator: allowlisted http hosts pass, everything else blocked exactly', () => {
  assert.deepEqual(NETPROXY_ALLOWED_HOSTS, [
    'cdn.alpinelinux.org',
    'dl-cdn.alpinelinux.org',
    'mirrors.alpinelinux.org',
    'example.org',
    'example.com',
    'neverssl.com', 'lite.duckduckgo.com', 'html.duckduckgo.com', 'duckduckgo.com',
    'en.wikipedia.org', 'en.m.wikipedia.org', 'news.ycombinator.com', 'www.bing.com',
  ]);
  for (const host of NETPROXY_ALLOWED_HOSTS) {
    const ok = validateNetproxyUrl(`http://${host}/alpine/v3.25/main/x86/APKINDEX.tar.gz`);
    assert.equal(ok.url, `http://${host}/alpine/v3.25/main/x86/APKINDEX.tar.gz`, host);
  }
  // Standard port + trailing dot normalize away; fragment dropped.
  assert.equal(
    validateNetproxyUrl('http://dl-cdn.alpinelinux.org.:80/a.apk#frag').url,
    'http://dl-cdn.alpinelinux.org/a.apk',
  );
  // Doubly-encoded value (platform decodes ?url= once) unwraps.
  assert.equal(
    validateNetproxyUrl(encodeURIComponent('http://example.com/')).url,
    'http://example.com/',
  );
  const blocked = [
    
    ['http://evil.example/a.apk', /not on the netproxy allowlist/],
    ['http://sub.dl-cdn.alpinelinux.org/a.apk', /not on the netproxy allowlist/],
    ['http://dl-cdn.alpinelinux.org.evil.example/a.apk', /not on the netproxy allowlist/],
    ['http://127.0.0.1/a', /Blocked host/],
    ['http://[::1]/a', /Blocked host/],
    ['http://169.254.169.254/latest/meta-data', /Blocked host/],
    ['http://localhost/a', /Blocked host/],
    ['http://user:pass@dl-cdn.alpinelinux.org/a.apk', /embedded credentials/],
    ['http://dl-cdn.alpinelinux.org:8080/a.apk', /standard ports only/],
    ['ftp://dl-cdn.alpinelinux.org/a.apk', /HTTP\/HTTPS only/],
    ['not a url', /Not a valid URL/],
    ['', /Missing \?url=/],
    [undefined, /Missing \?url=/],
  ];
  for (const [raw, pattern] of blocked) {
    const result = validateNetproxyUrl(raw);
    assert.match(result.error, pattern, String(raw));
    assert.equal(result.url, undefined, String(raw));
  }
  // https targets pass (v86 upgrades guest http on https page), allowlist-bound.
  assert.equal(
    validateNetproxyUrl('https://dl-cdn.alpinelinux.org/a.apk', { allowHttpsRedirect: true }).url,
    'https://dl-cdn.alpinelinux.org/a.apk',
  );
  assert.match(
    validateNetproxyUrl('https://evil.example/a', { allowHttpsRedirect: true }).error,
    /not on the netproxy allowlist/,
  );
});

test('target rebuild: unencoded guest query string folds back', () => {
  assert.equal(
    netproxyTargetFromQuery({ url: 'http://example.com/?a=1', b: '2' }),
    'http://example.com/?a=1&b=2',
  );
  assert.equal(
    netproxyTargetFromQuery({ url: 'http://example.com/path', q: 'x y' }),
    'http://example.com/path?q=x%20y',
  );
  assert.equal(netproxyTargetFromQuery({}), undefined);
});

test('handler: binary body round-trips base64, CORS + content-type passthrough', async () => {
  const bytes = Buffer.from([0x1f, 0x8b, 0x00, 0xff, 0x41, 0x42]);
  const res = await netproxyHandler(event('http://dl-cdn.alpinelinux.org/a.apk'), {
    fetchImpl: upstream(bytes),
    env: {},
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.isBase64Encoded, true);
  assert.deepEqual(Buffer.from(res.body, 'base64'), bytes);
  assert.equal(res.headers['access-control-allow-origin'], '*');
  assert.equal(res.headers['content-type'], 'application/vnd.alpine.package');
  assert.equal(res.headers['content-length'], String(bytes.length));
});

test('handler: no code required, wrong code header rejected, right code passes', async () => {
  const fetchImpl = upstream('ok');
  const env = { AXLION_ACCESS_CODE: 'test-code' };
  const url = 'http://example.com/';
  // v86 fetch backend sends no header: allowlist carries it.
  assert.equal((await netproxyHandler(event(url), { fetchImpl, env })).statusCode, 200);
  const wrong = await netproxyHandler(
    event(url, { 'x-axlion-access-code': 'nope' }),
    { fetchImpl, env },
  );
  assert.equal(wrong.statusCode, 401);
  const right = await netproxyHandler(
    event(url, { 'x-axlion-access-code': 'test-code' }),
    { fetchImpl, env },
  );
  assert.equal(right.statusCode, 200);
  // Code header present but server code unset: fail-closed.
  const unset = await netproxyHandler(
    event(url, { 'x-axlion-access-code': 'test-code' }),
    { fetchImpl, env: {} },
  );
  assert.equal(unset.statusCode, 503);
});

test('handler: redirects re-validated per hop (https upgrade ok, evil blocked)', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith('http://')) {
      return new Response(null, {
        status: 301,
        headers: { location: 'https://dl-cdn.alpinelinux.org/a.apk' },
      });
    }
    return new Response('pkg', { status: 200 });
  };
  const res = await netproxyHandler(event('http://dl-cdn.alpinelinux.org/a.apk'), {
    fetchImpl,
    env: {},
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [
    'http://dl-cdn.alpinelinux.org/a.apk',
    'https://dl-cdn.alpinelinux.org/a.apk',
  ]);

  const evil = async () =>
    new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
  const blocked = await netproxyHandler(event('http://example.com/'), {
    fetchImpl: evil,
    env: {},
  });
  assert.equal(blocked.statusCode, 502);
  assert.match(JSON.parse(blocked.body).error, /Blocked redirect/);
});

test('handler: size cap, method gate, upstream status passthrough, limits pinned', async () => {
  assert.equal(NETPROXY_MAX_BYTES, 64 * 1024 * 1024);
  assert.equal(NETPROXY_TIMEOUT_MS, 12_000);
  const big = await netproxyHandler(event('http://example.com/big'), {
    fetchImpl: upstream('x'.repeat(64)),
    env: {},
    maxBytes: 16,
  });
  assert.equal(big.statusCode, 413);
  assert.match(JSON.parse(big.body).error, /exceeds the netproxy cap/);

  const post = await netproxyHandler(event('http://example.com/', {}, 'POST'), {
    fetchImpl: upstream('ok'),
    env: {},
  });
  assert.equal(post.statusCode, 405);

  const missing = await netproxyHandler(event('http://dl-cdn.alpinelinux.org/nope.apk'), {
    fetchImpl: upstream('not found', { status: 404 }),
    env: {},
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(Buffer.from(missing.body, 'base64').toString(), 'not found');

  const noUrl = await netproxyHandler(event(undefined), {
    fetchImpl: upstream('ok'),
    env: {},
  });
  assert.equal(noUrl.statusCode, 400);
});

test('handler: timeout and fetch failure are exact, never faked', async () => {
  const hang = (url, opts) =>
    new Promise((_, reject) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  const timedOut = await netproxyHandler(event('http://example.com/'), {
    fetchImpl: hang,
    env: {},
    timeoutMs: 20,
  });
  assert.equal(timedOut.statusCode, 504);
  assert.match(JSON.parse(timedOut.body).error, /timed out/);

  const failed = await netproxyHandler(event('http://example.com/'), {
    fetchImpl: async () => { throw new Error('socket hang up'); },
    env: {},
  });
  assert.equal(failed.statusCode, 502);
  assert.match(JSON.parse(failed.body).error, /socket hang up/);
});

test('registered in the Vercel adapter with base64 decode', () => {
  assert.match(api, /netlify\/functions\/netproxy\.mjs/);
  assert.match(api, /\bnetproxy,/);
  assert.match(api, /isBase64Encoded/);
});

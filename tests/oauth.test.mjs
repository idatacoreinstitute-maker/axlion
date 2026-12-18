// OAuth 2.1 PKCE for MCP (ChatGPT): discovery, DCR, authorize gate,
// token exchange, refresh, and MCP accepting OAuth tokens while the
// original bearer-code gate keeps working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createOAuthHandler } from '../netlify/lib/oauth.mjs';
import { createMcpHandler } from '../netlify/lib/mcp.mjs';

const CODE = 'test-code-not-real';
const env = { AXLION_ACCESS_CODE: CODE };
const headers = { host: 'axlion.vercel.app' };
const REDIRECT = 'https://chatgpt.com/connector/oauth/test-callback';

const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');

async function register(oauth) {
  const res = await oauth({
    httpMethod: 'POST', headers,
    queryStringParameters: { oauth_route: 'register' },
    body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [REDIRECT] }),
  });
  assert.equal(res.statusCode, 201);
  return JSON.parse(res.body);
}

function authorizeParams(clientId, extra = {}) {
  return {
    oauth_route: 'authorize', response_type: 'code', client_id: clientId,
    redirect_uri: REDIRECT, code_challenge: challenge,
    code_challenge_method: 'S256', state: 'xyz',
    resource: 'https://axlion.vercel.app/api/mcp', scope: 'mcp', ...extra,
  };
}

test('discovery: protected resource + authorization server metadata', async () => {
  const oauth = createOAuthHandler({ env });
  const prm = await oauth({ httpMethod: 'GET', headers, queryStringParameters: { oauth_route: 'protected-resource' }, body: '' });
  const prmData = JSON.parse(prm.body);
  assert.equal(prmData.resource, 'https://axlion.vercel.app/api/mcp');
  assert.deepEqual(prmData.authorization_servers, ['https://axlion.vercel.app']);
  const asm = await oauth({ httpMethod: 'GET', headers, queryStringParameters: { oauth_route: 'authorization-server' }, body: '' });
  const asmData = JSON.parse(asm.body);
  assert.equal(asmData.issuer, 'https://axlion.vercel.app');
  assert.deepEqual(asmData.code_challenge_methods_supported, ['S256']);
  assert.equal(asmData.authorization_endpoint, 'https://axlion.vercel.app/oauth/authorize');
  assert.equal(asmData.token_endpoint, 'https://axlion.vercel.app/oauth/token');
  assert.equal(asmData.registration_endpoint, 'https://axlion.vercel.app/oauth/register');
  assert.equal(asmData.client_id_metadata_document_supported, true);
  assert.equal(asmData.authorization_response_iss_parameter_supported, true);
});

test('full PKCE flow: register -> authorize gate -> token -> MCP + refresh', async () => {
  const oauth = createOAuthHandler({ env });
  const client = await register(oauth);
  assert.ok(client.client_id);
  assert.equal(client.token_endpoint_auth_method, 'none');

  const page = await oauth({ httpMethod: 'GET', headers, queryStringParameters: authorizeParams(client.client_id), body: '' });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Axlion security code/);
  assert.ok(!page.body.includes(CODE));

  const form = (access_code) => new URLSearchParams({
    ...authorizeParams(client.client_id), access_code,
  }).toString();
  delete form.oauth_route;
  const wrong = await oauth({
    httpMethod: 'POST', headers, queryStringParameters: { oauth_route: 'authorize' },
    body: form('wrong-code'),
  });
  assert.equal(wrong.statusCode, 401);

  const ok = await oauth({
    httpMethod: 'POST', headers, queryStringParameters: { oauth_route: 'authorize' },
    body: form(CODE),
  });
  assert.equal(ok.statusCode, 302);
  const loc = new URL(ok.headers.location);
  assert.equal(loc.origin + loc.pathname, REDIRECT);
  assert.equal(loc.searchParams.get('state'), 'xyz');
  assert.equal(loc.searchParams.get('iss'), 'https://axlion.vercel.app');
  const code = loc.searchParams.get('code');
  assert.ok(code && !code.includes(CODE));

  const tokenCall = (params) => oauth({
    httpMethod: 'POST', headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
    queryStringParameters: { oauth_route: 'token' },
    body: new URLSearchParams(params).toString(),
  });
  const badVerifier = await tokenCall({
    grant_type: 'authorization_code', code, client_id: client.client_id,
    redirect_uri: REDIRECT, code_verifier: 'wrong-verifier-wrong-verifier-wrong',
    resource: 'https://axlion.vercel.app/api/mcp',
  });
  assert.equal(badVerifier.statusCode, 400);
  assert.equal(JSON.parse(badVerifier.body).error, 'invalid_grant');

  const tok = await tokenCall({
    grant_type: 'authorization_code', code, client_id: client.client_id,
    redirect_uri: REDIRECT, code_verifier: verifier,
    resource: 'https://axlion.vercel.app/api/mcp',
  });
  assert.equal(tok.statusCode, 200);
  const tokens = JSON.parse(tok.body);
  assert.equal(tokens.token_type, 'Bearer');
  assert.ok(tokens.access_token && tokens.refresh_token);

  // MCP accepts the OAuth token; bearer-code gate unchanged; 401 advertises discovery.
  const mcp = createMcpHandler({ env, handlers: {} });
  const ping = (hdrs) => mcp({
    httpMethod: 'POST', headers: hdrs, queryStringParameters: {},
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal((await ping({ ...headers, authorization: `Bearer ${tokens.access_token}` })).statusCode, 200);
  assert.equal((await ping({ ...headers, authorization: `Bearer ${CODE}` })).statusCode, 200);
  assert.equal((await ping({ ...headers, 'x-axlion-code': CODE })).statusCode, 200);
  const denied = await ping({ ...headers });
  assert.equal(denied.statusCode, 401);
  assert.match(denied.headers['www-authenticate'], /resource_metadata="https:\/\/axlion\.vercel\.app\/\.well-known\/oauth-protected-resource"/);
  assert.equal((await ping({ ...headers, authorization: 'Bearer axl1.forged.sig' })).statusCode, 401);

  const refreshed = await tokenCall({
    grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id,
  });
  assert.equal(refreshed.statusCode, 200);
  assert.ok(JSON.parse(refreshed.body).access_token);
});

test('authorize rejects unknown client, redirect mismatch, missing PKCE', async () => {
  const oauth = createOAuthHandler({ env });
  const client = await register(oauth);
  const unknown = await oauth({
    httpMethod: 'GET', headers,
    queryStringParameters: authorizeParams('not-a-client'), body: '',
  });
  assert.equal(unknown.statusCode, 400);
  assert.ok(!unknown.headers.location);
  const mismatch = await oauth({
    httpMethod: 'GET', headers,
    queryStringParameters: authorizeParams(client.client_id, { redirect_uri: 'https://evil.example/cb' }), body: '',
  });
  assert.equal(mismatch.statusCode, 400);
  assert.ok(!mismatch.headers.location);
  const noPkce = await oauth({
    httpMethod: 'GET', headers,
    queryStringParameters: authorizeParams(client.client_id, { code_challenge: '', code_challenge_method: 'plain' }), body: '',
  });
  assert.equal(noPkce.statusCode, 302);
  assert.equal(new URL(noPkce.headers.location).searchParams.get('error'), 'invalid_request');
  assert.equal(new URL(noPkce.headers.location).searchParams.get('iss'), 'https://axlion.vercel.app');
});

test('CIMD client_id metadata document is fetched and validated', async () => {
  const cimd = 'https://chatgpt.com/oauth/client.json';
  const oauth = createOAuthHandler({
    env,
    fetch: async (url) => {
      assert.equal(url, cimd);
      return {
        ok: true,
        text: async () => JSON.stringify({
          client_id: cimd, client_name: 'ChatGPT',
          redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        }),
      };
    },
  });
  const page = await oauth({
    httpMethod: 'GET', headers,
    queryStringParameters: authorizeParams(cimd, {
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
    }),
    body: '',
  });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /ChatGPT/);
});

test('fail-closed when access code unset', async () => {
  const oauth = createOAuthHandler({ env: {} });
  const res = await oauth({
    httpMethod: 'POST', headers, queryStringParameters: { oauth_route: 'register' },
    body: JSON.stringify({ redirect_uris: [REDIRECT] }),
  });
  assert.equal(res.statusCode, 503);
});

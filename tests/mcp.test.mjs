// Axlion MCP server tests: protocol, auth, tools with mocked internal
// handlers — no Groq/ElevenLabs/Kaggle/Flathub/Chromium spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMcpHandler, MCP_TOOLS } from '../netlify/lib/mcp.mjs';
import {
  validateAnimatusSpec,
  validateMiniCadSpec,
} from '../shared/mcpSpecs.mjs';
import { decodeViewPayload } from '../shared/viewLinks.mjs';

const viewPayload = (result) =>
  decodeViewPayload(new URL(result.structuredContent.viewUrl).searchParams.get('s'));

const CODE = 'test-code-not-real';
const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

function mockHandlers(calls = []) {
  return {
    status: async () => json(200, { app: 'Axlion', secrets: { GROQ_API_KEY: true } }),
    chat: async (event) => {
      const body = JSON.parse(event.body);
      calls.push(body);
      if (body.mode === 'neois' && (body.callType === 'spec' || body.callType === 'animatus')) {
        const isAnim = body.prompt.includes('Animatus');
        return json(200, {
          model: body.model,
          message: {
            content: isAnim
              ? JSON.stringify({
                  title: 'Cat wave',
                  fps: 12,
                  frames: [
                    { durationMs: 500, background: '#ffffff', shapes: [{ kind: 'ellipse', x: 100, y: 100, w: 80, h: 80, fill: '#f2b134' }] },
                    { durationMs: 500, background: '#ffffff', shapes: [{ kind: 'ellipse', x: 300, y: 100, w: 80, h: 80, fill: '#f2b134' }] },
                  ],
                })
              : JSON.stringify({
                  name: 'Rocket',
                  category: 'cad',
                  parts: [
                    { label: 'body', shape: 'cylinder', position: [0, 0, 0], scale: [0.6, 1.6, 0.6], color: '#d9dee6' },
                    { label: 'nose', shape: 'cone', position: [0, 1.2, 0], color: '#e4572e' },
                  ],
                }),
          },
        });
      }
      if (body.mode === 'neois') {
        return json(200, { model: body.model, message: { content: `lean ${body.callType} reply` } });
      }
      return json(200, { model: body.model, message: { content: 'Hi there, friend!' } });
    },
    voice: async () => json(200, { audioBase64: Buffer.from('mp3').toString('base64'), contentType: 'audio/mpeg' }),
    groloSubmit: async () => json(202, { jobId: 'grolo_test', status: 'queued', notebook: 'idatacore/grolov2-ipynb', durationSeconds: 10 }),
    groloStatus: async () => json(200, { jobId: 'grolo_test', status: 'running' }),
    appstore: async () => json(200, { ok: true, action: 'search', apps: [{ id: 'org.example.App', name: 'Example' }] }),
    browse: async () => json(200, {
      ok: true,
      url: 'https://example.com/',
      title: 'Example',
      text: 'Example Domain',
      links: [],
      screenshotBase64: 'SHOULD_BE_STRIPPED',
      session: { cookies: ['SHOULD_BE_STRIPPED'] },
    }),
  };
}

const makeHandler = (env = { AXLION_ACCESS_CODE: CODE }, calls) =>
  createMcpHandler({ env, handlers: mockHandlers(calls) });

async function rpc(handler, body, headers = { 'x-axlion-code': CODE }) {
  const res = await handler({
    httpMethod: 'POST',
    headers,
    queryStringParameters: {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { ...res, data: res.body ? JSON.parse(res.body) : null };
}
const call = (handler, name, args = {}) =>
  rpc(handler, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } });

test('initialize negotiates protocol version and advertises tools', async () => {
  const h = makeHandler();
  const r = await rpc(h, {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  assert.equal(r.statusCode, 200);
  assert.equal(r.data.result.protocolVersion, '2025-03-26');
  assert.equal(r.data.result.serverInfo.name, 'axlion-mcp');
  assert.ok(r.data.result.capabilities.tools);
  const unknown = await rpc(h, {
    jsonrpc: '2.0', id: 2, method: 'initialize',
    params: { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  assert.equal(unknown.data.result.protocolVersion, '2025-06-18');
});

test('notifications get 202 no body; ping and tools/list work', async () => {
  const h = makeHandler();
  const n = await rpc(h, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(n.statusCode, 202);
  assert.equal(n.body, '');
  const ping = await rpc(h, { jsonrpc: '2.0', id: 3, method: 'ping' });
  assert.deepEqual(ping.data.result, {});
  const list = await rpc(h, { jsonrpc: '2.0', id: 4, method: 'tools/list' });
  const names = list.data.result.tools.map((t) => t.name);
  for (const expected of ['axlion_status', 'axlion_chat', 'axlion_voice', 'grolo_generate', 'grolo_status', 'animatus_create', 'minicad_create', 'neois_run', 'appstore_search', 'browse_page', 'self_heal_run']) {
    assert.ok(names.includes(expected), expected);
  }
  for (const tool of list.data.result.tools) {
    assert.equal(tool.inputSchema.type, 'object', tool.name);
    assert.ok(tool.description.length > 20, tool.name);
    assert.ok(tool.annotations, tool.name);
  }
  assert.equal(MCP_TOOLS.length, names.length);
});

test('auth: fail-closed unset, 401 wrong/missing, bearer and x-axlion-code accepted', async () => {
  const unset = makeHandler({});
  const r503 = await rpc(unset, { jsonrpc: '2.0', id: 1, method: 'ping' });
  assert.equal(r503.statusCode, 503);
  assert.match(r503.data.error.message, /AXLION_ACCESS_CODE/);

  const h = makeHandler();
  assert.equal((await rpc(h, { jsonrpc: '2.0', id: 1, method: 'ping' }, {})).statusCode, 401);
  assert.equal((await rpc(h, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'x-axlion-code': 'wrong' })).statusCode, 401);
  assert.equal((await rpc(h, { jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${CODE}` })).statusCode, 200);
  assert.equal((await rpc(h, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'X-Axlion-Code': CODE })).statusCode, 200);
  // Code never echoed back.
  const wrong = await rpc(h, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'x-axlion-code': 'wrong' });
  assert.ok(!wrong.body.includes(CODE));
});

test('CORS preflight, GET 405, parse error, unknown method', async () => {
  const h = makeHandler();
  const opt = await h({ httpMethod: 'OPTIONS', headers: {}, body: null });
  assert.equal(opt.statusCode, 204);
  assert.equal(opt.headers['access-control-allow-origin'], '*');
  const get = await h({ httpMethod: 'GET', headers: {}, body: null });
  assert.equal(get.statusCode, 405);
  const bad = await rpc(h, 'not json');
  assert.equal(bad.data.error.code, -32700);
  const unknown = await rpc(h, { jsonrpc: '2.0', id: 9, method: 'resources/list' });
  assert.equal(unknown.data.error.code, -32601);
});

test('tools/call status + chat (mocked Groq path)', async () => {
  const calls = [];
  const h = makeHandler({ AXLION_ACCESS_CODE: CODE }, calls);
  const status = await call(h, 'axlion_status');
  assert.equal(status.data.result.isError, false);
  assert.equal(status.data.result.structuredContent.grolo.maxDurationSeconds, 20);
  assert.deepEqual(status.data.result.structuredContent.groqModels[0], 'qwen/qwen3.8-27b');

  const chat = await call(h, 'axlion_chat', { message: 'Say hi in 3 words' });
  assert.equal(chat.data.result.isError, false);
  assert.match(chat.data.result.content[0].text, /^Hi there, friend!/);
  assert.match(chat.data.result.content[0].text, /Open in Axlion: https:\/\/axlion\.vercel\.app\/\?s=/);
  assert.equal(viewPayload(chat.data.result).reply, 'Hi there, friend!');
  assert.equal(calls.at(-1).messages[0].content, 'Say hi in 3 words');

  const badModel = await call(h, 'axlion_chat', { message: 'hi', model: 'nope' });
  assert.equal(badModel.data.result.isError, true);
  assert.match(badModel.data.result.content[0].text, /Unknown model/);
});

test('unknown tool and missing args are isError, not crashes', async () => {
  const h = makeHandler();
  const unknown = await call(h, 'axlion_nope');
  assert.equal(unknown.statusCode, 200);
  assert.equal(unknown.data.result.isError, true);
  assert.match(unknown.data.result.content[0].text, /Unknown tool/);
  const missing = await call(h, 'axlion_chat', {});
  assert.equal(missing.data.result.isError, true);
  assert.match(missing.data.result.content[0].text, /message is required/);
});

test('grolo_generate rejects 25s with exact cap message, accepts 10s', async () => {
  const h = makeHandler();
  const over = await call(h, 'grolo_generate', { prompt: 'cat', seconds: 25 });
  assert.equal(over.data.result.isError, true);
  assert.equal(over.data.result.content[0].text, 'Grolo clips are limited to 20 seconds for now.');
  const ok = await call(h, 'grolo_generate', { prompt: 'cat', dialogue: 'Man: hello', seconds: 10 });
  assert.equal(ok.data.result.isError, false);
  assert.equal(ok.data.result.structuredContent.jobId, 'grolo_test');
  // Visible link opens the Grolo queue with this job; no code inside.
  assert.match(ok.data.result.structuredContent.viewUrl, /^https:\/\/axlion\.vercel\.app\/\?app=cluster&s=/);
  assert.equal(ok.data.result.structuredContent.openUrl, ok.data.result.structuredContent.viewUrl);
  assert.equal(viewPayload(ok.data.result).jobId, 'grolo_test');
  assert.match(ok.data.result.content[0].text, /Open in Axlion: https:\/\/axlion\.vercel\.app/);
  assert.ok(!ok.body.includes(CODE));
  const st = await call(h, 'grolo_status', { jobId: 'grolo_test' });
  assert.equal(st.data.result.structuredContent.status, 'running');
  assert.equal(viewPayload(st.data.result).k, 'grolo');
});

test('animatus_create and minicad_create return validated spec JSON', async () => {
  const h = makeHandler();
  const anim = await call(h, 'animatus_create', { prompt: 'a cat waves' });
  assert.equal(anim.data.result.isError, false, anim.data.result.content[0].text);
  assert.equal(anim.data.result.structuredContent.spec.frames.length, 2);
  assert.equal(anim.data.result.structuredContent.spec.width, 1280);
  assert.match(anim.data.result.content[0].text, /no video was rendered server-side/i);
  assert.match(anim.data.result.structuredContent.viewUrl, /\?app=animatus&s=/);
  assert.equal(viewPayload(anim.data.result).spec.title, 'Cat wave');
  assert.match(anim.data.result.content[0].text, /Open in Axlion:/);

  const cad = await call(h, 'minicad_create', { prompt: 'a rocket' });
  assert.equal(cad.data.result.isError, false, cad.data.result.content[0].text);
  assert.equal(cad.data.result.structuredContent.spec.parts.length, 2);
  assert.match(cad.data.result.content[0].text, /not medical accuracy/);
  assert.match(cad.data.result.structuredContent.viewUrl, /\?app=minicad&s=/);
  assert.equal(cad.data.result.structuredContent.openUrl, cad.data.result.structuredContent.viewUrl);
  assert.equal(viewPayload(cad.data.result).spec.name, 'Rocket');
  assert.equal(viewPayload(cad.data.result).spec.parts.length, 2);
  assert.match(cad.data.result.content[0].text, /Open in Axlion: https:\/\/axlion\.vercel\.app\/\?app=minicad/);
  assert.ok(!cad.body.includes(CODE));
});

test('spec validators sanitize hostile input (shared/mcpSpecs)', () => {
  const anim = validateAnimatusSpec({
    title: '<script>x</script>',
    frames: [{ background: 'url(javascript:evil)', shapes: [{ kind: 'script' }, { kind: 'text', text: '<b>Hi</b>' }] }],
  });
  assert.ok(!anim.error);
  assert.equal(anim.project.frames[0].shapes.length, 1);
  assert.ok(!anim.project.title.includes('<'));
  assert.ok(validateAnimatusSpec({ frames: [] }).error);
  assert.ok(validateAnimatusSpec(null).error);

  const cad = validateMiniCadSpec({
    parts: [{ shape: 'cube', position: [999, 0, 0], color: 'expression(evil)' }, { shape: 'script' }],
  });
  assert.ok(!cad.error);
  assert.equal(cad.model.parts.length, 1);
  assert.equal(cad.model.parts[0].position[0], 8);
  assert.equal(cad.model.parts[0].color, '#7fb3d5');
  assert.ok(validateMiniCadSpec({ parts: [{ shape: 'nope' }] }).error);
});

test('voice returns audio content; browse strips screenshot/session; appstore + neois + self-heal', async () => {
  const h = makeHandler();
  const voice = await call(h, 'axlion_voice', { text: 'hello' });
  assert.equal(voice.data.result.content[0].type, 'audio');
  assert.equal(voice.data.result.content[0].mimeType, 'audio/mpeg');
  const longVoice = await call(h, 'axlion_voice', { text: 'x'.repeat(1001) });
  assert.equal(longVoice.data.result.isError, true);

  const browse = await call(h, 'browse_page', { url: 'https://example.com/' });
  assert.equal(browse.data.result.isError, false);
  assert.ok(!browse.body.includes('SHOULD_BE_STRIPPED'));
  assert.match(browse.data.result.structuredContent.note, /UNTRUSTED/);
  assert.match(browse.data.result.structuredContent.viewUrl, /\?app=browser&s=/);
  assert.equal(viewPayload(browse.data.result).url, 'https://example.com/');

  const store = await call(h, 'appstore_search', { query: 'example' });
  assert.equal(store.data.result.structuredContent.apps[0].name, 'Example');
  assert.equal(viewPayload(store.data.result).query, 'example');

  const neois = await call(h, 'neois_run', { task: 'plan a picnic', team: ['Coder'] });
  assert.equal(neois.data.result.isError, false, neois.data.result.content[0].text);
  assert.equal(neois.data.result.structuredContent.workers[0].status, 'done');
  assert.match(neois.data.result.structuredContent.viewUrl, /\?app=neois&s=/);
  assert.equal(viewPayload(neois.data.result).task, 'plan a picnic');
  assert.match(neois.data.result.content[0].text, /Open in Axlion:/);

  const heal = await call(h, 'self_heal_run');
  assert.equal(heal.data.result.structuredContent.failed, 0, JSON.stringify(heal.data.result.structuredContent.checks));
  assert.match(heal.data.result.structuredContent.viewUrl, /\?app=selfheal&s=/);
  assert.ok(heal.data.result.structuredContent.total >= 8);
});

test('wiring: api adapter, function file, stdio wrapper, Settings UI', () => {
  const api = readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8');
  assert.match(api, /functions\/mcp\.mjs/);
  assert.match(api, /\bmcp,/);
  const fn = readFileSync(new URL('../netlify/functions/mcp.mjs', import.meta.url), 'utf8');
  assert.match(fn, /lib\/mcp\.mjs/);
  const stdio = readFileSync(new URL('../mcp/axlion-mcp-stdio.mjs', import.meta.url), 'utf8');
  assert.match(stdio, /AXLION_ACCESS_CODE/);
  assert.match(stdio, /axlion\.vercel\.app\/api\/mcp/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /Axlion MCP server/);
  assert.match(app, /YOUR_AXLION_SECURITY_CODE/);
});

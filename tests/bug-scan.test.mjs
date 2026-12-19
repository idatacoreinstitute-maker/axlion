import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBody } from '../netlify/lib/shared.mjs';
import { decodeJobId } from '../netlify/lib/grolo.mjs';
import { decodeStillminJobId } from '../netlify/lib/stillmin.mjs';
import { handler as chat } from '../netlify/functions/chat.mjs';

test('bug-scan: parseBody rejects JSON scalars/arrays', () => {
  for (const b of ['null','123','"x"','[1]','true']) assert.equal(parseBody({body:b}), null, b);
  assert.deepEqual(parseBody({body:'{"a":1}'}), {a:1});
});
test('bug-scan: null job payloads throw Unknown, not TypeError', () => {
  const enc=(v)=>Buffer.from(v).toString('base64url');
  assert.throws(()=>decodeJobId('grolo_'+enc('null')), /Unknown Grolo job ID/);
  assert.throws(()=>decodeStillminJobId('stillmin_'+enc('null')), /Unknown Stillmin job ID/);
  assert.throws(()=>decodeJobId('grolo_'+enc('123')), /Unknown Grolo job ID/);
});
test('bug-scan: chat gates before validation (401 not 400)', async () => {
  process.env.AXLION_ACCESS_CODE='test-code';
  const r=await chat({httpMethod:'POST',headers:{},body:'{}'});
  assert.equal(r.statusCode,401);
  const r2=await chat({httpMethod:'POST',headers:{'x-axlion-access-code':'test-code'},body:JSON.stringify({messages:[{role:'user',content:'x'.repeat(120001)}]})});
  assert.equal(r2.statusCode,400); assert.match(r2.body,/too large/);
});
test('bug-scan: client loadArray guards corrupt storage', () => {
  const lib=readFileSync(new URL('../src/lib.ts',import.meta.url),'utf8');
  const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
  assert.match(lib,/export function loadArray/);
  assert.match(app,/loadArray<Chat>\('chats'\)/);
  assert.match(app,/groloWatermark: true,\s*\n\s*\.\.\.\(load<Partial<Preferences>>/);
});

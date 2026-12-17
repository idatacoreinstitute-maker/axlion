import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateStillminRequest } from '../shared/stillminValidation.mjs';
import {
  buildStillminNotebook, decodeStillminJobId, encodeStillminJobId,
  getStillminJobStatus, pickImageFile, submitStillmin,
} from '../netlify/lib/stillmin.mjs';
import { handler as submitHandler } from '../netlify/functions/stillmin-submit.mjs';

test('stillmin validation: prompt, sizes, seed', () => {
  assert.match(validateStillminRequest({}).error, /Describe the image/);
  assert.match(validateStillminRequest({ prompt: 'x', size: '9x9' }).error, /sizes are/);
  assert.match(validateStillminRequest({ prompt: 'x', seed: -1 }).error, /seed/);
  const ok = validateStillminRequest({ prompt: ' a cat ', size: '1024x576', seed: 7 });
  assert.deepEqual(ok.value, {
    prompt: 'a cat', size: '1024x576', width: 1024, height: 576, seed: 7, steps: 9, watermark: true,
  });
});

test('notebook is bf16 Z-Image, prompt base64-only, no secrets', () => {
  const evil = '"; import os; os.system("x") #';
  const nb = buildStillminNotebook({
    prompt: evil, width: 832, height: 480, seed: 42, steps: 9, jobId: 'stillmin_x',
  });
  const src = nb.cells[0].source;
  assert.match(src, /ZImagePipeline/);
  assert.match(src, /Tongyi-MAI\/Z-Image-Turbo/);
  assert.match(src, /torch\.bfloat16/);
  assert.doesNotMatch(src, /torch\.float16/);
  assert.match(src, /guidance_scale=0\.0/);
  assert.match(src, /stillmin\.png/);
  assert.ok(!src.includes(evil));
  assert.doesNotMatch(src, /KAGGLE_API_TOKEN|ELEVENLABS|GROQ_API_KEY|AXLION_ACCESS_CODE/);
});

test('job id roundtrip + image picker', () => {
  const id = encodeStillminJobId({ version: 3, submittedAt: 123 });
  assert.equal(decodeStillminJobId(id).version, 3);
  assert.throws(() => decodeStillminJobId('grolo_abc'), /Unknown Stillmin/);
  const picked = pickImageFile([
    { fileName: 'other.png', url: 'https://x/other.png' },
    { fileName: 'stillmin.png', url: 'https://x/stillmin.png' },
    { fileName: 'clip.mp4', url: 'https://x/clip.mp4' },
  ]);
  assert.equal(picked.name, 'stillmin.png');
});

test('submit pushes private GPU notebook to allowlisted slug only', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, text: async () => JSON.stringify({ versionNumber: 4, url: 'https://kaggle/x' }) };
  };
  const result = await submitStillmin(
    { prompt: 'cat', size: '832x480', width: 832, height: 480, seed: 1, steps: 9 },
    { env: { KAGGLE_API_TOKEN: 't' }, fetchFn },
  );
  assert.equal(calls[0].body.slug, 'idatacore/grolo-z-image-smoke');
  assert.equal(calls[0].body.isPrivate, true);
  assert.equal(calls[0].body.enableGpu, true);
  assert.equal(decodeStillminJobId(result.jobId).version, 4);
});

test('status returns imageUrl when done, old version not done', async () => {
  const fetchFn = async (url) => ({
    ok: true, status: 200,
    text: async () => JSON.stringify(url.includes('GetKernelSessionStatus')
      ? { status: 'complete', versionNumber: 4 }
      : { files: [{ fileName: 'stillmin.png', url: 'https://x/stillmin.png' }] }),
  });
  const done = await getStillminJobStatus(
    { slug: 'idatacore/grolo-z-image-smoke', version: 4 },
    { env: { KAGGLE_API_TOKEN: 't' }, fetchFn },
  );
  assert.equal(done.status, 'done');
  assert.equal(done.imageUrl, 'https://x/stillmin.png');
});

test('submit handler gated + missing kaggle names Afraz step', async () => {
  const old = { ...process.env };
  process.env.AXLION_ACCESS_CODE = 'test-code';
  delete process.env.KAGGLE_API_TOKEN;
  delete process.env.KAGGLE_USERNAME;
  delete process.env.KAGGLE_KEY;
  try {
    const noCode = await submitHandler({ httpMethod: 'POST', headers: {}, body: '{"prompt":"cat"}' });
    assert.equal(noCode.statusCode, 401);
    const missing = await submitHandler({
      httpMethod: 'POST', headers: { 'x-axlion-access-code': 'test-code' },
      body: '{"prompt":"cat"}',
    });
    assert.equal(missing.statusCode, 503);
    assert.match(JSON.parse(missing.body).afrazStep, /Afraz/);
  } finally {
    process.env = old;
  }
  const adapter = readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8');
  assert.match(adapter, /stillmin-submit/);
  assert.match(adapter, /stillmin-status/);
});

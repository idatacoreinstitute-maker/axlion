// Mocked handler/unit tests. No real Kaggle push, no ElevenLabs spend,
// no Groq spend: global fetch is stubbed and env values are fake.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildParamCell,
  transformNotebook,
  segmentsForDuration,
  encodeJobId,
  decodeJobId,
  normaliseKaggleStatus,
  pickVideoFile,
  getGroloJobStatus,
} from '../netlify/lib/grolo.mjs';
import { handler as submit } from '../netlify/functions/grolo-submit.mjs';
import { handler as status } from '../netlify/functions/grolo-status.mjs';
import { handler as appStatus } from '../netlify/functions/status.mjs';

// Synthetic notebook carrying every v26 anchor the transform requires.
function fixtureNotebook() {
  const gen = [
    'PROMPT = (',
    '    "a human guy walking his cat in a sunny park, "',
    '    "warm sunlight"',
    ')',
    'steps = 4',
    'for _aw, _ah, _afr, _label, _seed in ((832, 480, 81, "seg1", 42), (832, 480, 81, "seg2", 43)):',
    '    pass',
    '_delivered_label = "stitched_2x81f" if len(segments) == 2 else segments[0][0]',
    '    NARRATION = ("Welcome to Grolo. A human guy walking his cat in a sunny "',
    '                 "park.")',
    '    OUTRO = "That was Grolo."',
    '    STEP_LINES = {"load": "Loading the model.",',
    '                  "ready": "Clip ready."}',
    '    _wavs = {}',
    '    _speech_items = [("narration", NARRATION), ("outro", OUTRO)] + \\',
    '                    [(f"step_{k}", v) for k, v in STEP_LINES.items()]',
    '        if elevenlabs_available:',
    '            pass',
    '            speech_provider = "Microsoft Edge neural AI voices via edge-tts (external AI)"',
    '            audio_model = "Edge neural external AI human speech"',
  ].join('\n');
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [
      { cell_type: 'markdown', metadata: {}, source: '# Grolo' },
      { cell_type: 'code', execution_count: 3, metadata: {}, outputs: [{ x: 1 }], source: gen },
    ],
  };
}

const params = (over = {}) => ({
  GROLO_PROMPT: 'a cat in a garden',
  GROLO_DURATION_SECONDS: 10,
  GROLO_MAX_DURATION_SECONDS: 20,
  GROLO_STEPS: 4,
  GROLO_DIALOGUE: 'Come on, buddy.',
  GROLO_JOB_ID: 'grolo_test',
  ...over,
});

test('segments: 5/10/15/20s -> 1/2/3/4 segments', () => {
  assert.equal(segmentsForDuration(5), 1);
  assert.equal(segmentsForDuration(10), 2);
  assert.equal(segmentsForDuration(15), 3);
  assert.equal(segmentsForDuration(20), 4);
});

test('param cell: prompt injection cannot break out of Python', () => {
  const evil = 'x"\nimport os; os.system("id") # \'\'\' \\ ${7*7} \u2028 cat 🐱';
  const cell = buildParamCell(params({ GROLO_PROMPT: evil }), 'QUJD');
  assert.ok(!cell.includes('os.system("id")'), 'raw prompt must not appear in cell source');
  const m = cell.match(/b64decode\("([A-Za-z0-9+/=]+)"\)/);
  const decoded = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
  assert.equal(decoded.GROLO_PROMPT, evil);
  assert.ok(cell.includes('GROLO_DIALOGUE_AUDIO_B64 = "QUJD"'));
});

test('transform: prompt/steps/segments/dialogue applied, narration gone', () => {
  const out = transformNotebook(fixtureNotebook(), params({ GROLO_DURATION_SECONDS: 20, GROLO_STEPS: 7 }), 'QUJD');
  const src = out.cells.map((c) => (Array.isArray(c.source) ? c.source.join('') : c.source)).join('\n');
  assert.ok(src.includes('PROMPT = GROLO_PROMPT'));
  assert.ok(src.includes('steps = GROLO_STEPS'));
  assert.ok(src.includes('"seg4", 45'));
  assert.ok(src.includes('NARRATION = GROLO_DIALOGUE'));
  assert.ok(src.includes('STEP_LINES = {}'));
  assert.ok(src.includes('_speech_items = []'));
  assert.ok(src.includes('dialogue_mono.wav'));
  assert.ok(!src.includes('Welcome to Grolo'));
  assert.equal(out.cells[0].metadata.axlion_grolo_params, true);
  assert.deepEqual(out.cells[2].outputs, []);
});

test('transform: already-transformed notebook transforms again for the next job', () => {
  const first = transformNotebook(fixtureNotebook(), params({ GROLO_DURATION_SECONDS: 10 }), 'QUJD');
  const second = transformNotebook(
    first,
    params({ GROLO_PROMPT: 'a dog on a beach', GROLO_DURATION_SECONDS: 5, GROLO_JOB_ID: 'grolo_next' }),
    'REVG',
  );
  const src = second.cells.map((c) => (Array.isArray(c.source) ? c.source.join('') : c.source)).join('\n');
  assert.equal(second.cells.filter((c) => c.metadata?.axlion_grolo_params).length, 1);
  assert.equal(src.match(/dialogue_mono\.wav/g).length, 1);
  assert.ok(src.includes('PROMPT = GROLO_PROMPT'));
  assert.ok(src.includes('NARRATION = GROLO_DIALOGUE'));
  assert.ok(src.includes('((832, 480, 81, "seg1", 42),):'));
  assert.ok(!src.includes('"seg2", 43'));
});

test('transform: drifted notebook fails closed listing anchors', () => {
  const nb = fixtureNotebook();
  nb.cells[1].source = 'print("totally different notebook")';
  assert.throws(() => transformNotebook(nb, params()), /missing anchor\(s\): PROMPT assignment/);
});

test('job id round-trip and foreign slug rejected', () => {
  const id = encodeJobId({ version: 27, submittedAt: 123 });
  assert.deepEqual(decodeJobId(id), { slug: 'idatacore/grolov2-ipynb', version: 27, submittedAt: 123 });
  const foreign = 'grolo_' + Buffer.from(JSON.stringify({ slug: 'evil/kernel' })).toString('base64url');
  assert.throws(() => decodeJobId(foreign), /unexpected Kaggle notebook/);
});

test('status normalisation + video picking prefers audio mux', () => {
  assert.equal(normaliseKaggleStatus('COMPLETE'), 'done');
  assert.equal(normaliseKaggleStatus('ERROR'), 'failed');
  assert.equal(normaliseKaggleStatus('RUNNING'), 'running');
  const picked = pickVideoFile([
    { fileName: 'a/test_clip_raw.mp4', url: 'https://x/raw.mp4' },
    { fileName: 'a/test_clip_audio_1.mp4', url: 'https://x/audio.mp4' },
  ]);
  assert.equal(picked.url, 'https://x/audio.mp4');
});

test('getGroloJobStatus: old completed version is not this job done', async () => {
  const fetchFn = async () => ({
    ok: true,
    text: async () => JSON.stringify({ status: 'COMPLETE', versionNumber: 26 }),
  });
  const r = await getGroloJobStatus(
    { slug: 'idatacore/grolov2-ipynb', version: 27 },
    { env: { KAGGLE_API_TOKEN: 'test-token' }, fetchFn },
  );
  assert.equal(r.status, 'running');
});

test('getGroloJobStatus: done returns audio mp4 url', async () => {
  const fetchFn = async (url) => ({
    ok: true,
    text: async () =>
      JSON.stringify(
        String(url).includes('ListKernelSessionOutput')
          ? { files: [{ fileName: 'o/test_clip_audio_9.mp4', url: 'https://cdn/clip.mp4' }], log: '' }
          : { status: 'COMPLETE', versionNumber: 27 },
      ),
  });
  const r = await getGroloJobStatus(
    { slug: 'idatacore/grolov2-ipynb', version: 27 },
    { env: { KAGGLE_API_TOKEN: 'test-token' }, fetchFn },
  );
  assert.equal(r.status, 'done');
  assert.equal(r.videoUrl, 'https://cdn/clip.mp4');
});

// ---- handler tests with stubbed fetch + fake env ----

function setEnv(vars) {
  vars = { AXLION_ACCESS_CODE: 'test-code', ...vars };
  for (const k of ['GROQ_API_KEY', 'ELEVENLABS_API_KEY', 'KAGGLE_API_TOKEN', 'KAGGLE_USERNAME', 'KAGGLE_KEY', 'AXLION_ACCESS_CODE']) {
    if (vars[k]) process.env[k] = vars[k];
    else delete process.env[k];
  }
}
const post = (body) => ({ httpMethod: 'POST', headers: { 'x-axlion-access-code': 'test-code' }, body: JSON.stringify(body) });

test('submit: 25s rejected with exact message, no fetch', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token', ELEVENLABS_API_KEY: 'test-key' });
  globalThis.fetch = async () => { throw new Error('fetch must not be called'); };
  const res = await submit(post({ prompt: 'cat', durationSeconds: 25 }));
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).error, 'Grolo clips are limited to 20 seconds for now.');
});

test('submit: missing Kaggle secret named exactly', async () => {
  setEnv({});
  const res = await submit(post({ prompt: 'cat', durationSeconds: 10 }));
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).missingSecret, 'KAGGLE_API_TOKEN');
});

test('submit: dialogue without ElevenLabs secret named exactly', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token' });
  const res = await submit(post({ prompt: 'cat', durationSeconds: 10, dialogue: 'hi' }));
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).missingSecret, 'ELEVENLABS_API_KEY');
});

test('submit: full mocked flow pulls, speaks, pushes private GPU version', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token', ELEVENLABS_API_KEY: 'test-key' });
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (String(url).includes('api.elevenlabs.io')) {
      return { ok: true, arrayBuffer: async () => Buffer.from('fake-mp3-bytes') };
    }
    if (String(url).includes('/kernels/pull')) {
      return {
        ok: true,
        text: async () =>
          JSON.stringify({ metadata: { title: 'grolov2.ipynb' }, blob: { source: JSON.stringify(fixtureNotebook()) } }),
      };
    }
    if (String(url).includes('/kernels/push')) {
      return { ok: true, text: async () => JSON.stringify({ versionNumber: 27, url: 'https://www.kaggle.com/code/idatacore/grolov2-ipynb' }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const res = await submit(post({ prompt: 'a cat "quoted" in a garden', durationSeconds: 10, steps: 4, dialogue: 'Come on, buddy.' }));
  assert.equal(res.statusCode, 202, res.body);
  const data = JSON.parse(res.body);
  assert.equal(data.status, 'queued');
  assert.equal(data.version, 27);
  assert.equal(data.dialogueAudio.generated, true);
  assert.equal(decodeJobId(data.jobId).version, 27);
  const push = calls.find((c) => c.url.includes('/kernels/push'));
  const pushBody = JSON.parse(push.opts.body);
  assert.equal(pushBody.slug, 'idatacore/grolov2-ipynb');
  assert.equal(pushBody.isPrivate, true);
  assert.equal(pushBody.enableGpu, true);
  assert.equal(pushBody.machineShape, 'NvidiaTeslaT4');
  assert.equal(pushBody.enableInternet, true);
  assert.ok(!pushBody.text.includes('test-key'), 'ElevenLabs key must never enter notebook');
  assert.ok(!pushBody.text.includes('test-token'), 'Kaggle token must never enter notebook');
  const eleven = calls.find((c) => c.url.includes('api.elevenlabs.io'));
  assert.ok(eleven.url.includes('onwK4e9ZLuTAKqWW03F9'), 'Daniel voice');
  assert.equal(JSON.parse(eleven.opts.body).model_id, 'eleven_turbo_v2_5');
});

test('status handler: bad job id and wired flag', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token' });
  const bad = await status({ httpMethod: 'GET', headers: { 'x-axlion-access-code': 'test-code' }, queryStringParameters: { jobId: 'nope' } });
  assert.equal(bad.statusCode, 400);
  const app = await appStatus({ httpMethod: 'GET', headers: {} });
  assert.equal(JSON.parse(app.body).grolo.kaggleSubmissionWired, true);
});

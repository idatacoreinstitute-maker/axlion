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
import { cleanGroloDialogue, validateGroloRequest, groloStagePlan } from '../shared/groloValidation.mjs';

// Synthetic notebook carrying every v26 anchor the transform requires.
function fixtureNotebook() {
  const gen = [
    'PROMPT = (',
    '    "a human guy walking his cat in a sunny park, "',
    '    "warm sunlight"',
    ')',
    'steps = 4',
    '_pf, _ps = _run_one_stage(832, 480, 17, "proof", 42)',
    'gen_w, gen_h, gen_frames = 832, 480, 17',
    '_vf = ("minterpolate=fps=24:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,"',
    '       "scale=720:480:flags=lanczos,unsharp=5:5:0.8:5:5:0.0")',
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
  assert.deepEqual(decodeJobId(id), { slug: 'idatacore/grolov2-ipynb', version: 27, submittedAt: 123, stage: 'final' });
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
  const res = await submit(post({ prompt: 'cat', durationSeconds: 10, dialogue: 'hi', preview240: false }));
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
  const res = await submit(post({ prompt: 'a cat "quoted" in a garden', durationSeconds: 10, steps: 4, dialogue: 'Come on, buddy.', preview240: false }));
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
  // Status is behind the security-code gate: no code, no secret presence.
  const locked = await appStatus({ httpMethod: 'GET', headers: {} });
  assert.equal(locked.statusCode, 401);
  assert.ok(!locked.body.includes('secrets'), 'locked status must not leak secret presence');
  const app = await appStatus({ httpMethod: 'GET', headers: { 'x-axlion-access-code': 'test-code' } });
  assert.equal(app.statusCode, 200);
  assert.equal(JSON.parse(app.body).grolo.kaggleSubmissionWired, true);
});

// ---- dialogue cleaning: speaker labels must never be spoken ----

test('clean dialogue: The man:/cat: labels stripped, animal turn dropped', () => {
  assert.equal(
    cleanGroloDialogue('The man: Come on, buddy. Cat: Meow. Man: Beautiful day, huh?'),
    'Come on, buddy. Beautiful day, huh?',
  );
  assert.equal(cleanGroloDialogue('cat: meow'), '');
  assert.equal(cleanGroloDialogue('Dog: woof woof'), '');
  assert.equal(
    cleanGroloDialogue('MAN: Hey there. CAT: meow meow. WOMAN: Hi!'),
    'Hey there. Hi!',
  );
  assert.equal(
    cleanGroloDialogue('Speaker 1: Hello. Speaker 2: Hi back.'),
    'Hello. Hi back.',
  );
});

test('clean dialogue: brackets, stage directions, narrator dropped', () => {
  assert.equal(
    cleanGroloDialogue('[Man] Let us go (cat meows) *waves* now.'),
    'Let us go now.',
  );
  assert.equal(cleanGroloDialogue('Narrator: The sun rose. Guy: Morning!'), 'Morning!');
  assert.equal(
    cleanGroloDialogue('**Man:** Bold hello. (softly) [music] Done.'),
    'Bold hello. Done.',
  );
});

test('clean dialogue: normal colons, times, URLs, prose survive', () => {
  assert.equal(
    cleanGroloDialogue('Man: Remember: we leave at 3:30, see https://example.com/a:b ok?'),
    'Remember: we leave at 3:30, see https://example.com/a:b ok?',
  );
  assert.equal(
    cleanGroloDialogue('I saw the man: he smiled at the cat.'),
    'I saw the man: he smiled at the cat.',
  );
  const plain = 'Come on, buddy. Beautiful sunny day for a walk in the park, huh?';
  assert.equal(cleanGroloDialogue(plain), plain);
});

test('clean dialogue: multi-turn lines join with a spoken pause', () => {
  assert.equal(
    cleanGroloDialogue('Man: First line\nCat: meow\nMan: Second line'),
    'First line ... Second line',
  );
});

test('validate: dialogue stored cleaned; label-only dialogue becomes empty', () => {
  const a = validateGroloRequest({ prompt: 'cat', durationSeconds: 10, dialogue: 'The man: Hi. Cat: meow.' });
  assert.equal(a.value.dialogue, 'Hi.');
  const b = validateGroloRequest({ prompt: 'cat', durationSeconds: 10, dialogue: 'Cat: meow' });
  assert.equal(b.value.dialogue, '');
});

function mockSubmitFetch(calls) {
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
      return { ok: true, text: async () => JSON.stringify({ versionNumber: 29, url: 'https://www.kaggle.com/code/idatacore/grolov2-ipynb' }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
}

test('submit: ElevenLabs receives label-free text, notebook param matches', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token', ELEVENLABS_API_KEY: 'test-key' });
  const calls = [];
  mockSubmitFetch(calls);
  const res = await submit(post({
    prompt: 'a man walking his cat',
    durationSeconds: 10,
    dialogue: 'The man: Come on, buddy. Cat: Meow. Man: Beautiful day, huh?',
    preview240: false,
  }));
  assert.equal(res.statusCode, 202, res.body);
  const data = JSON.parse(res.body);
  assert.equal(data.dialogueAudio.generated, true);
  assert.equal(data.dialogueAudio.speakerLabelsRemoved, true);
  const eleven = calls.find((c) => c.url.includes('api.elevenlabs.io'));
  assert.equal(JSON.parse(eleven.opts.body).text, 'Come on, buddy. Beautiful day, huh?');
  const pushBody = JSON.parse(calls.find((c) => c.url.includes('/kernels/push')).opts.body);
  const notebook = JSON.parse(pushBody.text);
  const paramCell = notebook.cells[0].source;
  const b64 = paramCell.match(/b64decode\("([A-Za-z0-9+/=]+)"\)/)[1];
  const decoded = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  assert.equal(decoded.GROLO_DIALOGUE, 'Come on, buddy. Beautiful day, huh?');
});

test('submit: label-only dialogue skips ElevenLabs, ambience-only note', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token', ELEVENLABS_API_KEY: 'test-key' });
  const calls = [];
  mockSubmitFetch(calls);
  const res = await submit(post({
    prompt: 'a cat in a park',
    durationSeconds: 5,
    dialogue: 'Cat: meow',
  }));
  assert.equal(res.statusCode, 202, res.body);
  const data = JSON.parse(res.body);
  assert.equal(data.dialogueAudio.generated, false);
  assert.match(data.dialogueAudio.note, /only speaker labels, animal sounds, or stage directions/);
  assert.match(data.dialogueAudio.note, /ambience audio only/);
  assert.ok(!calls.some((c) => c.url.includes('api.elevenlabs.io')), 'no TTS call for empty dialogue');
});


test('Macher strategy: 240p preview default, refine approval-gated server-side', () => {
  const preview = validateGroloRequest({ prompt: 'cat', durationSeconds: 10 });
  assert.equal(preview.value.preview240, true);
  assert.equal(preview.value.stage, 'preview240');
  assert.match(validateGroloRequest({ prompt: 'cat', stage: 'refine' }).error, /Approve the 240p preview/);
  assert.match(validateGroloRequest({ prompt: 'cat', stage: 'final' }).error, /240p preview is on/);
  const refine = validateGroloRequest({ prompt: 'cat', stage: 'refine', previewApproved: true });
  assert.equal(refine.value.stage, 'refine');
  const direct = validateGroloRequest({ prompt: 'cat', preview240: false });
  assert.equal(direct.value.stage, 'final');
  const plan = groloStagePlan({ preview240: true, durationSeconds: 10, steps: 4 });
  assert.deepEqual(plan.map((x) => x.stage), ['preview240', 'approval', 'refine', 'ab']);
  assert.match(plan[2].method, /not pixel input/);
  assert.match(plan[2].qualityClaim, /Unproven until A\/B/);
});

test('transform preview240: 416x240 grainy silent stage, refine exact unchanged', () => {
  const preview = transformNotebook(fixtureNotebook(), params({
    GROLO_STAGE: 'preview240', GROLO_PREVIEW_240: true, GROLO_STEPS: 2, GROLO_DIALOGUE: '',
  }));
  const psrc = preview.cells.map((c) => c.source).join('\n');
  assert.ok(psrc.includes('((416, 240, 81, "preview240", 42),)'));
  assert.ok(psrc.includes('GROLO_PROOF_WIDTH = 416'));
  assert.ok(psrc.includes('noise=alls=18:allf=t+u,scale=416:240'));
  assert.ok(psrc.includes('NOT final'));
  // Next job on the already-transformed notebook: approved refine is exact.
  const refine = transformNotebook(preview, params({
    GROLO_STAGE: 'refine', GROLO_PREVIEW_240: true, GROLO_JOB_ID: 'grolo_refine',
  }));
  const rsrc = refine.cells.map((c) => c.source).join('\n');
  assert.ok(rsrc.includes('(832, 480, 81, "seg1", 42)'));
  assert.ok(rsrc.includes('(832, 480, 81, "seg2", 43)'));
  assert.ok(!rsrc.includes('"preview240", 42'));
  assert.ok(rsrc.includes('scale=720:480:flags=lanczos'));
});

test('submit preview240: silent, approval required, no ElevenLabs spend', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token', ELEVENLABS_API_KEY: 'test-key' });
  const calls = [];
  mockSubmitFetch(calls);
  const res = await submit(post({
    prompt: 'a man walking his cat', durationSeconds: 10, dialogue: 'Man: Hi.',
  }));
  assert.equal(res.statusCode, 202, res.body);
  const data = JSON.parse(res.body);
  assert.equal(data.stage, 'preview240');
  assert.equal(data.approvalRequired, true);
  assert.match(data.stageLabel, /NOT final quality/);
  assert.equal(data.dialogueAudio.generated, false);
  assert.ok(!calls.some((c) => c.url.includes('api.elevenlabs.io')));
  assert.equal(decodeJobId(data.jobId).stage, 'preview240');
});

test('submit refine without approval rejected before any fetch', async () => {
  setEnv({ KAGGLE_API_TOKEN: 'test-token' });
  globalThis.fetch = async () => { throw new Error('fetch must not be called'); };
  const res = await submit(post({ prompt: 'cat', stage: 'refine' }));
  assert.equal(res.statusCode, 400);
  assert.match(JSON.parse(res.body).error, /Approve the 240p preview/);
});

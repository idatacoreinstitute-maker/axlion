// Grolo Kaggle wiring for Axlion.
//
// Flow: pull idatacore/grolov2-ipynb source via the Kaggle API, prepend a
// parameters cell (GROLO_*), anchor-transform the generation cell so the
// job prompt / steps / segment count / character dialogue actually apply,
// push a new private GPU version, then poll session status/output.
//
// Character dialogue audio is generated server-side by ElevenLabs (Daniel,
// eleven_turbo_v2_5 — the character speaking in character, NO narrator, NO
// Kokoro) BEFORE the push, and the MP3 is embedded base64 in the parameters
// cell (dialogue is capped at 500 chars, so this stays well under ~1 MB).
// That means no ElevenLabs key ever enters Kaggle, the notebook, or the
// repo, and no Kaggle Secret needs to be attached. The notebook decodes the
// MP3, converts it to mono 24 kHz WAV, and mixes it over the real
// open-license animal/ambience recordings it already downloads. Final mux
// stays mono AAC 24 kHz, channels=1, ambience ducked under speech.
//
// Anchor transforms FAIL CLOSED: if the notebook source no longer contains
// an expected anchor, submission aborts with the exact missing anchors and
// nothing is pushed. A blind push could overwrite the working v26 notebook
// with a job that silently ignores the user's prompt.

import { GROLO_MAX_DURATION_SECONDS, GROLO_NOTEBOOK } from './shared.mjs';
import { buildGroloWatermarkCell } from './watermark.mjs';

export const KAGGLE_API_BASE = 'https://www.kaggle.com/api/v1';
export const GROLO_SEGMENT_SECONDS = 81 / 16; // 81 frames @ 16 fps = 5.0625s
export const MAX_DIALOGUE_AUDIO_BYTES = 2 * 1024 * 1024;

export function segmentsForDuration(durationSeconds) {
  return Math.max(1, Math.ceil(durationSeconds / GROLO_SEGMENT_SECONDS));
}

/** Auth headers for Kaggle: KGAT bearer token, or username+key basic auth. */
export function kaggleAuthHeaders(env = process.env) {
  if (env.KAGGLE_API_TOKEN) {
    return { authorization: `Bearer ${env.KAGGLE_API_TOKEN}` };
  }
  if (env.KAGGLE_USERNAME && env.KAGGLE_KEY) {
    const basic = Buffer.from(`${env.KAGGLE_USERNAME}:${env.KAGGLE_KEY}`).toString('base64');
    return { authorization: `Basic ${basic}` };
  }
  return null;
}

export async function kaggleFetch(path, { env = process.env, fetchFn = fetch, method = 'GET', body } = {}) {
  const auth = kaggleAuthHeaders(env);
  if (!auth) {
    const err = new Error(
      'Missing server secret: KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY).',
    );
    err.missingSecret = 'KAGGLE_API_TOKEN';
    throw err;
  }
  let res;
  try {
    res = await fetchFn(`${KAGGLE_API_BASE}${path}`, {
      method,
      headers: {
        ...auth,
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new Error(`Could not reach Kaggle API (${path}): ${err.message}`);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const detail =
      data?.error?.message || data?.message || data?.error || text.slice(0, 500) || res.statusText;
    const err = new Error(`Kaggle API ${method} ${path} failed (${res.status}): ${detail}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Split "owner/slug" and validate it is exactly the Grolo notebook. */
export const STILLMIN_NOTEBOOK = 'idatacore/grolo-z-image-smoke';
export const KAGGLE_NOTEBOOK_ALLOWLIST = [GROLO_NOTEBOOK, STILLMIN_NOTEBOOK];
export function parseNotebookSlug(slug = GROLO_NOTEBOOK) {
  const [userName, kernelSlug] = String(slug).split('/');
  if (!userName || !kernelSlug || !KAGGLE_NOTEBOOK_ALLOWLIST.includes(slug)) {
    throw new Error(`Refusing to operate on unexpected Kaggle notebook: ${slug}`);
  }
  return { userName, kernelSlug };
}

/**
 * Pull the current notebook source + metadata.
 * Kaggle returns { metadata, blob: { source } } (source is the .ipynb JSON
 * as a string); tolerate the other shapes seen in the wild.
 */
export async function pullGroloNotebook({ env = process.env, fetchFn = fetch } = {}) {
  const { userName, kernelSlug } = parseNotebookSlug();
  const data = await kaggleFetch(
    `/kernels/pull?userName=${encodeURIComponent(userName)}&kernelSlug=${encodeURIComponent(kernelSlug)}`,
    { env, fetchFn },
  );
  const source =
    data?.blob?.source ?? data?.source ?? data?.blob ?? data?.notebook ?? null;
  let notebook = null;
  if (typeof source === 'string') {
    try {
      notebook = JSON.parse(source);
    } catch {
      notebook = null;
    }
  } else if (source && typeof source === 'object') {
    notebook = source;
  }
  if (!notebook || !Array.isArray(notebook.cells)) {
    throw new Error(
      `Kaggle pull for ${GROLO_NOTEBOOK} did not return notebook JSON with cells; ` +
        'refusing to push anything blind.',
    );
  }
  return { notebook, metadata: data?.metadata ?? {} };
}

/**
 * Parameters cell source. All values travel as base64-encoded JSON, so a
 * prompt containing quotes, newlines, triple-quotes, or code can never break
 * out into Python. Dialogue audio (base64 MP3) travels the same way.
 */
export function buildParamCell(params, dialogueAudioBase64 = '') {
  const payload = Buffer.from(JSON.stringify(params), 'utf8').toString('base64');
  return [
    '# Axlion Grolo job parameters — injected by grolo-submit. Do not edit by hand.',
    '# No secrets in this cell: dialogue audio was generated server-side by',
    '# ElevenLabs (Daniel, eleven_turbo_v2_5, character in character, no narrator).',
    'import base64 as _b64, json as _json, os as _os',
    `_GROLO_PARAMS = _json.loads(_b64.b64decode("${payload}").decode("utf-8"))`,
    'GROLO_PROMPT = _GROLO_PARAMS["GROLO_PROMPT"]',
    'GROLO_DURATION_SECONDS = _GROLO_PARAMS["GROLO_DURATION_SECONDS"]',
    'GROLO_MAX_DURATION_SECONDS = _GROLO_PARAMS["GROLO_MAX_DURATION_SECONDS"]',
    'GROLO_STEPS = _GROLO_PARAMS["GROLO_STEPS"]',
    'GROLO_DIALOGUE = _GROLO_PARAMS["GROLO_DIALOGUE"]',
    'GROLO_JOB_ID = _GROLO_PARAMS["GROLO_JOB_ID"]',
    'GROLO_STAGE = _GROLO_PARAMS.get("GROLO_STAGE", "final")',
    'GROLO_PREVIEW_240 = bool(_GROLO_PARAMS.get("GROLO_PREVIEW_240", False))',
    '# Macher 240p preview proof runs at preview size; refine/final keep',
    '# the exact 832x480 proof gate. Preview is grainy and NOT final.',
    'GROLO_PROOF_WIDTH = 416 if GROLO_STAGE == "preview240" else 832',
    'GROLO_PROOF_HEIGHT = 240 if GROLO_STAGE == "preview240" else 480',
    'for _k in ("GROLO_PROMPT", "GROLO_DIALOGUE", "GROLO_JOB_ID"):',
    '    _os.environ[_k] = str(_GROLO_PARAMS[_k])',
    '_os.environ["GROLO_DURATION_SECONDS"] = str(GROLO_DURATION_SECONDS)',
    '_os.environ["GROLO_MAX_DURATION_SECONDS"] = str(GROLO_MAX_DURATION_SECONDS)',
    '_os.environ["GROLO_STEPS"] = str(GROLO_STEPS)',
    `GROLO_DIALOGUE_AUDIO_B64 = "${dialogueAudioBase64}"`,
    'GROLO_DIALOGUE_AUDIO_PATH = ""',
    'if GROLO_DIALOGUE_AUDIO_B64:',
    '    _audio_dir = "/kaggle/working/video-lora/grolo/output/audio_v26"',
    '    _os.makedirs(_audio_dir, exist_ok=True)',
    '    GROLO_DIALOGUE_AUDIO_PATH = _audio_dir + "/dialogue_elevenlabs.mp3"',
    '    with open(GROLO_DIALOGUE_AUDIO_PATH, "wb") as _f:',
    '        _f.write(_b64.b64decode(GROLO_DIALOGUE_AUDIO_B64))',
    '    _os.environ["GROLO_DIALOGUE_AUDIO_PATH"] = GROLO_DIALOGUE_AUDIO_PATH',
    'print(f"Axlion Grolo job {GROLO_JOB_ID}: {GROLO_DURATION_SECONDS}s, steps={GROLO_STEPS}, dialogue={bool(GROLO_DIALOGUE)}")',
    '',
  ].join('\n');
}

const DIALOGUE_LOADER = [
    '    # Axlion: character dialogue pre-generated server-side by ElevenLabs',
    '    # (Daniel, eleven_turbo_v2_5). No narrator, no Kokoro, no TTS in-notebook.',
    '    if GROLO_DIALOGUE_AUDIO_PATH:',
    '        _dlg_wav = audio_dir / "dialogue_mono.wav"',
    '        _ffmpeg_mono_wav(GROLO_DIALOGUE_AUDIO_PATH, _dlg_wav)',
    '        _wavs["narration"] = _dlg_wav',
    '        audio_files.append(str(_dlg_wav))',
    '        speech_provider = "ElevenLabs (Daniel, eleven_turbo_v2_5, generated server-side by Axlion; character in character)"',
    '        audio_model = "ElevenLabs character dialogue + real internet animal/ambience"',
    '        elevenlabs_available = True',
].join('\n');

/**
 * Return a new notebook with the param cell prepended and the generation
 * cell anchor-transformed. Throws (listing every missing anchor) if the
 * notebook has drifted from the v26 shape — caller must not push then.
 */
export function transformNotebook(notebook, params, dialogueAudioBase64 = '') {
  if (params.GROLO_DURATION_SECONDS > GROLO_MAX_DURATION_SECONDS) {
    throw new Error('Grolo clips are limited to 20 seconds for now.');
  }
  const nb = JSON.parse(JSON.stringify(notebook));
  // A successful submit pushes the transformed notebook as the new Kaggle
  // version, so the next submit pulls an already-transformed notebook.
  // Drop prior injected param cells; anchors below accept either the
  // original v26 shape or the already-transformed shape (idempotent).
  nb.cells = nb.cells.filter(
    (cell) => !cell?.metadata?.axlion_grolo_params && !cell?.metadata?.axlion_grolo_watermark,
  );
  const isPreview240 = params.GROLO_STAGE === 'preview240';
  const segments = isPreview240 ? 1 : segmentsForDuration(params.GROLO_DURATION_SECONDS);
  const segmentTuple = isPreview240
    ? '((416, 240, 81, "preview240", 42),)'
    : '(' +
      Array.from({ length: segments }, (_, i) => `(832, 480, 81, "seg${i + 1}", ${42 + i})`).join(', ') +
      (segments === 1 ? ',' : '') +
      ')';

  const transforms = [
    {
      name: 'PROMPT assignment',
      pattern: /^PROMPT = \([\s\S]*?^\)$/m,
      already: /^PROMPT = GROLO_PROMPT$/m,
      replace: 'PROMPT = GROLO_PROMPT',
    },
    {
      name: 'steps assignment',
      pattern: /^(\s*)steps = 4$/m,
      already: /^\s*steps = GROLO_STEPS$/m,
      replace: '$1steps = GROLO_STEPS',
    },
    {
      name: 'segment loop tuple',
      pattern:
        /for _aw, _ah, _afr, _label, _seed in \((?:\((?:832, 480, 81, "seg\d+"|416, 240, 81, "preview240"), \d+\),? ?)+\):/,
      replace: `for _aw, _ah, _afr, _label, _seed in ${segmentTuple}:`,
    },
    {
      name: 'stitched label',
      pattern: /_delivered_label = "stitched_2x81f" if len\(segments\) == 2 else segments\[0\]\[0\]/,
      already: /_delivered_label = f"stitched_\{len\(segments\)\}x81f" if len\(segments\) > 1 else segments\[0\]\[0\]/,
      replace:
        '_delivered_label = f"stitched_{len(segments)}x81f" if len(segments) > 1 else segments[0][0]',
    },
    {
      name: 'NARRATION assignment',
      pattern: /^\s*NARRATION = \([\s\S]*?\)$/m,
      already: /^\s*NARRATION = GROLO_DIALOGUE$/m,
      replace: '    NARRATION = GROLO_DIALOGUE',
    },
    {
      name: 'OUTRO assignment',
      pattern: /^\s*OUTRO = ".*"$/m,
      replace: '    OUTRO = ""',
    },
    {
      name: 'STEP_LINES assignment',
      pattern: /^\s*STEP_LINES = \{[\s\S]*?\}$/m,
      replace: '    STEP_LINES = {}',
    },
    {
      name: 'speech items',
      pattern: /^\s*_speech_items = \[.*\](?: \+ \\\n.*)?$/m,
      already: /^\s*_speech_items = \[\]  # Axlion: no in-notebook TTS, no narrator$/m,
      replace: '    _speech_items = []  # Axlion: no in-notebook TTS, no narrator',
    },
    {
      name: 'dialogue wav loader anchor (_wavs = {})',
      pattern: /^(\s*)_wavs = \{\}$/m,
      already: /Axlion: character dialogue pre-generated server-side by ElevenLabs/,
      replace: `$1_wavs = {}\n${DIALOGUE_LOADER}`,
    },
    {
      name: 'ElevenLabs in-notebook branch',
      pattern: /^(\s*)if elevenlabs_available:$/m,
      already: /^\s*if False:  # Axlion: dialogue audio already generated server-side$/m,
      replace: '$1if False:  # Axlion: dialogue audio already generated server-side',
    },
    {
      name: 'Edge fallback provider label',
      pattern: /^\s*speech_provider = "Microsoft Edge.*$/m,
      already: /^\s*speech_provider = speech_provider or "No character dialogue for this job"$/m,
      replace:
        '            speech_provider = speech_provider or "No character dialogue for this job"',
    },
    {
      name: 'Edge fallback model label',
      pattern: /^\s*audio_model = "Edge neural.*$/m,
      already: /^\s*audio_model = audio_model or "Real internet animal\/ambience only \(no dialogue\)"$/m,
      replace:
        '            audio_model = audio_model or "Real internet animal/ambience only (no dialogue)"',
    },
    {
      optional: true,
      // Macher preview: proof stage at 416x240; refine/final exact gate.
      name: 'proof stage size',
      pattern: /_run_one_stage\(832, 480, 17, "proof", 42\)/,
      already: /_run_one_stage\(GROLO_PROOF_WIDTH, GROLO_PROOF_HEIGHT, 17, "proof", 42\)/,
      replace: '_run_one_stage(GROLO_PROOF_WIDTH, GROLO_PROOF_HEIGHT, 17, "proof", 42)',
    },
    {
      optional: true,
      name: 'proof delivered size',
      pattern: /gen_w, gen_h, gen_frames = 832, 480, 17/g,
      already: /gen_w, gen_h, gen_frames = GROLO_PROOF_WIDTH, GROLO_PROOF_HEIGHT, 17/,
      replace: 'gen_w, gen_h, gen_frames = GROLO_PROOF_WIDTH, GROLO_PROOF_HEIGHT, 17',
    },
    {
      optional: true,
      // Preview post: stay 416x240 and add visible grain. Refine/final
      // keep the exact 720x480 lanczos+unsharp finish, unchanged.
      name: 'postprocess filter (240p grain vs exact finish)',
      pattern: /_vf = \("minterpolate=fps=24:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,"\s*\n\s*"scale=720:480:flags=lanczos,unsharp=5:5:0\.8:5:5:0\.0"\)/,
      already: /noise=alls=18:allf=t\+u,scale=416:240" if GROLO_STAGE == "preview240"/,
      replace:
        '_vf = ("noise=alls=18:allf=t+u,scale=416:240" if GROLO_STAGE == "preview240" else "minterpolate=fps=24:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,scale=720:480:flags=lanczos,unsharp=5:5:0.8:5:5:0.0")  # preview240 grainy NOT final; refine/final exact finish',
    },
  ];

  const missing = [];
  for (const t of transforms) {
    let applied = false;
    for (const cell of nb.cells) {
      if (cell.cell_type !== 'code') continue;
      const src = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source ?? '');
      if (t.already && t.already.test(src)) {
        applied = true;
        break;
      }
      if (t.pattern.test(src)) {
        cell.source = src.replace(t.pattern, t.replace);
        applied = true;
        break;
      }
    }
    if (!applied && !t.optional) missing.push(t.name);
  }
  if (missing.length) {
    throw new Error(
      `Grolo notebook ${GROLO_NOTEBOOK} has drifted from the expected v26 shape; ` +
        `missing anchor(s): ${missing.join(', ')}. Nothing was pushed. ` +
        'Update the notebook (or the anchors in netlify/lib/grolo.mjs) and retry.',
    );
  }

  nb.cells.unshift({
    cell_type: 'code',
    execution_count: null,
    metadata: { axlion_grolo_params: true },
    outputs: [],
    source: buildParamCell(params, dialogueAudioBase64),
  });
  // Watermark postprocess (Settings toggle, default on) runs last over
  // every MP4 when enabled; explicit GROLO_WATERMARK=false omits it.
  if (params.GROLO_WATERMARK !== false) {
    nb.cells.push({
      cell_type: 'code',
      execution_count: null,
      metadata: { axlion_grolo_watermark: true },
      outputs: [],
      source: buildGroloWatermarkCell(),
    });
  }
  // Clear stale outputs so the pushed version runs clean top to bottom.
  for (const cell of nb.cells) {
    if (cell.cell_type === 'code') {
      cell.outputs = [];
      cell.execution_count = null;
    }
  }
  return nb;
}

/** Push a new private GPU version. Returns Kaggle's response JSON. */
export async function pushKaggleNotebook(slug, notebook, metadata = {}, { env = process.env, fetchFn = fetch } = {}) {
  parseNotebookSlug(slug);
  const body = {
    slug,
    newTitle: metadata.title || slug.split('/')[1],
    text: JSON.stringify(notebook),
    language: 'python',
    kernelType: 'notebook',
    isPrivate: true,
    enableGpu: true,
    enableTpu: false,
    enableInternet: true,
    machineShape: 'NvidiaTeslaT4',
  };
  // Preserve data sources the notebook already depends on, when Kaggle
  // reported them on pull. Only known fields, only when present.
  for (const field of [
    'datasetDataSources',
    'competitionDataSources',
    'kernelDataSources',
    'modelDataSources',
    'categoryIds',
  ]) {
    if (Array.isArray(metadata[field]) && metadata[field].length) body[field] = metadata[field];
  }
  const data = await kaggleFetch('/kernels/push', { env, fetchFn, method: 'POST', body });
  if (data?.error || data?.hasError) {
    throw new Error(
      `Kaggle kernels/push rejected the job for ${slug}: ${data.error?.message || data.error || JSON.stringify(data).slice(0, 500)}`,
    );
  }
  return data ?? {};
}
export async function pushGroloNotebook(notebook, metadata = {}, opts = {}) {
  return pushKaggleNotebook(GROLO_NOTEBOOK, notebook, { title: 'grolov2.ipynb', ...metadata }, opts);
}

export function encodeJobId({ version = null, submittedAt = Date.now(), stage = 'final' } = {}) {
  const payload = Buffer.from(
    JSON.stringify({ slug: GROLO_NOTEBOOK, version, submittedAt, stage }),
    'utf8',
  ).toString('base64url');
  return `grolo_${payload}`;
}

export function decodeJobId(jobId) {
  if (typeof jobId !== 'string' || !jobId.startsWith('grolo_')) {
    throw new Error(`Unknown Grolo job ID: ${jobId}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(jobId.slice('grolo_'.length), 'base64url').toString('utf8'));
  } catch {
    throw new Error(`Unknown Grolo job ID: ${jobId}`);
  }
  if (!parsed || typeof parsed !== 'object') throw new Error(`Unknown Grolo job ID: ${jobId}`);
  parseNotebookSlug(parsed.slug); // throws unless exactly the Grolo notebook
  if (parsed.stage !== undefined && !['preview240', 'refine', 'final'].includes(parsed.stage)) {
    throw new Error(`Unknown Grolo job ID: ${jobId}`);
  }
  return { stage: 'final', ...parsed };
}

/** Normalise Kaggle's many status spellings to queued/running/done/failed. */
export function normaliseKaggleStatus(raw) {
  const s = String(raw ?? '').toLowerCase();
  if (['complete', 'completed', 'succeeded', 'success', 'done'].includes(s)) return 'done';
  if (['error', 'failed', 'failure', 'cancelled', 'canceled'].includes(s)) return 'failed';
  if (['queued', 'queue', 'pending', 'notstarted', 'not_started'].includes(s)) return 'queued';
  if (['running', 'inprogress', 'in_progress', 'executing'].includes(s)) return 'running';
  return s ? 'running' : 'queued';
}

/** Pick the finished clip from session output files, best first. */
export function pickVideoFile(files = []) {
  const mp4s = files
    .map((f) => ({
      name: f.fileName || f.file_name || f.name || '',
      url: f.url || f.downloadUrl || f.download_url || '',
    }))
    .filter((f) => f.url && /\.mp4($|\?)/i.test(f.name || f.url));
  const rank = (name) =>
    /_audio_/i.test(name) ? 0 : /fsr24fps/i.test(name) ? 1 : /test_clip/i.test(name) ? 2 : 3;
  mp4s.sort((a, b) => rank(a.name) - rank(b.name));
  return mp4s[0] ?? null;
}

async function kaggleRpc(service, payload, opts) {
  return kaggleFetch(`/kernels.KernelsApiService/${service}`, {
    ...opts,
    method: 'POST',
    body: payload,
  });
}

/**
 * Poll session status (+ output when done). RPC endpoints first (current
 * Kaggle), classic REST status as fallback. Returns
 * { status, videoUrl?, error?, version?, files? }.
 */
export async function getKaggleJobStatus(job, { env = process.env, fetchFn = fetch, pickFile = pickVideoFile, kind = 'mp4', urlKey = 'videoUrl', nameKey = 'videoFileName' } = {}) {
  const { userName, kernelSlug } = parseNotebookSlug(job.slug);
  let rawStatus = null;
  let failureMessage = '';
  let version = null;

  try {
    const data = await kaggleRpc(
      'GetKernelSessionStatus',
      { userName, kernelSlug },
      { env, fetchFn },
    );
    rawStatus = data?.status ?? data?.sessionStatus ?? data?.state ?? null;
    failureMessage = data?.failureMessage || data?.errorMessage || '';
    version = data?.versionNumber ?? data?.version ?? null;
  } catch (rpcErr) {
    if (rpcErr.status && ![404, 405, 501].includes(rpcErr.status)) throw rpcErr;
    const data = await kaggleFetch(
      `/kernels/status?userName=${encodeURIComponent(userName)}&kernelSlug=${encodeURIComponent(kernelSlug)}`,
      { env, fetchFn },
    );
    rawStatus = data?.status ?? null;
    failureMessage = data?.failureMessage || data?.errorMessage || '';
    version = data?.versionNumber ?? data?.version ?? null;
  }

  let status = normaliseKaggleStatus(rawStatus);
  // A completed OLD version must not be reported as this job finishing.
  if (status === 'done' && job.version != null && version != null && Number(version) < Number(job.version)) {
    status = 'running';
  }
  if (status === 'failed') {
    return {
      status,
      version,
      error: failureMessage || `Kaggle session for ${job.slug} ended in ERROR. Check the notebook log on Kaggle.`,
    };
  }
  if (status !== 'done') return { status, version };

  // Done: list session output for the finished mp4.
  let files = [];
  let log = '';
  try {
    const payload = { userName, kernelSlug };
    if (job.version != null) payload.versionLabel = `v${job.version}`;
    const data = await kaggleRpc('ListKernelSessionOutput', payload, { env, fetchFn });
    files = data?.files ?? [];
    log = data?.log ?? '';
  } catch (err) {
    return {
      status: 'failed',
      version,
      error: `Kaggle session completed but listing its output failed: ${err.message}`,
    };
  }
  const video = pickFile(files);
  if (!video) {
    const names = files.map((f) => f.fileName || f.file_name || f.name).filter(Boolean);
    return {
      status: 'failed',
      version,
      error:
        `Kaggle session completed but no .${kind} was in its output` +
        (names.length ? ` (files: ${names.slice(0, 20).join(', ')})` : '') +
        '. Check the notebook log on Kaggle.',
      ...(log ? { logTail: String(log).slice(-1000) } : {}),
    };
  }
  return { status: 'done', version, [urlKey]: video.url, [nameKey]: video.name };
}

export async function getGroloJobStatus(job, opts = {}) {
  return getKaggleJobStatus(job, opts);
}

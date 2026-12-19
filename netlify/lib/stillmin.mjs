// Grolo Stillmin image wiring: Z-Image-Turbo on Kaggle T4.
// Smoke-verified 2026-12-15 on private notebook
// idatacore/grolo-z-image-smoke v2: bf16 (fp16 = black NaN image),
// 832x480, gen 133s, total 423.8s, GPU peak 13.33GB. The composer
// builds a fresh notebook from the official Diffusers ZImagePipeline
// shape (Tongyi-MAI/Z-Image-Turbo, bf16, 9 steps = 8 DiT forwards,
// guidance 0) with the prompt as base64 JSON (never code injection),
// pushes a private GPU version, and polls for stillmin.png.
// No secrets enter the notebook. First composer submit is the live
// verification; failures surface exact Kaggle errors, never faked.
import {
  STILLMIN_NOTEBOOK, getKaggleJobStatus, pushKaggleNotebook,
} from './grolo.mjs';
import {
  GROLO_WATERMARK_METADATA, STILLMIN_WATERMARK_TEXT, stillminWatermarkPython,
} from './watermark.mjs';

export { STILLMIN_NOTEBOOK };

export function buildStillminNotebook({ prompt, width, height, seed, steps, jobId, watermark = true }) {
  const payload = Buffer.from(JSON.stringify({
    prompt, width, height, seed, steps, jobId, watermark: watermark !== false,
  }), 'utf8').toString('base64');
  const code = [
    '# Grolo Stillmin — injected by Axlion stillmin-submit. No secrets here.',
    'import base64, json, time',
    `_P = json.loads(base64.b64decode("${payload}").decode("utf-8"))`,
    'print("Stillmin job", _P["jobId"], _P["width"], "x", _P["height"], "seed", _P["seed"])',
    ...(watermark !== false ? stillminWatermarkPython() : []),
    't0 = time.time()',
    'try:',
    '    from diffusers import ZImagePipeline',
    'except Exception:',
    '    import subprocess, sys',
    '    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "git+https://github.com/huggingface/diffusers"])',
    '    from diffusers import ZImagePipeline',
    'import torch',
    'pipe = ZImagePipeline.from_pretrained("Tongyi-MAI/Z-Image-Turbo", torch_dtype=torch.bfloat16, low_cpu_mem_usage=False)',
    'try:',
    '    pipe.enable_model_cpu_offload()',
    'except Exception as e:',
    '    print("cpu_offload unavailable, moving to cuda:", e)',
    '    pipe.to("cuda")',
    'load_s = time.time() - t0',
    't1 = time.time()',
    'image = pipe(prompt=_P["prompt"], width=_P["width"], height=_P["height"],',
    '             num_inference_steps=_P["steps"], guidance_scale=0.0,',
    '             generator=torch.Generator("cuda").manual_seed(_P["seed"])).images[0]',
    ...(watermark !== false ? [
      '# Flagged like Grolo video (Settings toggle, default on): pill burned',
      '# in before save, plus PNG text chunks naming the generator.',
      'image = _grolo_watermark_image(image, "' + STILLMIN_WATERMARK_TEXT + '")',
      'from PIL.PngImagePlugin import PngInfo',
      '_pnginfo = PngInfo()',
      '_pnginfo.add_text("Software", "' + GROLO_WATERMARK_METADATA + '")',
      '_pnginfo.add_text("Comment", "' + GROLO_WATERMARK_METADATA + '")',
      '_pnginfo.add_text("grolo_watermark", "' + STILLMIN_WATERMARK_TEXT + '")',
      'image.save("/kaggle/working/stillmin.png", pnginfo=_pnginfo)',
    ] : [
      '# Grolo watermark turned off in Settings for this job.',
      'image.save("/kaggle/working/stillmin.png")',
    ]),
    'report = {"status": "success", "jobId": _P["jobId"], "load_s": load_s,',
    '          "gen_s": time.time() - t1, "size": [_P["width"], _P["height"]],',
    '          "total_s": time.time() - t0,',
    '          "watermark": ' + (watermark !== false ? '"' + STILLMIN_WATERMARK_TEXT + '"' : 'False') + '}',
    'open("/kaggle/working/stillmin-report.json", "w").write(json.dumps(report))',
    'print(json.dumps(report))',
  ].join('\n');
  return {
    cells: [{
      cell_type: 'code', execution_count: null,
      metadata: { axlion_stillmin: true }, outputs: [], source: code,
    }],
    metadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python' },
    },
    nbformat: 4, nbformat_minor: 5,
  };
}

export function encodeStillminJobId({ version = null, submittedAt = Date.now() } = {}) {
  const payload = Buffer.from(JSON.stringify({
    slug: STILLMIN_NOTEBOOK, version, submittedAt,
  }), 'utf8').toString('base64url');
  return `stillmin_${payload}`;
}

export function decodeStillminJobId(jobId) {
  if (typeof jobId !== 'string' || !jobId.startsWith('stillmin_')) {
    throw new Error(`Unknown Stillmin job ID: ${jobId}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(jobId.slice('stillmin_'.length), 'base64url').toString('utf8'));
  } catch {
    throw new Error(`Unknown Stillmin job ID: ${jobId}`);
  }
  if (!parsed || typeof parsed !== 'object' || parsed.slug !== STILLMIN_NOTEBOOK) {
    throw new Error(`Unknown Stillmin job ID: ${jobId}`);
  }
  return parsed;
}

export function pickImageFile(files = []) {
  const images = files
    .map((f) => ({
      name: f.fileName || f.file_name || f.name || '',
      url: f.url || f.downloadUrl || f.download_url || '',
    }))
    .filter((f) => f.url && /\.(png|jpg|jpeg|webp)($|\?)/i.test(f.name || f.url));
  images.sort((a, b) => (/stillmin\.png/i.test(a.name) ? 0 : 1)
    - (/stillmin\.png/i.test(b.name) ? 0 : 1));
  return images[0] ?? null;
}

export async function submitStillmin(value, { env = process.env, fetchFn = fetch } = {}) {
  const submittedAt = Date.now();
  const jobId = encodeStillminJobId({ submittedAt });
  const notebook = buildStillminNotebook({ ...value, jobId });
  const pushed = await pushKaggleNotebook(
    STILLMIN_NOTEBOOK, notebook, { title: 'grolo-z-image-smoke' }, { env, fetchFn },
  );
  const version = pushed.versionNumber ?? pushed.version ?? null;
  return {
    jobId: encodeStillminJobId({ version, submittedAt }),
    version,
    url: pushed.url || `https://www.kaggle.com/code/${STILLMIN_NOTEBOOK}`,
  };
}

export async function getStillminJobStatus(job, opts = {}) {
  return getKaggleJobStatus(job, {
    ...opts, pickFile: pickImageFile, kind: 'png',
    urlKey: 'imageUrl', nameKey: 'imageFileName',
  });
}

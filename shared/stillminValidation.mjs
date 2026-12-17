// Grolo Stillmin (image) request validation, shared client/server.
// Z-Image-Turbo on Kaggle T4, bf16 (fp16 produced a black NaN image
// in the smoke test), 832x480 default = Grolo video frame/keyframe.
export const STILLMIN_SIZES = [
  { id: '832x480', width: 832, height: 480 },
  { id: '1024x576', width: 1024, height: 576 },
  { id: '576x1024', width: 576, height: 1024 },
  { id: '1024x1024', width: 1024, height: 1024 },
];
export const STILLMIN_DEFAULT_SIZE = '832x480';
export const STILLMIN_MAX_PROMPT_CHARS = 1000;

export function validateStillminRequest(body = {}) {
  const prompt = String(body.prompt ?? '').trim();
  if (!prompt) return { error: 'Describe the image first — one sentence is enough to start.' };
  if (prompt.length > STILLMIN_MAX_PROMPT_CHARS) {
    return { error: `Stillmin prompts are limited to ${STILLMIN_MAX_PROMPT_CHARS} characters.` };
  }
  const size = STILLMIN_SIZES.find((s) => s.id === (body.size ?? STILLMIN_DEFAULT_SIZE));
  if (!size) {
    return { error: `Stillmin sizes are ${STILLMIN_SIZES.map((s) => s.id).join(' / ')}.` };
  }
  const seedRaw = body.seed === undefined || body.seed === '' ? 42 : Number(body.seed);
  if (!Number.isInteger(seedRaw) || seedRaw < 0 || seedRaw > 2_147_483_647) {
    return { error: 'Stillmin seed must be a whole number from 0 to 2147483647.' };
  }
  if (body.watermark !== undefined && typeof body.watermark !== 'boolean') {
    return { error: 'watermark must be true or false.' };
  }
  // Same Settings toggle as Grolo video, default ON.
  const watermark = body.watermark !== false;
  return { value: { prompt, size: size.id, width: size.width, height: size.height, seed: seedRaw, steps: 9, watermark } };
}

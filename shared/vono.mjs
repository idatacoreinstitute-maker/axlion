// Grolo Vono adapter registry — Afraz approved A/B 2026-12-21 23:55 EST.
// Vono is Axlion's OWN trained voice LoRA (CosyVoice2-0.5B base,
// LibriTTS-R CC-BY-4.0). It is never ElevenLabs; the external voice
// route stays separate and labelled external.
export const VONO_ADAPTER = {
  id: 'grolo-vono',
  label: 'Grolo Vono 0.2',
  version: '0.2',
  phase: 'Phase E',
  approvedAt: '2026-12-21T23:55:00-05:00',
  adapterFile: 'adapter-best.pt',
  adapterSha256: '8e127677ee9c0ebfa517ffc582bc27fa20bc1aedd94f2d4e6868f047359648ef',
  baseModel: 'CosyVoice2-0.5B',
  trainingData: 'LibriTTS-R CC-BY-4.0',
  steps: 8041,
  valBefore: 3.7405,
  valBest: 3.6981,
  samples: [
    { id: 'line1', label: 'Vono 0.2 sample 1', url: '/vono/vono-0-2-line1.b64.txt' },
    { id: 'line2', label: 'Vono 0.2 sample 2', url: '/vono/vono-0-2-line2.b64.txt' },
    { id: 'line3', label: 'Vono 0.2 sample 3', url: '/vono/vono-0-2-line3.b64.txt' },
  ],
  // GPU inference cannot run in Vercel serverless. Real synthesis
  // queues to a runner (Kaggle/Render/Lightning lane) that loads
  // CosyVoice2 + this adapter. Approval is required before any
  // GPU burn; without a runner the route is honestly unavailable
  // and NEVER falls back to ElevenLabs labelled as Vono.
  runnerEnv: ['VONO_RUNNER_URL', 'VONO_RUNNER_TOKEN'],
};

export function validateVonoRequest(body) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) return { error: 'text is required — what should Vono say?' };
  if (text.length > 1000) return { error: 'text is too long for one Vono line (max 1000 characters).' };
  // B plain is target; confident-instruct slurred and was rejected
  // 2026-12-22 — server refuses it so it cannot sneak back.
  if (body?.mode && body.mode !== 'plain') {
    return { error: 'Only plain mode is allowed for Vono (confident-instruct was rejected: slurred).' };
  }
  const voiceId = ['vono-0-2', 'afraz'].includes(body?.voiceId) ? body.voiceId : 'vono-0-2';
  return { value: { text, approved: body?.approved === true, voiceId, mode: 'plain' } };
}

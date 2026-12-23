// Vono runner queue. Serverless cannot load CosyVoice2 + LoRA, so
// synthesis queues to VONO_RUNNER_URL (Kaggle/Render/Lightning lane)
// with bearer VONO_RUNNER_TOKEN. No runner = honest unavailable.
// ElevenLabs is NEVER substituted and labelled Vono.
import { VONO_ADAPTER } from '../../shared/vono.mjs';

const clean = (v) => String(v ?? '').trim();

export function vonoStatus(env = process.env) {
  const runnerConfigured = Boolean(clean(env.VONO_RUNNER_URL) && clean(env.VONO_RUNNER_TOKEN));
  return {
    availability: runnerConfigured ? 'ready' : 'awaiting-runner',
    label: VONO_ADAPTER.label,
    version: VONO_ADAPTER.version,
    phase: VONO_ADAPTER.phase,
    approvedAt: VONO_ADAPTER.approvedAt,
    adapterSha256: VONO_ADAPTER.adapterSha256,
    baseModel: VONO_ADAPTER.baseModel,
    trainingData: VONO_ADAPTER.trainingData,
    steps: VONO_ADAPTER.steps,
    valBest: VONO_ADAPTER.valBest,
    samples: VONO_ADAPTER.samples,
    runnerConfigured,
    missingEnv: runnerConfigured ? [] : VONO_ADAPTER.runnerEnv.filter((n) => !clean(env[n])),
    note: runnerConfigured
      ? 'Vono 0.2 Phase E adapter approved; synthesis queues to the GPU runner after approval.'
      : 'Vono 0.2 Phase E adapter approved and registered, samples playable, but no GPU runner is connected yet — synthesis is unavailable, not faked. External voice remains separate and is not Vono.',
    afrazStep: runnerConfigured ? null
      : 'Afraz step: approve a GPU runner lane (Kaggle/Render/Lightning) loading CosyVoice2 + adapter-best.pt sha256 8e127677…, then paste VONO_RUNNER_URL + VONO_RUNNER_TOKEN in Vercel Production env and redeploy.',
  };
}

export async function submitVono(value, { env = process.env, fetchFn = fetch } = {}) {
  if (!value.approved) {
    const err = new Error('Approval required before Vono GPU burn: resend with approved:true after Afraz approves this line.');
    err.approvalRequired = true;
    throw err;
  }
  const url = clean(env.VONO_RUNNER_URL).replace(/\/$/, '');
  const token = clean(env.VONO_RUNNER_TOKEN);
  if (!url || !token) {
    const err = new Error(vonoStatus(env).note + ' ' + vonoStatus(env).afrazStep);
    err.missingSecret = !url ? 'VONO_RUNNER_URL' : 'VONO_RUNNER_TOKEN';
    throw err;
  }
  const res = await fetchFn(`${url}/vono/synthesize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      text: value.text,
      voiceId: value.voiceId || 'vono-0-2',
      mode: 'plain',
      adapter: {
        version: VONO_ADAPTER.version, phase: VONO_ADAPTER.phase,
        file: VONO_ADAPTER.adapterFile,
        sha256: value.voiceId === 'afraz'
          ? '13e2434271d2c9fd44d77d1e42eac4fdf6a14f8ed861101cc0133c157fd0d76e'
          : VONO_ADAPTER.adapterSha256,
        baseModel: VONO_ADAPTER.baseModel,
      },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Vono runner failed (${res.status}): ${data.error || 'unknown runner error'}`);
  return {
    status: data.status || 'queued',
    jobId: data.jobId || null,
    audioUrl: data.audioUrl || null,
    audioBase64: data.audioBase64 || null,
    contentType: data.contentType || 'audio/wav',
    label: VONO_ADAPTER.label,
    adapterSha256: VONO_ADAPTER.adapterSha256,
  };
}

// GET /.netlify/functions/status
// Names-only secret status: present/missing. Values are never returned.
// Behind the same security-code gate as chat/voice/Grolo (2026-12-14
// sweep): even yes/no secret presence is not public information. The
// frontend only fetches status after unlock and callFunction already
// sends the x-axlion-access-code header, so nothing changes for Afraz.
import { json, secretStatus, accessGate, GROQ_MODELS, GROLO_MAX_DURATION_SECONDS, CHAT_TEMPERATURE } from '../lib/shared.mjs';
import { configuredProviders, providerCatalog } from '../lib/providers.mjs';
import { brandedConfigStatus, configStatus } from '../lib/config.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed. Use GET.' });
  }
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  return json(200, {
    app: 'Axlion',
    chat: { temperature: CHAT_TEMPERATURE, style: 'obedient + creative' },
    secrets: secretStatus(),
    groqModels: GROQ_MODELS,
    aiProviders: configuredProviders(),
    aiProviderCatalog: providerCatalog(),
    // Names-only config everywhere: cluster/picker/settings read
    // this; missingEnv + afrazStep name exactly what Afraz must do.
    config: configStatus(),
    brandedModels: brandedConfigStatus(),
    grolo: {
      notebook: 'idatacore/grolov2-ipynb',
      maxDurationSeconds: GROLO_MAX_DURATION_SECONDS,
      // Wired: pull notebook, anchor-transform with GROLO_* params,
      // ElevenLabs character dialogue embedded as base64 MP3 (no key in
      // Kaggle), push private GPU version, poll session output.
      kaggleSubmissionWired: true,
      macherStrategy: {
        preview240: '416x240, first ~5s, 2 steps, grainy, silent — NOT final quality',
        approvalGate: 'refine is rejected server-side until previewApproved:true',
        refine: 'exact-settings re-generation 832x480 raw -> 720x480/24fps + post upscale; preview frames are not pixel input',
        qualityClaim: 'unproven until A/B vs direct exact final / quality-reference frame',
      },
      dialogueDelivery: 'elevenlabs-server-side-embedded-in-notebook',
      watermark: {
        text: 'Grolo', position: 'bottom-right',
        appliedTo: 'every MP4 output in notebook postprocess when enabled (Settings toggle, default on; fails closed)',
        optional: true, defaultOn: true,
        metadata: 'Generated with Grolo (Axlion)',
      },
    },
    stillmin: {
      notebook: 'idatacore/grolo-z-image-smoke',
      model: 'Z-Image-Turbo bf16 on Kaggle T4',
      composerWired: true,
      submitRoute: '/api/stillmin-submit',
      statusRoute: '/api/stillmin-status',
      watermark: {
        text: 'Grolo Stillmin', position: 'bottom-right',
        appliedTo: 'every image before save, plus PNG text chunks, when enabled (same Settings toggle, default on)',
        optional: true, defaultOn: true,
      },
    },
    vono: {
      availability: 'unavailable',
      model: 'Grolo Vono 0.1 own-voice LoRA (planned, open-license audio)',
      note: 'Vono is not trained or wired yet. ElevenLabs Daniel is the external voice route for spoken replies and Grolo character dialogue today; ElevenLabs is not Vono.',
      afrazStep: brandedConfigStatus().find((m) => m.id === 'grolo-vono')?.afrazStep,
    },
    externalVoice: {
      provider: 'ElevenLabs', voice: 'Daniel', model: 'eleven_turbo_v2_5',
      note: 'External voice route only — not Grolo Vono.',
    },
    sonaris: {
      availability: 'unavailable',
      note: 'Music generation is not wired: 855-track open-license manifest prep only, no audio downloaded, no model trained.',
      afrazStep: brandedConfigStatus().find((m) => m.id === 'sonaris')?.afrazStep,
    },
  });
}

// GET /.netlify/functions/status
// Names-only secret status: present/missing. Values are never returned.
// Behind the same security-code gate as chat/voice/Grolo (2026-12-14
// sweep): even yes/no secret presence is not public information. The
// frontend only fetches status after unlock and callFunction already
// sends the x-axlion-access-code header, so nothing changes for Afraz.
import { json, secretStatus, accessGate, GROQ_MODELS, GROLO_MAX_DURATION_SECONDS } from '../lib/shared.mjs';
import { configuredProviders } from '../lib/providers.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed. Use GET.' });
  }
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  return json(200, {
    app: 'Axlion',
    secrets: secretStatus(),
    groqModels: GROQ_MODELS,
    aiProviders: configuredProviders(),
    grolo: {
      notebook: 'idatacore/grolov2-ipynb',
      maxDurationSeconds: GROLO_MAX_DURATION_SECONDS,
      // Wired: pull notebook, anchor-transform with GROLO_* params,
      // ElevenLabs character dialogue embedded as base64 MP3 (no key in
      // Kaggle), push private GPU version, poll session output.
      kaggleSubmissionWired: true,
      dialogueDelivery: 'elevenlabs-server-side-embedded-in-notebook',
    },
  });
}

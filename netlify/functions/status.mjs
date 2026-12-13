// GET /.netlify/functions/status
// Names-only secret status: present/missing. Values are never returned.
import { json, secretStatus, GROQ_MODELS, GROLO_MAX_DURATION_SECONDS } from '../lib/shared.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed. Use GET.' });
  }
  return json(200, {
    app: 'Axlion',
    secrets: secretStatus(),
    groqModels: GROQ_MODELS,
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

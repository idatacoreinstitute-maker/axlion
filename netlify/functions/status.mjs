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
      // Honest: param injection into the Kaggle notebook is not wired yet.
      kaggleSubmissionWired: false,
    },
  });
}

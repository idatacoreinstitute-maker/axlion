// GET /.netlify/functions/grolo-status?jobId=...
// Polls a Grolo job. Since grolo-submit cannot yet create a real Kaggle job
// (parameter injection into idatacore/grolov2-ipynb is not wired — see
// grolo-submit.mjs), there are no real job IDs to poll. This returns an exact
// honest error rather than inventing a status. When submission is wired,
// this is where the Kaggle kernel status/output check goes; it must return
// queued/running/done (with the finished mp4 URL) or failed with the exact
// notebook error. Never hold this function open waiting for Kaggle.
import { json } from '../lib/shared.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed. Use GET.' });
  }
  const jobId = event.queryStringParameters?.jobId || '';
  if (!jobId) {
    return json(400, { error: 'jobId query parameter is required.' });
  }
  return json(501, {
    error:
      `No Grolo job "${jobId}" exists to poll: Kaggle submission from Axlion is not wired yet ` +
      `(parameter injection into idatacore/grolov2-ipynb has not been built or tested), ` +
      `so no real job IDs have been issued. Nothing was faked.`,
    notWired: 'kaggle-param-injection',
    jobId,
  });
}

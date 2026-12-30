// Semi-auto Flow lane (Afraz 2026-12-30, his tap per clip): Grolo
// prepares the prompt, Afraz approves the exact prompt + credit
// cost, then HE pastes + taps Generate in Flow himself. No bot
// reuse of his Google account, no credentials, no auto-generate.
export const FLOW_CLIP_CREDITS = 10; // per 8s 720p clip, last-known
export const FLOW_DAILY_CREDITS_LAST_KNOWN = 50;
export const FLOW_REFRESH_LAST_KNOWN = 'daily 11:57 AM (last-known — verify on the Flow panel)';
export const FLOW_SETTINGS = 'Video · 16:9 · 8s · 720p · x1';
export const FLOW_URL = 'https://flow.google.com/';

export function flowClipsPerDay(balance = FLOW_DAILY_CREDITS_LAST_KNOWN) {
  return Math.max(0, Math.floor(Number(balance) / FLOW_CLIP_CREDITS) || 0);
}
export function prepareFlowClip(prompt) {
  const clean = String(prompt ?? '').trim().slice(0, 2000);
  if (!clean) return { error: 'Describe the clip first — one sentence is enough to start.', status: 'Needs your input' };
  return { status: 'Waiting', stage: 'approval', prompt: clean,
    credits: FLOW_CLIP_CREDITS, seconds: 8, settings: FLOW_SETTINGS,
    costLabel: `${FLOW_CLIP_CREDITS} Flow credits`,
    note: `One 8s 720p clip costs ${FLOW_CLIP_CREDITS} credits. Balance refreshes ${FLOW_REFRESH_LAST_KNOWN}. Fictional prompts only. Nothing opens or spends without your tap.` };
}
/** Approval gate: checklist/open/copy state exists ONLY after tap. */
export function approveFlowClip(prepared, approved) {
  if (!prepared || prepared.stage !== 'approval') return { error: 'Prepare a Flow clip first.', status: 'Needs your input' };
  if (approved !== true) return { error: 'Nothing opened — Flow needs your approve tap per clip.', status: 'Waiting' };
  return { ...prepared, stage: 'generate', status: 'Working',
    checklist: [
      'Copy the prompt below.',
      'Open Flow and sign in yourself if it asks (Grolo never touches your account).',
      `Check settings: ${FLOW_SETTINGS}.`,
      'Paste the prompt and tap Generate yourself.',
      'Download the finished clip, then bring it back here.',
    ] };
}
export function flowImportReceipt({ prompt, fileName, fileSize, credits = FLOW_CLIP_CREDITS, watermark = true, date = new Date() } = {}) {
  const name = String(fileName ?? '');
  if (!/\.(mp4|mov|webm)$/i.test(name)) return { error: 'Bring back the downloaded video file (MP4/MOV/WebM).', status: 'Needs your input' };
  if (!(Number(fileSize) > 0)) return { error: 'That file looks empty — download the clip again.', status: 'Needs attention' };
  const when = date instanceof Date ? date : new Date(date);
  return { status: 'Done', prompt: String(prompt ?? '').trim(), credits,
    fileName: name, fileSize: Number(fileSize), watermark: watermark !== false,
    date: when.toISOString(),
    receipt: `Done — Grolo Cloud Flow lane receipt: "${String(prompt ?? '').trim().slice(0, 120)}" · ${credits} Flow credits · ${when.toISOString().slice(0, 10)} · file ${name}${watermark !== false ? ' · Grolo label over player per watermark toggle' : ' · watermark off'}.` };
}

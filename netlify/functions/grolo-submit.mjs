// POST /api/grolo-submit  (Netlify: /.netlify/functions/grolo-submit)
// Body: { prompt, durationSeconds, steps, dialogue }
//
// Grolo verified spec (v26): dense Wan2.1-T2V-14B, INT4/NF4, fp16, ~14GB,
// Kaggle T4 x2 queued job. 4 steps, guidance 1.0, stitched 81-frame
// segments, raw 832x480/16fps, finished 720x480/24fps. ~35 min GPU per
// segment; a 10s clip takes ~80 min. Not in-browser, not a trained LoRA.
// Clip limit: 20 seconds max for now (enforced here server-side too).
//
// Audio rules (hard): NO narrator — speech is the character in the scene,
// in character. NO Kokoro, no gTTS — ElevenLabs only (Daniel,
// eleven_turbo_v2_5), generated HERE server-side before submission and
// embedded as base64 MP3 in the notebook parameters cell, so no
// ElevenLabs key ever enters Kaggle/the notebook/the repo and no Kaggle
// Secret is needed. Animal sounds + ambience are the notebook's real
// open-license internet recordings with attribution recorded; never
// synthesized. Final mix in-notebook: mono AAC 24kHz, channels=1,
// ambience ducked under speech.
//
// Submission: pull idatacore/grolov2-ipynb, anchor-transform it with the
// job parameters (fails closed if the notebook drifted — nothing pushed),
// push a new private GPU version, return a real job ID immediately.
// A function is never held open waiting for Kaggle; client polls
// grolo-status every 60s.
import {
  json,
  parseBody,
  secretStatus,
  elevenLabsSpeech,
  ELEVENLABS_VOICE_ID,
  ELEVENLABS_MODEL_ID,
  GROLO_MAX_DURATION_SECONDS,
  GROLO_NOTEBOOK,
  accessGate,
} from '../lib/shared.mjs';
import {
  pullGroloNotebook,
  transformNotebook,
  pushGroloNotebook,
  encodeJobId,
  segmentsForDuration,
  MAX_DIALOGUE_AUDIO_BYTES,
} from '../lib/grolo.mjs';
import {
  validateGroloRequest, groloStagePlan,
  GROLO_MACHER_PREVIEW_240, GROLO_MACHER_REFINE,
} from '../../shared/groloValidation.mjs';
import { macherLanePlan } from '../../shared/macherLanes.mjs';


export async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed. Use POST.' });
  }
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Request body must be valid JSON.' });

  const checked = validateGroloRequest(body);
  if (checked.error) return json(400, { error: checked.error });
  const { prompt, durationSeconds, steps, dialogue, watermark, preview240, stage } = checked.value;
  const isPreview = stage === 'preview240';
  // Preview is silent by design: no ElevenLabs spend until approval.
  const stageDialogue = isPreview ? '' : dialogue;
  const stageSteps = isPreview ? GROLO_MACHER_PREVIEW_240.steps : steps;
  const stageDuration = isPreview ? 5 : durationSeconds;
  // validateGroloRequest already cleaned speaker labels/stage directions
  // out of dialogue, so TTS and GROLO_DIALOGUE carry only spoken lines.
  // Dialogue that was only labels/animal sounds cleans to '' = no TTS.
  const rawDialogue = typeof body.dialogue === 'string' ? body.dialogue.trim() : '';
  const dialogueCleanedToEmpty = Boolean(rawDialogue) && !dialogue;
  const dialogueLabelsRemoved = Boolean(rawDialogue) && rawDialogue !== dialogue;

  const secrets = secretStatus();
  if (!secrets.kaggleReady) {
    return json(503, {
      error:
        'Missing server secret: KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY). ' +
        "Add it in the host's environment variables (Vercel Project settings or Netlify " +
        'Site settings), then redeploy. No Grolo job was submitted.',
      missingSecret: 'KAGGLE_API_TOKEN',
    });
  }
  if (stageDialogue && !secrets.ELEVENLABS_API_KEY) {
    return json(503, {
      error:
        'Missing server secret: ELEVENLABS_API_KEY. Character dialogue needs ElevenLabs ' +
        "(Daniel, eleven_turbo_v2_5). Add ELEVENLABS_API_KEY in the host's environment " +
        'variables, then redeploy. No Grolo job was submitted.',
      missingSecret: 'ELEVENLABS_API_KEY',
    });
  }

  const submittedAt = Date.now();
  const params = {
    GROLO_PROMPT: prompt,
    GROLO_DURATION_SECONDS: stageDuration,
    GROLO_MAX_DURATION_SECONDS: GROLO_MAX_DURATION_SECONDS,
    GROLO_STEPS: stageSteps,
    GROLO_DIALOGUE: stageDialogue,
    GROLO_JOB_ID: encodeJobId({ submittedAt, stage }),
    GROLO_WATERMARK: watermark,
    GROLO_STAGE: stage,
    GROLO_PREVIEW_240: preview240,
  };

  try {
    // 1) Pull + dry-transform FIRST, so a drifted notebook fails before
    //    any ElevenLabs credits are spent.
    const { notebook, metadata } = await pullGroloNotebook();
    transformNotebook(notebook, params, '');

    // 2) Character dialogue via ElevenLabs, server-side. The character
    //    speaks in character — this is never narration.
    let dialogueAudioBase64 = '';
    let dialogueAudioBytes = 0;
    if (stageDialogue) {
      const audio = await elevenLabsSpeech(stageDialogue);
      dialogueAudioBase64 = audio.base64;
      dialogueAudioBytes = Buffer.from(audio.base64, 'base64').length;
      if (dialogueAudioBytes > MAX_DIALOGUE_AUDIO_BYTES) {
        return json(502, {
          error:
            `ElevenLabs dialogue audio is ${dialogueAudioBytes} bytes, over the ` +
            `${MAX_DIALOGUE_AUDIO_BYTES}-byte notebook embedding limit. ` +
            'Shorten the dialogue and retry. No Grolo job was submitted.',
        });
      }
    }

    // 3) Final transform (with audio) + push a new private GPU version.
    const wired = transformNotebook(notebook, params, dialogueAudioBase64);
    const pushed = await pushGroloNotebook(wired, metadata);
    const version = pushed.versionNumber ?? pushed.version ?? null;
    const jobId = encodeJobId({ version, submittedAt, stage });

    return json(202, {
      jobId,
      status: 'queued',
      notebook: GROLO_NOTEBOOK,
      version,
      url: pushed.url || `https://www.kaggle.com/code/${GROLO_NOTEBOOK}`,
      durationSeconds,
      stage,
      stageLabel: isPreview
        ? GROLO_MACHER_PREVIEW_240.label
        : stage === 'refine' ? GROLO_MACHER_REFINE.label : 'Direct exact final (no 240p preview)',
      approvalRequired: isPreview,
      nextStage: isPreview ? 'refine (only after your approval)' : null,
      preview240: preview240 ? { ...GROLO_MACHER_PREVIEW_240 } : false,
      refine: preview240 ? { ...GROLO_MACHER_REFINE } : null,
      stagePlan: groloStagePlan({ preview240, durationSeconds, steps }),
      // Triple-arch plan: CPU generation-adjacent, GPU diffusion, TPU
      // blocked/unproven. Honest limits ride along in the plan itself.
      lanePlan: macherLanePlan({ durationSeconds: stageDuration, watermark, dialogue: stageDialogue }),
      watermark,
      segments: isPreview ? 1 : segmentsForDuration(durationSeconds),
      dialogueAudio: stageDialogue
        ? {
            generated: true,
            provider: 'ElevenLabs',
            voiceId: ELEVENLABS_VOICE_ID,
            model: ELEVENLABS_MODEL_ID,
            bytes: dialogueAudioBytes,
            delivered: 'embedded-base64-in-notebook-parameters-cell',
            ...(dialogueLabelsRemoved ? { speakerLabelsRemoved: true } : {}),
          }
        : {
            generated: false,
            ...(dialogueCleanedToEmpty
              ? {
                  note:
                    'Dialogue contained only speaker labels, animal sounds, or stage ' +
                    'directions, so no ElevenLabs speech was generated; this clip is ' +
                    'real animal/ambience audio only.',
                }
              : {}),
          },
      note: isPreview
        ? 'Macher 240p grainy preview only: 416x240, first ~5s, 2 steps, silent, NOT final quality. ' +
          'Poll grolo-status, judge it, then approve before upscale + refine burns more GPU.'
        : 'Grolo is slow: ~35 min GPU per 81-frame segment. Poll grolo-status; ' +
          'the finished clip is mono AAC 24kHz with real animal/ambience audio. ' +
          (stage === 'refine'
            ? 'Refine re-generates at exact final settings; preview frames were not pixel input. ' +
              'Quality vs direct exact final is unproven until A/B.'
            : ''),
    });
  } catch (err) {
    return json(err.missingSecret ? 503 : 502, {
      error: err.message,
      ...(err.missingSecret ? { missingSecret: err.missingSecret } : {}),
    });
  }
}

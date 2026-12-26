// Grolo long-form director foundations (Afraz, 2026-12-24 spec:
// ~/workspace/grolo-v2/long-form-director-spec.md).
//
// Length is unlimited if Grolo has a brain that summarizes what was
// made and reminds the video engine what comes next. The engine is
// the camera (Grolo Cloud, 4-12s/clip, 720p); the director is Kobi.
// Neither works alone for long-form.
//
// Roles (branded names only — underlying provider names never appear
// in this shared module or any string it produces):
//   Director brain: Kobi — story bible, scene plan, continuity ledger.
//   Camera: Grolo Cloud $0 trial lane (hard-stops, never bills, when
//     the trial ends; no paid fallback on that lane).
//   Stills/refs: Stillmin — character sheets, location plates,
//     max 5 reference images per clip.
//   Voice: Vono — dialogue lines, consent-only voices.
//   Alt engine: Grolo Macher, explicit tap only, never silent fallback.
//
// FOUNDATIONS ONLY: this module is pure logic. It generates nothing,
// calls no network, spends nothing, and burns no GPU. It plans clips,
// builds per-clip prompts from the continuity ledger, does the batch
// estimate / daily-cap math, flags drift, and checkpoints so a job
// resumes from the last good clip instead of restarting from zero.
// Real generation stays gated behind the spec's gates (key pasted by
// its owner, one real clip proven on screen) and coordinator wiring.
import { cleanGroloDialogue, GROLO_MAX_PROMPT_CHARS } from './groloValidation.mjs';

export const GROLO_DIRECTOR_LABEL = 'Grolo Director';
export const DIRECTOR_ROLES = Object.freeze({
  director: 'Kobi',
  camera: 'Grolo Cloud',
  stills: 'Stillmin',
  voice: 'Vono',
  altEngine: 'Grolo Macher',
});
export const GROLO_CLIP_MIN_SECONDS = 4;
export const GROLO_CLIP_MAX_SECONDS = 12;
export const GROLO_MAX_REFS_PER_CLIP = 5;
export const GROLO_DIRECTOR_DEFAULT_DAILY_CAP = 20;
// List price of the Grolo Cloud trial lane, for hard-stop math only:
// 600s (10 min) x $0.025 = $15.00 at list, $0 on trial. If the trial
// ends the batch stops — this number is shown, never charged.
export const GROLO_CLOUD_LIST_USD_PER_SECOND = 0.025;
export const GROLO_DIRECTOR_CHECKPOINT_VERSION = 1;
export const FICTIONAL_ONLY_NOTE =
  'Fictional characters and stories only. Do not use real people, ' +
  'private photos, or private prompts you would not want in a story.';
export const DRIFT_KINDS = Object.freeze(['face', 'clothes', 'room', 'prop', 'voice', 'other']);
export const CLIP_MODES = Object.freeze(['keyframe', 'reference', 'text']);
export const CLIP_STATUSES = Object.freeze(['planned', 'queued', 'working', 'done', 'drifted', 'cut', 'failed']);

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const strList = (v) => {
  if (typeof v === 'string') return v.trim() ? [v.trim()] : [];
  if (!Array.isArray(v)) return [];
  return v.map((x) => str(x)).filter(Boolean);
};
const round2 = (n) => Math.round(n * 100) / 100;
const isoNow = (now) => {
  if (typeof now === 'string' && now) return now;
  if (Number.isFinite(now)) return new Date(now).toISOString();
  return new Date().toISOString();
};
const clone = (v) => JSON.parse(JSON.stringify(v));

function normalizeProps(props) {
  if (!Array.isArray(props)) return [];
  return props
    .map((p) => (typeof p === 'string'
      ? { name: p.trim(), heldBy: '' }
      : { name: str(p?.name), heldBy: str(p?.heldBy) }))
    .filter((p) => p.name);
}
function normalizeWorld(world = {}) {
  const w = isObj(world) ? world : {};
  return {
    location: str(w.location),
    timeOfDay: str(w.timeOfDay),
    props: normalizeProps(w.props),
    injuries: strList(w.injuries),
    mood: str(w.mood),
  };
}
function slugId(name, fallback) {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}

/**
 * Create the continuity ledger — the director brain's memory.
 * Input: { id?, title?, bible:{premise,tone?,ending?,neverChange?},
 *          characters?:[{id?,name,face?,hair?,clothes?,voice?,
 *                        referenceImageIds? (Stillmin, max 5)}],
 *          world?, openThreads?, now? }
 * Returns the ledger, or { error }.
 */
export function createContinuityLedger(input = {}) {
  const inputObj = isObj(input) ? input : {};
  const bibleIn = isObj(inputObj.bible) ? inputObj.bible : {};
  const premise = str(bibleIn.premise ?? inputObj.premise);
  if (!premise) return { error: 'The story bible needs a premise first — one sentence is enough.' };
  const charactersIn = Array.isArray(inputObj.characters) ? inputObj.characters : [];
  const characters = [];
  const seenIds = new Set();
  for (let i = 0; i < charactersIn.length; i += 1) {
    const c = isObj(charactersIn[i]) ? charactersIn[i] : {};
    const name = str(c.name);
    if (!name) return { error: `Character ${i + 1} needs a name.` };
    const refs = strList(c.referenceImageIds);
    if (refs.length > GROLO_MAX_REFS_PER_CLIP) {
      return { error: `${name} has ${refs.length} Stillmin reference images; Grolo uses at most ${GROLO_MAX_REFS_PER_CLIP} per clip. Pick the best ${GROLO_MAX_REFS_PER_CLIP}.` };
    }
    let id = str(c.id) || slugId(name, `character-${i + 1}`);
    if (str(c.id) && seenIds.has(id)) return { error: `Two characters share the id "${id}". Give each character a unique id.` };
    while (seenIds.has(id)) id = `${id}-2`;
    seenIds.add(id);
    characters.push({
      id, name,
      face: str(c.face), hair: str(c.hair), clothes: str(c.clothes),
      voice: str(c.voice), // Vono voice name/id, consent-only voices
      referenceImageIds: refs,
    });
  }
  const at = isoNow(inputObj.now);
  return {
    version: GROLO_DIRECTOR_CHECKPOINT_VERSION,
    id: str(inputObj.id) || 'grolo-story',
    title: str(inputObj.title) || 'Untitled Grolo story',
    bible: {
      premise,
      tone: str(bibleIn.tone),
      ending: str(bibleIn.ending),
      neverChange: strList(bibleIn.neverChange),
    },
    characters,
    world: normalizeWorld(inputObj.world),
    timeline: [],
    openThreads: strList(inputObj.openThreads),
    lastFrame: null, // { clipIndex, frameId, scene } of last GOOD clip
    clips: [],
    fictionalOnlyNote: FICTIONAL_ONLY_NOTE,
    createdAt: at,
    updatedAt: at,
  };
}

/**
 * Split a target length (or a list of scenes) into <=12s clips.
 * Durations distribute evenly so no stub clip under the 4s floor:
 * 600s -> 50 x 12s, 25s -> 9+8+8, 13s -> 7+6.
 * Input: { targetSeconds } or
 *        { scenes:[{title?,summary?,targetSeconds,characterLocked?,
 *                   referenceImageIds?}], clipSeconds? (<=12) }
 * First clip of a scene is a hard cut ('text', or 'reference' when
 * character-locked / refs given); continuations are 'keyframe'
 * (last frame of clip N seeds clip N+1).
 * Returns { targetSeconds, clipCount, clips:[...] } or { error }.
 */
export function planDirectorClips(input = {}) {
  const inputObj = isObj(input) ? input : {};
  const clipSeconds = Number(inputObj.clipSeconds ?? GROLO_CLIP_MAX_SECONDS);
  if (!Number.isFinite(clipSeconds) || clipSeconds < GROLO_CLIP_MIN_SECONDS || clipSeconds > GROLO_CLIP_MAX_SECONDS) {
    return { error: `Grolo Cloud clips are ${GROLO_CLIP_MIN_SECONDS}-${GROLO_CLIP_MAX_SECONDS}s each; clipSeconds must be in that range.` };
  }
  const split = (targetSeconds) => {
    const total = Math.round(Number(targetSeconds));
    if (!Number.isFinite(total) || total < GROLO_CLIP_MIN_SECONDS) {
      return { error: `A Grolo clip is at least ${GROLO_CLIP_MIN_SECONDS}s; targetSeconds must be ${GROLO_CLIP_MIN_SECONDS} or more.` };
    }
    const count = Math.ceil(total / clipSeconds);
    const base = Math.floor(total / count);
    const remainder = total - base * count;
    return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
  };

  const scenesIn = Array.isArray(inputObj.scenes) && inputObj.scenes.length
    ? inputObj.scenes
    : [{ targetSeconds: inputObj.targetSeconds, title: str(inputObj.title), summary: str(inputObj.summary) }];
  const clips = [];
  const scenes = [];
  let startSecond = 0;
  for (let s = 0; s < scenesIn.length; s += 1) {
    const sceneIn = isObj(scenesIn[s]) ? scenesIn[s] : {};
    const durations = split(sceneIn.targetSeconds);
    if (durations.error) return durations;
    const refs = strList(sceneIn.referenceImageIds).slice(0, GROLO_MAX_REFS_PER_CLIP);
    const firstMode = sceneIn.characterLocked === true || refs.length ? 'reference' : 'text';
    const sceneClips = durations.map((durationSeconds, i) => {
      const clip = {
        index: clips.length + i,
        scene: s + 1,
        durationSeconds,
        startSecond: startSecond + durations.slice(0, i).reduce((a, b) => a + b, 0),
        mode: i === 0 ? firstMode : 'keyframe',
        status: 'planned',
        ...(i === 0 && refs.length ? { referenceImageIds: refs } : {}),
      };
      clip.endSecond = clip.startSecond + durationSeconds;
      return clip;
    });
    clips.push(...sceneClips);
    startSecond += durations.reduce((a, b) => a + b, 0);
    scenes.push({
      scene: s + 1,
      title: str(sceneIn.title),
      summary: str(sceneIn.summary),
      targetSeconds: durations.reduce((a, b) => a + b, 0),
      clipIndexes: sceneClips.map((c) => c.index),
    });
  }
  return { targetSeconds: startSecond, clipCount: clips.length, clipSeconds, scenes, clips };
}

/**
 * Daily-cap check. Default cap is 20 clips/day; a long-form job must
 * raise it EXPLICITLY per job — passing a bigger number without
 * explicitRaise:true never counts as a raise.
 * Input: { plannedClips, usedToday?, dailyCap?, raisedCap?,
 *          explicitRaise? }
 */
export function checkDailyCap(input = {}) {
  const inputObj = isObj(input) ? input : {};
  const plannedClips = Number(inputObj.plannedClips);
  const usedToday = Number(inputObj.usedToday ?? 0);
  const dailyCap = Number(inputObj.dailyCap ?? GROLO_DIRECTOR_DEFAULT_DAILY_CAP);
  if (!Number.isInteger(plannedClips) || plannedClips < 0) return { error: 'plannedClips must be a whole number of clips (0 or more).' };
  if (!Number.isInteger(usedToday) || usedToday < 0) return { error: 'usedToday must be a whole number of clips (0 or more).' };
  if (!Number.isInteger(dailyCap) || dailyCap < 0) return { error: 'dailyCap must be a whole number of clips (0 or more).' };
  const raisedCap = inputObj.raisedCap === undefined || inputObj.raisedCap === null ? null : Number(inputObj.raisedCap);
  if (raisedCap !== null && (!Number.isInteger(raisedCap) || raisedCap < 0)) {
    return { error: 'raisedCap must be a whole number of clips (0 or more).' };
  }
  const explicitRaise = inputObj.explicitRaise === true;
  if (explicitRaise && (raisedCap === null || raisedCap <= dailyCap)) {
    return { error: `An explicit raise must set raisedCap above the default cap of ${dailyCap} clips/day.` };
  }
  const effectiveCap = explicitRaise ? raisedCap : dailyCap;
  const remainingToday = Math.max(0, effectiveCap - usedToday);
  const ok = plannedClips <= remainingToday;
  const needsExplicitRaise = !ok && !explicitRaise && plannedClips + usedToday > dailyCap;
  return {
    ok,
    plannedClips,
    usedToday,
    defaultCap: dailyCap,
    effectiveCap,
    explicitlyRaised: explicitRaise,
    remainingToday,
    remainingAfter: ok ? remainingToday - plannedClips : 0,
    overBy: ok ? 0 : plannedClips - remainingToday,
    needsExplicitRaise,
    ...(ok ? {} : {
      error: needsExplicitRaise
        ? `This batch needs ${plannedClips} clips but the daily cap is ${dailyCap} (${usedToday} already used today). Raise the cap explicitly for this long-form job first — it never raises itself. Nothing was submitted or charged.`
        : `This batch needs ${plannedClips} clips but only ${remainingToday} are left under today's cap of ${effectiveCap}. Nothing was submitted or charged.`,
    }),
  };
}

/**
 * Batch estimate: $0 on the Grolo Cloud trial lane vs list-price
 * hard-stop math. The confirm label encodes clip count + seconds so
 * confirming a small batch can never authorize a bigger one.
 * Input: { clips } | { targetSeconds } | { clipCount, secondsPerClip }
 *        plus { trialActive? (default true), usedToday?, dailyCap?,
 *               raisedCap?, explicitRaise? }
 * When trialActive is false the estimate is a hard stop: list price
 * is shown, nothing is confirmable, nothing is ever billed.
 */
export function estimateDirectorBatch(input = {}) {
  const inputObj = isObj(input) ? input : {};
  let durations;
  if (Array.isArray(inputObj.clips) && inputObj.clips.length) {
    durations = inputObj.clips.map((c) => Number(isObj(c) ? c.durationSeconds : c));
  } else if (inputObj.targetSeconds !== undefined) {
    const plan = planDirectorClips({ targetSeconds: inputObj.targetSeconds, clipSeconds: inputObj.clipSeconds });
    if (plan.error) return plan;
    durations = plan.clips.map((c) => c.durationSeconds);
  } else if (inputObj.clipCount !== undefined) {
    const count = Number(inputObj.clipCount);
    const per = Number(inputObj.secondsPerClip ?? GROLO_CLIP_MAX_SECONDS);
    if (!Number.isInteger(count) || count < 1) return { error: 'clipCount must be a whole number of clips (1 or more).' };
    durations = Array.from({ length: count }, () => per);
  } else {
    return { error: 'Give the batch as clips, targetSeconds, or clipCount so the estimate is exact.' };
  }
  const bad = durations.find((d) => !Number.isFinite(d) || d < GROLO_CLIP_MIN_SECONDS || d > GROLO_CLIP_MAX_SECONDS);
  if (bad !== undefined) {
    return { error: `Every Grolo Cloud clip must be ${GROLO_CLIP_MIN_SECONDS}-${GROLO_CLIP_MAX_SECONDS}s; got a ${bad}s clip. Split it with planDirectorClips first.` };
  }
  const clipCount = durations.length;
  const totalSeconds = durations.reduce((a, b) => a + b, 0);
  const listUsd = round2(totalSeconds * GROLO_CLOUD_LIST_USD_PER_SECOND);
  const trialActive = inputObj.trialActive !== false;
  const cap = checkDailyCap({
    plannedClips: clipCount,
    usedToday: inputObj.usedToday,
    dailyCap: inputObj.dailyCap,
    raisedCap: inputObj.raisedCap,
    explicitRaise: inputObj.explicitRaise,
  });
  if (cap.error && cap.ok === undefined) return cap;
  const base = {
    clipCount,
    totalSeconds,
    durations,
    trialActive,
    listUsdPerSecond: GROLO_CLOUD_LIST_USD_PER_SECOND,
    listUsd,
    listLabel: `$${listUsd.toFixed(2)} at list price`,
    cap,
    capBlocked: !cap.ok,
    fictionalOnlyNote: FICTIONAL_ONLY_NOTE,
  };
  if (!trialActive) {
    return {
      ...base,
      hardStop: true,
      usd: 0,
      label: null,
      error: `The Grolo Cloud $0 trial has ended, so this batch stopped instead of billing. At list price ${clipCount} clips (${totalSeconds}s) would be $${listUsd.toFixed(2)} — nothing was submitted or charged, and there is no paid fallback on this lane. Next: use the Grolo Macher free GPU lane (explicit tap), or wait for a new free lane.`,
    };
  }
  return {
    ...base,
    hardStop: false,
    usd: 0,
    label: `$0 (limited-time free trial) — ${clipCount} clips, ${totalSeconds}s total`,
    note: `Grolo Cloud trial lane: $0 for this batch. At list price it would be $${listUsd.toFixed(2)}; if the trial ends mid-job the batch hard-stops instead of billing. Queue time is unknown until the first real batch (rate limits are unpublished).`,
  };
}

/**
 * Spend-safety confirm check, same pattern as single clips:
 * confirmSpend:true plus the EXACT estimate label, or nothing runs.
 * A hard-stopped or cap-blocked estimate is never confirmable.
 */
export function validateDirectorBatchConfirm(estimate, confirmation = {}) {
  if (!isObj(estimate) || estimate.error && !estimate.hardStop) {
    return { error: estimate?.error || 'Get an exact batch estimate first, then confirm it.' };
  }
  if (estimate.hardStop) return { error: estimate.error, hardStop: true };
  if (estimate.capBlocked) return { error: estimate.cap.error, capBlocked: true, needsExplicitRaise: estimate.cap.needsExplicitRaise };
  const c = isObj(confirmation) ? confirmation : {};
  if (c.confirmSpend !== true || c.confirmedLabel !== estimate.label) {
    return {
      error: `Confirm the exact batch cost first: ${estimate.clipCount} clips (${estimate.totalSeconds}s) cost ${estimate.label}. Nothing was submitted or charged.`,
      needsConfirmation: true,
      estimate,
    };
  }
  return { ok: true, estimate };
}

function characterLockLine(c) {
  const bits = [c.face, c.hair, c.clothes].filter(Boolean).join(', ');
  return bits ? `${c.name} (${bits})` : c.name;
}

/**
 * Build one clip's prompt from the ledger:
 * "Previously… Now… Camera… Dialogue…" plus character/world locks.
 * Input: { ledger, clip:{index,scene,durationSeconds,mode?,
 *          characterIds?,referenceImageIds?}, action (required),
 *          camera?, dialogue?, previously? }
 * Mode: explicit clip.mode wins; else keyframe when the ledger's last
 * good frame is in the same scene, reference when Stillmin refs
 * exist, else text (hard cut / new scene).
 * Returns { prompt, mode, firstFrameId, referenceImageIds (<=5),
 *           refsTruncated, dialogue, sections, fictionalOnlyNote }
 * or { error }.
 */
export function buildClipPrompt(input = {}) {
  const inputObj = isObj(input) ? input : {};
  const ledger = inputObj.ledger;
  if (!isObj(ledger) || !isObj(ledger.bible)) return { error: 'Build the prompt from a continuity ledger (createContinuityLedger first).' };
  const clip = isObj(inputObj.clip) ? inputObj.clip : {};
  const action = str(inputObj.action ?? clip.action ?? clip.summary);
  if (!action) return { error: 'Say what happens in this clip (action) — the director writes the prompt from the ledger plus this beat.' };
  const durationSeconds = Number(clip.durationSeconds ?? GROLO_CLIP_MAX_SECONDS);
  if (!Number.isFinite(durationSeconds) || durationSeconds < GROLO_CLIP_MIN_SECONDS || durationSeconds > GROLO_CLIP_MAX_SECONDS) {
    return { error: `Grolo Cloud clips are ${GROLO_CLIP_MIN_SECONDS}-${GROLO_CLIP_MAX_SECONDS}s each; got ${clip.durationSeconds}s.` };
  }
  const scene = Number.isInteger(clip.scene) ? clip.scene : (ledger.timeline.at(-1)?.scene ?? 1);
  const characters = Array.isArray(ledger.characters) ? ledger.characters : [];
  const wantedIds = strList(clip.characterIds);
  const cast = wantedIds.length ? characters.filter((c) => wantedIds.includes(c.id)) : characters;
  if (wantedIds.length && cast.length !== wantedIds.length) {
    const missing = wantedIds.filter((id) => !characters.some((c) => c.id === id));
    return { error: `Unknown character id(s) in the ledger: ${missing.join(', ')}.` };
  }
  const allRefs = [...new Set([
    ...strList(clip.referenceImageIds),
    ...cast.flatMap((c) => strList(c.referenceImageIds)),
  ])];
  const referenceImageIds = allRefs.slice(0, GROLO_MAX_REFS_PER_CLIP);
  const refsTruncated = allRefs.length - referenceImageIds.length;

  const lastFrame = isObj(ledger.lastFrame) ? ledger.lastFrame : null;
  const continuesScene = Boolean(lastFrame?.frameId) && lastFrame.scene === scene;
  let mode = str(clip.mode);
  if (mode && !CLIP_MODES.includes(mode)) return { error: `mode must be one of: ${CLIP_MODES.join(', ')}.` };
  if (!mode) mode = continuesScene ? 'keyframe' : referenceImageIds.length ? 'reference' : 'text';
  if (mode === 'keyframe' && !lastFrame?.frameId) {
    return { error: 'Keyframe mode needs the last good frame from the ledger; this story has none yet. Use text or reference mode for the opening clip.' };
  }

  const timeline = Array.isArray(ledger.timeline) ? ledger.timeline : [];
  let previously = str(inputObj.previously);
  if (!previously) {
    previously = timeline.length
      ? timeline.slice(-2).map((t) => t.summary).filter(Boolean).join(' ')
      : `Opening of the story. ${ledger.bible.premise}`;
  }
  if (previously.length > 300) previously = `${previously.slice(0, 297).trimEnd()}…`;

  const world = normalizeWorld(ledger.world);
  const worldBits = [
    world.location && `Location: ${world.location}.`,
    world.timeOfDay && `Time: ${world.timeOfDay}.`,
    world.mood && `Mood: ${world.mood}.`,
    world.props.length && `Props: ${world.props.map((p) => (p.heldBy ? `${p.name} (held by ${p.heldBy})` : p.name)).join('; ')}.`,
    world.injuries.length && `Injuries that must stay visible: ${world.injuries.join('; ')}.`,
  ].filter(Boolean).join(' ');
  const castLine = cast.length
    ? `Characters, exactly as locked: ${cast.map(characterLockLine).join('; ')}.`
    : '';
  const neverChange = strList(ledger.bible.neverChange);
  const now = [action, worldBits, castLine,
    neverChange.length && `Never change: ${neverChange.join('; ')}.`,
    ledger.bible.tone && `Tone: ${ledger.bible.tone}.`,
  ].filter(Boolean).join(' ');
  const camera = str(inputObj.camera ?? clip.camera)
    || (mode === 'keyframe'
      ? 'Continue seamlessly from the first frame; steady cinematic camera, keep faces, hair and clothes identical.'
      : 'Steady cinematic camera; keep faces, hair and clothes identical to the character locks.');
  const rawDialogue = str(inputObj.dialogue ?? clip.dialogue);
  const dialogue = rawDialogue ? cleanGroloDialogue(rawDialogue) : '';
  const dialogueLine = dialogue
    ? `Dialogue (Vono character voice, synchronized, no narrator): "${dialogue}"`
    : 'No spoken dialogue; natural scene sounds only, no narrator.';

  const prompt = [
    `Previously: ${previously}`,
    `Now: ${now}`,
    `Camera: ${camera}`,
    dialogueLine,
    FICTIONAL_ONLY_NOTE,
  ].join('\n');
  if (prompt.length > GROLO_MAX_PROMPT_CHARS) {
    return { error: `This clip prompt is ${prompt.length} characters, over the ${GROLO_MAX_PROMPT_CHARS}-character Grolo limit. Shorten the action, camera note, or character locks.` };
  }
  return {
    prompt,
    mode,
    scene,
    durationSeconds,
    firstFrameId: mode === 'keyframe' ? lastFrame.frameId : null,
    referenceImageIds,
    refsTruncated,
    dialogue,
    sections: { previously, now, camera, dialogue: dialogueLine },
    fictionalOnlyNote: FICTIONAL_ONLY_NOTE,
  };
}

function normalizeDrift(drift) {
  if (!Array.isArray(drift)) return [];
  return drift
    .map((d) => (typeof d === 'string'
      ? { kind: DRIFT_KINDS.includes(d) ? d : 'other', note: d }
      : { kind: DRIFT_KINDS.includes(d?.kind) ? d.kind : 'other', note: str(d?.note) }))
    .filter((d) => d.note || d.kind !== 'other');
}
function upsertClip(ledger, clip) {
  const i = ledger.clips.findIndex((c) => c.index === clip.index);
  if (i >= 0) ledger.clips[i] = clip;
  else ledger.clips.push(clip);
  ledger.clips.sort((a, b) => a.index - b.index);
}

/**
 * Record a finished (mocked or real) clip result into the ledger.
 * Immutable: returns a NEW ledger; the input is never mutated.
 * Input result: { clipIndex, scene?, durationSeconds?, mode?,
 *   summary (required when done), lastFrameId?, status? ('done'|
 *   'failed'), drift?:[{kind,note}] or ['face',...],
 *   world?:{location?,timeOfDay?,mood?,props?,injuries?},
 *   characterUpdates?:[{id,face?,hair?,clothes?,voice?}],
 *   openThreadsAdd?, openThreadsResolve?, now? }
 * Drift rule: a drifted clip does NOT advance the timeline or the
 * last-frame keyframe. It waits for resolveDrift (regenerate or cut)
 * — drift is never silently shipped.
 */
export function updateLedgerAfterClip(ledger, result = {}) {
  if (!isObj(ledger) || !isObj(ledger.bible) || !Array.isArray(ledger.clips)) {
    return { error: 'updateLedgerAfterClip needs a continuity ledger.' };
  }
  const r = isObj(result) ? result : {};
  const clipIndex = Number(r.clipIndex ?? r.index);
  if (!Number.isInteger(clipIndex) || clipIndex < 0) return { error: 'clipIndex must be a whole number (0 or more).' };
  const status = str(r.status) || 'done';
  if (!['done', 'failed'].includes(status)) {
    return { error: `A clip result is "done" or "failed" (drift is reported via drift flags, not status); got "${status}".` };
  }
  const drift = normalizeDrift(r.drift ?? r.driftFlags);
  const summary = str(r.summary);
  if (status === 'done' && !drift.length && !summary) {
    return { error: 'A finished clip needs a one-line summary for the timeline — that is what the director remembers.' };
  }
  const next = clone(ledger);
  const existing = next.clips.find((c) => c.index === clipIndex);
  const scene = Number.isInteger(r.scene) ? r.scene : existing?.scene ?? next.timeline.at(-1)?.scene ?? 1;
  const clip = {
    index: clipIndex,
    scene,
    durationSeconds: Number(r.durationSeconds ?? existing?.durationSeconds ?? GROLO_CLIP_MAX_SECONDS),
    mode: CLIP_MODES.includes(r.mode) ? r.mode : existing?.mode ?? 'text',
    status: drift.length ? 'drifted' : status,
    summary: summary || existing?.summary || '',
    lastFrameId: str(r.lastFrameId) || existing?.lastFrameId || null,
    drift,
    driftHistory: existing?.driftHistory ?? [],
    attempts: existing?.attempts ?? 1,
  };
  upsertClip(next, clip);
  next.updatedAt = isoNow(r.now);

  if (drift.length) {
    return {
      ledger: next, clip, drifted: true, actionRequired: 'regenerate-or-cut',
      note: `Clip ${clipIndex + 1} drifted (${drift.map((d) => d.kind).join(', ')}). It did not advance the story and will not ship as-is: regenerate it or cut around it with resolveDrift.`,
    };
  }
  if (status === 'failed') {
    return {
      ledger: next, clip, drifted: false, actionRequired: 'retry-from-last-good',
      note: `Clip ${clipIndex + 1} failed. The ledger still ends at the last good clip, so the job resumes there — never from zero.`,
    };
  }
  // Clean, finished clip: advance timeline, world, and last frame.
  next.timeline.push({ scene, clipIndex, summary });
  if (isObj(r.world)) {
    const patch = normalizeWorld({ ...next.world, ...r.world });
    if (r.world.injuries !== undefined) {
      patch.injuries = [...new Set([...next.world.injuries, ...strList(r.world.injuries)])];
    }
    next.world = patch;
  }
  for (const update of Array.isArray(r.characterUpdates) ? r.characterUpdates : []) {
    const target = next.characters.find((c) => c.id === update?.id);
    if (!target) return { error: `characterUpdates names unknown character id "${update?.id}".` };
    for (const field of ['face', 'hair', 'clothes', 'voice']) {
      if (str(update[field])) target[field] = str(update[field]);
    }
  }
  const resolve = new Set(strList(r.openThreadsResolve));
  next.openThreads = [...new Set([
    ...next.openThreads.filter((t) => !resolve.has(t)),
    ...strList(r.openThreadsAdd),
  ])];
  if (clip.lastFrameId) next.lastFrame = { clipIndex, frameId: clip.lastFrameId, scene };
  return { ledger: next, clip, drifted: false, actionRequired: null, note: `Clip ${clipIndex + 1} locked into the ledger.` };
}

/**
 * Resolve a drifted clip. Only two honest exits: 'regenerate' (same
 * clip index, attempts+1, drift kept in history) or 'cut' (story
 * proceeds around it; timeline records the cut). Anything else —
 * including 'ship', 'keep', or 'ignore' — is refused: drifted clips
 * are never silently shipped.
 */
export function resolveDrift(ledger, input = {}) {
  if (!isObj(ledger) || !Array.isArray(ledger.clips)) return { error: 'resolveDrift needs a continuity ledger.' };
  const inputObj = isObj(input) ? input : {};
  const clipIndex = Number(inputObj.clipIndex ?? inputObj.index);
  const decision = str(inputObj.decision).toLowerCase();
  if (!['regenerate', 'cut'].includes(decision)) {
    return { error: 'A drifted clip is regenerated or cut — never silently shipped. decision must be "regenerate" or "cut".' };
  }
  const existing = ledger.clips.find((c) => c.index === clipIndex);
  if (!existing) return { error: `Clip ${clipIndex + 1} is not in the ledger yet.` };
  if (existing.status !== 'drifted') {
    return { error: `Clip ${clipIndex + 1} is "${existing.status}", not drifted; there is no drift to resolve.` };
  }
  const next = clone(ledger);
  const clip = next.clips.find((c) => c.index === clipIndex);
  clip.driftHistory = [...(clip.driftHistory ?? []), ...clip.drift];
  clip.drift = [];
  next.updatedAt = isoNow(inputObj.now);
  if (decision === 'regenerate') {
    clip.status = 'planned';
    clip.attempts = (clip.attempts ?? 1) + 1;
    clip.lastFrameId = null;
    return {
      ledger: next, clip, decision, nextClipIndex: clipIndex,
      note: `Clip ${clipIndex + 1} goes back for regeneration (attempt ${clip.attempts}) with the same ledger locks. Later clips wait — continuity first.`,
    };
  }
  clip.status = 'cut';
  const cutSummary = str(inputObj.summary)
    || `Cut around drifted clip ${clipIndex + 1}; the story continues from the last good frame.`;
  next.timeline.push({ scene: clip.scene, clipIndex, summary: cutSummary, cut: true });
  return {
    ledger: next, clip, decision, nextClipIndex: clipIndex + 1,
    note: `Clip ${clipIndex + 1} is cut. The next clip continues from the last good frame; the cut is on the timeline, not hidden.`,
  };
}

/**
 * Where a job resumes: the first clip that is not done/cut, with the
 * last good clip named. A drifted clip blocks resume until it is
 * regenerated or cut. Accepts a ledger, optionally with the plan so
 * un-started planned clips count toward completion.
 */
export function resumeFromLastGood(ledger, plan = null) {
  if (!isObj(ledger) || !Array.isArray(ledger.clips)) return { error: 'resumeFromLastGood needs a continuity ledger.' };
  const byIndex = new Map(ledger.clips.map((c) => [c.index, c]));
  const plannedIndexes = Array.isArray(plan?.clips)
    ? plan.clips.map((c) => c.index)
    : ledger.clips.map((c) => c.index);
  const indexes = [...new Set([...plannedIndexes, ...byIndex.keys()])].sort((a, b) => a - b);
  const done = indexes.filter((i) => byIndex.get(i)?.status === 'done');
  const cut = indexes.filter((i) => byIndex.get(i)?.status === 'cut');
  const lastGoodClipIndex = done.length ? Math.max(...done) : null;
  const resumeClipIndex = indexes.find((i) => !['done', 'cut'].includes(byIndex.get(i)?.status ?? 'planned')) ?? null;
  const blocking = resumeClipIndex === null ? null : byIndex.get(resumeClipIndex) ?? { index: resumeClipIndex, status: 'planned' };
  return {
    complete: resumeClipIndex === null && indexes.length > 0,
    totalClips: indexes.length,
    completedClips: done.length,
    cutClips: cut.length,
    lastGoodClipIndex,
    lastFrame: ledger.lastFrame ?? null,
    resumeClipIndex,
    blockingStatus: blocking?.status ?? null,
    actionRequired: blocking?.status === 'drifted' ? 'regenerate-or-cut' : null,
    note: resumeClipIndex === null
      ? 'Every planned clip is done or cut. Nothing to resume.'
      : blocking.status === 'drifted'
        ? `Clip ${resumeClipIndex + 1} drifted and blocks the job: regenerate or cut it before anything after it. ${done.length} good clip(s) are safely checkpointed.`
        : `Resume at clip ${resumeClipIndex + 1}. ${done.length} good clip(s) are safely checkpointed — no restarting from zero.`,
  };
}

/**
 * Ship gate: a long-form job ships only when every planned clip is
 * done or explicitly cut. Drifted, failed, or unmade clips block —
 * there is no silent-ship path.
 */
export function directorShipCheck(ledger, plan = null) {
  const resume = resumeFromLastGood(ledger, plan);
  if (resume.error) return resume;
  if (!resume.totalClips) return { ok: false, error: 'No clips are planned yet; there is nothing to ship.' };
  if (resume.complete) {
    return { ok: true, completedClips: resume.completedClips, cutClips: resume.cutClips, note: 'Every clip is done or explicitly cut. Safe to stitch and ship.' };
  }
  return {
    ok: false,
    blockingClipIndex: resume.resumeClipIndex,
    blockingStatus: resume.blockingStatus,
    error: `Not shippable yet: clip ${resume.resumeClipIndex + 1} is "${resume.blockingStatus}". Drifted clips are regenerated or cut, never silently shipped.`,
  };
}

/**
 * Checkpoint after every clip: ledger + plan as one JSON string the
 * coordinator can store anywhere. Resume validates version + shape
 * and reports exactly where the job continues.
 */
export function serializeDirectorCheckpoint(input = {}) {
  const inputObj = isObj(input) ? input : {};
  const ledger = inputObj.ledger ?? inputObj;
  if (!isObj(ledger) || !isObj(ledger.bible) || !Array.isArray(ledger.clips)) {
    return { error: 'serializeDirectorCheckpoint needs a continuity ledger.' };
  }
  return JSON.stringify({
    kind: 'grolo-director-checkpoint',
    version: GROLO_DIRECTOR_CHECKPOINT_VERSION,
    savedAt: isoNow(inputObj.now),
    ledger,
    plan: isObj(inputObj.plan) ? inputObj.plan : null,
  });
}

export function resumeDirectorCheckpoint(checkpoint) {
  let parsed = checkpoint;
  if (typeof checkpoint === 'string') {
    try { parsed = JSON.parse(checkpoint); } catch {
      return { error: 'That checkpoint is not valid JSON; the saved job could not be read. Nothing was changed.' };
    }
  }
  if (!isObj(parsed) || parsed.kind !== 'grolo-director-checkpoint') {
    return { error: 'That is not a Grolo Director checkpoint.' };
  }
  if (parsed.version !== GROLO_DIRECTOR_CHECKPOINT_VERSION) {
    return { error: `Checkpoint version ${parsed.version} is not supported by this director (version ${GROLO_DIRECTOR_CHECKPOINT_VERSION}).` };
  }
  const ledger = parsed.ledger;
  if (!isObj(ledger) || !isObj(ledger.bible) || !Array.isArray(ledger.characters) || !Array.isArray(ledger.clips) || !Array.isArray(ledger.timeline)) {
    return { error: 'That checkpoint is missing its continuity ledger; the saved job could not be resumed.' };
  }
  const plan = isObj(parsed.plan) ? parsed.plan : null;
  const resume = resumeFromLastGood(ledger, plan);
  return { ledger, plan, savedAt: parsed.savedAt ?? null, resume };
}

import { useState } from 'react';
import {
  DIRECTOR_ROLES,
  FICTIONAL_ONLY_NOTE,
  GROLO_DIRECTOR_DEFAULT_DAILY_CAP,
  GROLO_DIRECTOR_LABEL,
  createContinuityLedger,
  directorShipCheck,
  estimateDirectorBatch,
  planDirectorClips,
  resumeDirectorCheckpoint,
  resumeFromLastGood,
  serializeDirectorCheckpoint,
  validateDirectorBatchConfirm,
} from '../shared/groloDirector.mjs';
import type {
  ContinuityLedger,
  DirectorBatchEstimate,
  DirectorPlan,
} from '../shared/groloDirector.mjs';

// Grolo Director planning panel (overnight chunk, 2026-12-25).
// MOCKED / PLANNING ONLY: this panel plans clips, estimates the
// batch, validates the confirm gate, and checkpoints the continuity
// ledger. It generates nothing, calls no network, spends nothing,
// and burns no GPU. Confirming here only runs
// validateDirectorBatchConfirm — real generation still needs
// Afraz's explicit tap in a future wired-up lane, and Grolo Macher
// stays explicit-tap only, never a silent fallback.
// Branded names only: Kobi directs, Grolo Cloud is the camera,
// Stillmin holds character refs, Vono voices dialogue.

// One shared status language for the whole sidebar.
const STATUS_LABELS = [
  'Ready', 'Waiting', 'Working', 'Needs input', 'Needs attention', 'Done',
] as const;
type StatusLabel = (typeof STATUS_LABELS)[number];

// Director clip statuses -> shared status language. 'planned' clips
// are Waiting on the confirm gate; nothing here is ever 'Working'
// because this panel starts no generation.
const CLIP_STATUS_LABEL: Record<string, StatusLabel> = {
  planned: 'Waiting',
  queued: 'Waiting',
  working: 'Working',
  done: 'Done',
  cut: 'Done',
  drifted: 'Needs attention',
  failed: 'Needs attention',
};

const MODE_LABEL: Record<string, string> = {
  keyframe: 'keyframe (continues the last good frame)',
  reference: 'reference (Stillmin character locks)',
  text: 'text (new scene, hard cut)',
};

const CHECKPOINT_STORAGE_KEY = 'axlion-grolo-director-checkpoint-v1';

function parseCharacters(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', face = '', clothes = '', voice = ''] =
        line.split('|').map((part) => part.trim());
      return { name, face, clothes, voice };
    });
}

function charactersToText(ledger: ContinuityLedger): string {
  return ledger.characters
    .map((c) => [c.name, c.face, c.clothes, c.voice].filter(Boolean).join(' | '))
    .join('\n');
}

export default function GroloDirector() {
  const [title, setTitle] = useState('');
  const [premise, setPremise] = useState('');
  const [tone, setTone] = useState('');
  const [ending, setEnding] = useState('');
  const [neverChange, setNeverChange] = useState('');
  const [charactersText, setCharactersText] = useState('');
  const [location, setLocation] = useState('');
  const [timeOfDay, setTimeOfDay] = useState('');
  const [mood, setMood] = useState('');
  const [targetSeconds, setTargetSeconds] = useState('60');
  const [usedToday, setUsedToday] = useState('0');
  const [explicitRaise, setExplicitRaise] = useState(false);
  const [raisedCap, setRaisedCap] = useState('');

  const [ledger, setLedger] = useState<ContinuityLedger | null>(null);
  const [plan, setPlan] = useState<DirectorPlan | null>(null);
  const [estimate, setEstimate] = useState<DirectorBatchEstimate | null>(null);
  const [error, setError] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [confirmMessage, setConfirmMessage] = useState('');
  const [checkpointText, setCheckpointText] = useState('');
  const [checkpointMessage, setCheckpointMessage] = useState(() => {
    try {
      return localStorage.getItem(CHECKPOINT_STORAGE_KEY)
        ? 'A saved Grolo Director checkpoint is on this device. Import it below to resume that story.'
        : '';
    } catch {
      return '';
    }
  });

  const panelStatus: StatusLabel = error
    ? 'Needs attention'
    : confirmMessage.startsWith('Confirm validated')
      ? 'Ready'
      : plan
        ? 'Needs input'
        : 'Ready';

  function clearResults() {
    setLedger(null);
    setPlan(null);
    setEstimate(null);
    setConfirmChecked(false);
    setConfirmMessage('');
  }

  function handlePlan() {
    setError('');
    clearResults();
    const nextLedger = createContinuityLedger({
      title,
      bible: {
        premise,
        tone,
        ending,
        neverChange: neverChange.split('\n').map((s) => s.trim()).filter(Boolean),
      },
      characters: parseCharacters(charactersText),
      world: { location, timeOfDay, mood },
    });
    if (nextLedger.error) {
      setError(nextLedger.error);
      return;
    }
    const nextPlan = planDirectorClips({
      targetSeconds: Number(targetSeconds),
      title,
      summary: premise,
      characterLocked: nextLedger.characters.length > 0,
    });
    if (nextPlan.error) {
      setError(nextPlan.error);
      return;
    }
    const nextEstimate = estimateDirectorBatch({
      clips: nextPlan.clips,
      usedToday: Number(usedToday),
      explicitRaise,
      raisedCap: explicitRaise && raisedCap !== '' ? Number(raisedCap) : undefined,
    });
    if (nextEstimate.error && !nextEstimate.hardStop && !nextEstimate.capBlocked) {
      setError(nextEstimate.error);
      return;
    }
    setLedger(nextLedger);
    setPlan(nextPlan);
    setEstimate(nextEstimate);
  }

  function handleValidateConfirm() {
    if (!estimate) return;
    // Validation ONLY. This never submits a clip, charges anything,
    // or burns GPU — it checks the exact-label confirm gate.
    const result = validateDirectorBatchConfirm(estimate, {
      confirmSpend: confirmChecked,
      confirmedLabel: estimate.label,
    });
    if (result.ok) {
      setConfirmMessage(
        'Confirm validated. Generation is NOT started: nothing was submitted or charged and no GPU was burned. ' +
        'Starting real clips still needs Afraz to tap start in the generation lane — this panel only plans.',
      );
    } else {
      setConfirmMessage(result.error ?? 'That confirm did not validate. Nothing was submitted or charged.');
    }
  }

  function handleExportCheckpoint() {
    if (!ledger) {
      setCheckpointMessage('Plan a story first, then export its checkpoint.');
      return;
    }
    const serialized = serializeDirectorCheckpoint({ ledger, plan });
    if (typeof serialized !== 'string') {
      setCheckpointMessage(serialized.error);
      return;
    }
    setCheckpointText(serialized);
    try {
      localStorage.setItem(CHECKPOINT_STORAGE_KEY, serialized);
      setCheckpointMessage('Checkpoint exported below and saved on this device. Paste it anywhere safe to keep a second copy.');
    } catch {
      setCheckpointMessage('Checkpoint exported below. This device could not save it locally, so copy the text to keep it.');
    }
  }

  function handleImportCheckpoint() {
    let source = checkpointText.trim();
    if (!source) {
      try {
        source = localStorage.getItem(CHECKPOINT_STORAGE_KEY) ?? '';
      } catch {
        source = '';
      }
    }
    if (!source) {
      setCheckpointMessage('Nothing to import yet — paste a checkpoint above, or export one first.');
      return;
    }
    const resumed = resumeDirectorCheckpoint(source);
    if (resumed.error) {
      setCheckpointMessage(resumed.error);
      return;
    }
    const nextLedger = resumed.ledger as ContinuityLedger;
    const nextPlan = (resumed.plan ?? null) as DirectorPlan | null;
    setError('');
    setConfirmChecked(false);
    setConfirmMessage('');
    setLedger(nextLedger);
    setPlan(nextPlan);
    setEstimate(nextPlan ? estimateDirectorBatch({ clips: nextPlan.clips }) : null);
    setTitle(nextLedger.title);
    setPremise(nextLedger.bible.premise);
    setTone(nextLedger.bible.tone);
    setEnding(nextLedger.bible.ending);
    setNeverChange(nextLedger.bible.neverChange.join('\n'));
    setCharactersText(charactersToText(nextLedger));
    setLocation(nextLedger.world.location);
    setTimeOfDay(nextLedger.world.timeOfDay);
    setMood(nextLedger.world.mood);
    if (nextPlan) setTargetSeconds(String(nextPlan.targetSeconds));
    setCheckpointMessage(
      `Checkpoint imported${resumed.savedAt ? ` (saved ${resumed.savedAt})` : ''}. ${resumed.resume.note} ` +
      'Importing only restores the plan — generation is not started.',
    );
  }

  const resume = ledger ? resumeFromLastGood(ledger, plan) : null;
  const ship = ledger && plan ? directorShipCheck(ledger, plan) : null;

  return (
    <div className="panel-scroll">
      <section className="panel">
        <h2>{GROLO_DIRECTOR_LABEL}</h2>
        <p className="muted">
          Status: {panelStatus}. {DIRECTOR_ROLES.director} directs the story and remembers
          continuity, {DIRECTOR_ROLES.camera} is the camera, {DIRECTOR_ROLES.stills} holds
          character locks, {DIRECTOR_ROLES.voice} voices dialogue, and {DIRECTOR_ROLES.altEngine}{' '}
          stays explicit-tap only.
        </p>
        <p className="honest-note">
          Planning only: this panel makes no clips, calls nothing, spends nothing, and burns no
          GPU. It plans the batch, shows the exact estimate, validates the confirm gate, and
          checkpoints the story so a job can resume from the last good clip. {FICTIONAL_ONLY_NOTE}
        </p>

        <div className="field-row">
          <input
            className="grow"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Story title"
            aria-label="Story title"
          />
        </div>
        <div className="field-row">
          <textarea
            className="grow"
            rows={3}
            value={premise}
            onChange={(e) => setPremise(e.target.value)}
            placeholder="Story premise — one sentence is enough to start"
            aria-label="Story premise"
          />
        </div>
        <div className="field-row">
          <input
            className="grow"
            value={tone}
            onChange={(e) => setTone(e.target.value)}
            placeholder="Tone (e.g. cozy, brave, a little spooky)"
            aria-label="Story tone"
          />
          <input
            className="grow"
            value={ending}
            onChange={(e) => setEnding(e.target.value)}
            placeholder="Ending (where the story lands)"
            aria-label="Story ending"
          />
        </div>
        <div className="field-row">
          <textarea
            className="grow"
            rows={2}
            value={neverChange}
            onChange={(e) => setNeverChange(e.target.value)}
            placeholder={'Never change — one lock per line (e.g. the cat stays orange)'}
            aria-label="Never-change locks, one per line"
          />
        </div>
        <div className="field-row">
          <textarea
            className="grow"
            rows={3}
            value={charactersText}
            onChange={(e) => setCharactersText(e.target.value)}
            placeholder={'Characters — one per line: Name | face/hair | clothes | Vono voice'}
            aria-label="Characters, one per line"
          />
        </div>
        <div className="field-row">
          <input
            className="grow"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="World location"
            aria-label="World location"
          />
          <input
            className="grow"
            value={timeOfDay}
            onChange={(e) => setTimeOfDay(e.target.value)}
            placeholder="Time of day"
            aria-label="World time of day"
          />
          <input
            className="grow"
            value={mood}
            onChange={(e) => setMood(e.target.value)}
            placeholder="World mood"
            aria-label="World mood"
          />
        </div>
        <div className="field-row">
          <label className="muted" htmlFor="grolo-director-target">Target seconds</label>
          <input
            id="grolo-director-target"
            className="mono"
            type="number"
            min={4}
            value={targetSeconds}
            onChange={(e) => setTargetSeconds(e.target.value)}
            aria-label="Target length in seconds"
          />
          <label className="muted" htmlFor="grolo-director-used">Clips used today</label>
          <input
            id="grolo-director-used"
            className="mono"
            type="number"
            min={0}
            value={usedToday}
            onChange={(e) => setUsedToday(e.target.value)}
            aria-label="Clips already used today"
          />
        </div>
        <div className="field-row">
          <label className="muted">
            <input
              type="checkbox"
              checked={explicitRaise}
              onChange={(e) => setExplicitRaise(e.target.checked)}
            />{' '}
            Explicitly raise the daily cap for this long-form job
            (default {GROLO_DIRECTOR_DEFAULT_DAILY_CAP} clips/day — it never raises itself)
          </label>
          {explicitRaise && (
            <input
              className="mono"
              type="number"
              min={0}
              value={raisedCap}
              onChange={(e) => setRaisedCap(e.target.value)}
              placeholder="Raised cap"
              aria-label="Raised daily cap in clips"
            />
          )}
        </div>
        <div className="field-row">
          <button className="primary-button" type="button" onClick={handlePlan}>
            Plan clips
          </button>
        </div>
        {error && <p className="honest-note" role="alert">{error}</p>}

        {plan && ledger && (
          <>
            <h3>
              Plan: {plan.clipCount} clips, {plan.targetSeconds}s total
            </h3>
            <p className="muted">
              Continuity ledger: {ledger.characters.length} character lock(s),{' '}
              {ledger.timeline.length} timeline beat(s),{' '}
              {ledger.lastFrame
                ? `last good frame from clip ${ledger.lastFrame.clipIndex + 1}`
                : 'no finished clip yet'}
              . {resume && !resume.error ? resume.note : ''}
            </p>
            <ul>
              {plan.clips.map((clip) => (
                <li key={clip.index} className="mono">
                  Clip {clip.index + 1} · {clip.startSecond ?? 0}s–{clip.endSecond ?? 0}s ·{' '}
                  {clip.durationSeconds}s · {MODE_LABEL[clip.mode] ?? clip.mode} · Status:{' '}
                  {CLIP_STATUS_LABEL[clip.status] ?? 'Needs attention'}
                </li>
              ))}
            </ul>
            {ship && (
              <p className="muted">
                Ship check: {ship.ok ? `Done — ${ship.note}` : `Needs attention — ${ship.error}`}
              </p>
            )}
          </>
        )}

        {estimate && (
          <>
            <h3>Batch estimate</h3>
            {estimate.label ? (
              <p className="mono">{estimate.label}</p>
            ) : (
              <p className="honest-note">{estimate.error}</p>
            )}
            <p className="muted">
              {estimate.listLabel} — shown for the hard-stop math, never charged on this lane.
              Daily cap: {estimate.cap.usedToday} used, {estimate.cap.remainingToday} left of{' '}
              {estimate.cap.effectiveCap}
              {estimate.cap.explicitlyRaised ? ' (explicitly raised for this job)' : ''}.
            </p>
            {estimate.note && <p className="muted">{estimate.note}</p>}
            {estimate.capBlocked && estimate.cap.error && (
              <p className="honest-note">{estimate.cap.error}</p>
            )}

            <h3>Confirm gate</h3>
            <p className="muted">
              Status: Needs input. Confirming here only validates the exact batch — generation is
              not started, nothing is submitted or charged, and no GPU is burned. Real generation
              needs Afraz to tap start separately.
            </p>
            <div className="field-row">
              <label className="muted">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                />{' '}
                I confirm this exact batch: {estimate.label ?? estimate.listLabel}
              </label>
            </div>
            <div className="field-row">
              <button className="primary-button" type="button" onClick={handleValidateConfirm}>
                Validate confirm (does not start generation)
              </button>
            </div>
            {confirmMessage && <p className="honest-note" role="status">{confirmMessage}</p>}
          </>
        )}

        <h3>Checkpoint</h3>
        <p className="muted">
          Export saves the continuity ledger and plan as text (and on this device). Import
          restores them and reports exactly where the job resumes — importing starts no
          generation either.
        </p>
        <div className="field-row">
          <textarea
            className="grow mono"
            rows={5}
            value={checkpointText}
            onChange={(e) => setCheckpointText(e.target.value)}
            placeholder="Checkpoint text appears here on export; paste one here to import"
            aria-label="Grolo Director checkpoint text"
          />
        </div>
        <div className="field-row">
          <button className="primary-button" type="button" onClick={handleExportCheckpoint}>
            Export checkpoint
          </button>
          <button className="primary-button" type="button" onClick={handleImportCheckpoint}>
            Import checkpoint
          </button>
        </div>
        {checkpointMessage && <p className="muted" role="status">{checkpointMessage}</p>}
      </section>
    </div>
  );
}

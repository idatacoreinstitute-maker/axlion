import { useEffect, useMemo, useRef, useState } from 'react';
import type { AudioAnalysis } from '../shared/audioHearing.mjs';
import type { FeelSection } from '../shared/hearingFeel.mjs';
import {
  TASTE_FEATURES, FEATURE_LABELS, trackFeatures, newTasteProfile,
  predictDopamine, trainOnRating, predictionMae, tasteSummary,
  estimateReactionDopamine, trainReactionCalib, blendProfiles,
  inventFromBlend, buildInventPrompt, exportProfile, importProfile,
  type TasteProfile, type InventRecipe,
} from '../shared/tasteModel.mjs';
import { analyzeAudioFile, type HearingResult } from './audioHearing';
import { readReactionMotion } from './reactionVideo';
import {
  loadProfiles, saveProfile, loadActiveProfileId, saveActiveProfileId,
} from './tasteStore';

// Train Audion on a person's taste: rate tracks, the transparent
// weighted model predicts dopamine before the next rating, and the
// real rating corrects it. Reaction videos are read on-device
// (motion energy only, video never stored/uploaded) into an
// estimate the person confirms. Profiles trade as JSON codes;
// blend shows average + variance; Invent makes average+variation.
export default function TastePanel({
  analysis, sections, sourceName, onTasteContext, onReactionAnalysis, callAstra,
}: {
  analysis: AudioAnalysis | null;
  sections: FeelSection[];
  sourceName: string;
  onTasteContext: (summary: string, predicted: number | null) => void;
  onReactionAnalysis: (result: HearingResult, name: string) => void;
  callAstra: (prompt: string) => Promise<string>;
}) {
  const [profiles, setProfiles] = useState<TasteProfile[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [status, setStatus] = useState('Working: loading taste profiles from this device…');
  const [newName, setNewName] = useState('');
  const [dopamine, setDopamine] = useState(7);
  const [danceUrge, setDanceUrge] = useState(7);
  const [goosebumps, setGoosebumps] = useState(false);
  const [replay, setReplay] = useState(false);
  const [savedKey, setSavedKey] = useState('');
  const [trainMsg, setTrainMsg] = useState('');
  const [reaction, setReaction] = useState<{
    estimate: number; confidence: string; label: string; motion: number;
  } | null>(null);
  const [reactionBusy, setReactionBusy] = useState(false);
  const [tradeText, setTradeText] = useState('');
  const [recipe, setRecipe] = useState<InventRecipe | null>(null);
  const [inventedProfile, setInventedProfile] = useState<TasteProfile | null>(null);
  const [inventText, setInventText] = useState('');
  const [inventStatus, setInventStatus] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [inventError, setInventError] = useState('');
  const loadedRef = useRef(false);

  const active = profiles.find((p) => p.id === activeId) ?? profiles[0] ?? null;
  const features = useMemo(
    () => (analysis ? trackFeatures(analysis, sections) : null), [analysis, sections]);
  const predicted = active && features ? predictDopamine(active, features) : null;
  const trackKey = analysis ? `${sourceName}|${analysis.durationSeconds}` : '';
  const alreadySaved = savedKey === trackKey && trackKey !== '';
  const blend = useMemo(
    () => (profiles.length >= 2 ? blendProfiles(profiles) : null), [profiles]);

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void (async () => {
      try {
        let loaded = await loadProfiles();
        if (!loaded.length) {
          const first = newTasteProfile('Afraz');
          await saveProfile(first);
          loaded = [first];
        }
        const savedActive = await loadActiveProfileId();
        setProfiles(loaded);
        setActiveId(loaded.some((p) => p.id === savedActive) ? savedActive! : loaded[0].id);
        setStatus('Done: taste profiles loaded from this device.');
      } catch {
        const first = newTasteProfile('Afraz');
        setProfiles([first]); setActiveId(first.id);
        setStatus('Needs attention: taste storage unavailable (private mode?) — ratings work this visit but may not save.');
      }
    })();
  }, []);

  useEffect(() => {
    if (active) onTasteContext(tasteSummary(active), predicted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, active?.ratings.length, predicted]);

  async function persist(profile: TasteProfile) {
    setProfiles((prev) => {
      const rest = prev.filter((p) => p.id !== profile.id);
      return [...rest, profile];
    });
    try { await saveProfile(profile); } catch { /* status already honest */ }
  }

  async function switchProfile(id: string) {
    setActiveId(id); setSavedKey(''); setTrainMsg(''); setReaction(null);
    try { await saveActiveProfileId(id); } catch { /* non-fatal */ }
  }

  async function addProfile() {
    const name = newName.trim();
    if (!name) return;
    const profile = newTasteProfile(name);
    await persist(profile);
    setNewName('');
    await switchProfile(profile.id);
    setStatus(`Done: taste profile "${name}" created on this device.`);
  }

  async function saveRating() {
    if (!active || !features || !analysis) return;
    const { profile: trained, predicted: before, actual, error } = trainOnRating(active, {
      features, dopamine, danceUrge, goosebumps, replay,
      sourceName: sourceName || 'track',
      raw: { bpm: analysis.tempo.bpm ?? undefined, key: analysis.key ?? undefined, kind: analysis.classification.kind },
      fromReaction: Boolean(reaction),
    });
    let next = trained;
    if (reaction) {
      next = {
        ...trained,
        reactionCalib: trainReactionCalib(active.reactionCalib, reaction.estimate, actual),
      };
    }
    await persist(next);
    setSavedKey(trackKey);
    const mae = predictionMae(next);
    setTrainMsg(
      `Done: Audion predicted ${before}/10, you felt ${actual}/10 ` +
      `(${error >= 0 ? '+' : ''}${error}) — weights corrected.` +
      (mae != null ? ` Recent prediction error ±${mae} over ${Math.min(10, next.ratings.length)} tracks.` : '') +
      (reaction ? ' Reaction estimator corrected too.' : ''));
    setReaction(null);
  }

  async function onReactionVideo(file: File | undefined) {
    if (!file || !active) return;
    setReactionBusy(true); setTrainMsg('');
    try {
      const signals = await readReactionMotion(file, setStatus);
      setStatus('Working: extracting the audio from your reaction video…');
      const result = await analyzeAudioFile(file, setStatus);
      onReactionAnalysis(result, file.name);
      const est = estimateReactionDopamine({
        motionScore: signals.motionScore, motionPeak: signals.motionPeak,
        loudnessDb: result.analysis.loudness.rmsDb ?? undefined, frames: signals.frames,
      }, active.reactionCalib);
      setReaction({ ...est, motion: signals.motionScore });
      setDopamine(Math.round(est.estimate));
      setDanceUrge(Math.round(est.estimate));
      setSavedKey('');
      setStatus(
        `Done: read ${signals.frames} motion samples over ${signals.sampledSeconds}s on this device. ` +
        'The video itself was not stored or uploaded — only movement numbers.');
    } catch (err) {
      setStatus(`Needs attention: ${err instanceof Error ? err.message : 'Could not read that reaction video.'}`);
    } finally {
      setReactionBusy(false);
    }
  }

  async function doImport() {
    try {
      const profile = importProfile(tradeText);
      await persist(profile);
      await switchProfile(profile.id);
      setTradeText('');
      setStatus(`Done: traded taste profile "${profile.name}" imported on this device.`);
    } catch (err) {
      setStatus(`Needs attention: ${err instanceof Error ? err.message : 'Import failed.'}`);
    }
  }

  function doInvent() {
    if (profiles.length < 2) return;
    const { recipe: r, profile } = inventFromBlend(profiles, Date.now());
    setRecipe(r); setInventedProfile(profile);
    setInventText(''); setInventStatus('idle'); setInventError('');
  }

  async function describeInvented() {
    if (!recipe || inventStatus === 'working') return;
    setInventStatus('working'); setInventError('');
    try {
      setInventText(await callAstra(buildInventPrompt(recipe)));
      setInventStatus('done');
    } catch (err) {
      setInventError(err instanceof Error ? err.message : 'Astra could not describe it.');
      setInventStatus('error');
    }
  }

  async function saveInvented() {
    if (!inventedProfile) return;
    await persist(inventedProfile);
    await switchProfile(inventedProfile.id);
    setStatus(`Done: invented profile saved (labelled invented). Rate tracks as it to teach it for real.`);
  }

  if (!active) return <p className="muted small" aria-live="polite">{status}</p>;

  return (
    <div className="hearing-feel taste-panel">
      <h3>Train Audion on your taste</h3>
      <p className="muted small">
        Rate what a track does to you — dopamine 0–10 is your felt hit, your number,
        not a brain scan. Audion predicts before you rate, your rating corrects it,
        and it trains on itself. Taste data stays on this device unless you export it.
      </p>
      <p className="muted small" aria-live="polite">{status}</p>
      <div className="hearing-controls">
        <label>
          Who is listening?{' '}
          <select value={active.id} onChange={(e) => void switchProfile(e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}{p.invented ? ' (invented)' : ''} · {p.ratings.length} rated
              </option>
            ))}
          </select>
        </label>
        <input className="hearing-url taste-name" value={newName} placeholder="Add a person (e.g. a friend)"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void addProfile(); }} />
        <button className="ghost-button" disabled={!newName.trim()} onClick={() => void addProfile()}>
          Add profile
        </button>
      </div>
      <p className="muted small">{tasteSummary(active)}</p>

      <div className="hearing-controls">
        <label className="ghost-button hearing-file">
          {reactionBusy ? 'Reading your reaction…' : 'Feed a reaction video of you listening'}
          <input type="file" accept="video/*,.mov,.mp4,.m4v" hidden disabled={reactionBusy}
            onChange={(e) => void onReactionVideo(e.target.files?.[0])} />
        </label>
        <span className="muted small">
          Audion reads movement + loudness on this device and estimates your excitement.
          No face recognition, video never stored or uploaded.
        </span>
      </div>
      {reaction && (
        <p className="honest-note" aria-live="polite">
          Reaction estimate: dopamine ~{reaction.estimate}/10 ({reaction.confidence} confidence,
          movement {reaction.motion}). {reaction.label} Confirm or fix it below, then save —
          your real number trains both models.
        </p>
      )}

      {analysis && features && (
        <div className="taste-rate">
          <p>
            {alreadySaved
              ? 'Rated — Audion learned from this track.'
              : active.ratings.length < 3
                ? `Audion's rough first guess for ${active.name}: dopamine ~${predicted}/10 (still learning your taste).`
                : `Audion predicts for ${active.name}: dopamine ~${predicted}/10 — before you rate.`}
          </p>
          <label>Dopamine (felt hit) {dopamine}/10
            <input type="range" min={0} max={10} step={1} value={dopamine}
              onChange={(e) => setDopamine(Number(e.target.value))} />
          </label>
          <label>Dance urge {danceUrge}/10
            <input type="range" min={0} max={10} step={1} value={danceUrge}
              onChange={(e) => setDanceUrge(Number(e.target.value))} />
          </label>
          <div className="hearing-controls">
            <button className="ghost-button" aria-pressed={goosebumps}
              onClick={() => setGoosebumps((g) => !g)}>
              Goosebumps: {goosebumps ? 'yes' : 'no'}
            </button>
            <button className="ghost-button" aria-pressed={replay}
              onClick={() => setReplay((r) => !r)}>
              Replay it: {replay ? 'yes' : 'no'}
            </button>
            <button className="ghost-button" disabled={alreadySaved} onClick={() => void saveRating()}>
              {alreadySaved ? 'Saved + learned' : 'Save rating — train Audion'}
            </button>
          </div>
          {trainMsg && <p className="muted small" aria-live="polite">{trainMsg}</p>}
        </div>
      )}

      <h4>Trade taste</h4>
      <p className="muted small">
        Export {active.name}'s profile as a code and send it however you like — no server,
        no accounts. Paste someone else's code to import theirs.
      </p>
      <textarea className="taste-trade" rows={3} value={tradeText}
        placeholder="Paste a taste code here to import…"
        onChange={(e) => setTradeText(e.target.value)} />
      <div className="hearing-controls">
        <button className="ghost-button"
          onClick={() => setTradeText(exportProfile(active))}>
          Show {active.name}'s export code
        </button>
        <button className="ghost-button" disabled={!tradeText.trim()}
          onClick={() => void navigator.clipboard?.writeText(tradeText)}>
          Copy code
        </button>
        <button className="ghost-button" disabled={!tradeText.trim()} onClick={() => void doImport()}>
          Import code above
        </button>
      </div>

      {blend && (
        <>
          <h4>Blend: {blend.people.join(' + ')}</h4>
          <p className="muted small">
            Average taste across everyone, with variance — low spread means you agree,
            high spread means your tastes split there.
          </p>
          <div className="taste-blend">
            {TASTE_FEATURES.map((f) => (
              <p key={f} className="muted small">
                {FEATURE_LABELS[f]}: avg {blend.features[f].mean} ±{blend.features[f].std}
                {' '}({blend.features[f].agree ? 'agree' : 'split'})
              </p>
            ))}
          </div>
          <div className="hearing-controls">
            <button className="ghost-button" onClick={doInvent}>
              Invent a taste from the blend
            </button>
            <span className="muted small">Average plus variation — related to everyone, identical to nobody.</span>
          </div>
          {recipe && (
            <article className="hearing-feel-reaction" aria-live="polite">
              <h4>Invented song recipe (invented, not a real track)</h4>
              <p>
                {recipe.bpmRange[0]}–{recipe.bpmRange[1]} BPM · {recipe.mood} · bass {recipe.bass},
                mids {recipe.mid}, highs {recipe.high}, energy {recipe.energy},
                about {recipe.durationMinutes} min, drop {recipe.drop}, quiet parts {recipe.quiet}.
              </p>
              <p className="muted small">Energy curve: {recipe.energyCurve.join(' → ')}</p>
              <div className="hearing-controls">
                <button className="ghost-button" disabled={inventStatus === 'working'}
                  onClick={() => void describeInvented()}>
                  {inventStatus === 'working' ? 'Astra is imagining it…' : 'Astra, describe the invented song'}
                </button>
                <button className="ghost-button" onClick={() => void saveInvented()}>
                  Save invented profile
                </button>
              </div>
              {inventStatus === 'working' && (
                <p className="muted small" aria-live="polite">Working: Astra is imagining the invented song…</p>
              )}
              {inventStatus === 'error' && (
                <p className="honest-note">Needs attention: {inventError}</p>
              )}
              {inventStatus === 'done' && inventText.split(/\n{2,}/).map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </article>
          )}
        </>
      )}
    </div>
  );
}

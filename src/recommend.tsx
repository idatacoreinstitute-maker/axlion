// Local-only recommendations UI + storage (Afraz 2026-12-15).
// Signals live in this browser's localStorage, owner-scoped,
// never sent anywhere. See shared/recommend.mjs for the math.
import { useCallback, useMemo, useState } from 'react';
import { load, save } from './lib';
import {
  dismissReco,
  parseRecoState,
  recommend,
  recordRecoEvent,
  resetReco,
  type RecoCandidate,
  type RecoEvent,
  type RecoState,
} from '../shared/recommend.mjs';

const keyFor = (ownerId: string) => `axlionReco:${ownerId}`;

/** Module-level cache so Browser + MiniCAD share one state. */
const cache = new Map<string, RecoState>();
const listeners = new Set<() => void>();

function readState(ownerId: string): RecoState {
  if (!cache.has(ownerId)) {
    cache.set(ownerId, parseRecoState(load(keyFor(ownerId), null)));
  }
  return cache.get(ownerId)!;
}

function writeState(ownerId: string, next: RecoState) {
  cache.set(ownerId, next);
  save(keyFor(ownerId), next);
  listeners.forEach((fn) => fn());
}

/** Record a local signal from anywhere (page/preset/tool/invention). */
export function recordReco(ownerId: string, event: Partial<RecoEvent>) {
  writeState(ownerId, recordRecoEvent(readState(ownerId), event));
}

export function useRecommendations(ownerId: string) {
  const [, setTick] = useState(0);
  const bump = useCallback(() => setTick((t) => t + 1), []);
  // Subscribe once per mount via state initializer trick.
  useMemo(() => {
    listeners.add(bump);
    return () => listeners.delete(bump);
  }, [bump]);
  const state = readState(ownerId);
  return {
    state,
    picks: (candidates: RecoCandidate[], limit = 6, excludeIds: string[] = []) =>
      recommend(state, candidates, { limit, excludeIds }),
    dismiss: (id: string) => writeState(ownerId, dismissReco(state, id)),
    reset: () => writeState(ownerId, resetReco(state)),
    setEnabled: (enabled: boolean) =>
      writeState(ownerId, { ...resetReco(state), enabled }),
  };
}

/** Recommendation rail: picks + why + dismiss + reset/off. */
export function RecoRail({
  ownerId,
  title,
  candidates,
  limit = 6,
  excludeIds = [],
  onPick,
}: {
  ownerId: string;
  title: string;
  candidates: RecoCandidate[];
  limit?: number;
  excludeIds?: string[];
  onPick: (pick: RecoCandidate) => void;
}) {
  const reco = useRecommendations(ownerId);
  const picks = reco.picks(candidates, limit, excludeIds);
  return (
    <div className="reco-rail" aria-label={title}>
      <div className="reco-head">
        <strong>{title}</strong>
        <span className="muted small">
          Local algorithm — learns on this device only, nothing is sent anywhere.
        </span>
        {reco.state.enabled ? (
          <>
            <button type="button" className="ghost-button" onClick={reco.reset}>
              Reset learning
            </button>
            <button type="button" className="ghost-button" onClick={() => reco.setEnabled(false)}>
              Turn off
            </button>
          </>
        ) : (
          <button type="button" className="ghost-button" onClick={() => reco.setEnabled(true)}>
            Turn on
          </button>
        )}
      </div>
      {reco.state.enabled && picks.length > 0 && (
        <div className="reco-picks">
          {picks.map((pick) => (
            <span key={pick.id} className="reco-pick">
              <button type="button" className="reco-pick-main" onClick={() => onPick(pick)}>
                <span className="reco-pick-title">{pick.title}</span>
                <span className="muted small">{pick.why}</span>
              </button>
              <button
                type="button"
                className="reco-dismiss"
                aria-label={`Dismiss ${pick.title}`}
                title="Not interested — never recommend this again"
                onClick={() => reco.dismiss(pick.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {reco.state.enabled && picks.length === 0 && (
        <p className="muted small">No recommendations right now (all dismissed or off).</p>
      )}
    </div>
  );
}

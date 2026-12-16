// 1-click checkpoint + open Lightning for a MANUAL Restart click.
// No auto-click, no UI automation of Lightning (ToS-safe). After
// Afraz clicks Restart there, this panel polls every 15s and
// Render auto-resumes the heavy job from its checkpoint.
import { useEffect, useState } from 'react';
import {
  LIGHTNING_RESUME_POLL_MS, lightningRestartPlan, resumePollCountdown,
} from '../shared/lightningRestart.mjs';
import type { NeoiCloudJob } from './neoiCloud';

interface Props {
  job: NeoiCloudJob;
  busy: boolean;
  onCheckpoint: (jobId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotice: (notice: string) => void;
}

export default function LightningRestart({ job, busy, onCheckpoint, onRefresh, onNotice }: Props) {
  const [now, setNow] = useState(Date.now());
  const [watchAt, setWatchAt] = useState(0);
  const plan = lightningRestartPlan(job, now);
  const watching = watchAt > 0 || (job.checkpointRequestedAt ?? 0) > 0;

  useEffect(() => {
    if (plan.phase === 'finished' || plan.phase === 'not-heavy') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [plan.phase]);

  // Auto-resume watch: poll queue state, never click anything.
  useEffect(() => {
    if (!watching) return;
    const t = setInterval(() => { void onRefresh(); }, LIGHTNING_RESUME_POLL_MS);
    return () => clearInterval(t);
  }, [watching, onRefresh]);

  if (plan.phase === 'not-heavy' || plan.phase === 'finished' || plan.phase === 'waiting-approval') return null;

  async function oneClick() {
    // Open the tab inside the click gesture (popup-safe), then
    // record the checkpoint request, then send the tab to
    // Lightning where Afraz clicks Restart himself.
    const tab = window.open('about:blank', '_blank');
    try {
      await onCheckpoint(job.id);
      setWatchAt(Date.now());
      if (tab) { tab.opener = null; tab.location.href = plan.url; }
      else window.open(plan.url, '_blank', 'noopener');
      onNotice('Checkpoint requested. Lightning is open — click Restart yourself there. ' +
        'Axlion will auto-resume from the checkpoint (checking every 15s).');
    } catch (err) {
      tab?.close();
      onNotice(err instanceof Error ? err.message : String(err));
    }
  }

  const poll = resumePollCountdown(watchAt || (job.checkpointRequestedAt ?? 0), now);
  return (
    <div className="muted small">
      <p>
        ⚡ Lightning 4h restart
        {plan.countdown ? <> · session ends in <strong>{plan.countdown}</strong></> : null}
        {plan.phase === 'due-soon' ? ' · restart soon' : ''}
        {plan.phase === 'overdue' ? ' · restart due now' : ''}
        {plan.phase === 'queued-resume' ? ' · queued, auto-resumes when Studio is back' : ''}
      </p>
      {plan.note && <p>{plan.note}</p>}
      <div className="export-actions">
        <button className="primary-button" disabled={busy || !plan.canCheckpoint}
          onClick={() => void oneClick()}>
          Checkpoint + open Lightning (you click Restart)
        </button>
      </div>
      <p>
        Manual click only — Axlion never auto-clicks Lightning.
        {watching ? <> Auto-resume check in {poll.countdown} (polls queue every 15s).</> : null}
      </p>
    </div>
  );
}

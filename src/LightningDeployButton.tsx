import { lightningDeployPlan } from '../shared/lightningDeploy.mjs';
/** One shared deploy button for all Arkons/heavy jobs (not per job). */
export default function LightningDeployButton({ onNotice }: { onNotice: (n: string) => void }) {
  const plan = lightningDeployPlan();
  async function deploy() {
    const tab = window.open('about:blank', '_blank');
    try { await navigator.clipboard.writeText(plan.command); } catch { /* notice still shows steps */ }
    if (tab) { tab.opener = null; tab.location.href = plan.url; }
    else window.open(plan.url, '_blank', 'noopener');
    onNotice(`Lightning worker start command copied. ${plan.note}`);
  }
  return (
    <div className="export-actions">
      <button className="primary-button" onClick={() => void deploy()}>
        ⚡ Deploy Lightning worker (shared)
      </button>
      <span className="muted small">{plan.note}</span>
    </div>
  );
}

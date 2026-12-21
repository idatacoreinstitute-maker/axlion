// ONE shared Lightning deploy button for every Arkon/heavy job.
// Manual only: copies the worker start command + opens Studios;
// Afraz pastes/runs it in his Studio. No auto-click/automation.
import { LIGHTNING_STUDIOS_URL } from './lightningRestart.mjs';
export const LIGHTNING_WORKER_RAW_URL='https://raw.githubusercontent.com/idatacoreinstitute-maker/axlion/main/runner/lightning-studio/worker.mjs';
export function lightningDeployPlan(){
 return {shared:true,manualOnly:true,autoClick:false,url:LIGHTNING_STUDIOS_URL,
  command:`curl -fsSL ${LIGHTNING_WORKER_RAW_URL} -o worker.mjs && LIGHTNING_WORKER_TOKEN=<paste-the-same-token-set-on-Render> PORT=10001 node worker.mjs`,
  note:'Shared by all Arkons/heavy jobs: paste the copied command in your Lightning Studio terminal, then set LIGHTNING_WORKER_URL + LIGHTNING_WORKER_TOKEN on Render. Axlion never auto-clicks Lightning.'};
}

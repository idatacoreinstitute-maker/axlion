// Server side of AstraOS split compute: Qwen does the AI calculation,
// deterministic engine validates + computes the draw list, device paints.
// Weak hardware -> mode remote-render (frame streaming, astraosRemote).
// No key / provider failure -> deterministic plan, honestly labelled
// aiUsed:false. Never fake an AI result.
import { AI_CALC_MODEL, pickMode, computeDesktop, computeBootPlan, validateCalcPlan } from '../../shared/splitCompute.mjs';
import { runProviderChain } from './providers.mjs';

export async function aiCalcPlan({ profile = {}, apps, env = process.env, fetchImpl = fetch, runChain = runProviderChain } = {}) {
  try {
    const { message, model, provider } = await runChain({
      env, fetchImpl, requestedModel: AI_CALC_MODEL, timeoutMs: 20_000,
      buildBody: (m) => ({
        model: m, temperature: 0.2, max_tokens: 300,
        messages: [
          { role: 'system', content: 'You are the AstraOS calculation lane. Reply ONLY JSON: {"density":"compact|comfortable|spacious","iconSize":32-72,"wallpaperHue":0-360,"animations":bool,"services":[names],"appOrder":[names]}. No geometry, no pixels.' },
          { role: 'user', content: `Device profile ${JSON.stringify(profile)}. Apps ${JSON.stringify(apps ?? [])}. Pick a fast, calm desktop plan.` },
        ],
      }),
    });
    const text = message?.content ?? '';
    const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    return { plan: validateCalcPlan(parsed), aiUsed: true, model, provider };
  } catch (err) {
    return { plan: validateCalcPlan({}), aiUsed: false, model: AI_CALC_MODEL, error: String(err?.message ?? err).slice(0, 200) };
  }
}

export async function splitCompute({ profile = {}, width, height, apps, userMode, env, fetchImpl, runChain } = {}) {
  const { mode, score, reason } = pickMode(profile, { userMode });
  if (mode === 'local') return { mode, score, reason, draw: null, note: 'Strong device: AstraOS runs locally as today.' };
  if (mode === 'remote-render') {
    return { mode, score, reason, draw: null, note: 'Below-grade hardware: server renders frames (dirty-tile stream), device decodes. Needs Lightning Studio host; not live yet.' };
  }
  const ai = await aiCalcPlan({ profile, apps, env, fetchImpl, runChain });
  const desktop = computeDesktop({ width, height, apps, plan: ai.plan });
  const boot = computeBootPlan({ score, plan: ai.plan });
  return { mode, score, reason, aiUsed: ai.aiUsed, model: ai.model, ...(ai.error ? { aiError: ai.error } : {}), boot, ...desktop };
}

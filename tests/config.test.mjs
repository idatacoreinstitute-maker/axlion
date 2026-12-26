import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  brandedConfigStatus, configStatus, firstEnv, resolveConfig,
} from '../netlify/lib/config.mjs';
import { collectQuota, quotaText } from '../netlify/lib/quota.mjs';
import { handler as statusHandler } from '../netlify/functions/status.mjs';

test('env fallback: supabase VITE twin, elastic alias, base url, kaggle pair', () => {
  const c = resolveConfig({
    VITE_SUPABASE_URL: 'https://x.supabase.co/',
    VITE_SUPABASE_ANON_KEY: 'anon',
    ELASTIC_EMAIL_API_KEY: 'e',
    VERCEL_URL: 'axlion-git.vercel.app',
    KAGGLE_USERNAME: 'u', KAGGLE_KEY: 'k',
  });
  assert.equal(c.supabaseUrl, 'https://x.supabase.co');
  assert.equal(c.supabaseUrlSource, 'VITE_SUPABASE_URL');
  assert.equal(c.supabaseAnonKeySource, 'VITE_SUPABASE_ANON_KEY');
  assert.equal(c.elasticApiKeySource, 'ELASTIC_EMAIL_API_KEY');
  assert.equal(c.baseUrl, 'https://axlion-git.vercel.app');
  assert.equal(c.kaggleReady, true);
  // Server names win over fallbacks; service role has no VITE twin.
  const c2 = resolveConfig({
    SUPABASE_URL: 'https://srv', VITE_SUPABASE_URL: 'https://vite',
    VITE_SUPABASE_SERVICE_ROLE_KEY: 'nope',
  });
  assert.equal(c2.supabaseUrl, 'https://srv');
  assert.equal(c2.supabaseServiceRoleKey, '');
  assert.deepEqual(firstEnv({}, ['A', 'B']), { name: null, value: '' });
});

test('config status is names-only and names Afraz step for every gap', () => {
  const env = {
    GROQ_API_KEY: 'sentinel-groq', KAGGLE_API_TOKEN: 'sentinel-kaggle',
    SUPABASE_SERVICE_ROLE_KEY: 'sentinel-service', AXLION_ACCESS_CODE: 'sentinel-code',
  };
  const status = configStatus(env);
  const branded = brandedConfigStatus(env);
  const blob = JSON.stringify({ status, branded });
  for (const secret of Object.values(env)) assert.ok(!blob.includes(secret), secret);
  for (const g of status.missing) {
    assert.ok(g.missingEnv.length > 0, g.id);
    assert.match(g.afrazStep, /Afraz step/, g.id);
  }
  const byId = Object.fromEntries(branded.map((m) => [m.id, m]));
  assert.equal(byId['axlion-dextram-3-2'].configured, true);
  assert.equal(byId['grolo-stillmin'].configured, true);
  assert.equal(byId['grolo-stillmin'].route, 'cluster');
  assert.equal(byId.sonaris.availability, 'unavailable');
  assert.equal(byId.sonaris.configured, false);
  assert.match(byId.sonaris.afrazStep, /approve downloading/);
  // Vono 0.2 Phase E approved; awaiting GPU runner, ElevenLabs external only.
  assert.equal(byId['grolo-vono'].availability, 'ready');
  assert.equal(byId['grolo-vono'].configured, false);
  assert.deepEqual(byId['grolo-vono'].missingEnv, ['VONO_RUNNER_URL', 'VONO_RUNNER_TOKEN']);
  assert.match(byId['grolo-vono'].afrazStep, /GPU runner/);
  assert.match(byId['grolo-vono'].underlyingLabel, /Own-voice LoRA/);
  assert.equal(status.groups.find((g) => g.id === 'elevenlabs').label,
    'External voice (not Vono)');
  assert.equal(byId.audion.configured, true);
  assert.equal(byId.veyra.route, 'browser');
  // Vexeno tiers: I-III chat on Groq, IV orchestra needs Groq too.
  assert.equal(byId['vexeno-i'].configured, true);
  assert.equal(byId['vexeno-ii'].route, 'comms');
  assert.equal(byId['vexeno-iii'].configured, true);
  assert.equal(byId['vexeno-iv'].route, 'cluster');
  assert.equal(byId['vexeno-iv'].configured, true);
  assert.match(brandedConfigStatus({}).find((m) => m.id === 'vexeno-iv').missingEnv[0], /GROQ_API_KEY.*GEMINI_API_KEY/);
  // Alt-only key configures chat brands: Groq is primary, not required.
  const altOnly = brandedConfigStatus({ GEMINI_API_KEY: 'y' });
  assert.equal(altOnly.find((m) => m.id === 'vexeno-iv').configured, true);
  const fallbackGroup = configStatus({ GEMINI_API_KEY: 'y' }).groups.find((g) => g.id === 'ai-fallback');
  assert.equal(fallbackGroup.configured, true);
  const noAlt = configStatus({ GROQ_API_KEY: 'x' }).groups.find((g) => g.id === 'ai-fallback');
  assert.equal(noAlt.configured, false);
  assert.match(noAlt.afrazStep, /GEMINI_API_KEY/);
});

test('status endpoint exposes config + branded, gated, no values', async () => {
  const old = { ...process.env };
  process.env.AXLION_ACCESS_CODE = 'test-code';
  process.env.GROQ_API_KEY = 'sentinel-groq';
  try {
    const noCode = await statusHandler({ httpMethod: 'GET', headers: {} });
    assert.equal(noCode.statusCode, 401);
    const ok = await statusHandler({
      httpMethod: 'GET', headers: { 'x-axlion-access-code': 'test-code' },
    });
    assert.equal(ok.statusCode, 200);
    assert.ok(!ok.body.includes('sentinel-groq'));
    assert.ok(!ok.body.includes('test-code'));
    const data = JSON.parse(ok.body);
    assert.equal(data.brandedModels.length, 24);
    assert.equal(data.stillmin.composerWired, true);
    assert.equal(data.sonaris.availability, 'unavailable');
    assert.equal(data.vono.availability, 'awaiting-runner');
    assert.equal(data.vono.label, 'Grolo Vono 0.2');
    assert.match(data.vono.note, /not Vono/);
    assert.match(data.externalVoice.note, /not Grolo Vono/);
    assert.ok(data.config.missing.every((g) => g.afrazStep));
  } finally {
    process.env = old;
  }
});

test('quota carries missing env + Afraz step, text form included', async () => {
  const q = await collectQuota({}, async () => { throw new Error('down'); });
  for (const s of q.services) {
    assert.equal(s.configured, false, s.id);
    assert.ok(s.missingEnv.length > 0, s.id);
    assert.match(s.afrazStep, /Afraz step/, s.id);
  }
  assert.match(quotaText(q), /Afraz step/);
  assert.ok(q.configMissing.length > 0);
});

test('no secret env names in browser source except publishable supabase', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
    + readFileSync(new URL('../src/ModelPicker.tsx', import.meta.url), 'utf8');
  // Env NAMES in missing-config UI are fine; values never are.
  assert.doesNotMatch(app, /import\.meta\.env\.(?!VITE_SUPABASE)/);
});

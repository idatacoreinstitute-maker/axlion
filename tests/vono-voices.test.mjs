import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  VONO_VOICES, AFRAZ_RECORDING_SCRIPT, AFRAZ_SAMPLE_GUIDE,
  defaultVonoVoice, resolveVonoVoice, validateVoiceSample,
} from '../shared/vonoVoices.mjs';

test('registry: Phase E default ready, others honest needs-sample, no fake samples', () => {
  assert.equal(defaultVonoVoice().id, 'vono-0-2');
  assert.equal(defaultVonoVoice().status, 'ready');
  for (const s of defaultVonoVoice().samples) {
    assert.ok(existsSync(new URL(`../public${s.url}`, import.meta.url)), s.url);
  }
  const afraz = VONO_VOICES.find((v) => v.id === 'afraz');
  assert.equal(afraz.status, 'sample-ready');
  assert.match(afraz.note, /34\.53 usable minutes/);
  assert.equal(afraz.mode, 'plain');
  assert.match(afraz.adapterSha256, /^13e24342/);
  assert.equal(afraz.consent, 'self-only');
  for (const v of VONO_VOICES.filter((x) => x.status !== 'ready')) {
    assert.deepEqual(v.samples, [], `${v.id} must not fake/public samples`);
    if (v.id !== 'afraz') assert.equal(v.adapterSha256, null);
  }
  const character = VONO_VOICES.find((v) => v.id === 'character');
  assert.equal(character.consent, 'explicit-consent-required');
});

test('resolve: ready stays, not-ready falls back honestly to default', () => {
  assert.equal(resolveVonoVoice('vono-0-2').fellBack, false);
  const r = resolveVonoVoice('afraz');
  assert.equal(r.fellBack, true);
  assert.equal(r.voice.id, 'vono-0-2');
  assert.equal(resolveVonoVoice('nope').voice.id, 'vono-0-2');
});

test('sample validation: consent, type, size, duration gates', () => {
  const good = { type: 'audio/wav', size: 100000, durationSeconds: 90, consent: true };
  assert.ok(validateVoiceSample(good).value.ok);
  assert.match(validateVoiceSample({ ...good, consent: false }).error, /Consent/);
  assert.match(validateVoiceSample({ ...good, type: 'image/png' }).error, /WAV/);
  assert.match(validateVoiceSample({ ...good, durationSeconds: 10 }).error, /Too short/);
  assert.match(validateVoiceSample({ ...good, durationSeconds: 600 }).error, /Too long/);
  assert.match(validateVoiceSample({ ...good, size: 99e6 }).error, /too big/);
  assert.ok(AFRAZ_RECORDING_SCRIPT.length >= 5);
  assert.equal(AFRAZ_SAMPLE_GUIDE.minSeconds, 30);
  assert.match(AFRAZ_SAMPLE_GUIDE.instructions, /private/);
});

test('UI: picker wired, script, consent, private IndexedDB, delete', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../src/VonoVoices.tsx', import.meta.url), 'utf8');
  assert.match(app, /<VonoVoices playSample=/);
  assert.match(ui, /AFRAZ_RECORDING_SCRIPT/);
  assert.match(ui, /clear permission/);
  assert.match(ui, /indexedDB\.open/);
  assert.match(ui, /Delete my sample/);
  assert.match(ui, /never\s+uploaded/);
  assert.match(ui, /no fake voice/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandedModelLabel, sanitizeProviderLabel, sanitizeProviderText, sanitizeChats, sanitizeSteps } from '../shared/providerLabel.mjs';

test('branded labels survive, raw persisted labels become backup route', () => {
  assert.equal(sanitizeProviderLabel('backup route answered'), 'backup route answered');
  assert.equal(sanitizeProviderLabel('Vexeno II · 3 calls'), 'Vexeno II · 3 calls');
  assert.equal(sanitizeProviderLabel('Dextram Forge 3.2 · 3 calls'), 'Dextram Forge 3.2 · 3 calls');
  assert.equal(sanitizeProviderLabel('Gemini'), 'backup route answered');
  assert.equal(sanitizeProviderLabel('Groq · openai/gpt-oss-120b'), 'backup route answered');
  assert.equal(sanitizeProviderLabel('NVIDIA NIM (trial)'), 'backup route answered');
  assert.equal(sanitizeProviderLabel('mystery'), undefined);
  assert.equal(sanitizeProviderLabel(''), undefined);
});

test('error/degraded text strips provider, model, env, url', () => {
  const out = sanitizeProviderText('Groq 429 for openai/gpt-oss-120b; set GROQ_API_KEY, see https://api.groq.com/x');
  assert.doesNotMatch(out, /groq|gpt-oss|GROQ_API_KEY|https/i);
  assert.match(out, /429/);
});

test('sanitizeChats rewrites persisted labels, keeps messages', () => {
  const [c] = sanitizeChats([{ id: '1', messages: [
    { id: 'a', providerLabel: 'Gemini' }, { id: 'b', providerLabel: 'Vexeno I · 1 call' }, { id: 'c' }] }]);
  assert.equal(c.messages[0].providerLabel, 'backup route answered');
  assert.equal(c.messages[1].providerLabel, 'Vexeno I · 1 call');
  assert.equal('providerLabel' in c.messages[2], false);
});

test('sanitizeSteps drops raw model/provider fields', () => {
  const [s] = sanitizeSteps([{ key: 'draft', label: 'Draft (Dextram)', model: 'qwen/x', providerLabel: 'Groq', error: 'Gemini down' }]);
  assert.equal(s.label, 'Draft (Dextram)');
  assert.equal('model' in s, false);
  assert.doesNotMatch(s.error, /gemini/i);
});

test('brandedModelLabel maps known ids, unknown stays honest backup', () => {
  assert.equal(brandedModelLabel('qwen/qwen3.8-27b'), 'Axlion Dextram 3.2');
  assert.equal(brandedModelLabel('openai/gpt-oss-120b'), 'Axlion Nemo 3.3');
  assert.equal(brandedModelLabel('gemini-helium'), 'Axlion Nemo 3.5');
  assert.equal(brandedModelLabel('some/fallback-model'), 'Axlion backup route');
  assert.equal(brandedModelLabel(undefined), 'Axlion backup route');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEPLOY_TARGETS, slugifyProject, validateDeployFiles,
  recommendTarget, planDeploy, deployArtifacts,
} from '../shared/dextramDeploy.mjs';

const staticApp = [{ path: 'index.html', content: '<title>Hi</title><h1>Hi</h1>' }];

test('targets cover vercel/pages options with free subdomains', () => {
  assert.deepEqual(DEPLOY_TARGETS.map((t) => t.domainSuffix),
    ['vercel.app', 'github.io', 'pages.dev', 'netlify.app']);
});

test('slugify is host-safe', () => {
  assert.equal(slugifyProject('My Cool App!! 2'), 'my-cool-app-2');
  assert.equal(slugifyProject(''), 'axlion-app');
});

test('secret scan blocks keys and .env, path jail blocks traversal', () => {
  const v = validateDeployFiles([
    { path: 'index.html', content: 'key gsk_abcdefghijklmnopqrstuvwxyz0123' },
    { path: '.env', content: 'X=1' },
    { path: '../evil.html', content: 'x' },
  ]);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('Groq API key')));
  assert.ok(v.errors.some((e) => e.includes('.env')));
  assert.ok(v.errors.some((e) => e.includes('Unsafe path')));
});

test('backend app is refused on static-only Pages, routed to Vercel', () => {
  const files = [...staticApp, { path: 'api/chat.mjs', content: 'process.env.GROQ_API_KEY' }];
  assert.equal(recommendTarget(validateDeployFiles(files)), 'vercel');
  const plan = planDeploy({ name: 'chatty', files, target: 'github-pages', approved: true });
  assert.equal(plan.status, 'invalid');
  assert.equal(plan.action, null);
});

test('approval gate: no action until Afraz approves', () => {
  const plan = planDeploy({ name: 'Snake Game', files: staticApp });
  assert.equal(plan.status, 'awaiting-approval');
  assert.equal(plan.action, null);
  assert.equal(plan.domain.host, 'snake-game.github.io');
  assert.match(plan.approvalQuestion, /Deploy "snake-game"/);
  const ready = planDeploy({ name: 'Snake Game', files: staticApp, target: 'vercel', approved: true });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.action.url, 'https://snake-game.vercel.app');
});

test('custom domain is bring-your-own, never bought', () => {
  const plan = planDeploy({ name: 'x', files: staticApp, customDomain: 'Example.COM', approved: true });
  assert.equal(plan.domain.kind, 'custom');
  assert.match(plan.domain.note, /never buys/);
});

test('host artifacts carry security headers; Pages honestly has none', () => {
  assert.match(deployArtifacts('vercel')[0].content, /X-Content-Type-Options/);
  assert.match(deployArtifacts('cloudflare-pages')[0].content, /nosniff/);
  assert.deepEqual(deployArtifacts('github-pages'), []);
});

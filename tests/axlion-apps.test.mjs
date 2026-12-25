import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculate } from '../shared/calculator.mjs';
import {
  APP_STATUSES, AXLION_APPS, appLabel, axlionApp, handoffsFor,
  normalizeStatus, searchApps, sidebarApps,
} from '../shared/axlionApps.mjs';

test('one registry: core first, unique views, valid handoffs', () => {
  const views = AXLION_APPS.map((a) => a.view);
  assert.equal(new Set(views).size, views.length);
  assert.deepEqual(views.slice(0, 4), ['comms', 'n4m', 'astraos', 'browser']);
  for (const app of AXLION_APPS) {
    assert.ok(app.label && app.glyph && app.hint && app.keywords, app.id);
    assert.ok(['core', 'create', 'astraos', 'system'].includes(app.group), app.id);
    for (const h of app.handoffs) assert.ok(axlionApp(h), `${app.id}->${h}`);
  }
  assert.equal(appLabel('linux'), 'AstraOS');
  assert.equal(appLabel('cluster'), 'Ironits');
  assert.ok(!sidebarApps().some((a) => a.view === 'comms'));
  assert.ok(handoffsFor('cluster').some((a) => a.view === 'browser'));
});

test('shared status language maps every feature wording', () => {
  assert.deepEqual(APP_STATUSES,
    ['Ready', 'Waiting', 'Working', 'Needs input', 'Needs attention', 'Done']);
  assert.equal(normalizeStatus('queued'), 'Waiting');
  assert.equal(normalizeStatus('rendering'), 'Working');
  assert.equal(normalizeStatus('Needs your input'), 'Needs input');
  assert.equal(normalizeStatus('failed'), 'Needs attention');
  assert.equal(normalizeStatus('completed'), 'Done');
  assert.equal(normalizeStatus(''), 'Ready');
  assert.equal(normalizeStatus('whatever'), 'Needs attention');
});

test('search + shell derive from registry, no second catalog', () => {
  assert.ok(searchApps('ironits').some((a) => a.view === 'cluster'));
  assert.ok(searchApps('arkon').some((a) => a.view === 'neois'));
  assert.equal(searchApps('').length, sidebarApps().length);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /from '..\/shared\/axlionApps\.mjs'/);
  assert.match(app, /const SIDEBAR_APPS = sidebarApps\(\)/);
  assert.match(app, /searchApps\(sidebarQuery\)/);
  assert.match(app, /\.\.\.AXLION_APPS\.map/);
  assert.doesNotMatch(app, /const SIDEBAR_APPS: \{ view: View/);
});

test('disassembled AstraOS features are sidebar apps', () => {
  for (const v of ['calculator', 'editor', 'snake', 'browser', 'files',
    'terminal', 'appstore', 'settings', 'animatus']) {
    assert.ok(sidebarApps().some((a) => a.view === v), v);
  }
  assert.ok(searchApps('calculator').some((a) => a.view === 'calculator'));
  assert.equal(calculate('12 * (3 + 4)').value, 84);
  assert.equal(calculate('1/0').ok, false);
  assert.equal(calculate('alert(1)').ok, false);
});

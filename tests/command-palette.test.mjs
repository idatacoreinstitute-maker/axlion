import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  filterPaletteItems,
  movePaletteIndex,
} from '../shared/commandPalette.mjs';

const items = [
  { id: 'new', label: 'New chat', hint: 'Start fresh', keywords: 'create' },
  { id: 'astraos', label: 'AstraOS', hint: 'Real Linux desktop', keywords: 'linux os' },
  { id: 'browser', label: 'Browser', hint: 'Alta web', keywords: 'web alta' },
  { id: 'chat-1', label: 'Grolo training plan', hint: 'Chat' },
];

test('palette: empty query keeps order and respects the limit', () => {
  assert.deepEqual(
    filterPaletteItems(items, '', 2).map((i) => i.id),
    ['new', 'astraos'],
  );
});

test('palette: every token must match, keywords and hints count', () => {
  assert.deepEqual(
    filterPaletteItems(items, 'linux desktop').map((i) => i.id),
    ['astraos'],
  );
  assert.deepEqual(filterPaletteItems(items, 'linux browser'), []);
});

test('palette: label-start matches rank before hint matches', () => {
  const ranked = filterPaletteItems(
    [
      { id: 'hint', label: 'Files', hint: 'chat exports' },
      { id: 'label', label: 'Chat settings', hint: 'Settings' },
    ],
    'chat',
  );
  assert.deepEqual(ranked.map((i) => i.id), ['label', 'hint']);
});

test('palette: arrow navigation wraps both ways', () => {
  assert.equal(movePaletteIndex(0, -1, 4), 3);
  assert.equal(movePaletteIndex(3, 1, 4), 0);
  assert.equal(movePaletteIndex(1, 1, 0), 0);
});

test('palette is wired: ⌘K toggle, sidebar button, lazy heavy views', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /\(e\.metaKey \|\| e\.ctrlKey\) && e\.key\.toLowerCase\(\) === 'k'/);
  assert.match(app, /Quick jump/);
  assert.match(app, /const Arkons = lazy\(\(\) => import\('\.\/Neois'\)\)/);
  assert.match(app, /const LinuxApp = lazy\(\(\) => import\('\.\/LinuxApp'\)\)/);
  assert.match(app, /<Suspense fallback=/);
});

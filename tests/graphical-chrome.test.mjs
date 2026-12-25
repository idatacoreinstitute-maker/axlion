import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const compose = readFileSync(new URL('../runner/graphical-chrome/docker-compose.yml', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../runner/graphical-chrome/README.md', import.meta.url), 'utf8');
test('graphical chrome lane: localhost-only, auth required, no auto-restart', () => {
  assert.match(compose, /127\.0\.0\.1:3000:3000/);
  assert.match(compose, /GRAPHICAL_CHROME_PASSWORD:\?/);
  assert.match(compose, /restart: "no"/);
  assert.match(compose, /shm_size: "2gb"/);
});
test('graphical chrome readme is honest about persistence and quota', () => {
  assert.match(readme, /not device-proven/);
  assert.match(readme, /No auto-restart bots/);
  assert.match(readme, /quota/);
});

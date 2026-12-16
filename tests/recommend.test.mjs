import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_CATALOG, dismissReco, emptyRecoState, inferTags, parseRecoState,
  recoSafeUrl, recommend, recordRecoEvent, resetReco,
} from '../shared/recommend.mjs';

const NOW = Date.UTC(2026, 11, 15, 12);

test('cold start returns starter picks with honest why', () => {
  const picks = recommend(emptyRecoState(), PAGE_CATALOG, { now: NOW });
  assert.equal(picks.length, 6);
  assert.match(picks[0].why, /Starter pick/);
});

test('learns locally: video visits boost YouTube with explanation', () => {
  let s = emptyRecoState();
  s = recordRecoEvent(s, { kind: 'page', id: 'https://www.youtube.com/watch?v=secret', title: 'YouTube video' }, NOW);
  s = recordRecoEvent(s, { kind: 'page', id: 'https://vimeo.com/123', title: 'Vimeo video' }, NOW);
  const picks = recommend(s, PAGE_CATALOG, { now: NOW });
  const yt = picks.find((p) => p.title === 'YouTube');
  assert.ok(yt, 'YouTube recommended');
  assert.match(yt.why, /video|You opened/);
});

test('privacy: query strings/tokens never stored', () => {
  assert.equal(recoSafeUrl('https://x.com/a?token=SECRET#frag'), 'https://x.com/a');
  const s = recordRecoEvent(emptyRecoState(),
    { kind: 'page', id: 'https://x.com/a?token=SECRET', title: 'x' }, NOW);
  assert.ok(!JSON.stringify(s).includes('SECRET'));
});

test('dismiss hides forever, reset clears, off returns nothing', () => {
  let s = dismissReco(emptyRecoState(), PAGE_CATALOG[0].id);
  assert.ok(!recommend(s, PAGE_CATALOG, { now: NOW }).some((p) => p.id === PAGE_CATALOG[0].id));
  s = resetReco(s);
  assert.equal(s.events.length, 0);
  assert.equal(s.dismissed.length, 0);
  assert.deepEqual(recommend({ ...s, enabled: false }, PAGE_CATALOG, { now: NOW }), []);
  // recording while off stores nothing
  const off = recordRecoEvent({ ...s, enabled: false },
    { kind: 'page', id: 'https://youtube.com', title: 'yt' }, NOW);
  assert.equal(off.events.length, 0);
});

test('AI invention signals steer CAD picks', () => {
  let s = emptyRecoState();
  s = recordRecoEvent(s, {
    kind: 'invention', id: 'ai-rocket', title: 'AI Rocket', weight: 2,
    tags: ['ai-invention', 'cad', 'cone', 'cylinder'],
  }, NOW);
  const candidates = [
    { id: 'cad-rocket', title: 'Rocket', tags: ['cad', 'cone', 'cylinder'] },
    { id: 'bio-heart', title: 'Heart', tags: ['biology', 'sphere'] },
  ];
  const picks = recommend(s, candidates, { now: NOW });
  assert.equal(picks[0].id, 'cad-rocket');
  assert.match(picks[0].why, /AI Rocket|cad/);
});

test('garbage storage parses safely, caps hold, tags inferred', () => {
  assert.deepEqual(parseRecoState('junk'), emptyRecoState());
  assert.deepEqual(parseRecoState(null), emptyRecoState());
  assert.ok(inferTags('github javascript docs').includes('code'));
  let s = emptyRecoState();
  for (let i = 0; i < 400; i++) {
    s = recordRecoEvent(s, { kind: 'page', id: `https://e${i}.com`, title: 'e' }, NOW + i * 700_000);
  }
  assert.ok(s.events.length <= 300);
});

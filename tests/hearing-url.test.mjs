import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyHearingUrl, parsePlaylist, extractEmbeddedAudio } from '../shared/hearingUrl.mjs';
import { fetchHearingAudio } from '../netlify/lib/hearingUrl.mjs';

const fakeRes = (body, ct, status = 200, headers = {}) => new Response(body, {
  status, headers: { 'content-type': ct, ...headers },
});

test('classify: blocked platforms named, audio/playlist/hls/page', () => {
  assert.deepEqual(classifyHearingUrl('https://www.youtube.com/watch?v=x'), { kind: 'blocked', platform: 'YouTube' });
  assert.equal(classifyHearingUrl('https://open.spotify.com/track/x').platform, 'Spotify');
  assert.equal(classifyHearingUrl('https://example.com/song.mp3').kind, 'audio');
  assert.equal(classifyHearingUrl('https://example.com/IMG_7204.MOV').kind, 'video');
  assert.equal(classifyHearingUrl('https://example.com/clip.m4v?dl=1').kind, 'video');
  assert.equal(classifyHearingUrl('https://example.com/clip.mp4').kind, 'video'); // screen recording: extract, don't assume audio
  assert.equal(classifyHearingUrl('https://radio.example.com/live.m3u').kind, 'playlist');
  assert.equal(classifyHearingUrl('https://example.com/live.m3u8').kind, 'hls');
  assert.equal(classifyHearingUrl('https://example.com/episode').kind, 'page');
  assert.equal(classifyHearingUrl('not a url').kind, 'invalid');
});

test('playlist + embedded extraction', () => {
  assert.equal(parsePlaylist('#EXTM3U\n#EXTINF:-1,Radio\nhttps://r.example.com/stream.mp3\n', 'https://x.example.com/a.m3u'),
    'https://r.example.com/stream.mp3');
  assert.equal(parsePlaylist('[playlist]\nFile1=/stream\n', 'https://x.example.com/a.pls'), 'https://x.example.com/stream');
  assert.equal(extractEmbeddedAudio('<meta property="og:audio" content="/ep.mp3">', 'https://x.example.com/post'),
    'https://x.example.com/ep.mp3');
  assert.equal(extractEmbeddedAudio('<audio controls><source src="a.ogg"></audio>', 'https://x.example.com/p/'),
    'https://x.example.com/p/a.ogg');
  assert.equal(extractEmbeddedAudio('<p>no audio</p>', 'https://x.example.com/'), null);
});

test('fetch: direct audio, playlist->stream, page->embedded', async () => {
  const audio = new Uint8Array([1, 2, 3, 4]);
  let r = await fetchHearingAudio('https://cdn.example.com/s.mp3',
    async () => fakeRes(audio, 'audio/mpeg'));
  assert.equal(r.bytes, 4); assert.equal(r.contentType, 'audio/mpeg');

  const routes = {
    'https://r.example.com/live.m3u': () => fakeRes('#EXTM3U\nhttps://r.example.com/stream.mp3', 'audio/x-mpegurl'),
    'https://r.example.com/stream.mp3': () => fakeRes(audio, 'audio/mpeg'),
    'https://blog.example.com/post': () => fakeRes('<audio src="/ep.mp3"></audio>', 'text/html'),
    'https://blog.example.com/ep.mp3': () => fakeRes(audio, 'audio/mpeg'),
  };
  r = await fetchHearingAudio('https://r.example.com/live.m3u', async (u) => routes[u]());
  assert.equal(r.sourceUrl, 'https://r.example.com/stream.mp3');
  r = await fetchHearingAudio('https://blog.example.com/post', async (u) => routes[u]());
  assert.equal(r.sourceUrl, 'https://blog.example.com/ep.mp3');
});

test('fetch: honest refusals + SSRF guard on redirects', async () => {
  await assert.rejects(fetchHearingAudio('https://youtu.be/x', async () => { throw new Error('must not fetch'); }),
    /YouTube blocks audio extraction/);
  await assert.rejects(fetchHearingAudio('https://example.com/live.m3u8', async () => fakeRes('', 'x')),
    /HLS/);
  await assert.rejects(fetchHearingAudio('http://169.254.169.254/latest/meta-data/', async () => fakeRes('', 'x')),
    /Blocked host/);
  await assert.rejects(fetchHearingAudio('https://example.com/s.mp3',
    async () => fakeRes('', 'text/html', 302, { location: 'http://127.0.0.1/admin' })), /Blocked host/);
  await assert.rejects(fetchHearingAudio('https://example.com/page',
    async () => fakeRes('<p>hi</p>', 'text/html')), /No audio found/);
});

test('wiring: gated endpoint + UI URL input', () => {
  const fn = readFileSync(new URL('../netlify/functions/hearing-url.mjs', import.meta.url), 'utf8');
  assert.match(fn, /accessGate/);
  const api = readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8');
  assert.match(api, /'hearing-url': hearingUrl/);
  const ui = readFileSync(new URL('../src/Hearing.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Hear URL/);
  assert.match(ui, /block extraction/);
});

test('fetch: MOV/MP4 video bytes pass through for on-device extraction', async () => {
  const video = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
  let r = await fetchHearingAudio('https://cdn.example.com/IMG_7204.MOV',
    async () => fakeRes(video, 'video/quicktime'));
  assert.equal(r.contentType, 'video/quicktime'); assert.equal(r.bytes, 8);
  r = await fetchHearingAudio('https://cdn.example.com/clip.mp4',
    async () => fakeRes(video, 'video/mp4'));
  assert.equal(r.contentType, 'video/mp4');
});

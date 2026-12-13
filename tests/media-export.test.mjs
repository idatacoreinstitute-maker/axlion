// MP4/WebP export tests: animated WebP muxer structure (RIFF/VP8X/
// ANIM/ANMF, durations, loop, padding), guards, Grolo sampling plan,
// recorder mime picking, filename slugging, and UI wiring presence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  GROLO_WEBP_MAX_FRAMES,
  MP4_RECORDER_CANDIDATES,
  WEBP_MAX_FRAMES,
  exportFileName,
  extractWebpFrameBitstream,
  muxAnimatedWebp,
  parseWebpChunks,
  pickRecorderMimeType,
  planWebpSampling,
  scaledDimensions,
} from '../src/mediaExport.ts';

/** Build a minimal still WebP: RIFF/WEBP + one VP8 chunk of `payload`. */
function stillWebp(payload, fourcc = 'VP8 ') {
  const chunk = new Uint8Array(8 + payload.length + (payload.length % 2));
  chunk.set([...fourcc].map((c) => c.charCodeAt(0)), 0);
  new DataView(chunk.buffer).setUint32(4, payload.length, true);
  chunk.set(payload, 8);
  const out = new Uint8Array(12 + chunk.length);
  out.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0);
  new DataView(out.buffer).setUint32(4, 4 + chunk.length, true);
  out.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8);
  out.set(chunk, 12);
  return out;
}

const u24 = (bytes, offset) =>
  bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);

test('muxer builds RIFF/VP8X/ANIM/ANMF with durations and loop', () => {
  const frames = [
    { stillWebp: stillWebp(Uint8Array.of(1, 2, 3, 4)), durationMs: 200 },
    { stillWebp: stillWebp(Uint8Array.of(5, 6, 7)), durationMs: 350 }, // odd payload
    { stillWebp: stillWebp(Uint8Array.of(9, 9), 'VP8L'), durationMs: 1000 },
  ];
  const out = muxAnimatedWebp({ width: 320, height: 180, frames, loopCount: 3 });
  assert.equal(String.fromCharCode(...out.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...out.slice(8, 12)), 'WEBP');
  // RIFF size = file size - 8.
  assert.equal(new DataView(out.buffer, out.byteOffset).getUint32(4, true), out.length - 8);

  const chunks = parseWebpChunks(out);
  assert.deepEqual(chunks.map((c) => c.fourcc), ['VP8X', 'ANIM', 'ANMF', 'ANMF', 'ANMF']);

  const vp8x = chunks[0].data;
  assert.equal(vp8x.length, 10);
  assert.ok(vp8x[0] & 0x02, 'animation flag set');
  assert.ok(vp8x[0] & 0x10, 'alpha flag set (VP8L frame present)');
  assert.equal(u24(vp8x, 4), 319);
  assert.equal(u24(vp8x, 7), 179);

  const anim = chunks[1].data;
  assert.equal(anim.length, 6);
  assert.deepEqual([...anim.slice(0, 4)], [255, 255, 255, 255]); // BGRA white
  assert.equal(anim[4] | (anim[5] << 8), 3); // loop count

  const durations = chunks.slice(2).map((c) => u24(c.data, 12));
  assert.deepEqual(durations, [200, 350, 1000]);
  for (const anmf of chunks.slice(2)) {
    assert.equal(u24(anmf.data, 0), 0); // frame X / 2
    assert.equal(u24(anmf.data, 3), 0); // frame Y / 2
    assert.equal(u24(anmf.data, 6), 319);
    assert.equal(u24(anmf.data, 9), 179);
    assert.equal(anmf.data[15], 0x01); // disposal: background
  }
  // Frame bitstreams survive verbatim inside ANMF.
  const firstBitstream = parseWebpChunks(
    new Uint8Array([...stillWebp(Uint8Array.of(0)).slice(0, 12), ...chunks[2].data.slice(16)]),
  );
  assert.equal(firstBitstream[0].fourcc, 'VP8 ');
  assert.deepEqual([...firstBitstream[0].data], [1, 2, 3, 4]);
  const thirdBitstream = parseWebpChunks(
    new Uint8Array([...stillWebp(Uint8Array.of(0)).slice(0, 12), ...chunks[4].data.slice(16)]),
  );
  assert.equal(thirdBitstream[0].fourcc, 'VP8L');
});

test('muxer defaults to infinite loop and no alpha flag for VP8-only', () => {
  const out = muxAnimatedWebp({
    width: 16, height: 16,
    frames: [{ stillWebp: stillWebp(Uint8Array.of(1, 2)), durationMs: 100 }],
  });
  const chunks = parseWebpChunks(out);
  assert.equal(chunks[0].data[0], 0x02);
  assert.equal(chunks[1].data[4] | (chunks[1].data[5] << 8), 0);
});

test('muxer guards error exactly', () => {
  const frame = { stillWebp: stillWebp(Uint8Array.of(1)), durationMs: 100 };
  assert.throws(() => muxAnimatedWebp({ width: 16, height: 16, frames: [] }), /at least one frame/);
  assert.throws(
    () => muxAnimatedWebp({ width: 16, height: 16, frames: Array(WEBP_MAX_FRAMES + 1).fill(frame) }),
    /capped at 240 frames/,
  );
  assert.throws(() => muxAnimatedWebp({ width: 0, height: 16, frames: [frame] }), /out of range/);
  assert.throws(
    () => muxAnimatedWebp({ width: 16, height: 16, frames: [frame], loopCount: -1 }),
    /loop count/,
  );
  assert.throws(
    () => muxAnimatedWebp({ width: 16, height: 16, frames: [{ stillWebp: Uint8Array.of(1, 2, 3), durationMs: 1 }] }),
    /Not a WebP file/,
  );
  // Already-animated input is rejected, not double-wrapped.
  const animated = muxAnimatedWebp({ width: 16, height: 16, frames: [frame] });
  assert.throws(() => extractWebpFrameBitstream(animated), /already an animated WebP/);
  assert.throws(
    () => extractWebpFrameBitstream(stillWebp(Uint8Array.of(1), 'ICCP')),
    /no VP8\/VP8L image chunk/,
  );
});

test('Grolo WebP sampling plan caps fps and frames', () => {
  const ten = planWebpSampling(10);
  assert.equal(ten.frameCount, 80);
  assert.equal(ten.durationMs, 125);
  assert.equal(ten.timestamps.length, 80);
  assert.equal(ten.timestamps[0], 0);
  assert.ok(ten.timestamps[79] < 10);
  const twenty = planWebpSampling(20, 12);
  assert.equal(twenty.frameCount, GROLO_WEBP_MAX_FRAMES);
  assert.ok(twenty.fps <= 8);
  assert.equal(planWebpSampling(0.2).frameCount, 2);
  assert.throws(() => planWebpSampling(0), /known duration/);
  assert.throws(() => planWebpSampling(Number.NaN), /known duration/);
  assert.deepEqual(scaledDimensions(720, 480, 640), { width: 640, height: 427 });
  assert.deepEqual(scaledDimensions(320, 240, 640), { width: 320, height: 240 });
});

test('recorder mime picker and filename slugging', () => {
  assert.equal(
    pickRecorderMimeType(MP4_RECORDER_CANDIDATES, (m) => m === 'video/mp4'),
    'video/mp4',
  );
  assert.equal(pickRecorderMimeType(MP4_RECORDER_CANDIDATES, () => false), null);
  assert.equal(
    pickRecorderMimeType(MP4_RECORDER_CANDIDATES, () => { throw new Error('nope'); }),
    null,
  );
  assert.equal(exportFileName('Animatus — Cat Chase!', 'mp4'), 'animatus-cat-chase.mp4');
  assert.equal(exportFileName('***', 'webp'), 'axlion-export.webp');
  assert.equal(exportFileName('grolo-a man walks a cat', '.mp4'), 'grolo-a-man-walks-a-cat.mp4');
});

test('Animatus and Grolo export UI wiring is present', async () => {
  const animatus = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(animatus, /Download MP4/);
  assert.match(animatus, /Download WebP/);
  assert.match(animatus, /Download WebM/);
  assert.match(animatus, /MP4 export is not supported in this browser/);
  assert.match(animatus, /muxAnimatedWebp/);
  // Clean view preserved: editing center still hidden by default.
  assert.match(animatus, /editingCenterOpen, setEditingCenterOpen\] = useState\(false\)/);
  assert.match(animatus, /Duration \(seconds\)/);

  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /Export MP4/);
  assert.match(app, /Export WebP/);
  assert.match(app, /downloadOriginalMp4/);
  assert.match(app, /videoToAnimatedWebpBlob/);
  // Grolo export only under finished clips with a playable URL.
  assert.match(app, /job\.status === 'done' && job\.videoUrl/);
  assert.match(app, /file\.kind === 'video' && file\.videoUrl/);
});

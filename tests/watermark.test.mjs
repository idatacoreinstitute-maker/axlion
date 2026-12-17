// Grolo watermark: every video postprocess + Stillmin flag.
// Mocked/source tests only — no Kaggle push, no GPU spend.
import test from 'node:test';
import assert from 'node:assert/strict';

import { transformNotebook } from '../netlify/lib/grolo.mjs';
import { buildStillminNotebook } from '../netlify/lib/stillmin.mjs';
import {
  GROLO_WATERMARK_METADATA,
  GROLO_WATERMARK_TEXT,
  STILLMIN_WATERMARK_TEXT,
  buildGroloWatermarkCell,
} from '../netlify/lib/watermark.mjs';
import { handler as appStatus } from '../netlify/functions/status.mjs';
import { validateGroloRequest } from '../shared/groloValidation.mjs';
import { validateStillminRequest } from '../shared/stillminValidation.mjs';
import { readFileSync } from 'node:fs';

function fixtureNotebook() {
  const gen = [
    'PROMPT = (',
    '    "a cat"',
    ')',
    'steps = 4',
    'for _aw, _ah, _afr, _label, _seed in ((832, 480, 81, "seg1", 42), (832, 480, 81, "seg2", 43)):',
    '    pass',
    '_delivered_label = "stitched_2x81f" if len(segments) == 2 else segments[0][0]',
    '    NARRATION = ("Welcome.")',
    '    OUTRO = "That was Grolo."',
    '    STEP_LINES = {"load": "Loading."}',
    '    _wavs = {}',
    '    _speech_items = [("narration", NARRATION)]',
    '        if elevenlabs_available:',
    '            pass',
    '            speech_provider = "Microsoft Edge neural AI voices"',
    '            audio_model = "Edge neural external AI human speech"',
  ].join('\n');
  return {
    nbformat: 4, nbformat_minor: 5, metadata: {},
    cells: [{ cell_type: 'code', execution_count: 1, metadata: {}, outputs: [], source: gen }],
  };
}
const params = {
  GROLO_PROMPT: 'a cat', GROLO_DURATION_SECONDS: 10,
  GROLO_MAX_DURATION_SECONDS: 20, GROLO_STEPS: 4,
  GROLO_DIALOGUE: '', GROLO_JOB_ID: 'grolo_test',
};

test('watermark cell: every mp4, tasteful pill, metadata, fail closed', () => {
  const cell = buildGroloWatermarkCell();
  assert.match(cell, /_wm_os\.walk\(_wm_root\)/);
  assert.match(cell, /endswith\("\.mp4"\)/);
  assert.match(cell, /overlay=W-w-/);
  assert.match(cell, /H-h-/);
  assert.ok(cell.includes(`_WM_LABEL = "${GROLO_WATERMARK_TEXT}"`));
  assert.ok(cell.includes(GROLO_WATERMARK_METADATA));
  assert.match(cell, /grolo_watermark=/);
  assert.match(cell, /already-watermarked/);
  assert.match(cell, /refusing to deliver unwatermarked video/);
  assert.match(cell, /grolo-watermark-report\.json/);
  // Tasteful sizing: ~4% of frame height, semi-transparent pill + text.
  assert.match(cell, /0\.042/);
  assert.match(cell, /fill=\(12, 12, 16, 72\)/);
  assert.match(cell, /fill=\(255, 255, 255, 184\)/);
  // Audio is copied untouched, never re-encoded or dropped.
  assert.match(cell, /"-map", "0:a\?"/);
  assert.match(cell, /"-c:a", "copy"/);
});

test('transform appends exactly one watermark cell last, idempotent', () => {
  const first = transformNotebook(fixtureNotebook(), params);
  const last = first.cells[first.cells.length - 1];
  assert.equal(last.metadata.axlion_grolo_watermark, true);
  assert.equal(first.cells.filter((c) => c.metadata?.axlion_grolo_watermark).length, 1);
  const second = transformNotebook(first, { ...params, GROLO_JOB_ID: 'grolo_next' });
  assert.equal(second.cells.filter((c) => c.metadata?.axlion_grolo_watermark).length, 1);
  assert.equal(second.cells[second.cells.length - 1].metadata.axlion_grolo_watermark, true);
  assert.equal(second.cells.filter((c) => c.metadata?.axlion_grolo_params).length, 1);
});

test('stillmin flagged: pill burned in before save + PNG text chunks', () => {
  const nb = buildStillminNotebook({
    prompt: 'a cat', width: 832, height: 480, seed: 42, steps: 9, jobId: 'stillmin_x',
  });
  const src = nb.cells[0].source;
  const watermarkAt = src.indexOf(`_grolo_watermark_image(image, "${STILLMIN_WATERMARK_TEXT}")`);
  const saveAt = src.indexOf('image.save("/kaggle/working/stillmin.png", pnginfo=_pnginfo)');
  assert.ok(watermarkAt > -1 && saveAt > watermarkAt, 'watermark must run before save');
  assert.match(src, /PngInfo/);
  assert.ok(src.includes(`add_text("grolo_watermark", "${STILLMIN_WATERMARK_TEXT}")`));
  assert.ok(src.includes(GROLO_WATERMARK_METADATA));
  assert.ok(src.includes(`"watermark": "${STILLMIN_WATERMARK_TEXT}"`));
});

test('status names the watermark for Grolo and Stillmin', async () => {
  process.env.AXLION_ACCESS_CODE = 'test-code';
  const res = await appStatus({
    httpMethod: 'GET', headers: { 'x-axlion-access-code': 'test-code' },
  });
  const data = JSON.parse(res.body);
  assert.equal(data.grolo.watermark.text, 'Grolo');
  assert.match(data.grolo.watermark.appliedTo, /every MP4/);
  assert.equal(data.stillmin.watermark.text, 'Grolo Stillmin');
  assert.equal(data.grolo.watermark.optional, true);
  assert.equal(data.grolo.watermark.defaultOn, true);
  assert.equal(data.stillmin.watermark.defaultOn, true);
});


test('watermark optional: default on, explicit false off, garbage rejected', () => {
  assert.equal(validateGroloRequest({ prompt: 'cat' }).value.watermark, true);
  assert.equal(validateGroloRequest({ prompt: 'cat', watermark: false }).value.watermark, false);
  assert.match(validateGroloRequest({ prompt: 'cat', watermark: 'off' }).error, /true or false/);
  assert.equal(validateStillminRequest({ prompt: 'cat' }).value.watermark, true);
  assert.equal(validateStillminRequest({ prompt: 'cat', watermark: false }).value.watermark, false);
  assert.match(validateStillminRequest({ prompt: 'cat', watermark: 0 }).error, /true or false/);
});

test('watermark off omits Grolo cell and Stillmin pill/metadata', () => {
  const off = transformNotebook(fixtureNotebook(), { ...params, GROLO_WATERMARK: false });
  assert.equal(off.cells.filter((c) => c.metadata?.axlion_grolo_watermark).length, 0);
  const nb = buildStillminNotebook({
    prompt: 'a cat', width: 832, height: 480, seed: 42, steps: 9, jobId: 'stillmin_x', watermark: false,
  });
  const src = nb.cells[0].source;
  assert.doesNotMatch(src, /_grolo_watermark_image|add_text\(.grolo_watermark|\"Grolo Stillmin\"/);
  assert.match(src, /image\.save\("\/kaggle\/working\/stillmin\.png"\)/);
  assert.match(src, /"watermark": False/);
});

test('Settings toggle default on and wired to both submits', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /groloWatermark: true/);
  assert.match(app, /checked=\{prefs\.groloWatermark !== false\}/);
  assert.match(app, /Grolo watermark \(bottom-right pill/);
  assert.match(app, /watermark: next\.watermark !== false/);
  assert.match(app, /watermark: checked\.value\.watermark/);
});

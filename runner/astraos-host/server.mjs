// AstraOS pre-hosted desktop host — runs INSIDE the Lightning Studio.
// Zero-dep Node. Serves session state + dirty-tile frame stream (SSE)
// + sanitized input queue. Capture/encode is an adapter: point
// ASTRAOS_CAPTURE_CMD at a command that writes raw RGBA frames
// (width*height*4 bytes) to stdout, e.g. an Xvfb screenshot loop or
// QEMU screendump converter. Without it the host honestly reports
// state=booting/no-capture instead of faking a desktop.
//
// Auth: ASTRAOS_HOST_TOKEN (invented by Muse, set on Studio + Vercel;
// never the Axlion gate code). Client gets a short-lived session from
// Axlion server after the gate; host only ever sees this token.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { dirtyTiles, sanitizeInput, restartPlan } from '../../shared/astraosRemote.mjs';

const PORT = Number(process.env.PORT || 8791);
const TOKEN = process.env.ASTRAOS_HOST_TOKEN || '';
const WIDTH = Number(process.env.ASTRAOS_WIDTH || 1024);
const HEIGHT = Number(process.env.ASTRAOS_HEIGHT || 768);
const startedAt = Date.now();

let prevFrame = null;
let frameSeq = 0;
let lastFrameAt = 0;
const sseClients = new Set();
const inputQueue = [];

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) res.write(payload);
}

export function ingestFrame(rgba) {
  const diff = dirtyTiles(prevFrame, rgba, WIDTH, HEIGHT);
  prevFrame = Buffer.from(rgba);
  frameSeq += 1;
  lastFrameAt = Date.now();
  // Prototype sends tile metadata only; production encoder attaches
  // per-tile WebP/PNG bytes (base64) for `diff.tiles`.
  broadcast('frame', { seq: frameSeq, at: lastFrameAt, ...diff });
  return diff;
}

function startCapture() {
  const cmd = process.env.ASTRAOS_CAPTURE_CMD;
  if (!cmd) return false;
  const child = spawn('sh', ['-c', cmd], { stdio: ['ignore', 'pipe', 'inherit'] });
  const frameBytes = WIDTH * HEIGHT * 4;
  let buf = Buffer.alloc(0);
  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= frameBytes) {
      ingestFrame(buf.subarray(0, frameBytes));
      buf = buf.subarray(frameBytes);
    }
  });
  child.on('exit', (code) => broadcast('state', { state: 'booting', reason: `capture exited ${code}` }));
  return true;
}

const captureRunning = startCapture();

function authed(req) {
  return TOKEN && req.headers.authorization === `Bearer ${TOKEN}`;
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (url.pathname === '/healthz') {
    return json(200, {
      ok: true, service: 'astraos-host', configured: !!TOKEN,
      capture: captureRunning, frameSeq, lastFrameAt,
      state: captureRunning && frameSeq > 0 ? 'streaming' : 'booting',
      restart: restartPlan({ sessionStartedAt: startedAt }),
    });
  }
  if (!authed(req)) return json(401, { error: 'unauthorized' });

  if (url.pathname === '/stream' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`event: state\ndata: ${JSON.stringify({ state: frameSeq > 0 ? 'streaming' : 'booting', width: WIDTH, height: HEIGHT })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (url.pathname === '/input' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 65536) return json(413, { error: 'too large' }); }
    let events;
    try { events = JSON.parse(body).events; } catch { return json(400, { error: 'bad json' }); }
    if (!Array.isArray(events)) return json(400, { error: 'events array required' });
    const clean = events.map((e) => sanitizeInput(e, { width: WIDTH, height: HEIGHT })).filter(Boolean).slice(0, 100);
    inputQueue.push(...clean);
    // Production: drain queue into xdotool / QEMU monitor here.
    return json(200, { accepted: clean.length, queued: inputQueue.length });
  }

  return json(404, { error: 'not found' });
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(PORT, () => console.log(`astraos-host on :${PORT} capture=${captureRunning}`));
}

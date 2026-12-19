#!/usr/bin/env node
// AstraOS click regression harness — PERMANENT. Run after EVERY
// guest/host pointer, kernel, initrd, SW, or asset-version change:
//
//   node scripts/astraos-click-regression.mjs
//
// Boots the real tiny guest in real v86 (Node, fetch net like the
// device default) and clicks the dock with the exact host sequence
// LinuxApp sends: throttled absolute moves, down = absolute +
// click[fff] + click[tff], up = absolute + click[fff]. Covers the
// three historical killers: pointermove flood, missed-up stuck
// button, and deliberate slow clicks. Exits 1 if any click is lost.
//
// Paths default to the sibling checkouts; override with env:
//   V86_DIR, TINY_DIR
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const V86_DIR = process.env.V86_DIR
  || join(homedir(), 'workspace/axlion-linux-image/tools/v86npm');
const TINY_DIR = process.env.TINY_DIR
  || join(homedir(), 'workspace/tiny-os/build32');
const { V86 } = await import(join(V86_DIR, 'package/build/libv86.mjs'));
const buf = (p) => {
  const b = readFileSync(p);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

let serial = '';
const emu = new V86({
  wasm_path: join(V86_DIR, 'package/build/v86.wasm'),
  memory_size: 1024 * 1024 * 1024,
  vga_memory_size: 8 * 1024 * 1024,
  bios: { buffer: buf(join(V86_DIR, 'seabios.bin')) },
  vga_bios: { buffer: buf(join(V86_DIR, 'vgabios.bin')) },
  bzimage: { buffer: buf(join(TINY_DIR, 'bzImage32')) },
  initrd: { buffer: buf(join(TINY_DIR, 'initrd32.cpio.xz')) },
  cmdline: 'console=ttyS0 quiet loglevel=3 video=Virtual-1:1280x720 astra_host_cursor=1',
  net_device: { type: 'virtio', relay_url: 'fetch', cors_proxy: 'https://axlion.vercel.app/api/netproxy?url=' },
  filesystem: {},
  autostart: true,
  disable_mouse: true,
});
emu.add_listener('serial0-output-byte', (b) => { serial += String.fromCharCode(b); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clicks = () => (serial.match(/ASTRA_CLICK/g) || []).length;

const t0 = Date.now();
while (!serial.includes('ASTRA_DESKTOP_UP') && Date.now() - t0 < 90000) await sleep(200);
if (!serial.includes('ASTRA_DESKTOP_UP')) {
  console.error('FAIL: desktop never came up');
  process.exit(1);
}
await sleep(1500);

let failures = 0;
async function click(gx, gy, label, flood = 0) {
  const before = clicks();
  for (let i = 0; i < flood; i++) {
    emu.bus.send('mouse-absolute', [gx - 50 + (i % 50), gy, 1280, 720]);
    if (i % 10 === 0) await sleep(5);
  }
  emu.bus.send('mouse-absolute', [gx, gy, 1280, 720]);
  emu.bus.send('mouse-click', [false, false, false]);
  emu.bus.send('mouse-click', [true, false, false]);
  await sleep(120);
  emu.bus.send('mouse-absolute', [gx, gy, 1280, 720]);
  emu.bus.send('mouse-click', [false, false, false]);
  // Guest frame loop can take >800ms on v86 (full heal redraw);
  // wait up to 4s for the click to land before calling it lost.
  for (let i = 0; i < 40 && clicks() === before; i++) await sleep(100);
  const ok = clicks() > before;
  console.log(`${ok ? 'ok' : 'FAIL'} ${label} (${before} -> ${clicks()})`);
  if (!ok) failures++;
}

await click(441, 681, 'dock deliberate');
await click(497, 681, 'dock second');
await click(553, 681, 'dock after 300-move flood', 300);
await click(609, 681, 'dock after flood');
// Missed-up: press with no release, then a normal host click must
// still register (forced fresh edge + guest every-down-clicks).
emu.bus.send('mouse-absolute', [665, 681, 1280, 720]);
emu.bus.send('mouse-click', [true, false, false]);
await sleep(300);
await click(665, 681, 'dock after missed-up');
await click(50, 14, 'menu-bar logo');

console.log(serial.split('\n').filter((l) => l.startsWith('ASTRA')).join('\n'));
emu.stop();
if (failures) {
  console.error(`FAIL: ${failures} click(s) lost`);
  process.exit(1);
}
console.log('PASS: all AstraOS clicks landed');

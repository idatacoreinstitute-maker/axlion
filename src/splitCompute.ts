// Client half of AstraOS split compute: measure device, ask server
// (Qwen calculation lane) for a draw list, paint it. Painting only —
// no layout math beyond applying ops. Weak device: server says
// remote-render and the frame stream takes over (not wired yet).
export interface DeviceProfile { cores: number; memoryGb: number; benchMs: number; fps: number }

export function measureDevice(): DeviceProfile {
  const t0 = performance.now();
  let x = 0;
  for (let i = 0; i < 200_000; i++) x += Math.sqrt(i % 997);
  const benchMs = Math.max(1, performance.now() - t0);
  if (x === -1) console.log(x); // keep loop honest
  return {
    cores: navigator.hardwareConcurrency || 4,
    memoryGb: (navigator as { deviceMemory?: number }).deviceMemory || 4,
    benchMs: Math.round(benchMs * 4), // scale to shared scorer's loop
    fps: 60,
  };
}

type DrawOp = { op: string; [k: string]: unknown };

export function paintDrawList(ctx: CanvasRenderingContext2D, draw: DrawOp[], clock = new Date()) {
  for (const d of draw) {
    if (d.op === 'wallpaper') {
      const g = ctx.createLinearGradient(0, 0, 0, Number(d.height));
      g.addColorStop(0, `hsl(${d.hue} 45% 82%)`);
      g.addColorStop(1, `hsl(${d.hue} 40% 68%)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, Number(d.width), Number(d.height));
    } else if (d.op === 'taskbar') {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(Number(d.x), Number(d.y), Number(d.width), Number(d.height));
    } else if (d.op === 'start-button') {
      ctx.fillStyle = '#3b82f6';
      ctx.beginPath();
      ctx.roundRect(Number(d.x), Number(d.y), Number(d.width), Number(d.height), 10);
      ctx.fill();
    } else if (d.op === 'clock') {
      ctx.fillStyle = '#1f2937';
      ctx.font = '14px system-ui';
      ctx.fillText(clock.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), Number(d.x), Number(d.y));
    } else if (d.op === 'icon') {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.roundRect(Number(d.x), Number(d.y), Number(d.size), Number(d.size), 12);
      ctx.fill();
      ctx.fillStyle = '#111827';
      ctx.font = '12px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(String(d.app), Number(d.x) + Number(d.size) / 2, Number(d.labelY));
      ctx.textAlign = 'left';
    }
  }
}

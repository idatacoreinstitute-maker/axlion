import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSnake,
  queueSnakeDirection,
  stepSnake,
  type SnakeDir,
  type SnakeState,
} from './snake';

// Playable Snake for the AstraOS boot screen. Keyboard (arrows /
// WASD), touch swipe, and on-screen D-pad. Listeners attach only
// while `active` (boot screen visible) so keys go back to the
// Linux guest the moment the desktop shows. No external assets.
export default function SnakeGame({ active }: { active: boolean }) {
  const [game, setGame] = useState<SnakeState>(() => createSnake());
  const [paused, setPaused] = useState(false);
  const [best, setBest] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const gameRef = useRef(game);
  gameRef.current = game;

  const restart = useCallback(() => {
    setGame(createSnake());
    setPaused(false);
  }, []);

  // Reset for each boot: parent remounts via key, this covers
  // re-activation after power off/on within one mount.
  useEffect(() => {
    if (active) restart();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active || paused || !game.alive) return;
    const id = window.setInterval(() => {
      setGame((g) => {
        const next = stepSnake(g);
        if (!next.alive) setBest((b) => Math.max(b, next.score));
        return next;
      });
    }, game.speedMs);
    return () => window.clearInterval(id);
  }, [active, paused, game.alive, game.speedMs]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const map: Record<string, SnakeDir> = {
        ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
        w: 'up', s: 'down', a: 'left', d: 'right',
        W: 'up', S: 'down', A: 'left', D: 'right',
      };
      if (e.key === ' ') {
        e.preventDefault();
        if (!gameRef.current.alive) restart();
        else setPaused((p) => !p);
        return;
      }
      const dir = map[e.key];
      if (!dir) return;
      e.preventDefault();
      setPaused(false);
      setGame((g) => queueSnakeDirection(g, dir));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, restart]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const cell = canvas.width / game.cols;
    ctx.fillStyle = '#0e2a1f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (let x = 0; x < game.cols; x++) {
      for (let y = 0; y < game.rows; y++) {
        if ((x + y) % 2 === 0) ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    if (game.food.x >= 0) {
      ctx.fillStyle = '#ff5d5d';
      ctx.beginPath();
      ctx.arc((game.food.x + 0.5) * cell, (game.food.y + 0.5) * cell, cell * 0.38, 0, Math.PI * 2);
      ctx.fill();
    }
    game.snake.forEach((p, i) => {
      ctx.fillStyle = i === 0 ? '#7CFC9A' : `rgba(64, 199, 116, ${Math.max(0.45, 1 - i * 0.04)})`;
      const pad = i === 0 ? 1 : 2;
      ctx.beginPath();
      ctx.roundRect(p.x * cell + pad, p.y * cell + pad, cell - pad * 2, cell - pad * 2, 5);
      ctx.fill();
    });
    if (!game.alive || paused) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(paused && game.alive ? 'Paused' : 'Game over', canvas.width / 2, canvas.height / 2 - 8);
      ctx.font = '16px system-ui, sans-serif';
      ctx.fillText(
        paused && game.alive ? 'Space or tap ▶ to resume' : `Score ${game.score} — Space or Restart`,
        canvas.width / 2, canvas.height / 2 + 22,
      );
    }
  }, [game, paused]);

  const turn = (dir: SnakeDir) => {
    setPaused(false);
    setGame((g) => queueSnakeDirection(g, dir));
  };

  return (
    <div className="snake-game" aria-label="Snake game while AstraOS loads">
      <div className="snake-head">
        <strong>🐍 Snake</strong>
        <span role="status">Score {game.score}{best > 0 ? ` · Best ${best}` : ''}</span>
        <button type="button" className="astraos-overlay-btn" onClick={() => (game.alive ? setPaused((p) => !p) : restart())}>
          {game.alive ? (paused ? '▶ Resume' : '⏸ Pause') : '↻ Restart'}
        </button>
      </div>
      <canvas
        ref={canvasRef}
        className="snake-canvas"
        width={400}
        height={400}
        role="img"
        aria-label={`Snake board, score ${game.score}${game.alive ? '' : ', game over'}`}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touchRef.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchMove={(e) => {
          const start = touchRef.current;
          if (!start) return;
          const t = e.touches[0];
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (Math.abs(dx) < 24 && Math.abs(dy) < 24) return;
          turn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
          touchRef.current = { x: t.clientX, y: t.clientY };
        }}
      />
      <div className="snake-pad" aria-label="Snake direction pad">
        <span />
        <button type="button" aria-label="Snake up" onClick={() => turn('up')}>▲</button>
        <span />
        <button type="button" aria-label="Snake left" onClick={() => turn('left')}>◀</button>
        <button type="button" aria-label="Snake down" onClick={() => turn('down')}>▼</button>
        <button type="button" aria-label="Snake right" onClick={() => turn('right')}>▶</button>
      </div>
      <p className="muted small">Arrows / WASD, swipe, or tap the pad. Space pauses.</p>
    </div>
  );
}

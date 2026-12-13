// Snake for the AstraOS boot screen (Afraz 2026-12-13: hide the
// boot logs, "when loading let the user play a game of Snake").
// Pure logic, no DOM — unit-tested in tests/snake.test.mjs. The
// canvas/keyboard/touch shell lives in SnakeGame.tsx and only
// listens while the boot screen is visible, so it never steals
// keys from the Linux guest once the desktop is up.

export type SnakeDir = 'up' | 'down' | 'left' | 'right';
export interface SnakePoint { x: number; y: number }

export interface SnakeState {
  cols: number;
  rows: number;
  snake: SnakePoint[]; // head first
  food: SnakePoint;
  dir: SnakeDir;
  pendingDir: SnakeDir;
  score: number;
  alive: boolean;
  speedMs: number;
}

const DELTAS: Record<SnakeDir, SnakePoint> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const OPPOSITE: Record<SnakeDir, SnakeDir> = {
  up: 'down', down: 'up', left: 'right', right: 'left',
};

export const SNAKE_START_SPEED_MS = 170;
export const SNAKE_MIN_SPEED_MS = 70;

function spawnFood(state: Pick<SnakeState, 'cols' | 'rows' | 'snake'>, rng: () => number): SnakePoint {
  const taken = new Set(state.snake.map((p) => `${p.x},${p.y}`));
  const free: SnakePoint[] = [];
  for (let y = 0; y < state.rows; y++) {
    for (let x = 0; x < state.cols; x++) {
      if (!taken.has(`${x},${y}`)) free.push({ x, y });
    }
  }
  if (!free.length) return { x: -1, y: -1 }; // board full: you win
  return free[Math.min(free.length - 1, Math.floor(rng() * free.length))];
}

export function createSnake(cols = 20, rows = 20, rng: () => number = Math.random): SnakeState {
  const cy = Math.floor(rows / 2);
  const cx = Math.floor(cols / 2);
  const snake = [
    { x: cx, y: cy },
    { x: cx - 1, y: cy },
    { x: cx - 2, y: cy },
  ];
  const state: SnakeState = {
    cols, rows, snake,
    food: { x: 0, y: 0 },
    dir: 'right', pendingDir: 'right',
    score: 0, alive: true,
    speedMs: SNAKE_START_SPEED_MS,
  };
  state.food = spawnFood(state, rng);
  return state;
}

/** Queue a turn; reversing into yourself is ignored. */
export function queueSnakeDirection(state: SnakeState, dir: SnakeDir): SnakeState {
  if (!state.alive || OPPOSITE[state.dir] === dir) return state;
  return { ...state, pendingDir: dir };
}

/** Advance one tick: move, eat/grow/speed up, or die on collision. */
export function stepSnake(state: SnakeState, rng: () => number = Math.random): SnakeState {
  if (!state.alive) return state;
  const dir = state.pendingDir;
  const d = DELTAS[dir];
  const head = { x: state.snake[0].x + d.x, y: state.snake[0].y + d.y };
  const eating = head.x === state.food.x && head.y === state.food.y;
  // The tail cell frees up this tick unless we are growing.
  const body = eating ? state.snake : state.snake.slice(0, -1);
  const hitWall = head.x < 0 || head.y < 0 || head.x >= state.cols || head.y >= state.rows;
  const hitSelf = body.some((p) => p.x === head.x && p.y === head.y);
  if (hitWall || hitSelf) return { ...state, dir, alive: false };
  const snake = [head, ...body];
  if (!eating) return { ...state, dir, snake };
  const score = state.score + 10;
  const next: SnakeState = {
    ...state, dir, snake, score,
    speedMs: Math.max(SNAKE_MIN_SPEED_MS, SNAKE_START_SPEED_MS - score / 2),
    food: { x: 0, y: 0 },
  };
  next.food = spawnFood(next, rng);
  return next;
}

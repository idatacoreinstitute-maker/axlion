// AstraOS boot screen Snake + hidden boot logs (Afraz 2026-12-13:
// "Hide allat and when loading let the user play a game of Snake
// that said if you wanna see the progress click Terminal").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createSnake,
  queueSnakeDirection,
  stepSnake,
} from '../src/snake.ts';
import {
  ASTRAOS_BOOT_PROGRESS_HINT,
  bootStageIndex,
  bootStageLabel,
  isGuiReady,
  isTerminalReady,
} from '../src/linux.ts';

const linuxApp = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
const snakeGame = readFileSync(new URL('../src/SnakeGame.tsx', import.meta.url), 'utf8');

test('snake moves, turns, and ignores reverse', () => {
  let g = createSnake(20, 20, () => 0);
  const head = g.snake[0];
  g = stepSnake(g, () => 0);
  assert.deepEqual(g.snake[0], { x: head.x + 1, y: head.y });
  assert.equal(g.snake.length, 3);
  // Reverse is ignored.
  g = queueSnakeDirection(g, 'left');
  assert.equal(g.pendingDir, 'right');
  g = queueSnakeDirection(g, 'up');
  g = stepSnake(g, () => 0);
  assert.equal(g.dir, 'up');
});

test('snake eats: grows, scores, speeds up, new food off body', () => {
  let g = createSnake(20, 20, () => 0);
  g = { ...g, food: { x: g.snake[0].x + 1, y: g.snake[0].y } };
  const speedBefore = g.speedMs;
  g = stepSnake(g, () => 0.5);
  assert.equal(g.snake.length, 4);
  assert.equal(g.score, 10);
  assert.ok(g.speedMs < speedBefore);
  assert.ok(!g.snake.some((p) => p.x === g.food.x && p.y === g.food.y));
});

test('snake dies on wall and on self', () => {
  let g = createSnake(6, 6, () => 0);
  for (let i = 0; i < 10 && g.alive; i++) g = stepSnake(g, () => 0);
  assert.equal(g.alive, false);
  // Self collision: loop back into the body.
  let s = createSnake(20, 20, () => 0);
  s = {
    ...s,
    snake: [
      { x: 5, y: 5 }, { x: 5, y: 6 }, { x: 6, y: 6 },
      { x: 6, y: 5 }, { x: 7, y: 5 },
    ],
    dir: 'right', pendingDir: 'right', food: { x: 0, y: 0 },
  };
  s = stepSnake(s, () => 0); // head to (6,5), still body (tail is 7,5)
  assert.equal(s.alive, false);
});

test('boot stages from real serial markers, GUI_READY = desktop', () => {
  assert.equal(bootStageIndex(''), 0);
  assert.equal(bootStageIndex('[ 3.05] Linux version 7.3.8'), 1);
  assert.equal(bootStageIndex('OpenRC 0.64.3 is starting up'), 2);
  assert.equal(bootStageIndex('astraos login:'), 3);
  assert.equal(bootStageIndex('noise\nGUI_READY\n'), 4);
  assert.equal(bootStageLabel('GUI_READY'), 'Desktop ready');
  assert.equal(isGuiReady('GUI_READY'), true);
  assert.equal(isGuiReady('OpenRC starting'), false);
  assert.equal(isTerminalReady('Welcome to Buildroot\nlogin:'), true);
  assert.equal(ASTRAOS_BOOT_PROGRESS_HINT, 'Wanna see the progress? Click Terminal');
});

test('boot logs hidden by default, Terminal toggles, Snake + Show desktop', () => {
  // Overlay covers guest screen while running until ready/manual.
  assert.match(linuxApp, /const bootOverlay = running && !desktopReady && !manualShow/);
  assert.match(linuxApp, /astraos-loading-screen/);
  assert.match(linuxApp, /ASTRAOS_BOOT_PROGRESS_HINT/);
  assert.match(linuxApp, /<SnakeGame key=\{bootCount\} active=\{bootOverlay && !hidden\} \/>/);
  assert.match(linuxApp, /Show desktop/);
  assert.match(linuxApp, /setManualShow\(true\)/);
  // GUI-ready switch from serial marker; logs keep collecting hidden.
  assert.match(linuxApp, /isGuiReady\(log\)/);
  assert.match(linuxApp, /appendSerialLog/);
  // Terminal drawer only when toggled on.
  assert.match(linuxApp, /\{showSerial && \(/);
  assert.match(linuxApp, /setShowSerial\(\(v\) => !v\)/);
  // Power off / boot resets ready + manual + serial + snake key.
  assert.match(linuxApp, /setBootCount\(\(c\) => c \+ 1\)/);
  // Snake input: keyboard + touch + pad, listeners only when active.
  assert.match(snakeGame, /ArrowUp/);
  assert.match(snakeGame, /onTouchMove/);
  assert.match(snakeGame, /Snake direction pad/);
  assert.match(snakeGame, /if \(!active\) return;/);
});

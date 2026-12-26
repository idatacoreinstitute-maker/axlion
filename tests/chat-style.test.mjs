import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cleanAssistantText } from '../netlify/functions/chat.mjs';

test('cleanAssistantText strips markdown emphasis and headings', () => {
  assert.equal(
    cleanAssistantText('## Done\n**Grolo** is *live* and __ready__.'),
    'Done\nGrolo is live and ready.',
  );
});

test('cleanAssistantText turns asterisk bullets into plain dashes', () => {
  assert.equal(cleanAssistantText('* one\n* two'), '- one\n- two');
});

test('cleanAssistantText preserves code exactly', () => {
  const input = 'Use `2 * 3` here.\n```js\nconst x = "**keep**";\n```';
  assert.equal(cleanAssistantText(input), input);
});

test('cleanAssistantText removes empty parentheses and stray spacing', () => {
  assert.equal(cleanAssistantText('Ready () now .'), 'Ready now.');
});

test('chat prompt bans asterisk bloat and parenthetical asides', async () => {
  const source = await readFile(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(source, /No markdown bold or italics, no asterisks for emphasis/);
  assert.match(source, /No parenthetical asides/);
  assert.match(source, /cleanAssistantText\(message\.content\)/);
});

test('main chat temperature is 0.6, obedient and creative', async () => {
  const { CHAT_TEMPERATURE } = await import('../netlify/lib/shared.mjs');
  assert.equal(CHAT_TEMPERATURE, 0.6);
  const chat = await readFile(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(chat, /temperature: isWinsk \? 0\.2 : CHAT_TEMPERATURE/); // Winsk speed lane cooler, main chat 0.6
  assert.match(chat, /Obedient and creative: do exactly what the user asked/);
  assert.match(chat, /Inside those instructions, be inventive/);
  const status = await readFile(new URL('../netlify/functions/status.mjs', import.meta.url), 'utf8');
  assert.match(status, /chat: \{ temperature: CHAT_TEMPERATURE, style: 'obedient \+ creative' \}/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { erase, guide, straighten } from '../lib/drawings.ts';
import { COMMANDS, combo, commandFor, rank, show, toolFor } from '../lib/keys.ts';
import { TOOLS, TOOL_IDS } from '../lib/tools.ts';
import type { Drawing } from '../lib/types.ts';

const press = (key: string, code = '', mods = '') => ({ key, code, altKey: mods.includes('a'), ctrlKey: mods.includes('c'), metaKey: mods.includes('m'), shiftKey: mods.includes('s') });
test('Option letters are read from the physical key on a Mac', () => {
  assert.equal(combo(press('†', 'KeyT', 'a'), true), 'Alt+T'); assert.equal(toolFor('Alt+T'), 'trend');
  assert.equal(toolFor(combo(press('‰', 'KeyR', 'as'), true)), 'rect'); assert.equal(combo(press('Dead', 'KeyI', 'a'), true), 'Alt+I');
});
test('Command on a Mac is Control elsewhere, and layouts keep their own letters', () => {
  assert.equal(combo(press('k', 'KeyK', 'm'), true), 'Mod+K'); assert.equal(combo(press('k', 'KeyK', 'c'), false), 'Mod+K');
  assert.equal(combo(press('z', 'KeyW', 'm'), true), 'Mod+Z'); assert.equal(combo(press('k', 'KeyK', 'c'), true), 'Other+K');
});
test('symbols drop Shift and named keys keep it', () => {
  assert.equal(commandFor(combo(press('?', 'Slash', 's'), true))?.id, 'shortcuts'); assert.equal(commandFor(combo(press(' ', 'Space', 's'), true))?.id, 'prev');
  assert.equal(commandFor(combo(press('ArrowDown', '', 's'), true))?.id, 'play'); assert.equal(show('Alt+Shift+R', true), '⌥ ⇧ R'); assert.equal(show('Mod+K', false), 'Ctrl+K');
});
test('no two shortcuts clash', () => {
  const all = [...COMMANDS.flatMap((c) => c.keys), ...TOOL_IDS.flatMap((t) => [TOOLS[t].combo, TOOLS[t].key?.toUpperCase()].filter((k): k is string => !!k))];
  assert.deepEqual(all.filter((k, i) => all.indexOf(k) !== i), []);
});
test('Shift straightens lines and squares boxes', () => {
  const a = { x: 100, y: 100 }, snap = (x: number) => Math.round(x / 8) * 8;
  assert.deepEqual(straighten(a, { x: 200, y: 110 }, false, snap), { x: 200, y: 100 }); assert.deepEqual(straighten(a, { x: 104, y: 10 }, false, snap), { x: 100, y: 10 });
  for (const even of [true, false]) { const p = straighten(a, { x: 180, y: 30 }, even, snap); assert.equal(Math.abs(p.x - a.x), Math.abs(p.y - a.y)); assert.ok(p.x > a.x && p.y < a.y); }
  const box = { id: 'a', tool: 'rect', color: '', width: 1, pts: [{ t: 1, p: 1 }, { t: 2, p: 2 }] } as Drawing;
  assert.deepEqual(guide(box, 0)?.from, { t: 2, p: 2 }); assert.deepEqual(guide(box, 2)?.from, { t: 1, p: 2 }); assert.equal(guide(box, 5), null);
});
test('erasing the middle of a stroke leaves two pieces', () => {
  const q = [0, 10, 20, 30, 40, 50].map((x) => ({ x, y: 0 }));
  assert.deepEqual(erase(q, { x: 25, y: 0 }, 4), [[0, 1, 2], [3, 4, 5]]); assert.equal(erase(q, { x: 25, y: 30 }, 4), null);
});
test('search puts names that start with the words first', () => {
  assert.deepEqual(rank(['Trend-based fib extension', 'Regression trend', 'Trend line', 'Fib channel'], (x) => x, 'fib'), ['Fib channel', 'Trend-based fib extension']);
  assert.deepEqual(rank(['a line', 'b'], (x) => x, 'zz'), []);
});

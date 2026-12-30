import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SMC_DEFAULT } from '../lib/smc.ts';
import { agree, diff, flatten, merge, type Change, type Shared } from '../lib/syncData.ts';
import type { Alert, Drawing } from '../lib/types.ts';

const line = (id: string, p = 1): Drawing => ({ id, tool: 'hline', color: '#fff', width: 1, pts: [{ t: 1, p }] });
const alert = (p: Partial<Alert> = {}): Alert => ({ id: 'a', symbol: 'X', price: 5, when: 'cross', note: '', side: 'below', firedAt: null, ...p });
const state = (p: Partial<Shared> = {}): Shared => ({ drawings: {}, alerts: [], templates: [], layouts: [], watchlist: ['X'], listName: 'Main', lists: [], using: {}, indicators: [], smc: SMC_DEFAULT, ...p });
/** Everything one device would send, given what was agreed before. */
const from = (a: Shared, base = {}) => diff(flatten(a), base);
const ids = (s: Partial<Shared>, symbol = 'X') => s.drawings![symbol].map((d) => d.id);

test('one changed drawing sends one record, and nothing once agreed', () => {
  const a = state({ drawings: { X: [line('1'), line('2')] } }), base = agree({}, from(a));
  assert.deepEqual(from(a, base), []);
  assert.deepEqual(from({ ...a, drawings: { X: [line('1'), line('2', 9)] } }, base).map(([k]) => k), ['d|X|2']);
  assert.deepEqual(from({ ...a, drawings: { X: [line('1')] } }, base), [['o|X', '["1"]'], ['d|X|2', null]]);
});
test('joining keeps drawings from both devices, and they settle on the same order', () => {
  const pc = state({ drawings: { X: [line('1'), line('2')] } }), phone = state({ drawings: { X: [line('3')], Y: [line('4')] } });
  const joined = { ...phone, ...merge(phone, from(pc)).next }, back = from(joined, agree({}, from(pc)));
  assert.deepEqual(ids(joined), ['1', '2', '3']);
  const both = { ...pc, ...merge(pc, back).next };
  assert.deepEqual([ids(both), ids(both, 'Y')], [['1', '2', '3'], ['4']]);
  assert.deepEqual(from(both, agree({}, from(joined))), [], 'nothing left to send');
});
test('a change, a deletion and a new paint order arrive without touching the rest', () => {
  const a = state({ drawings: { X: [line('1'), line('2'), line('3')], Y: [line('9')] } }), got: Change[] = [['d|X|2', JSON.stringify(line('2', 7))], ['d|X|1', null], ['o|X', '["3","2"]']];
  const { next, drawn } = merge(a, got);
  assert.deepEqual(ids(next), ['3', '2']);
  assert.equal(next.drawings!.X[1].pts[0].p, 7);
  assert.equal(next.drawings!.Y, a.drawings.Y);
  assert.deepEqual([...drawn.get('X')!.keys()], ['2', '1']);
});
test('each device watches alerts from its own side, and stopping one stops it everywhere', () => {
  assert.deepEqual(from(state({ alerts: [alert({ side: 'above', seen: 4 })] }), agree({}, from(state({ alerts: [alert()] })))), []);
  const here = state({ alerts: [alert({ side: 'above', ringing: 9, count: 1, repeat: 'always' })] }), send = (a: Alert) => merge(here, from(state({ alerts: [a] }))).next.alerts![0];
  const stopped = send(alert({ count: 1, repeat: 'always', side: null }));
  assert.ok(!stopped.ringing && stopped.side === 'above');
  assert.equal(send(alert({ price: 6, repeat: 'always' })).side, null, 'a moved level starts afresh');
});

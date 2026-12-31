import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SMC_DEFAULT } from '../lib/smc.ts';
import { reconcile, type Saved } from '../lib/tabs.ts';
import type { Drawing } from '../lib/types.ts';

const line = (id: string, p = 1): Drawing => ({ id, tool: 'hline', color: '#fff', width: 1, pts: [{ t: 1, p }] });
const state = (p: Partial<Saved> = {}): Saved => ({ drawings: {}, alerts: [], templates: [], layouts: [], watchlist: ['X'], listName: 'Main', lists: [], using: {}, indicators: [], smc: SMC_DEFAULT, link: null, theme: 'light', ...p });
const join = (mine: Saved, last: Saved, theirs: Saved): Saved => ({ ...mine, ...reconcile(mine, last, theirs).next });

test('a tab that fell behind keeps what another tab drew', () => {
  const last = state(), mine = state({ theme: 'dark' }), theirs = state({ drawings: { SILVER: [line('1')] }, watchlist: ['X', 'Y'] });
  const out = join(mine, last, theirs);
  assert.deepEqual([out.drawings.SILVER.map((d) => d.id), out.watchlist, out.theme], [['1'], ['X', 'Y'], 'dark']);
  assert.deepEqual([...reconcile(mine, last, theirs).drawn.keys()], ['SILVER']);
});
test('both tabs can draw, change and delete on one symbol', () => {
  const last = state({ drawings: { X: [line('1'), line('2'), line('3')] } });
  const mine = state({ drawings: { X: [line('1', 5), line('2'), line('3'), line('mine')] } }), theirs = state({ drawings: { X: [line('1', 9), line('3'), line('theirs')] } });
  const out = join(mine, last, theirs).drawings.X;
  assert.deepEqual(out.map((d) => d.id).sort(), ['1', '3', 'mine', 'theirs']);
  assert.equal(out.find((d) => d.id === '1')!.pts[0].p, 5, 'what this tab changed itself wins');
});
test('nothing changed elsewhere means nothing to take in', () => {
  const s = state({ drawings: { X: [line('1')] } });
  assert.deepEqual(join(s, s, s), s);
  assert.equal(reconcile(s, s, state({ ...s, symbol: 'Y' } as Partial<Saved>)).drawn.size, 0);
});
test('sync started, stopped or moved on in one tab counts in the other', () => {
  const at = (key: string, rev: number) => ({ key, rev, base: {} }), link = (a: Saved['link'], b: Saved['link'], c: Saved['link']) => join(state({ link: a }), state({ link: b }), state({ link: c })).link;
  assert.deepEqual([link(null, null, at('k', 1)), link(at('k', 2), at('k', 1), null), link(at('k', 1), at('k', 1), at('k', 4)), link(at('k', 5), at('k', 1), at('k', 4)), link(null, at('k', 1), at('k', 4))], [at('k', 1), null, at('k', 4), at('k', 5), null]);
});

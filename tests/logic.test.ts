import test from 'node:test';
import assert from 'node:assert/strict';
import type { Bar, Alert } from '../lib/types.ts';
import { aggregate, closedCount, foldPartial } from '../lib/bars.ts';
import { compute, ema, rsi, sma, type IndicatorType, INDICATORS } from '../lib/indicators.ts';
import { barExit, closePosition, openPosition, runBacktest, signals, STRATEGIES, type StrategyId } from '../lib/backtest.ts';
import { checkAlert } from '../lib/alerts.ts';

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const walk = (n: number): Bar[] => {
  let p = 100;
  return Array.from({ length: n }, (_, i) => {
    const open = p, close = p + (rnd() - 0.5) * 2; p = close;
    return { time: i * 3600, open, close, high: Math.max(open, close) + rnd(), low: Math.min(open, close) - rnd(), volume: 1 + rnd() * 10 };
  });
};
const bar = (o: number, h: number, l: number, c: number, time = 0): Bar => ({ time, open: o, high: h, low: l, close: c, volume: 1 });

test('averages match hand-worked values', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  assert.deepEqual(ema([1, 2, 3, 4], 3), [null, null, 2, 3]);
});
test('RSI is 100 when price only rises and starts at bar n', () => {
  const r = rsi([1, 2, 3, 4, 5].map((c, i) => bar(c, c, c, c, i)), 3);
  assert.equal(r[2], null); assert.equal(r[3], 100);
});
test('no indicator looks ahead', () => {
  const all = walk(400);
  for (const type of Object.keys(INDICATORS) as IndicatorType[]) {
    const params = INDICATORS[type].params.map((p) => p.value);
    const full = compute({ type, params }, all), part = compute({ type, params }, all.slice(0, 250));
    full.forEach((s, i) => assert.deepEqual(s.slice(0, 250), part[i], type));
  }
});
test('no strategy looks ahead', () => {
  const all = walk(400);
  for (const id of Object.keys(STRATEGIES) as StrategyId[]) {
    const p = STRATEGIES[id].params.map((x) => x.value);
    assert.deepEqual([...signals(all, id, p)].slice(0, 250), [...signals(all.slice(0, 250), id, p)], id);
  }
});
test('stop wins when a bar touches both levels, and gaps fill at the open', () => {
  const pos = { side: 'long' as const, sl: 90, tp: 110 };
  assert.deepEqual(barExit(pos, bar(100, 115, 85, 100)), { price: 90, reason: 'stop' });
  assert.deepEqual(barExit(pos, bar(80, 85, 75, 82)), { price: 80, reason: 'stop' });
  assert.deepEqual(barExit({ side: 'short', sl: 110, tp: 90 }, bar(85, 88, 80, 82)), { price: 85, reason: 'target' });
});
test('R and cash follow the risk taken', () => {
  const pos = openPosition('short', 100, 5, 2, 50, 0);
  assert.equal(pos.tp, 90);
  const t = closePosition(pos, 90, 1, 'target');
  assert.equal(t.r, 2); assert.equal(t.pnl, 100);
  assert.ok(closePosition(pos, 90, 1, 'target', 10).r < 2);
});
test('backtest books balance and trades fill at the next open', () => {
  const bars = walk(3000);
  for (const id of Object.keys(STRATEGIES) as StrategyId[]) {
    const params = STRATEGIES[id].params.map((x) => x.value);
    const r = runBacktest(bars, { strategy: id, params, direction: 'both', stopAtr: 1.5, targetR: 2, riskPct: 1, feeBps: 2, capital: 10000 });
    assert.ok(r.trades.length > 10, id);
    assert.ok(Math.abs(r.trades.reduce((a, t) => a + t.pnl, 0) - r.net) < 1e-6);
    assert.ok(Math.abs(r.equity.at(-1)!.value - (10000 + r.net)) < 1e-6);
    const sig = signals(bars, id, params);
    for (const t of r.trades) {
      const i = t.openTime / 3600;
      assert.equal(t.entry, bars[i].open);
      assert.equal(sig[i - 1], t.side === 'long' ? 1 : -1);
    }
  }
});
test('replay hides a higher-timeframe candle until it has closed', () => {
  const h4 = [0, 14400, 28800].map((t) => bar(1, 1, 1, 1, t));
  assert.equal(closedCount(h4, 14400 + 3600, 14400), 1);
  assert.equal(closedCount(h4, 28800, 14400), 2);
});
test('bars aggregate and live partials fold in', () => {
  assert.deepEqual(aggregate([bar(1, 5, 1, 2, 0), bar(2, 9, 0, 3, 3600)], 14400), [{ ...bar(1, 9, 0, 3, 0), volume: 2 }]);
  const f = foldPartial([bar(1, 2, 1, 2, 0), bar(3, 4, 3, 3, 1000)], 3600);
  assert.equal(f.length, 1); assert.equal(f[0].high, 4); assert.equal(f[0].close, 3);
});
test('alerts fire on crossing only, in the chosen direction', () => {
  const a: Alert = { id: 'x', symbol: 'Y', price: 100, when: 'above', note: '', side: null, firedAt: null };
  assert.deepEqual(checkAlert(a, 105), { side: 'above', fired: false });
  assert.equal(checkAlert({ ...a, side: 'below' }, 105).fired, true);
  assert.equal(checkAlert({ ...a, side: 'above' }, 95).fired, false);
  assert.equal(checkAlert({ ...a, side: 'above', when: 'cross' }, 95).fired, true);
  assert.equal(checkAlert({ ...a, side: 'below' }, 100).fired, false);
});

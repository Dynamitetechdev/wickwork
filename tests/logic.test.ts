import test from 'node:test';
import assert from 'node:assert/strict';
import type { Bar, Alert, Drawing } from '../lib/types.ts';
import { clock, aggregate, closedCount, foldPartial } from '../lib/bars.ts';
import { compute, ema, rsi, sma, type IndicatorType, INDICATORS } from '../lib/indicators.ts';
import { barExit, closePosition, openPosition, runBacktest, signals, STRATEGIES, type StrategyId } from '../lib/backtest.ts';
import { bandAt, canAlert, candleStart, checkAlert, checkDrawing, describe, judge, judgeCloses } from '../lib/alerts.ts';
import { dragHandle, handles, hitBody, labelAt, priceMarks, regress, reverse, shapesOf, tidy, touches, type Env } from '../lib/drawings.ts';
import { detect, zoneStatus } from '../lib/smc.ts';
import { PRESETS, TOOLS, TOOL_IDS } from '../lib/tools.ts';
import { applyStyle, saveTemplate, styleOf } from '../lib/styles.ts';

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

const chart = walk(300);
/** One bar is 4 px wide and one price unit is 10 px high. */
const env: Env = { w: 800, h: 600, digits: 2, bars: chart, shown: 200, step: 3600, x: (i) => i * 4, y: (p) => 300 - (p - 100) * 10, index: (t) => t / 3600, account: 10000, risk: 1, dollars: true };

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
test('labels follow the line, stay upright and sit where asked', () => {
  const d = (p: Partial<Drawing>): Drawing => ({ id: 'a', tool: 'trend', pts: [], color: '#000000', width: 2, text: 'Hi', ...p });
  const q = [{ x: 100, y: 100 }, { x: 300, y: 100 }], back = [q[1], q[0]];
  const on = labelAt(d({ side: 'on' }), q, 800, 600, 40)!;
  assert.deepEqual([on.x, on.y, on.angle, on.on], [200, 100, 0, true]);
  assert.ok(labelAt(d({}), q, 800, 600, 40)!.y < 100); assert.ok(labelAt(d({ side: 'below' }), q, 800, 600, 40)!.y > 100);
  assert.deepEqual(labelAt(d({}), back, 800, 600, 40), labelAt(d({}), q, 800, 600, 40));
  assert.equal(labelAt(d({ side: 'on' }), q, 800, 600, 400)!.on, false);
  assert.ok(labelAt(d({ align: 'start' }), q, 800, 600, 40)!.x < 200);
  const ray = labelAt(d({ tool: 'ray', side: 'on' }), q, 800, 600, 40)!;
  assert.equal(Math.round(ray.x), 450);
  assert.ok(hitBody(d({}), q, { x: 200, y: 88 }, env)); assert.ok(!hitBody(d({ text: '' }), q, { x: 200, y: 88 }, env));
  assert.ok(hitBody(d({ tool: 'rect', extend: true, text: '' }), [q[0], { x: 300, y: 200 }], { x: 700, y: 150 }, env));
});
test('templates carry the look, not the place, and replace by name', () => {
  const zone: Drawing = { id: 'a', tool: 'rect', pts: [{ t: 1, p: 2 }], color: '#111111', width: 1, fill: 0.3, text: 'Demand', locked: true };
  const style = styleOf(zone);
  assert.deepEqual(style, { color: '#111111', width: 1, fill: 0.3, text: 'Demand' });
  const other: Drawing = { id: 'b', tool: 'rect', pts: [{ t: 9, p: 9 }], color: '#222222', width: 4, dash: 'dotted', text: 'Mine' };
  assert.deepEqual(applyStyle(other, style), { id: 'b', tool: 'rect', pts: other.pts, ...style });
  assert.equal(applyStyle(other, { color: '#333333', width: 1 }).text, 'Mine');
  assert.equal(styleOf({ ...other, tool: 'text' }).text, undefined);
  const one = saveTemplate([], 'rect', ' Zone ', style, 'x'), two = saveTemplate(one, 'rect', 'zone', { color: '#444444', width: 1 }, 'y');
  assert.deepEqual([two.length, two[0].id, two[0].name, two[0].style.color], [1, 'x', 'Zone', '#444444']);
  assert.equal(saveTemplate(one, 'line', 'Zone', style, 'z').length, 2);
});
test('every tool draws finite shapes and can be clicked', () => {
  const spots = [[60, 98], [120, 104], [150, 99], [100, 95]];
  for (const tool of TOOL_IDS) {
    const n = tool === 'long' || tool === 'short' ? 3 : Math.min(4, TOOLS[tool].clicks || 4);
    let pts = spots.slice(0, n).map(([i, p]) => ({ t: i * 3600, p }));
    if (n === 3 && TOOLS[tool].group === 'measure') pts = [[60, 100], [90, tool === 'long' ? 106 : 94], [90, tool === 'long' ? 97 : 103]].map(([i, p]) => ({ t: i * 3600, p }));
    const d: Drawing = { id: 'a', tool, pts, color: '#111111', width: 2, extend: true, extendLeft: true, ...(tool === 'bars' && { candles: [[0, 1, -1, 0.5], [0.5, 2, 0, 1.5]] }) };
    const q = pts.map((p) => ({ x: env.x(env.index(p.t)), y: env.y(p.p) })), shapes = shapesOf(d, q, env, true);
    assert.ok(shapes.length, tool);
    for (const s of shapes) for (const p of 'say' in s ? [s] : s.at) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), tool);
    let hit = false;
    for (let x = 0; x < 800 && !hit; x += 5) for (let y = 0; y < 600 && !hit; y += 5) hit = hitBody(d, q, { x, y }, env);
    assert.ok(hit, `${tool} cannot be selected`);
    // Mid-placement, all points still sit on top of each other.
    for (const s of shapesOf(d, q.map(() => q[0]), env, true)) for (const p of 'say' in s ? [s] : s.at) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${tool} while placing`);
  }
  for (const p of PRESETS) assert.ok(TOOLS[p.tool], p.name);
});
test('a position shows its ratio and prices only once it is clicked', () => {
  const d: Drawing = { id: 'a', tool: 'long', color: '#111111', width: 1, pts: [{ t: 0, p: 100 }, { t: 36000, p: 106 }, { t: 36000, p: 97 }] }, q = [{ x: 0, y: 100 }, { x: 90, y: 40 }, { x: 90, y: 130 }];
  const says = (on: boolean) => shapesOf(d, q, env, on).flatMap((s) => ('say' in s ? [s.say] : []));
  assert.deepEqual(says(false), []);
  assert.ok(says(true).length === 3 && says(true).some((t) => t.startsWith('1 : 2.00')));
});
test('fib levels give the textbook prices and can be changed', () => {
  const says = (d: Partial<Drawing>) => shapesOf({ id: 'a', tool: 'fib', color: '#111111', width: 1, pts: [{ t: 0, p: 60000 }, { t: 36000, p: 70000 }], ...d }, [{ x: 0, y: 100 }, { x: 40, y: 0 }, { x: 60, y: 60 }], env).flatMap((s) => ('say' in s ? [s.say] : []));
  assert.deepEqual(says({}), ['0  70,000.00', '0.236  67,640.00', '0.382  66,180.00', '0.5  65,000.00', '0.618  63,820.00', '0.786  62,140.00', '1  60,000.00']);
  assert.deepEqual(says({ levels: [{ v: 0.705 }, { v: 0.5, off: true }] }), ['0.705  62,950.00']);
  assert.ok(says({ tool: 'fibext', pts: [{ t: 0, p: 60000 }, { t: 36000, p: 70000 }, { t: 54000, p: 64000 }] }).includes('1.618  80,180.00'));
});
test('positions show reward to risk, money and size, and stay valid when dragged', () => {
  const pts = [{ t: 0, p: 60000 }, { t: 36000, p: 63000 }, { t: 36000, p: 59000 }], d: Drawing = { id: 'a', tool: 'long', color: '#111111', width: 1, pts };
  const says = shapesOf(d, [{ x: 0, y: 100 }, { x: 40, y: 0 }, { x: 40, y: 130 }], env, true).flatMap((s) => ('say' in s ? [s.say] : [])).join(' | ');
  for (const t of ['1 : 3.00', '+$300.00', '−$100.00', '+5.00%', '−1.67%', 'Size 0.1000']) assert.ok(says.includes(t), `${t} in ${says}`);
  assert.equal(tidy({ ...d, pts: [pts[0], { t: 36000, p: 50000 }, pts[2]] }, 1).pts[1].p, 60000);
  assert.equal(tidy({ ...d, pts: [{ t: 0, p: 99999 }, pts[1], pts[2]] }, 0).pts[0].p, 63000);
  assert.deepEqual(tidy({ ...d, tool: 'hseg', pts: [{ t: 0, p: 5 }, { t: 1, p: 9 }] }, 0).pts.map((p) => p.p), [5, 5]);
});
test('regression fits a straight run and ignores bars replay has not reached', () => {
  const up = Array.from({ length: 10 }, (_, i) => bar(i, i, i, i * 2, i)), f = regress(up, 0, 9)!;
  assert.ok(Math.abs(f.at(9) - 18) < 1e-9 && f.dev < 1e-9 && Math.abs(f.r - 1) < 1e-9);
  const d: Drawing = { id: 'a', tool: 'regression', color: '#111111', width: 1, pts: [{ t: 180 * 3600, p: 100 }, { t: 260 * 3600, p: 100 }] }, q = [{ x: 720, y: 300 }, { x: 1040, y: 300 }];
  assert.deepEqual(shapesOf(d, q, env), shapesOf(d, q, { ...env, bars: chart.slice(0, 200) }));
});
test('zones report how far they are filled', () => {
  const after = [bar(12, 13, 11.5, 12), bar(12, 12, 9.75, 11)];
  assert.deepEqual(zoneStatus(after, 0, 2, 9, 10), { fill: 0.25, gone: false });
  assert.deepEqual(zoneStatus([...after, bar(10, 10, 8, 8.5)], 0, 3, 9, 10), { fill: 1, gone: true });
  assert.equal(zoneStatus(after, 2, 2, 9, 10), null);
});
test('smart money detection finds a hand-made break and gap', () => {
  const path = [10, 12, 14, 12, 10, 11, 12, 13, 16, 19, 20], bars = path.map((c, i) => { const o = i ? path[i - 1] : 9; return bar(o, Math.max(o, c) + 0.1, Math.min(o, c) - 0.1, c, i * 3600); });
  const s = detect(bars, 3600, { length: 2, by: 'close', tolerance: 0 });
  assert.deepEqual(s.pivots.map((p) => [p.i, p.high]), [[2, true], [4, false]].map(([i, h]) => [i, h]));
  assert.deepEqual(s.breaks, [{ from: 2, to: 8, price: 14.1, up: true, kind: 'BOS' }]);
  assert.equal(s.blocks[0].i, 4); assert.ok(s.blocks[0].up);
  const wide = Array.from({ length: 20 }, (_, i) => bar(10, 10.5, 9.5, 10, i * 3600)); wide.push(bar(10, 14, 10, 14, 72000), bar(14, 15, 13, 14.5, 75600));
  assert.deepEqual(detect(wide, 3600, { length: 2, by: 'close', tolerance: 0 }).gaps.map((g) => [g.i, g.lo, g.hi, g.up]), [[19, 10.5, 13, true]]);
});
test('smart money detection never looks ahead', () => {
  const all = walk(600), o = { length: 4, by: 'close', tolerance: 0.1 } as const, full = detect(all, 3600, o), now = 350, part = detect(all.slice(0, now), 3600, o);
  assert.ok(part.breaks.length > 5 && part.gaps.length && part.sweeps.length);
  assert.deepEqual(full.breaks.filter((b) => b.to < now), part.breaks); assert.deepEqual(full.sweeps.filter((b) => b.to < now), part.sweeps);
  assert.deepEqual(full.pivots.filter((p) => p.i < now - 4), part.pivots);
  assert.deepEqual(full.gaps.filter((g) => g.i + 2 < now).map((g) => [g.i, g.lo, g.hi]), part.gaps.map((g) => [g.i, g.lo, g.hi]));
});
test('box corners and edges move only their own sides', () => {
  const d: Drawing = { id: 'a', tool: 'rect', color: '#111111', width: 1, pts: [{ t: 1, p: 10 }, { t: 5, p: 20 }] }, at = { t: 9, p: 99 }, go = (k: number) => dragHandle(d, k, at).pts.map((p) => [p.t, p.p]);
  assert.deepEqual([0, 1, 2, 3].map(go), [[[9, 99], [5, 20]], [[1, 10], [9, 99]], [[1, 99], [9, 20]], [[9, 10], [5, 99]]]);
  assert.deepEqual([4, 5, 6, 7].map(go), [[[9, 10], [5, 20]], [[1, 10], [9, 20]], [[1, 99], [5, 20]], [[1, 10], [5, 99]]]);
  assert.equal(handles(d, [{ x: 0, y: 0 }, { x: 10, y: 10 }], 800).length, 8); assert.equal(handles({ ...d, locked: true }, [{ x: 0, y: 0 }, { x: 10, y: 10 }], 800).length, 0);
  assert.deepEqual(dragHandle({ ...d, tool: 'hline', pts: [{ t: 1, p: 10 }] }, 0, at).pts, [{ t: 1, p: 99 }]);
});
test('reversing twice gives the drawing back', () => {
  const long: Drawing = { id: 'a', tool: 'long', color: '#111111', width: 1, pts: [{ t: 0, p: 100 }, { t: 9, p: 120 }, { t: 9, p: 95 }] }, short = reverse(long);
  assert.deepEqual([short.tool, short.pts.map((p) => p.p)], ['short', [100, 80, 105]]); assert.deepEqual(reverse(short), long);
});
test('a selection box takes what it touches', () => {
  const d: Drawing = { id: 'a', tool: 'trend', color: '#111111', width: 1, pts: [{ t: 0, p: 100 }, { t: 360000, p: 100 }] }, q = [{ x: 0, y: 300 }, { x: 400, y: 300 }];
  assert.ok(touches(d, q, env, { x: 100, y: 250 }, { x: 150, y: 350 })); assert.ok(!touches(d, q, env, { x: 100, y: 310 }, { x: 150, y: 350 }));
  assert.ok(!touches({ ...d, tool: 'rect' }, [{ x: 0, y: 0 }, { x: 400, y: 400 }], env, { x: 100, y: 100 }, { x: 150, y: 150 }));
});
test('drawing alerts follow the line, and zones fire on entry only', () => {
  const line: Drawing = { id: 'd', tool: 'trend', color: '#111111', width: 1, pts: [{ t: 0, p: 100 }, { t: 100, p: 110 }] }, zone: Drawing = { ...line, tool: 'rect' };
  const a: Alert = { id: 'x', symbol: 'S', price: 0, when: 'cross', note: '', side: null, firedAt: null, drawing: 'd' };
  assert.deepEqual(bandAt(line, 200), [120, 120]);
  assert.deepEqual(checkDrawing(a, line, 130, 200), { side: 'above', fired: false }); assert.ok(checkDrawing({ ...a, side: 'above' }, line, 119, 200).fired); assert.ok(!checkDrawing({ ...a, side: 'above' }, line, 119, 100).fired);
  assert.ok(checkDrawing({ ...a, side: 'above' }, zone, 105, 0).fired); assert.ok(checkDrawing({ ...a, side: 'above' }, zone, 90, 0).fired); assert.ok(!checkDrawing({ ...a, side: 'in' }, zone, 120, 0).fired);
  assert.ok(canAlert(line, true) && !canAlert(line, false) && canAlert(zone, false) && !canAlert({ ...line, tool: 'text' }, true));
});

const T0 = Date.UTC(2026, 11, 28, 12) / 1000, repeating = (p: Partial<Alert>): Alert => ({ id: 'x', symbol: 'Y', price: 100, when: 'cross', note: '', side: 'below', firedAt: null, ...p });
/** Feeds prices, one per given second, and lists the seconds that fired. */
const run = (a: Alert, ticks: [at: number, price: number][]) => ticks.filter(([at, price]) => { const r = judge(a, checkAlert(a, price), (T0 + at) * 1000); a = r.next; return r.fired; }).map(([at]) => at);

test('an alert set to fire once stops, and a repeating one rests a minute between firings', () => {
  const ticks: [number, number][] = [[1, 101], [2, 99], [3, 101], [70, 102], [80, 99], [90, 101], [150, 99]];
  const once = judge(repeating({}), checkAlert(repeating({}), 101), T0 * 1000).next;
  assert.ok(once.firedAt === T0 * 1000 && once.ringing === T0 * 1000, 'sounds until stopped unless told otherwise');
  assert.equal(judge(repeating({ remind: 0 }), checkAlert(repeating({}), 101), T0 * 1000).next.ringing, undefined);
  assert.deepEqual([describe(repeating({})), describe(repeating({ remind: 0 }))], ['Once, alarm until stopped', 'Once, rings once']);
  assert.deepEqual(run(repeating({ repeat: 'always' }), ticks), [1, 80, 150]);
  assert.deepEqual(run(repeating({ repeat: 'always' }), [[1, 101], [100, 102], [200, 103]]), [1], 'staying past the level is not a new crossing');
  assert.deepEqual(run(repeating({ repeat: 'always', when: 'above' }), [[1, 101], [100, 99], [200, 101]]), [1, 200]);
});
test('once per candle fires at most once in each', () => {
  assert.deepEqual(run(repeating({ repeat: 'bar', tf: '5m' }), [[1, 101], [100, 99], [299, 101], [301, 99], [500, 101], [600, 99]]), [1, 301, 600]);
  assert.equal(new Date(candleStart(T0 + 3 * 86400, '1W') * 1000).toISOString(), '2026-12-28T00:00:00.000Z');
});
test('a close alert ignores wicks and candles from before it was set', () => {
  const bar = (i: number, close: number): Bar => ({ time: T0 + i * 3600, open: 99, high: 120, low: 80, close, volume: 0 }), at = (h: number) => (T0 + h * 3600 + 5) * 1000;
  let a = repeating({ repeat: 'close', tf: '1h', remind: 5 });
  assert.equal(judge(a, checkAlert(a, 150), at(0)).fired, false);
  let r = judgeCloses(a, [bar(-1, 130), bar(0, 105)], at(0)); a = r.next;
  assert.ok(!r.fired && a.seen === T0);
  r = judgeCloses(a, [bar(-1, 130), bar(0, 99)], at(1)); a = r.next;
  assert.ok(!r.fired, 'closed back below');
  assert.equal(judgeCloses(a, [bar(0, 99), bar(1, 110)], at(1.5)).fired, false, 'still forming');
  r = judgeCloses(a, [bar(0, 99), bar(1, 110)], at(2)); a = r.next;
  assert.ok(r.fired && r.close === 110 && a.count === 1 && a.ringing === at(2) && a.firedAt === null);
  assert.equal(judgeCloses(a, [bar(1, 110)], at(2.1)).fired, false, 'judged once');
  assert.equal(describe(a), 'When a 1h candle closes, rings every 5 minutes');
});
test('the countdown reads as time left', () => {
  assert.deepEqual([222, 48 * 60 + 22, 10102, 3600, 0, -4, 3 * 86400 + 4 * 3600].map(clock), ['03:42', '48:22', '02:48:22', '01:00:00', '00:00', '00:00', '3d 04h']);
});

test('a selected drawing marks its own prices on the scale', () => {
  const at = (tool: string, ...p: number[]) => priceMarks({ id: 'x', tool, color: '#123456', width: 1, pts: p.map((v, i) => ({ t: i * 3600, p: v })) } as any).map((m) => m.p);
  assert.deepEqual([at('hline', 87450.5), at('hseg', 5, 5), at('trend', 1, 2), at('long', 10, 14, 8), at('path', 3, 9, 4, 1, 5)], [[87450.5], [5], [1, 2], [10, 14, 8], [9, 1]]);
  assert.deepEqual([at('vline', 5), at('text', 5), at('daterange', 1, 2)], [[], [], []]);
});

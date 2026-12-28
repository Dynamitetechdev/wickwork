import { TF_SECONDS, type Alert, type Bar, type Drawing, type Timeframe } from './types.ts';

type Verdict = { side: Alert['side']; fired: boolean };

/** Compare a new price with the side recorded earlier. Alerts fire on a change of side, never just for being beyond the level. */
export function checkAlert(a: Alert, price: number): Verdict {
  if (price === a.price) return { side: a.side, fired: false };
  const side = price > a.price ? 'above' : 'below';
  const crossed = a.side !== null && a.side !== side;
  return { side, fired: crossed && (a.when === 'cross' || a.when === side) };
}

const LEVEL = ['hline', 'hray', 'hseg'], SLOPED = ['trend', 'ray', 'extended', 'arrow', 'info', 'angle'];
/** A sloped line needs a market that never closes, because its price at a given moment is read from the clock and gaps would shift it. */
export const canAlert = (d: Drawing, alwaysOpen: boolean) => d.tool === 'rect' || LEVEL.includes(d.tool) || (alwaysOpen && SLOPED.includes(d.tool) && d.pts[0].t !== d.pts[1].t);

/** The prices a drawing covers at time `t`. Lines and zones are taken to carry on to the right. */
export function bandAt(d: Drawing, t: number): [number, number] {
  const [a, b = a] = d.pts;
  if (d.tool === 'rect') return [Math.min(a.p, b.p), Math.max(a.p, b.p)];
  const p = LEVEL.includes(d.tool) ? a.p : a.p + ((b.p - a.p) * (t - a.t)) / (b.t - a.t);
  return [p, p];
}
/** Fires when price touches a line or enters a zone from outside. Leaving a zone is silent. */
export function checkDrawing(a: Alert, d: Drawing, price: number, t: number): Verdict {
  const [lo, hi] = bandAt(d, t), side = price > hi ? 'above' : price < lo ? 'below' : 'in';
  return { side, fired: a.side !== null && a.side !== side && a.side !== 'in' };
}

/** Start of the candle that covers `t`, in seconds. Weeks start on Monday, and 1970 began on a Thursday. */
export function candleStart(t: number, tf: Timeframe) {
  const step = TF_SECONDS[tf], from = tf === '1W' ? 4 * 86400 : 0;
  return Math.floor((t - from) / step) * step + from;
}
/** Price can wobble over a level many times a second, so a repeating alert rests this long between firings. */
export const REST = 60000;
const fire = (a: Alert, now: number): Alert => ({ ...a, ...(a.repeat ? { lastAt: now, count: (a.count ?? 0) + 1 } : { firedAt: now }), ringing: a.remind === 0 ? undefined : now });
type Outcome = { next: Alert; fired: boolean };

/** Applies a live price's verdict. `now` is in milliseconds. */
export function judge(a: Alert, v: Verdict, now: number): Outcome {
  // Only closed candles move these on, apart from finding out which side price starts on.
  if (a.repeat === 'close') return { next: a.side === null && v.side !== null ? { ...a, side: v.side } : a, fired: false };
  const rested = !a.lastAt || (a.repeat === 'bar' ? candleStart(a.lastAt / 1000, a.tf ?? '1h') !== candleStart(now / 1000, a.tf ?? '1h') : now - a.lastAt >= REST);
  if (v.fired && rested) return { next: { ...fire(a, now), side: v.side }, fired: true };
  return { next: v.side === a.side ? a : { ...a, side: v.side }, fired: false };
}

/** Goes through candles that have closed since the last look. The first look only notes where it is, so nothing from before the alert was set can fire it. */
export function judgeCloses(a: Alert, bars: Bar[], now: number, d?: Drawing | null): Outcome & { close: number } {
  const step = TF_SECONDS[a.tf ?? '1h'], done = bars.filter((b) => b.time + step <= now / 1000), last = done.at(-1);
  if (!last) return { next: a, fired: false, close: 0 };
  if (a.seen === undefined) return { next: { ...a, seen: last.time + step }, fired: false, close: 0 };
  let next = a, fired = false, close = 0;
  for (const b of done) {
    const end = b.time + step;
    if (end <= next.seen!) continue;
    const v = d ? checkDrawing(next, d, b.close, end) : checkAlert(next, b.close);
    next = { ...next, side: v.side, seen: end };
    if (v.fired) { fired = true; close = b.close; }
  }
  return { next: fired ? fire(next, now) : next, fired, close };
}

/** How often it goes off, in words. */
export function describe(a: Alert) {
  const how = a.repeat === 'always' ? 'Every time' : a.repeat === 'bar' ? `Once per ${a.tf} candle` : a.repeat === 'close' ? `When a ${a.tf} candle closes` : 'Once';
  return `${how}, ${a.remind === undefined ? 'alarm until stopped' : a.remind ? `rings every ${a.remind === 1 ? 'minute' : `${a.remind} minutes`}` : 'rings once'}`;
}
/** Alerts on a deleted drawing stay saved in case the deletion is undone. */
export const attached = (a: Alert, drawings: Record<string, Drawing[]>) => !a.drawing || !!drawings[a.symbol]?.some((d) => d.id === a.drawing);

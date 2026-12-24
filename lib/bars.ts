import type { Bar } from './types.ts';

/** Group bars into larger buckets aligned to UTC. */
export function aggregate(bars: Bar[], seconds: number): Bar[] {
  const out: Bar[] = [];
  for (const b of bars) {
    const time = Math.floor(b.time / seconds) * seconds;
    const last = out[out.length - 1];
    if (last && last.time === time) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
    } else out.push({ ...b, time });
  }
  return out;
}

/** Yahoo appends the live price as an off-grid bar. Fold it into the bar it belongs to. */
export function foldPartial(bars: Bar[], seconds: number): Bar[] {
  const out: Bar[] = [];
  for (const b of bars) {
    const last = out[out.length - 1];
    if (last && b.time <= last.time) continue;
    if (last && b.time - last.time < seconds) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
    } else out.push({ ...b });
  }
  return out;
}

/** First index whose time is >= t. */
export function lowerBound(bars: { time: number }[], t: number): number {
  let lo = 0, hi = bars.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].time < t) lo = m + 1; else hi = m;
  }
  return lo;
}

/** Bars fully closed by `cutoff`, so replay never shows a candle that is still forming. */
export const closedCount = (bars: Bar[], cutoff: number, seconds: number) => lowerBound(bars, cutoff - seconds + 1);

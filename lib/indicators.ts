import type { Bar } from './types.ts';

export type Series = (number | null)[];
export type IndicatorType = 'volume' | 'ema' | 'sma' | 'bb' | 'vwap' | 'rsi' | 'macd' | 'atr';
export type Indicator = { id: string; type: IndicatorType; params: number[]; color: string; hidden?: boolean };

export const INDICATORS: Record<IndicatorType, {
  name: string; about: string; params: { label: string; value: number }[]; pane: 'price' | 'own' | 'volume'; color: string;
}> = {
  ema: { name: 'EMA', about: 'Exponential moving average', params: [{ label: 'Length', value: 21 }], pane: 'price', color: '#F0B429' },
  sma: { name: 'SMA', about: 'Simple moving average', params: [{ label: 'Length', value: 50 }], pane: 'price', color: '#6FB7E9' },
  bb: { name: 'Bollinger', about: 'Volatility bands around an average', params: [{ label: 'Length', value: 20 }, { label: 'Deviations', value: 2 }], pane: 'price', color: '#8FA8B0' },
  vwap: { name: 'VWAP', about: 'Volume-weighted price, resets daily (UTC)', params: [], pane: 'price', color: '#D58BE0' },
  volume: { name: 'Volume', about: 'Traded volume per bar', params: [], pane: 'volume', color: '#5E7A83' },
  rsi: { name: 'RSI', about: 'Relative strength index', params: [{ label: 'Length', value: 14 }], pane: 'own', color: '#D58BE0' },
  macd: { name: 'MACD', about: 'Moving average convergence', params: [{ label: 'Fast', value: 12 }, { label: 'Slow', value: 26 }, { label: 'Signal', value: 9 }], pane: 'own', color: '#6FB7E9' },
  atr: { name: 'ATR', about: 'Average true range', params: [{ label: 'Length', value: 14 }], pane: 'own', color: '#F0B429' },
};

export function sma(src: Series, n: number): Series {
  const out: Series = new Array(src.length).fill(null);
  let sum = 0, count = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (v === null) continue;
    sum += v; count++;
    if (count > n) sum -= src[i - n]!;
    if (count >= n) out[i] = sum / n;
  }
  return out;
}

/** Exponential smoothing seeded with a simple average. alpha defaults to 2/(n+1). */
export function ema(src: Series, n: number, alpha = 2 / (n + 1)): Series {
  const out: Series = new Array(src.length).fill(null);
  let prev = 0, sum = 0, count = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (v === null) continue;
    count++;
    if (count < n) sum += v;
    else {
      prev = count === n ? (sum + v) / n : prev + alpha * (v - prev);
      out[i] = prev;
    }
  }
  return out;
}

export const closes = (bars: Bar[]): Series => bars.map((b) => b.close);

export function rsi(bars: Bar[], n: number): Series {
  const up: Series = [null], down: Series = [null];
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i].close - bars[i - 1].close;
    up.push(Math.max(d, 0)); down.push(Math.max(-d, 0));
  }
  const u = ema(up, n, 1 / n), d = ema(down, n, 1 / n);
  return bars.map((_, i) => {
    const a = u[i], b = d[i];
    if (a == null || b == null) return null;
    return a + b === 0 ? 50 : (100 * a) / (a + b);
  });
}

export function atr(bars: Bar[], n: number): Series {
  const tr = bars.map((b, i) => i === 0 ? b.high - b.low
    : Math.max(b.high, bars[i - 1].close) - Math.min(b.low, bars[i - 1].close));
  return ema(tr, n, 1 / n);
}

export function macd(bars: Bar[], fast: number, slow: number, signal: number): [Series, Series, Series] {
  const c = closes(bars), f = ema(c, fast), s = ema(c, slow);
  const line: Series = f.map((v, i) => (v === null || s[i] === null ? null : v - s[i]!));
  const sig = ema(line, signal);
  return [line.map((v, i) => (v === null || sig[i] === null ? null : v - sig[i]!)), line, sig];
}

export function bollinger(bars: Bar[], n: number, k: number): [Series, Series, Series] {
  const mid = sma(closes(bars), n);
  const upper: Series = [], lower: Series = [];
  for (let i = 0; i < bars.length; i++) {
    const m = mid[i];
    if (m === null) { upper.push(null); lower.push(null); continue; }
    let q = 0;
    for (let j = i - n + 1; j <= i; j++) q += (bars[j].close - m) ** 2;
    const d = k * Math.sqrt(q / n);
    upper.push(m + d); lower.push(m - d);
  }
  return [mid, upper, lower];
}

export function vwap(bars: Bar[]): Series {
  let day = -1, pv = 0, vol = 0;
  return bars.map((b) => {
    const d = Math.floor(b.time / 86400);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    pv += ((b.high + b.low + b.close) / 3) * b.volume; vol += b.volume;
    return vol > 0 ? pv / vol : null;
  });
}

/** Every indicator only looks backwards, so a full-history result can be revealed bar by bar in replay. */
export function compute(ind: Pick<Indicator, 'type' | 'params'>, bars: Bar[]): Series[] {
  const p = ind.params;
  switch (ind.type) {
    case 'ema': return [ema(closes(bars), p[0])];
    case 'sma': return [sma(closes(bars), p[0])];
    case 'bb': return bollinger(bars, p[0], p[1]);
    case 'vwap': return [vwap(bars)];
    case 'volume': return [bars.map((b) => b.volume)];
    case 'rsi': return [rsi(bars, p[0])];
    case 'macd': return macd(bars, p[0], p[1], p[2]);
    case 'atr': return [atr(bars, p[0])];
  }
}

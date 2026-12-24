import { atr } from './indicators.ts';
import type { Bar } from './types.ts';

export type SmcPart = 'structure' | 'swings' | 'liquidity' | 'blocks' | 'gaps' | 'levels' | 'opens' | 'sessions' | 'premium';
export type SmcOptions = { on: boolean; length: number; by: 'close' | 'wick'; tolerance: number; show: Record<SmcPart, boolean> };
export const SMC_PARTS: [SmcPart, string, string][] = [
  ['structure', 'Structure', 'Break of structure and change of character'], ['swings', 'Swing points', 'HH, HL, LH and LL'], ['liquidity', 'Liquidity', 'Equal highs and lows, and sweeps'],
  ['blocks', 'Order blocks', 'Last opposite candle before a break. The latest four still in play'], ['gaps', 'Fair value gaps', 'Three-candle imbalances. The latest four not yet filled'],
  ['levels', 'Previous highs and lows', 'Day, week and month'], ['opens', 'Opens', 'Day, week and month'], ['sessions', 'Killzones', 'Asia 20:00–00:00, London 02:00–05:00, New York 07:00–10:00, New York time'], ['premium', 'Premium and discount', 'Halfway line of the latest swing range'],
];
export const SMC_DEFAULT: SmcOptions = {
  on: false, length: 5, by: 'close', tolerance: 0.1,
  show: { structure: true, swings: true, liquidity: true, blocks: true, gaps: true, levels: true, opens: false, sessions: false, premium: false },
};

type Pivot = { i: number; price: number; high: boolean; tag: string };
export type Zone = { i: number; end: number | null; lo: number; hi: number; up: boolean; fill: number };
export type Smc = {
  pivots: Pivot[]; breaks: { from: number; to: number; price: number; up: boolean; kind: 'BOS' | 'CHoCH' }[]; sweeps: { from: number; to: number; price: number; high: boolean }[];
  equals: { a: number; b: number; price: number; high: boolean }[]; blocks: Zone[]; gaps: Zone[];
  levels: { name: string; from: number; price: number; open: boolean }[]; sessions: { name: string; from: number; to: number; hi: number; lo: number }[]; range: { from: number; hi: number; lo: number } | null;
};

/** How far price has come back into a zone since bar `from`. Null when no bar has followed yet. */
export function zoneStatus(bars: Bar[], from: number, to: number, lo: number, hi: number): { fill: number; gone: boolean } | null {
  from = Math.max(0, from);
  if (from >= to || hi <= lo) return null;
  const up = bars[from].close >= (lo + hi) / 2;
  let fill = 0;
  for (let i = from; i < to; i++) {
    const b = bars[i];
    fill = Math.max(fill, up ? (hi - b.low) / (hi - lo) : (b.high - lo) / (hi - lo));
    if (up ? b.close < lo : b.close > hi) return { fill: 1, gone: true };
  }
  return { fill: Math.min(1, fill), gone: false };
}

/** A swing high tops the `n` bars either side of it, so it is only known `n` bars later. */
export function findPivots(bars: Bar[], n: number): Pivot[] {
  const out: Pivot[] = [], last: Record<string, number | undefined> = {};
  for (let i = n; i < bars.length - n; i++) {
    let high = true, low = true;
    for (let k = 1; k <= n && (high || low); k++) {
      if (bars[i].high <= bars[i - k].high || bars[i].high < bars[i + k].high) high = false;
      if (bars[i].low >= bars[i - k].low || bars[i].low > bars[i + k].low) low = false;
    }
    if (high) { const p = bars[i].high; out.push({ i, price: p, high: true, tag: last.h === undefined ? '' : p > last.h ? 'HH' : 'LH' }); last.h = p; }
    if (low) { const p = bars[i].low; out.push({ i, price: p, high: false, tag: last.l === undefined ? '' : p > last.l ? 'HL' : 'LL' }); last.l = p; }
  }
  return out;
}

const hourIn = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });
const offsets = new Map<number, number>();
/** New York's offset from UTC in hours, taking daylight saving into account. */
function nyOffset(t: number) {
  const day = Math.floor(t / 86400);
  if (!offsets.has(day)) offsets.set(day, +hourIn.format((day * 86400 + 43200) * 1000) - 12);
  return offsets.get(day)!;
}
const ZONES: [string, number, number][] = [['Asia', 20, 24], ['London', 2, 5], ['New York', 7, 10]];
const PERIODS: [string, (t: number) => number][] = [
  ['D', (t) => Math.floor(t / 86400)], ['W', (t) => Math.floor((t / 86400 + 3) / 7)], ['M', (t) => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }],
];

/** Everything here reads closed bars in order. A result at bar i never depends on what came later, apart from when it ends. */
export function detect(bars: Bar[], step: number, o: Pick<SmcOptions, 'length' | 'by' | 'tolerance'>): Smc {
  const n = o.length, pivots = findPivots(bars, n), range14 = atr(bars, 14);
  const out: Smc = { pivots, breaks: [], sweeps: [], equals: [], blocks: [], gaps: [], levels: [], sessions: [], range: null };
  let hi: Pivot | null = null, lo: Pivot | null = null, trend = 0, next = 0, sweptHi = false, sweptLo = false, lastHi: Pivot | null = null, lastLo: Pivot | null = null;

  const block = (from: number, to: number, up: boolean) => {
    let m = from;
    for (let i = from; i < to; i++) if (up ? bars[i].low <= bars[m].low : bars[i].high >= bars[m].high) m = i;
    for (let i = m; i >= Math.max(0, m - 5); i--) if (up ? bars[i].close < bars[i].open : bars[i].close > bars[i].open) { m = i; break; }
    if (!out.blocks.some((b) => b.i === m && b.up === up)) out.blocks.push({ i: m, lo: bars[m].low, hi: bars[m].high, up, ...follow(to + 1, bars[m].low, bars[m].high, up) });
  };
  const follow = (from: number, low: number, high: number, up: boolean) => {
    let fill = 0;
    for (let i = from; i < bars.length; i++) {
      fill = Math.max(fill, (up ? high - bars[i].low : bars[i].high - low) / (high - low || 1));
      if (up ? bars[i].close < low : bars[i].close > high) return { end: i, fill: 1 };
    }
    return { end: null, fill: Math.min(1, fill) };
  };

  bars.forEach((b, j) => {
    // Swings join only once they are confirmed.
    for (; next < pivots.length && pivots[next].i + n <= j; next++) {
      const p = pivots[next], before = p.high ? lastHi : lastLo;
      if (before && Math.abs(before.price - p.price) <= o.tolerance * (range14[p.i] ?? 0)) out.equals.push({ a: before.i, b: p.i, price: (before.price + p.price) / 2, high: p.high });
      if (p.high) { hi = lastHi = p; sweptHi = false; } else { lo = lastLo = p; sweptLo = false; }
    }
    const top = o.by === 'close' ? b.close : b.high, base = o.by === 'close' ? b.close : b.low;
    if (hi && top > hi.price) { out.breaks.push({ from: hi.i, to: j, price: hi.price, up: true, kind: trend < 0 ? 'CHoCH' : 'BOS' }); block(hi.i, j, true); trend = 1; hi = null; }
    else if (hi && !sweptHi && b.high > hi.price) { out.sweeps.push({ from: hi.i, to: j, price: hi.price, high: true }); sweptHi = true; }
    if (lo && base < lo.price) { out.breaks.push({ from: lo.i, to: j, price: lo.price, up: false, kind: trend > 0 ? 'CHoCH' : 'BOS' }); block(lo.i, j, false); trend = -1; lo = null; }
    else if (lo && !sweptLo && b.low < lo.price) { out.sweeps.push({ from: lo.i, to: j, price: lo.price, high: false }); sweptLo = true; }

    if (j > 1) for (const up of [true, false]) {
      const low = up ? bars[j - 2].high : b.high, high = up ? b.low : bars[j - 2].low;
      if (high - low <= 0.25 * (range14[j] ?? Infinity)) continue;
      let end: number | null = null, fill = 0;
      for (let i = j + 1; i < bars.length; i++) { fill = Math.max(fill, (up ? high - bars[i].low : bars[i].high - low) / (high - low)); if (fill >= 1) { end = i; break; } }
      out.gaps.push({ i: j - 2, end, lo: low, hi: high, up, fill: Math.min(1, fill) });
    }
  });

  for (const [name, key] of PERIODS) {
    if (!bars.length || step > { D: 86400, W: 604800, M: 604800 }[name]!) continue;
    let i = bars.length - 1;
    const now = key(bars[i].time);
    while (i > 0 && key(bars[i - 1].time) === now) i--;
    if (!i) continue;
    out.levels.push({ name: `${name} open`, from: i, price: bars[i].open, open: true });
    const past = key(bars[i - 1].time);
    let k = i - 1, high = k, low = k;
    for (; k >= 0 && key(bars[k].time) === past; k--) { if (bars[k].high > bars[high].high) high = k; if (bars[k].low < bars[low].low) low = k; }
    // Without a bar before the period, its start may be missing and the high or low would be wrong.
    if (k < 0) continue;
    out.levels.push({ name: `P${name}H`, from: high, price: bars[high].high, open: false }, { name: `P${name}L`, from: low, price: bars[low].low, open: false });
  }
  if (step <= 3600) for (let i = Math.max(0, bars.length - Math.ceil((6 * 86400) / step)); i < bars.length; i++) {
    const t = bars[i].time + nyOffset(bars[i].time) * 3600, hour = (((t % 86400) + 86400) % 86400) / 3600, z = ZONES.find((x) => hour >= x[1] && hour < x[2]);
    if (!z) continue;
    const last = out.sessions[out.sessions.length - 1];
    if (last && last.name === z[0] && bars[i].time - bars[last.from].time < 6 * 3600) { last.to = i; last.hi = Math.max(last.hi, bars[i].high); last.lo = Math.min(last.lo, bars[i].low); }
    else out.sessions.push({ name: z[0], from: i, to: i, hi: bars[i].high, lo: bars[i].low });
  }
  const H = lastHi as Pivot | null, L = lastLo as Pivot | null;
  if (H && L && H.price > L.price) out.range = { from: Math.min(H.i, L.i), hi: H.price, lo: L.price };
  return out;
}

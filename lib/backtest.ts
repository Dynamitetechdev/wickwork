import type { Bar, Position, Side, Trade } from './types.ts';
import { atr, closes, ema, macd, rsi } from './indicators.ts';

export type StrategyId = 'emaCross' | 'rsiRevert' | 'breakout' | 'macdCross';
export const STRATEGIES: Record<StrategyId, { name: string; rule: string; params: { label: string; value: number }[] }> = {
  emaCross: { name: 'EMA crossover', rule: 'Long when the fast average crosses above the slow one, short when it crosses below.', params: [{ label: 'Fast', value: 9 }, { label: 'Slow', value: 21 }] },
  rsiRevert: { name: 'RSI reversal', rule: 'Long when RSI climbs back above the low level, short when it drops back below the high level.', params: [{ label: 'Length', value: 14 }, { label: 'Low', value: 30 }, { label: 'High', value: 70 }] },
  breakout: { name: 'Range breakout', rule: 'Long on a close above the prior N-bar high, short on a close below the prior N-bar low.', params: [{ label: 'Bars', value: 20 }] },
  macdCross: { name: 'MACD crossover', rule: 'Long when MACD crosses above its signal line, short when it crosses below.', params: [{ label: 'Fast', value: 12 }, { label: 'Slow', value: 26 }, { label: 'Signal', value: 9 }] },
};

export type BacktestConfig = {
  strategy: StrategyId; params: number[]; direction: 'both' | Side;
  stopAtr: number; targetR: number; riskPct: number; feeBps: number; capital: number;
};
export type BacktestResult = {
  trades: Trade[]; equity: { time: number; value: number }[]; net: number; netPct: number; winRate: number;
  profitFactor: number; maxDrawdownPct: number; avgR: number; holdPct: number; bars: number; from: number; to: number;
};

/** +1 long, -1 short, 0 nothing. Decided on the close of bar i, using bars up to and including i. */
export function signals(bars: Bar[], id: StrategyId, p: number[]): Int8Array {
  const out = new Int8Array(bars.length);
  const cross = (a: (number | null)[], b: (number | null)[]) => {
    for (let i = 1; i < bars.length; i++) {
      if (a[i] === null || b[i] === null || a[i - 1] === null || b[i - 1] === null) continue;
      if (a[i]! > b[i]! && a[i - 1]! <= b[i - 1]!) out[i] = 1;
      else if (a[i]! < b[i]! && a[i - 1]! >= b[i - 1]!) out[i] = -1;
    }
  };
  if (id === 'emaCross') cross(ema(closes(bars), p[0]), ema(closes(bars), p[1]));
  else if (id === 'macdCross') { const [, line, sig] = macd(bars, p[0], p[1], p[2]); cross(line, sig); }
  else if (id === 'rsiRevert') {
    const r = rsi(bars, p[0]);
    for (let i = 1; i < bars.length; i++) {
      const a = r[i - 1], b = r[i];
      if (a === null || b === null) continue;
      if (a < p[1] && b >= p[1]) out[i] = 1;
      else if (a > p[2] && b <= p[2]) out[i] = -1;
    }
  } else {
    const n = p[0];
    for (let i = n; i < bars.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - n; j < i; j++) { hi = Math.max(hi, bars[j].high); lo = Math.min(lo, bars[j].low); }
      if (bars[i].close > hi) out[i] = 1; else if (bars[i].close < lo) out[i] = -1;
    }
  }
  return out;
}

/** Stop or target hit inside this bar. If both were touched, assume the stop came first. Gaps fill at the open. */
export function barExit(pos: Pick<Position, 'side' | 'sl' | 'tp'>, b: Bar): { price: number; reason: 'stop' | 'target' } | null {
  if (pos.side === 'long') {
    if (b.low <= pos.sl) return { price: Math.min(b.open, pos.sl), reason: 'stop' };
    if (b.high >= pos.tp) return { price: Math.max(b.open, pos.tp), reason: 'target' };
  } else {
    if (b.high >= pos.sl) return { price: Math.max(b.open, pos.sl), reason: 'stop' };
    if (b.low <= pos.tp) return { price: Math.min(b.open, pos.tp), reason: 'target' };
  }
  return null;
}

export function openPosition(side: Side, entry: number, stopDistance: number, targetR: number, riskCash: number, time: number): Position {
  const d = side === 'long' ? 1 : -1;
  return { side, entry, sl: entry - d * stopDistance, tp: entry + d * stopDistance * targetR, initialRisk: stopDistance, riskCash, time };
}

export function closePosition(pos: Position, exit: number, time: number, reason: Trade['reason'], feeBps = 0): Trade {
  const move = pos.side === 'long' ? exit - pos.entry : pos.entry - exit;
  const fee = (pos.entry + exit) * (feeBps / 10000);
  const r = (move - fee) / pos.initialRisk;
  return { side: pos.side, entry: pos.entry, exit, openTime: pos.time, closeTime: time, r, pnl: r * pos.riskCash, reason };
}

export function runBacktest(bars: Bar[], cfg: BacktestConfig): BacktestResult {
  const sig = signals(bars, cfg.strategy, cfg.params);
  const range = atr(bars, 14);
  const trades: Trade[] = [], equity: { time: number; value: number }[] = [];
  let cash = cfg.capital, pos: Position | null = null, peak = cash, maxDd = 0;
  const close = (price: number, time: number, reason: Trade['reason']) => {
    const t = closePosition(pos!, price, time, reason, cfg.feeBps);
    trades.push(t); cash += t.pnl; pos = null;
  };
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], s = sig[i - 1];
    // Yesterday's signal fills at today's open.
    if (s !== 0) {
      const side: Side = s > 0 ? 'long' : 'short';
      if (pos && (pos as Position).side !== side) close(b.open, b.time, 'signal');
      const a = range[i - 1];
      if (!pos && a && cash > 0 && (cfg.direction === 'both' || cfg.direction === side))
        pos = openPosition(side, b.open, a * cfg.stopAtr, cfg.targetR, cash * (cfg.riskPct / 100), b.time);
    }
    if (pos) {
      const hit = barExit(pos, b);
      if (hit) close(hit.price, b.time, hit.reason);
    }
    if (pos && i === bars.length - 1) close(b.close, b.time, 'end');
    const open = pos as Position | null;
    const value = open ? cash + closePosition(open, b.close, b.time, 'end', cfg.feeBps).pnl : cash;
    peak = Math.max(peak, value);
    maxDd = Math.max(maxDd, (peak - value) / peak);
    equity.push({ time: b.time, value });
  }
  const wins = trades.filter((t) => t.pnl > 0);
  const gain = wins.reduce((x, t) => x + t.pnl, 0);
  const loss = -trades.filter((t) => t.pnl <= 0).reduce((x, t) => x + t.pnl, 0);
  const n = trades.length;
  return {
    trades, equity, net: cash - cfg.capital, netPct: ((cash - cfg.capital) / cfg.capital) * 100,
    winRate: n ? (wins.length / n) * 100 : 0, profitFactor: loss > 0 ? gain / loss : gain > 0 ? Infinity : 0,
    maxDrawdownPct: maxDd * 100, avgR: n ? trades.reduce((x, t) => x + t.r, 0) / n : 0,
    holdPct: bars.length ? (bars[bars.length - 1].close / bars[0].open - 1) * 100 : 0,
    bars: bars.length, from: bars[0]?.time ?? 0, to: bars[bars.length - 1]?.time ?? 0,
  };
}

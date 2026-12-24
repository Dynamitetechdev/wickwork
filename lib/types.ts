export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '1D', '1W'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '1D': 86400, '1W': 604800,
};

export type ChartStyle = 'candles' | 'bars' | 'line' | 'area';

export type ToolId =
  | 'trend' | 'arrow' | 'ray' | 'hline' | 'vline' | 'rect' | 'fib' | 'brush' | 'text' | 'long' | 'short' | 'measure';
export type Point = { t: number; p: number };
export type Drawing = { id: string; tool: ToolId; pts: Point[]; color: string; width: number; text?: string };

export type Alert = {
  id: string; symbol: string; price: number; when: 'above' | 'below' | 'cross';
  note: string; side: 'above' | 'below' | null; firedAt: number | null;
};

export type Side = 'long' | 'short';
export type Position = {
  side: Side; entry: number; sl: number; tp: number; initialRisk: number; riskCash: number; time: number;
};
export type Trade = {
  side: Side; entry: number; exit: number; openTime: number; closeTime: number;
  r: number; pnl: number; reason: 'stop' | 'target' | 'signal' | 'manual' | 'end';
};

import type { Indicator } from './indicators.ts';
import type { SmcOptions } from './smc.ts';

export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '1D', '1W'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '1D': 86400, '1W': 604800,
};

export type ChartStyle = 'candles' | 'bars' | 'line' | 'area';

export type ToolId =
  | 'trend' | 'arrow' | 'ray' | 'extended' | 'hline' | 'hray' | 'hseg' | 'vline' | 'cross' | 'info' | 'angle'
  | 'channel' | 'regression' | 'flat' | 'disjoint' | 'pitchfork' | 'schiff' | 'schiff2' | 'inside'
  | 'fib' | 'fibext' | 'fibchannel' | 'fibtime' | 'fibfan' | 'fibarc' | 'fibcircle' | 'fibspiral' | 'fibwedge' | 'pitchfan' | 'premium'
  | 'path' | 'polyline' | 'brush' | 'rect' | 'rotrect' | 'circle' | 'ellipse' | 'triangle' | 'arc' | 'curve' | 'curve2'
  | 'text' | 'note' | 'comment' | 'callout' | 'pricenote' | 'signpost' | 'flag' | 'up' | 'down'
  | 'long' | 'short' | 'pricerange' | 'daterange' | 'range' | 'measure' | 'forecast' | 'bars' | 'ghost';
export type Point = { t: number; p: number };
export type Level = { v: number; color?: string; off?: boolean };
/** `side` is where a label sits against its line or box, `align` where along it. */
export type Style = {
  color: string; width: number; dash?: 'dashed' | 'dotted'; fill?: number; extend?: boolean; extendLeft?: boolean; mid?: boolean;
  /** Say how far price has come back into this zone. */
  track?: boolean; levels?: Level[]; /** Hide level and price labels. */ plain?: boolean;
  /** Line opacity, 0 to 1. */ opacity?: number; /** Fill colour when it differs from the line. */ fillColor?: string;
  /** Show the price at each end, and the distance between them. */ prices?: boolean; stats?: boolean; /** Put a background behind text. */ boxed?: boolean;
  text?: string; size?: number; align?: 'start' | 'middle' | 'end'; side?: 'above' | 'on' | 'below';
};
export type Drawing = Style & { id: string; tool: ToolId; pts: Point[]; locked?: boolean; hidden?: boolean; closed?: boolean; /** Name given in the object list. */ name?: string; group?: string;
  /** Timeframes it shows on. All of them when missing. */
  tfs?: Timeframe[];
  /** Copied candles as [open, high, low, close], relative to the anchor price. */
  candles?: [number, number, number, number][];
};
export type Template = { id: string; family: string; name: string; style: Style };

/** A saved chart setup. Drawings belong to their symbol and are not part of it. */
export type Layout = { name: string; symbol: string; tf: Timeframe; style: ChartStyle; log: boolean; percent: boolean; invert: boolean; indicators: Indicator[]; smc: SmcOptions };

export type Alert = {
  id: string; symbol: string; price: number; when: 'above' | 'below' | 'cross';
  note: string; side: 'above' | 'below' | 'in' | null; firedAt: number | null;
  /** Follows this drawing instead of a fixed price. */
  drawing?: string;
  /** Kept but not watched. */
  paused?: boolean;
  /** Missing means it fires once and stops. `bar` is once per candle, `close` waits for a candle to close past the level. */
  repeat?: 'always' | 'bar' | 'close'; /** Candle size for `bar` and `close`. */ tf?: Timeframe;
  /** Missing means an alarm that sounds until someone stops it. Otherwise the minutes between rings, or 0 to ring once. */ remind?: number; /** When it last rang, until it is stopped. */ ringing?: number;
  /** For alerts that repeat: when it last fired, and how often. */ lastAt?: number; count?: number;
  /** Candles that ended by this time have been checked. */ seen?: number;
};

export type Side = 'long' | 'short';
export type Position = {
  side: Side; entry: number; sl: number; tp: number; initialRisk: number; riskCash: number; time: number;
};
export type Trade = {
  side: Side; entry: number; exit: number; openTime: number; closeTime: number;
  r: number; pnl: number; reason: 'stop' | 'target' | 'signal' | 'manual' | 'end';
};

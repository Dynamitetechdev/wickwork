import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { INDICATORS, type Indicator, type IndicatorType } from './indicators.ts';
import type { ThemeName } from './theme.ts';
import type { Alert, ChartStyle, Drawing, Position, Timeframe, ToolId, Trade } from './types.ts';

export const uid = () => Math.random().toString(36).slice(2, 10);
export const makeIndicator = (type: IndicatorType, params?: number[], color?: string): Indicator => ({
  id: uid(), type, params: params ?? INDICATORS[type].params.map((p) => p.value), color: color ?? INDICATORS[type].color,
});

/** Saved in this browser. */
type Settings = {
  symbol: string; tf: Timeframe; style: ChartStyle; magnet: boolean; log: boolean;
  theme: ThemeName; up: string; down: string; grid: boolean; watchWidth: number; watchOpen: boolean;
  watchlist: string[]; indicators: Indicator[]; drawings: Record<string, Drawing[]>; alerts: Alert[];
  set: (p: Partial<Settings>) => void;
};
export const useSettings = create<Settings>()(persist((set) => ({
  symbol: 'BTCUSDT', tf: '1h', style: 'candles', magnet: false, log: false,
  theme: 'light', up: '', down: '', grid: true, watchWidth: 320, watchOpen: true,
  watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'GOLD', 'SILVER', 'US30', 'US100', 'GER40', 'UK100', 'JP225', 'CHFJPY', 'AUDNZD', 'GBPAUD', 'EURCAD'],
  indicators: [makeIndicator('volume'), makeIndicator('ema', [21]), makeIndicator('ema', [200], '#6FB7E9')],
  drawings: {}, alerts: [],
  set,
}), { name: 'wickwork', version: 1 }));

export type Paper = { balance: number; position: Position | null; trades: Trade[] };
export const START_BALANCE = 10000;
export const freshPaper = (): Paper => ({ balance: START_BALANCE, position: null, trades: [] });

/** Lives only while the page is open. */
type Session = {
  status: 'loading' | 'ready' | 'error'; error: string; live: boolean; notice: string;
  tool: ToolId | null; selected: string | null;
  replay: 'off' | 'pick' | 'on'; playing: boolean; speed: number; cutoff: number; atEnd: boolean;
  paper: Paper; panel: 'backtest' | 'trades' | 'alerts' | null; dialog: 'symbol' | 'indicators' | 'settings' | null;
  toasts: { id: string; title: string; body: string }[];
  set: (p: Partial<Session>) => void;
  toast: (title: string, body: string) => void;
};
export const useSession = create<Session>()((set) => ({
  status: 'loading', error: '', live: false, notice: '', tool: null, selected: null,
  replay: 'off', playing: false, speed: 4, cutoff: 0, atEnd: false,
  paper: freshPaper(), panel: null, dialog: null, toasts: [],
  set,
  toast: (title, body) => {
    const id = uid();
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, title, body }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 9000);
  },
}));

import { create } from 'zustand';
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import { INDICATORS, type Indicator, type IndicatorType } from './indicators.ts';
import type { ThemeName } from './theme.ts';
import { SMC_DEFAULT, type SmcOptions } from './smc.ts';
import { STARTERS } from './styles.ts';
import type { Source } from './symbols.ts';
import type { Base } from './syncData.ts';
import { reconcile, type Drawn } from './tabs.ts';
import type { Alert, ChartStyle, Drawing, Layout, Position, Template, Timeframe, ToolId, Trade } from './types.ts';

export const uid = () => Math.random().toString(36).slice(2, 10);
export const makeIndicator = (type: IndicatorType, params?: number[], color?: string): Indicator => ({
  id: uid(), type, params: params ?? INDICATORS[type].params.map((p) => p.value), color: color ?? INDICATORS[type].color,
});

/** Saved in this browser. */
type Settings = {
  symbol: string; tf: Timeframe; style: ChartStyle; magnet: boolean; log: boolean; percent: boolean; invert: boolean; /** Show the time left in the current candle. */ countdown: boolean;
  theme: ThemeName; up: string; down: string; grid: boolean; watchWidth: number; watchOpen: boolean; side: 'watch' | 'objects';
  /** The open list. The others wait in `lists`. */
  watchlist: string[]; listName: string; lists: { name: string; ids: string[] }[];
  /** Tools on the phone toolbar: a tool, or a smart money marking as `smc:id`. */ pins: string[];
  indicators: Indicator[]; drawings: Record<string, Drawing[]>; alerts: Alert[];
  /** Where each symbol's price last came from. */ sources: Record<string, Source>;
  /** `using` is the template each tool draws with, by id. */
  layouts: Layout[]; /** The layout last saved or opened. */ layout: string;
  templates: Template[]; using: Partial<Record<ToolId, string>>;
  /** Keep a drawing tool active after use. */
  stay: boolean; lockAll: boolean; hideAll: boolean;
  /** Used to size long and short positions. */
  account: number; risk: number; smc: SmcOptions;
  /** The private link shared with other devices. Kept with the data it describes, so the two are always saved together. */
  link: { key: string; rev: number; base: Base } | null;
  set: (p: Partial<Settings>) => void;
};

const NAME = 'wickwork', VERSION = 2;
/** The saved copy as this tab last read or wrote it. If it differs now, another tab has written since. */
let known: string | null = null, absorbing = false, warned = false, tellDrawn: (drawn: Drawn) => void = () => {};
/** Takes in what other tabs changed. Every change here is saved at once, so nothing of this tab's own is waiting. */
function absorb(raw: string) {
  const before = known;
  known = raw;
  try {
    const theirs = JSON.parse(raw) as StorageValue<Settings>;
    if (theirs.version !== VERSION) return;
    const first = useSettings.getInitialState(), last = before ? (JSON.parse(before) as StorageValue<Settings>).state : first;
    const { next, drawn } = reconcile(useSettings.getState(), { ...first, ...last }, { ...first, ...theirs.state });
    if (!Object.keys(next).length) return;
    absorbing = true;
    useSettings.setState(next as Partial<Settings>);
    if (drawn.size) tellDrawn(drawn);
  } catch (e) { console.error('Could not read the saved copy', e); } finally { absorbing = false; }
}
function shelf(): PersistStorage<Settings> | undefined {
  try { if (typeof window === 'undefined' || !window.localStorage) return undefined; } catch { return undefined; }
  return {
    getItem: (name) => { known = localStorage.getItem(name); return known ? JSON.parse(known) : null; },
    setItem: (name, value) => {
      // Taking in another tab's changes is not a change to save. Answering would set the tabs off forever.
      if (absorbing) return;
      const raw = localStorage.getItem(name);
      if (raw && raw !== known) { absorb(raw); value = { ...value, state: useSettings.getState() }; }
      const text = JSON.stringify(value);
      try { if (text !== raw) localStorage.setItem(name, text); known = text; warned = false; } catch {
        if (!warned) useSession.getState().toast('Not saved', 'This browser has no room left or does not allow saving. New drawings will be lost when you refresh.');
        warned = true;
      }
    },
    removeItem: (name) => localStorage.removeItem(name),
  };
}
/** Follows other tabs until the returned function is called. Told about drawings that arrive, so undo history can include them. */
export function followTabs(onDrawn: (drawn: Drawn) => void) {
  const look = () => { const raw = localStorage.getItem(NAME); if (raw && raw !== known) absorb(raw); }, heard = (e: StorageEvent) => { if (e.key === NAME) look(); };
  tellDrawn = onDrawn;
  // A sleeping tab hears nothing, so it also looks when it is opened again.
  const back = () => { if (!document.hidden) look(); };
  window.addEventListener('storage', heard); window.addEventListener('pageshow', back); document.addEventListener('visibilitychange', back); look();
  return () => { window.removeEventListener('storage', heard); window.removeEventListener('pageshow', back); document.removeEventListener('visibilitychange', back); };
}
export const useSettings = create<Settings>()(persist((set) => ({
  symbol: 'BTCUSDT', tf: '1h', style: 'candles', magnet: false, log: false, percent: false, invert: false, countdown: true,
  theme: 'light', up: '', down: '', grid: true, watchWidth: 320, watchOpen: true, side: 'watch',
  watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'GOLD', 'SILVER', 'US30', 'US100', 'GER40', 'UK100', 'JP225', 'CHFJPY', 'AUDNZD', 'GBPAUD', 'EURCAD'],
  listName: 'Main', lists: [], pins: ['trend', 'hline', 'rect', 'fib', 'smc:Bullish OB'],
  indicators: [makeIndicator('volume'), makeIndicator('ema', [21]), makeIndicator('ema', [200], '#6FB7E9')],
  drawings: {}, alerts: [], sources: {}, layouts: [], layout: '', templates: STARTERS, using: {},
  stay: false, lockAll: false, hideAll: false, account: 10000, risk: 1, smc: SMC_DEFAULT, link: null,
  set,
}), {
  name: NAME, version: VERSION, storage: shelf(),
  // Lines used to start at 2 px. The two built-in templates that still say so follow the new default.
  migrate: (old) => {
    const s = old as Settings;
    return { ...s, ...(s.templates && { templates: s.templates.map((t) => ((t.id === 'support' || t.id === 'resistance') && t.style.width === 2 ? { ...t, style: { ...t.style, width: 1 } } : t)) }) };
  },
}));

export type Pointer = 'cross' | 'dot' | 'arrow' | 'eraser';
export type Paper = { balance: number; position: Position | null; trades: Trade[] };
export const START_BALANCE = 10000;
export const freshPaper = (): Paper => ({ balance: START_BALANCE, position: null, trades: [] });

export type Tab = 'watch' | 'chart' | 'explore' | 'alerts' | 'menu';
/** Sheets only the phone layout opens. */
export type MobileSheet = 'hub' | 'tools' | 'text' | 'look' | 'templates' | 'objects' | 'trade' | 'alert' | 'lists';

/** Lives only while the page is open. */
type Session = {
  status: 'loading' | 'ready' | 'error'; error: string; live: boolean; notice: string; /** Where the open chart's prices come from. */ source: Source;
  tool: ToolId | null; /** Smart money marking being placed, by id. */ preset: string | null; pointer: Pointer; selected: string[]; canPaste: boolean;
  /** Open right-click menu. `at` is set when it was opened on empty chart. */
  menu: { x: number; y: number; at?: { x: number; y: number }; price?: number | null; /** Opened on the price scale. */ scale?: boolean } | null;
  /** Asks the drawing bar to focus its text box. */ typing: boolean;
  replay: 'off' | 'pick' | 'on'; playing: boolean; speed: number; cutoff: number; atEnd: boolean;
  paper: Paper; panel: 'backtest' | 'trades' | 'alerts' | null; dialog: 'symbol' | 'indicators' | 'settings' | 'smc' | 'drawing' | 'quick' | 'date' | 'layouts' | 'save' | 'shortcuts' | 'link' | MobileSheet | null;
  toasts: { id: string; title: string; body: string }[];
  /** Phone layout: the open tab, and whether everything but the chart is hidden, which the desktop can do too. */
  tab: Tab; focus: boolean;
  /** Taps add to the selection. */ multi: boolean; /** The browser will not play sound until the page is clicked. */ muted: boolean;
  /** Link sync: checking what happened while away, when it last worked, what went wrong, and a link waiting for a yes. */ catching: boolean; synced: number; syncError: string; joining: string | null;
  /** Points placed so far, and whether the crosshair has been moved for the next one. */
  step: { n: number; aimed: boolean };
  /** What the alert sheet is for. */ editing: { symbol: string; id?: string };
  set: (p: Partial<Session>) => void;
  toast: (title: string, body: string) => void;
};
export const useSession = create<Session>()((set) => ({
  status: 'loading', error: '', live: false, notice: '', source: 'binance', tool: null, preset: null, pointer: 'cross', selected: [], canPaste: false, menu: null, typing: false,
  replay: 'off', playing: false, speed: 4, cutoff: 0, atEnd: false,
  paper: freshPaper(), panel: null, dialog: null, toasts: [],
  tab: 'chart', focus: false, multi: false, muted: false, catching: false, synced: 0, syncError: '', joining: null, step: { n: 0, aimed: false }, editing: { symbol: '' },
  set,
  toast: (title, body) => {
    const id = uid();
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, title, body }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 9000);
  },
}));

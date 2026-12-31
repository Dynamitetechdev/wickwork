import { useSyncExternalStore } from 'react';
import { useSettings } from './store';
import { SYMBOLS, decimals, everySeconds, getSymbol, learn, type Source } from './symbols';
import { TF_SECONDS, type Bar, type Timeframe } from './types';

export type Quote = { last: number; prev: number; dir: -1 | 0 | 1; at: number; source: Source };

const WS = 'wss://data-stream.binance.vision/stream?streams=';
const quotes = new Map<string, Quote>();
const listeners = new Map<string, Set<() => void>>();
const anyTick = new Set<(id: string, price: number, source: Source) => void>();

/** Websocket that reconnects with backoff. Returns a stop function. */
function stream(streams: string[], onData: (d: any) => void, onState?: (up: boolean) => void) {
  let ws: WebSocket | null = null, stopped = false, wait = 1000, timer: ReturnType<typeof setTimeout>;
  const open = () => {
    ws = new WebSocket(WS + streams.join('/'));
    ws.onopen = () => { wait = 1000; onState?.(true); };
    ws.onmessage = (e) => { if (!stopped) onData(JSON.parse(e.data).data); };
    ws.onclose = () => {
      if (stopped) return;
      onState?.(false);
      timer = setTimeout(open, wait);
      wait = Math.min(wait * 2, 30000);
    };
  };
  open();
  return () => { stopped = true; clearTimeout(timer); ws?.close(); };
}

export function setQuote(id: string, last: number, prev: number, source: Source) {
  const old = quotes.get(id);
  if (!old || old.last !== last || old.prev !== prev || old.source !== source) {
    quotes.set(id, { last, prev, source, dir: old ? (Math.sign(last - old.last) as Quote['dir']) || old.dir : 0, at: Date.now() });
    listeners.get(id)?.forEach((f) => f());
  }
  anyTick.forEach((f) => f(id, last, source));
}

/** Crypto pairs worth a live price: the built-in ones, the open chart, the watchlist and whatever an alert waits for. */
function wanted(): string[] {
  const { symbol, watchlist, alerts } = useSettings.getState();
  return [...new Set([symbol, ...watchlist, ...alerts.filter((a) => !a.firedAt && !a.paused).map((a) => a.symbol), ...SYMBOLS.map((s) => s.id)])].filter((id) => getSymbol(id).id === id && getSymbol(id).group === 'Crypto').slice(0, 90);
}

let stopQuotes: (() => void) | null = null;
export function startQuotes() {
  if (stopQuotes) return;
  const others = SYMBOLS.filter((s) => s.source === 'market').map((s) => s.id);
  let stop = () => {}, streamed = '', heard = 0, marketDue = 0, stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    const spot = wanted().filter((id) => getSymbol(id).source === 'binance').sort();
    if (spot.join() === streamed) return;
    streamed = spot.join(); stop();
    stop = stream(spot.map((id) => `${id.toLowerCase()}@miniTicker`), (d) => { heard = Date.now(); learn(d.s, decimals(d.c)); setQuote(d.s, +d.c, +d.o, 'binance'); });
  };
  const poll = async () => {
    // Some networks block Binance. Without its stream the server passes spot prices on as well.
    const crypto = wanted().filter((id) => getSymbol(id).source !== 'binance' || Date.now() - heard > 10000), market = Date.now() >= marketDue ? others : [], ids = [...crypto, ...market];
    let ok = !ids.length;
    try {
      const r = ids.length ? await fetch(`/api/quotes?symbols=${ids.join()}`) : null;
      if (r?.ok) {
        ok = true;
        for (const q of (await r.json()).quotes) {
          if (q.digits !== undefined) learn(q.id, q.digits);
          setQuote(q.id, q.last, q.prev, q.source);
          if (market.includes(q.id)) marketDue = Date.now() + everySeconds(q.source) * 1000 - 200;
        }
      }
    } catch { /* the next poll retries */ }
    if (market.length && marketDue < Date.now()) marketDue = Date.now() + 15000;
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(poll, !ok ? 8000 : document.hidden ? 10000 : crypto.length ? 3000 : Math.max(1000, Math.min(5000, marketDue - Date.now())));
  };
  // A pair just added should not wait for its turn.
  const off = useSettings.subscribe((s, old) => {
    if (s.symbol === old.symbol && s.watchlist === old.watchlist && s.alerts === old.alerts) return;
    connect();
    if (wanted().some((id) => !quotes.has(id) && getSymbol(id).source !== 'binance')) { clearTimeout(timer); timer = setTimeout(poll, 150); }
  });
  connect(); void poll();
  stopQuotes = () => { stopped = true; off(); stop(); clearTimeout(timer); stopQuotes = null; };
}

export const quoteOf = (id: string) => quotes.get(id);
export const lastPrice = (id: string) => quotes.get(id)?.last ?? null;
export function onAnyTick(f: (id: string, price: number, source: Source) => void) { anyTick.add(f); return () => { anyTick.delete(f); }; }

export function useQuote(id: string): Quote | undefined {
  return useSyncExternalStore(
    (f) => {
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id)!.add(f);
      return () => { listeners.get(id)!.delete(f); };
    },
    () => quotes.get(id), () => undefined,
  );
}

export type Page = { bars: Bar[]; source: Source; more: boolean };
export async function fetchBars(symbol: string, tf: Timeframe, opt: { before?: number; tail?: boolean; source?: Source } = {}): Promise<Page> {
  const q = new URLSearchParams({ symbol, tf });
  if (opt.before) q.set('before', String(opt.before));
  if (opt.tail) q.set('tail', '1');
  if (opt.source) q.set('source', opt.source);
  const res = await fetch(`/api/history?${q}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? 'Could not load prices');
  if (getSymbol(symbol).group === 'Crypto' && !opt.tail) learn(symbol, Math.max(0, ...(body as Page).bars.slice(-200).flatMap((b) => [decimals(b.open), decimals(b.high), decimals(b.low), decimals(b.close)])));
  return body;
}

/** Live updates for the open chart: `onBars` gets the newest bars, `onPrice` every trade in between. */
export function followBars(symbol: string, tf: Timeframe, source: Source, onBars: (b: Bar[]) => void, onPrice: (p: number) => void, onState: (up: boolean) => void) {
  const s = getSymbol(symbol);
  let alive = true;
  if (s.source === 'market') {
    const tail = () => fetchBars(symbol, tf, { tail: true, source }).then((p) => { if (alive) { onBars(p.bars); onState(true); } }).catch(() => { if (alive) onState(false); });
    void tail();
    const t = setInterval(tail, everySeconds(source) * 1000);
    return () => { alive = false; clearInterval(t); };
  }
  let heard = 0, newest = 0, asking = false, asked = 0;
  const streaming = () => Date.now() - heard < 8000;
  const ask = async () => {
    if (asking || Date.now() - asked < 1500) return;
    asking = true; asked = Date.now();
    try { const { bars } = await fetchBars(symbol, tf, { tail: true }); if (alive) { newest = bars.at(-1)?.time ?? newest; onBars(bars); onState(true); } }
    catch { if (alive && !streaming()) onState(false); }
    asking = false;
  };
  // Without a stream, candles come from the server and the watchlist's price moves the last one in between.
  const off = onAnyTick((id, price) => {
    if (id !== symbol || streaming() || !newest) return;
    // A price from after the candle's end belongs to the next one.
    if (Date.now() / 1000 >= newest + TF_SECONDS[tf]) void ask(); else onPrice(price);
  });
  const timer = setInterval(() => { if (!streaming()) void ask(); }, 10000);
  if (s.source !== 'binance') { void ask(); return () => { alive = false; off(); clearInterval(timer); }; }
  const k = s.ticker.toLowerCase(), first = setTimeout(() => { if (!streaming()) void ask(); }, 2500);
  const stop = stream([`${k}@kline_${tf.toLowerCase()}`, `${k}@aggTrade`], (d) => {
    heard = Date.now();
    if (d.e === 'aggTrade') onPrice(+d.p);
    else if (d.e === 'kline') { newest = d.k.t / 1000; onBars([{ time: newest, open: +d.k.o, high: +d.k.h, low: +d.k.l, close: +d.k.c, volume: +d.k.v }]); }
  }, (up) => { if (up) { onState(true); void ask(); } });
  return () => { alive = false; off(); clearInterval(timer); clearTimeout(first); stop(); };
}

export type Catalog = { ids: string[]; missing: string[] };
let catalog: { at: number; job: Promise<Catalog> } | null = null;
/** Every crypto pair on the exchanges, most traded first. Fetched when someone first searches. */
export function loadCatalog(): Promise<Catalog> {
  if (catalog && Date.now() - catalog.at < 3600000) return catalog.job;
  const job = fetch('/api/symbols').then(async (r) => {
    if (!r.ok) throw new Error('No list');
    const { list, missing } = (await r.json()) as { list: [string, number, number][]; missing: string[] };
    listed = new Map(list.map(([id, digits]) => [id, digits]));
    return { ids: list.map(([id]) => id), missing };
  });
  const mine = (catalog = { at: Date.now(), job });
  job.then((c) => { if (c.missing.length) mine.at = Date.now() - 3540000; }, () => { if (catalog === mine) catalog = null; });
  return job;
}
let listed = new Map<string, number>();
/** Remembers how a pair found by searching is quoted, before it is opened. */
export const adopt = (id: string) => { const d = listed.get(id); if (d !== undefined) learn(id, d); };

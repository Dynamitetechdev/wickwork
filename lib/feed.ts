import { useSyncExternalStore } from 'react';
import { SYMBOLS, everySeconds, getSymbol, type Source } from './symbols';
import type { Bar, Timeframe } from './types';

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

let stopQuotes: (() => void) | null = null;
export function startQuotes() {
  if (stopQuotes) return;
  const crypto = SYMBOLS.filter((s) => s.source === 'binance');
  const others = SYMBOLS.filter((s) => s.source === 'market').map((s) => s.id).join(',');
  const stop = stream(crypto.map((s) => `${s.ticker.toLowerCase()}@miniTicker`), (d) => setQuote(d.s, +d.c, +d.o, 'binance'));
  let timer: ReturnType<typeof setTimeout>, stopped = false;
  const poll = async () => {
    let wait = 15;
    try {
      const r = await fetch(`/api/quotes?symbols=${others}`);
      if (r.ok) for (const q of (await r.json()).quotes) { setQuote(q.id, q.last, q.prev, q.source); wait = Math.min(wait, everySeconds(q.source)); }
    } catch { /* the next poll retries */ }
    if (!stopped) timer = setTimeout(poll, wait * 1000);
  };
  poll();
  stopQuotes = () => { stopped = true; stop(); clearTimeout(timer); stopQuotes = null; };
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
  return body;
}

/** Live updates for the open chart: `onBars` gets the newest bars, `onPrice` every trade in between. */
export function followBars(symbol: string, tf: Timeframe, source: Source, onBars: (b: Bar[]) => void, onPrice: (p: number) => void, onState: (up: boolean) => void) {
  const s = getSymbol(symbol);
  let alive = true;
  const tail = () => fetchBars(symbol, tf, { tail: true, source }).then((p) => { if (alive) { onBars(p.bars); if (source !== 'binance') onState(true); } })
    .catch(() => { if (alive && source !== 'binance') onState(false); });
  if (source !== 'binance') {
    tail();
    const t = setInterval(tail, everySeconds(source) * 1000);
    return () => { alive = false; clearInterval(t); };
  }
  const k = s.ticker.toLowerCase();
  const stop = stream([`${k}@kline_${tf.toLowerCase()}`, `${k}@aggTrade`], (d) => {
    if (d.e === 'aggTrade') onPrice(+d.p);
    else if (d.e === 'kline') onBars([{ time: d.k.t / 1000, open: +d.k.o, high: +d.k.h, low: +d.k.l, close: +d.k.c, volume: +d.k.v }]);
  }, (up) => { onState(up); if (up) tail(); });
  return () => { alive = false; stop(); };
}

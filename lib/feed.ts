import { useSyncExternalStore } from 'react';
import { SYMBOLS, getSymbol } from './symbols';
import type { Bar, Timeframe } from './types';

export type Quote = { last: number; prev: number; dir: -1 | 0 | 1; at: number };

const WS = 'wss://data-stream.binance.vision/stream?streams=';
const quotes = new Map<string, Quote>();
const listeners = new Map<string, Set<() => void>>();
const anyTick = new Set<(id: string, price: number) => void>();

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

export function setQuote(id: string, last: number, prev: number) {
  const old = quotes.get(id);
  if (!old || old.last !== last || old.prev !== prev) {
    quotes.set(id, { last, prev, dir: old ? (Math.sign(last - old.last) as Quote['dir']) || old.dir : 0, at: Date.now() });
    listeners.get(id)?.forEach((f) => f());
  }
  anyTick.forEach((f) => f(id, last));
}

let stopQuotes: (() => void) | null = null;
export function startQuotes() {
  if (stopQuotes) return;
  const crypto = SYMBOLS.filter((s) => s.source === 'binance');
  const others = SYMBOLS.filter((s) => s.source === 'yahoo').map((s) => s.id).join(',');
  const stop = stream(crypto.map((s) => `${s.ticker.toLowerCase()}@miniTicker`), (d) => setQuote(d.s, +d.c, +d.o));
  const poll = async () => {
    try {
      const r = await fetch(`/api/quotes?symbols=${others}`);
      if (r.ok) for (const q of (await r.json()).quotes) setQuote(q.id, q.last, q.prev);
    } catch { /* the next poll retries */ }
  };
  poll();
  const timer = setInterval(poll, 15000);
  stopQuotes = () => { stop(); clearInterval(timer); stopQuotes = null; };
}

export const quoteOf = (id: string) => quotes.get(id);
export const lastPrice = (id: string) => quotes.get(id)?.last ?? null;
export function onAnyTick(f: (id: string, price: number) => void) { anyTick.add(f); return () => { anyTick.delete(f); }; }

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

export async function fetchBars(symbol: string, tf: Timeframe, opt: { before?: number; tail?: boolean; signal?: AbortSignal } = {}): Promise<Bar[]> {
  const q = new URLSearchParams({ symbol, tf });
  if (opt.before) q.set('before', String(opt.before));
  if (opt.tail) q.set('tail', '1');
  const res = await fetch(`/api/history?${q}`, { signal: opt.signal });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? 'Could not load prices');
  return body.bars;
}

/** Live updates for the open chart: `onBars` gets the newest bars, `onPrice` every trade in between. */
export function followBars(symbol: string, tf: Timeframe, onBars: (b: Bar[]) => void, onPrice: (p: number) => void, onState: (up: boolean) => void) {
  const s = getSymbol(symbol);
  let alive = true;
  const tail = () => fetchBars(symbol, tf, { tail: true }).then((b) => { if (alive) { onBars(b); if (s.source === 'yahoo') onState(true); } })
    .catch(() => { if (alive && s.source === 'yahoo') onState(false); });
  if (s.source === 'yahoo') {
    tail();
    const t = setInterval(tail, 15000);
    return () => { alive = false; clearInterval(t); };
  }
  const k = s.ticker.toLowerCase();
  const stop = stream([`${k}@kline_${tf.toLowerCase()}`, `${k}@aggTrade`], (d) => {
    if (d.e === 'aggTrade') onPrice(+d.p);
    else if (d.e === 'kline') onBars([{ time: d.k.t / 1000, open: +d.k.o, high: +d.k.h, low: +d.k.l, close: +d.k.c, volume: +d.k.v }]);
  }, (up) => { onState(up); if (up) tail(); });
  return () => { alive = false; stop(); };
}

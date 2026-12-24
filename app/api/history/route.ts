import { NextRequest, NextResponse } from 'next/server';
import { findSymbol } from '@/lib/symbols';
import { aggregate, foldPartial } from '@/lib/bars';
import { yahooChart } from '@/lib/yahoo';
import { TF_SECONDS, type Bar, type Timeframe } from '@/lib/types';

const YAHOO: Record<Timeframe, [interval: string, range: string, tail: string]> = {
  '1m': ['1m', '7d', '1d'], '5m': ['5m', '60d', '1d'], '15m': ['15m', '60d', '1d'], '30m': ['30m', '60d', '1d'],
  '1h': ['1h', '730d', '5d'], '2h': ['1h', '730d', '5d'], '4h': ['1h', '730d', '5d'], '1D': ['1d', 'max', '5d'], '1W': ['1wk', 'max', '1mo'],
};

async function binance(ticker: string, tf: Timeframe, before: number | null, limit: number): Promise<Bar[]> {
  const q = new URLSearchParams({ symbol: ticker, interval: tf.toLowerCase(), limit: String(limit) });
  if (before) q.set('endTime', String(before * 1000 - 1));
  const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Binance returned ${res.status}`);
  const rows: [number, string, string, string, string, string][] = await res.json();
  return rows.map((r) => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
}

async function yahoo(ticker: string, tf: Timeframe, tail: boolean): Promise<Bar[]> {
  const [interval, range, short] = YAHOO[tf];
  const c = await yahooChart(ticker, interval, tail ? short : range, tail ? 8 : 60);
  const q = c.indicators.quote[0];
  const shift = tf === '1D' || tf === '1W' ? c.meta.gmtoffset ?? 0 : null;
  const bars: Bar[] = [];
  (c.timestamp ?? []).forEach((t, i) => {
    const open = q.open[i], high = q.high[i], low = q.low[i], close = q.close[i];
    if (open == null || high == null || low == null || close == null) return;
    // Daily bars are stamped with the local open. Label them with the exchange's calendar date.
    const time = shift === null ? t : Math.floor((t + shift) / 86400) * 86400;
    bars.push({ time, open, high, low, close, volume: q.volume[i] ?? 0 });
  });
  if (tf === '2h' || tf === '4h') return aggregate(bars, TF_SECONDS[tf]);
  return foldPartial(bars, TF_SECONDS[tf]);
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const symbol = findSymbol(p.get('symbol') ?? '');
  const tf = p.get('tf') as Timeframe;
  if (!symbol || !(tf in TF_SECONDS)) return NextResponse.json({ error: 'Unknown symbol or timeframe' }, { status: 400 });
  const before = Number(p.get('before')) || null;
  const tail = p.get('tail') === '1';
  try {
    const bars = symbol.source === 'binance'
      ? await binance(symbol.ticker, tf, before, tail ? 3 : 1000)
      : before ? [] : await yahoo(symbol.ticker, tf, tail);
    return NextResponse.json({ bars });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Data source failed' }, { status: 502 });
  }
}

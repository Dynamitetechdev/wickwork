import { NextRequest, NextResponse } from 'next/server';
import { capitalBars, hasCapital } from '@/lib/capital';
import { cryptoBars } from '@/lib/exchanges';
import { findSymbol, type Source, type SymbolInfo } from '@/lib/symbols';
import { aggregate, foldPartial } from '@/lib/bars';
import { yahooChart } from '@/lib/yahoo';
import { TF_SECONDS, type Bar, type Timeframe } from '@/lib/types';

const YAHOO: Record<Timeframe, [interval: string, range: string, tail: string]> = {
  '1m': ['1m', '7d', '1d'], '5m': ['5m', '60d', '1d'], '15m': ['15m', '60d', '1d'], '30m': ['30m', '60d', '1d'],
  '1h': ['1h', '730d', '5d'], '2h': ['1h', '730d', '5d'], '4h': ['1h', '730d', '5d'], '1D': ['1d', 'max', '5d'], '1W': ['1wk', 'max', '1mo'],
};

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

type Answer = { bars: Bar[]; source: Source; /** Whether asking for older bars can find any. */ more: boolean };
/** `only` keeps a chart on the source it started with, since two sources never quite agree on price. */
async function load(s: SymbolInfo, tf: Timeframe, before: number | null, tail: boolean, only: string | null): Promise<Answer> {
  if (s.source !== 'market') return { ...(await cryptoBars(s, tf, before, tail)), source: s.source };
  // Once Capital.com is set up it is the only source. An error with a retry beats a chart that quietly changes to other prices.
  if (only !== 'yahoo' && hasCapital()) { const bars = await capitalBars(s.epic!, tf, before, tail); return { bars, source: 'capital', more: bars.length > 0 }; }
  if (only === 'capital') throw new Error('Capital.com is not set up');
  return { bars: before ? [] : await yahoo(s.ticker, tf, tail), source: 'yahoo', more: false };
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const symbol = findSymbol(p.get('symbol') ?? '');
  const tf = p.get('tf') as Timeframe;
  if (!symbol || !(tf in TF_SECONDS)) return NextResponse.json({ error: 'Unknown symbol or timeframe' }, { status: 400 });
  try {
    return NextResponse.json(await load(symbol, tf, Number(p.get('before')) || null, p.get('tail') === '1', p.get('source')));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Data source failed' }, { status: 502 });
  }
}

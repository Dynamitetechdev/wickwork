import { NextRequest, NextResponse } from 'next/server';
import { capitalQuotes, hasCapital } from '@/lib/capital';
import { findSymbol } from '@/lib/symbols';
import { yahooChart } from '@/lib/yahoo';

export async function GET(req: NextRequest) {
  const ids = [...new Set((req.nextUrl.searchParams.get('symbols') ?? '').split(','))].slice(0, 40);
  const list = ids.flatMap((id) => { const s = findSymbol(id); return s && s.source !== 'binance' ? [s] : []; });
  // Once Capital.com is set up nothing falls back to Yahoo. The watchlist keeps its last prices until the next check.
  if (hasCapital() && list.length) {
    try {
      const found = await capitalQuotes(list.map((s) => s.epic!));
      return NextResponse.json({ quotes: list.flatMap((s) => { const q = found.get(s.epic!); return q ? [{ id: s.id, ...q, source: 'capital' }] : []; }) });
    } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Data source failed' }, { status: 502 }); }
  }
  const rows = await Promise.allSettled(list.map(async (s) => {
    const { meta } = await yahooChart(s.ticker, '1d', '1d', 8);
    const last = meta.regularMarketPrice;
    const pct = meta.regularMarketChangePercent;
    const prev = pct !== undefined ? last / (1 + pct / 100) : meta.chartPreviousClose ?? last;
    return { id: s.id, last, prev, source: 'yahoo' };
  }));
  return NextResponse.json({ quotes: rows.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])) });
}

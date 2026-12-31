import { NextRequest, NextResponse } from 'next/server';
import { capitalQuotes, hasCapital } from '@/lib/capital';
import { cryptoQuotes } from '@/lib/exchanges';
import { findSymbol, type SymbolInfo } from '@/lib/symbols';
import { yahooChart } from '@/lib/yahoo';

/** Once Capital.com is set up nothing falls back to Yahoo. The watchlist keeps its last prices until the next check. */
async function marketQuotes(list: SymbolInfo[]) {
  if (!list.length) return [];
  if (hasCapital()) {
    const found = await capitalQuotes(list.map((s) => s.epic!));
    return list.flatMap((s) => { const q = found.get(s.epic!); return q ? [{ id: s.id, ...q, source: 'capital' }] : []; });
  }
  const rows = await Promise.allSettled(list.map(async (s) => {
    const { meta } = await yahooChart(s.ticker, '1d', '1d', 8);
    const last = meta.regularMarketPrice;
    const pct = meta.regularMarketChangePercent;
    const prev = pct !== undefined ? last / (1 + pct / 100) : meta.chartPreviousClose ?? last;
    return { id: s.id, last, prev, source: 'yahoo' };
  }));
  return rows.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
}

export async function GET(req: NextRequest) {
  const ids = [...new Set((req.nextUrl.searchParams.get('symbols') ?? '').split(','))].slice(0, 100), list = ids.flatMap((id) => findSymbol(id) ?? []);
  const crypto = list.filter((s) => s.source !== 'market'), market = list.filter((s) => s.source === 'market');
  // Trouble with one kind of price must not hold back the other.
  const [a, b] = await Promise.allSettled([marketQuotes(market), cryptoQuotes(crypto)]);
  if (a.status === 'rejected' && !(b.status === 'fulfilled' && b.value.length)) return NextResponse.json({ error: a.reason instanceof Error ? a.reason.message : 'Data source failed' }, { status: 502 });
  return NextResponse.json({ quotes: [a, b].flatMap((r): object[] => (r.status === 'fulfilled' ? r.value : [])) });
}

import { NextRequest, NextResponse } from 'next/server';
import { capitalQuotes, hasCapital, type CapitalQuote } from '@/lib/capital';
import { findSymbol } from '@/lib/symbols';
import { yahooChart } from '@/lib/yahoo';

export async function GET(req: NextRequest) {
  const ids = [...new Set((req.nextUrl.searchParams.get('symbols') ?? '').split(','))].slice(0, 40);
  const list = ids.flatMap((id) => { const s = findSymbol(id); return s && s.source !== 'binance' ? [s] : []; });
  const capital = hasCapital() && list.length ? await capitalQuotes(list.map((s) => s.epic!)).catch(() => new Map<string, CapitalQuote>()) : new Map<string, CapitalQuote>();
  const rows = await Promise.allSettled(list.map(async (s) => {
    const c = capital.get(s.epic!);
    if (c) return { id: s.id, ...c, source: 'capital' };
    const { meta } = await yahooChart(s.ticker, '1d', '1d', 8);
    const last = meta.regularMarketPrice;
    const pct = meta.regularMarketChangePercent;
    const prev = pct !== undefined ? last / (1 + pct / 100) : meta.chartPreviousClose ?? last;
    return { id: s.id, last, prev, source: 'yahoo' };
  }));
  return NextResponse.json({ quotes: rows.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])) });
}

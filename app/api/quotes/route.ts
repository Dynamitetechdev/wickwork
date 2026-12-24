import { NextRequest, NextResponse } from 'next/server';
import { findSymbol } from '@/lib/symbols';
import { yahooChart } from '@/lib/yahoo';

export async function GET(req: NextRequest) {
  const ids = [...new Set((req.nextUrl.searchParams.get('symbols') ?? '').split(','))].slice(0, 40);
  const rows = await Promise.allSettled(ids.map(async (id) => {
    const s = findSymbol(id);
    if (!s || s.source !== 'yahoo') return null;
    const { meta } = await yahooChart(s.ticker, '1d', '1d', 8);
    const last = meta.regularMarketPrice;
    const pct = meta.regularMarketChangePercent;
    const prev = pct !== undefined ? last / (1 + pct / 100) : meta.chartPreviousClose ?? last;
    return { id, last, prev };
  }));
  return NextResponse.json({ quotes: rows.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : [])) });
}

type Chart = {
  meta: { regularMarketPrice: number; regularMarketChangePercent?: number; chartPreviousClose?: number; gmtoffset?: number };
  timestamp?: number[];
  indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] };
};

export async function yahooChart(ticker: string, interval: string, range: string, revalidate: number): Promise<Chart> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${interval}&range=${range}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000), next: { revalidate },
  });
  if (!res.ok) throw new Error(`Yahoo returned ${res.status}`);
  const chart = (await res.json()).chart?.result?.[0];
  if (!chart) throw new Error('Yahoo returned no data');
  return chart;
}

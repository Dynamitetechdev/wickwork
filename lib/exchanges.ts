import { decimals, findSymbol, type SymbolInfo } from './symbols.ts';
import { TF_SECONDS, type Bar, type Timeframe } from './types.ts';

/**
 * Crypto prices from public exchange endpoints, which need no key. Server only: some networks block
 * exchanges by name, so the browser asks this server instead.
 */
export type Venue = 'binance' | 'binance-perp' | 'bybit' | 'kucoin';
export const VENUE_NAME: Record<Venue, string> = { binance: 'Binance', 'binance-perp': 'Binance futures', bybit: 'Bybit', kucoin: 'KuCoin' };
const HOST: Record<Venue, string> = { binance: 'https://data-api.binance.vision', 'binance-perp': 'https://fapi.binance.com', bybit: 'https://api.bybit.com', kucoin: 'https://api-futures.kucoin.com' };
/** Tests point these at a stand-in. */
const host = (v: Venue) => process.env[`EXCHANGE_${v.replace('-', '_').toUpperCase()}`] ?? HOST[v];

async function get(v: Venue, path: string, wait = 9000): Promise<any> {
  const res = await fetch(host(v) + path, { cache: 'no-store', signal: AbortSignal.timeout(wait) }).catch(() => { throw new Error(`Could not reach ${VENUE_NAME[v]}`); });
  // Exchanges answer 403 or 451 to servers in countries they do not serve.
  if (res.status === 403 || res.status === 451) throw new Error(`${VENUE_NAME[v]} refuses requests from this server's location`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(`${VENUE_NAME[v]} returned ${res.status}`);
  if (v === 'bybit') { if (body.retCode !== 0) throw new Error(`Bybit: ${body.retMsg}`); return body.result; }
  if (v === 'kucoin') { if (body.code !== '200000') throw new Error(`KuCoin: ${body.msg ?? body.code}`); return body.data; }
  return body;
}

// ---------- candles ----------

const BYBIT: Record<Timeframe, string> = { '1m': '1', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '2h': '120', '4h': '240', '1D': 'D', '1W': 'W' };
type Row = (string | number)[];
/** All of these list time, open, high, low, close, volume, but not in the same direction. */
export const rowsToBars = (rows: Row[]): Bar[] => {
  const seen = new Set<number>();
  return rows.map((r) => ({ time: +r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] || 0 }))
    .filter((b) => [b.time, b.open, b.high, b.low, b.close].every(Number.isFinite) && !seen.has(b.time) && !!seen.add(b.time)).sort((a, b) => a.time - b.time);
};

const KUCOIN_PAGE = 200, KUCOIN_PAGES = 5;
export async function cryptoBars(s: SymbolInfo, tf: Timeframe, before: number | null, tail: boolean): Promise<{ bars: Bar[]; more: boolean }> {
  const v = s.source as Venue, sym = encodeURIComponent(s.ticker), step = TF_SECONDS[tf] * 1000, n = tail ? 3 : 1000, end = before ? before * 1000 - 1 : null;
  if (v === 'kucoin') {
    // It hands out 200 candles at a time, so a page is made of several stretches of time asked for together.
    const last = end ?? Date.now(), parts = tail ? [[last - 4 * step, last]] : Array.from({ length: KUCOIN_PAGES }, (_, i) => [last - (i + 1) * KUCOIN_PAGE * step + 1, last - i * KUCOIN_PAGE * step]);
    const pages = await Promise.all(parts.map(([from, to]) => get(v, `/api/v1/kline/query?symbol=${sym}&granularity=${step / 60000}&from=${from}&to=${to}`)));
    const bars = rowsToBars(pages.flatMap((p) => p ?? [])).filter((b) => !before || b.time < before);
    return { bars, more: bars.length > 0 };
  }
  const path = v === 'bybit' ? `/v5/market/kline?category=linear&symbol=${sym}&interval=${BYBIT[tf]}&limit=${n}${end ? `&end=${end}` : ''}`
    : `${v === 'binance' ? '/api/v3' : '/fapi/v1'}/klines?symbol=${sym}&interval=${tf.toLowerCase()}&limit=${n}${end ? `&endTime=${end}` : ''}`;
  const body = await get(v, path), bars = rowsToBars(v === 'bybit' ? body.list ?? [] : body);
  return { bars, more: bars.length >= 1000 };
}

// ---------- latest prices ----------

export type CryptoQuote = { id: string; last: number; prev: number; digits: number; source: Venue };
const quote = (s: SymbolInfo, last: unknown, prev: number): CryptoQuote[] => (Number(last) > 0 ? [{ id: s.id, last: Number(last), prev: prev > 0 ? prev : Number(last), digits: decimals(last as string), source: s.source as Venue }] : []);

async function one(s: SymbolInfo): Promise<CryptoQuote[]> {
  const v = s.source as Venue, sym = encodeURIComponent(s.ticker);
  if (v === 'bybit') { const t = (await get(v, `/v5/market/tickers?category=linear&symbol=${sym}`, 6000)).list?.[0]; return t ? quote(s, t.lastPrice, +t.prevPrice24h) : []; }
  if (v === 'kucoin') { const t = await get(v, `/api/v1/contracts/${sym}`, 6000); return t ? quote(s, t.lastTradePrice, t.lastTradePrice / (1 + (t.priceChgPct || 0))) : []; }
  const t = await get(v, `${v === 'binance' ? '/api/v3' : '/fapi/v1'}/ticker/24hr?symbol=${sym}`, 6000);
  return quote(s, t.lastPrice, +t.openPrice);
}
/** One pair or exchange failing leaves the others alone. */
export async function cryptoQuotes(list: SymbolInfo[]): Promise<CryptoQuote[]> {
  const spot = list.filter((s) => s.source === 'binance'), rest = list.filter((s) => s.source !== 'binance');
  const together = async () => {
    if (!spot.length) return [];
    const byTicker = new Map(spot.map((s) => [s.ticker, s]));
    try { return (await get('binance', `/api/v3/ticker/24hr?type=MINI&symbols=${encodeURIComponent(JSON.stringify([...byTicker.keys()]))}`, 6000)).flatMap((t: any) => quote(byTicker.get(t.symbol)!, t.lastPrice, +t.openPrice)); }
    // A single delisted pair makes it refuse the whole list.
    catch { return (await Promise.allSettled(spot.map(one))).flatMap((r) => (r.status === 'fulfilled' ? r.value : [])); }
  };
  const [a, b] = await Promise.all([together(), Promise.allSettled(rest.map(one))]);
  return [...a, ...b.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))];
}

// ---------- everything there is to search ----------

/** A pair, how many decimals it is quoted in, and a day's trading in its quote currency, which ranks the results. */
export type Listed = [id: string, digits: number, turnover: number];
const DAY = 86400000;
const LISTS: Record<Venue, () => Promise<Listed[]>> = {
  binance: async () => (await get('binance', '/api/v3/ticker/24hr?type=MINI', 20000)).flatMap((t: any): Listed[] => (/(USDT|USDC|BTC)$/.test(t.symbol) && t.closeTime > Date.now() - DAY && +t.lastPrice > 0
    ? [[t.symbol, decimals(t.lastPrice), +t.quoteVolume * (t.symbol.endsWith('BTC') ? 5e4 : 1)]] : [])),
  // Names with an underscore are contracts that expire.
  'binance-perp': async () => (await get('binance-perp', '/fapi/v1/ticker/24hr', 20000)).flatMap((t: any): Listed[] => (/^[A-Z0-9]+(USDT|USDC)$/.test(t.symbol) && t.closeTime > Date.now() - DAY && +t.lastPrice > 0 ? [[`BINANCE:${t.symbol}.P`, decimals(t.lastPrice), +t.quoteVolume]] : [])),
  bybit: async () => ((await get('bybit', '/v5/market/tickers?category=linear', 20000)).list ?? []).flatMap((t: any): Listed[] => (/^[A-Z0-9]+(USDT|PERP)$/.test(t.symbol) && !+(t.deliveryTime || 0) && +t.lastPrice > 0
    ? [[`BYBIT:${t.symbol.replace(/PERP$/, 'USDC')}.P`, decimals(t.lastPrice), +t.turnover24h]] : [])),
  kucoin: async () => (await get('kucoin', '/api/v1/contracts/active', 20000)).flatMap((t: any): Listed[] => (/^[A-Z0-9]+(USDT|USDC)M$/.test(t.symbol) && !t.expireDate && t.lastTradePrice > 0
    ? [[`KUCOIN:${t.symbol.slice(0, -1).replace(/^XBT/, 'BTC')}.P`, decimals(t.tickSize ?? t.lastTradePrice), +t.turnoverOf24h || 0]] : [])),
};
export async function listCrypto(): Promise<{ list: Listed[]; missing: string[] }> {
  const venues = Object.keys(LISTS) as Venue[], got = await Promise.allSettled(venues.map((v) => LISTS[v]())), missing: string[] = [];
  const list = got.flatMap((r, i) => {
    if (r.status === 'fulfilled' && r.value.length) return r.value;
    missing.push(VENUE_NAME[venues[i]]); console.error('list', venues[i], r.status === 'rejected' ? r.reason?.message : 'empty');
    return [];
  });
  // Leaves out anything the rest of the app could not open.
  return { list: list.filter(([id]) => findSymbol(id)).map(([id, d, t]): Listed => [id, d, Math.round(t)]).sort((a, b) => b[2] - a[2]), missing };
}

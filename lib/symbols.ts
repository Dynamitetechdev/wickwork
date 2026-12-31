export type SymbolInfo = {
  id: string; name: string; group: 'Crypto' | 'Metals' | 'Indices' | 'Forex';
  /** `market` symbols come from Capital.com when it is set up, and from Yahoo only when it is not. */
  source: 'binance' | 'binance-perp' | 'bybit' | 'kucoin' | 'market'; ticker: string; digits: number;
  /** Its name at Capital.com. */ epic?: string;
};
/** Where a price came from. */
export type Source = 'binance' | 'binance-perp' | 'bybit' | 'kucoin' | 'capital' | 'yahoo';

const s = (
  id: string, name: string, group: SymbolInfo['group'], source: SymbolInfo['source'], ticker: string, digits: number, epic = source === 'market' ? id : undefined,
): SymbolInfo => ({ id, name, group, source, ticker, digits, epic });

export const SYMBOLS: SymbolInfo[] = [
  s('BTCUSDT', 'Bitcoin / Tether', 'Crypto', 'binance', 'BTCUSDT', 2),
  s('ETHUSDT', 'Ethereum / Tether', 'Crypto', 'binance', 'ETHUSDT', 2),
  s('SOLUSDT', 'Solana / Tether', 'Crypto', 'binance', 'SOLUSDT', 2),
  s('BNBUSDT', 'BNB / Tether', 'Crypto', 'binance', 'BNBUSDT', 2),
  s('XRPUSDT', 'XRP / Tether', 'Crypto', 'binance', 'XRPUSDT', 4),
  s('GOLD', 'Gold', 'Metals', 'market', 'GC=F', 2),
  s('SILVER', 'Silver', 'Metals', 'market', 'SI=F', 3),
  // The cash indices trade only a few hours a day, which leaves a jump every morning. Futures trade nearly round the clock.
  s('US30', 'Dow Jones 30', 'Indices', 'market', 'YM=F', 1),
  s('US100', 'Nasdaq 100', 'Indices', 'market', 'NQ=F', 1),
  s('US500', 'S&P 500', 'Indices', 'market', 'ES=F', 1),
  s('GER40', 'DAX 40', 'Indices', 'market', '^GDAXI', 1, 'DE40'),
  s('UK100', 'FTSE 100', 'Indices', 'market', '^FTSE', 1),
  s('JP225', 'Nikkei 225', 'Indices', 'market', 'NIY=F', 0, 'J225'),
  s('EURUSD', 'Euro / US dollar', 'Forex', 'market', 'EURUSD=X', 5),
  s('GBPUSD', 'Pound / US dollar', 'Forex', 'market', 'GBPUSD=X', 5),
  s('USDJPY', 'US dollar / Yen', 'Forex', 'market', 'USDJPY=X', 3),
  s('CHFJPY', 'Swiss franc / Yen', 'Forex', 'market', 'CHFJPY=X', 3),
  s('AUDNZD', 'Australian / New Zealand dollar', 'Forex', 'market', 'AUDNZD=X', 5),
  s('GBPAUD', 'Pound / Australian dollar', 'Forex', 'market', 'GBPAUD=X', 5),
  s('EURCAD', 'Euro / Canadian dollar', 'Forex', 'market', 'EURCAD=X', 5),
];
export const sourceName = (id: string, source: Source) => source === 'binance' ? 'Binance' : source === 'binance-perp' ? 'Binance futures' : source === 'bybit' ? 'Bybit' : source === 'kucoin' ? 'KuCoin' : source === 'capital' ? 'Capital.com' : findSymbol(id)?.ticker.endsWith('=F') ? 'Yahoo futures' : 'Yahoo';
/** Seconds between price checks. Binance spot streams instead, when the network allows it. */
export const everySeconds = (source: Source) => (source === 'capital' ? 5 : source === 'yahoo' ? 15 : 3);
export const GROUPS = ['Crypto', 'Metals', 'Indices', 'Forex'] as const;
const byId = new Map(SYMBOLS.map((x) => [x.id, x]));

/** Decimals in a quoted price, leaving out the zeros some exchanges pad with. */
export function decimals(v: number | string) {
  const s = /e/i.test(String(v)) ? Number(v).toFixed(12) : String(v), dot = s.indexOf('.');
  return dot < 0 ? 0 : Math.min(10, s.slice(dot + 1).replace(/0+$/, '').length);
}

const PERP = /^(BINANCE|BYBIT|KUCOIN):([A-Z0-9]{1,24})(USDT|USDC)\.P$/, SPOT = /^([A-Z0-9]{1,20})(USDT|USDC|BTC)$/;
const VENUES = { BINANCE: ['binance-perp', 'Binance'], BYBIT: ['bybit', 'Bybit'], KUCOIN: ['kucoin', 'KuCoin'] } as const;
/** Any other crypto pair can be read from its id: `ADAUSDT` is Binance spot, `BYBIT:HYPEUSDT.P` a perpetual at Bybit. */
function readId(id: string): SymbolInfo | undefined {
  const p = PERP.exec(id);
  if (p) {
    const [, venue, base, quote] = p, [source, name] = VENUES[venue as keyof typeof VENUES];
    const ticker = source === 'kucoin' ? `${base === 'BTC' ? 'XBT' : base}${quote}M` : source === 'bybit' && quote === 'USDC' ? `${base}PERP` : base + quote;
    return { id, name: `${base} / ${quote} perpetual, ${name}`, group: 'Crypto', source, ticker, digits: learned[id] ?? 4 };
  }
  const m = SPOT.exec(id);
  return m ? { id, name: `${m[1]} / ${m[2]}, Binance spot`, group: 'Crypto', source: 'binance', ticker: id, digits: learned[id] ?? 4 } : undefined;
}
/** Decimals of pairs outside the built-in list, remembered so prices read right before the first quote arrives. */
const SHELF = 'wickwork-digits';
const learned: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem(SHELF) ?? '{}'); } catch { return {}; } })();
/** A single price can end in a zero that was dropped, so the count only ever grows. */
export function learn(id: string, digits: number) {
  if (builtIn.has(id) || !(digits > (learned[id] ?? -1))) return;
  learned[id] = digits;
  const s = byId.get(id);
  if (s) s.digits = digits;
  try { localStorage.setItem(SHELF, JSON.stringify(learned)); } catch { /* private window */ }
}
const builtIn = new Set(SYMBOLS.map((x) => x.id));
export function findSymbol(id: string): SymbolInfo | undefined {
  const known = byId.get(id);
  if (known) return known;
  const s = readId(id);
  if (s) byId.set(id, s);
  return s;
}
export const getSymbol = (id: string) => findSymbol(id) ?? SYMBOLS[0];
/** `HYPEUSDT.P`, and where it trades when that is not obvious. */
export const label = (id: string) => id.slice(id.indexOf(':') + 1);
export const venue = (id: string) => (id.includes(':') ? VENUES[id.slice(0, id.indexOf(':')) as keyof typeof VENUES]?.[1] ?? '' : '');
export const fullLabel = (id: string) => (venue(id) ? `${label(id)} (${venue(id)})` : id);

/** Finds pairs by coin, exchange or kind, such as `hype`, `hype bybit` or `btc perp`. The list comes in with the most traded first. */
export function searchCrypto(ids: string[], q: string, most = 60): string[] {
  const words = q.toLowerCase().replace('/', '').split(/[\s:]+/).filter(Boolean);
  if (!words.length) return [];
  const tiers: string[][] = [[], [], []];
  for (const id of ids) {
    const coin = label(id).replace(/(USDT|USDC|BTC)(\.P)?$/, '').toLowerCase(), hay = `${label(id)} ${id.includes(':') ? `${venue(id)} perpetual perps futures contract` : 'binance spot'}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    // Coins priced per thousand or more are listed as 1000PEPE and the like.
    tiers[words.some((w) => w === coin || w === coin.replace(/^10+/, '')) ? 0 : words.some((w) => coin.startsWith(w)) ? 1 : 2].push(id);
  }
  return tiers.flat().slice(0, most);
}

const formats = new Map<number, Intl.NumberFormat>();
/** Runs on every tick and crosshair move, so formatters are reused. */
export function fmt(v: number, digits: number) {
  let f = formats.get(digits);
  if (!f) formats.set(digits, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  return f.format(v);
}

export type SymbolInfo = {
  id: string; name: string; group: 'Crypto' | 'Metals' | 'Indices' | 'Forex';
  /** `market` symbols come from Capital.com when it is set up, and from Yahoo only when it is not. */
  source: 'binance' | 'market'; ticker: string; digits: number;
  /** Its name at Capital.com. */ epic?: string;
};
/** Where a price came from. */
export type Source = 'binance' | 'capital' | 'yahoo';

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
export const sourceName = (id: string, source: Source) => source === 'binance' ? 'Binance' : source === 'capital' ? 'Capital.com' : findSymbol(id)?.ticker.endsWith('=F') ? 'Yahoo futures' : 'Yahoo';
/** Seconds between price checks. Binance streams instead. */
export const everySeconds = (source: Source) => (source === 'capital' ? 5 : 15);
export const GROUPS = ['Crypto', 'Metals', 'Indices', 'Forex'] as const;
const byId = new Map(SYMBOLS.map((x) => [x.id, x]));
export const getSymbol = (id: string) => byId.get(id) ?? SYMBOLS[0];
export const findSymbol = (id: string) => byId.get(id);

const formats = new Map<number, Intl.NumberFormat>();
/** Runs on every tick and crosshair move, so formatters are reused. */
export function fmt(v: number, digits: number) {
  let f = formats.get(digits);
  if (!f) formats.set(digits, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  return f.format(v);
}

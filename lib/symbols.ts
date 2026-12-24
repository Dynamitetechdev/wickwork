export type SymbolInfo = {
  id: string; name: string; group: 'Crypto' | 'Metals' | 'Indices' | 'Forex';
  source: 'binance' | 'yahoo'; ticker: string; digits: number;
};

const s = (
  id: string, name: string, group: SymbolInfo['group'], source: SymbolInfo['source'], ticker: string, digits: number,
): SymbolInfo => ({ id, name, group, source, ticker, digits });

export const SYMBOLS: SymbolInfo[] = [
  s('BTCUSDT', 'Bitcoin / Tether', 'Crypto', 'binance', 'BTCUSDT', 2),
  s('ETHUSDT', 'Ethereum / Tether', 'Crypto', 'binance', 'ETHUSDT', 2),
  s('SOLUSDT', 'Solana / Tether', 'Crypto', 'binance', 'SOLUSDT', 2),
  s('BNBUSDT', 'BNB / Tether', 'Crypto', 'binance', 'BNBUSDT', 2),
  s('XRPUSDT', 'XRP / Tether', 'Crypto', 'binance', 'XRPUSDT', 4),
  s('GOLD', 'Gold futures (COMEX)', 'Metals', 'yahoo', 'GC=F', 2),
  s('SILVER', 'Silver futures (COMEX)', 'Metals', 'yahoo', 'SI=F', 3),
  s('US30', 'Dow Jones 30', 'Indices', 'yahoo', '^DJI', 1),
  s('US100', 'Nasdaq 100', 'Indices', 'yahoo', '^NDX', 1),
  s('US500', 'S&P 500', 'Indices', 'yahoo', '^GSPC', 1),
  s('GER40', 'DAX 40', 'Indices', 'yahoo', '^GDAXI', 1),
  s('UK100', 'FTSE 100', 'Indices', 'yahoo', '^FTSE', 1),
  s('JP225', 'Nikkei 225', 'Indices', 'yahoo', '^N225', 0),
  s('EURUSD', 'Euro / US dollar', 'Forex', 'yahoo', 'EURUSD=X', 5),
  s('GBPUSD', 'Pound / US dollar', 'Forex', 'yahoo', 'GBPUSD=X', 5),
  s('USDJPY', 'US dollar / Yen', 'Forex', 'yahoo', 'USDJPY=X', 3),
  s('CHFJPY', 'Swiss franc / Yen', 'Forex', 'yahoo', 'CHFJPY=X', 3),
  s('AUDNZD', 'Australian / New Zealand dollar', 'Forex', 'yahoo', 'AUDNZD=X', 5),
  s('GBPAUD', 'Pound / Australian dollar', 'Forex', 'yahoo', 'GBPAUD=X', 5),
  s('EURCAD', 'Euro / Canadian dollar', 'Forex', 'yahoo', 'EURCAD=X', 5),
];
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

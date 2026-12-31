import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { cryptoBars, cryptoQuotes, listCrypto } from '../lib/exchanges.ts';
import { decimals, findSymbol, fullLabel, label, searchCrypto } from '../lib/symbols.ts';

// Answers in the shape each exchange documents: Bybit lists candles newest first, KuCoin gives at most 200 at a time.
const H = 3600000, calls: string[] = [], blocked = new Set<string>();
const row = (t: number) => [t, '39.5', '40.125', '39.1', '39.75', '12'];
const range = (from: number, to: number) => { const out = []; for (let t = Math.ceil(from / H) * H; t <= to; t += H) out.push(row(t)); return out; };
const server = createServer((req, res) => {
  const u = new URL(req.url!, 'http://x'), q = u.searchParams, [, venue] = u.pathname.split('/'), path = u.pathname.slice(venue.length + 1), send = (body: unknown, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  calls.push(req.url!);
  if (blocked.has(venue)) return send({ msg: 'restricted location' }, 451);
  const now = Date.now();
  if (path.endsWith('/klines')) { const end = Number(q.get('endTime')) || now, n = Number(q.get('limit')); return send(range(end - n * H, end).slice(-n)); }
  if (path === '/v5/market/kline') { const end = Number(q.get('end')) || now, n = Number(q.get('limit')); return send({ retCode: 0, result: { list: range(end - n * H, end).slice(-n).reverse() } }); }
  if (path === '/api/v1/kline/query') return send({ code: '200000', data: range(Number(q.get('from')), Number(q.get('to'))).slice(0, 200).map((r) => r.map(Number)) });
  const t = (symbol: string, more = {}) => ({ symbol, lastPrice: '39.7500', openPrice: '38.00', quoteVolume: '1000', closeTime: now, ...more });
  if (path === '/api/v3/ticker/24hr') {
    if (q.get('symbols')?.includes('GONEUSDT') || q.get('symbol') === 'GONEUSDT') return send({ code: -1121 }, 400);
    if (q.get('symbols')) return send(JSON.parse(q.get('symbols')!).map((s: string) => t(s)));
    return send(q.get('symbol') ? t(q.get('symbol')!) : [t('ADAUSDT'), t('OLDUSDT', { closeTime: now - 9e8 }), t('ADATRY'), t('币安USDT')]);
  }
  if (path === '/fapi/v1/ticker/24hr') return send(q.get('symbol') ? t(q.get('symbol')!) : [t('HYPEUSDT', { quoteVolume: '9000' }), t('BTCUSDT_270326')]);
  const by = (symbol: string, more = {}) => ({ symbol, lastPrice: '39.75', prevPrice24h: '38', turnover24h: '7000', deliveryTime: '0', ...more });
  if (path === '/v5/market/tickers') return send({ retCode: 0, result: { list: q.get('symbol') ? [by(q.get('symbol')!)] : [by('HYPEUSDT'), by('BTCPERP'), by('BTCUSDT-27MAR27', { deliveryTime: '1806000000000' })] } });
  const ku = (symbol: string, more = {}) => ({ symbol, lastTradePrice: 39.75, priceChgPct: 0.05, tickSize: 0.001, turnoverOf24h: 5000, expireDate: null, ...more });
  if (path === '/api/v1/contracts/active') return send({ code: '200000', data: [ku('HYPEUSDTM'), ku('XBTUSDTM'), ku('XBTUSDM'), ku('XBTMH27', { expireDate: 1 })] });
  if (path.startsWith('/api/v1/contracts/')) return send({ code: '200000', data: ku(path.split('/').pop()!) });
  send({}, 404);
});
before(async () => {
  await new Promise<void>((f) => server.listen(0, f));
  const at = `http://localhost:${(server.address() as { port: number }).port}`;
  Object.assign(process.env, { EXCHANGE_BINANCE: `${at}/bn`, EXCHANGE_BINANCE_PERP: `${at}/bp`, EXCHANGE_BYBIT: `${at}/by`, EXCHANGE_KUCOIN: `${at}/ku` });
});
after(() => { server.close(); server.closeAllConnections(); });
const HYPE = ['BINANCE:HYPEUSDT.P', 'BYBIT:HYPEUSDT.P', 'KUCOIN:HYPEUSDT.P'], S = (id: string) => findSymbol(id)!;

test('a pair is understood from its id alone, and anything else is refused', () => {
  assert.deepEqual([...HYPE, 'KUCOIN:BTCUSDT.P', 'BYBIT:BTCUSDC.P', 'ADAUSDT'].map((id) => [S(id).source, S(id).ticker]), [['binance-perp', 'HYPEUSDT'], ['bybit', 'HYPEUSDT'], ['kucoin', 'HYPEUSDTM'], ['kucoin', 'XBTUSDTM'], ['bybit', 'BTCPERP'], ['binance', 'ADAUSDT']]);
  assert.deepEqual(['', 'NOPE', 'OKX:HYPEUSDT.P', 'BYBIT:HYPE/../x.P', 'hypeusdt'].map(findSymbol), [undefined, undefined, undefined, undefined, undefined]);
  assert.equal(findSymbol('GOLD')!.source, 'market');
  assert.deepEqual([label(HYPE[1]), fullLabel(HYPE[1]), fullLabel('GOLD')], ['HYPEUSDT.P', 'HYPEUSDT.P (Bybit)', 'GOLD']);
  assert.deepEqual(['39.7500', '100.00', 1e-7, 0.001, 42].map(decimals), [2, 0, 7, 3, 0]);
});
test('every exchange gives a thousand candles a page, oldest first, joining up with the page before', async () => {
  for (const id of ['ADAUSDT', ...HYPE]) {
    const { bars, more } = await cryptoBars(S(id), '1h', null, false), older = (await cryptoBars(S(id), '1h', bars[0].time, false)).bars, all = [...older, ...bars];
    assert.ok(more && bars.length >= 999 && older.length >= 999, `${id} ${bars.length} ${older.length}`);
    for (let i = 1; i < all.length; i++) assert.equal(all[i].time - all[i - 1].time, 3600, id);
    assert.deepEqual([bars[5].open, bars[5].high, bars[5].low, bars[5].close], [39.5, 40.125, 39.1, 39.75]);
    const tail = (await cryptoBars(S(id), '1h', null, true)).bars;
    assert.ok(tail.length >= 2 && tail.length <= 5 && tail.at(-1)!.time === bars.at(-1)!.time, `${id} tail`);
  }
});
test('prices come from the right exchange, and one bad pair does not lose the rest', async () => {
  const got = await cryptoQuotes([...HYPE, 'ADAUSDT', 'GONEUSDT'].map(S));
  assert.deepEqual(got.map((x) => x.id).sort(), ['ADAUSDT', ...HYPE].sort());
  for (const x of got) assert.ok(x.last === 39.75 && x.prev < x.last && x.digits === 2, x.id);
});
test('the search list leaves out expired and unusual contracts, and says which exchange is missing', async () => {
  const { list, missing } = await listCrypto(), ids = list.map(([id]) => id);
  assert.deepEqual(ids, ['BINANCE:HYPEUSDT.P', 'BYBIT:HYPEUSDT.P', 'BYBIT:BTCUSDC.P', 'KUCOIN:HYPEUSDT.P', 'KUCOIN:BTCUSDT.P', 'ADAUSDT']);
  assert.deepEqual(missing, []);
  assert.equal(list[3][1], 3);
  blocked.add('by');
  const less = await listCrypto();
  assert.deepEqual([less.missing, less.list.length], [['Bybit'], 4]);
  await assert.rejects(cryptoBars(S(HYPE[1]), '1h', null, true), /refuses requests from this server's location/);
  blocked.clear();
});
test('searching finds a coin first, then names that start with it', () => {
  const ids = ['BTCUSDT', 'BYBIT:HYPERUSDT.P', ...HYPE, 'BINANCE:1000PEPEUSDT.P', 'HYPERUSDT'];
  assert.deepEqual(searchCrypto(ids, 'hype'), [...HYPE, 'BYBIT:HYPERUSDT.P', 'HYPERUSDT']);
  assert.deepEqual(searchCrypto(ids, 'Hype bybit'), ['BYBIT:HYPEUSDT.P', 'BYBIT:HYPERUSDT.P']);
  assert.deepEqual(searchCrypto(ids, 'bybit:hypeusdt'), ['BYBIT:HYPEUSDT.P']);
  assert.deepEqual([searchCrypto(ids, 'pepe perp'), searchCrypto(ids, 'btc/usdt'), searchCrypto(ids, ' ')], [['BINANCE:1000PEPEUSDT.P'], ['BTCUSDT'], []]);
});

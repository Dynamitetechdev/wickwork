import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { capitalBars, capitalQuotes, hasCapital, toBars } from '../lib/capital.ts';

// A stand-in that follows Capital.com's documented replies: hourly candles on weekdays, nothing at weekends.
let logins = 0, valid = '', busy = 0, busyLogin = 0;
const calls: string[] = [];
const row = (t: number) => ({ snapshotTimeUTC: new Date(t * 1000).toISOString().slice(0, 19), openPrice: { bid: 100, ask: 102 }, highPrice: { bid: 110, ask: 112 }, lowPrice: { bid: 90, ask: 92 }, closePrice: { bid: 105, ask: 107 }, lastTradedVolume: 5 });
const STEP: Record<string, number> = { MINUTE: 60, HOUR: 3600 };
const server = createServer((req, res) => {
  const u = new URL(req.url!, 'http://x'), send = (code: number, body: object, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  if (busy) { busy--; return send(429, { errorCode: 'error.too-many.requests' }); }
  if (u.pathname === '/api/v1/session' && busyLogin) { busyLogin--; return send(429, { errorCode: 'error.too-many.requests' }); }
  if (u.pathname === '/api/v1/session') { valid = `cst${++logins}`; return send(200, {}, { CST: valid, 'X-SECURITY-TOKEN': 'x' }); }
  if (req.headers.cst !== valid) return send(401, { errorCode: 'error.invalid.session.token' });
  calls.push(req.url!);
  if (u.pathname === '/api/v1/markets') return send(200, { marketDetails: [{ instrument: { epic: 'US30' }, snapshot: { bid: 50500, offer: 50502, percentageChange: 1 } }] });
  const step = STEP[u.searchParams.get('resolution')!], to = Date.parse(u.searchParams.get('to') + 'Z') / 1000, from = Date.parse(u.searchParams.get('from') + 'Z') / 1000, prices = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) if (![0, 6].includes(new Date(t * 1000).getUTCDay())) prices.push(row(t));
  send(200, { prices });
});
before(async () => {
  await new Promise<void>((f) => server.listen(0, f));
  Object.assign(process.env, { CAPITAL_API_KEY: 'k', CAPITAL_LOGIN: 'l', CAPITAL_KEY_PASSWORD: 'p', CAPITAL_API_URL: `http://localhost:${(server.address() as { port: number }).port}` });
});
after(() => { server.close(); server.closeAllConnections(); });

test('older one-minute candles are found across a weekend, in order and without repeats', async () => {
  const monday = Date.UTC(2026, 11, 14) / 1000, bars = await capitalBars('US30', '1m', monday, false);
  assert.ok(bars.length >= 300);
  assert.ok(bars.every((b, i) => !i || b.time > bars[i - 1].time));
  assert.equal(new Date(bars.at(-1)!.time * 1000).getUTCDay(), 5);
  assert.deepEqual([bars[0].open, bars[0].high, bars[0].low, bars[0].close], [100, 110, 90, 105]);
});
test('parallel requests share one sign-in, and an ended session signs in again', async () => {
  const n = logins, t = Date.UTC(2026, 11, 10) / 1000;
  valid = 'gone';
  await capitalBars('US30', '1h', t, false);
  assert.equal(logins, n + 1);
  await Promise.all([capitalBars('US30', '1h', t, false), capitalBars('US30', '2h', t, false)]);
  assert.equal(logins, n + 1);
});
test('a busy reply waits and tries again, for sign-in and for prices', async () => {
  const n = logins, t = Date.UTC(2026, 11, 9) / 1000;
  valid = 'gone'; busy = 1;
  assert.ok((await capitalBars('US30', '1h', t, false)).length);
  valid = 'gone'; busyLogin = 1;
  assert.ok((await capitalBars('US30', '1h', t, false)).length);
  assert.equal(logins, n + 2);
});
test('quotes give the last price and the previous close', async () => {
  assert.ok(hasCapital());
  const q = (await capitalQuotes(['US30'])).get('US30')!;
  assert.equal(q.last, 50500); assert.equal(q.prev, 50000);
});
test('a daily candle that opens the evening before is labelled with its trading day', () => {
  const [b] = toBars([row(Date.UTC(2026, 11, 13, 22) / 1000)], '1D');
  assert.equal(b.time, Date.UTC(2026, 11, 14) / 1000);
});

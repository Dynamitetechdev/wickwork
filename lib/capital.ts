import { TF_SECONDS, type Bar, type Timeframe } from './types.ts';
import { aggregate } from './bars.ts';

/**
 * Prices from Capital.com. Server only: the login must never reach the browser.
 * Capital.com has no read-only keys, so a key from a demo account is the safe choice and demo is the default.
 */
const HOSTS = { demo: 'https://demo-api-capital.backend-capital.com', live: 'https://api-capital.backend-capital.com' };
const env = () => ({ key: process.env.CAPITAL_API_KEY, login: process.env.CAPITAL_LOGIN, password: process.env.CAPITAL_KEY_PASSWORD, host: process.env.CAPITAL_API_URL ?? HOSTS[process.env.CAPITAL_ACCOUNT === 'live' ? 'live' : 'demo'] });
export const hasCapital = () => { const e = env(); return !!(e.key && e.login && e.password); };

type Tokens = { cst: string; token: string };
let session: Promise<Tokens> | null = null, blockedUntil = 0;
const reach = (url: string, init: RequestInit) => fetch(url, init).catch(() => { throw new Error('Could not reach Capital.com'); });
const pause = (ms: number) => new Promise((f) => setTimeout(f, ms));
/** Too many requests at once, or trouble at their end. Worth another try, unlike a wrong password. */
const passing = (status: number) => status === 429 || status >= 500;
/** One login is shared by every request on this server. Capital.com allows one a second and 20 in 5 minutes, and a host may run several servers, so a clash waits its turn. */
function login(): Promise<Tokens> {
  if (session) return session;
  if (Date.now() < blockedUntil) return Promise.reject(new Error('Capital.com sign-in failed a moment ago'));
  let refused = false;
  const e = env();
  const attempt = async (left: number): Promise<Tokens> => {
    const res = await reach(`${e.host}/api/v1/session`, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { 'X-CAP-API-KEY': e.key!, 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: e.login, password: e.password, encryptedPassword: false }),
    });
    const cst = res.headers.get('CST'), token = res.headers.get('X-SECURITY-TOKEN');
    if (passing(res.status) && left) { await pause(1100 + Math.random() * 900); return attempt(left - 1); }
    refused = !passing(res.status);
    if (!res.ok || !cst || !token) throw new Error(`Capital.com sign-in failed: ${(await res.json().catch(() => null))?.errorCode ?? res.status}`);
    return { cst, token };
  };
  const job = attempt(2);
  session = job;
  job.catch(() => { if (session === job) session = null; blockedUntil = Date.now() + (refused ? 60000 : 5000); });
  return job;
}

export class CapitalError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
async function get(path: string, left = 2): Promise<any> {
  const now = login(), { cst, token } = await now;
  const res = await reach(env().host + path, { headers: { CST: cst, 'X-SECURITY-TOKEN': token }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
  // Sessions end after 10 idle minutes.
  if (res.status === 401 && left) { if (session === now) session = null; return get(path, left - 1); }
  if (passing(res.status) && left) { await pause(1100); return get(path, left - 1); }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new CapitalError(res.status, `Capital.com: ${body?.errorCode ?? res.status}`);
  return body;
}

/** Several viewers asking at once share one request. */
const recent = new Map<string, { at: number; job: Promise<any> }>();
function shared(path: string): Promise<any> {
  const now = Date.now(), old = recent.get(path);
  if (old && now - old.at < 4000) return old.job;
  for (const [k, v] of recent) if (now - v.at > 4000) recent.delete(k);
  const job = get(path);
  recent.set(path, { at: now, job });
  job.catch(() => recent.delete(path));
  return job;
}

const RESOLUTION: Record<Timeframe, [name: string, seconds: number]> = {
  '1m': ['MINUTE', 60], '5m': ['MINUTE_5', 300], '15m': ['MINUTE_15', 900], '30m': ['MINUTE_30', 1800], '1h': ['HOUR', 3600],
  '2h': ['HOUR', 3600], '4h': ['HOUR_4', 14400], '1D': ['DAY', 86400], '1W': ['WEEK', 604800],
};
type Price = { bid: number };
type Row = { snapshotTimeUTC: string; openPrice: Price; highPrice: Price; lowPrice: Price; closePrice: Price; lastTradedVolume?: number };
const DAY = 86400;

/** Bid prices, which is what broker charts show. */
export function toBars(rows: Row[], tf: Timeframe): Bar[] {
  const out: Bar[] = [];
  for (const r of rows) {
    const t = Date.parse(`${r.snapshotTimeUTC.replace(/Z$/, '')}Z`) / 1000;
    // A trading day can open the evening before. It is labelled with the date it belongs to.
    const time = TF_SECONDS[tf] >= DAY ? Math.round(t / DAY) * DAY : t;
    const bar = { time, open: r.openPrice?.bid, high: r.highPrice?.bid, low: r.lowPrice?.bid, close: r.closePrice?.bid, volume: r.lastTradedVolume ?? 0 };
    if (![time, bar.open, bar.high, bar.low, bar.close].every(Number.isFinite) || (out.length && time <= out[out.length - 1].time)) continue;
    out.push(bar);
  }
  return tf === '2h' ? aggregate(out, 7200) : out;
}

const stamp = (t: number) => new Date(t * 1000).toISOString().slice(0, 19);
/** The newest bars, or up to 1,000 ending before a time. */
export async function capitalBars(epic: string, tf: Timeframe, before: number | null, tail: boolean): Promise<Bar[]> {
  const [name, step] = RESOLUTION[tf], url = `/api/v1/prices/${encodeURIComponent(epic)}?resolution=${name}`;
  if (!before) return toBars((await shared(`${url}&max=${tail ? 6 : 1000}`)).prices, tf);
  // A request covers a stretch of clock time, so one that falls on a weekend can come back empty. Keep looking further back.
  let end = before, all: Bar[] = [];
  for (let i = 0; i < 6 && all.length < 300; i++) {
    const from = end - 1000 * step;
    let rows: Row[] = [];
    try { rows = (await get(`${url}&max=1000&from=${stamp(from)}&to=${stamp(end - 1)}`)).prices ?? []; }
    // Past the start of the history it answers with an error instead of an empty list.
    catch (e) { if (!(e instanceof CapitalError) || (e.status !== 400 && e.status !== 404)) throw e; }
    const limit = all[0]?.time ?? before;
    all = toBars(rows, tf).filter((b) => b.time < limit).concat(all);
    end = from;
  }
  return all;
}

export type CapitalQuote = { last: number; prev: number };
export async function capitalQuotes(epics: string[]): Promise<Map<string, CapitalQuote>> {
  const body = await shared(`/api/v1/markets?epics=${epics.map(encodeURIComponent).join(',')}`), out = new Map<string, CapitalQuote>();
  for (const m of body.marketDetails ?? body.markets ?? []) {
    const epic = m.instrument?.epic ?? m.epic, { bid, netChange, percentageChange } = m.snapshot ?? m;
    if (!epic || !Number.isFinite(bid)) continue;
    out.set(epic, { last: bid, prev: Number.isFinite(percentageChange) ? bid / (1 + percentageChange / 100) : bid - (netChange || 0) });
  }
  return out;
}

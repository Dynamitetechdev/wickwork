import { capitalBars, capitalQuotes, hasCapital } from '../lib/capital.ts';
import { SYMBOLS } from '../lib/symbols.ts';

if (!hasCapital()) { console.error('Fill in CAPITAL_API_KEY, CAPITAL_LOGIN and CAPITAL_KEY_PASSWORD in .env.local first.'); process.exit(1); }
const list = SYMBOLS.filter((s) => s.epic);
try {
  const quotes = await capitalQuotes(list.map((s) => s.epic!));
  for (const s of list) {
    const bars = await capitalBars(s.epic!, '1h', null, false).catch((e: Error) => e.message);
    const q = quotes.get(s.epic!);
    console.log(`${s.id.padEnd(8)} ${typeof bars === 'string' ? `not available (${bars}), will use Yahoo` : `ok, ${bars.length} hourly candles, price ${q?.last ?? 'missing'}`}`);
    await new Promise((f) => setTimeout(f, 150));
  }
} catch (e) { console.error((e as Error).message); process.exit(1); }

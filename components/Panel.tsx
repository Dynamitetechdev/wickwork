'use client';
import { AreaSeries, ColorType, createChart, type UTCTimestamp } from 'lightweight-charts';
import { useEffect, useRef, useState } from 'react';
import { patchAlert, stopRinging } from '@/lib/alarm';
import { attached, describe } from '@/lib/alerts';
import { STRATEGIES, runBacktest, type BacktestConfig, type BacktestResult, type StrategyId } from '@/lib/backtest';
import type { ChartEngine } from '@/lib/engine';
import { useMobile } from '@/lib/mobile';
import { askToNotify } from '@/lib/notify';
import { lastPrice, useQuote } from '@/lib/feed';
import { START_BALANCE, uid, useSession, useSettings } from '@/lib/store';
import { fmt, fullLabel, getSymbol, label } from '@/lib/symbols';
import { C, FONT, alpha } from '@/lib/theme';
import type { Alert, Trade } from '@/lib/types';
import AlertOptions, { type Frequency } from './AlertOptions';
import { NumberField } from './Dialogs';
import Icon from './Icon';

type Props = { engine: ChartEngine };
const when = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
const signed = (n: number, d = 2) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n), d)}`;
const tone = (n: number) => (n >= 0 ? 'up' : 'down');

function Trades({ trades, engine, digits }: Props & { trades: Trade[]; digits: number }) {
  const rows = trades.slice(-300).reverse();
  return (
    <div className="table"><table>
      <thead><tr><th>Side</th><th>Opened (UTC)</th><th>Closed (UTC)</th><th>Entry</th><th>Exit</th><th>Closed by</th><th>R</th><th>P&amp;L</th></tr></thead>
      <tbody>{rows.map((t, i) => <tr key={trades.length - i} tabIndex={0} onClick={() => engine.goTo(t.openTime)} onKeyDown={(e) => { if (e.key === 'Enter') engine.goTo(t.openTime); }}>
        <td>{t.side === 'long' ? 'Long' : 'Short'}</td><td>{when(t.openTime)}</td><td>{when(t.closeTime)}</td><td>{fmt(t.entry, digits)}</td><td>{fmt(t.exit, digits)}</td>
        <td>{{ stop: 'Stop', target: 'Target', signal: 'Opposite signal', manual: 'You', end: 'End of data' }[t.reason]}</td><td className={tone(t.r)}>{signed(t.r)}</td><td className={tone(t.pnl)}>{signed(t.pnl)}</td>
      </tr>)}</tbody>
    </table>{trades.length > 300 && <p className="empty">Showing the latest 300 of {trades.length} trades.</p>}</div>
  );
}

function Equity({ data }: { data: BacktestResult['equity'] }) {
  const ref = useRef<HTMLDivElement>(null), theme = useSettings((s) => s.theme);
  useEffect(() => {
    const chart = createChart(ref.current!, {
      autoSize: true, handleScroll: false, handleScale: false,
      layout: { attributionLogo: false, background: { type: ColorType.Solid, color: 'transparent' }, textColor: C.muted, fontFamily: FONT, fontSize: 11 },
      grid: { vertLines: { visible: false }, horzLines: { color: alpha(C.line, 0.6) } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, minBarSpacing: 0.001 },
    });
    chart.addSeries(AreaSeries, { lineColor: C.accent, topColor: alpha(C.accent, 0.25), bottomColor: alpha(C.accent, 0), lineWidth: 2, priceLineVisible: false })
      .setData(data.map((d) => ({ time: d.time as UTCTimestamp, value: d.value })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, theme]);
  return <div className="equity" ref={ref} role="img" aria-label="Account value over the test" />;
}

function Backtest({ engine }: Props) {
  const symbol = useSettings((s) => s.symbol), tf = useSettings((s) => s.tf), status = useSession((s) => s.status);
  const [c, setC] = useState<BacktestConfig>({ strategy: 'emaCross', params: [9, 21], direction: 'both', stopAtr: 1.5, targetR: 2, riskPct: 1, feeBps: 5, capital: START_BALANCE });
  const [depth, setDepth] = useState(5000), [busy, setBusy] = useState(false), [res, setRes] = useState<BacktestResult | null>(null);
  const run = useRef(0);
  useEffect(() => { run.current++; setRes(null); setBusy(false); return () => { run.current++; engine.setTests([]); }; }, [symbol, tf, engine]);
  const go = async () => {
    const id = ++run.current;
    setBusy(true);
    const bars = await engine.ensureBars(depth);
    if (id !== run.current) return;
    const r = runBacktest(bars, c);
    setRes(r); engine.setTests(r.trades); setBusy(false);
  };
  const s = STRATEGIES[c.strategy], put = (p: Partial<BacktestConfig>) => setC({ ...c, ...p });
  return (
    <div className="bt">
      <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <label className="field wide"><span>Strategy</span><select value={c.strategy} onChange={(e) => { const k = e.target.value as StrategyId; put({ strategy: k, params: STRATEGIES[k].params.map((p) => p.value) }); }}>
          {(Object.keys(STRATEGIES) as StrategyId[]).map((k) => <option key={k} value={k}>{STRATEGIES[k].name}</option>)}</select></label>
        <p className="rule">{s.rule}</p>
        {s.params.map((p, i) => <NumberField key={c.strategy + p.label} label={p.label} value={c.params[i]} min={1} max={500} onChange={(n) => put({ params: c.params.map((v, k) => (k === i ? n : v)) })} />)}
        <label className="field"><span>Trade</span><select value={c.direction} onChange={(e) => put({ direction: e.target.value as BacktestConfig['direction'] })}><option value="both">Both ways</option><option value="long">Long only</option><option value="short">Short only</option></select></label>
        <NumberField label="Stop (× ATR)" value={c.stopAtr} min={0.1} max={50} step={0.1} onChange={(n) => put({ stopAtr: n })} />
        <NumberField label="Target (R)" value={c.targetR} min={0.1} max={100} step={0.1} onChange={(n) => put({ targetR: n })} />
        <NumberField label="Risk per trade %" value={c.riskPct} min={0.01} max={100} step={0.01} onChange={(n) => put({ riskPct: n })} />
        <NumberField label="Fee per side (bps)" value={c.feeBps} max={500} step={0.1} onChange={(n) => put({ feeBps: n })} />
        <label className="field"><span>History</span><select value={depth} onChange={(e) => setDepth(+e.target.value)}>{[1000, 5000, 10000, 20000].map((n) => <option key={n} value={n}>Up to {n.toLocaleString('en-US')} bars</option>)}</select></label>
        <button className="btn primary wide" disabled={busy || status !== 'ready'}>{busy ? 'Running…' : 'Run backtest'}</button>
      </form>
      {res ? <div className="results">
        <dl className="stats">
          <div><dt>Net result</dt><dd className={tone(res.net)}>{signed(res.netPct)}%</dd></div>
          <div><dt>Buy and hold</dt><dd>{signed(res.holdPct)}%</dd></div>
          <div><dt>Trades</dt><dd>{res.trades.length}</dd></div>
          <div><dt>Win rate</dt><dd>{res.winRate.toFixed(1)}%</dd></div>
          <div><dt>Profit factor</dt><dd>{Number.isFinite(res.profitFactor) ? res.profitFactor.toFixed(2) : 'No losses'}</dd></div>
          <div><dt>Average trade</dt><dd>{signed(res.avgR)} R</dd></div>
          <div><dt>Worst drawdown</dt><dd>{res.maxDrawdownPct.toFixed(1)}%</dd></div>
        </dl>
        <p className="rule">{res.bars.toLocaleString('en-US')} {tf} bars, {when(res.from).slice(0, 10)} to {when(res.to).slice(0, 10)}. Entries fill at the next bar’s open. If a bar touches both stop and target, the stop counts.</p>
        {res.trades.length ? <><Equity data={res.equity} /><Trades trades={res.trades} engine={engine} digits={getSymbol(symbol).digits} /></> : <p className="empty">This setup never triggered. Try more history or shorter lengths.</p>}
      </div> : <p className="empty">Run a strategy on {fullLabel(symbol)} {tf} to see its results here and its trades on the chart.</p>}
    </div>
  );
}

function Practice({ engine }: Props) {
  const { paper, replay } = useSession(), symbol = useSettings((s) => s.symbol);
  if (replay !== 'on') return <p className="empty">Start a replay to place practice trades. They are filled bar by bar with no view of the future.</p>;
  const wins = paper.trades.filter((t) => t.r > 0).length;
  return <div className="results">
    <dl className="stats">
      <div><dt>Balance</dt><dd>{fmt(paper.balance, 2)}</dd></div>
      <div><dt>Result</dt><dd className={tone(paper.balance - START_BALANCE)}>{signed((paper.balance / START_BALANCE - 1) * 100)}%</dd></div>
      <div><dt>Trades</dt><dd>{paper.trades.length}</dd></div>
      <div><dt>Win rate</dt><dd>{paper.trades.length ? `${((wins / paper.trades.length) * 100).toFixed(0)}%` : '–'}</dd></div>
    </dl>
    {paper.trades.length ? <Trades trades={paper.trades} engine={engine} digits={getSymbol(symbol).digits} /> : <p className="empty">No closed trades yet.</p>}
  </div>;
}

function Alerts() {
  const saved = useSettings((s) => s.alerts), drawings = useSettings((s) => s.drawings), open = useSettings((s) => s.symbol), tf = useSettings((s) => s.tf), set = useSettings((s) => s.set);
  const alerts = saved.filter((a) => attached(a, drawings)), [id, setId] = useState<string | null>(null), old = alerts.find((a) => a.id === id);
  const symbol = old?.symbol ?? open, has = !!useQuote(symbol), digits = getSymbol(symbol).digits;
  const [price, setPrice] = useState(''), [dir, setDir] = useState<Alert['when']>('cross'), [note, setNote] = useState(''), [often, setOften] = useState<Frequency>({});
  useEffect(() => { if (old) return; const p = lastPrice(symbol); setPrice(p === null ? '' : p.toFixed(digits)); }, [symbol, has, digits, !old]);
  const value = Number(price), ok = !!old?.drawing || (price !== '' && Number.isFinite(value) && value > 0);
  const edit = (a: Alert) => { setId(a.id); setPrice(a.price.toFixed(getSymbol(a.symbol).digits)); setDir(a.when); setNote(a.drawing ? '' : a.note); setOften({ repeat: a.repeat, tf: a.tf, remind: a.remind }); };
  const reset = () => { if (old) setOften({}); setId(null); setNote(''); };
  const save = () => {
    if (!ok) return;
    const last = lastPrice(symbol), base = { id: old?.id ?? uid(), symbol, firedAt: null, ...often };
    askToNotify();
    const next: Alert = old?.drawing ? { ...base, price: old.price, when: old.when, note: old.note, drawing: old.drawing, side: null }
      : { ...base, price: value, when: dir, note: note.trim(), side: last === null || last === value ? null : last > value ? 'above' : 'below' };
    set({ alerts: old ? saved.map((a) => (a.id === old.id ? next : a)) : [next, ...saved] });
    reset();
  };
  return <div className="bt">
    <form onSubmit={(e) => { e.preventDefault(); save(); }}>
      {old?.drawing ? <p className="wide">{fullLabel(symbol)} touches {old.note}</p> : <>
        <label className="field"><span>{label(symbol)} price</span><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="field"><span>Alert when price</span><select value={dir} onChange={(e) => setDir(e.target.value as Alert['when'])}><option value="cross">Crosses either way</option><option value="above">Crosses above</option><option value="below">Crosses below</option></select></label></>}
      <AlertOptions value={often} tf={tf} set={setOften} />
      {!old?.drawing && <label className="field wide"><span>Note (optional)</span><input value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} /></label>}
      <button className={old ? 'btn primary' : 'btn primary wide'} disabled={!ok}>{old ? 'Save alert' : 'Create alert'}</button>
      {old && <button type="button" className="btn" onClick={reset}>Cancel</button>}
      <p className="rule">“Every time” rests for a minute after it fires. Drag an alert’s line on the chart to move it. Alerts are checked while Wickwork is open in a tab.</p>
    </form>
    <ul className="alerts">
      {alerts.map((a) => <li key={a.id} className={a.firedAt ? 'fired' : ''}>
        <button className="pick" onClick={() => set({ symbol: a.symbol })}><b>{fullLabel(a.symbol)}</b><span>{a.drawing ? `touches ${a.note}` : <>{{ cross: 'crosses', above: 'crosses above', below: 'crosses below' }[a.when]} {fmt(a.price, getSymbol(a.symbol).digits)}{a.note && `, ${a.note}`}</>}<small>{describe(a)}</small></span></button>
        {a.ringing ? <button className="btn small primary" onClick={() => stopRinging(a.id)}>Stop ringing</button>
          : a.firedAt ? <><small>Fired {when(a.firedAt / 1000)} UTC</small><button className="btn small" onClick={() => patchAlert(a.id, { firedAt: null, side: null })}>Re-arm</button></>
          : a.paused ? <button className="btn small" onClick={() => patchAlert(a.id, { paused: undefined, side: null, seen: undefined })}>Resume</button>
          : <small>{a.lastAt ? `Fired ${a.count}×, last ${when(a.lastAt / 1000)} UTC` : 'Waiting'}</small>}
        <button className="icon" aria-label="Edit alert" title="Edit" onClick={() => edit(a)}><Icon name="gear" size={16} /></button>
        <button className="icon" aria-label="Delete alert" onClick={() => { if (a.id === id) reset(); set({ alerts: saved.filter((x) => x.id !== a.id) }); }}><Icon name="trash" size={16} /></button>
      </li>)}
      {!alerts.length && <li className="empty">No alerts yet.</li>}
    </ul>
  </div>;
}

export default function Panel({ engine }: Props) {
  const mobile = useMobile(), panel = useSession((s) => s.panel), set = useSession((s) => s.set), waiting = useSettings((s) => s.alerts.filter((a) => !a.firedAt && !a.paused && attached(a, s.drawings)).length);
  const tabs = [['backtest', 'Backtest'], ['trades', 'Practice trades'], ['alerts', waiting ? `Alerts (${waiting})` : 'Alerts']] as const;
  // On a phone it opens from the menu, under a chart that stays in view. Alerts have their own tab there.
  if (mobile && (!panel || panel === 'alerts')) return null;
  return <section className={panel ? 'panel open' : 'panel'}>
    <nav>{tabs.filter(([k]) => !mobile || k !== 'alerts').map(([k, name]) => <button key={k} aria-expanded={panel === k} className={panel === k ? 'on' : ''} onClick={() => set({ panel: panel === k && !mobile ? null : k })}>{name}</button>)}{mobile && <><span className="gap" /><button className="icon" aria-label="Close" onClick={() => set({ panel: null })}><Icon name="close" /></button></>}</nav>
    {panel && <div className="panel-body">{panel === 'backtest' ? <Backtest engine={engine} /> : panel === 'trades' ? <Practice engine={engine} /> : <Alerts />}</div>}
  </section>;
}

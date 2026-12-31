'use client';
import { useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { lastPrice } from '@/lib/feed';
import AlertOptions, { type Frequency } from '../AlertOptions';
import { askToNotify } from '@/lib/notify';
import { uid, useSession, useSettings } from '@/lib/store';
import { familyOf } from '@/lib/styles';
import { fmt, fullLabel, getSymbol, label } from '@/lib/symbols';
import { ink } from '@/lib/theme';
import { GROUPS, PRESETS, TOOLS, TOOL_IDS, type GroupId } from '@/lib/tools';
import type { Alert, ChartStyle, Timeframe } from '@/lib/types';
import { NumberField, Shell } from '../Dialogs';
import { TemplatePop } from '../DrawingBar';
import Icon from '../Icon';
import Objects from '../Objects';
import { armTool } from '../Toolbar';
import { LineOptions, Seg, Swatches } from '../bits';

type Props = { engine: ChartEngine };
const ses = () => useSession.getState(), close = () => ses().set({ dialog: null });

const DAY = 86400;
const SPANS: [string, Timeframe, number][] = [['1D', '5m', DAY], ['5D', '15m', 5 * DAY], ['1M', '1h', 30 * DAY], ['3M', '4h', 91 * DAY], ['1Y', '1D', 365 * DAY], ['5Y', '1W', 1825 * DAY], ['All', '1W', Infinity]];
function Hub({ engine }: Props) {
  const { style, log, symbol, smc, set } = useSettings(), replay = useSession((s) => s.replay);
  const tile = (icon: string, name: string, act: () => void, on?: boolean) => <button className="tile" aria-pressed={on} onClick={act}><Icon name={icon} size={22} /><span>{name}</span></button>;
  const go = (dialog: ReturnType<typeof ses>['dialog']) => () => ses().set({ dialog }), run = (f: () => void) => () => { close(); f(); };
  const shoot = () => { const a = document.createElement('a'); a.href = engine.screenshot().toDataURL('image/png'); a.download = `${label(symbol)}.png`; a.click(); };
  return <Shell title="Analyse">
    <div className="tiles">
      {tile('indicators', 'Indicators', go('indicators'))}
      {tile('smc', 'Smart money', go('smc'), smc.on)}
      {tile('bell', 'Alert', () => ses().set({ dialog: 'alert', editing: { symbol } }))}
      {tile('layers', 'Objects', go('objects'))}
      {tile('replay', replay === 'off' ? 'Replay' : 'Exit replay', run(() => (replay === 'off' ? engine.pickReplay() : engine.exitReplay())), replay !== 'off')}
      {tile('test', 'Backtest', () => ses().set({ dialog: null, panel: 'backtest' }))}
      {tile('trade', 'Practice', () => ses().set({ dialog: null, panel: 'trades' }))}
      {tile('measure', 'Measure', run(() => armTool(engine, 'measure')))}
    </div>
    <h3>Chart type</h3>
    <Seg<ChartStyle> label="Chart type" value={style} onPick={(v) => set({ style: v })} options={[['candles', 'Candles'], ['bars', 'Bars'], ['line', 'Line'], ['area', 'Area']]} />
    <h3>Show the last</h3>
    <div className="seg">{SPANS.map(([name, tf, s]) => <button key={name} onClick={run(() => engine.span(tf, s))}>{name}</button>)}</div>
    <label className="setting"><span>Logarithmic price scale</span><input type="checkbox" checked={log} onChange={(e) => set({ log: e.target.checked })} /></label>
    <div className="tiles">
      {tile('fit', 'Reset view', run(() => engine.resetView()))}
      {tile('expand', 'Full chart', run(() => ses().set({ focus: true })))}
      {tile('camera', 'Save image', run(shoot))}
      {tile('gear', 'Settings', go('settings'))}
    </div>
  </Shell>;
}

const QUICK = ['Bullish order block', 'Bearish order block', 'Bullish fair value gap', 'Bearish fair value gap', 'Buy-side liquidity', 'Sell-side liquidity', 'Break of structure (BOS)', 'Change of character (CHoCH)'];
/** Opens on the group used last. */
let lastGroup: GroupId = 'lines';
function Tools({ engine }: Props) {
  const [group, setGroup] = useState(lastGroup), { pins, magnet, stay, lockAll, hideAll, set } = useSettings(), count = useSettings((s) => s.drawings[s.symbol]?.length ?? 0);
  const pick = (g: GroupId) => { lastGroup = g; setGroup(g); }, arm = (...a: [Parameters<typeof armTool>[1], string?]) => { close(); armTool(engine, a[0], a[1]); };
  const row = (id: string, icon: string, name: string, act: () => void, color?: string) => { const on = pins.includes(id); return <li key={id}>
    <button className="tool-pick" onClick={act}><span style={{ color, display: 'contents' }}><Icon name={icon} size={20} /></span>{name}</button>
    <button className="icon" aria-pressed={on} aria-label={`${on ? 'Unpin' : 'Pin'} ${name}`} onClick={() => set({ pins: on ? pins.filter((x) => x !== id) : [...pins, id] })}><Icon name={on ? 'starred' : 'star'} /></button></li>; };
  const flip = (icon: string, name: string, on: boolean, act: () => void) => <button className="tile" aria-pressed={on} onClick={act}><Icon name={icon} size={20} /><span>{name}</span></button>;
  return <Shell title="Draw" className="tall">
    <div className="chips" role="tablist">{GROUPS.map(([id, name]) => <button key={id} role="tab" aria-selected={group === id} onClick={() => pick(id)}>{{ channels: 'Channels', notes: 'Text', measure: 'Trade & measure' }[id as string] ?? name}</button>)}</div>
    <div className="tool-list" role="tabpanel" key={group}>
      {group === 'smc' ? <>
        <div className="quick">{QUICK.map((n) => PRESETS.find((p) => p.name === n)!).map((p) => <button key={p.id} style={{ '--c': ink(p.style.color) } as React.CSSProperties} onClick={() => arm(p.tool, p.id)}>{p.style.text}</button>)}</div>
        <button className="tool-pick" onClick={() => ses().set({ dialog: 'smc' })}><Icon name="auto" size={20} />Mark the chart automatically</button>
        {[...new Set(PRESETS.map((p) => p.section))].map((s) => <section key={s}><h3>{s}</h3><ul>{PRESETS.filter((p) => p.section === s).map((p) => row(`smc:${p.id}`, p.tool, p.name, () => arm(p.tool, p.id), ink(p.style.color)))}</ul></section>)}
      </> : <ul>{TOOL_IDS.filter((t) => TOOLS[t].group === group).map((t) => row(t, t, TOOLS[t].name, () => arm(t)))}
        {group === 'fib' && (['fib', 'fibext'] as const).map((k) => <li key={k}><button className="tool-pick" onClick={() => { close(); engine.draw.autoFib(k); }}><Icon name="auto" size={20} />{k === 'fib' ? 'Auto fib retracement' : 'Auto fib extension'}</button></li>)}</ul>}
    </div>
    <div className="tiles five">
      {flip('magnet', 'Snap', magnet, () => set({ magnet: !magnet }))}{flip('stay', 'Keep tool', stay, () => set({ stay: !stay }))}{flip(lockAll ? 'lock' : 'unlock', 'Lock all', lockAll, () => set({ lockAll: !lockAll }))}{flip(hideAll ? 'hide' : 'eye', 'Hide all', hideAll, () => set({ hideAll: !hideAll }))}
      <button className="tile" disabled={!count} onClick={() => { close(); engine.draw.clear(); ses().toast('Drawings removed', 'Tap Undo to bring them back.'); }}><Icon name="trash" size={20} /><span>Clear</span></button>
    </div>
  </Shell>;
}

/** Sheets about the selection close by themselves when it goes away. */
function useChosen() { const ids = useSession((s) => s.selected), all = useSettings((s) => s.drawings[s.symbol]); return all?.filter((d) => ids.includes(d.id)) ?? []; }
function TextSheet({ engine }: Props) {
  const d = useChosen()[0];
  if (!d) return null;
  return <Shell title="Text"><form className="text-form" onSubmit={(e) => { e.preventDefault(); close(); }}><input data-focus aria-label="Text" enterKeyHint="done" placeholder="Add text" value={d.text ?? ''} onChange={(e) => engine.draw.edit([d.id], { text: e.target.value }, 'text')} /><button className="btn primary">Done</button></form></Shell>;
}
function Look({ engine }: Props) {
  const list = useChosen(), d = list[0], ids = list.map((x) => x.id);
  if (!d) return null;
  const edit = (p: object, run?: string) => engine.draw.edit(ids, p, run);
  return <Shell title="Colour and line" className="clear"><Swatches d={d} edit={edit} />{list.every((x) => TOOLS[x.tool].label !== 'own') && <LineOptions d={d} edit={edit} />}</Shell>;
}
function TemplateSheet({ engine }: Props) {
  const list = useChosen(), d = list[0], family = d && familyOf(d.tool);
  return family ? <Shell title="Templates"><TemplatePop d={d} ids={list.map((x) => x.id)} family={family} engine={engine} /></Shell> : null;
}

function Trade({ engine }: Props) {
  const { paper, replay } = useSession(), digits = getSymbol(useSettings((s) => s.symbol)).digits, [risk, setRisk] = useState(1), [stop, setStop] = useState(1.5), [target, setTarget] = useState(2), p = paper.position;
  if (replay !== 'on') return null;
  const go = (side: 'long' | 'short') => { engine.order(side, risk, stop, target); close(); };
  if (p) return <Shell title={p.side === 'long' ? 'Long trade' : 'Short trade'}>
    <dl className="stats"><div><dt>Entry</dt><dd className="num">{fmt(p.entry, digits)}</dd></div><div><dt>Stop</dt><dd className="num down">{fmt(p.sl, digits)}</dd></div><div><dt>Target</dt><dd className="num up">{fmt(p.tp, digits)}</dd></div><div><dt>Result now</dt><dd className="num">{engine.openR().toFixed(2)} R</dd></div></dl>
    <p className="rule">Drag the stop or target line on the chart to move it.</p><button className="btn wide-btn" onClick={() => { engine.closeOrder(); close(); }}>Close trade</button></Shell>;
  return <Shell title="Practice trade">
    <div className="three"><NumberField label="Risk %" value={risk} min={0.01} max={100} step={0.01} onChange={setRisk} /><NumberField label="Stop × ATR" value={stop} min={0.1} max={50} step={0.1} onChange={setStop} /><NumberField label="Target R" value={target} min={0.1} max={100} step={0.1} onChange={setTarget} /></div>
    <p className="rule">Balance {fmt(paper.balance, 2)}. Risks {fmt(paper.balance * risk / 100, 2)} to make {fmt(paper.balance * risk * target / 100, 2)}.</p>
    <div className="two"><button className="btn buy" onClick={() => go('long')}>Buy</button><button className="btn sell" onClick={() => go('short')}>Sell</button></div></Shell>;
}

function AlertSheet() {
  const { symbol, id } = useSession((s) => s.editing), alerts = useSettings((s) => s.alerts), set = useSettings((s) => s.set), old = alerts.find((a) => a.id === id), { digits, name } = getSymbol(symbol), last = lastPrice(symbol);
  const [price, setPrice] = useState(() => (old?.price ?? last)?.toFixed(digits) ?? ''), [when, setWhen] = useState<Alert['when']>(old?.when ?? 'cross'), [note, setNote] = useState(old?.note ?? ''), [often, setOften] = useState<Frequency>({ repeat: old?.repeat, tf: old?.tf, remind: old?.remind }), tf = useSettings((s) => s.tf), drawn = old?.drawing;
  const value = Number(price), ok = !!drawn || (price !== '' && Number.isFinite(value) && value > 0);
  const save = () => {
    askToNotify();
    const next: Alert = { id: old?.id ?? uid(), symbol, price: value, when, note: note.trim(), side: drawn || last === null || last === value ? null : last > value ? 'above' : 'below', firedAt: null, ...often, ...(drawn && { drawing: drawn, price: old!.price, note: old!.note }) };
    set({ alerts: old ? alerts.map((a) => (a.id === old.id ? next : a)) : [next, ...alerts] });
    close(); ses().toast(old ? 'Alert saved' : 'Alert set', `${fullLabel(symbol)} ${drawn ? `touches ${old!.note}` : `at ${fmt(value, digits)}`}. It works while Wickwork is open.`);
  };
  return <Shell title={`${old ? 'Edit' : 'New'} alert: ${label(symbol)}`}><form className="alert-form" onSubmit={(e) => { e.preventDefault(); if (ok) save(); }}>
    <p className="muted">{name}{last !== null && <>, now <span className="num">{fmt(last, digits)}</span></>}</p>
    {drawn ? <p>Touches {old!.note}</p> : <>
    <label className="field"><span>Price</span><input className="num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
    {last !== null && <div className="seg" role="group" aria-label="Distance from the price now">{[-2, -1, -0.5, 0.5, 1, 2].map((n) => <button type="button" key={n} onClick={() => setPrice((last * (1 + n / 100)).toFixed(digits))}>{n > 0 ? '+' : '−'}{Math.abs(n)}%</button>)}</div>}
    <Seg<Alert['when']> label="Alert when price" value={when} onPick={setWhen} options={[['cross', 'Crosses'], ['above', 'Goes above'], ['below', 'Goes below']]} /></>}
    <AlertOptions value={often} tf={tf} set={setOften} />
    {!drawn && <label className="field"><span>Note (optional)</span><input value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} /></label>}
    <button className="btn primary wide-btn" disabled={!ok}>{old ? 'Save alert' : 'Create alert'}</button></form></Shell>;
}

function Lists() {
  const { listName, lists, watchlist, set } = useSettings(), [name, setName] = useState(''), [title, setTitle] = useState(listName), taken = (n: string) => n === listName || lists.some((l) => l.name === n);
  // The open list lives in `watchlist`. Switching trades places with one that was waiting.
  const swap = (to: { name: string; ids: string[] }) => { set({ listName: to.name, watchlist: to.ids, lists: [...lists.filter((l) => l.name !== to.name), { name: listName, ids: watchlist }] }); close(); };
  const all = [{ name: listName, ids: watchlist }, ...lists], fresh = name.trim();
  return <Shell title="Watchlists">
    <ul className="lists">{all.map((l, i) => <li key={l.name}><button className="pick" aria-current={!i} onClick={() => (i ? swap(l) : close())}><b>{l.name}</b><span>{l.ids.length} {l.ids.length === 1 ? 'symbol' : 'symbols'}</span>{!i && <Icon name="check" />}</button>
      {i > 0 && <button className="icon" aria-label={`Delete ${l.name}`} onClick={() => set({ lists: lists.filter((x) => x !== l) })}><Icon name="trash" /></button>}</li>)}</ul>
    <form className="text-form" onSubmit={(e) => { e.preventDefault(); if (fresh && !taken(fresh)) swap({ name: fresh, ids: [] }); }}><input aria-label="New list name" placeholder="New list, such as My setups" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary" disabled={!fresh || taken(fresh)}>Create</button></form>
    <form className="text-form" onSubmit={(e) => { e.preventDefault(); const t = title.trim(); if (t && !taken(t)) { set({ listName: t }); close(); } }}><input aria-label="Rename this list" maxLength={30} value={title} onChange={(e) => setTitle(e.target.value)} /><button className="btn" disabled={!title.trim() || taken(title.trim())}>Rename</button></form>
  </Shell>;
}

export default function Sheets({ engine }: Props) {
  const d = useSession((s) => s.dialog);
  if (d === 'hub') return <Hub engine={engine} />;
  if (d === 'tools') return <Tools engine={engine} />;
  if (d === 'text') return <TextSheet engine={engine} />;
  if (d === 'look') return <Look engine={engine} />;
  if (d === 'templates') return <TemplateSheet engine={engine} />;
  if (d === 'objects') return <Shell title="Objects"><Objects engine={engine} /></Shell>;
  if (d === 'trade') return <Trade engine={engine} />;
  if (d === 'alert') return <AlertSheet />;
  return d === 'lists' ? <Lists /> : null;
}

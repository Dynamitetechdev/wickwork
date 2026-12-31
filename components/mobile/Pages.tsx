'use client';
import { memo, useEffect, useRef, useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { onAnyTick, quoteOf, useQuote } from '@/lib/feed';
import { useSession, useSettings } from '@/lib/store';
import { GROUPS, SYMBOLS, fmt, fullLabel, getSymbol, label } from '@/lib/symbols';
import { stopRinging } from '@/lib/alarm';
import { attached, describe } from '@/lib/alerts';
import type { Alert } from '@/lib/types';
import Icon from '../Icon';
import { Seg } from '../bits';

type Props = { engine: ChartEngine };
const ses = () => useSession.getState(), cfg = () => useSettings.getState();
const openChart = (symbol: string) => { cfg().set({ symbol }); ses().set({ tab: 'chart' }); };
const newAlert = (symbol: string) => ses().set({ dialog: 'alert', editing: { symbol } });

/** Each row listens to its own symbol, so a tick redraws one row and nothing else. */
const Quote = memo(function Quote({ id }: { id: string }) {
  const q = useQuote(id), s = getSymbol(id), price = useRef<HTMLElement>(null), change = q ? q.last - q.prev : 0;
  useEffect(() => { if (q?.dir) price.current?.animate([{ color: q.dir > 0 ? 'var(--up)' : 'var(--down)' }, { color: 'var(--text)' }], { duration: 700, easing: 'ease-out' }); }, [q]);
  return <button className="quote" onClick={() => openChart(id)}><span><b>{label(id)}</b><small>{s.name}</small></span>
    <span className="num"><b ref={price}>{q ? fmt(q.last, s.digits) : '–'}</b>{q && <small className={change >= 0 ? 'up' : 'down'}>{change >= 0 ? '+' : '−'}{fmt(Math.abs(change), s.digits)} {Math.abs((change / q.prev) * 100).toFixed(2)}%</small>}</span></button>;
});

const SWIPE = 152;
/** Pull a row left for its actions. Only one stays open. */
let shut: (() => void) | null = null;
function Swipe({ children, actions }: { children: React.ReactNode; actions: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), x = useRef(0), [open, setOpen] = useState(false);
  const rest = (to: number) => { const el = ref.current; if (el) { el.style.transition = ''; el.style.transform = to ? `translateX(${to}px)` : ''; } x.current = to; setOpen(to !== 0); };
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget, x0 = e.clientX, from = x.current, mine = () => rest(0);
    let moved = false;
    if (shut && !from) { shut(); shut = null; }
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0;
      if (!moved && Math.abs(dx) < 8) return;
      if (!moved) { moved = true; el.setPointerCapture(e.pointerId); el.style.transition = 'none'; }
      x.current = Math.max(-SWIPE, Math.min(0, from + dx)); el.style.transform = `translateX(${x.current}px)`;
    };
    const end = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      if (!moved && !from) return;
      const to = moved && x.current < (from ? -SWIPE * 0.75 : -SWIPE * 0.3) ? -SWIPE : 0;
      rest(to); shut = to ? mine : null;
      // The click that ends a swipe must not open the chart.
      const stop = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      el.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 60);
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  return <div className="swipe"><div className="swipe-actions" inert={!open} onClick={() => rest(0)}>{actions}</div><div className="swipe-top" ref={ref} onPointerDown={down}>{children}</div></div>;
}

function Head({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) { return <header>{typeof title === 'string' ? <h1>{title}</h1> : title}<span className="gap" />{children}</header>; }

const ROW = 60;
function Watch() {
  const { watchlist, listName, set } = useSettings(), [edit, setEdit] = useState(false), [order, setOrder] = useState<string[] | null>(null), shown = order ?? watchlist;
  const remove = (id: string) => set({ watchlist: cfg().watchlist.filter((x) => x !== id) });
  const shift = (id: string, by: number) => { const l = [...watchlist], i = l.indexOf(id), j = i + by; if (j < 0 || j >= l.length) return; l.splice(i, 1); l.splice(j, 0, id); set({ watchlist: l }); };
  const drag = (id: string) => (e: React.PointerEvent) => {
    const y0 = e.clientY, start = watchlist.indexOf(id), rest = watchlist.filter((x) => x !== id);
    let next = watchlist;
    // Rows are shifted with a transform until the drop, since moving the row in the page would end the touch.
    const move = (m: PointerEvent) => { const at = Math.max(0, Math.min(rest.length, start + Math.round((m.clientY - y0) / ROW))); if (next[at] === id) return; next = [...rest.slice(0, at), id, ...rest.slice(at)]; setOrder(next); };
    const end = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); set({ watchlist: next }); setOrder(null); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  return <><Head title={<button className="list-name" onClick={() => ses().set({ dialog: 'lists' })} aria-label={`${listName}, change watchlist`}><h1>{listName}</h1><Icon name="chevron" size={16} /></button>}>
    <button className="btn" aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit'}</button><button className="icon" aria-label="Add a symbol" onClick={() => ses().set({ dialog: 'symbol' })}><Icon name="plus" size={22} /></button></Head>
    <div className="page-body"><ul>{watchlist.map((id, i) => <li key={id} style={order ? { transform: `translateY(${(shown.indexOf(id) - i) * ROW}px)`, transition: 'transform .15s' } : undefined}>{edit ? <div className="edit-row"><button className="icon" aria-label={`Remove ${id}`} onClick={() => remove(id)}><Icon name="trash" /></button><span><b>{label(id)}</b><small>{getSymbol(id).name}</small></span>
      <button className="icon grip" aria-label={`Move ${id}. Use the arrow keys or drag`} onPointerDown={drag(id)} onKeyDown={(e) => { const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (by) { e.preventDefault(); shift(id, by); } }}><Icon name="drag" size={20} /></button></div>
      : <Swipe actions={<><button className="alert" onClick={() => newAlert(id)}><Icon name="bell" />Alert</button><button className="remove" onClick={() => remove(id)}><Icon name="trash" />Remove</button></>}><Quote id={id} /></Swipe>}</li>)}</ul>
      {!shown.length ? <div className="blank"><p>This list is empty.</p><button className="btn primary" onClick={() => ses().set({ dialog: 'symbol' })}>Add symbols</button></div> : !edit && <p className="tip">Swipe a row left to set an alert or remove it.</p>}</div></>;
}

function Explore() {
  const [group, setGroup] = useState<string>('All'), [, tick] = useState(0);
  // Movers are ranked every few seconds. Ranking on every tick would keep them jumping about.
  useEffect(() => { let due = 0; return onAnyTick(() => { const now = Date.now(); if (now > due) { due = now + 3000; tick((n) => n + 1); } }); }, []);
  const moves = SYMBOLS.flatMap((s) => { const q = quoteOf(s.id); return q && q.prev ? [{ id: s.id, digits: s.digits, last: q.last, pct: (q.last / q.prev - 1) * 100 }] : []; }).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 6);
  return <><Head title="Explore" /><div className="page-body">
    <button className="find" onClick={() => ses().set({ dialog: 'symbol' })}><Icon name="search" />Search by ticker or name</button>
    {moves.length > 0 && <><h2>Biggest moves today</h2><div className="movers">{moves.map((m) => <button key={m.id} onClick={() => openChart(m.id)}><b>{m.id}</b><span className="num">{fmt(m.last, m.digits)}</span><em className={`num ${m.pct >= 0 ? 'up' : 'down'}`}>{m.pct >= 0 ? '+' : '−'}{Math.abs(m.pct).toFixed(2)}%</em></button>)}</div></>}
    <div className="chips" role="group" aria-label="Market">{['All', ...GROUPS].map((g) => <button key={g} aria-pressed={group === g} onClick={() => setGroup(g)}>{g}</button>)}</div>
    <ul>{SYMBOLS.filter((s) => group === 'All' || s.group === group).map((s) => <li key={s.id}><Quote id={s.id} /></li>)}</ul></div></>;
}

const at = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function Alerts({ engine }: Props) {
  const saved = useSettings((s) => s.alerts), drawings = useSettings((s) => s.drawings), symbol = useSettings((s) => s.symbol), set = useSettings((s) => s.set);
  const all = saved.filter((a) => attached(a, drawings)), patch = (id: string, p: Partial<Alert>) => set({ alerts: saved.map((a) => (a.id === id ? { ...a, side: null, seen: undefined, ringing: undefined, ...p } : a)) });
  const open = (a: Alert) => {
    if (!a.drawing) return ses().set({ dialog: 'alert', editing: { symbol: a.symbol, id: a.id } });
    const d = drawings[a.symbol]?.find((x) => x.id === a.drawing), here = a.symbol === symbol;
    openChart(a.symbol);
    if (d && here) engine.draw.locate(d);
  };
  const row = (a: Alert) => <li key={a.id} className="alert-row"><button className="quote" onClick={() => open(a)}><span><b>{fullLabel(a.symbol)}</b><small>{a.drawing ? `Touches ${a.note}` : <>{{ cross: 'Crosses', above: 'Goes above', below: 'Goes below' }[a.when]} <span className="num">{fmt(a.price, getSymbol(a.symbol).digits)}</span>{a.note && `, ${a.note}`}</>}</small><small>{describe(a)}</small>{(a.firedAt || a.lastAt) && <small>Fired {a.count && a.count > 1 ? `${a.count} times, last ` : ''}{at(a.firedAt ?? a.lastAt!)}</small>}</span></button>
    {a.drawing && <button className="icon" aria-label="Edit alert" onClick={() => ses().set({ dialog: 'alert', editing: { symbol: a.symbol, id: a.id } })}><Icon name="gear" /></button>}
    {a.ringing ? <button className="btn primary" onClick={() => stopRinging(a.id)}>Stop</button> : a.firedAt ? <button className="btn" onClick={() => patch(a.id, { firedAt: null, paused: undefined })}>Re-arm</button> : <button className="icon" aria-label={a.paused ? 'Resume alert' : 'Pause alert'} onClick={() => patch(a.id, { paused: !a.paused || undefined })}><Icon name={a.paused ? 'play' : 'pause'} /></button>}
    <button className="icon" aria-label="Delete alert" onClick={() => set({ alerts: saved.filter((x) => x.id !== a.id) })}><Icon name="trash" /></button></li>;
  const part = (name: string, list: Alert[]) => list.length > 0 && <section><h2>{name} ({list.length})</h2><ul>{list.map(row)}</ul></section>;
  return <><Head title="Alerts"><button className="icon" aria-label="New alert" onClick={() => newAlert(symbol)}><Icon name="plus" size={22} /></button></Head><div className="page-body">
    {part('Fired', all.filter((a) => a.firedAt))}{part('Active', all.filter((a) => !a.firedAt && !a.paused))}{part('Paused', all.filter((a) => !a.firedAt && a.paused))}
    {!all.length && <div className="blank"><p>No alerts yet. Set one at a price, or hold a line or zone on the chart to be told when price gets there.</p><button className="btn primary" onClick={() => newAlert(symbol)}>New {label(symbol)} alert</button></div>}
    <p className="tip">Alerts are checked only while Wickwork is open. A phone may stop checking when you switch apps or lock the screen.</p></div></>;
}

function Menu({ engine }: Props) {
  const { theme, smc, link, set } = useSettings(), [notes, setNotes] = useState(() => ('Notification' in window ? Notification.permission : 'missing'));
  const go = (icon: string, name: string, about: string, act: () => void) => <li><button className="menu-row" onClick={act}><Icon name={icon} size={20} /><span><b>{name}</b><small>{about}</small></span></button></li>;
  const chart = (f: () => void) => () => { ses().set({ tab: 'chart' }); f(); };
  return <><Head title="Menu" /><div className="page-body">
    <h2>Practise</h2><ul>
      {go('replay', 'Bar replay', 'Go back in time and step through candles', chart(() => engine.pickReplay()))}
      {go('test', 'Backtest', 'Test a strategy on past prices', chart(() => ses().set({ panel: 'backtest' })))}
      {go('trade', 'Practice trades', 'Results from your replay trades', chart(() => ses().set({ panel: 'trades' })))}</ul>
    <h2>Chart</h2><ul>
      {go('indicators', 'Indicators', 'Averages, RSI, MACD and more', () => ses().set({ dialog: 'indicators' }))}
      {go('smc', 'Smart money', smc.on ? 'Marking the chart automatically' : 'Automatic marking is off', () => ses().set({ dialog: 'smc' }))}
      {go('gear', 'Chart settings', 'Candle colours and grid', () => ses().set({ dialog: 'settings' }))}</ul>
    <h2>App</h2><ul>{go('hub', 'Sync my devices', link ? 'On. Same drawings on your computer and phone' : 'Off. See your drawings on your computer too', () => ses().set({ dialog: 'link' }))}</ul>
    <div className="setting"><span>Theme</span><Seg label="Theme" value={theme} onPick={(t) => set({ theme: t })} options={[['light', 'White'], ['dark', 'Dark']]} /></div>
    <div className="setting"><span>Notifications<small>{{ granted: 'On for this phone', denied: 'Blocked in your browser settings', missing: 'On iPhone, add Wickwork to your Home Screen first' }[notes as string] ?? 'Off'}</small></span>{notes === 'default' && <button className="btn" onClick={async () => setNotes(await Notification.requestPermission())}>Turn on</button>}</div>
    <p className="tip">For a full-screen app, open your browser’s share or options menu and choose Add to Home Screen. {link ? 'Drawings and lists are shared with your linked devices.' : 'Drawings, lists and settings are saved in this browser only.'}</p></div></>;
}

export default function Pages({ engine }: Props) {
  const tab = useSession((s) => s.tab);
  return <section className="page" key={tab}>{tab === 'watch' ? <Watch /> : tab === 'explore' ? <Explore /> : tab === 'alerts' ? <Alerts engine={engine} /> : <Menu engine={engine} />}</section>;
}

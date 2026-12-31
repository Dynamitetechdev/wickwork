'use client';
import { useEffect, useRef, useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { useQuote } from '@/lib/feed';
import { isTouch } from '@/lib/mobile';
import { useSession, useSettings, type Tab } from '@/lib/store';
import { canLabel, familyOf } from '@/lib/styles';
import { everySeconds, fmt, getSymbol, label, sourceName } from '@/lib/symbols';
import { ink } from '@/lib/theme';
import { PRESETS, TOOLS, hintFor, touchHint } from '@/lib/tools';
import { TIMEFRAMES, type ToolId } from '@/lib/types';
import Icon from '../Icon';
import { armTool } from '../Toolbar';

type Props = { engine: ChartEngine };
const open = (dialog: ReturnType<typeof useSession.getState>['dialog']) => useSession.getState().set({ dialog });

const TABS: [Tab, string, string][] = [['watch', 'Watchlist', 'list'], ['chart', 'Chart', 'chart'], ['explore', 'Explore', 'compass'], ['alerts', 'Alerts', 'bell'], ['menu', 'Menu', 'menu']];
export function Nav() {
  const tab = useSession((s) => s.tab), set = useSession((s) => s.set), fired = useSettings((s) => s.alerts.filter((a) => a.firedAt || a.ringing).length);
  return <nav className="nav" aria-label="Main">{TABS.map(([id, name, icon]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => set({ tab: id, menu: null })}>
    <Icon name={icon} size={21} /><span>{name}</span>{id === 'alerts' && fired > 0 && <em aria-label={`${fired} fired`}>{fired}</em>}</button>)}</nav>;
}

export function Header() {
  const symbol = useSettings((s) => s.symbol), q = useQuote(symbol), { live, status, replay, source, set } = useSession(), s = getSymbol(symbol);
  const change = q ? q.last - q.prev : 0, now = q && replay === 'off';
  return <header className="m-head">
    <button className="m-symbol" onClick={() => open('symbol')} aria-label={`${symbol}, change symbol`}>
      <span><b>{label(symbol)}</b><Icon name="chevron" size={14} /></span>
      <small className={live && replay === 'off' ? 'up' : ''}>{replay !== 'off' ? 'Replay' : live ? `${sourceName(symbol, source)} · ${source === 'binance' ? 'Live' : `every ${everySeconds(source)} s`}` : status === 'ready' ? 'Connecting…' : s.name}</small>
    </button>
    <span className="gap" />
    {/* In replay today's price would give the future away, so the chart writes its own latest close here. */}
    <div className="m-price num">{now && <><b>{fmt(q.last, s.digits)}</b><small className={change >= 0 ? 'up' : 'down'}>{change >= 0 ? '+' : '−'}{fmt(Math.abs(change), s.digits)} ({((Math.abs(change) / q.prev) * 100).toFixed(2)}%)</small></>}<b data-last hidden={!!now} /></div>
    <button className="icon" aria-label="Show only the chart" onClick={() => set({ focus: true })}><Icon name="expand" /></button>
  </header>;
}
export function Times() {
  const tf = useSettings((s) => s.tf), set = useSettings((s) => s.set);
  return <div className="m-times" role="group" aria-label="Timeframe">{TIMEFRAMES.map((t) => <button key={t} aria-pressed={t === tf} onClick={() => set({ tf: t })}>{t}</button>)}</div>;
}
export function FocusExit() {
  return <button className="icon m-exit" aria-label="Show everything again" onClick={() => useSession.getState().set({ focus: false })}><Icon name="shrink" /></button>;
}

/** Sits on the price scale while the crosshair is out. Opens what can be done at that price. */
export function Probe({ engine }: Props) {
  const ref = useRef<HTMLButtonElement>(null), at = useRef<{ x: number; y: number } | null>(null), tool = useSession((s) => s.tool);
  useEffect(() => {
    engine.onProbe = (p) => {
      const el = ref.current;
      at.current = p;
      if (!el) return;
      el.hidden = !p;
      if (p) el.style.transform = `translate(${Math.round(engine.size().w - 40)}px, ${Math.round(p.y - 18)}px)`;
    };
    return () => { engine.onProbe = null; };
  }, [engine]);
  return <button ref={ref} hidden className="m-probe" style={tool ? { display: 'none' } : undefined} aria-label="Options at this price" onClick={() => {
    const p = at.current;
    if (p) useSession.getState().set({ menu: { x: p.x, y: p.y, at: p, price: engine.priceAt(p.y) } });
  }}><Icon name="plus" size={18} /></button>;
}

/** Toolbar under the chart: draw, pinned tools, history, and everything else. */
export function Dock({ engine }: Props) {
  const pins = useSettings((s) => s.pins);
  return <div className="dock" role="toolbar" aria-label="Chart tools">
    <button className="dock-main" onClick={() => open('tools')}><Icon name="pen" size={20} />Draw</button>
    <div className="dock-pins">{pins.map((id) => {
      const p = id.startsWith('smc:') && PRESETS.find((x) => `smc:${x.id}` === id);
      if (p) return <button key={id} className="pin-text" aria-label={p.name} style={{ color: ink(p.style.color) }} onClick={() => armTool(engine, p.tool, p.id)}>{p.style.text ?? p.name}</button>;
      return id in TOOLS && <button key={id} className="icon" aria-label={TOOLS[id as ToolId].name} onClick={() => armTool(engine, id as ToolId)}><Icon name={id} size={20} /></button>;
    })}</div>
    <button className="icon" aria-label="Undo" onClick={() => engine.draw.undo()}><Icon name="undo" size={20} /></button>
    <button className="icon" aria-label="Redo" onClick={() => engine.draw.redo()}><Icon name="redo" size={20} /></button>
    <button className="icon" aria-label="Analyse" onClick={() => open('hub')}><Icon name="hub" size={20} /></button>
  </div>;
}

/** Replaces the toolbar while a tool is armed, and says what the next tap does. */
export function ArmedBar({ engine }: Props) {
  const { tool, preset, step } = useSession(), { templates, using, set } = useSettings();
  if (!tool) return null;
  const list = preset ? [] : templates.filter((t) => t.family === familyOf(tool)), at = list.find((t) => t.id === using[tool])?.id, endless = TOOLS[tool].clicks === Infinity;
  const use = (id?: string) => set({ using: { ...using, [tool]: id } });
  return <div className="armed">
    <div className="armed-row"><div role="status"><b>{preset ?? TOOLS[tool].name}</b><span>{isTouch() ? touchHint(tool, step.n, step.aimed) : hintFor(tool)}</span></div>
      {/* One row whatever the tool, so the chart keeps its size while points go down. */}
      {list.length > 0 && step.n === 0 && <select aria-label="Draw with template" value={at ?? ''} onChange={(e) => use(e.target.value || undefined)}><option value="">Plain</option>{list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
      {endless && step.n > 0 && <button className="btn" onClick={() => engine.draw.dropPoint()}>Undo point</button>}
      {endless && step.n > 1 ? <button className="btn primary" onClick={() => engine.draw.finishPath()}>Done</button> : <button className="btn" onClick={() => armTool(engine, null)}>Cancel</button>}</div>
  </div>;
}

/** Actions for what is selected. Kept at the bottom, in reach of a thumb and off the drawing. */
export function SelectBar({ engine }: Props) {
  const ids = useSession((s) => s.selected), typing = useSession((s) => s.typing), multi = useSession((s) => s.multi), set = useSession((s) => s.set), all = useSettings((s) => s.drawings[s.symbol]), { draw } = engine;
  const list = all?.filter((d) => ids.includes(d.id)) ?? [];
  useEffect(() => { if (typing) set({ typing: false, dialog: 'text' }); }, [typing, set]);
  if (!list.length) return null;
  const d = list[0], one = list.length === 1, info = TOOLS[d.tool], family = familyOf(d.tool), styled = list.every((x) => familyOf(x.tool)), same = family && list.every((x) => familyOf(x.tool) === family), locked = list.every((x) => x.locked);
  const button = (icon: string, name: string, act: () => void, more?: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button className="icon" aria-label={name} onClick={act} {...more}><Icon name={icon} size={20} /></button>;
  return <div className="dock select" role="toolbar" aria-label="Selected drawing">
    {(!one || multi) && <b className="count">{list.length}<small> {multi ? 'tap to add' : 'selected'}</small></b>}
    {styled && <button className="icon" aria-label="Colour and line" onClick={() => open('look')}><span className="dot" style={{ background: ink(d.color) }} /></button>}
    {one && !multi && (info.label === 'own' || canLabel(d.tool)) && button('text', 'Text', () => open('text'))}
    {same && !multi && button('stamp', 'Templates', () => open('templates'))}
    {one ? button('gear', 'Drawing settings', () => open('drawing')) : button('group', 'Group', () => { draw.group(ids); set({ multi: false }); })}
    {button('copy', 'Duplicate drawing', () => draw.clone(ids))}
    {button(locked ? 'lock' : 'unlock', 'Lock drawing', () => draw.edit(ids, { locked: !locked || undefined }), { 'aria-pressed': locked })}
    {button('trash', 'Delete drawing', () => draw.remove(ids))}
    {button('dots', 'More options', () => draw.openMenu(d, 0, 0))}
    {button('close', 'Done', () => { draw.select([]); set({ multi: false }); })}
  </div>;
}

const SPEEDS = [1, 2, 4, 10, 20, 40];
export function ReplayBar({ engine }: Props) {
  const { replay, playing, speed, atEnd, cutoff, paper, set } = useSession(), [date, setDate] = useState('');
  if (replay === 'off') return null;
  if (replay === 'pick') return <div className="m-replay choosing"><p><b>Tap a candle to start from</b><span>Drag to look further back, or pick a date.</span></p>
    <input type="date" aria-label="Replay start date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
    <button className="btn primary" disabled={!date} onClick={() => void engine.replayFrom(Date.parse(date) / 1000)}>Start</button><button className="btn" onClick={() => engine.exitReplay()}>Cancel</button></div>;
  const r = cutoff ? engine.openR() : 0, held = paper.position;
  return <div className="m-replay">
    <button className="icon" aria-label="Back one bar" onClick={() => { engine.pause(); engine.step(-1); }}><Icon name="prev" size={20} /></button>
    <button className="icon big" aria-label={playing ? 'Pause' : 'Play'} disabled={atEnd} onClick={() => engine.toggle()}><Icon name={playing ? 'pause' : 'play'} size={20} /></button>
    <button className="icon" aria-label="Forward one bar" disabled={atEnd} onClick={() => { engine.pause(); engine.step(1); }}><Icon name="next" size={20} /></button>
    <button className="speed num" aria-label={`Speed: ${speed} bars a second. Tap to change`} onClick={() => { set({ speed: SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] }); if (playing) engine.play(); }}>{speed}×</button>
    <span className="num when">{atEnd ? 'Latest bar' : <>{new Date(cutoff * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: held ? undefined : '2-digit', timeZone: 'UTC' })}<br />{new Date(cutoff * 1000).toISOString().slice(11, 16)}</>}</span>
    <button className="btn" onClick={() => open('trade')}>{held ? <>{held.side === 'long' ? 'Long' : 'Short'} <b className={`num ${r >= 0 ? 'up' : 'down'}`}>{r >= 0 ? '+' : '−'}{Math.abs(r).toFixed(1)}R</b></> : 'Trade'}</button>
    <button className="icon" aria-label="Exit replay" onClick={() => engine.exitReplay()}><Icon name="close" size={20} /></button>
  </div>;
}

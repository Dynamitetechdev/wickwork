'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { checkAlert } from '@/lib/alerts';
import { ChartEngine, type Legend } from '@/lib/engine';
import { onAnyTick, startQuotes } from '@/lib/feed';
import { INDICATORS } from '@/lib/indicators';
import { useSession, useSettings } from '@/lib/store';
import { fmt, getSymbol } from '@/lib/symbols';
import { C, DRAW_COLORS, applyTheme, ink } from '@/lib/theme';
import { TIMEFRAMES, type ChartStyle, type Timeframe, type ToolId } from '@/lib/types';
import Dialogs, { NumberField } from './Dialogs';
import Icon from './Icon';
import Panel from './Panel';
import Watchlist from './Watchlist';

const TOOLS: [ToolId, string, string?][] = [
  ['trend', 'Trend line', 't'], ['arrow', 'Arrow', 'a'], ['ray', 'Ray', 'r'], ['hline', 'Horizontal line', 'h'], ['vline', 'Vertical line', 'v'], ['rect', 'Rectangle', 'b'],
  ['fib', 'Fibonacci levels', 'f'], ['brush', 'Brush', 'd'], ['text', 'Text', 'n'], ['long', 'Long position', 'l'], ['short', 'Short position', 's'], ['measure', 'Measure', 'm'],
];
const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const compact = (v: number) => compactFormat.format(v);

let audio: AudioContext | null = null;
/** Creating an AudioContext blocks the page for ~100 ms, so it happens when an alert is set, never on a chart click. */
const prepareAudio = () => { audio ??= new AudioContext(); };
const unlockAudio = () => { if (audio?.state === 'suspended') void audio.resume(); };
function chime() {
  if (!audio) return;
  [660, 880].forEach((f, i) => {
    const o = audio!.createOscillator(), g = audio!.createGain(), t = audio!.currentTime + i * 0.16;
    o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(audio!.destination); o.start(t); o.stop(t + 0.4);
  });
}

function watchAlerts(id: string, price: number) {
  const { alerts, set } = useSettings.getState();
  let changed = false;
  const next = alerts.map((a) => {
    if (a.symbol !== id || a.firedAt) return a;
    const { side, fired } = checkAlert(a, price);
    if (!fired && side === a.side) return a;
    changed = true;
    if (fired) {
      const title = `${a.symbol} crossed ${fmt(a.price, getSymbol(id).digits)}`, body = a.note || `Now ${fmt(price, getSymbol(id).digits)}`;
      useSession.getState().toast(title, body); chime();
      try { if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, tag: a.id }); } catch { /* unsupported on some phones */ }
    }
    return { ...a, side, firedAt: fired ? Date.now() : null };
  });
  if (changed) set({ alerts: next });
}

function TopBar({ engine, onList }: { engine: ChartEngine; onList: () => void }) {
  const { symbol, tf, style, log, watchOpen, set } = useSettings(), replay = useSession((s) => s.replay), ses = useSession((s) => s.set);
  const shoot = () => {
    const a = document.createElement('a');
    a.href = engine.screenshot().toDataURL('image/png'); a.download = `${symbol}-${tf}.png`; a.click();
  };
  return <header className="top">
    <span className="brand">Wickwork</span>
    <button className="symbol" onClick={() => ses({ dialog: 'symbol' })} title="Change symbol (/)"><Icon name="search" size={15} /><b>{symbol}</b></button>
    <div className="seg" role="group" aria-label="Timeframe">{TIMEFRAMES.map((t) => <button key={t} aria-pressed={t === tf} onClick={() => set({ tf: t })}>{t}</button>)}</div>
    <select aria-label="Chart type" value={style} onChange={(e) => set({ style: e.target.value as ChartStyle })}><option value="candles">Candles</option><option value="bars">Bars</option><option value="line">Line</option><option value="area">Area</option></select>
    <button className="btn" onClick={() => ses({ dialog: 'indicators' })}>Indicators</button>
    <button className="btn" aria-pressed={replay !== 'off'} onClick={() => (replay === 'off' ? engine.pickReplay() : engine.exitReplay())}>{replay === 'off' ? 'Replay' : 'Exit replay'}</button>
    <span className="gap" />
    <button className="btn" title="Theme, candle colours, grid" onClick={() => ses({ dialog: 'settings' })}>Settings</button>
    <button className="btn" aria-pressed={log} onClick={() => set({ log: !log })} title="Logarithmic price scale">Log</button>
    <button className="icon" title="Reset view" aria-label="Reset view" onClick={() => engine.resetView()}><Icon name="fit" /></button>
    <button className="icon" title="Save chart image" aria-label="Save chart image" onClick={shoot}><Icon name="camera" /></button>
    <button className="icon only-large" aria-pressed={watchOpen} title={`${watchOpen ? 'Hide' : 'Show'} watchlist (W)`} aria-label="Show watchlist" onClick={() => set({ watchOpen: !watchOpen })}><Icon name="side" /></button>
    <button className="icon only-small" aria-label="Watchlist" onClick={onList}><Icon name="list" /></button>
  </header>;
}

const WATCH_MIN = 200, WATCH_CLOSE = 130;
const clampWatch = (w: number) => Math.round(Math.max(WATCH_MIN, Math.min(w, 600, window.innerWidth * 0.5)));

/** Drag to resize the watchlist. Pulling it nearly shut closes it, and it can be pulled back out from the edge. */
function WatchHandle() {
  const { watchWidth, watchOpen, set } = useSettings();
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget, app = el.parentElement!, startX = e.clientX, start = watchOpen ? watchWidth : 0;
    let raw = start, moved = false;
    el.setPointerCapture(e.pointerId);
    app.classList.add('resizing');
    // Width is applied through CSS while dragging, so React only hears about the final size.
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < 4) return;
      moved = true; raw = start + startX - ev.clientX;
      const open = raw >= WATCH_CLOSE;
      app.classList.toggle('watch-closed', !open);
      app.style.setProperty('--watch', open ? `${clampWatch(raw)}px` : '0px');
    };
    const end = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      app.classList.remove('resizing');
      if (moved) set(raw >= WATCH_CLOSE ? { watchOpen: true, watchWidth: clampWatch(raw) } : { watchOpen: false });
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  return <div className="watch-handle" role="separator" aria-orientation="vertical" aria-label="Resize watchlist" tabIndex={0}
    aria-valuenow={watchOpen ? watchWidth : 0} aria-valuemin={0} aria-valuemax={600} title="Drag to resize, double-click to show or hide"
    onPointerDown={drag} onDoubleClick={() => set({ watchOpen: !watchOpen })}
    onKeyDown={(e) => {
      if (e.key === 'Enter') set({ watchOpen: !watchOpen });
      else if (e.key === 'ArrowLeft') set(watchOpen ? { watchWidth: clampWatch(watchWidth + 20) } : { watchOpen: true });
      else if (e.key === 'ArrowRight' && watchOpen) set(watchWidth <= WATCH_MIN ? { watchOpen: false } : { watchWidth: clampWatch(watchWidth - 20) });
    }} />;
}

function Tools({ engine }: { engine: ChartEngine }) {
  const tool = useSession((s) => s.tool), set = useSession((s) => s.set), magnet = useSettings((s) => s.magnet), save = useSettings((s) => s.set);
  const count = useSettings((s) => s.drawings[s.symbol]?.length ?? 0);
  const use = (t: ToolId | null) => { engine.cancel(); set({ tool: t, selected: null }); };
  return <div className="tools" role="toolbar" aria-label="Drawing tools">
    <button className="icon" aria-pressed={!tool} title="Select and pan (Esc)" aria-label="Select and pan" onClick={() => use(null)}><Icon name="cursor" /></button><i />
    {TOOLS.map(([id, name, key]) => <button key={id} className="icon" aria-pressed={tool === id} title={`${name} (${key?.toUpperCase()})`} aria-label={name} onClick={() => use(tool === id ? null : id)}><Icon name={id} /></button>)}<i />
    <button className="icon" aria-pressed={magnet} title="Snap to candle prices" aria-label="Snap to candle prices" onClick={() => save({ magnet: !magnet })}><Icon name="magnet" /></button>
    <button className="icon" title="Undo (⌘Z)" aria-label="Undo" onClick={() => engine.undoDrawing()}><Icon name="undo" /></button>
    <button className="icon" disabled={!count} title="Clear drawings on this symbol (can be undone)" aria-label="Clear drawings" onClick={() => engine.clearDrawings()}><Icon name="trash" /></button>
  </div>;
}

const DAY = 86400;
const RANGES: [string, Timeframe, () => number][] = [
  ['1D', '5m', () => DAY], ['5D', '15m', () => 5 * DAY], ['1M', '1h', () => 30 * DAY], ['3M', '4h', () => 91 * DAY], ['6M', '4h', () => 182 * DAY],
  ['YTD', '1D', () => (Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 1)) / 1000], ['1Y', '1D', () => 365 * DAY], ['5Y', '1W', () => 5 * 365 * DAY], ['All', '1W', () => Infinity],
];
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <span className="num muted">{now.toISOString().slice(11, 19)} UTC</span>;
}
function Ranges({ engine }: { engine: ChartEngine }) {
  return <div className="ranges" role="group" aria-label="Date range">
    {RANGES.map(([name, tf, seconds]) => <button key={name} title={`Show ${name} on ${tf} bars`} onClick={() => engine.span(tf, seconds())}>{name}</button>)}
    <span className="gap" /><Clock />
  </div>;
}

function Selected({ engine }: { engine: ChartEngine }) {
  const id = useSession((s) => s.selected), d = useSettings((s) => s.drawings[s.symbol]?.find((x) => x.id === id));
  if (!d) return null;
  const position = d.tool === 'long' || d.tool === 'short';
  return <div className="float selected">
    {d.tool === 'text' && <input autoFocus aria-label="Text" value={d.text ?? ''} onFocus={(e) => e.target.select()} onChange={(e) => engine.editDrawing(d.id, { text: e.target.value }, false)} onKeyDown={(e) => { if (e.key === 'Enter') useSession.getState().set({ selected: null }); }} />}
    {!position && DRAW_COLORS.map((c) => <button key={c} className="swatch" aria-label={`Colour ${c}`} aria-pressed={c === d.color} style={{ background: ink(c) }} onClick={() => engine.editDrawing(d.id, { color: c })} />)}
    {!position && d.tool !== 'text' && [1, 2, 4].map((w) => <button key={w} className="icon" aria-label={`Line width ${w}`} aria-pressed={d.width === w} onClick={() => engine.editDrawing(d.id, { width: w })}><span style={{ width: 16, height: w, background: 'currentColor', borderRadius: 2 }} /></button>)}
    <button className="icon" title="Delete (⌫)" aria-label="Delete drawing" onClick={() => engine.removeDrawing(d.id)}><Icon name="trash" /></button>
  </div>;
}

function Replay({ engine }: { engine: ChartEngine }) {
  const { replay, playing, speed, atEnd, paper, cutoff, set } = useSession();
  const [risk, setRisk] = useState(1), [stop, setStop] = useState(1.5), [target, setTarget] = useState(2), [date, setDate] = useState('');
  if (replay === 'off') return null;
  if (replay === 'pick') return <div className="replay">
    <b>Click a bar to start from</b><span className="muted">or go to a date</span>
    <input type="date" aria-label="Replay start date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
    <button className="btn" disabled={!date} onClick={() => void engine.replayFrom(Date.parse(date) / 1000)}>Start here</button>
    <span className="gap" /><button className="btn" onClick={() => engine.exitReplay()}>Cancel</button>
  </div>;
  const r = cutoff ? engine.openR() : 0;
  return <div className="replay">
    <button className="icon" title="Back one bar (←)" aria-label="Back one bar" onClick={() => { engine.pause(); engine.step(-1); }}><Icon name="prev" /></button>
    <button className="icon big" title="Play or pause (Space)" aria-label={playing ? 'Pause' : 'Play'} disabled={atEnd} onClick={() => engine.toggle()}><Icon name={playing ? 'pause' : 'play'} /></button>
    <button className="icon" title="Forward one bar (→)" aria-label="Forward one bar" disabled={atEnd} onClick={() => { engine.pause(); engine.step(1); }}><Icon name="next" /></button>
    <select aria-label="Replay speed" value={speed} onChange={(e) => { set({ speed: +e.target.value }); if (playing) engine.play(); }}>{[1, 2, 4, 10, 20, 40].map((n) => <option key={n} value={n}>{n} bars/s</option>)}</select>
    <button className="btn" onClick={() => engine.pickReplay()}>New start</button>
    <span className="num muted clock">{atEnd ? 'Caught up with the latest bar' : `${new Date(cutoff * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`}</span>
    <span className="gap" />
    {paper.position ? <><span>{paper.position.side === 'long' ? 'Long' : 'Short'} <b className={`num ${r >= 0 ? 'up' : 'down'}`}>{r >= 0 ? '+' : '−'}{Math.abs(r).toFixed(2)} R</b></span><button className="btn" onClick={() => engine.closeOrder()}>Close trade</button></>
      : <><NumberField label="Risk %" value={risk} min={0.01} max={100} step={0.01} onChange={setRisk} /><NumberField label="Stop × ATR" value={stop} min={0.1} max={50} step={0.1} onChange={setStop} /><NumberField label="Target R" value={target} min={0.1} max={100} step={0.1} onChange={setTarget} />
        <button className="btn buy" onClick={() => engine.order('long', risk, stop, target)}>Buy</button><button className="btn sell" onClick={() => engine.order('short', risk, stop, target)}>Sell</button></>}
  </div>;
}

export default function Workspace() {
  const host = useRef<HTMLDivElement>(null), legend = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<ChartEngine | null>(null), [listOpen, setListOpen] = useState(false);
  const { symbol, tf, style, log, indicators, alerts, theme, up, down, grid, watchWidth, watchOpen } = useSettings();
  // Set before children paint, so canvas and CSS always agree.
  useMemo(() => applyTheme(theme, up, down), [theme, up, down]);
  const { status, error, live, notice, tool, selected, replay, toasts } = useSession();

  useEffect(() => {
    // The legend is written straight to the DOM so crosshair moves never go through React.
    const write = (l: Legend | null) => {
      const el = legend.current;
      if (!el) return;
      const digits = getSymbol(useSettings.getState().symbol).digits, put = (k: string, v: string) => { const n = el.querySelector(`[data-k="${k}"]`); if (n && n.textContent !== v) n.textContent = v; };
      if (!l) { el.querySelectorAll('[data-k]').forEach((n) => { n.textContent = ''; }); return; }
      const { bar, prev, values } = l, d = bar.close - (prev?.close ?? bar.open), base = prev?.close ?? bar.open;
      put('o', fmt(bar.open, digits)); put('h', fmt(bar.high, digits)); put('l', fmt(bar.low, digits)); put('c', fmt(bar.close, digits));
      put('chg', `${d >= 0 ? '+' : '−'}${fmt(Math.abs(d), digits)} (${((d / base) * 100).toFixed(2)}%)`);
      el.dataset.tone = d >= 0 ? 'up' : 'down';
      for (const [id, v] of values) {
        const type = useSettings.getState().indicators.find((i) => i.id === id)?.type;
        put(id, v.map((x) => (x === null ? '–' : type === 'volume' ? compact(x) : type === 'rsi' ? x.toFixed(1) : fmt(x, digits))).join('  '));
      }
    };
    const e = new ChartEngine(host.current!, write);
    setEngine(e); startQuotes();
    const off = onAnyTick(watchAlerts);
    window.addEventListener('pointerdown', unlockAudio);
    return () => { off(); window.removeEventListener('pointerdown', unlockAudio); e.destroy(); setEngine(null); };
  }, []);

  useEffect(() => { engine?.retheme(grid); }, [engine, theme, up, down, grid]);
  useEffect(() => { engine?.setStyle(style); }, [engine, style]);
  useEffect(() => { engine?.setLog(log); }, [engine, log]);
  useEffect(() => { engine?.setIndicators(indicators); }, [engine, indicators]);
  useEffect(() => { void engine?.load(symbol, tf); setListOpen(false); }, [engine, symbol, tf]);
  useEffect(() => { engine?.syncLevels(); }, [engine, alerts]);
  const waiting = alerts.some((a) => !a.firedAt);
  useEffect(() => { if (waiting) prepareAudio(); }, [waiting]);
  useEffect(() => { engine?.repaint(); }, [engine, selected, tool, replay]);
  useEffect(() => { document.title = `${symbol} ${tf} · Wickwork`; }, [symbol, tf]);

  useEffect(() => {
    if (!engine) return;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, s = useSession.getState();
      if (s.dialog || el.closest('input, select, textarea, [role=separator]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return engine.undoDrawing(); }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') { engine.cancel(); s.set({ tool: null, selected: null }); if (s.replay === 'pick') engine.exitReplay(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selected) engine.removeDrawing(s.selected);
      else if (e.key === 'w') { const c = useSettings.getState(); c.set({ watchOpen: !c.watchOpen }); }
      else if (e.key === '/') { e.preventDefault(); s.set({ dialog: 'symbol' }); }
      else if (s.replay === 'on' && e.key === ' ') { e.preventDefault(); engine.toggle(); }
      else if (s.replay === 'on' && e.key === 'ArrowRight') { e.preventDefault(); engine.pause(); engine.step(1); }
      else if (s.replay === 'on' && e.key === 'ArrowLeft') { e.preventDefault(); engine.pause(); engine.step(-1); }
      else { const t = TOOLS.find((x) => x[2] === e.key); if (t) { engine.cancel(); s.set({ tool: t[0], selected: null }); } }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [engine]);

  const info = getSymbol(symbol);
  return <div className={`app${listOpen ? ' list-open' : ''}${watchOpen ? '' : ' watch-closed'}`} style={{ '--watch': watchOpen ? `${watchWidth}px` : '0px' } as React.CSSProperties}>
    {engine ? <TopBar engine={engine} onList={() => setListOpen(!listOpen)} /> : <header className="top" />}
    {engine ? <Tools engine={engine} /> : <div className="tools" />}
    <main>
      <div className="stage">
        <div className="chart" ref={host} data-cursor="" />
        <div className="legend" ref={legend}>
          <div><strong>{info.name}</strong> <span className="muted">{tf}</span> <span className={live ? 'state live' : 'state'}>{replay !== 'off' ? 'Replay' : live ? (info.source === 'binance' ? 'Live' : 'Updates every 15 s') : status === 'ready' ? 'Connecting…' : ''}</span></div>
          <div className="ohlc num">{[['O', 'o'], ['H', 'h'], ['L', 'l'], ['C', 'c']].map(([a, k]) => <span key={k}><em>{a}</em><span data-k={k} /></span>)}<span data-k="chg" /></div>
          {indicators.filter((i) => !i.hidden).map((i) => <button key={i.id} className="chip num" onClick={() => useSession.getState().set({ dialog: 'indicators' })}><span style={{ color: i.type === 'volume' ? C.muted : ink(i.color) }}>{INDICATORS[i.type].name} {i.params.join(' ')}</span><span data-k={i.id} /></button>)}
        </div>
        {engine && <Selected engine={engine} />}
        {notice && <div className="float notice" role="status">{notice}<button className="icon" aria-label="Dismiss" onClick={() => useSession.getState().set({ notice: '' })}><Icon name="close" size={14} /></button></div>}
        {status === 'loading' && <div className="cover">Loading {symbol}…</div>}
        {status === 'error' && <div className="cover solid"><p>Couldn’t load {symbol} {tf}. {error}.</p><button className="btn primary" onClick={() => void engine?.load(symbol, tf)}>Try again</button></div>}
      </div>
      {engine && <Ranges engine={engine} />}
      {engine && <Replay engine={engine} />}
      {engine && <Panel engine={engine} />}
    </main>
    <Watchlist />
    <WatchHandle />
    <Dialogs />
    <div className="toasts" aria-live="assertive">{toasts.map((t) => <div key={t.id} className="toast"><Icon name="bell" /><div><b>{t.title}</b><span>{t.body}</span></div></div>)}</div>
  </div>;
}

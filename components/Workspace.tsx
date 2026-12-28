'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { checkAlert, checkDrawing } from '@/lib/alerts';
import { ChartEngine, type Legend } from '@/lib/engine';
import { onAnyTick, startQuotes } from '@/lib/feed';
import { useMobile } from '@/lib/mobile';
import { notify, prepareNotices } from '@/lib/notify';
import { INDICATORS } from '@/lib/indicators';
import { combo, commandFor, show, toolFor } from '@/lib/keys';
import { useSession, useSettings } from '@/lib/store';
import { everySeconds, fmt, getSymbol, sourceName, type Source } from '@/lib/symbols';
import { C, applyTheme, ink } from '@/lib/theme';
import { nameOf } from '@/lib/tools';
import { TIMEFRAMES, type ChartStyle, type Timeframe } from '@/lib/types';
import Dialogs, { NumberField } from './Dialogs';
import DrawingBar from './DrawingBar';
import DrawingMenu from './DrawingMenu';
import DrawingSettings from './DrawingSettings';
import Icon from './Icon';
import Panel from './Panel';
import QuickDialogs from './QuickDialogs';
import { run } from './commands';
import Toolbar, { armTool } from './Toolbar';
import Watchlist from './Watchlist';
import { ArmedBar, Dock, FocusExit, Header, Nav, Probe, ReplayBar, SelectBar, Times } from './mobile/ChartTab';
import Pages from './mobile/Pages';
import Sheets from './mobile/Sheets';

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

function watchAlerts(id: string, price: number, source: Source) {
  const before = useSettings.getState();
  // Two sources never quite agree. Changing from one to the other must not look like price crossing a line.
  if (before.sources[id] !== source) before.set({ sources: { ...before.sources, [id]: source }, alerts: before.alerts.map((a) => (a.symbol === id && !a.firedAt ? { ...a, side: null } : a)) });
  const { alerts, drawings, set } = useSettings.getState();
  let changed = false;
  const next = alerts.map((a) => {
    if (a.symbol !== id || a.firedAt || a.paused) return a;
    const d = a.drawing ? drawings[id]?.find((x) => x.id === a.drawing) : null;
    if (a.drawing && !d) return a;
    const { side, fired } = d ? checkDrawing(a, d, price, Date.now() / 1000) : checkAlert(a, price);
    if (!fired && side === a.side) return a;
    changed = true;
    if (fired) {
      const title = d ? `${a.symbol} touched ${nameOf(d)}` : `${a.symbol} crossed ${fmt(a.price, getSymbol(id).digits)}`, body = (!d && a.note) || `Now ${fmt(price, getSymbol(id).digits)}`;
      useSession.getState().toast(title, body); chime();
      void notify(title, body, a.id);
    }
    return { ...a, side, firedAt: fired ? Date.now() : null };
  });
  if (changed) set({ alerts: next });
}

function TopBar({ engine }: { engine: ChartEngine }) {
  const { symbol, tf, style, log, percent, watchOpen, set } = useSettings(), replay = useSession((s) => s.replay), smc = useSettings((s) => s.smc.on), ses = useSession((s) => s.set);
  return <header className="top">
    <span className="brand wide2">Wickwork</span>
    <button className="symbol" onClick={() => ses({ dialog: 'symbol' })} title="Change symbol"><Icon name="search" size={15} /><b>{symbol}</b></button>
    <div className="seg" role="group" aria-label="Timeframe">{TIMEFRAMES.map((t) => <button key={t} aria-pressed={t === tf} onClick={() => set({ tf: t })}>{t}</button>)}</div>
    <select aria-label="Chart type" value={style} onChange={(e) => set({ style: e.target.value as ChartStyle })}><option value="candles">Candles</option><option value="bars">Bars</option><option value="line">Line</option><option value="area">Area</option></select>
    <button className="btn" title="Indicators (/)" onClick={() => ses({ dialog: 'indicators' })}>Indicators</button>
    <button className="btn wide3" aria-pressed={smc} onClick={() => ses({ dialog: 'smc' })}>Smart money</button>
    <button className="btn" aria-pressed={replay !== 'off'} onClick={() => (replay === 'off' ? engine.pickReplay() : engine.exitReplay())}>{replay === 'off' ? 'Replay' : 'Exit replay'}</button>
    <span className="gap" />
    <button className="btn" title="Find any tool, indicator, symbol or command" onClick={() => run('quick', engine)}>Search <kbd className="muted wide1">{show('Mod+K')}</kbd></button>
    <button className="icon wide1" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => run('shortcuts', engine)}>?</button>
    <button className="btn" title="Theme, candle colours, grid" onClick={() => ses({ dialog: 'settings' })}>Settings</button>
    <button className="btn wide2" aria-pressed={log} onClick={() => run('log', engine)} title={`Logarithmic price scale (${show('Alt+L')})`}>Log</button>
    <button className="btn wide2" aria-pressed={percent} onClick={() => run('percent', engine)} title={`Percentage price scale (${show('Alt+P')})`}>%</button>
    <button className="icon wide3" title={`Reset view (${show('Alt+R')})`} aria-label="Reset view" onClick={() => engine.resetView()}><Icon name="fit" /></button>
    <button className="icon wide3" title={`Save chart image (${show('Alt+S')})`} aria-label="Save chart image" onClick={() => run('snapshot', engine)}><Icon name="camera" /></button>
    <button className="icon" aria-pressed={watchOpen} title={`${watchOpen ? 'Hide' : 'Show'} watchlist (W)`} aria-label="Show watchlist" onClick={() => set({ watchOpen: !watchOpen })}><Icon name="side" /></button>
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
    <button title={`Go to a date (${show('Alt+G')})`} onClick={() => run('date', engine)}>Go to…</button>
    <span className="gap" /><Clock />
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
  const [engine, setEngine] = useState<ChartEngine | null>(null), mobile = useMobile();
  const { symbol, tf, style, log, percent, invert, indicators, alerts, theme, up, down, grid, watchWidth, watchOpen, smc, hideAll, lockAll, account, risk } = useSettings();
  // Set before children paint, so canvas and CSS always agree.
  useMemo(() => applyTheme(theme, up, down), [theme, up, down]);
  const { status, error, live, notice, tool, selected, replay, toasts, pointer, tab, focus, panel, source } = useSession();

  useEffect(() => {
    // The legend is written straight to the DOM so crosshair moves never go through React.
    const write = (l: Legend | null) => {
      const el = legend.current;
      if (!el) return;
      const digits = getSymbol(useSettings.getState().symbol).digits, put = (k: string, v: string) => { const n = el.querySelector(`[data-k="${k}"]`); if (n && n.textContent !== v) n.textContent = v; };
      if (!l) { el.querySelectorAll('[data-k]').forEach((n) => { n.textContent = ''; }); return; }
      const now = document.querySelector('[data-last]');
      if (now) now.textContent = fmt(l.last.close, digits);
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
    setEngine(e); startQuotes(); prepareNotices();
    const off = onAnyTick(watchAlerts);
    window.addEventListener('pointerdown', unlockAudio);
    return () => { off(); window.removeEventListener('pointerdown', unlockAudio); e.destroy(); setEngine(null); };
  }, []);

  useEffect(() => { engine?.retheme(grid); }, [engine, theme, up, down, grid]);
  useEffect(() => { engine?.setStyle(style); }, [engine, style]);
  useEffect(() => { engine?.setScale(log, percent, invert); }, [engine, log, percent, invert]);
  useEffect(() => { engine?.setIndicators(indicators); }, [engine, indicators]);
  useEffect(() => { void engine?.load(symbol, tf); }, [engine, symbol, tf]);
  useEffect(() => { engine?.syncLevels(); }, [engine, alerts]);
  const waiting = alerts.some((a) => !a.firedAt);
  useEffect(() => { if (waiting) prepareAudio(); }, [waiting]);
  useEffect(() => { engine?.repaint(); }, [engine, selected, tool, replay, smc, hideAll, lockAll, account, risk]);
  useEffect(() => { engine?.setPointer(pointer); }, [engine, pointer]);
  useEffect(() => { document.title = `${symbol} ${tf} · Wickwork`; }, [symbol, tf]);

  useEffect(() => {
    if (!engine) return;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, s = useSession.getState(), { draw } = engine, k = combo(e), cmd = commandFor(k), held = /^(Mod|Alt)\+/.test(k);
      const act = (f: () => void) => { e.preventDefault(); f(); };
      // The browser's own search and save-page boxes never belong here.
      if (k === 'Mod+K' || k === 'Mod+S') e.preventDefault();
      if (s.dialog || s.menu) return;
      if (k === 'Mod+K') return run('quick', engine);
      if (el.closest('input:not([type=checkbox], [type=color]), textarea') || (!held && el.closest('select, [role=separator], .fly, .pop'))) return;
      const chosen = s.selected.length > 0, replay = s.replay === 'on', bare = k.replace('Shift+', '');
      if (k === 'Mod+C') { if (chosen && !getSelection()?.toString() && draw.copy()) e.preventDefault(); return; }
      if (k === 'Mod+V') { if (s.canPaste) act(() => draw.paste()); return; }
      if (k === 'Mod+D') { if (chosen) act(() => draw.clone()); return; }
      if ((k === 'Escape' || k === 'Enter') && draw.finishPath()) return e.preventDefault();
      if (k === 'Backspace' && draw.dropPoint()) return e.preventDefault();
      if (k === 'Escape') { if (draw.cancel() && !s.tool) return; s.set({ tool: null, preset: null, pointer: 'cross', selected: [], multi: false, focus: false }); if (s.replay === 'pick') engine.exitReplay(); return; }
      if ((k === 'Delete' || k === 'Backspace') && chosen) return draw.remove(s.selected);
      if (k === 'Enter') { if (s.selected.length === 1 && (el === document.body || host.current?.contains(el))) act(() => draw.open(draw.picked()[0])); return; }
      // While replay runs, left, right and Space belong to it.
      if (replay && (k === 'Space' || k === 'Left' || k === 'Right')) return act(() => { if (!e.repeat || k !== 'Space') run(k === 'Space' ? 'play' : k === 'Left' ? 'back' : 'forward', engine); });
      if (chosen && ['Left', 'Right', 'Up', 'Down'].includes(bare) && !(replay && cmd?.section === 'Replay')) {
        const n = k === bare ? 1 : 10;
        return act(() => draw.nudge(bare === 'Left' ? -n : bare === 'Right' ? n : 0, bare === 'Up' ? -n : bare === 'Down' ? n : 0));
      }
      // Space still presses a button reached with Tab.
      if (bare === 'Space' && el.matches('button:focus-visible, a:focus-visible')) return;
      if (cmd) return act(() => { if (!e.repeat || cmd.hold) run(cmd.id, engine); });
      const t = toolFor(k);
      if (t) act(() => armTool(engine, t));
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [engine]);

  // Lifts sheets above the keyboard on phones that lay it over the page.
  useEffect(() => {
    const view = window.visualViewport;
    if (!mobile || !view) return;
    const fit = () => document.documentElement.style.setProperty('--keyboard', `${Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop))}px`);
    view.addEventListener('resize', fit); view.addEventListener('scroll', fit);
    return () => { view.removeEventListener('resize', fit); view.removeEventListener('scroll', fit); document.documentElement.style.removeProperty('--keyboard'); };
  }, [mobile]);

  const info = getSymbol(symbol);
  // Both layouts keep <main> in the same place, so the chart carries on when a window changes from one to the other.
  return <div className={`app${mobile ? ' mobile' : ''}${mobile && focus ? ' focus' : ''}${!mobile && focus ? ' wide' : ''}${watchOpen ? '' : ' watch-closed'}`} style={{ '--watch': watchOpen ? `${watchWidth}px` : '0px' } as React.CSSProperties}>
    {mobile ? <Header /> : engine ? <TopBar engine={engine} /> : <header className="top" />}
    {mobile ? <Times /> : engine ? <Toolbar engine={engine} /> : <div className="tools" />}
    <main inert={mobile && tab !== 'chart'}>
      <div className="stage">
        <div className="chart" ref={host} data-cursor="" />
        <div className="legend" ref={legend}>
          <div><strong>{info.name}</strong> <span className="muted">{tf}</span> <span className={live ? 'state live' : 'state'}>{replay !== 'off' ? 'Replay' : live ? (source === 'binance' ? 'Live' : `${sourceName(symbol, source)}, every ${everySeconds(source)} s`) : status === 'ready' ? 'Connecting…' : ''}</span></div>
          <div className="ohlc num">{[['O', 'o'], ['H', 'h'], ['L', 'l'], ['C', 'c']].map(([a, k]) => <span key={k}><em>{a}</em><span data-k={k} /></span>)}<span data-k="chg" /></div>
          {indicators.filter((i) => !i.hidden).map((i) => <button key={i.id} className="chip num" onClick={() => useSession.getState().set({ dialog: 'indicators' })}><span style={{ color: i.type === 'volume' ? C.muted : ink(i.color) }}>{INDICATORS[i.type].name} {i.params.join(' ')}</span><span data-k={i.id} /></button>)}
        </div>
        {engine && (mobile ? <><Probe engine={engine} />{focus && <FocusExit />}</> : <><DrawingBar engine={engine} />{focus && <button className="btn wide-exit" title={`Show everything again (${show('Alt+Enter')})`} onClick={() => run('maximise', engine)}>Exit full chart</button>}</>)}
        {notice && <div className="float notice" role="status">{notice}<button className="icon" aria-label="Dismiss" onClick={() => useSession.getState().set({ notice: '' })}><Icon name="close" size={14} /></button></div>}
        {status === 'loading' && <div className="cover">Loading {symbol}…</div>}
        {status === 'error' && <div className="cover solid"><p>Couldn’t load {symbol} {tf}. {error}.</p><button className="btn primary" onClick={() => void engine?.load(symbol, tf)}>Try again</button></div>}
      </div>
      {engine && !mobile && <Ranges engine={engine} />}
      {engine && (mobile ? <ReplayBar engine={engine} /> : <Replay engine={engine} />)}
      {engine && <Panel engine={engine} />}
      {engine && mobile && (selected.length ? <SelectBar engine={engine} /> : tool ? <ArmedBar engine={engine} /> : !focus && !panel && replay !== 'pick' && <Dock engine={engine} />)}
    </main>
    {mobile ? <>{engine && tab !== 'chart' && <Pages engine={engine} />}<Nav />{engine && <Sheets engine={engine} />}</> : <><Watchlist engine={engine} /><WatchHandle /></>}
    <Dialogs />
    {engine && <QuickDialogs engine={engine} />}
    {engine && <DrawingSettings engine={engine} />}
    {engine && <DrawingMenu engine={engine} />}
    <div className="toasts" aria-live="assertive">{toasts.map((t) => <div key={t.id} className="toast" onClick={() => useSession.getState().set({ toasts: useSession.getState().toasts.filter((x) => x !== t) })}><Icon name="bell" /><div><b>{t.title}</b><span>{t.body}</span></div></div>)}</div>
  </div>;
}

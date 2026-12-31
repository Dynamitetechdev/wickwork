'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { adopt, loadCatalog, type Catalog } from '@/lib/feed';
import { useMobile } from '@/lib/mobile';
import { INDICATORS, type IndicatorType } from '@/lib/indicators';
import { SMC_DEFAULT, SMC_PARTS, type SmcOptions } from '@/lib/smc';
import { makeIndicator, useSession, useSettings } from '@/lib/store';
import { SYMBOLS, getSymbol, label, searchCrypto } from '@/lib/symbols';
import { DRAW_COLORS, THEMES, ink } from '@/lib/theme';
import Icon from './Icon';

const close = () => useSession.getState().set({ dialog: null });

export function Shell({ title, children, className, style }: { title: string; children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDialogElement>(null), mobile = useMobile();
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    // React's own autoFocus runs while the dialog is still closed, when nothing in it can take focus.
    const field = el.querySelector<HTMLInputElement>('[data-focus]');
    field?.focus(); field?.select();
  }, []);
  /** On a phone every dialog is a sheet, and pulling its header down closes it. */
  const pull = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('button')) return;
    const el = ref.current!, head = e.currentTarget, y0 = e.clientY, t0 = e.timeStamp;
    let dy = 0;
    head.setPointerCapture(e.pointerId); el.style.transition = 'none';
    const move = (m: PointerEvent) => { dy = Math.max(0, m.clientY - y0); el.style.transform = `translateY(${dy}px)`; };
    const end = (m: PointerEvent) => {
      head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', end); head.removeEventListener('pointercancel', end);
      if (m.type === 'pointerup' && (dy > 110 || (dy > 30 && dy / (m.timeStamp - t0) > 0.6))) return close();
      el.style.transition = ''; el.style.transform = '';
    };
    head.addEventListener('pointermove', move); head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
  };
  /** Lets a dialog be moved off whatever it covers. */
  const drag = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('button')) return;
    const el = ref.current!, head = e.currentTarget, box = el.getBoundingClientRect(), dx = e.clientX - box.left, dy = e.clientY - box.top;
    head.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => { el.style.margin = '0'; el.style.left = `${Math.max(0, Math.min(window.innerWidth - box.width, m.clientX - dx))}px`; el.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, m.clientY - dy))}px`; };
    const end = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', end); head.removeEventListener('pointercancel', end); };
    head.addEventListener('pointermove', move); head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
  };
  return (
    <dialog ref={ref} className={className} style={style} onClose={close} onClick={(e) => { if (e.target === ref.current) close(); }} aria-label={title}>
      <div className="dialog"><header onPointerDown={mobile ? pull : className ? drag : undefined}><h2>{title}</h2><button className="icon" aria-label="Close" onClick={close}><Icon name="close" /></button></header>{children}</div>
    </dialog>
  );
}

const KINDS = [['all', 'All'], ['perp', 'Crypto perpetuals'], ['spot', 'Crypto spot'], ['market', 'Forex, metals, indices']] as const;
function SymbolDialog() {
  // On a phone the keyboard would cover most of the list, so it waits for a tap.
  const mobile = useMobile();
  const [q, setQ] = useState(''), [at, setAt] = useState(0), [kind, setKind] = useState<(typeof KINDS)[number][0]>('all'), [coins, setCoins] = useState<Catalog | 'wait' | 'failed'>('wait'), rows = useRef<HTMLUListElement>(null);
  const watchlist = useSettings((s) => s.watchlist), set = useSettings((s) => s.set), typed = q.trim();
  const load = () => { setCoins('wait'); loadCatalog().then(setCoins, () => setCoins('failed')); };
  useEffect(load, []);
  useEffect(() => { rows.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const known = typeof coins === 'object' ? coins : null;
  const hits = useMemo(() => {
    const fits = (id: string) => kind === 'all' || (id.includes(':') ? kind === 'perp' : getSymbol(id).group === 'Crypto' ? kind === 'spot' : kind === 'market');
    const own = SYMBOLS.filter((s) => typed.toLowerCase().split(/\s+/).every((w) => `${s.id} ${s.name} ${s.group}${s.source === 'binance' ? ' binance spot' : ''}`.toLowerCase().includes(w))).map((s) => s.id);
    const all = (known?.ids ?? []).filter(fits), found = typed ? searchCrypto(all, typed) : kind === 'perp' || kind === 'spot' ? all.slice(0, 60) : [];
    return [...new Set([...own.filter(fits), ...found])];
  }, [typed, kind, known]);
  const open = (id: string) => { adopt(id); set({ symbol: id }); close(); };
  return (
    <Shell title="Symbols" className="symbols">
      <input className="search" data-focus={mobile ? undefined : true} placeholder="Search a coin, pair or exchange, such as hype bybit" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
          if (e.key === 'Enter' && hits[at]) open(hits[at]);
        }} />
      <div className="seg kinds" role="group" aria-label="Kind">{KINDS.map(([k, name]) => <button key={k} aria-pressed={kind === k} onClick={() => { setKind(k); setAt(0); }}>{name}</button>)}</div>
      <p className="rule" role="status">{coins === 'wait' ? 'Loading crypto pairs…' : coins === 'failed' ? <>Couldn’t load the crypto list. <button className="link" onClick={load}>Try again</button></> : <>{known!.ids.length.toLocaleString()} crypto pairs to search.{known!.missing.length > 0 && ` ${known!.missing.join(' and ')} ${known!.missing.length > 1 ? 'are' : 'is'} not answering right now.`}</>}</p>
      <ul className="picks" ref={rows}>
        {hits.map((id, i) => {
          const on = watchlist.includes(id);
          return <li key={id} className={i === at ? 'at' : ''}>
            <button className="pick" onClick={() => open(id)}><b>{label(id)}</b><span>{getSymbol(id).name}</span></button>
            <button className="btn small" onClick={() => { adopt(id); set({ watchlist: on ? watchlist.filter((x) => x !== id) : [...watchlist, id] }); }}>{on ? 'Remove' : 'Add to list'}</button>
          </li>;
        })}
        {!hits.length && coins !== 'wait' && <li className="empty">No symbol matches “{typed}”.</li>}
      </ul>
    </Shell>
  );
}

export function NumberField({ label, value, onChange, min = 0, step = 1, max = 1e6 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => { const n = Number(text); if (text !== '' && Number.isFinite(n)) { const v = Math.max(min, Math.min(max, step === 1 ? Math.round(n) : n)); onChange(v); setText(String(v)); } else setText(String(value)); };
  return <label className="field"><span>{label}</span><input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} /></label>;
}

function IndicatorDialog() {
  const list = useSettings((s) => s.indicators), set = useSettings((s) => s.set);
  return (
    <Shell title="Indicators">
      <h3>On the chart</h3>
      <ul className="inds">
        {list.map((x) => {
          const patch = (p: Partial<typeof x>) => set({ indicators: list.map((y) => (y.id === x.id ? { ...y, ...p } : y)) }), info = INDICATORS[x.type];
          return <li key={x.id}>
            <b>{info.name}</b>
            <div className="ind-params">{info.params.map((p, i) => <NumberField key={p.label} label={p.label} value={x.params[i]} min={x.type === 'bb' && i === 1 ? 0.1 : 1} max={1000} step={x.type === 'bb' && i === 1 ? 0.1 : 1} onChange={(n) => patch({ params: x.params.map((v, k) => (k === i ? n : v)) })} />)}</div>
            {x.type !== 'volume' && <button className="swatch" style={{ background: ink(x.color) }} aria-label="Next colour" title="Next colour" onClick={() => patch({ color: DRAW_COLORS[(DRAW_COLORS.indexOf(x.color) + 1) % DRAW_COLORS.length] })} />}
            <button className="btn small" onClick={() => patch({ hidden: !x.hidden })}>{x.hidden ? 'Show' : 'Hide'}</button>
            <button className="icon" aria-label={`Remove ${info.name}`} onClick={() => set({ indicators: list.filter((y) => y.id !== x.id) })}><Icon name="trash" /></button>
          </li>;
        })}
        {!list.length && <li className="empty">No indicators yet. Add one below.</li>}
      </ul>
      <h3>Add</h3>
      <ul className="picks">
        {(Object.keys(INDICATORS) as IndicatorType[]).map((t) => <li key={t}>
          <button className="pick" onClick={() => set({ indicators: [...useSettings.getState().indicators, makeIndicator(t)] })}><b>{INDICATORS[t].name}</b><span>{INDICATORS[t].about}</span><Icon name="plus" size={15} /></button>
        </li>)}
      </ul>
    </Shell>
  );
}

function SettingsDialog() {
  const { theme, up, down, grid, countdown, set } = useSettings();
  return (
    <Shell title="Settings">
      <div className="setting"><span>Theme</span><div className="seg">
        {(['light', 'dark'] as const).map((t) => <button key={t} aria-pressed={theme === t} onClick={() => set({ theme: t })}>{t === 'light' ? 'White' : 'Dark'}</button>)}
      </div></div>
      <label className="setting"><span>Bullish candles</span><input type="color" value={up || THEMES[theme].up} onChange={(e) => set({ up: e.target.value })} /></label>
      <label className="setting"><span>Bearish candles</span><input type="color" value={down || THEMES[theme].down} onChange={(e) => set({ down: e.target.value })} /></label>
      <label className="setting"><span>Grid lines</span><input type="checkbox" checked={grid} onChange={(e) => set({ grid: e.target.checked })} /></label>
      <label className="setting"><span>Countdown to candle close<small>Time left, beside the price</small></span><input type="checkbox" checked={countdown} onChange={(e) => set({ countdown: e.target.checked })} /></label>
      <div className="setting"><span>Phone and computer<small>Same drawings on both, private to you</small></span><button className="btn" onClick={() => useSession.getState().set({ dialog: 'link' })}>Sync my devices</button></div>
      <div className="setting"><span className="muted">Saved in this browser</span><button className="btn" onClick={() => set({ theme: 'light', up: '', down: '', grid: true, countdown: true })}>Reset to defaults</button></div>
    </Shell>
  );
}

function SmcDialog() {
  const { smc, set } = useSettings(), put = (p: Partial<SmcOptions>) => set({ smc: { ...smc, ...p } });
  return (
    <Shell title="Smart money">
      <label className="setting"><b>Mark the chart automatically</b><input type="checkbox" checked={smc.on} onChange={(e) => put({ on: e.target.checked })} /></label>
      {SMC_PARTS.map(([id, name, about]) => <label key={id} className="setting"><span>{name}<small>{about}</small></span>
        <input type="checkbox" disabled={!smc.on} checked={smc.show[id]} onChange={(e) => put({ show: { ...smc.show, [id]: e.target.checked } })} /></label>)}
      <h3>Rules</h3>
      <div className="setting"><span>A level breaks when</span><div className="seg">{(['close', 'wick'] as const).map((b) => <button key={b} aria-pressed={smc.by === b} onClick={() => put({ by: b })}>{b === 'close' ? 'A candle closes past it' : 'A wick passes it'}</button>)}</div></div>
      <div className="rules"><NumberField label="Candles either side of a swing" value={smc.length} min={1} max={50} onChange={(length) => put({ length })} />
        <NumberField label="Equal highs/lows within (× ATR)" value={smc.tolerance} min={0} max={2} step={0.01} onChange={(tolerance) => put({ tolerance })} /></div>
      <p className="rule">Only closed candles are read. A swing is confirmed after the candles to its right have closed, so markings appear that much later. In replay, nothing uses candles you have not reached.</p>
      <div className="setting"><span /><button className="btn" onClick={() => set({ smc: { ...SMC_DEFAULT, on: smc.on } })}>Reset to defaults</button></div>
    </Shell>
  );
}

export default function Dialogs() {
  const d = useSession((s) => s.dialog);
  return d === 'symbol' ? <SymbolDialog /> : d === 'indicators' ? <IndicatorDialog /> : d === 'settings' ? <SettingsDialog /> : d === 'smc' ? <SmcDialog /> : null;
}

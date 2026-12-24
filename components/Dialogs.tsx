'use client';
import { useEffect, useRef, useState } from 'react';
import { INDICATORS, type IndicatorType } from '@/lib/indicators';
import { makeIndicator, useSession, useSettings } from '@/lib/store';
import { SYMBOLS } from '@/lib/symbols';
import { DRAW_COLORS, THEMES, ink } from '@/lib/theme';
import Icon from './Icon';

const close = () => useSession.getState().set({ dialog: null });

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={close} onClick={(e) => { if (e.target === ref.current) close(); }} aria-label={title}>
      <div className="dialog"><header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={close}><Icon name="close" /></button></header>{children}</div>
    </dialog>
  );
}

function SymbolDialog() {
  const [q, setQ] = useState(''), [at, setAt] = useState(0);
  const watchlist = useSettings((s) => s.watchlist), set = useSettings((s) => s.set);
  const hits = SYMBOLS.filter((s) => `${s.id} ${s.name} ${s.group}`.toLowerCase().includes(q.trim().toLowerCase()));
  const open = (id: string) => { set({ symbol: id }); close(); };
  return (
    <Shell title="Symbols">
      <input className="search" autoFocus placeholder="Search by ticker or name" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
          if (e.key === 'Enter' && hits[at]) open(hits[at].id);
        }} />
      <ul className="picks">
        {hits.map((s, i) => {
          const on = watchlist.includes(s.id);
          return <li key={s.id} className={i === at ? 'at' : ''}>
            <button className="pick" onClick={() => open(s.id)}><b>{s.id}</b><span>{s.name}</span></button>
            <button className="btn small" onClick={() => set({ watchlist: on ? watchlist.filter((x) => x !== s.id) : [...watchlist, s.id] })}>{on ? 'Remove' : 'Add to list'}</button>
          </li>;
        })}
        {!hits.length && <li className="empty">No symbol matches “{q}”.</li>}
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
  const { theme, up, down, grid, set } = useSettings();
  return (
    <Shell title="Settings">
      <div className="setting"><span>Theme</span><div className="seg">
        {(['light', 'dark'] as const).map((t) => <button key={t} aria-pressed={theme === t} onClick={() => set({ theme: t })}>{t === 'light' ? 'White' : 'Dark'}</button>)}
      </div></div>
      <label className="setting"><span>Bullish candles</span><input type="color" value={up || THEMES[theme].up} onChange={(e) => set({ up: e.target.value })} /></label>
      <label className="setting"><span>Bearish candles</span><input type="color" value={down || THEMES[theme].down} onChange={(e) => set({ down: e.target.value })} /></label>
      <label className="setting"><span>Grid lines</span><input type="checkbox" checked={grid} onChange={(e) => set({ grid: e.target.checked })} /></label>
      <div className="setting"><span className="muted">Saved in this browser</span><button className="btn" onClick={() => set({ theme: 'light', up: '', down: '', grid: true })}>Reset to defaults</button></div>
    </Shell>
  );
}

export default function Dialogs() {
  const d = useSession((s) => s.dialog);
  return d === 'symbol' ? <SymbolDialog /> : d === 'indicators' ? <IndicatorDialog /> : d === 'settings' ? <SettingsDialog /> : null;
}

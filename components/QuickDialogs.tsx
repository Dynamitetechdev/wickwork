'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { INDICATORS, type IndicatorType } from '@/lib/indicators';
import { COMMANDS, HELD, rank, show, toolKeys } from '@/lib/keys';
import { makeIndicator, useSession, useSettings } from '@/lib/store';
import { adopt, loadCatalog } from '@/lib/feed';
import { SYMBOLS, getSymbol, label, searchCrypto } from '@/lib/symbols';
import { PRESETS, TOOLS, TOOL_IDS } from '@/lib/tools';
import { TIMEFRAMES, type Layout } from '@/lib/types';
import { Shell } from './Dialogs';
import Icon from './Icon';
import { run } from './commands';
import { armTool } from './Toolbar';

type Props = { engine: ChartEngine };
const close = () => useSession.getState().set({ dialog: null });
type Item = { id: string; name: string; kind: string; keys?: string; act: () => void };

function everything(engine: ChartEngine): Item[] {
  const set = useSettings.getState().set;
  return [
    ...TOOL_IDS.map((t): Item => ({ id: `t-${t}`, name: TOOLS[t].name, kind: 'Drawing', keys: toolKeys(t), act: () => armTool(engine, t) })),
    ...COMMANDS.filter((c) => !c.quiet).map((c): Item => ({ id: `c-${c.id}`, name: c.name, kind: c.section === 'Drawings' ? 'Drawing' : c.section, keys: c.keys[0] && show(c.keys[0]), act: () => run(c.id, engine) })),
    ...(Object.keys(INDICATORS) as IndicatorType[]).map((t): Item => ({ id: `i-${t}`, name: `${INDICATORS[t].name} (${INDICATORS[t].about})`, kind: 'Indicator', act: () => set({ indicators: [...useSettings.getState().indicators, makeIndicator(t)] }) })),
    ...SYMBOLS.map((s): Item => ({ id: `s-${s.id}`, name: `${s.id} ${s.name}`, kind: 'Symbol', act: () => set({ symbol: s.id }) })),
    ...PRESETS.map((p): Item => ({ id: `p-${p.id}`, name: p.name, kind: 'Smart money', act: () => armTool(engine, p.tool, p.id) })),
    ...TIMEFRAMES.map((t): Item => ({ id: `f-${t}`, name: `${t} timeframe`, kind: 'Timeframe', act: () => set({ tf: t }) })),
  ];
}
function Quick({ engine }: Props) {
  const [q, setQ] = useState(''), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null), all = useMemo(() => everything(engine), [engine]), [coins, setCoins] = useState<string[]>([]);
  useEffect(() => { loadCatalog().then((c) => setCoins(c.ids), () => { /* everything else still works */ }); }, []);
  // With nothing typed it lists what has a shortcut, which is also a way to learn them.
  const pairs = useMemo(() => (q.trim() ? searchCrypto(coins.filter((id) => !SYMBOLS.some((s) => s.id === id)), q, 12) : []), [coins, q]);
  const hits = q.trim() ? [...rank(all, (x) => x.name, q), ...pairs.map((id): Item => ({ id: `s-${id}`, name: `${label(id)} ${getSymbol(id).name}`, kind: 'Symbol', act: () => { adopt(id); useSettings.getState().set({ symbol: id }); } }))] : all.filter((x) => x.keys);
  const pick = (x: Item) => { close(); x.act(); };
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);
  return <Shell title="Quick search">
    <input className="search" data-focus aria-label="Search" placeholder="Search tools, indicators, symbols and commands" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)); }
        if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
        if (e.key === 'Enter' && hits[at]) { e.preventDefault(); pick(hits[at]); }
      }} />
    <ul className="picks found" ref={list}>
      {hits.map((x, i) => <li key={x.id} className={i === at ? 'at' : ''}><button className="pick" tabIndex={-1} onClick={() => pick(x)}><b>{x.name}</b><span>{x.kind}</span>{x.keys && <kbd>{x.keys}</kbd>}</button></li>)}
      {!hits.length && <li className="empty">Nothing matches “{q}”.</li>}
    </ul>
  </Shell>;
}

function GoTo({ engine }: Props) {
  const [day, setDay] = useState(''), [time, setTime] = useState('00:00');
  return <Shell title="Go to date">
    <form className="goto" onSubmit={(e) => { e.preventDefault(); const t = Date.parse(`${day}T${time || '00:00'}Z`) / 1000; if (Number.isFinite(t)) { close(); void engine.goToDate(t); } }}>
      <input type="date" data-focus required aria-label="Date" max={new Date().toISOString().slice(0, 10)} value={day} onChange={(e) => setDay(e.target.value)} />
      <input type="time" aria-label="Time, UTC" value={time} onChange={(e) => setTime(e.target.value)} /><span className="muted">UTC</span>
      <button className="btn primary">Go</button>
    </form>
  </Shell>;
}

function Save() {
  const { layouts, layout, set } = useSettings(), [name, setName] = useState(layout || 'My layout'), old = layouts.some((l) => l.name === name.trim());
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const { symbol, tf, style, log, percent, invert, indicators, smc } = useSettings.getState(), now: Layout = { name: name.trim(), symbol, tf, style, log, percent, invert, indicators, smc };
    if (!now.name) return;
    set({ layouts: old ? layouts.map((l) => (l.name === now.name ? now : l)) : [...layouts, now], layout: now.name }); close();
    useSession.getState().toast('Layout saved', now.name);
  };
  return <Shell title="Save chart layout">
    <p className="muted">Keeps the symbol, timeframe, chart type, scale and indicators. Drawings are always saved with their symbol.</p>
    <form className="goto" onSubmit={save}><input data-focus aria-label="Layout name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary" disabled={!name.trim()}>{old ? 'Replace' : 'Save'}</button></form>
  </Shell>;
}
function Layouts() {
  const { layouts, layout, set } = useSettings();
  const open = ({ name, ...rest }: Layout) => { set({ ...rest, layout: name }); close(); };
  return <Shell title="Chart layouts">
    <ul className="picks">
      {layouts.map((l) => <li key={l.name} className={l.name === layout ? 'at' : ''}><button className="pick" onClick={() => open(l)}><b>{l.name}</b><span>{l.symbol} {l.tf}</span></button>
        <button className="icon" aria-label={`Delete layout ${l.name}`} onClick={() => set({ layouts: layouts.filter((x) => x !== l), ...(l.name === layout && { layout: '' }) })}><Icon name="trash" size={15} /></button></li>)}
      {!layouts.length && <li className="empty">No saved layouts yet.</li>}
    </ul>
    <button className="btn" onClick={() => useSession.getState().set({ dialog: 'save' })}>Save this chart as a layout…</button>
  </Shell>;
}

function Shortcuts() {
  const rows: [string, [string, string][]][] = [
    ['Drawing tools', TOOL_IDS.filter((t) => TOOLS[t].combo || TOOLS[t].key).map((t) => [TOOLS[t].name, [TOOLS[t].combo && show(TOOLS[t].combo), TOOLS[t].key?.toUpperCase()].filter(Boolean).join('  or  ')])],
    ['While drawing or editing', [...HELD.map(([a, how]): [string, string] => [a, how.replace('Mod', show('Mod'))]),
      ['Copy, paste, clone', ['C', 'V', 'D'].map((k) => show(`Mod+${k}`)).join('  ')], ['Move the selected drawing', '← → ↑ ↓, with Shift for ten times as far'], ['Remove the selected drawing', '⌫']]],
    ...[...new Set(COMMANDS.map((c) => c.section))].map((s): [string, [string, string][]] => [s, COMMANDS.filter((c) => c.section === s && c.keys.length).map((c) => [c.name, c.keys.map((k) => show(k)).join('  or  ')])]),
  ];
  return <Shell title="Keyboard shortcuts">{rows.map(([name, list]) => <section key={name} className="keys"><h3>{name}</h3>{list.map(([a, k]) => <div key={a}><span>{a}</span><kbd>{k}</kbd></div>)}</section>)}</Shell>;
}

export default function QuickDialogs({ engine }: Props) {
  const d = useSession((s) => s.dialog);
  return d === 'quick' ? <Quick engine={engine} /> : d === 'date' ? <GoTo engine={engine} /> : d === 'save' ? <Save /> : d === 'layouts' ? <Layouts /> : d === 'shortcuts' ? <Shortcuts /> : null;
}

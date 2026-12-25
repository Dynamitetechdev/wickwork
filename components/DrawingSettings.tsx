'use client';
import { useState } from 'react';
import { LABEL_SIZE } from '@/lib/drawings';
import type { ChartEngine } from '@/lib/engine';
import { useSession, useSettings } from '@/lib/store';
import { canLabel } from '@/lib/styles';
import { getSymbol } from '@/lib/symbols';
import { ink } from '@/lib/theme';
import { TOOLS, levelsOf } from '@/lib/tools';
import { TIMEFRAMES, type Drawing, type Level } from '@/lib/types';
import { NumberField, Shell } from './Dialogs';
import Icon from './Icon';
import { Check, LineOptions, Seg, Swatches, type Edit } from './bits';

const isTrade = (d: Drawing) => d.tool === 'long' || d.tool === 'short';

function StyleTab({ d, edit }: { d: Drawing; edit: Edit }) {
  const { account, risk, set } = useSettings(), info = TOOLS[d.tool], words = info.label === 'own', two = info.label === 'line' && d.pts.length > 1;
  const filled = info.group === 'channels' || (info.group === 'shapes' && (info.area || d.closed)), lined = info.family && !words;
  return <>
    {isTrade(d) && <div className="point"><NumberField label="Account ($)" value={account} min={1} max={1e10} step={0.01} onChange={(v) => set({ account: v })} /><NumberField label="Risk per trade (%)" value={risk} min={0.01} max={100} step={0.01} onChange={(v) => set({ risk: v })} /></div>}
    {info.family && <Swatches d={d} edit={edit} />}
    {lined && <LineOptions d={d} edit={edit} />}
    {lined && <label className="opt"><span>{info.area ? 'Border opacity' : 'Line opacity'}</span><input type="range" min={0.1} max={1} step={0.05} value={d.opacity ?? 1} onChange={(e) => edit({ opacity: +e.target.value }, 'opacity')} /></label>}
    {filled && <>
      <label className="opt"><span>Background colour</span><input type="color" value={ink(d.fillColor ?? d.color)} onChange={(e) => edit({ fillColor: e.target.value }, 'fillColor')} /></label>
      <label className="opt"><span>Background opacity</span><input type="range" min={0} max={0.6} step={0.01} value={d.fill ?? 0.13} onChange={(e) => edit({ fill: +e.target.value }, 'fill')} /></label></>}
    {info.extend === 'both' && <Check label="Extend left" on={d.extendLeft} set={(extendLeft) => edit({ extendLeft })} />}
    {info.extend && <Check label="Extend right" on={d.extend} set={(extend) => edit({ extend })} />}
    {d.tool === 'rect' && <><Check label="Line at 50%" on={d.mid} set={(mid) => edit({ mid })} /><Check label="Show how much is filled" on={d.track} set={(track) => edit({ track })} /></>}
    {two && <><Check label="Show price labels" on={d.prices} set={(prices) => edit({ prices })} />{d.tool !== 'info' && <Check label="Show distance label" on={d.stats} set={(stats) => edit({ stats })} />}</>}
    {(d.tool === 'hline' || info.levels) && <Check label={info.levels ? 'Show level labels' : 'Show price label'} on={!d.plain} set={(on) => edit({ plain: !on || undefined })} />}
    {(words || canLabel(d.tool)) && <label className="opt"><span>Text</span><input value={d.text ?? ''} placeholder="No text" onChange={(e) => edit({ text: e.target.value }, 'text')} /></label>}
    {(words || canLabel(d.tool)) && <div className="opt"><span>Text size</span><Seg label="Text size" value={d.size ?? (words ? 14 : LABEL_SIZE)} onPick={(size) => edit({ size })} options={[[11, 'S', 'Small'], [words ? 14 : LABEL_SIZE, 'M', 'Medium'], [18, 'L', 'Large'], [26, 'XL', 'Extra large']]} /></div>}
    {canLabel(d.tool) && <><div className="opt"><span>Text alignment</span><Seg label="Text alignment" value={d.align ?? 'middle'} onPick={(align) => edit({ align })} options={[['start', 'Start'], ['middle', 'Middle'], ['end', 'End']]} /></div>
      <div className="opt"><span>Text position</span><Seg label="Text position" value={d.side ?? (info.label === 'box' ? 'on' : 'above')} onPick={(side) => edit({ side })} options={[['above', 'Above'], ['on', info.label === 'box' ? 'Inside' : 'On line'], ['below', 'Below']]} /></div></>}
    {d.tool === 'text' && <Check label="Background" on={d.boxed} set={(boxed) => edit({ boxed })} />}
    {info.levels && <Levels d={d} edit={edit} />}
    {!info.family && !isTrade(d) && <p className="empty">This one takes its colours from the chart. Its position is under Coordinates.</p>}
  </>;
}
function Levels({ d, edit }: { d: Drawing; edit: Edit }) {
  const list = levelsOf(d), put = (levels: Level[] | undefined, run?: string) => edit({ levels }, run), patch = (i: number, p: Partial<Level>, run?: string) => put(list.map((l, k) => (k === i ? { ...l, ...p } : l)), run);
  return <section><h3>Levels</h3>
    {list.map((l, i) => <div key={i} className="level">
      <input type="checkbox" aria-label={`Show level ${l.v}`} checked={!l.off} onChange={(e) => patch(i, { off: !e.target.checked || undefined })} />
      <NumberField label={`Level ${i + 1}`} value={l.v} min={-20} max={1000} step={0.001} onChange={(v) => { if (v !== l.v) patch(i, { v }); }} />
      <input type="color" aria-label={`Colour of level ${l.v}`} value={ink(l.color ?? d.color)} onChange={(e) => patch(i, { color: e.target.value }, `level ${i}`)} />
      <button className="icon" aria-label={`Remove level ${l.v}`} onClick={() => put(list.filter((_, k) => k !== i))}><Icon name="close" size={13} /></button>
    </div>)}
    <div className="opt"><button className="btn small" onClick={() => put([...list, { v: +((list.at(-1)?.v ?? 0) + 0.5).toFixed(3) }])}>Add level</button><button className="btn small" onClick={() => put(undefined)}>Reset levels</button></div>
  </section>;
}
function CoordinatesTab({ d, engine }: { d: Drawing; engine: ChartEngine }) {
  const digits = getSymbol(useSettings((s) => s.symbol)).digits, trade = isTrade(d), round = (p: number) => +p.toFixed(digits);
  const names = trade ? ['Entry', 'Take profit', 'Stop loss'] : d.pts.map((_, i) => (d.pts.length > 1 ? `Point ${i + 1}` : ''));
  if (d.tool === 'brush') return <p className="empty">A brush stroke has too many points to list. Drag it to move it.</p>;
  return <>{d.pts.map((p, i) => <div key={i} className="point">
    {d.tool !== 'vline' && <NumberField label={trade ? names[i] : `${names[i]} price`.trim()} value={round(p.p)} step={0} max={1e12} onChange={(v) => { if (v !== round(p.p)) engine.draw.setPoint(d.id, i, { ...p, p: v }); }} />}
    {d.tool !== 'hline' && !(trade && i === 2) && <label className="field"><span>{trade ? ['Start', 'End'][i] : `${names[i]} time`.trim()} (UTC)</span>
      <input type="datetime-local" value={new Date(p.t * 1000).toISOString().slice(0, 16)} onChange={(e) => { const t = Date.parse(`${e.target.value}Z`) / 1000; if (t) engine.draw.setPoint(d.id, i, { ...p, t }); }} /></label>}
  </div>)}</>;
}
function VisibilityTab({ d, edit }: { d: Drawing; edit: Edit }) {
  const tf = useSettings((s) => s.tf), at = TIMEFRAMES.indexOf(tf), on = d.tfs ?? [...TIMEFRAMES];
  const put = (list: readonly (typeof TIMEFRAMES)[number][]) => edit({ tfs: list.length === TIMEFRAMES.length ? undefined : TIMEFRAMES.filter((t) => list.includes(t)) });
  return <>
    <label className="opt"><span>Name in the object list</span><input value={d.name ?? ''} maxLength={60} placeholder={TOOLS[d.tool].name} onChange={(e) => edit({ name: e.target.value || undefined }, 'name')} /></label>
    <div className="tfs"><button className="btn small" aria-pressed={!d.tfs} onClick={() => put(TIMEFRAMES)}>All timeframes</button><button className="btn small" onClick={() => put([tf])}>Only {tf}</button>
      <button className="btn small" onClick={() => put(TIMEFRAMES.slice(at))}>{tf} and higher</button><button className="btn small" onClick={() => put(TIMEFRAMES.slice(0, at + 1))}>{tf} and lower</button></div>
    <div className="days">{TIMEFRAMES.map((t) => <label key={t}><input type="checkbox" checked={on.includes(t)} disabled={on.length === 1 && on[0] === t} onChange={(e) => put(e.target.checked ? [...on, t] : on.filter((x) => x !== t))} />{t}</label>)}</div>
    {!on.includes(tf) && <p className="rule">Hidden on {tf}, the timeframe you are on. You can still find it under Objects.</p>}
  </>;
}

const TABS = [['style', 'Style'], ['coordinates', 'Coordinates'], ['visibility', 'Visibility']] as const;
function Properties({ d, engine }: { d: Drawing; engine: ChartEngine }) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('style'), [before] = useState(d), [right] = useState(() => engine.draw.isLeft(d));
  const edit: Edit = (p, run) => engine.draw.edit([d.id], p, run), done = () => useSession.getState().set({ dialog: null });
  return <Shell title={d.name || TOOLS[d.tool].name} className={right ? 'drawing right' : 'drawing'}>
    <div className="tabs" role="tablist">{TABS.map(([k, name]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{name}</button>)}</div>
    <div role="tabpanel">{tab === 'style' ? <StyleTab d={d} edit={edit} /> : tab === 'coordinates' ? <CoordinatesTab d={d} engine={engine} /> : <VisibilityTab d={d} edit={edit} />}</div>
    <footer><button className="btn" onClick={() => { if (d !== before) engine.draw.change([d.id], () => before); done(); }}>Cancel</button><button className="btn primary" onClick={done}>OK</button></footer>
  </Shell>;
}
export default function DrawingSettings({ engine }: { engine: ChartEngine }) {
  const open = useSession((s) => s.dialog === 'drawing'), id = useSession((s) => s.selected[0]), d = useSettings((s) => s.drawings[s.symbol]?.find((x) => x.id === id));
  return open && d ? <Properties key={d.id} d={d} engine={engine} /> : null;
}

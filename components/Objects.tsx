'use client';
import { useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { INDICATORS } from '@/lib/indicators';
import { useSession, useSettings } from '@/lib/store';
import { useMobile } from '@/lib/mobile';
import { ink } from '@/lib/theme';
import { nameOf } from '@/lib/tools';
import type { Drawing } from '@/lib/types';
import Icon from './Icon';

function Name({ value, icon, color, onOpen, onSave }: { value: string; icon?: string; color?: string; onOpen: (e: React.MouseEvent) => void; onSave: (v: string) => void }) {
  const [edit, setEdit] = useState(false);
  if (edit) return <input autoFocus aria-label="Name" defaultValue={value} maxLength={60} onFocus={(e) => e.target.select()} onBlur={(e) => { setEdit(false); if (e.target.value.trim() !== value) onSave(e.target.value.trim()); }}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = value; e.currentTarget.blur(); } }} />;
  return <button className="obj-name" title="Click to find it on the chart, double-click to rename" onClick={onOpen} onDoubleClick={() => setEdit(true)} onKeyDown={(e) => { if (e.key === 'F2') setEdit(true); }}>{icon && <span style={{ display: 'contents', color }}><Icon name={icon} size={16} /></span>}<span>{value}</span></button>;
}

/** Everything on the chart. The top of the list is the top layer. */
export default function Objects({ engine }: { engine: ChartEngine }) {
  const drawings = useSettings((s) => s.drawings[s.symbol]) ?? [], indicators = useSettings((s) => s.indicators), set = useSettings((s) => s.set), selected = useSession((s) => s.selected), mobile = useMobile(), { draw } = engine;
  // A sheet covers the menu and the chart, so it closes first.
  const leave = () => { if (mobile) useSession.getState().set({ dialog: null }); };
  const list = [...drawings].reverse(), groups = [...new Set(list.flatMap((d) => d.group ?? []))];
  const tools = (ids: string[], hidden: boolean, locked: boolean, name: string) => <>
    <button className={hidden ? 'icon stay' : 'icon'} aria-pressed={hidden} title={hidden ? 'Show' : 'Hide'} aria-label={`${hidden ? 'Show' : 'Hide'} ${name}`} onClick={() => draw.hide(ids, !hidden)}><Icon name={hidden ? 'hide' : 'eye'} size={15} /></button>
    <button className={locked ? 'icon stay' : 'icon'} aria-pressed={locked} title={locked ? 'Unlock' : 'Lock'} aria-label={`${locked ? 'Unlock' : 'Lock'} ${name}`} onClick={() => draw.edit(ids, { locked: !locked || undefined })}><Icon name={locked ? 'lock' : 'unlock'} size={15} /></button>
    <button className="icon" title="Remove" aria-label={`Remove ${name}`} onClick={() => draw.remove(ids)}><Icon name="trash" size={15} /></button>
  </>;
  const row = (d: Drawing) => <li key={d.id} className={`obj${selected.includes(d.id) ? ' on' : ''}${d.hidden ? ' off' : ''}${d.group ? ' in' : ''}`} onContextMenu={(e) => { e.preventDefault(); draw.openMenu(d, e.clientX, e.clientY); }}>
    <Name value={nameOf(d)} icon={d.tool} color={ink(d.color)} onSave={(v) => draw.edit([d.id], { name: v || undefined })}
      onOpen={(e) => { if (e.shiftKey) draw.select(selected.includes(d.id) ? selected.filter((x) => x !== d.id) : [...selected, d.id]); else { leave(); draw.locate(d); } }} />
    {tools([d.id], !!d.hidden, !!d.locked, nameOf(d))}
    {mobile && <button className="icon" aria-label={`More for ${nameOf(d)}`} onClick={(e) => { leave(); draw.openMenu(d, e.clientX, e.clientY); }}><Icon name="dots" size={15} /></button>}
  </li>;
  return <div className="objects">
    <h3>Drawings{drawings.length > 0 && ` (${drawings.length})`}</h3>
    <ul>
      {groups.map((g) => { const mine = list.filter((d) => d.group === g), ids = mine.map((d) => d.id); return <li key={g}>
        <div className="obj head"><Name value={g} icon="group" onSave={(v) => draw.renameGroup(g, v)} onOpen={() => draw.select(ids)} />{tools(ids, mine.every((d) => d.hidden), mine.every((d) => d.locked), g)}</div>
        <ul>{mine.map(row)}</ul></li>; })}
      {list.filter((d) => !d.group).map(row)}
    </ul>
    {!drawings.length && <p className="empty">Nothing drawn on this symbol yet. {mobile ? 'Tap Draw to start.' : 'Pick a tool on the left to start.'}</p>}
    <h3>Indicators</h3>
    <ul>{indicators.map((x) => { const name = [INDICATORS[x.type].name, ...x.params].join(' '); return <li key={x.id} className={x.hidden ? 'obj off' : 'obj'}>
      <button className="obj-name" title="Edit indicators" onClick={() => useSession.getState().set({ dialog: 'indicators' })}><span className="dot" style={{ background: ink(x.color) }} /><span>{name}</span></button>
      <button className={x.hidden ? 'icon stay' : 'icon'} aria-pressed={!!x.hidden} title={x.hidden ? 'Show' : 'Hide'} aria-label={`${x.hidden ? 'Show' : 'Hide'} ${name}`} onClick={() => set({ indicators: indicators.map((y) => (y === x ? { ...y, hidden: !y.hidden } : y)) })}><Icon name={x.hidden ? 'hide' : 'eye'} size={15} /></button>
      <button className="icon" title="Remove" aria-label={`Remove ${name}`} onClick={() => set({ indicators: indicators.filter((y) => y !== x) })}><Icon name="trash" size={15} /></button></li>; })}</ul>
    {!indicators.length && <p className="empty">No indicators.</p>}
  </div>;
}

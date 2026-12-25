'use client';
import { useEffect, useRef, useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { uid, useSession, useSettings } from '@/lib/store';
import { canLabel, familyOf, findTemplate, saveTemplate, styleOf } from '@/lib/styles';
import { ink } from '@/lib/theme';
import { isTouch } from '@/lib/mobile';
import { TOOLS, hintFor, touchHint } from '@/lib/tools';
import type { Drawing } from '@/lib/types';
import Icon from './Icon';
import { DASH, LineOptions, Swatches, stroke, type Edit } from './bits';

export function TemplatePop({ d, ids, family, engine }: { d: Drawing; ids: string[]; family: string; engine: ChartEngine }) {
  const all = useSettings((s) => s.templates), set = useSettings((s) => s.set), [name, setName] = useState('');
  const list = all.filter((t) => t.family === family), old = name.trim() && findTemplate(all, family, name);
  return <div className="pop" role="group" aria-label="Templates">
    <ul>
      {list.map((t) => <li key={t.id}>
        <button className="tpl" onClick={() => engine.draw.style(ids, t.style)}><span className="dot" style={{ background: ink(t.style.color) }} />{t.name}</button>
        <button className="icon" title="Delete template" aria-label={`Delete template ${t.name}`} onClick={() => set({ templates: all.filter((x) => x.id !== t.id) })}><Icon name="trash" size={15} /></button>
      </li>)}
      {!list.length && <li className="empty">No templates for this tool yet.</li>}
    </ul>
    <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { set({ templates: saveTemplate(all, family, name, styleOf(d), uid()) }); setName(''); } }}>
      <input aria-label="Template name" placeholder="Save this look as…" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn primary" disabled={!name.trim()}>{old ? 'Replace' : 'Save'}</button>
    </form>
  </div>;
}

type Pop = 'color' | 'line' | 'templates';
/** Follows the selection around the chart. The controller positions it, so panning never goes through React. */
function Selected({ list, engine }: { list: Drawing[]; engine: ChartEngine }) {
  const [open, setOpen] = useState<Pop | null>(null), input = useRef<HTMLInputElement>(null), typing = useSession((s) => s.typing), set = useSession((s) => s.set);
  const d = list[0], ids = list.map((x) => x.id), one = list.length === 1, { draw } = engine, info = TOOLS[d.tool];
  const words = info.label === 'own', label = canLabel(d.tool), family = familyOf(d.tool), same = family && list.every((x) => familyOf(x.tool) === family), styled = list.every((x) => familyOf(x.tool)), lined = styled && list.every((x) => TOOLS[x.tool].label !== 'own');
  const edit: Edit = (p, run) => draw.edit(ids, p, run), locked = list.every((x) => x.locked);
  useEffect(() => { if (typing) { input.current?.focus(); input.current?.select(); set({ typing: false }); } }, [typing, set]);
  const flip = (p: Pop) => setOpen(open === p ? null : p);
  return <div className="float selected bar" ref={draw.setBar} role="toolbar" aria-label="Selected drawing" onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(null); (e.target as HTMLElement).blur(); } }}>
    {!one && <b style={{ padding: '0 8px' }}>{list.length} selected</b>}
    {one && (words || label) && <input ref={input} className="label" autoFocus={words} aria-label="Text" placeholder="Add text" value={d.text ?? ''} onFocus={(e) => { if (words) e.target.select(); }}
      onChange={(e) => edit({ text: e.target.value }, 'text')}
      onKeyDown={(e) => { if (e.key === 'Enter') { if (words) draw.select([]); else e.currentTarget.blur(); } }} />}
    {one && label && d.text && <select aria-label="Text position" value={d.side ?? (info.label === 'box' ? 'on' : 'above')} onChange={(e) => edit({ side: e.target.value as Drawing['side'] })}>
      <option value="above">Above</option><option value="on">{info.label === 'box' ? 'Inside' : 'On line'}</option><option value="below">Below</option></select>}
    {styled && <button className="icon" title="Colour" aria-label="Colour" aria-expanded={open === 'color'} onClick={() => flip('color')}><span className="dot" style={{ background: ink(d.color) }} /></button>}
    {lined && <button className="icon" title="Line thickness and style" aria-label="Line thickness and style" aria-expanded={open === 'line'} onClick={() => flip('line')}>{stroke(d.width || 1, DASH[d.dash ?? 'solid'])}</button>}
    {same && <button className="btn" aria-expanded={open === 'templates'} onClick={() => flip('templates')}>Templates</button>}
    {one ? <button className="icon" title="Settings (double-click the drawing)" aria-label="Drawing settings" onClick={() => set({ dialog: 'drawing' })}><Icon name="gear" /></button>
      : <button className="icon" title="Group" aria-label="Group" onClick={() => draw.group(ids)}><Icon name="group" /></button>}
    <button className="icon" title="Clone (⌘D)" aria-label="Duplicate drawing" onClick={() => draw.clone(ids)}><Icon name="copy" /></button>
    <button className="icon" aria-pressed={locked} title={locked ? 'Unlock' : 'Lock in place'} aria-label="Lock drawing" onClick={() => edit({ locked: !locked || undefined })}><Icon name={locked ? 'lock' : 'unlock'} /></button>
    <button className="icon" title="Remove (⌫)" aria-label="Delete drawing" onClick={() => draw.remove(ids)}><Icon name="trash" /></button>
    <button className="icon" title="More" aria-label="More options" aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); draw.openMenu(d, r.left, r.bottom + 6); }}><Icon name="dots" /></button>
    {open === 'color' && styled && <div className="pop" role="group" aria-label="Colour"><Swatches d={d} edit={edit} /></div>}
    {open === 'line' && lined && <div className="pop" role="group" aria-label="Line"><LineOptions d={d} edit={edit} /></div>}
    {open === 'templates' && same && <TemplatePop d={d} ids={ids} family={family} engine={engine} />}
  </div>;
}

/** Shown while a tool is armed: pick the template it draws with. The choice sticks until changed. */
function Presets() {
  const tool = useSession((s) => s.tool)!, preset = useSession((s) => s.preset), { templates, using, set } = useSettings(), family = familyOf(tool);
  const list = templates.filter((t) => t.family === family), step = useSession((s) => s.step), hint = isTouch() ? touchHint(tool, step.n, step.aimed) : hintFor(tool);
  if (preset || !list.length) return <div className="float selected"><b>{preset ?? TOOLS[tool].name}</b><span className="muted">{hint}</span></div>;
  const at = list.find((t) => t.id === using[tool])?.id;
  const use = (id?: string) => set({ using: { ...using, [tool]: id } });
  return <div className="float selected" role="group" aria-label="Draw with template">
    <span className="muted" title={hint}>Draw with</span>
    <button className="btn small" aria-pressed={!at} onClick={() => use()}>Plain</button>
    {list.map((t) => <button key={t.id} className="btn small" aria-pressed={at === t.id} onClick={() => use(t.id)}><span className="dot" style={{ background: ink(t.style.color) }} />{t.name}</button>)}
  </div>;
}

export default function DrawingBar({ engine }: { engine: ChartEngine }) {
  const ids = useSession((s) => s.selected), tool = useSession((s) => s.tool), all = useSettings((s) => s.drawings[s.symbol]), tf = useSettings((s) => s.tf);
  const list = ids.length && all ? all.filter((d) => ids.includes(d.id) && !d.hidden && (!d.tfs || d.tfs.includes(tf))) : [];
  const settings = useSession((s) => s.dialog === 'drawing');
  if (settings) return null;
  return list.length ? <Selected key={list.map((d) => d.id).join()} list={list} engine={engine} /> : tool ? <Presets /> : null;
}

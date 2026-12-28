'use client';
import { useEffect, useRef, useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { useSession, useSettings, type Pointer } from '@/lib/store';
import { show, toolKeys } from '@/lib/keys';
import { GROUPS, PRESETS, TOOLS, TOOL_IDS, type GroupId } from '@/lib/tools';
import { ink } from '@/lib/theme';
import type { ToolId } from '@/lib/types';
import Icon from './Icon';

export function armTool(engine: ChartEngine, tool: ToolId | null, preset: string | null = null) {
  engine.draw.cancel();
  useSession.getState().set({ tool, preset, selected: [], menu: null, pointer: 'cross' });
}
const POINTERS: [Pointer, string, string][] = [['cross', 'Crosshair', 'cross2'], ['dot', 'Dot', 'dot'], ['arrow', 'Arrow pointer', 'cursor'], ['eraser', 'Eraser', 'eraser']];
type Menu = { id: GroupId | 'pointer'; top: number };

export default function Toolbar({ engine }: { engine: ChartEngine }) {
  const { tool, preset, pointer, set } = useSession(), { magnet, stay, lockAll, hideAll, set: save } = useSettings();
  const count = useSettings((s) => s.drawings[s.symbol]?.length ?? 0);
  const [menu, setMenu] = useState<Menu | null>(null), root = useRef<HTMLDivElement>(null), fly = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState<Partial<Record<GroupId, ToolId>>>({}), [lastPreset, setLastPreset] = useState(PRESETS[0].id);
  // The group button follows whatever was used last, including from the keyboard.
  useEffect(() => { if (tool && !preset) setLast((l) => ({ ...l, [TOOLS[tool].group]: tool })); if (preset) setLastPreset(preset); setMenu(null); }, [tool, preset]);
  useEffect(() => {
    if (!menu) return;
    const el = fly.current!;
    el.style.top = `${Math.max(8, Math.min(menu.top, window.innerHeight - el.offsetHeight - 8))}px`;
    el.querySelector<HTMLElement>('[aria-pressed=true], button')?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => { if (!el.contains(e.target as Node) && !(e.target as Element).closest('.more')) setMenu(null); };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); setMenu(null); }
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) { e.preventDefault(); const all = [...el.querySelectorAll('button')], i = all.indexOf(document.activeElement as HTMLButtonElement); all[(i + step + all.length) % all.length].focus(); }
    };
    window.addEventListener('pointerdown', away, true); el.addEventListener('keydown', esc); window.addEventListener('resize', close);
    return () => { window.removeEventListener('pointerdown', away, true); el.removeEventListener('keydown', esc); window.removeEventListener('resize', close); };
  }, [menu]);
  const close = () => setMenu(null);
  const open = (id: Menu['id']) => (e: React.MouseEvent) => setMenu(menu?.id === id ? null : { id, top: e.currentTarget.getBoundingClientRect().top - 6 });
  const arm = (t: ToolId | null, p: string | null = null) => { armTool(engine, t, p); close(); };
  const point = (p: Pointer) => { armTool(engine, null); set({ pointer: p }); close(); };

  const toggle = (on: boolean, icon: string, name: string, flip: () => void, keys = '') => <button className="icon" aria-pressed={on} title={keys ? `${name} (${show(keys)})` : name} aria-label={name} onClick={flip}><Icon name={icon} /></button>;
  const more = (id: Menu['id'], name: string) => <button className="more" aria-haspopup="true" aria-expanded={menu?.id === id} title={`More: ${name}`} aria-label={`More: ${name}`} onClick={open(id)}><Icon name="more" size={9} /></button>;
  const item = (key: string, icon: string, name: string, on: boolean, act: () => void, hint?: string, color?: string) =>
    <button key={key} aria-pressed={on} onClick={act}><span style={{ display: 'contents', color }}><Icon name={icon} /></span>{name}{hint && <kbd>{hint}</kbd>}</button>;

  return <div className="tools" role="toolbar" aria-label="Drawing tools" ref={root} onScroll={close}>
    <div className="tool"><button className="icon" aria-pressed={!tool} title={`${POINTERS.find((p) => p[0] === pointer)![1]} (Esc)`} aria-label="Select and pan" onClick={() => point(pointer)}><Icon name={POINTERS.find((p) => p[0] === pointer)![2]} /></button>{more('pointer', 'Pointers')}</div><i />
    {GROUPS.map(([id, name]) => {
      if (id === 'smc') { const p = PRESETS.find((x) => x.id === lastPreset)!, on = !!preset; return <div key={id} className="tool"><button className="icon" aria-pressed={on} title={`Smart money: ${p.name}`} aria-label={`Smart money: ${p.name}`} onClick={() => (on ? arm(null) : arm(p.tool, p.id))}><Icon name="smc" /></button>{more(id, name)}</div>; }
      const t = last[id] ?? TOOL_IDS.find((x) => TOOLS[x].group === id)!, on = tool === t && !preset, key = toolKeys(t);
      return <div key={id} className="tool"><button className="icon" aria-pressed={on} title={`${TOOLS[t].name}${key ? ` (${key})` : ''}`} aria-label={TOOLS[t].name} onClick={() => arm(on ? null : t)}><Icon name={t} /></button>{more(id, name)}</div>;
    })}<i />
    {toggle(magnet, 'magnet', 'Snap to candle prices', () => save({ magnet: !magnet }))}
    {toggle(stay, 'stay', 'Stay in drawing mode', () => save({ stay: !stay }))}
    {toggle(lockAll, lockAll ? 'lock' : 'unlock', 'Lock all drawings', () => save({ lockAll: !lockAll }))}
    {toggle(hideAll, hideAll ? 'hide' : 'eye', 'Hide all drawings', () => { save({ hideAll: !hideAll }); set({ selected: [] }); }, 'Mod+Alt+H')}<i />
    <button className="icon" title={`Undo (${show('Mod+Z')})`} aria-label="Undo" onClick={() => engine.draw.undo()}><Icon name="undo" /></button>
    <button className="icon" title={`Redo (${show('Mod+Y')})`} aria-label="Redo" onClick={() => engine.draw.redo()}><Icon name="redo" /></button>
    <button className="icon" disabled={!count} title="Remove all drawings on this symbol (can be undone)" aria-label="Clear drawings" onClick={() => engine.draw.clear()}><Icon name="trash" /></button>

    {menu && <div className="fly" ref={fly} role="group" aria-label="Tools" style={{ top: menu.top, maxHeight: 'calc(100dvh - 16px)' }}>
      {menu.id === 'pointer' ? POINTERS.map(([p, name, icon]) => item(p, icon, name, pointer === p, () => point(p), p === 'eraser' ? 'E' : undefined))
        : menu.id === 'smc' ? <>
          {item('auto', 'auto', 'Mark the chart automatically…', false, () => { close(); set({ dialog: 'smc' }); })}
          {[...new Set(PRESETS.map((p) => p.section))].map((s) => <div key={s}><h3>{s}</h3>{PRESETS.filter((p) => p.section === s).map((p) => item(p.id, p.tool, p.name, preset === p.id, () => arm(p.tool, p.id), undefined, ink(p.style.color)))}</div>)}
        </> : <>
          {TOOL_IDS.filter((t) => TOOLS[t].group === menu.id).map((t) => item(t, t, TOOLS[t].name, tool === t && !preset, () => arm(t), toolKeys(t)))}
          {menu.id === 'fib' && <>{item('a1', 'auto', 'Auto fib retracement', false, () => { arm(null); engine.draw.autoFib('fib'); })}{item('a2', 'auto', 'Auto fib extension', false, () => { arm(null); engine.draw.autoFib('fibext'); })}</>}
        </>}
    </div>}
  </div>;
}

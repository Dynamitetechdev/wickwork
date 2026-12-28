'use client';
import { useEffect, useRef, useState } from 'react';
import type { ChartEngine } from '@/lib/engine';
import { uid, useSession, useSettings } from '@/lib/store';
import { canLabel } from '@/lib/styles';
import { fmt, getSymbol } from '@/lib/symbols';
import { TOOLS, nameOf } from '@/lib/tools';
import { show } from '@/lib/keys';
import { run } from './commands';
import { isMobile, useMobile } from '@/lib/mobile';
import { askToNotify } from '@/lib/notify';
import type { Drawing } from '@/lib/types';
import Icon from './Icon';

type Item = { name: string; icon?: string; key?: string; act: () => void; on?: boolean; danger?: boolean; off?: boolean; stay?: boolean } | false | '-';

/** The menu is built from what is selected, so each kind of drawing only offers what makes sense for it. */
function itemsFor(list: Drawing[], engine: ChartEngine, groups: () => void): Item[] {
  const { draw } = engine, d = list[0], ids = list.map((x) => x.id), one = list.length === 1, info = TOOLS[d.tool], set = useSession.getState().set, edit = (p: Partial<Drawing>) => draw.edit(ids, p);
  const words = info.label === 'own', locked = list.every((x) => x.locked), all = (k: 'extend' | 'extendLeft') => list.every((x) => x[k]), can = (side: 'both' | 'right') => list.every((x) => { const e = TOOLS[x.tool].extend; return e === 'both' || e === side; });
  const alerted = one && useSettings.getState().alerts.some((a) => a.drawing === d.id && !a.firedAt), trade = d.tool === 'long' || d.tool === 'short';
  return [
    one && { name: trade ? 'Trade settings…' : info.levels ? 'Levels and settings…' : 'Settings…', icon: 'gear', act: () => set({ dialog: 'drawing' }) },
    one && (words || canLabel(d.tool)) && { name: d.text ? 'Edit text' : 'Add text', icon: 'text', act: () => set({ typing: true }) },
    one && d.tool === 'text' && { name: 'Background', on: !!d.boxed, stay: true, act: () => edit({ boxed: !d.boxed || undefined }) },
    one && draw.alertable(d) && { name: alerted ? 'Alert is set' : d.tool === 'rect' ? 'Alert when price enters' : 'Alert when price touches', icon: 'bell', off: alerted, act: () => { askToNotify(); draw.addAlert(d); useSession.getState().toast('Alert set', 'An alarm sounds until you stop it. Change that in the Alerts list. It works while Wickwork is open.'); } },
    list.every((x) => x.tool === 'fib' || x.tool === 'long' || x.tool === 'short') && { name: 'Reverse', icon: 'reverse', off: locked, act: () => draw.reverse(ids) },
    can('both') && { name: 'Extend left', on: all('extendLeft'), stay: true, act: () => edit({ extendLeft: !all('extendLeft') || undefined }) },
    can('right') && { name: 'Extend right', on: all('extend'), stay: true, act: () => edit({ extend: !all('extend') || undefined }) },
    '-',
    { name: 'Copy', icon: 'copy', key: '⌘C', act: () => { draw.copy(ids); } }, { name: 'Clone', icon: 'plus', key: '⌘D', act: () => draw.clone(ids) },
    '-',
    { name: 'Bring to front', icon: 'front', act: () => draw.order(ids, true) }, { name: 'Send to back', icon: 'back', act: () => draw.order(ids, false) },
    isMobile() && { name: 'Select several', icon: 'check', act: () => set({ multi: true }) },
    { name: 'Group…', icon: 'group', stay: true, act: groups },
    '-',
    { name: locked ? 'Unlock' : 'Lock', icon: locked ? 'lock' : 'unlock', act: () => edit({ locked: !locked || undefined }) },
    { name: 'Hide', icon: 'hide', act: () => draw.hide(ids) },
    one && { name: `Hide every ${info.name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`, act: () => draw.hideKind(d.tool) },
    '-',
    { name: one ? 'Remove' : `Remove ${list.length} drawings`, icon: 'trash', key: '⌫', danger: true, act: () => draw.remove(ids) },
  ];
}
function groupItems(list: Drawing[], engine: ChartEngine, back: () => void): Item[] {
  const { draw } = engine, ids = list.map((d) => d.id), inside = list.every((d) => d.group === list[0].group) ? list[0].group : undefined;
  return [{ name: 'Back', icon: 'prev', stay: true, act: back }, '-', { name: 'New group', icon: 'plus', act: () => draw.group(ids) },
    ...draw.groups().map((g): Item => ({ name: g, on: g === inside, act: () => draw.group(ids, g) })), list.some((d) => d.group) && { name: 'Take out of group', icon: 'close', act: () => draw.group(ids, null) }];
}
function scaleItems(engine: ChartEngine): Item[] {
  const { countdown, log, percent, invert } = useSettings.getState(), on = (id: 'countdown' | 'log' | 'percent' | 'invert' | 'reset') => () => run(id, engine);
  return [{ name: 'Countdown to candle close', on: countdown, act: on('countdown') }, '-',
    { name: 'Logarithmic', on: log, key: show('Alt+L'), act: on('log') }, { name: 'Percentage', on: percent, key: show('Alt+P'), act: on('percent') }, { name: 'Invert', on: invert, key: show('Alt+I'), act: on('invert') }, '-',
    { name: 'Reset view', icon: 'fit', key: show('Alt+R'), act: on('reset') }];
}
function chartItems(engine: ChartEngine, menu: { at?: { x: number; y: number }; price?: number | null }, all: Drawing[]): Item[] {
  const { draw } = engine, { symbol, alerts, hideAll, set } = useSettings.getState(), s = useSession.getState(), digits = getSymbol(symbol).digits, hidden = all.filter((d) => d.hidden);
  return [
    s.canPaste && { name: 'Paste here', icon: 'paste', key: '⌘V', act: () => draw.paste(menu.at) },
    !!menu.price && { name: `Alert at ${fmt(menu.price, digits)}`, icon: 'bell', act: () => { askToNotify(); set({ alerts: [{ id: uid(), symbol, price: +menu.price!.toFixed(digits), when: 'cross', note: '', side: null, firedAt: null }, ...alerts] }); } },
    { name: 'Reset view', icon: 'fit', act: () => engine.resetView() }, '-',
    { name: 'Object list', icon: 'list', act: () => (isMobile() ? s.set({ dialog: 'objects' }) : set({ side: 'objects', watchOpen: true })) },
    hidden.length > 0 && { name: `Show ${hidden.length} hidden`, icon: 'eye', act: () => draw.hide(hidden.map((d) => d.id), false) },
    all.length > 0 && { name: 'Hide all drawings', on: hideAll, act: () => set({ hideAll: !hideAll }) },
    all.length > 0 && { name: 'Remove all drawings', icon: 'trash', danger: true, act: () => draw.clear() }, '-',
    { name: 'Chart settings…', icon: 'gear', act: () => s.set({ dialog: 'settings' }) },
  ];
}

export default function DrawingMenu({ engine }: { engine: ChartEngine }) {
  const menu = useSession((s) => s.menu);
  return menu ? <Open key={`${menu.x},${menu.y}`} engine={engine} menu={menu} /> : null;
}
function Open({ engine, menu }: { engine: ChartEngine; menu: NonNullable<ReturnType<typeof useSession.getState>['menu']> }) {
  const ids = useSession((s) => s.selected), drawings = useSettings((s) => s.drawings[s.symbol]) ?? [], ref = useRef<HTMLDivElement>(null), mobile = useMobile(), [grouping, setGrouping] = useState(false);
  const list = drawings.filter((d) => ids.includes(d.id)), close = () => useSession.getState().set({ menu: null });
  const items = menu.scale ? scaleItems(engine) : menu.at ? chartItems(engine, menu, drawings) : !list.length ? [] : grouping ? groupItems(list, engine, () => setGrouping(false)) : itemsFor(list, engine, () => setGrouping(true));
  // Drop hidden entries, then any divider left at an edge or next to another.
  const shown = items.filter((x) => x !== false).filter((x, i, a) => x !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
  useEffect(() => {
    const el = ref.current!, before = document.activeElement as HTMLElement | null;
    el.focus({ preventScroll: true });
    const away = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
    window.addEventListener('pointerdown', away, true); window.addEventListener('wheel', away, true); window.addEventListener('resize', close); window.addEventListener('blur', close);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('wheel', away, true); window.removeEventListener('resize', close); window.removeEventListener('blur', close); if (el.contains(document.activeElement)) before?.focus?.({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const el = ref.current!;
    el.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8))}px`; el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8))}px`;
  }, [menu, grouping, shown.length]);
  const key = (e: React.KeyboardEvent) => {
    const all = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); all[(i <= 0 ? all.length : i) - 1]?.focus(); }
  };
  return <>{mobile && <div className="menu-back" />}<div className="menu" ref={ref} role="menu" tabIndex={-1} onKeyDown={key} onContextMenu={(e) => e.preventDefault()} style={{ left: menu.x, top: menu.y }}>
    {!menu.at && !menu.scale && list.length > 0 && (mobile || list.length > 1) && <h3>{list.length > 1 ? `${list.length} drawings` : nameOf(list[0])}</h3>}
    {shown.map((x, i) => x === '-' ? <hr key={i} /> : <button key={x.name} role={x.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={x.on} className={x.danger ? 'danger' : ''} disabled={x.off} onClick={() => { if (!x.stay) close(); x.act(); }}>
      {x.on !== undefined ? <span style={{ width: 16, height: 16 }}>{x.on && <Icon name="check" size={16} />}</span> : x.icon ? <Icon name={x.icon} size={16} /> : <span style={{ width: 16 }} />}{x.name}{x.key && <kbd>{x.key}</kbd>}</button>)}
  </div></>;
}

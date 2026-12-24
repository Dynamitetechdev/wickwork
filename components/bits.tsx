'use client';
import { DRAW_COLORS, ink } from '@/lib/theme';
import type { Drawing } from '@/lib/types';

/** Applies a change. Changes in a row with the same `run` undo as one step. */
export type Edit = (p: Partial<Drawing>, run?: string) => void;

export function Seg<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: [T, React.ReactNode, string?][]; onPick: (v: T) => void }) {
  return <div className="seg" role="group" aria-label={label}>
    {options.map(([v, face, name]) => <button key={v} type="button" aria-pressed={v === value} aria-label={name} title={name} onClick={() => onPick(v)}>{face}</button>)}
  </div>;
}
export function Check({ label, on, set }: { label: string; on: boolean | undefined; set: (v: true | undefined) => void }) {
  return <label className="opt"><span>{label}</span><input type="checkbox" checked={!!on} onChange={(e) => set(e.target.checked || undefined)} /></label>;
}
export const stroke = (width: number, dash?: string) => <svg width="20" height="10" aria-hidden><path d="M1 5h18" stroke="currentColor" strokeWidth={width} strokeDasharray={dash} strokeLinecap={dash === '0.1 4' ? 'round' : 'butt'} /></svg>;
export const DASH = { solid: undefined, dashed: '5 3', dotted: '0.1 4' };

export function Swatches({ d, edit }: { d: Drawing; edit: Edit }) {
  return <div className="opt"><div className="swatches">
    {DRAW_COLORS.map((c) => <button key={c} type="button" className="swatch" aria-label={`Colour ${c}`} aria-pressed={c === d.color} style={{ background: ink(c) }} onClick={() => edit({ color: c })} />)}
    <input type="color" aria-label="Custom colour" title="Custom colour" value={ink(d.color)} onChange={(e) => edit({ color: e.target.value }, 'color')} />
  </div></div>;
}
export function LineOptions({ d, edit }: { d: Drawing; edit: Edit }) {
  const box = d.tool === 'rect';
  return <>
    <div className="opt"><span>{box ? 'Border' : 'Thickness'}</span><Seg label="Thickness" value={d.width} onPick={(width) => edit({ width })}
      options={[...(box ? [[0, 'None'] as [number, string]] : []), ...[1, 2, 3, 4].map((n) => [n, stroke(n), `${n} px`] as [number, React.ReactNode, string])]} /></div>
    <div className="opt"><span>Line</span><Seg label="Line" value={d.dash ?? 'solid'} onPick={(v) => edit({ dash: v === 'solid' ? undefined : v })}
      options={[['solid', stroke(2), 'Solid'], ['dashed', stroke(2, DASH.dashed), 'Dashed'], ['dotted', stroke(2, DASH.dotted), 'Dotted']]} /></div>
  </>;
}

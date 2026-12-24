import type { Alert, Drawing } from './types.ts';

type Verdict = { side: Alert['side']; fired: boolean };

/** Compare a new price with the side recorded earlier. Alerts fire on a change of side, never just for being beyond the level. */
export function checkAlert(a: Alert, price: number): Verdict {
  if (price === a.price) return { side: a.side, fired: false };
  const side = price > a.price ? 'above' : 'below';
  const crossed = a.side !== null && a.side !== side;
  return { side, fired: crossed && (a.when === 'cross' || a.when === side) };
}

const LEVEL = ['hline', 'hray', 'hseg'], SLOPED = ['trend', 'ray', 'extended', 'arrow', 'info', 'angle'];
/** A sloped line needs a market that never closes, because its price at a given moment is read from the clock and gaps would shift it. */
export const canAlert = (d: Drawing, alwaysOpen: boolean) => d.tool === 'rect' || LEVEL.includes(d.tool) || (alwaysOpen && SLOPED.includes(d.tool) && d.pts[0].t !== d.pts[1].t);

/** The prices a drawing covers at time `t`. Lines and zones are taken to carry on to the right. */
export function bandAt(d: Drawing, t: number): [number, number] {
  const [a, b = a] = d.pts;
  if (d.tool === 'rect') return [Math.min(a.p, b.p), Math.max(a.p, b.p)];
  const p = LEVEL.includes(d.tool) ? a.p : a.p + ((b.p - a.p) * (t - a.t)) / (b.t - a.t);
  return [p, p];
}
/** Fires when price touches a line or enters a zone from outside. Leaving a zone is silent. */
export function checkDrawing(a: Alert, d: Drawing, price: number, t: number): Verdict {
  const [lo, hi] = bandAt(d, t), side = price > hi ? 'above' : price < lo ? 'below' : 'in';
  return { side, fired: a.side !== null && a.side !== side && a.side !== 'in' };
}

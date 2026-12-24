import type { Alert } from './types.ts';

/** Compare a new price with the side recorded earlier. Alerts fire on a change of side, never just for being beyond the level. */
export function checkAlert(a: Alert, price: number): { side: Alert['side']; fired: boolean } {
  if (price === a.price) return { side: a.side, fired: false };
  const side = price > a.price ? 'above' : 'below';
  const crossed = a.side !== null && a.side !== side;
  return { side, fired: crossed && (a.when === 'cross' || a.when === side) };
}

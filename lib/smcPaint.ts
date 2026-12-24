import type { Env } from './drawings.ts';
import type { Smc, SmcOptions, Zone } from './smc.ts';
import { fmt } from './symbols.ts';
import { C, FONT, alpha } from './theme.ts';

/** `shift` turns a detected bar number into a chart bar number. */
export function paintSmc(ctx: CanvasRenderingContext2D, s: Smc, o: SmcOptions, shift: number, env: Env) {
  const { w } = env, X = (i: number) => env.x(i + shift), seen = (a: number, b: number) => X(b) > -40 && X(a) < w + 40, show = o.show;
  ctx.save();
  ctx.font = `600 11px ${FONT}`; ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
  const text = (t: string, x: number, y: number, color: string, align: CanvasTextAlign = 'center') => { ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(t, x, y); };
  const line = (x0: number, x1: number, y: number, color: string, dash: number[] = []) => { ctx.strokeStyle = color; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); };
  const zone = (z: Zone, name: string, solid: number) => {
    const color = z.up ? C.up : C.down, x = Math.max(-5, X(z.i)), y = env.y(z.hi), y1 = env.y(z.lo), right = w;
    if (x > w) return;
    ctx.fillStyle = alpha(color, solid); ctx.fillRect(x, y, right - x, y1 - y);
    text(`${name}${z.fill ? ` ${Math.round(z.fill * 100)}%` : ''}`, right - 6, (y + y1) / 2, color, 'right');
  };
  if (show.sessions) for (const k of s.sessions) {
    if (!seen(k.from, k.to)) continue;
    const half = (X(1) - X(0)) / 2, x = X(k.from) - half, y = env.y(k.hi);
    ctx.fillStyle = alpha(C.sky, 0.1); ctx.fillRect(x, y, X(k.to) + half - x, env.y(k.lo) - y); text(k.name, (x + X(k.to) + half) / 2, y - 8, C.muted);
  }
  if (show.gaps) for (const z of s.gaps.filter((z) => z.end === null).slice(-4)) zone(z, 'FVG', 0.12);
  if (show.blocks) for (const z of s.blocks.filter((z) => z.end === null && z.fill < 1).slice(-4)) zone(z, 'OB', 0.2);
  if (show.premium && s.range) {
    const { from, hi, lo } = s.range, x = Math.max(0, X(from));
    for (const [name, p, c] of [['Premium', hi, C.down], ['Equilibrium', (hi + lo) / 2, C.muted], ['Discount', lo, C.up]] as const) { line(x, w, env.y(p), c, [6, 4]); text(name, x + 4, env.y(p) + (p === lo ? 9 : -9), c, 'left'); }
  }
  if (show.structure) for (const k of s.breaks) {
    if (!seen(k.from, k.to)) continue;
    const c = k.up ? C.up : C.down, y = env.y(k.price);
    line(X(k.from), X(k.to), y, c, k.kind === 'CHoCH' ? [5, 3] : []); text(k.kind, (X(k.from) + X(k.to)) / 2, y + (k.up ? -8 : 9), c);
  }
  if (show.liquidity) {
    for (const k of s.equals) if (seen(k.a, k.b)) { const y = env.y(k.price); line(X(k.a), X(k.b), y, C.sky, [2, 3]); text(k.high ? 'EQH' : 'EQL', (X(k.a) + X(k.b)) / 2, y + (k.high ? -8 : 9), C.sky); }
    for (const k of s.sweeps) if (seen(k.from, k.to)) { const y = env.y(k.price); line(X(k.from), X(k.to), y, C.muted, [2, 3]); text('Sweep', X(k.to), env.y(k.high ? env.bars[k.to + shift].high : env.bars[k.to + shift].low) + (k.high ? -9 : 10), C.muted); }
  }
  if (show.swings) for (const p of s.pivots) if (p.tag && seen(p.i, p.i)) text(p.tag, X(p.i), env.y(p.price) + (p.high ? -9 : 10), C.text);
  for (const l of s.levels) if (l.open ? show.opens : show.levels) { const y = env.y(l.price); line(Math.max(0, X(l.from)), w, y, l.open ? C.muted : C.accent, l.open ? [2, 3] : [6, 3]); text(`${l.name}  ${fmt(l.price, env.digits)}`, w - 6, y - 8, l.open ? C.muted : C.accent, 'right'); }
  ctx.restore();
}

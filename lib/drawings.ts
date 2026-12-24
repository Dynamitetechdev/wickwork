import type { Drawing, ToolId } from './types.ts';
import { C, FONT, alpha, ink } from './theme.ts';
import { fmt } from './symbols.ts';

export type XY = { x: number; y: number };
export const FIBS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
/** How many clicks a tool needs. Brush collects points while dragging. */
export const CLICKS: Record<ToolId, number> = {
  trend: 2, arrow: 2, ray: 2, hline: 1, vline: 1, rect: 2, fib: 2, brush: 0, text: 1, long: 1, short: 1, measure: 2,
};

const segDist = (p: XY, a: XY, b: XY) => {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const rayEnd = (a: XY, b: XY, w: number, h: number): XY => {
  const dx = b.x - a.x, dy = b.y - a.y, m = Math.hypot(dx, dy);
  if (!m) return b;
  const k = (w + h) * 4 / m;
  return { x: a.x + dx * k, y: a.y + dy * k };
};
const inBox = (p: XY, a: XY, b: XY, pad = 0) =>
  p.x >= Math.min(a.x, b.x) - pad && p.x <= Math.max(a.x, b.x) + pad && p.y >= Math.min(a.y, b.y) - pad && p.y <= Math.max(a.y, b.y) + pad;
export const textWidth = (d: Drawing) => Math.max(24, (d.text || 'Note').length * 7.6 + 12);

export function hitBody(d: Drawing, q: XY[], p: XY, w: number, h: number): boolean {
  const near = 6;
  switch (d.tool) {
    case 'trend': case 'arrow': return segDist(p, q[0], q[1]) < near;
    case 'ray': return segDist(p, q[0], rayEnd(q[0], q[1], w, h)) < near;
    case 'hline': return Math.abs(p.y - q[0].y) < near;
    case 'vline': return Math.abs(p.x - q[0].x) < near;
    case 'rect': case 'measure': return inBox(p, q[0], q[1], 3);
    case 'fib': return FIBS.some((f) => {
      const y = q[1].y + (q[0].y - q[1].y) * f;
      return segDist(p, { x: q[0].x, y }, { x: q[1].x, y }) < near;
    }) || segDist(p, q[0], q[1]) < near;
    case 'text': return inBox(p, { x: q[0].x, y: q[0].y - 11 }, { x: q[0].x + textWidth(d), y: q[0].y + 11 });
    case 'long': case 'short': return inBox(p, { x: q[0].x, y: q[1].y }, { x: q[1].x, y: q[2].y }, 3);
    case 'brush': return q.some((a, i) => i > 0 && segDist(p, q[i - 1], a) < near);
  }
}

/** Screen positions of the grab handles, one per stored point. */
export function handles(d: Drawing, q: XY[]): XY[] {
  if (d.tool === 'brush' || d.tool === 'text') return [];
  if (d.tool === 'long' || d.tool === 'short') return [q[0], { x: q[1].x, y: q[1].y }, { x: q[0].x, y: q[2].y }];
  return q;
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string, fg: string, align: 'left' | 'center' = 'left') {
  const w = ctx.measureText(text).width + 12;
  const left = align === 'center' ? x - w / 2 : x;
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(left, y - 10, w, 20, 3); ctx.fill();
  ctx.fillStyle = fg; ctx.fillText(text, left + 6, y + 0.5);
}

export function paint(ctx: CanvasRenderingContext2D, d: Drawing, q: XY[], w: number, h: number, digits: number, active: boolean, bars: number) {
  d = { ...d, color: ink(d.color) };
  ctx.save();
  ctx.font = `500 12px ${FONT}`; ctx.textBaseline = 'middle';
  ctx.strokeStyle = d.color; ctx.lineWidth = d.width; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const line = (a: XY, b: XY) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
  const box = (a: XY, b: XY, fill: string) => {
    ctx.fillStyle = fill; ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  };
  switch (d.tool) {
    case 'trend': line(q[0], q[1]); break;
    case 'arrow': {
      const [a, b] = q, turn = Math.atan2(b.y - a.y, b.x - a.x), size = 9 + d.width * 2;
      line(a, b);
      for (const side of [-0.5, 0.5]) line(b, { x: b.x - size * Math.cos(turn + side), y: b.y - size * Math.sin(turn + side) });
      break;
    }
    case 'ray': line(q[0], rayEnd(q[0], q[1], w, h)); break;
    case 'hline': line({ x: 0, y: q[0].y }, { x: w, y: q[0].y }); label(ctx, fmt(d.pts[0].p, digits), 8, q[0].y - 13, C.panel, d.color); break;
    case 'vline': line({ x: q[0].x, y: 0 }, { x: q[0].x, y: h }); break;
    case 'rect':
      box(q[0], q[1], alpha(d.color, 0.13));
      ctx.strokeRect(Math.min(q[0].x, q[1].x), Math.min(q[0].y, q[1].y), Math.abs(q[1].x - q[0].x), Math.abs(q[1].y - q[0].y));
      break;
    case 'fib': {
      const [a, b] = q, left = Math.min(a.x, b.x);
      ctx.setLineDash([3, 4]); line(a, b); ctx.setLineDash([]);
      FIBS.forEach((f, i) => {
        const y = b.y + (a.y - b.y) * f;
        if (i) { const y0 = b.y + (a.y - b.y) * FIBS[i - 1]; box({ x: a.x, y: y0 }, { x: b.x, y }, alpha(d.color, i % 2 ? 0.05 : 0.1)); }
        line({ x: a.x, y }, { x: b.x, y });
        ctx.fillStyle = d.color;
        ctx.fillText(`${(f * 100).toFixed(1)}%  ${fmt(d.pts[1].p + (d.pts[0].p - d.pts[1].p) * f, digits)}`, left + 4, y - 8);
      });
      break;
    }
    case 'brush':
      ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
      break;
    case 'text':
      ctx.font = `600 14px ${FONT}`; ctx.fillStyle = d.color; ctx.fillText(d.text || 'Note', q[0].x + 6, q[0].y);
      if (active) { ctx.lineWidth = 1; ctx.strokeRect(q[0].x, q[0].y - 11, textWidth(d), 22); }
      break;
    case 'long': case 'short': {
      const [e, t, s] = q, entry = d.pts[0].p, reward = Math.abs(d.pts[1].p - entry), risk = Math.abs(d.pts[2].p - entry);
      box(e, { x: t.x, y: t.y }, alpha(C.up, 0.16)); box(e, { x: t.x, y: s.y }, alpha(C.down, 0.16));
      ctx.strokeStyle = C.text; ctx.lineWidth = 1; line(e, { x: t.x, y: e.y });
      if (active) {
        const mid = (e.x + t.x) / 2, out = (y: number) => (y < e.y ? y - 14 : y + 14);
        label(ctx, `Target ${fmt(d.pts[1].p, digits)}  ${((reward / entry) * 100).toFixed(2)}%`, mid, out(t.y), C.up, C.ground, 'center');
        label(ctx, `Stop ${fmt(d.pts[2].p, digits)}  ${((risk / entry) * 100).toFixed(2)}%`, mid, out(s.y), C.down, C.ground, 'center');
      }
      label(ctx, `${risk ? (reward / risk).toFixed(2) : '–'} R`, (e.x + t.x) / 2, e.y, C.panel, C.text, 'center');
      break;
    }
    case 'measure': {
      const diff = d.pts[1].p - d.pts[0].p, col = diff >= 0 ? C.up : C.down;
      box(q[0], q[1], alpha(col, 0.16));
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      line({ x: (q[0].x + q[1].x) / 2, y: q[0].y }, { x: (q[0].x + q[1].x) / 2, y: q[1].y });
      label(ctx, `${diff >= 0 ? '+' : '−'}${fmt(Math.abs(diff), digits)}  (${((diff / d.pts[0].p) * 100).toFixed(2)}%)  ${Math.abs(bars)} bars`,
        (q[0].x + q[1].x) / 2, q[1].y + (diff >= 0 ? -16 : 16), col, C.ground, 'center');
      break;
    }
  }
  if (active && d.tool !== 'measure') for (const p of handles(d, q)) {
    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = C.ground; ctx.fill(); ctx.strokeStyle = C.text; ctx.lineWidth = 1.5; ctx.stroke();
  }
  ctx.restore();
}

import { zoneStatus } from './smc.ts';
import { fmt } from './symbols.ts';
import { C, FONT, alpha, ink } from './theme.ts';
import { TOOLS, levelsOf } from './tools.ts';
import type { Bar, Drawing, Point } from './types.ts';

export type XY = { x: number; y: number };
/** What a drawing may need to know about the chart. `shown` hides bars that replay has not reached. */
export type Env = {
  /** Drawn for fingers: bigger handles and a wider reach. */
  touch?: boolean;
  w: number; h: number; digits: number; bars: Bar[]; shown: number; step: number;
  x: (index: number) => number; y: (price: number) => number; index: (t: number) => number;
  account: number; risk: number; /** Quoted in dollars, so a position size can be worked out. */ dollars: boolean;
};
/** Each tool is described once as shapes. The same list is painted and hit-tested. */
type Shape =
  | { at: XY[]; close?: boolean; fill?: string; solid?: boolean; color?: string; width?: number; dash?: number[] }
  | { say: string; x: number; y: number; bg?: string; fg?: string; size?: number; align?: 'left' | 'center'; grab?: boolean };

export const LABEL_SIZE = 13;
const roughWidth = (text: string, size: number) => text.length * 0.543 * size;
const add = (a: XY, b: XY, k = 1): XY => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const sub = (a: XY, b: XY): XY => ({ x: a.x - b.x, y: a.y - b.y });
const mix = (a: XY, b: XY, k = 0.5): XY => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const corners = (a: XY, b: XY): XY[] => [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
export const segDist = (p: XY, a: XY, b: XY) => {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const inside = (p: XY, poly: XY[]) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
};
const sweep = (c: XY, rx: number, ry: number, from = 0, to = Math.PI * 2, n = 72): XY[] =>
  Array.from({ length: n + 1 }, (_, i) => { const t = from + ((to - from) * i) / n; return { x: c.x + rx * Math.cos(t), y: c.y + ry * Math.sin(t) }; });
const bezier = (p: XY[], n = 40): XY[] => Array.from({ length: n + 1 }, (_, i) => {
  let q = p;
  while (q.length > 1) q = q.slice(1).map((b, k) => mix(q[k], b, i / n));
  return q[0];
});
/** The part of the line a + t(b - a), t from lo to hi, that is on screen. */
function clip(a: XY, b: XY, w: number, h: number, lo = 0, hi = 1, pad = 0): [XY, XY] | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x + pad], [dx, w + pad - a.x], [-dy, a.y + pad], [dy, h + pad - a.y]]) {
    if (!p) { if (q < 0) return null; continue; }
    if (p < 0) lo = Math.max(lo, q / p); else hi = Math.min(hi, q / p);
  }
  return lo < hi ? [{ x: a.x + dx * lo, y: a.y + dy * lo }, { x: a.x + dx * hi, y: a.y + dy * hi }] : null;
}
/** Left and right ends, carried to the chart edge where the drawing asks for it. */
function ends(d: Drawing, a: XY, b: XY, w: number): [XY, XY] {
  const [l, r] = a.x <= b.x ? [a, b] : [b, a], at = (x: number) => ({ x, y: l.y + ((r.y - l.y) / (r.x - l.x)) * (x - l.x) });
  if (l.x === r.x) return [l, r];
  return [d.extendLeft && l.x > -20 ? at(-20) : l, d.extend && r.x < w + 20 ? at(w + 20) : r];
}
function rectOf(d: Drawing, q: XY[], w: number) {
  const xs = q.map((p) => p.x), ys = q.map((p) => p.y), right = Math.max(...xs);
  return { left: Math.min(...xs), right: d.tool === 'rect' && d.extend ? Math.max(right, w + 8) : right, top: Math.min(...ys), bottom: Math.max(...ys) };
}
/** Centre of the circle through three points, or null when they line up. */
function centre(a: XY, b: XY, c: XY): XY | null {
  const k = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(k) < 1e-6) return null;
  const [A, B, D] = [a, b, c].map((p) => p.x * p.x + p.y * p.y);
  return { x: (A * (b.y - c.y) + B * (c.y - a.y) + D * (a.y - b.y)) / k, y: (A * (c.x - b.x) + B * (a.x - c.x) + D * (b.x - a.x)) / k };
}
const span = (seconds: number) => {
  const m = Math.round(Math.abs(seconds) / 60), d = Math.floor(m / 1440), h = Math.floor(m / 60) % 24;
  return [d && `${d}d`, h && `${h}h`, m % 60 && `${m % 60}m`].filter(Boolean).join(' ') || '0m';
};
const signed = (v: number, digits: number) => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v), digits)}`;
const pct = (v: number) => `${signed(v * 100, 2)}%`;

// ---------- labels ----------

export type Label = { x: number; y: number; angle: number; w: number; h: number; on: boolean };

/** Where a drawing's label goes: its centre, tilted with the line and never upside down. */
export function labelAt(d: Drawing, q: XY[], w: number, h: number, tw: number): Label | null {
  const kind = TOOLS[d.tool].label;
  if (!d.text || (kind !== 'line' && kind !== 'box')) return null;
  const size = d.size ?? LABEL_SIZE, align = d.align ?? 'middle', off = size / 2 + d.width / 2 + 5;
  const along = (len: number) => (tw + 16 > len || align === 'middle' ? len / 2 : align === 'start' ? tw / 2 + 8 : len - tw / 2 - 8);
  if (kind === 'box') {
    const b = rectOf(d, q, w), left = d.extend ? Math.max(0, b.left) : b.left, right = d.extend ? Math.min(b.right, w) : b.right;
    if (right <= left) return null;
    const side = d.side ?? 'on';
    const y = side === 'above' ? b.top - off : side === 'below' ? b.bottom + off : (b.top + b.bottom) / 2;
    return { x: left + along(right - left), y, angle: 0, w: tw, h: size, on: side === 'on' };
  }
  let seg: [XY, XY] | null = [q[0], q[1]];
  if (d.tool === 'ray') seg = clip(q[0], q[1], w, h, 0, 1e6);
  else if (d.tool === 'extended') seg = clip(q[0], q[1], w, h, -1e6, 1e6);
  // Leaves room for the price tag at the left edge.
  else if (d.tool === 'hline') seg = [{ x: align === 'start' ? 84 : 0, y: q[0].y }, { x: w, y: q[0].y }];
  else if (d.tool === 'hray') seg = q[0].x < w ? [{ x: Math.max(0, q[0].x), y: q[0].y }, { x: w, y: q[0].y }] : null;
  else if (d.tool === 'vline') seg = [{ x: q[0].x, y: h }, { x: q[0].x, y: 0 }];
  if (!seg) return null;
  let [a, b] = seg;
  if (b.x < a.x || (b.x === a.x && b.y > a.y)) [a, b] = [b, a];
  const len = dist(a, b);
  if (!len) return null;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, s = along(len);
  // A label too long to sit inside its line goes above it.
  const side = d.side === 'on' && tw + 16 > len ? 'above' : d.side ?? 'above', n = side === 'on' ? 0 : side === 'above' ? off : -off;
  return { x: a.x + ux * s + uy * n, y: a.y + uy * s - ux * n, angle: Math.atan2(uy, ux), w: tw, h: size, on: side === 'on' };
}
/** The label as shown, with the live state of a tracked zone added. */
function worded(d: Drawing, env: Env): Drawing {
  if (!d.track || d.tool !== 'rect') return d;
  const a = env.index(d.pts[0].t), b = env.index(d.pts[1].t);
  const s = zoneStatus(env.bars, Math.floor(Math.max(a, b)) + 1, env.shown, Math.min(d.pts[0].p, d.pts[1].p), Math.max(d.pts[0].p, d.pts[1].p));
  return s ? { ...d, text: [d.text, s.gone ? 'invalidated' : s.fill ? `${Math.round(s.fill * 100)}% filled` : 'untouched'].filter(Boolean).join(' · ') } : d;
}

// ---------- geometry ----------

export function shapesOf(d: Drawing, q: XY[], env: Env, active = false): Shape[] {
  const { w, h, digits } = env, [a, b = a, c = b, e = c] = q, col = d.color, text = d.text ?? '', size = d.size ?? 14;
  const tint = alpha(d.fillColor ? ink(d.fillColor) : col, d.fill ?? 0.13), out: Shape[] = [], put = (...s: Shape[]) => { out.push(...s); };
  const reach = (p: XY, r: XY, lo: number, hi: number) => { const s = clip(p, r, w, h, lo, hi, 20); if (s) put({ at: s }); };
  const area = (at: XY[], more = {}) => put({ at, close: true, fill: tint, solid: true, ...more });
  const levels = levelsOf(d).filter((l) => !l.off).sort((m, n) => m.v - n.v), shade = (l: { color?: string }) => (l.color ? ink(l.color) : col);
  const say = (s: string, x: number, y: number, color: string) => { if (!d.plain) put({ say: s, x, y, fg: color }); };
  const pill = (s: string, x: number, y: number, bg: string, fg = C.ground) => put({ say: s, x, y, bg, fg, align: 'center' });
  const between = (i: number, p1 = d.pts[0], p2 = d.pts[1]) => p1.p + (p2.p - p1.p) * i;
  const bars = () => Math.round(env.index(d.pts[1].t) - env.index(d.pts[0].t));
  const candle = (i: number, o: number, hi: number, lo: number, cl: number) => {
    const x = env.x(i), half = Math.max(1, (env.x(i + 1) - x) * 0.35), color = cl >= o ? C.up : C.down, yo = env.y(o), yc = env.y(cl);
    put({ at: [{ x, y: env.y(hi) }, { x, y: env.y(lo) }], color: alpha(color, 0.7), width: 1, dash: [] },
      { at: corners({ x: x - half, y: yo }, { x: x + half, y: Math.abs(yc - yo) < 1 ? yo + 1 : yc }), close: true, fill: alpha(color, 0.5), solid: true, width: 0 });
  };

  switch (d.tool) {
    // Lines
    case 'trend': case 'hseg': put({ at: ends(d, a, b, w) }); break;
    case 'arrow': put({ at: [a, b] }, arrowHead(a, b, 9 + d.width * 2)); break;
    case 'ray': reach(a, b, 0, 1e6); break;
    case 'extended': reach(a, b, -1e6, 1e6); break;
    case 'hline': put({ at: [{ x: 0, y: a.y }, { x: w, y: a.y }] }); if (!d.plain) put({ say: fmt(d.pts[0].p, digits), x: 8, y: a.y - 13, bg: C.panel, fg: col }); break;
    case 'hray': put({ at: [a, { x: Math.max(w, a.x), y: a.y }] }); break;
    case 'vline': put({ at: [{ x: a.x, y: 0 }, { x: a.x, y: h }] }); break;
    case 'cross': put({ at: [{ x: 0, y: a.y }, { x: w, y: a.y }] }, { at: [{ x: a.x, y: 0 }, { x: a.x, y: h }] }); break;
    case 'info': case 'angle': {
      const deg = (Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI;
      put({ at: [a, b] });
      if (d.tool === 'angle') {
        put({ at: [a, { x: a.x + 60, y: a.y }], width: 1, dash: [3, 4] }, { at: sweep(a, 34, 34, 0, (-deg * Math.PI) / 180, 20), width: 1, dash: [] });
        put({ say: `${deg.toFixed(1)}°`, x: a.x + 42, y: a.y + (deg >= 0 ? -10 : 12), fg: col });
      } else {
        const diff = d.pts[1].p - d.pts[0].p;
        pill(`${signed(diff, digits)} (${pct(diff / d.pts[0].p)})  ${Math.abs(bars())} bars  ${span(d.pts[1].t - d.pts[0].t)}  ${deg.toFixed(1)}°`, b.x, b.y + (diff >= 0 ? -20 : 20), C.panel, C.text);
      }
      break;
    }
    // Channels
    case 'channel': case 'flat': case 'fibchannel': {
      if (d.tool === 'flat') {
        const [l, r] = ends(d, a, b, w); area([l, r, { x: r.x, y: c.y }, { x: l.x, y: c.y }], { width: 0 });
        put({ at: [l, r] }, { at: [{ x: l.x, y: c.y }, { x: r.x, y: c.y }] }); break;
      }
      const base = a.x === b.x ? a.y : a.y + ((b.y - a.y) / (b.x - a.x)) * (c.x - a.x), drop = { x: 0, y: c.y - base }, [l, r] = ends(d, a, b, w);
      if (d.tool === 'fibchannel') levels.forEach((lv, i) => {
        const at: [XY, XY] = [add(l, drop, lv.v), add(r, drop, lv.v)], prev = levels[i - 1];
        if (prev) put({ at: [...at, add(r, drop, prev.v), add(l, drop, prev.v)], close: true, fill: alpha(shade(lv), 0.07), width: 0 });
        put({ at, color: shade(lv) }); say(`${lv.v}`, Math.max(4, l.x + 4), at[0].x < 0 ? mix(...at).y : at[0].y - 8, shade(lv));
      });
      else {
        area([l, r, add(r, drop), add(l, drop)], { width: 0 });
        put({ at: [l, r] }, { at: [add(l, drop), add(r, drop)] }, { at: [add(l, drop, 0.5), add(r, drop, 0.5)], width: 1, dash: [5, 4], color: alpha(col, 0.7) });
      }
      break;
    }
    case 'disjoint': { const [l, r] = a.x <= b.x ? [a, b] : [b, a], [l2, r2] = c.x <= e.x ? [c, e] : [e, c]; area([l, r, r2, l2], { width: 0 }); put({ at: [a, b] }, { at: [c, e] }); break; }
    case 'regression': {
      const i0 = Math.max(0, Math.ceil(Math.min(env.index(d.pts[0].t), env.index(d.pts[1].t)))), i1 = Math.min(env.shown - 1, Math.floor(Math.max(env.index(d.pts[0].t), env.index(d.pts[1].t))));
      const fit = regress(env.bars, i0, i1);
      if (!fit) { put({ at: [a, b], dash: [3, 4] }); break; }
      const row = (k: number) => ends(d, { x: env.x(i0), y: env.y(fit.at(i0) + k * fit.dev) }, { x: env.x(i1), y: env.y(fit.at(i1) + k * fit.dev) }, w), hi = row(2), mid = row(0), lo = row(-2);
      area([...hi, lo[1], lo[0]], { width: 0 });
      put({ at: hi }, { at: lo }, { at: mid, width: 1, dash: [5, 4] }); say(`R ${fit.r.toFixed(2)}`, lo[0].x + 4, lo[0].y + 12, col);
      break;
    }
    case 'pitchfork': case 'schiff': case 'schiff2': case 'inside': {
      const mid = mix(b, c), half = mix(a, b);
      const from = d.tool === 'schiff' ? { x: a.x, y: half.y } : d.tool === 'schiff2' ? half : d.tool === 'inside' ? mid : a;
      const dir = d.tool === 'inside' ? sub(c, half) : sub(mid, from);
      const far = (p: XY) => (Math.hypot(dir.x, dir.y) ? add(p, dir, (w + h) * 3 / Math.hypot(dir.x, dir.y)) : p);
      put({ at: [b, far(b), far(c), c], close: true, fill: tint, solid: true, width: 0 }, { at: [a, b, c], width: 1, dash: [3, 4] }, { at: [from, far(mid)] });
      for (const p of [b, c]) { const inner = mix(mid, p); put({ at: [p, far(p)] }, { at: [inner, far(inner)], width: 1, color: alpha(col, 0.55) }); }
      break;
    }
    // Fibonacci
    case 'fib': case 'fibext': case 'premium': {
      const ext = d.tool === 'fibext', [p0, p1] = ext ? [b, c] : [a, b];
      const l = d.extendLeft ? 0 : Math.min(p0.x, p1.x), r = d.extend ? Math.max(w, p0.x, p1.x) : Math.max(p0.x, p1.x);
      const price = (v: number) => (ext ? d.pts[2 % d.pts.length].p + (d.pts[1].p - d.pts[0].p) * v : between(1 - v));
      const y = (v: number) => (ext ? c.y + (b.y - a.y) * v : b.y + (a.y - b.y) * v);
      if (d.tool === 'premium') {
        const top = Math.min(a.y, b.y), base = Math.max(a.y, b.y), at = (v: number) => base + (top - base) * v, eq = levels.filter((v) => v.v > 0 && v.v < 1);
        const hi = Math.max(d.pts[0].p, d.pts[1].p), lo = Math.min(d.pts[0].p, d.pts[1].p);
        put({ at: corners({ x: l, y: top }, { x: r, y: at(0.5) }), close: true, fill: alpha(C.down, 0.1), solid: true, width: 0 }, { at: corners({ x: l, y: at(0.5) }, { x: r, y: base }), close: true, fill: alpha(C.up, 0.1), solid: true, width: 0 });
        put({ at: [{ x: l, y: top }, { x: r, y: top }], color: C.down }, { at: [{ x: l, y: base }, { x: r, y: base }], color: C.up });
        for (const v of eq) { put({ at: [{ x: l, y: at(v.v) }, { x: r, y: at(v.v) }], color: shade(v), dash: [5, 4] }); say(`${v.v === 0.5 ? 'Equilibrium' : v.v}  ${fmt(lo + (hi - lo) * v.v, digits)}`, Math.max(0, l) + 4, at(v.v) - 9, shade(v)); }
        say('Premium', Math.max(0, l) + 4, top + 11, C.down); say('Discount', Math.max(0, l) + 4, base - 11, C.up);
        break;
      }
      put({ at: ext ? [a, b, c] : [a, b], width: 1, dash: [3, 4] });
      levels.forEach((lv, i) => {
        if (i) put({ at: corners({ x: l, y: y(levels[i - 1].v) }, { x: r, y: y(lv.v) }), close: true, fill: alpha(shade(lv), i % 2 ? 0.05 : 0.1), width: 0 });
        put({ at: [{ x: l, y: y(lv.v) }, { x: r, y: y(lv.v) }], color: shade(lv) });
        say(`${lv.v}  ${fmt(price(lv.v), digits)}`, Math.max(0, l) + 4, y(lv.v) - 8, shade(lv));
      });
      break;
    }
    case 'fibtime':
      put({ at: [a, b], width: 1, dash: [3, 4] });
      for (const lv of levels) { const x = a.x + (b.x - a.x) * lv.v; if (x < -5 || x > w + 5) continue; put({ at: [{ x, y: 0 }, { x, y: h }], color: shade(lv) }); say(`${lv.v}`, x + 4, h - 12, shade(lv)); }
      break;
    case 'fibfan':
      put({ at: corners(a, b), close: true, width: 1, color: alpha(col, 0.4) });
      for (const lv of levels) for (const p of lv.v === 1 ? [b] : [{ x: b.x, y: a.y + (b.y - a.y) * lv.v }, { x: a.x + (b.x - a.x) * lv.v, y: b.y }]) {
        const s = clip(a, p, w, h, 0, 1e6, 20); if (s) put({ at: s, color: shade(lv) });
        say(`${lv.v}`, p.x + 4, p.y, shade(lv));
      }
      break;
    case 'fibarc': case 'fibcircle': {
      const full = d.tool === 'fibcircle', o = full ? a : b, r = dist(a, b), turn = Math.atan2(a.y - b.y, a.x - b.x);
      put({ at: [a, b], width: 1, dash: [3, 4] });
      for (const lv of levels) {
        put({ at: full ? sweep(o, r * lv.v, r * lv.v) : sweep(o, r * lv.v, r * lv.v, turn - Math.PI / 2, turn + Math.PI / 2), color: shade(lv) });
        const p = full ? { x: o.x, y: o.y - r * lv.v } : mix(b, a, lv.v); say(`${lv.v}`, p.x + 4, p.y - 7, shade(lv));
      }
      break;
    }
    case 'fibspiral': {
      const r = dist(a, b), turn = Math.atan2(b.y - a.y, b.x - a.x), at: XY[] = [], phi = (1 + Math.sqrt(5)) / 2;
      for (let t = -Math.PI * 5; r && t < Math.PI * 6; t += 0.08) { const m = r * phi ** ((2 * t) / Math.PI); at.push({ x: a.x + m * Math.cos(turn - t), y: a.y + m * Math.sin(turn - t) }); if (m > (w + h) * 3) break; }
      put({ at: [a, b], width: 1, dash: [3, 4] }, { at });
      break;
    }
    case 'fibwedge': {
      const r = dist(a, b), t0 = Math.atan2(b.y - a.y, b.x - a.x), raw = Math.atan2(c.y - a.y, c.x - a.x) - t0, turn = Math.atan2(Math.sin(raw), Math.cos(raw));
      put({ at: [b, a, { x: a.x + r * Math.cos(t0 + turn), y: a.y + r * Math.sin(t0 + turn) }] });
      for (const lv of levels) { const at = sweep(a, r * lv.v, r * lv.v, t0, t0 + turn, 40); put({ at, color: shade(lv) }); say(`${lv.v}`, at[0].x + 4, at[0].y - 7, shade(lv)); }
      break;
    }
    case 'pitchfan':
      put({ at: [b, c], width: 1, dash: [3, 4] });
      for (const lv of levels) { const p = mix(b, c, lv.v), s = clip(a, p, w, h, 0, 1e6, 20); if (s) put({ at: s, color: shade(lv) }); say(`${lv.v}`, p.x + 5, p.y - 7, shade(lv)); }
      break;
    // Shapes
    case 'rect': { const r = rectOf(d, q, w); area(corners({ x: r.left, y: r.top }, { x: r.right, y: r.bottom })); break; }
    case 'path': case 'polyline':
      if (d.closed) area(q);
      else { put({ at: q }); if (d.tool === 'path' && q.length > 1) { let k = q.length - 2; while (k > 0 && dist(q[k], q[q.length - 1]) < 2) k--; put(arrowHead(q[k], q[q.length - 1], 9 + d.width * 2)); } }
      break;
    case 'brush': put({ at: q }); break;
    case 'rotrect': {
      const len = dist(a, b), n = len ? { x: -(b.y - a.y) / len, y: (b.x - a.x) / len } : { x: 0, y: 0 }, k = (c.x - a.x) * n.x + (c.y - a.y) * n.y;
      area([a, b, add(b, n, k), add(a, n, k)]); break;
    }
    case 'circle': area(sweep(a, dist(a, b), dist(a, b))); break;
    case 'ellipse': area(sweep(mix(a, b), Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2)); break;
    case 'triangle': area([a, b, c]); break;
    case 'curve': put({ at: bezier([a, sub(add(c, c), mix(a, b)), b]) }); break;
    case 'curve2': put({ at: bezier([a, c, e, b]) }); break;
    case 'arc': {
      const o = centre(a, b, c);
      if (!o) { put({ at: [a, b] }); break; }
      const angle = (p: XY) => Math.atan2(p.y - o.y, p.x - o.x), turn = (t: number) => ((t % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const s = angle(a), toB = turn(angle(b) - s), r = dist(o, a);
      put({ at: sweep(o, r, r, s, turn(angle(c) - s) < toB ? s + toB : s + toB - Math.PI * 2) });
      break;
    }
    // Text and marks
    case 'text':
      put({ say: text || 'Text', x: a.x, y: a.y, size, fg: col, grab: true, bg: d.boxed ? C.panel : undefined });
      if (active) { const half = size / 2 + 4; put({ at: corners({ x: a.x, y: a.y - half }, { x: a.x + Math.max(24, roughWidth(text || 'Text', size) + 12), y: a.y + half }), close: true, width: 1, dash: [] }); }
      break;
    case 'note': put({ at: sweep(a, 5, 5, 0, Math.PI * 2, 20), close: true, fill: col, solid: true, width: 0 }, { at: [a, { x: a.x, y: a.y - 16 }], width: 1, dash: [] }, { say: text || 'Note', x: a.x - 8, y: a.y - 26, size, bg: C.panel, fg: col, grab: true }); break;
    case 'comment': put({ at: [a, { x: a.x + 6, y: a.y - 18 }, { x: a.x + 18, y: a.y - 18 }], close: true, fill: col, solid: true, width: 0 }, { say: text || 'Comment', x: a.x + 3, y: a.y - 24, size, bg: col, fg: C.ground, grab: true }); break;
    case 'callout': put({ at: [a, b] }, { at: sweep(a, 3, 3, 0, Math.PI * 2, 16), close: true, fill: col, width: 0 }, { say: text || 'Callout', x: b.x, y: b.y, size, bg: col, fg: C.ground, align: 'center', grab: true }); break;
    case 'pricenote': put({ at: [a, b], width: 1 }, { at: sweep(a, 3, 3, 0, Math.PI * 2, 16), close: true, fill: col, width: 0 }, { say: [fmt(d.pts[0].p, digits), text].filter(Boolean).join('  '), x: b.x, y: b.y, size, bg: col, fg: C.ground, align: 'center', grab: true }); break;
    case 'signpost': put({ at: [a, { x: a.x, y: a.y - 50 }], width: 1 }, { at: sweep(a, 3, 3, 0, Math.PI * 2, 16), close: true, fill: col, width: 0 }, { say: text || 'Event', x: a.x, y: a.y - 60, size, bg: col, fg: C.ground, align: 'center', grab: true }); break;
    case 'flag': put({ at: [a, { x: a.x, y: a.y - 28 }], dash: [] }, { at: [{ x: a.x, y: a.y - 28 }, { x: a.x + 18, y: a.y - 22 }, { x: a.x, y: a.y - 15 }], close: true, fill: col, solid: true, width: 0 }); if (text) put({ say: text, x: a.x + 18, y: a.y - 22, size, fg: col, grab: true }); break;
    case 'up': case 'down': {
      const s = d.tool === 'up' ? 1 : -1, m = (x: number, y: number) => ({ x: a.x + x, y: a.y + s * y });
      put({ at: [m(0, 3), m(8, 13), m(3, 13), m(3, 23), m(-3, 23), m(-3, 13), m(-8, 13)], close: true, fill: col, solid: true, width: 0 });
      if (text) put({ say: text, x: a.x, y: a.y + s * 34, size, fg: col, align: 'center', grab: true });
      break;
    }
    // Measure and project
    case 'long': case 'short': {
      const entry = d.pts[0].p, reward = Math.abs(d.pts[1].p - entry), risk = Math.abs(d.pts[2].p - entry), cash = env.account * env.risk / 100, r = risk ? reward / risk : 0, mid = (a.x + b.x) / 2;
      put({ at: corners(a, b), close: true, fill: alpha(C.up, 0.16), solid: true, width: 0 }, { at: corners(a, { x: b.x, y: c.y }), close: true, fill: alpha(C.down, 0.16), solid: true, width: 0 });
      put({ at: [a, { x: b.x, y: a.y }], color: C.text, width: 1, dash: [] });
      const outer = (y: number) => (y < a.y ? y - 14 : y + 14);
      if (active) {
        pill(`Target ${fmt(d.pts[1].p, digits)}  ${pct(reward / entry)}  ${signed(reward, digits)}  +$${fmt(cash * r, 2)}`, mid, outer(b.y), C.up);
        pill(`Stop ${fmt(d.pts[2].p, digits)}  ${pct(-risk / entry)}  ${signed(-risk, digits)}  −$${fmt(cash, 2)}`, mid, outer(c.y), C.down);
        pill(`${risk ? `1 : ${r.toFixed(2)}` : '–'}  Entry ${fmt(entry, digits)}${env.dollars && risk ? `  Size ${fmt(cash / risk, 4)}` : ''}`, mid, a.y, C.panel, C.text);
      }
      break;
    }
    case 'pricerange': case 'daterange': case 'range': case 'measure': {
      const diff = d.pts[1].p - d.pts[0].p, tone = d.tool === 'daterange' ? C.sky : diff >= 0 ? C.up : C.down, m = mix(a, b), line = (p: XY, r: XY) => put({ at: [p, r], color: tone, width: 1, dash: [] }, { ...arrowHead(p, r, 7), color: tone, width: 1 });
      put({ at: corners(a, b), close: true, fill: alpha(tone, 0.16), solid: true, width: 0 });
      if (d.tool !== 'daterange') line({ x: m.x, y: a.y }, { x: m.x, y: b.y });
      if (d.tool === 'daterange' || d.tool === 'range') line({ x: a.x, y: m.y }, { x: b.x, y: m.y });
      const move = `${signed(diff, digits)} (${pct(diff / d.pts[0].p)})`, time = `${Math.abs(bars())} bars  ${span(d.pts[1].t - d.pts[0].t)}`;
      pill(d.tool === 'pricerange' ? move : d.tool === 'daterange' ? time : `${move}  ${time}`, m.x, b.y + (b.y <= a.y ? -16 : 16), tone);
      break;
    }
    case 'forecast': {
      const diff = d.pts[1].p - d.pts[0].p, tone = diff >= 0 ? C.up : C.down, i0 = Math.floor(env.index(d.pts[0].t)) + 1, i1 = Math.floor(env.index(d.pts[1].t));
      let state = '';
      for (let i = Math.max(0, i0); i <= Math.min(i1, env.shown - 1); i++) if (diff >= 0 ? env.bars[i].high >= d.pts[1].p : env.bars[i].low <= d.pts[1].p) { state = 'reached'; break; }
      if (!state && env.shown - 1 >= i1) state = 'not reached';
      put({ at: [a, b], color: tone, width: 2, dash: [6, 4] }, { ...arrowHead(a, b, 11), color: tone, width: 2 });
      pill(`${fmt(d.pts[1].p, digits)}  ${pct(diff / d.pts[0].p)}  ${Math.abs(bars())} bars${state && `  ${state}`}`, b.x, b.y + (diff >= 0 ? -18 : 18), tone);
      break;
    }
    case 'bars': {
      if (!d.candles) { put({ at: corners({ x: a.x, y: 0 }, { x: b.x, y: h }), close: true, fill: alpha(C.sky, 0.12), width: 0 }); break; }
      const i0 = env.index(d.pts[0].t), p = d.pts[0].p;
      d.candles.forEach(([o, hi, lo, cl], k) => candle(i0 + k, p + o, p + hi, p + lo, p + cl));
      if (active) put({ at: corners({ x: a.x - 4, y: env.y(p + Math.max(...d.candles.map((k) => k[1]))) }, { x: env.x(i0 + d.candles.length - 1) + 4, y: env.y(p + Math.min(...d.candles.map((k) => k[2]))) }), close: true, solid: true, fill: alpha(C.sky, 0.06), color: C.sky, width: 1, dash: [4, 3] });
      break;
    }
    case 'ghost': {
      if (active) put({ at: q, color: C.muted, width: 1, dash: [3, 4] });
      let prev = d.pts[0].p, left = 600;
      for (let k = 1; k < d.pts.length; k++) {
        const i0 = Math.round(env.index(d.pts[k - 1].t)), n = Math.round(env.index(d.pts[k].t)) - i0, from = d.pts[k - 1].p, to = d.pts[k].p, wild = Math.max(Math.abs(to - from) / Math.max(1, n), Math.abs(to - from) * 0.04);
        for (let j = 1; j <= n && left > 0; j++, left--) {
          // Fixed by position in the drawing, so the made-up candles do not shimmer.
          const r = (m: number) => { const s = Math.sin((k * 97 + j) * m) * 43758.5453; return s - Math.floor(s); };
          const cl = j === n ? to : from + ((to - from) * j) / n + (r(12.9898) - 0.5) * wild * 1.6;
          candle(i0 + j, prev, Math.max(prev, cl) + r(78.233) * wild * 0.7, Math.min(prev, cl) - r(37.719) * wild * 0.7, cl); prev = cl;
        }
      }
      break;
    }
  }
  if (TOOLS[d.tool].label === 'line' && q.length > 1) {
    if (d.prices) d.pts.forEach((p, i) => pill(fmt(p.p, digits), q[i].x, q[i].y + (q[i].y <= q[1 - i].y ? -16 : 16), C.panel, col));
    if (d.stats && d.tool !== 'info') { const diff = d.pts[1].p - d.pts[0].p; pill(`${signed(diff, digits)} (${pct(diff / d.pts[0].p)})  ${Math.abs(bars())} bars  ${span(d.pts[1].t - d.pts[0].t)}`, (a.x + b.x) / 2, Math.max(a.y, b.y) + 34, C.panel, C.text); }
  }
  return out;
}
function arrowHead(a: XY, b: XY, size: number) {
  const t = Math.atan2(b.y - a.y, b.x - a.x), p = (s: number) => ({ x: b.x - size * Math.cos(t + s), y: b.y - size * Math.sin(t + s) });
  return { at: [p(-0.5), b, p(0.5)], dash: [] as number[] };
}
/** Least-squares line through closes, with the spread around it and Pearson's R. */
export function regress(bars: Bar[], i0: number, i1: number) {
  const n = i1 - i0 + 1;
  if (n < 3) return null;
  let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0;
  const base = bars[i0].close;
  for (let i = 0; i < n; i++) { const y = bars[i0 + i].close - base; sx += i; sy += y; sxy += i * y; sxx += i * i; syy += y * y; }
  const vx = n * sxx - sx * sx, vy = n * syy - sy * sy, cov = n * sxy - sx * sy, m = cov / vx, k = (sy - m * sx) / n;
  let e = 0;
  for (let i = 0; i < n; i++) e += (bars[i0 + i].close - base - m * i - k) ** 2;
  return { at: (i: number) => base + k + m * (i - i0), dev: Math.sqrt(e / n), r: vy > 0 ? cov / Math.sqrt(vx * vy) : 0 };
}

// ---------- editing ----------

/** Keep a drawing valid after point `k` moved: level segments stay level, stops and targets stay on their side of the entry. */
export function tidy(d: Drawing, k: number, old: Point[] = d.pts): Drawing {
  if (d.tool === 'hseg') return { ...d, pts: d.pts.map((p) => ({ ...p, p: d.pts[k].p })) };
  if (d.tool !== 'long' && d.tool !== 'short') return d;
  const s = d.tool === 'long' ? 1 : -1, clamp = (v: number, lo: number, hi: number) => Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), v));
  let [e, t, x] = d.pts;
  if (k === 0) e = { ...e, p: clamp(e.p, t.p, x.p) };
  if (k === 1 && (t.p - e.p) * s < 0) t = { ...t, p: e.p };
  if (k === 2 && (e.p - x.p) * s < 0) x = { ...x, p: e.p };
  const end = k === 2 ? old[1].t : t.t;
  return { ...d, pts: [e, { ...t, t: end }, { ...x, t: end }] };
}
const BOXED = ['rect', 'ellipse', 'premium', 'pricerange', 'daterange', 'range'];
/** Which corner each box handle moves, as [time from point, price from point]. Edges move one of the two. */
const GRIPS: [number | null, number | null][] = [[0, 0], [1, 1], [1, 0], [0, 1], [0, null], [1, null], [null, 0], [null, 1]];

/** Move handle `k` to a new time and price. */
export function dragHandle(d: Drawing, k: number, at: Point): Drawing {
  if (BOXED.includes(d.tool)) {
    const [t, p] = GRIPS[k];
    return { ...d, pts: d.pts.map((o, i) => ({ t: i === t ? at.t : o.t, p: i === p ? at.p : o.p })) };
  }
  const pts = [...d.pts];
  if (d.tool === 'hline') pts[0] = { ...pts[0], p: at.p };
  // The far side of a channel is stored as one point it passes through.
  else if (d.tool === 'channel' && k > 2) pts[2] = at;
  else pts[k] = (d.tool === 'long' || d.tool === 'short') && k === 2 ? { t: pts[2].t, p: at.p } : at;
  return tidy({ ...d, pts }, k);
}
const LINEAR = ['trend', 'arrow', 'ray', 'extended', 'info', 'angle', 'path', 'polyline', 'channel'], EVEN = ['rect', 'ellipse'];
/** What Shift does to point `k` of a drawing: which point it lines up with, and whether as a line or as a square. */
export function guide(d: Drawing, k: number): { from: Point; even: boolean } | null {
  if (EVEN.includes(d.tool)) { if (k > 3) return null; const [t, p] = GRIPS[k]; return { from: { t: d.pts[1 - t!].t, p: d.pts[1 - p!].p }, even: true }; }
  if (!LINEAR.includes(d.tool) || (d.tool === 'channel' && k > 1)) return null;
  const from = d.pts[k ? k - 1 : 1];
  return from ? { from, even: false } : null;
}
/** Turns a pointer position into one level with, straight above, or at 45° to `a`. `snap` puts x on a candle first, so the angle stays exact. */
export function straighten(a: XY, p: XY, even: boolean, snap: (x: number) => number): XY {
  const dx = p.x - a.x, dy = p.y - a.y, turn = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  if (!even && turn % 4 === 0) return { x: p.x, y: a.y };
  if (!even && turn % 2 === 0) return { x: a.x, y: p.y };
  const x = snap(a.x + Math.max(Math.abs(dx), Math.abs(dy)) * (dx < 0 ? -1 : 1));
  return { x, y: a.y + Math.abs(x - a.x) * (dy < 0 ? -1 : 1) };
}
/** Cuts a stroke where the eraser touches it. Returns the pieces left, or null when it missed. */
export function erase(q: XY[], p: XY, reach: number): number[][] | null {
  const out: number[][] = [];
  let run: number[] = [], hit = false;
  for (let i = 1; i < q.length; i++) {
    if (segDist(p, q[i - 1], q[i]) < reach) { hit = true; if (run.length) out.push(run); run = []; }
    else { if (!run.length) run.push(i - 1); run.push(i); }
  }
  if (run.length) out.push(run);
  return hit ? out : null;
}
export function handleCursor(d: Drawing, k: number, q: XY[]) {
  if (d.tool === 'hline' || ((d.tool === 'long' || d.tool === 'short') && k === 2)) return 'ns-resize';
  if (!BOXED.includes(d.tool)) return 'grab';
  if (k > 3) return k < 6 ? 'ew-resize' : 'ns-resize';
  const falling = (q[1].x - q[0].x) * (q[1].y - q[0].y) > 0;
  return falling === k < 2 ? 'nwse-resize' : 'nesw-resize';
}
/** Fib swings swap ends. A long becomes a short with the same distances, and back. */
export function reverse(d: Drawing): Drawing {
  if (d.tool !== 'long' && d.tool !== 'short') return { ...d, pts: [...d.pts].reverse() };
  const e = d.pts[0].p;
  return { ...d, tool: d.tool === 'long' ? 'short' : 'long', pts: d.pts.map((p) => ({ ...p, p: 2 * e - p.p })) };
}
/** Whether any edge of a drawing passes through a selection box. */
export function touches(d: Drawing, q: XY[], env: Env, a: XY, b: XY) {
  return shapesOf(d, q, env).some((s) => ('say' in s ? !!s.grab && s.x >= a.x && s.x <= b.x && s.y >= a.y && s.y <= b.y
    : s.at.some((p, i) => { const o = s.at[i ? i - 1 : s.close ? s.at.length - 1 : 0]; return !!clip(sub(o, a), sub(p, a), b.x - a.x, b.y - a.y) || (p.x >= a.x && p.x <= b.x && p.y >= a.y && p.y <= b.y); })));
}
/** Tools where the price of a point says nothing: marks in time, and loose text. */
const PRICELESS = ['vline', 'daterange', 'fibtime', 'text', 'note', 'comment'];
/** The prices a selected drawing marks on the price scale, each with its colour. */
export function priceMarks(d: Drawing): { p: number; color: string }[] {
  if (PRICELESS.includes(d.tool)) return [];
  const own = ink(d.color);
  if (d.tool === 'long' || d.tool === 'short') return d.pts.map(({ p }, i) => ({ p, color: [own, C.up, C.down][i] }));
  let prices = [...new Set((d.tool === 'hline' ? d.pts.slice(0, 1) : d.pts).map((x) => x.p))];
  // A long path would fill the scale, so only its highest and lowest are marked.
  if (prices.length > 4) prices = [prices.reduce((a, b) => Math.max(a, b)), prices.reduce((a, b) => Math.min(a, b))];
  return prices.map((p) => ({ p, color: own }));
}
/** Screen positions of the grab handles. */
export function handles(d: Drawing, q: XY[], w: number): XY[] {
  if (d.locked || d.tool === 'brush' || d.tool === 'bars' || (TOOLS[d.tool].label === 'own' && q.length < 2)) return [];
  if (d.tool === 'long' || d.tool === 'short') return [q[0], { x: q[1].x, y: q[1].y }, { x: q[0].x, y: q[2].y }];
  if (d.tool === 'hline') return [{ x: w * 0.6, y: q[0].y }];
  if (BOXED.includes(d.tool)) return GRIPS.map(([t, p]) => ({ x: t === null ? (q[0].x + q[1].x) / 2 : q[t].x, y: p === null ? (q[0].y + q[1].y) / 2 : q[p].y }));
  if (d.tool === 'channel' && q.length > 2 && q[0].x !== q[1].x) { const drop = q[2].y - q[0].y - ((q[1].y - q[0].y) / (q[1].x - q[0].x)) * (q[2].x - q[0].x); return [...q, { x: q[0].x, y: q[0].y + drop }, { x: q[1].x, y: q[1].y + drop }]; }
  return q;
}
export function hitBody(raw: Drawing, q: XY[], p: XY, env: Env): boolean {
  const near = env.touch ? 14 : 6, d = worded(raw, env), l = labelAt(d, q, env.w, env.h, roughWidth(d.text ?? '', d.size ?? LABEL_SIZE));
  if (l) {
    const dx = p.x - l.x, dy = p.y - l.y, c = Math.cos(l.angle), s = Math.sin(l.angle);
    if (Math.abs(dx * c + dy * s) < l.w / 2 + 4 && Math.abs(dy * c - dx * s) < l.h / 2 + 4) return true;
  }
  return shapesOf(d, q, env).some((s) => {
    if ('say' in s) {
      if (!s.grab) return false;
      const size = s.size ?? 12, w = roughWidth(s.say, size) + 12, x = s.align === 'center' ? s.x - w / 2 : s.x;
      return p.x > x - 2 && p.x < x + w + 2 && Math.abs(p.y - s.y) < size / 2 + 6;
    }
    if (s.solid && inside(p, s.at)) return true;
    if (s.width === 0 && s.solid !== true) return false;
    return s.at.some((b, i) => segDist(p, s.at[i ? i - 1 : s.close ? s.at.length - 1 : 0], b) < near);
  });
}

export function paint(ctx: CanvasRenderingContext2D, raw: Drawing, q: XY[], env: Env, state: 'selected' | 'hover' | null) {
  const { w, h } = env, active = state !== null, d = worded({ ...raw, color: ink(raw.color) }, env);
  ctx.save();
  ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const dash = d.dash === 'dashed' ? [d.width * 2 + 4, d.width * 2 + 3] : d.dash === 'dotted' ? [0.1, d.width * 2 + 1] : [];
  const font = `600 ${d.size ?? LABEL_SIZE}px ${FONT}`;
  ctx.font = font;
  const tag = d.text ? labelAt(d, q, w, h, ctx.measureText(d.text).width) : null;
  const trace = (at: XY[], close?: boolean) => { ctx.beginPath(); at.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); if (close) ctx.closePath(); };
  /** Leave a gap in the line where the label sits. */
  const gap = () => {
    if (!tag?.on) return;
    const c = Math.cos(tag.angle), s = Math.sin(tag.angle), a = tag.w / 2 + 6, b = tag.h / 2 + 3;
    trace([[-a, -b], [a, -b], [a, b], [-a, b]].map(([x, y]) => ({ x: tag.x + x * c - y * s, y: tag.y + x * s + y * c })), true);
    ctx.rect(-30, -30, w + 60, h + 60); ctx.clip('evenodd');
  };
  ctx.save();
  if (TOOLS[d.tool].label === 'line') gap();
  // A position's labels cover candles, so they wait for a click. Passing over it is not enough.
  const full = d.tool === 'long' || d.tool === 'short' ? state === 'selected' : active;
  for (const s of shapesOf(d, q, env, full)) {
    if ('say' in s) {
      ctx.font = `${s.size ? 600 : 500} ${s.size ?? 12}px ${FONT}`;
      const tw = ctx.measureText(s.say).width + 12, x = s.align === 'center' ? s.x - tw / 2 : s.x, half = (s.size ?? 12) / 2 + 4;
      if (s.bg) { ctx.fillStyle = s.bg; ctx.beginPath(); ctx.roundRect(x, s.y - half, tw, half * 2, 3); ctx.fill(); }
      ctx.fillStyle = s.fg ?? d.color; ctx.fillText(s.say, x + 6, s.y + 0.5);
      continue;
    }
    const width = s.width ?? d.width;
    if (s.at.length < 2) continue;
    trace(s.at, s.close);
    if (s.fill) { ctx.fillStyle = s.fill; ctx.fill(); }
    if (width) { ctx.strokeStyle = s.color ?? d.color; ctx.lineWidth = width; ctx.setLineDash(s.dash ?? dash); ctx.globalAlpha = d.opacity ?? 1; ctx.stroke(); ctx.globalAlpha = 1; }
  }
  if (d.tool === 'rect' && d.mid) {
    const r = rectOf(d, q, w), y = (r.top + r.bottom) / 2;
    gap(); trace([{ x: r.left, y }, { x: r.right, y }]); ctx.strokeStyle = d.color; ctx.lineWidth = 1; ctx.setLineDash([5, 4]); ctx.stroke();
  }
  ctx.restore();
  if (tag) {
    ctx.save(); ctx.translate(tag.x, tag.y); ctx.rotate(tag.angle);
    ctx.font = font; ctx.fillStyle = d.color; ctx.textAlign = 'center'; ctx.fillText(d.text!, 0, 0.5); ctx.restore();
  }
  ctx.setLineDash([]);
  if (active && d.tool !== 'measure') for (const [i, p] of handles(d, q, w).entries()) {
    ctx.beginPath(); if (BOXED.includes(d.tool) && i > 3) ctx.rect(p.x - (env.touch ? 5 : 3.5), p.y - (env.touch ? 5 : 3.5), env.touch ? 10 : 7, env.touch ? 10 : 7); else ctx.arc(p.x, p.y, env.touch ? 7 : 5, 0, Math.PI * 2);
    ctx.fillStyle = C.ground; ctx.fill(); ctx.strokeStyle = state === 'selected' ? C.accent : C.muted; ctx.lineWidth = 1.5; ctx.stroke();
  }
  ctx.restore();
}

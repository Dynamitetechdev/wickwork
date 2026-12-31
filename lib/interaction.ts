import { canAlert } from './alerts.ts';
import { dragHandle, erase, guide, handleCursor, handles, hitBody, paint, priceMarks, reverse, straighten, tidy, touches, type Env, type XY } from './drawings.ts';
import type { ChartEngine } from './engine.ts';
import { atr } from './indicators.ts';
import { MAC, modKey } from './keys.ts';
import { uid, useSession, useSettings } from './store.ts';
import { applyStyle, familyOf } from './styles.ts';
import { getSymbol } from './symbols.ts';
import { C, DRAW_COLORS, alpha } from './theme.ts';
import { PRESETS, TOOLS, nameOf, startText } from './tools.ts';
import type { Drawing, Point, Style, ToolId } from './types.ts';

type Moving = { d: Drawing; idx: number[]; ys: number[] };
/** What the pressed pointer is doing. Null while it only hovers. */
type Drag =
  | { kind: 'create'; d: Drawing; from: XY; moved: boolean; first: boolean }
  | { kind: 'brush'; d: Drawing }
  | { kind: 'place'; d: Drawing }
  /** `cut` is set once part of a stroke has gone, so one sweep undoes in one step. */
  | { kind: 'erase'; cut?: boolean }
  /** Pressed, with nothing to drag. */
  | { kind: 'held' }
  /** A finger moving the crosshair to where the next point should go. */
  | { kind: 'aim'; from: XY; base: XY | null; moved: boolean }
  | { kind: 'box'; from: XY; to: XY; keep: string[] }
  | { kind: 'reshape'; d: Drawing; handle: number; from: XY; off: XY; moved: boolean }
  | { kind: 'move'; items: Moving[]; from: XY; moved: boolean; hit: Drawing; /** What was selected before the press. */ was: string[]; /** Dragging leaves the originals behind. */ clone: boolean; shift: boolean }
  | { kind: 'level'; id: string; price: number };

const ses = useSession, cfg = useSettings;
const LONG_PRESS = 500, DOUBLE_TAP = 320, SLOP = 3, TOUCH_SLOP = 8;
const far = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

/** Every way of touching a drawing goes through here: pointer, keyboard, menus and the toolbar. */
export class DrawingController {
  drag: Drag | null = null;
  pointer: XY | null = null;
  private draft: Drawing | null = null;
  private measure: Drawing | null = null;
  private hover: string | null = null;
  private undoStack: Drawing[][] = [];
  private redoStack: Drawing[][] = [];
  private lastEdit = '';
  private clip: { symbol: string; anchor: number; items: { d: Drawing; q: XY[] }[]; times: number } | null = null;
  private press: ReturnType<typeof setTimeout> | undefined;
  private bar: HTMLElement | null = null;
  /** The last press came from a finger, which needs bigger targets and never hovers. */
  touch = false;
  /** Where a finger has moved the crosshair to, and whether the next tap puts a point there. */
  private aim: XY | null = null;
  private aimed = false;
  /** A press that has not moved yet, so it may turn out to be a tap. */
  private tap: { p: XY; hit: Drawing | null; at: number } | null = null;
  /** Shift and Command (Control on Windows) as of the last pointer event. */
  private shift = false;
  private mod = false;
  private lastTap: { p: XY; at: number } | null = null;

  constructor(private e: ChartEngine) {}

  // ---------- list, history and selection ----------

  list() { return cfg.getState().drawings[this.e.symbol] ?? []; }
  private visible() { return cfg.getState().hideAll ? [] : this.list().filter((d) => !d.hidden && (!d.tfs || d.tfs.includes(this.e.tf))); }
  private locked(d: Drawing) { return !!d.locked || cfg.getState().lockAll; }
  picked() { const ids = ses.getState().selected; return this.list().filter((d) => ids.includes(d.id)); }
  select(ids: string[]) {
    const now = ses.getState().selected;
    if (ids.length !== now.length || ids.some((x, i) => x !== now[i])) ses.getState().set({ selected: ids, menu: null });
    this.e.repaint();
  }
  /** A click on one member of a group takes the whole group. */
  private mates(d: Drawing) { return d.group && !d.hidden ? this.visible().filter((x) => x.group === d.group).map((x) => x.id) : [d.id]; }

  private save(list: Drawing[], remember = true) {
    const old = this.list(), { alerts, set, drawings } = cfg.getState();
    if (remember) { this.undoStack.push(old); if (this.undoStack.length > 60) this.undoStack.shift(); this.redoStack = []; this.lastEdit = ''; }
    // Moving a line past the price is not the price crossing the line, so its alert starts watching afresh.
    const moved = alerts.some((a) => a.drawing) ? new Set(list.filter((d) => old.find((o) => o.id === d.id)?.pts !== d.pts).map((d) => d.id)) : null;
    set({ drawings: { ...drawings, [this.e.symbol]: list }, ...(moved?.size && { alerts: alerts.map((a) => (a.drawing && moved.has(a.drawing) ? { ...a, side: null } : a)) }) });
    this.e.repaint();
  }
  private travel(from: Drawing[][], to: Drawing[][]) {
    const list = from.pop();
    if (!list) return;
    to.push(this.list()); this.save(list, false); this.lastEdit = '';
    this.select(ses.getState().selected.filter((id) => list.some((d) => d.id === id)));
  }
  undo() { this.travel(this.undoStack, this.redoStack); }
  redo() { this.travel(this.redoStack, this.undoStack); }
  /** Takes changes made on another device into the undo history, so undoing here never undoes them there. */
  absorb(changes: Map<string, Drawing | null>) {
    const into = (list: Drawing[]) => { const have = new Set(list.map((d) => d.id)); return [...list.flatMap((d) => { const c = changes.get(d.id); return c === undefined ? [d] : c ? [c] : []; }), ...[...changes.values()].filter((d): d is Drawing => !!d && !have.has(d.id))]; };
    this.undoStack = this.undoStack.map(into); this.redoStack = this.redoStack.map(into); this.e.repaint();
  }
  reset() { this.cancel(); this.undoStack = []; this.redoStack = []; this.lastEdit = ''; }

  /** Edits in a row with the same `run` name, such as typing or dragging a slider, undo as one step. */
  change(ids: string[], f: (d: Drawing) => Drawing, run = '') {
    const key = run && `${ids.join()} ${run}`;
    this.save(this.list().map((d) => (ids.includes(d.id) ? f(d) : d)), !key || key !== this.lastEdit);
    this.lastEdit = key;
  }
  edit(ids: string[], patch: Partial<Drawing>, run = '') { this.change(ids, (d) => ({ ...d, ...patch }), run); }
  setPoint(id: string, k: number, pt: Point) { this.change([id], (d) => tidy({ ...d, pts: d.pts.map((p, i) => (i === k ? pt : p)) }, k, d.pts)); }
  style(ids: string[], s: Style) { this.change(ids, (d) => applyStyle(d, s)); }
  reverse(ids: string[]) { this.change(ids, reverse); }
  remove(ids: string[]) { this.save(this.list().filter((d) => !ids.includes(d.id))); this.select([]); }
  clear() { this.save([]); this.select([]); }
  hide(ids: string[], hidden = true) { this.edit(ids, { hidden: hidden || undefined }); if (hidden) this.select(ses.getState().selected.filter((id) => !ids.includes(id))); }
  hideKind(tool: ToolId) { this.hide(this.list().filter((d) => d.tool === tool).map((d) => d.id)); }
  /** Later in the list is painted on top. */
  order(ids: string[], front: boolean) {
    const mine = this.list().filter((d) => ids.includes(d.id)), rest = this.list().filter((d) => !ids.includes(d.id));
    this.save(front ? [...rest, ...mine] : [...mine, ...rest]);
  }
  groups() { return [...new Set(this.list().flatMap((d) => d.group ?? []))]; }
  private freeGroup(base = 'Group') { const taken = this.groups(); let n = 1; while (taken.includes(`${base} ${n}`)) n++; return `${base} ${n}`; }
  group(ids: string[], name: string | null = this.freeGroup()) { this.edit(ids, { group: name ?? undefined }); }
  renameGroup(from: string, to: string) { const name = to.trim(); if (name && name !== from) this.edit(this.list().filter((d) => d.group === from).map((d) => d.id), { group: name }); }

  // ---------- copies ----------

  copy(ids = ses.getState().selected) {
    const items = this.list().filter((d) => ids.includes(d.id)).flatMap((d) => { const q = this.e.xy(d); return q ? [{ d, q }] : []; });
    if (items.length) { this.clip = { symbol: this.e.symbol, anchor: this.e.lastClose(), items, times: 0 }; ses.getState().set({ canPaste: true }); }
    return !!items.length;
  }
  private fresh(list: Drawing[]) {
    const names = new Map<string, string>();
    for (const d of list) if (d.group && !names.has(d.group)) names.set(d.group, this.freeGroup(d.group.replace(/ \d+$/, '')));
    return list.map((d): Drawing => ({ ...d, id: uid(), locked: undefined, hidden: undefined, group: d.group && names.get(d.group) }));
  }
  private put(list: Drawing[]) { this.save([...this.list(), ...list]); this.select(list.map((d) => d.id)); }
  /** Three bars along and a little lower for each step. */
  private beside(d: Drawing, step: number): Drawing {
    const q = this.e.xy(d);
    return { ...d, pts: d.pts.map((a, k) => ({ t: this.e.timeOf(Math.round(this.e.indexOf(a.t)) + 3 * step), p: (q && this.e.priceAt(q[k].y + 24 * step)) ?? a.p })) };
  }
  clone(ids = ses.getState().selected) { const l = this.list().filter((d) => ids.includes(d.id)); if (l.length) this.put(this.fresh(l.map((d) => this.beside(d, 1)))); }
  /** Without a place, pastes beside the original. On another symbol the prices mean nothing, so the shape lands mid-chart instead. */
  paste(at?: XY) {
    const c = this.clip;
    if (!c || !this.e.ready()) return;
    if (!at && c.symbol === this.e.symbol) { c.times++; return this.put(this.fresh(c.items.map((x) => this.beside(x.d, c.times)))); }
    const { w, h } = this.e.size(), all = c.items.flatMap((x) => x.q), xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    const dx = (at?.x ?? w / 2) - (Math.min(...xs) + Math.max(...xs)) / 2, dy = (at?.y ?? h / 2) - (Math.min(...ys) + Math.max(...ys)) / 2;
    const scale = c.symbol === this.e.symbol ? 1 : this.e.lastClose() / c.anchor;
    this.put(this.fresh(c.items.map(({ d, q }) => tidy({
      ...d, pts: q.map((p, k) => this.e.pointAt({ x: p.x + dx, y: p.y + dy }, false) ?? d.pts[k]),
      ...(d.candles && { candles: d.candles.map((b) => b.map((v) => v * scale) as typeof b) }),
    }, 0))));
  }

  // ---------- alerts, movement and view ----------

  alertable(d: Drawing) { return canAlert(d, getSymbol(this.e.symbol).group === 'Crypto'); }
  addAlert(d: Drawing) {
    const { alerts, set } = cfg.getState();
    set({ alerts: [{ id: uid(), symbol: this.e.symbol, price: d.pts[0].p, when: 'cross', note: nameOf(d), side: null, firedAt: null, drawing: d.id }, ...alerts] });
  }
  /** Arrow keys: whole bars sideways, pixels up and down. */
  nudge(dx: number, dy: number) {
    const ids = this.picked().filter((d) => !this.locked(d)).map((d) => d.id);
    if (ids.length) this.change(ids, (d) => { const q = this.e.xy(d); return q ? { ...d, pts: d.pts.map((a, k) => ({ t: dx ? this.e.timeOf(Math.round(this.e.indexOf(a.t)) + dx) : a.t, p: dy ? this.e.priceAt(q[k].y + dy) ?? a.p : a.p })) } : d; }, 'nudge');
  }
  /** Scrolls to a drawing when it is out of view. */
  locate(d: Drawing) { const i = d.pts.map((p) => this.e.indexOf(p.t)); this.e.reveal(Math.min(...i), Math.max(...i)); this.select([d.id]); }

  // ---------- making drawings ----------

  /** The look for a new drawing: the template chosen for the tool, or plain. */
  private styleFor(tool: ToolId): Style {
    const { templates, using } = cfg.getState(), preset = PRESETS.find((p) => p.id === ses.getState().preset);
    if (preset?.tool === tool) return preset.style;
    return { color: TOOLS[tool].color ?? DRAW_COLORS[0], width: 1, ...templates.find((t) => t.id === using[tool] && t.family === familyOf(tool))?.style };
  }
  /** Places a retracement or extension on the biggest swing in view. */
  autoFib(kind: 'fib' | 'fibext') {
    const view = this.e.inView(), all = this.e.all;
    if (!view || view.to - view.from < 5) return;
    const { from, to } = view;
    const far = (a: number, b: number, high: boolean) => { let m = a; for (let i = a; i <= b; i++) if (high ? all[i].high >= all[m].high : all[i].low <= all[m].low) m = i; return m; };
    const at = (i: number, high: boolean): Point => ({ t: all[i].time, p: high ? all[i].high : all[i].low });
    const h = far(from, to, true), l = far(from, to, false), up = l < h, a = Math.min(h, l), b = Math.max(h, l), pts = [at(a, !up), at(b, up)];
    if (kind === 'fibext') pts.push(b < to ? at(far(b + 1, to, !up), !up) : { t: all[b].time, p: all[b].close });
    this.finish({ id: uid(), tool: kind, pts, ...this.styleFor(kind) });
  }
  /** Ends a path. Returns false when none is being drawn. */
  finishPath(closed = false) {
    const d = this.draft, q = d && TOOLS[d.tool].clicks === Infinity && this.e.xy(d);
    if (!d || !q) return false;
    // Drops the point that follows the pointer, and repeats left by a double-click.
    const pts = d.pts.slice(0, -1).filter((_, i) => !i || far(q[i], q[i - 1]) > (this.touch ? 16 : SLOP));
    if (pts.length > 1) this.finish({ ...d, pts, ...(closed && { closed }) }); else this.cancel();
    return true;
  }
  /** Takes back the last point of a drawing in progress. */
  dropPoint() {
    if (!this.draft || this.drag || this.draft.pts.length < 2) return false;
    if (this.draft.pts.length === 2) this.cancel();
    else { this.draft = { ...this.draft, pts: [...this.draft.pts.slice(0, -2), this.draft.pts.at(-1)!] }; this.e.repaint(); }
    return true;
  }
  private finish(d: Drawing) {
    this.draft = null; this.drag = null;
    if (d.tool === 'bars') {
      const i = d.pts.map((p) => Math.round(this.e.indexOf(p.t))), from = Math.max(0, Math.min(...i)), to = Math.min(this.e.shown, Math.max(...i) + 1, from + 300), src = this.e.all.slice(from, to);
      if (!src.length) return this.cancel();
      const o = src[0].open;
      // Lands right after the latest candle, so it reads as a projection.
      d = { ...d, pts: [{ t: this.e.timeOf(this.e.shown), p: this.e.lastClose() }], candles: src.map((b) => [b.open - o, b.high - o, b.low - o, b.close - o]) };
    }
    if (d.tool === 'measure') this.measure = d; else this.save([...this.list(), d]);
    if (cfg.getState().hideAll) cfg.getState().set({ hideAll: false });
    if (!cfg.getState().stay || d.tool === 'measure') ses.getState().set({ tool: null, preset: null });
    this.aim = null; this.aimed = false;
    this.select(d.tool === 'measure' || cfg.getState().stay ? [] : [d.id]);
    if (startText(d.tool) && !cfg.getState().stay) ses.getState().set({ typing: true });
  }
  /** Drops any half-finished gesture and puts things back. Returns false when there was none. */
  cancel() {
    const busy = !!(this.drag || this.draft || this.measure);
    clearTimeout(this.press);
    this.drag = null; this.draft = null; this.measure = null; this.tap = null; this.aim = null; this.aimed = false; this.tell();
    this.e.syncLevels(); this.e.repaint();
    return busy;
  }

  // ---------- pointer ----------

  private pick(p: XY): { d: Drawing; handle: number } | null {
    const { w, h } = this.e.size(), sel = ses.getState().selected, env = this.e.env(w, h);
    // Boxes come after lines so whatever is drawn inside a zone stays reachable, and locked drawings come last.
    const rank = (d: Drawing) => (d.locked ? 4 : 0) + (TOOLS[d.tool].area || d.closed ? 2 : 0) + (sel.includes(d.id) ? 0 : 1);
    const list = this.visible().reverse().sort((a, b) => rank(a) - rank(b)).flatMap((d) => { const q = this.e.xy(d); return q ? [{ d, q }] : []; });
    const grab = ({ d, q }: { d: Drawing; q: XY[] }) => {
      if (this.locked(d)) return -1;
      const all = handles(d, q, w), xs = all.map((a) => a.x), ys = all.map((a) => a.y);
      // Fingers get a wide reach, but on a small drawing it shrinks so the middle can still be dragged.
      const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys), inside = p.x > left && p.x < right && p.y > top && p.y < bottom;
      const reach = !this.touch ? 9 : inside && all.length > 2 ? Math.max(9, Math.min(24, Math.min(right - left, bottom - top) / 3)) : Math.max(9, Math.min(24, Math.hypot(right - left, bottom - top) / 4 || 24));
      let best = -1, gap = reach;
      all.forEach((a, i) => { const n = far(a, p); if (n < gap) { gap = n; best = i; } });
      return best;
    };
    if (sel.length === 1) { const x = list.find((k) => k.d.id === sel[0]), handle = x ? grab(x) : -1; if (handle >= 0) return { d: x!.d, handle }; }
    for (const x of list) {
      const handle = grab(x);
      if (handle >= 0 || hitBody(x.d, x.q, p, env)) return { d: x.d, handle };
    }
    return null;
  }

  down = (ev: PointerEvent) => {
    clearTimeout(this.press);
    // Control-click is a right-click on a Mac.
    if (ev.button !== 0 || (MAC && ev.ctrlKey) || !this.e.ready()) return;
    const { replay, pointer, selected } = ses.getState();
    // A Shift-click measurement is in progress without its tool being chosen.
    const tool = ses.getState().tool ?? this.draft?.tool;
    this.shift = ev.shiftKey; this.mod = modKey(ev);
    this.touch = ev.pointerType === 'touch';
    // A second finger pinches the chart. A drawing in progress waits for it.
    if (!ev.isPrimary) { this.tap = null; if (tool && tool !== 'brush') this.drag = null; else this.cancel(); return; }
    const p = this.e.local(ev);
    if (!p) return;
    this.pointer = p; this.measure = null;
    // With a finger the chart can still be panned to find the bar, and a tap chooses it.
    if (replay === 'pick') { if (this.touch) this.tap = { p, hit: null, at: ev.timeStamp }; else this.e.pickBar(p); return; }
    if (tool) { if (this.touch && tool !== 'brush') this.drag = { kind: 'aim', from: p, base: this.aim, moved: false }; else this.begin(tool, p); return; }

    const hit = this.pick(p);
    if (pointer === 'eraser') { this.drag = { kind: 'erase' }; this.rub(p); return; }
    if (this.touch) {
      this.tap = { p, hit: hit?.d ?? null, at: ev.timeStamp };
      this.e.holdCrosshair(!hit);
      if (hit) this.press = setTimeout(() => { this.drag = null; this.tap = null; this.openMenu(hit.d, ev.clientX, ev.clientY); }, LONG_PRESS);
      // Dragging across something that is not selected pans the chart, so a big zone never gets moved by accident.
      if (hit && (!selected.includes(hit.d.id) || ses.getState().multi)) return;
    }
    if (!hit && this.shift) { this.select([]); this.begin('measure', p); return; }
    if (!hit && this.mod) { this.drag = { kind: 'box', from: p, to: p, keep: selected }; return; }
    // On a point of the selected drawing Command flips the magnet. Anywhere else on a drawing it clones, or selects when nothing is dragged.
    if (hit && this.mod && !(hit.handle >= 0 && selected.includes(hit.d.id))) {
      const ids = selected.includes(hit.d.id) ? selected : this.mates(hit.d);
      this.drag = { kind: 'move', from: p, moved: false, hit: hit.d, was: selected, clone: true, shift: this.shift, items: this.moving(this.fresh(this.list().filter((d) => ids.includes(d.id)))) };
      return;
    }
    if (hit) {
      const reshape = hit.handle >= 0;
      if (reshape || !selected.includes(hit.d.id)) this.select(reshape ? [hit.d.id] : this.mates(hit.d));
      // A locked drawing can be selected, but the press still reaches the chart so it pans.
      if (this.locked(hit.d)) return;
      this.drag = reshape ? { kind: 'reshape', d: hit.d, handle: hit.handle, from: p, off: this.offset(hit, p), moved: false } : {
        kind: 'move', from: p, moved: false, hit: hit.d, was: selected, clone: false, shift: this.shift, items: this.moving(this.picked().filter((d) => !this.locked(d))),
      };
      return;
    }
    const level = this.e.levelAt(p);
    if (level) { this.drag = { kind: 'level', id: level.id, price: level.price }; return; }
    if (!this.touch) this.select([]);
  };
  private moving(list: Drawing[]): Moving[] { return list.flatMap((d) => { const q = this.e.xy(d); return q ? [{ d, idx: d.pts.map((a) => this.e.indexOf(a.t)), ys: q.map((a) => a.y) }] : []; }); }
  /** Rubs out what is under the eraser. With Command held, a brush stroke or path only loses the part it touches. */
  private rub(p: XY) {
    const g = this.drag;
    if (this.mod && g?.kind === 'erase') {
      for (const d of this.visible()) {
        const q = (d.tool === 'brush' || ((d.tool === 'path' || d.tool === 'polyline') && !d.closed)) && !this.locked(d) && this.e.xy(d), left = q && erase(q, p, 8);
        if (!left) continue;
        this.save(this.list().flatMap((x) => (x.id !== d.id ? [x] : left.map((run, i) => ({ ...x, id: i ? uid() : x.id, pts: run.map((k) => x.pts[k]) })))), !g.cut);
        g.cut = true; this.select([]);
        return;
      }
      if (g.cut) return;
    }
    const hit = this.pick(p);
    if (hit && !this.locked(hit.d)) this.remove([hit.d.id]);
  }
  /** Where a pointer puts point `k` of a drawing, with Shift and Command taken into account. */
  private spot(d: Drawing | null, k: number, p: XY): Point | null {
    const at = this.e.pointAt(p, cfg.getState().magnet !== this.mod), g = this.shift && d ? guide(d, k) : null, a = g && this.e.xy({ ...d!, pts: [g.from] })?.[0];
    if (!g || !a) return at;
    const to = straighten(a, p, g.even, (x) => this.e.snapX(x)), free = this.e.pointAt(to, false);
    // Level and upright lines take the exact price or time of the other end.
    return free && { t: to.x === a.x ? g.from.t : free.t, p: to.y === a.y ? g.from.p : free.p };
  }
  /** A finger rarely lands on the exact centre of a handle, so the gap is kept and nothing jumps. */
  private offset(hit: { d: Drawing; handle: number }, p: XY): XY {
    const q = this.touch && this.e.xy(hit.d), a = q && handles(hit.d, q, this.e.size().w)[hit.handle];
    return a ? { x: a.x - p.x, y: a.y - p.y } : { x: 0, y: 0 };
  }
  /** Tells the page how far along a drawing is, so it can say what to do next. */
  private tell() {
    const n = this.draft ? this.draft.pts.length - 1 : 0, now = ses.getState().step;
    if (now.n !== n || now.aimed !== this.aimed) ses.getState().set({ step: { n, aimed: this.aimed } });
  }
  /** Puts a point where the crosshair was moved to, or where the finger tapped if it was not moved. */
  private place(from: XY, at: number) {
    const tool = ses.getState().tool, p = this.aimed && this.aim ? this.aim : from, last = this.lastTap;
    if (!tool) return;
    this.lastTap = { p: from, at };
    if (this.draft && TOOLS[tool].clicks === Infinity && last && at - last.at < DOUBLE_TAP && far(last.p, from) < 30) { this.finishPath(); return; }
    this.aim = p; this.aimed = false;
    this.begin(tool, p);
    this.release();
    this.tell();
  }
  private tapped({ p, hit, at }: { p: XY; hit: Drawing | null; at: number }) {
    const { selected, replay, multi } = ses.getState(), last = this.lastTap;
    if (replay === 'pick') return this.e.pickBar(p);
    if (last && at - last.at < DOUBLE_TAP && far(last.p, p) < 30) {
      this.lastTap = null;
      if (hit) this.open(hit); else { this.e.clearInspect(); this.e.resetView(); }
      return;
    }
    this.lastTap = { p, at };
    if (hit && multi) { const ids = this.mates(hit); this.select(selected.includes(hit.id) ? selected.filter((id) => !ids.includes(id)) : [...selected, ...ids]); }
    else if (hit) { if (!selected.includes(hit.id)) this.select(this.mates(hit)); }
    else if (selected.length) { this.select([]); ses.getState().set({ multi: false }); }
    else this.e.inspect(p);
  }

  private begin(tool: ToolId, p: XY) {
    const at = this.spot(this.draft, this.draft ? this.draft.pts.length - 1 : 0, p);
    if (!at) return;
    if (this.draft) {
      const start = this.e.xy(this.draft)?.[0];
      if (this.draft.tool === 'polyline' && this.draft.pts.length > 3 && start && far(start, p) < (this.touch ? 20 : 9)) { this.finishPath(true); return; }
      this.draft = tidy({ ...this.draft, pts: [...this.draft.pts.slice(0, -1), at] }, 0);
      this.drag = { kind: 'create', d: this.draft, from: p, moved: true, first: false };
      return;
    }
    const d: Drawing = { id: uid(), tool, pts: [at], ...this.styleFor(tool) };
    d.text ??= startText(tool);
    this.draft = d;
    if (tool === 'brush') { this.drag = { kind: 'brush', d }; return; }
    if (TOOLS[tool].clicks === 1) {
      if (tool === 'long' || tool === 'short') {
        const i = Math.max(0, Math.min(this.e.indexOf(at.t), this.e.shown - 1)) | 0, s = tool === 'long' ? 1 : -1;
        const a = atr(this.e.all.slice(Math.max(0, i - 100), i + 1), 14).at(-1) || at.p * 0.005, t = this.e.timeOf(this.e.indexOf(at.t) + 24);
        d.pts = [at, { t, p: at.p + s * a * 4 }, { t, p: at.p - s * a * 2 }];
      }
      // Placed on release, so the press does not steal focus from the text box that opens.
      this.drag = { kind: 'place', d };
      return this.e.repaint();
    }
    d.pts = [at, at];
    this.drag = { kind: 'create', d, from: p, moved: false, first: true };
  }

  move = (ev: PointerEvent) => {
    const p = this.e.local(ev), g = this.drag, touch = ev.pointerType === 'touch';
    if (touch && !ev.isPrimary) return;
    this.pointer = p; this.shift = ev.shiftKey; this.mod = modKey(ev);
    if (!this.e.ready()) return;
    if (this.tap && (!p || far(this.tap.p, p) > TOUCH_SLOP)) { this.tap = null; clearTimeout(this.press); }
    if (!g) {
      if (touch) return;
      if (this.draft && p) this.follow(p);
      else if (ev.target instanceof Node && this.e.el.contains(ev.target)) this.hovering(p, ev.buttons === 0);
      return;
    }
    if ('from' in g && p && Math.hypot(p.x - g.from.x, p.y - g.from.y) > (ev.pointerType === 'touch' ? 8 : SLOP)) clearTimeout(this.press);
    if (!p || g.kind === 'place' || g.kind === 'held') return;
    if (g.kind === 'aim') {
      if (!g.moved && far(p, g.from) <= TOUCH_SLOP) return;
      g.moved = true;
      // The first drag starts with the crosshair above the finger, where it can be seen.
      g.base ??= { x: g.from.x, y: g.from.y - 60 };
      const { w, h } = this.e.size(), clamp = (v: number, max: number) => Math.max(1, Math.min(max - 1, v));
      this.aim = { x: clamp(g.base.x + p.x - g.from.x, w), y: clamp(g.base.y + p.y - g.from.y, h) }; this.aimed = true;
      if (this.draft) this.follow(this.aim);
      this.tell(); this.e.repaint();
      return;
    }
    if (g.kind === 'erase') return this.rub(p);
    if (g.kind === 'level') { const price = this.e.priceAt(p.y); if (price !== null) { g.price = price; this.e.previewLevel(g.id, price); } return; }
    if (g.kind === 'brush') { const at = this.e.pointAt(p, false); if (at) { g.d.pts.push(at); this.e.repaint(); } return; }
    if (g.kind === 'box') {
      g.to = p;
      const { w, h } = this.e.size(), env = this.e.env(w, h), a = { x: Math.min(g.from.x, p.x), y: Math.min(g.from.y, p.y) }, b = { x: Math.max(g.from.x, p.x), y: Math.max(g.from.y, p.y) };
      const found = this.visible().filter((d) => { const q = this.e.xy(d); return q && touches(d, q, env, a, b); }).flatMap((d) => this.mates(d));
      return this.select([...new Set([...g.keep, ...found])]);
    }
    if (far(p, g.from) > (touch ? TOUCH_SLOP : SLOP)) g.moved = true;
    if (!g.moved) return;
    if (g.kind === 'move') {
      // With Shift it goes straight across or straight up, whichever is further.
      const flat = this.shift && Math.abs(p.x - g.from.x) >= Math.abs(p.y - g.from.y), upright = this.shift && !flat;
      const bars = upright ? 0 : this.e.barAt(p.x) - this.e.barAt(g.from.x), dy = flat ? 0 : p.y - g.from.y;
      for (const m of g.items) m.d = { ...m.d, pts: m.idx.map((i, k) => ({ t: this.e.timeOf(Math.round(i) + bars), p: this.e.priceAt(m.ys[k] + dy) ?? m.d.pts[k].p })) };
      return this.e.repaint();
    }
    const at = g.kind === 'reshape' ? this.spot(g.d, g.handle, { x: p.x + g.off.x, y: p.y + g.off.y }) : this.spot(g.d, g.d.pts.length - 1, p);
    if (!at) return;
    if (g.kind === 'create') this.draft = g.d = tidy({ ...g.d, pts: [...g.d.pts.slice(0, -1), at] }, 0);
    else {
      // A trade box keeps at least two bars of width.
      if ((g.d.tool === 'long' || g.d.tool === 'short') && g.handle === 1) at.t = Math.max(at.t, this.e.timeOf(this.e.indexOf(g.d.pts[0].t) + 2));
      g.d = dragHandle(g.d, g.handle, at);
    }
    this.e.repaint();
  };

  /** The unplaced point of a drawing in progress goes along. */
  private follow(p: XY) {
    const at = this.draft && this.spot(this.draft, this.draft.pts.length - 1, p);
    if (at && this.draft) this.draft = tidy({ ...this.draft, pts: [...this.draft.pts.slice(0, -1), at] }, 0);
    this.e.repaint();
  }

  private hovering(p: XY | null, free: boolean) {
    const { tool, replay, pointer } = ses.getState(), hit = p && !tool && replay !== 'pick' && free ? this.pick(p) : null;
    let cursor = '';
    if (p && (tool || replay === 'pick')) cursor = 'crosshair';
    else if (p && hit && !this.locked(hit.d)) cursor = pointer === 'eraser' ? '' : hit.handle < 0 ? 'move' : handleCursor(hit.d, hit.handle, this.e.xy(hit.d)!);
    else if (p && hit) cursor = 'pointer';
    else if (p && this.e.levelAt(p)) cursor = 'ns-resize';
    // The chart sets its own inline cursor on inner elements, so ours is applied through an attribute selector.
    if (this.e.el.dataset.cursor !== cursor) this.e.el.dataset.cursor = cursor;
    if ((hit?.d.id ?? null) !== this.hover) { this.hover = hit?.d.id ?? null; this.e.repaint(); }
    if (replay === 'pick') this.e.repaint();
  }

  up = (ev: PointerEvent) => {
    clearTimeout(this.press);
    if (!ev.isPrimary) return;
    const g = this.drag, tap = this.tap;
    this.tap = null;
    if (ev.type === 'pointercancel') { if (g) this.cancel(); return; }
    if (g?.kind === 'aim') { this.drag = null; if (!g.moved) this.place(g.from, ev.timeStamp); return; }
    this.release();
    if (tap && ev.timeStamp - tap.at < LONG_PRESS) this.tapped(tap);
  };
  private release() {
    const g = this.drag;
    if (!g) return;
    this.drag = null;
    if (g.kind === 'level') this.e.dropLevel(g.id, g.price);
    else if (g.kind === 'place') this.finish(g.d);
    else if (g.kind === 'brush') g.d.pts.length > 2 ? this.finish(g.d) : this.cancel();
    else if (g.kind === 'create') {
      // The last point follows the pointer until it is put down.
      if (g.first && !g.moved) { /* clicked, not dragged: the next click places the second point */ }
      else if (g.d.pts.length >= TOOLS[g.d.tool].clicks) this.finish(g.d);
      else this.draft = { ...g.d, pts: [...g.d.pts, g.d.pts.at(-1)!] };
    } else if (g.kind === 'reshape' && g.moved) this.edit([g.d.id], { pts: g.d.pts });
    else if (g.kind === 'move') {
      if (g.clone) {
        const mates = this.mates(g.hit);
        if (g.moved) this.put(g.items.map((m) => m.d));
        else this.select(g.was.includes(g.hit.id) ? g.was.filter((id) => !mates.includes(id)) : [...g.was, ...mates]);
      }
      else if (g.moved) { const to = new Map(g.items.map((m) => [m.d.id, m.d.pts])); this.change([...to.keys()], (d) => ({ ...d, pts: to.get(d.id)! })); }
      // Shift-click on a drawing measures from there, the same as on empty chart.
      else if (g.shift) { this.select(g.was); this.begin('measure', g.from); this.drag = null; }
      // A plain click inside a larger selection narrows it to what was clicked.
      else this.select(this.mates(g.hit));
    }
    this.e.repaint();
  }

  leave = () => { this.pointer = null; this.e.repaint(); };

  /** Returns true when the double-click was for a drawing. */
  doubleClick = (ev: MouseEvent): boolean => {
    // Fingers have their own double-tap, because phones do not all report one.
    if (this.touch || this.finishPath()) return true;
    const p = this.e.local(ev), { tool, pointer, replay } = ses.getState(), hit = p && !tool && pointer !== 'eraser' && replay !== 'pick' && !ev.shiftKey && !modKey(ev) && this.pick(p);
    if (hit) this.open(hit.d);
    return !!hit || !!tool || !!this.draft || pointer === 'eraser' || replay === 'pick' || ev.shiftKey || !!(p && this.pick(p));
  };
  /** Text opens for typing, everything else opens its settings. */
  open(d: Drawing) {
    this.drag = null; this.select([d.id]);
    ses.getState().set(TOOLS[d.tool].label === 'own' ? { typing: true } : { dialog: 'drawing' });
  }

  menu = (ev: MouseEvent) => {
    const p = this.e.local(ev);
    if (!p && !this.touch && this.e.onScale(ev)) { ev.preventDefault(); this.select([]); return ses.getState().set({ menu: { x: ev.clientX, y: ev.clientY, scale: true } }); }
    if (!p || !this.e.ready()) return;
    ev.preventDefault();
    if (this.touch || ses.getState().replay === 'pick') return;
    if (ses.getState().tool || this.draft) { this.cancel(); ses.getState().set({ tool: null, preset: null }); return; }
    const hit = this.pick(p);
    if (hit) this.openMenu(hit.d, ev.clientX, ev.clientY);
    else { this.select([]); ses.getState().set({ menu: { x: ev.clientX, y: ev.clientY, at: p, price: this.e.priceAt(p.y) } }); }
  };
  openMenu(d: Drawing, x: number, y: number) {
    this.drag = null;
    if (!ses.getState().selected.includes(d.id)) this.select(this.mates(d));
    ses.getState().set({ menu: { x, y } });
    this.e.repaint();
  }

  // ---------- painting ----------

  /** What is on the chart right now, with anything being dragged where the pointer has it. */
  private current() {
    const g = this.drag, moving = new Map<string, Drawing>();
    if (g?.kind === 'move' && !g.clone) for (const m of g.items) moving.set(m.d.id, m.d); else if (g?.kind === 'reshape') moving.set(g.d.id, g.d);
    return this.visible().map((d) => moving.get(d.id) ?? d);
  }
  /** Prices to mark on the price scale while something is selected. A copy being dragged out is marked instead of its original. */
  marks() {
    const g = this.drag, sel = ses.getState().selected;
    if (!sel.length) return [];
    return (g?.kind === 'move' && g.clone && g.moved ? g.items.map((m) => m.d) : this.current().filter((d) => sel.includes(d.id))).flatMap(priceMarks);
  }

  paint(ctx: CanvasRenderingContext2D, env: Env) {
    const g = this.drag, sel = ses.getState().selected, list = this.current(), box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const d of [...list, ...(g?.kind === 'move' && g.clone && g.moved ? g.items.map((m) => m.d) : []), this.draft, this.measure]) {
      const q = d && this.e.xy(d);
      if (!d || !q) continue;
      const on = sel.includes(d.id);
      paint(ctx, d, q, env, on || d === this.draft ? 'selected' : d.id === this.hover ? 'hover' : null);
      if (!on) continue;
      const pad = d.tool === 'long' || d.tool === 'short' ? 28 : TOOLS[d.tool].label === 'own' ? 40 : 0;
      for (const p of q) {
        const x = d.tool === 'hline' ? env.w / 2 : p.x, y = d.tool === 'vline' ? 60 : p.y;
        box.left = Math.min(box.left, x); box.right = Math.max(box.right, x); box.top = Math.min(box.top, y - pad); box.bottom = Math.max(box.bottom, y + pad);
      }
    }
    if (this.aim && ses.getState().tool) {
      const { x, y } = this.aim;
      ctx.save(); ctx.strokeStyle = C.accent; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, env.h); ctx.moveTo(0, y); ctx.lineTo(env.w, y); ctx.stroke();
      ctx.setLineDash([]); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    if (g?.kind === 'box') {
      ctx.fillStyle = alpha(C.accent, 0.1); ctx.strokeStyle = C.accent; ctx.lineWidth = 1;
      ctx.fillRect(g.from.x, g.from.y, g.to.x - g.from.x, g.to.y - g.from.y); ctx.strokeRect(g.from.x, g.from.y, g.to.x - g.from.x, g.to.y - g.from.y);
    }
    if (this.bar && box.right >= box.left) this.placeBar(this.bar, box, env);
  }
  /** The toolbar sits just above the selection, or below when there is no room. Written straight to the DOM so it keeps up with panning. */
  private placeBar(el: HTMLElement, b: { left: number; right: number; top: number; bottom: number }, { w, h }: Env) {
    const bw = el.offsetWidth, bh = el.offsetHeight, x = Math.max(8, Math.min((Math.max(0, b.left) + Math.min(w, b.right)) / 2 - bw / 2, w - bw - 8));
    let y = b.top - bh - 18;
    if (y < 8) y = b.bottom + 18;
    if (y + bh > h - 8) y = 8;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(8, y))}px)`;
    el.dataset.up = String(y > h * 0.5); el.dataset.left = String(x < w / 2);
    el.style.opacity = this.drag && 'moved' in this.drag && this.drag.moved ? '0' : '';
  }
  /** Whether a drawing sits in the left half of the chart, so a dialog can open on the other side. */
  isLeft(d: Drawing) { const q = this.e.xy(d); return !!q && q.reduce((a, p) => a + p.x, 0) / q.length < this.e.size().w / 2; }
  setBar = (el: HTMLElement | null) => { this.bar = el; if (el) this.e.repaint(); };
}

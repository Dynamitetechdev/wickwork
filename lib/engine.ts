import {
  AreaSeries, BarSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, PriceScaleMode,
  createChart, createSeriesMarkers, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi,
  type ISeriesPrimitive, type SeriesMarker, type SeriesType, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import { closedCount, lowerBound } from './bars.ts';
import { barExit, closePosition, openPosition } from './backtest.ts';
import { CLICKS, handles, hitBody, paint, type XY } from './drawings.ts';
import { fetchBars, followBars } from './feed.ts';
import { INDICATORS, atr, compute, type Indicator, type Series } from './indicators.ts';
import { freshPaper, uid, useSession, useSettings, type Paper } from './store.ts';
import { getSymbol } from './symbols.ts';
import { C, DRAW_COLORS, FONT, alpha, ink } from './theme.ts';
import { TF_SECONDS, type Bar, type ChartStyle, type Drawing, type Point, type Side, type Timeframe, type Trade } from './types.ts';

export type Legend = { bar: Bar; prev: Bar | null; values: Map<string, (number | null)[]> };
type Level = { id: string; price: number; color: string; title: string; onMove?: (p: number) => void };
type Drag =
  | { kind: 'create'; d: Drawing; from: XY; moved: boolean }
  | { kind: 'brush'; d: Drawing }
  | { kind: 'place'; d: Drawing }
  | { kind: 'move'; d: Drawing; from: XY; idx: number[]; ys: number[]; handle: number; moved: boolean }
  | { kind: 'level'; id: string; price: number };
type Plot = { ind: Indicator; series: ISeriesApi<any>[]; data: Series[] };

const MAX_BARS = 20000;
const ses = useSession, cfg = useSettings;
const ts = (t: number) => t as UTCTimestamp;

export class ChartEngine {
  private chart: IChartApi;
  private main!: ISeriesApi<any>;
  private markers!: ISeriesMarkersPluginApi<Time>;
  private plots: Plot[] = [];
  private all: Bar[] = [];
  private shown = 0;
  private symbol = '';
  private tf: Timeframe = '1h';
  private style: ChartStyle = 'candles';
  private token = 0;
  private stopFeed: (() => void) | null = null;
  private loadingOlder: Promise<number> | null = null;
  private noMore = false;
  private pendingSpan: number | null = null;
  private staged = 0;
  private themeTimer: ReturnType<typeof setTimeout> | undefined;
  private pressed = false;
  private movedAt = 0;
  private frame = 0;
  private lastPlots = 0;
  private plotTimer: ReturnType<typeof setTimeout> | undefined;
  private playTimer: ReturnType<typeof setInterval> | undefined;
  private requestPaint: () => void = () => {};
  private drag: Drag | null = null;
  private draft: Drawing | null = null;
  private measure: Drawing | null = null;
  private hover: string | null = null;
  private pointer: XY | null = null;
  private undo: Drawing[][] = [];
  private levels: Level[] = [];
  private lines = new Map<string, IPriceLine>();
  private testTrades: Trade[] = [];
  private paperLog: { t: number; paper: Paper }[] = [];
  private off: (() => void)[] = [];

  constructor(private el: HTMLElement, private onLegend: (l: Legend | null) => void) {
    this.chart = createChart(el, {
      autoSize: true, layout: { fontFamily: FONT, fontSize: 12 }, crosshair: { mode: CrosshairMode.Normal },
      timeScale: { timeVisible: true, rightOffset: 8, minBarSpacing: 0.4 }, kineticScroll: { mouse: true, touch: true },
    });
    this.colorChart(cfg.getState().grid);
    this.buildMain();
    this.chart.subscribeCrosshairMove((p) => this.emitLegend(p.logical == null ? null : Math.round(p.logical)));
    this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      this.movedAt = performance.now();
      if (r && r.from < 600 && this.all.length && this.all.length < MAX_BARS) void this.loadOlder();
    });
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void, target: HTMLElement | Window = el) => {
      target.addEventListener(k, f as EventListener, { capture: true, passive: false });
      this.off.push(() => target.removeEventListener(k, f as EventListener, { capture: true }));
    };
    on('pointerdown', () => { this.pressed = true; });
    for (const k of ['pointerup', 'pointercancel'] as const) on(k, () => { this.pressed = false; }, window);
    on('pointerdown', this.down); on('pointermove', this.move, window); on('pointerup', this.up, window);
    // While we own the gesture the chart must not pan underneath it.
    const block = (e: Event) => { if (this.drag) e.stopPropagation(); };
    on('mousedown', block); on('touchstart', block); on('touchmove', block);
    on('pointerleave', () => { this.pointer = null; this.requestPaint(); });
  }

  destroy() {
    this.token++;
    this.stopFeed?.(); this.off.forEach((f) => f());
    clearInterval(this.playTimer); clearTimeout(this.plotTimer); clearTimeout(this.themeTimer); cancelAnimationFrame(this.frame); this.cancelStaged();
    this.chart.remove();
  }

  // ---------- data ----------

  async load(symbol: string, tf: Timeframe) {
    const token = ++this.token, changed = symbol !== this.symbol, { replay, cutoff } = ses.getState();
    this.stopFeed?.(); this.stopFeed = null;
    if (changed) {
      if (replay !== 'off') this.exitReplay(false);
      this.undo = [];
    } else this.pause();
    const keep = !changed && replay === 'on' ? cutoff : 0;
    this.setTests([]);
    this.draft = this.measure = null; this.drag = null;
    ses.getState().set({ status: 'loading', error: '', selected: null, live: false, notice: '' });
    try {
      const bars = await fetchBars(symbol, tf);
      if (token !== this.token) return;
      if (!bars.length) throw new Error('No prices for this timeframe');
      this.symbol = symbol; this.tf = tf; this.all = bars; this.loadingOlder = null;
      this.noMore = getSymbol(symbol).source === 'yahoo';
      const digits = getSymbol(symbol).digits;
      this.main.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } });
      this.chart.timeScale().applyOptions({ timeVisible: TF_SECONDS[tf] < 86400 });
      this.shown = bars.length;
      if (keep) {
        await this.reach(keep);
        if (token !== this.token) return;
        const n = closedCount(this.all, keep, TF_SECONDS[tf]);
        if (n > 1) this.shown = n;
        else {
          this.exitReplay(false);
          ses.getState().set({ notice: `${tf} history does not reach the replay date, so replay was closed.` });
        }
      }
      this.renderAll();
      this.resetView();
      const span = this.pendingSpan; this.pendingSpan = null;
      ses.getState().set({ status: 'ready', atEnd: this.shown >= this.all.length });
      this.stopFeed = followBars(symbol, tf, (b) => token === this.token && this.merge(b), (p) => token === this.token && this.tick(p),
        (live) => token === this.token && ses.getState().set({ live }));
      if (span !== null) void this.showSpan(span); else void this.loadOlder(4);
    } catch (e) {
      if (token !== this.token) return;
      this.symbol = symbol; this.tf = tf; this.all = []; this.shown = 0; this.renderAll();
      ses.getState().set({ status: 'error', error: e instanceof Error ? e.message : 'Could not load prices' });
    }
  }

  /** Fetch older pages quietly, then add them to the chart in one go. */
  private loadOlder(pages = 3): Promise<number> {
    if (this.loadingOlder) return this.loadingOlder;
    if (this.noMore || !this.all.length) return Promise.resolve(0);
    const token = this.token, { symbol, tf } = this;
    const job = (async () => {
      let older: Bar[] = [], done = false;
      try {
        for (let i = 0; i < pages && !done; i++) {
          const page = await fetchBars(symbol, tf, { before: (older[0] ?? this.all[0]).time });
          if (token !== this.token) return 0;
          older = page.concat(older);
          done = page.length < 1000;
        }
      } catch { /* keep whatever arrived */ }
      if (token !== this.token || !older.length) { if (done && token === this.token) this.noMore = true; return 0; }
      await this.whenStill();
      if (token !== this.token) return 0;
      this.noMore = done;
      this.all = older.concat(this.all); this.shown += older.length;
      this.renderGradually();
      return older.length;
    })().finally(() => { if (token === this.token) this.loadingOlder = null; });
    return (this.loadingOlder = job);
  }

  /** Rebuilding the chart takes a few frames, so wait for a pause in panning unless the user is about to run out of bars. */
  private async whenStill() {
    const limit = performance.now() + 4000;
    while (performance.now() < limit) {
      const r = this.chart.timeScale().getVisibleLogicalRange();
      if (!r || r.from < 10 || (!this.pressed && performance.now() - this.movedAt > 150)) return;
      await new Promise((f) => setTimeout(f, 50));
    }
  }

  /** Load history back to a date, within the memory cap. */
  private async reach(time: number) {
    const need = () => Math.ceil((this.all[0].time - time) / TF_SECONDS[this.tf]) + 200;
    while (need() > 0 && this.all.length < MAX_BARS && (await this.loadOlder(this.pagesFor(need()))) > 0);
  }
  private pagesFor(bars: number) { return Math.max(1, Math.ceil(Math.min(bars, MAX_BARS - this.all.length) / 1000)); }

  async ensureBars(n: number) {
    while (this.all.length < n && (await this.loadOlder(this.pagesFor(n - this.all.length))) > 0);
    return this.all.slice(0, this.shown).slice(-n);
  }

  private merge(incoming: Bar[]) {
    if (!this.all.length) return;
    const replaying = ses.getState().replay !== 'off';
    for (const b of incoming) {
      const last = this.all[this.all.length - 1];
      if (b.time < last.time) continue;
      if (b.time === last.time) this.all[this.all.length - 1] = b;
      else { this.all.push(b); if (!replaying) this.shown++; }
      if (!replaying) this.main.update(this.point(b));
    }
    if (!replaying) this.schedule();
  }

  private tick(price: number) {
    const last = this.all[this.all.length - 1];
    if (!last) return;
    last.close = price; last.high = Math.max(last.high, price); last.low = Math.min(last.low, price);
    if (ses.getState().replay === 'off') this.schedule();
  }

  /** Many trades can arrive between frames. Draw at most once per frame, indicators at most 4x a second. */
  private schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      if (!this.all.length || ses.getState().replay !== 'off') return;
      this.main.update(this.point(this.all[this.all.length - 1]));
      if (now - this.lastPlots > 250) { this.lastPlots = now; this.refreshPlotTail(); }
      else if (!this.plotTimer) this.plotTimer = setTimeout(() => { this.plotTimer = undefined; this.lastPlots = 0; this.schedule(); }, 260);
      if (!this.pointer) this.emitLegend(null);
    });
  }

  private refreshPlotTail() {
    for (const p of this.plots) {
      const drawn = p.data[0]?.length ?? 0;
      p.data = compute(p.ind, this.all);
      for (let i = Math.max(0, Math.min(drawn, this.shown) - 1); i < this.shown; i++) this.updatePlot(p, i);
    }
  }

  // ---------- rendering ----------

  private colorChart(grid: boolean) {
    const g = { visible: grid, color: alpha(C.line, 0.55) }, cross = { color: C.muted, style: LineStyle.Dotted, labelBackgroundColor: C.muted };
    this.chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: C.ground }, textColor: C.muted,
        panes: { separatorColor: C.line, separatorHoverColor: alpha(C.accent, 0.25) },
      },
      grid: { vertLines: g, horzLines: g }, crosshair: { vertLine: cross, horzLine: cross },
      rightPriceScale: { borderColor: C.line }, timeScale: { borderColor: C.line },
    });
  }
  private mainColors(): any {
    const common = { priceLineColor: C.muted, priceLineStyle: LineStyle.Dotted };
    if (this.style === 'candles') return { ...common, upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false };
    if (this.style === 'bars') return { ...common, upColor: C.up, downColor: C.down };
    if (this.style === 'line') return { ...common, color: C.sky, lineWidth: 2 };
    return { ...common, lineColor: C.sky, topColor: alpha(C.sky, 0.3), bottomColor: alpha(C.sky, 0), lineWidth: 2 };
  }
  /** Repaint after the palette changed. Indicators follow a moment later so dragging a colour picker stays smooth. */
  retheme(grid: boolean) {
    this.colorChart(grid);
    this.main.applyOptions(this.mainColors());
    this.syncLevels(); this.syncMarkers(); this.requestPaint();
    clearTimeout(this.themeTimer);
    this.themeTimer = setTimeout(() => this.setIndicators(cfg.getState().indicators), 80);
  }

  private point(b: Bar): any {
    return this.style === 'line' || this.style === 'area' ? { time: ts(b.time), value: b.close }
      : { time: ts(b.time), open: b.open, high: b.high, low: b.low, close: b.close };
  }

  private buildMain() {
    const type = { candles: CandlestickSeries, bars: BarSeries, line: LineSeries, area: AreaSeries }[this.style];
    this.main = this.chart.addSeries(type as typeof LineSeries, this.mainColors());
    this.main.priceScale().applyOptions({ scaleMargins: { top: 0.12, bottom: 0.2 } });
    this.main.setSeriesOrder(0);
    this.markers = createSeriesMarkers(this.main, []);
    const self = this;
    const renderer = { draw: (target: any) => target.useMediaCoordinateSpace((s: any) => self.paintOverlay(s.context, s.mediaSize.width, s.mediaSize.height)) };
    const views = [{ zOrder: () => 'top' as const, renderer: () => renderer }];
    const primitive: ISeriesPrimitive<Time> = {
      attached: (p) => { self.requestPaint = p.requestUpdate; }, detached: () => {}, paneViews: () => views,
    };
    this.main.attachPrimitive(primitive);
  }

  setStyle(style: ChartStyle) {
    if (style === this.style) return;
    this.style = style;
    const old = this.main;
    this.buildMain();
    this.chart.removeSeries(old as ISeriesApi<SeriesType>);
    this.lines.clear();
    if (this.symbol) {
      const digits = getSymbol(this.symbol).digits;
      this.main.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } });
    }
    this.main.setData(this.all.slice(0, this.shown).map((b) => this.point(b)));
    this.syncLevels(); this.syncMarkers();
  }

  setLog(log: boolean) { this.chart.priceScale('right').applyOptions({ mode: log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal }); }

  setIndicators(list: Indicator[]) {
    this.cancelStaged();
    this.plots.forEach((p) => p.series.forEach((s) => this.chart.removeSeries(s)));
    this.plots = [];
    let pane = 1;
    for (const ind of list) {
      if (ind.hidden) continue;
      const base = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
      const add = (color: string, at = 0, width: 1 | 2 = 1) => this.chart.addSeries(LineSeries, { ...base, color, lineWidth: width }, at);
      let series: ISeriesApi<any>[];
      if (ind.type === 'volume') {
        const v = this.chart.addSeries(HistogramSeries, { ...base, priceScaleId: 'volume', priceFormat: { type: 'volume' } });
        v.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
        series = [v];
      } else if (ind.type === 'bb') series = [add(alpha(ink(ind.color), 0.6)), add(ink(ind.color)), add(ink(ind.color))];
      else if (INDICATORS[ind.type].pane === 'price') series = [add(ink(ind.color), 0, 2)];
      else {
        const at = pane++;
        if (ind.type === 'macd') series = [this.chart.addSeries(HistogramSeries, { ...base }, at), add(ink(ind.color), at, 2), add(C.accent, at)];
        else series = [add(ink(ind.color), at, 2)];
        if (ind.type === 'rsi') for (const price of [30, 70])
          series[0].createPriceLine({ price, color: C.muted, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: '' });
      }
      this.plots.push({ ind, series, data: [] });
    }
    this.chart.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 4));
    this.renderPlots();
    this.emitLegend(null);
  }

  private plotPoint(p: Plot, k: number, i: number): any {
    const v = p.data[k][i], time = ts(this.all[i].time);
    // Forex has no volume. Leave a gap instead of drawing a flat line.
    if (v == null || (p.ind.type === 'volume' && v === 0)) return { time };
    if (p.ind.type === 'volume') return { time, value: v, color: alpha(this.all[i].close >= this.all[i].open ? C.up : C.down, 0.35) };
    if (p.ind.type === 'macd' && k === 0) return { time, value: v, color: alpha(v >= 0 ? C.up : C.down, 0.55) };
    return { time, value: v };
  }
  private updatePlot(p: Plot, i: number) { p.series.forEach((s, k) => s.update(this.plotPoint(p, k, i))); }
  private renderPlots() {
    for (const p of this.plots) {
      p.data = compute(p.ind, this.all);
      this.revealPlot(p);
    }
  }
  private revealPlot(p: Plot) {
    p.series.forEach((_, k) => this.revealLine(p, k));
  }
  private revealLine(p: Plot, k: number) {
    const rows = new Array(this.shown);
    for (let i = 0; i < this.shown; i++) rows[i] = this.plotPoint(p, k, i);
    p.series[k].setData(rows);
  }

  /**
   * The library re-indexes its time axis on every setData, which adds up with several series.
   * After a history load, set the price first and then one indicator line per frame.
   * Each step reads current state, so ticks or replay steps in between stay correct.
   */
  private renderGradually() {
    this.cancelStaged();
    for (const p of this.plots) p.data = compute(p.ind, this.all);
    this.main.setData(this.all.slice(0, this.shown).map((b) => this.point(b)));
    const queue = this.plots.flatMap((p) => p.series.map((_, k) => () => this.revealLine(p, k)));
    queue.push(() => { this.syncMarkers(); this.requestPaint(); });
    const next = () => { this.staged = requestAnimationFrame(() => { queue.shift()?.(); if (queue.length) next(); else this.staged = 0; }); };
    next();
  }
  private cancelStaged() { cancelAnimationFrame(this.staged); this.staged = 0; }

  private renderAll() {
    this.cancelStaged();
    this.main.setData(this.all.slice(0, this.shown).map((b) => this.point(b)));
    this.renderPlots(); this.syncLevels(); this.syncMarkers(); this.emitLegend(null); this.requestPaint();
  }

  /** Show the last `seconds` of history on a timeframe that suits it. Infinity shows everything. */
  span(tf: Timeframe, seconds: number) {
    if (tf === this.tf && this.all.length) return void this.showSpan(seconds);
    this.pendingSpan = seconds;
    cfg.getState().set({ tf });
  }
  private async showSpan(seconds: number) {
    const token = this.token, last = this.all[this.shown - 1];
    if (!last) return;
    const from = Math.max(0, last.time - seconds);
    await this.reach(from);
    if (token !== this.token) return;
    this.chart.priceScale('right').applyOptions({ autoScale: true });
    this.chart.timeScale().setVisibleLogicalRange({ from: lowerBound(this.all, from), to: this.shown + 4 });
  }

  resetView() {
    const width = this.el.clientWidth, n = Math.round(Math.max(50, Math.min(180, width / 8)));
    this.chart.priceScale('right').applyOptions({ autoScale: true });
    this.chart.timeScale().setVisibleLogicalRange({ from: this.shown - n, to: this.shown + 8 });
  }

  private emitLegend(at: number | null) {
    const i = at === null || at >= this.shown || at < 0 ? this.shown - 1 : at;
    if (i < 0 || !this.all[i]) return this.onLegend(null);
    this.onLegend({ bar: this.all[i], prev: this.all[i - 1] ?? null, values: new Map(this.plots.map((p) => [p.ind.id, p.data.map((s) => s[i] ?? null)])) });
  }

  screenshot() { return this.chart.takeScreenshot(true); }

  // ---------- levels and markers ----------

  syncLevels() {
    const { alerts } = cfg.getState(), { paper, replay } = ses.getState();
    const next: Level[] = alerts.filter((a) => a.symbol === this.symbol && !a.firedAt).map((a) => ({
      id: a.id, price: a.price, color: C.accent, title: a.note || 'Alert',
      onMove: (price) => cfg.getState().set({ alerts: cfg.getState().alerts.map((x) => (x.id === a.id ? { ...x, price, side: null } : x)) }),
    }));
    const pos = replay === 'on' ? paper.position : null;
    if (pos) {
      const edit = (k: 'sl' | 'tp') => (price: number) => {
        const cur = ses.getState().paper, p = cur.position;
        if (p) this.commitPaper({ ...cur, position: { ...p, [k]: price } });
      };
      next.push({ id: 'entry', price: pos.entry, color: C.sky, title: pos.side === 'long' ? 'Long' : 'Short' },
        { id: 'sl', price: pos.sl, color: C.down, title: 'Stop', onMove: edit('sl') }, { id: 'tp', price: pos.tp, color: C.up, title: 'Target', onMove: edit('tp') });
    }
    this.levels = next;
    const live = new Set(next.map((l) => l.id));
    for (const [id, line] of this.lines) if (!live.has(id)) { this.main.removePriceLine(line); this.lines.delete(id); }
    for (const l of next) {
      const o = { price: l.price, color: l.color, title: l.title, lineWidth: 1 as const, lineStyle: LineStyle.Dashed, axisLabelVisible: true };
      const line = this.lines.get(l.id);
      if (line) line.applyOptions(o); else this.lines.set(l.id, this.main.createPriceLine(o));
    }
  }

  setTests(trades: Trade[]) { this.testTrades = trades; this.syncMarkers(); }

  private syncMarkers() {
    const { replay, paper } = ses.getState();
    const end = this.all[this.shown - 1]?.time ?? 0, start = this.all[0]?.time ?? 0, out: SeriesMarker<Time>[] = [];
    const snap = (t: number) => ts(this.all[Math.max(0, lowerBound(this.all, t + 1) - 1)].time);
    const push = (t: number, m: Omit<SeriesMarker<Time>, 'time'>) => { if (t >= start && t <= end) out.push({ time: snap(t), ...m } as SeriesMarker<Time>); };
    const enter = (t: { side: Side; time: number }) => push(t.time, t.side === 'long'
      ? { position: 'belowBar', shape: 'arrowUp', color: C.up, text: 'Long' } : { position: 'aboveBar', shape: 'arrowDown', color: C.down, text: 'Short' });
    for (const t of replay === 'on' && !this.testTrades.length ? paper.trades : this.testTrades) {
      enter({ side: t.side, time: t.openTime });
      push(t.closeTime, { position: t.side === 'long' ? 'aboveBar' : 'belowBar', shape: 'circle', color: t.r >= 0 ? C.up : C.down, text: `${t.r >= 0 ? '+' : ''}${t.r.toFixed(1)}R` });
    }
    if (replay === 'on' && paper.position) enter(paper.position);
    out.sort((a, b) => (a.time as number) - (b.time as number));
    this.markers.setMarkers(out);
  }

  goTo(time: number) {
    const i = lowerBound(this.all, time), r = this.chart.timeScale().getVisibleLogicalRange();
    const half = r ? (r.to - r.from) / 2 : 60;
    this.chart.timeScale().setVisibleLogicalRange({ from: i - half, to: i + half });
  }

  // ---------- replay ----------

  pickReplay() {
    this.pause();
    ses.getState().set({ replay: 'pick', tool: null, selected: null });
    this.shown = this.all.length; this.setTests([]); this.renderAll();
  }

  private startReplay(index: number) {
    const i = Math.max(1, Math.min(index, this.all.length - 2));
    this.shown = i + 1;
    this.paperLog = [];
    ses.getState().set({ replay: 'on', cutoff: this.all[i].time + TF_SECONDS[this.tf], atEnd: false, paper: freshPaper() });
    this.renderAll(); this.resetView();
  }

  async replayFrom(time: number) {
    const token = this.token;
    ses.getState().set({ notice: 'Loading history…' });
    await this.reach(time);
    if (token !== this.token) return;
    const first = this.all[0].time;
    ses.getState().set({ notice: first > time ? `The earliest ${this.tf} bar available is ${new Date(first * 1000).toISOString().slice(0, 10)}, so replay starts there.` : '' });
    this.startReplay(Math.max(first > time ? 200 : 1, lowerBound(this.all, time)));
  }

  step(dir: 1 | -1): boolean {
    if (ses.getState().replay !== 'on') return false;
    if (dir === 1) {
      if (this.shown >= this.all.length) { this.pause(); ses.getState().set({ atEnd: true }); return false; }
      const i = this.shown++, b = this.all[i];
      for (const p of this.plots) if ((p.data[0]?.length ?? 0) < this.shown) p.data = compute(p.ind, this.all);
      this.main.update(this.point(b));
      for (const p of this.plots) this.updatePlot(p, i);
      ses.getState().set({ cutoff: b.time + TF_SECONDS[this.tf], atEnd: this.shown >= this.all.length });
      this.checkPaper(b);
    } else {
      if (this.shown <= 2) return false;
      this.shown--;
      const cutoff = this.all[this.shown - 1].time + TF_SECONDS[this.tf];
      this.main.setData(this.all.slice(0, this.shown).map((b) => this.point(b)));
      this.plots.forEach((p) => this.revealPlot(p));
      while (this.paperLog.length && this.paperLog[this.paperLog.length - 1].t > cutoff) this.paperLog.pop();
      ses.getState().set({ cutoff, atEnd: false, paper: this.paperLog[this.paperLog.length - 1]?.paper ?? freshPaper() });
      this.syncLevels(); this.syncMarkers();
    }
    if (!this.pointer) this.emitLegend(null);
    return true;
  }

  play() {
    if (ses.getState().replay !== 'on' || ses.getState().atEnd) return;
    clearInterval(this.playTimer);
    ses.getState().set({ playing: true });
    this.playTimer = setInterval(() => this.step(1), 1000 / ses.getState().speed);
  }
  pause() { clearInterval(this.playTimer); if (ses.getState().playing) ses.getState().set({ playing: false }); }
  toggle() { ses.getState().playing ? this.pause() : this.play(); }

  exitReplay(render = true) {
    this.pause();
    this.paperLog = [];
    ses.getState().set({ replay: 'off', atEnd: false, paper: freshPaper(), notice: '' });
    this.shown = this.all.length;
    if (render) { this.renderAll(); this.resetView(); }
  }

  // ---------- practice trades ----------

  private commitPaper(paper: Paper) {
    this.paperLog.push({ t: ses.getState().cutoff, paper });
    ses.getState().set({ paper });
    this.syncLevels(); this.syncMarkers();
  }

  order(side: Side, riskPct: number, stopAtr: number, targetR: number) {
    const { paper, replay } = ses.getState(), i = this.shown - 1, b = this.all[i];
    if (replay !== 'on' || paper.position || !b) return;
    const range = atr(this.all.slice(Math.max(0, i - 200), i + 1), 14).at(-1);
    if (!range) return ses.getState().set({ notice: 'Needs at least 14 bars of history to size the stop.' });
    this.commitPaper({ ...paper, position: openPosition(side, b.close, range * stopAtr, targetR, paper.balance * (riskPct / 100), b.time) });
  }

  private settle(price: number, time: number, reason: Trade['reason']) {
    const { paper } = ses.getState();
    const t = closePosition(paper.position!, price, time, reason);
    this.commitPaper({ balance: paper.balance + t.pnl, position: null, trades: [...paper.trades, t] });
  }
  closeOrder() {
    const b = this.all[this.shown - 1];
    if (ses.getState().paper.position && b) this.settle(b.close, b.time, 'manual');
  }
  private checkPaper(b: Bar) {
    const pos = ses.getState().paper.position;
    if (!pos) return;
    // After switching to a larger timeframe the first bar may include prices from before the entry. Judge it on its close only.
    const seen = b.time <= pos.time ? { ...b, open: b.close, high: b.close, low: b.close } : b;
    const hit = barExit(pos, seen);
    if (hit) this.settle(hit.price, b.time, hit.reason);
  }
  /** Unrealised result in R at the latest visible close. */
  openR() {
    const pos = ses.getState().paper.position, b = this.all[this.shown - 1];
    return pos && b ? closePosition(pos, b.close, b.time, 'manual').r : 0;
  }

  // ---------- coordinates ----------

  private indexOf(t: number) {
    const a = this.all, n = a.length, step = TF_SECONDS[this.tf];
    if (t >= a[n - 1].time) return n - 1 + (t - a[n - 1].time) / step;
    if (t <= a[0].time) return (t - a[0].time) / step;
    const i = lowerBound(a, t);
    return a[i].time === t ? i : i - 1 + (t - a[i - 1].time) / (a[i].time - a[i - 1].time);
  }
  private timeOf(i: number) {
    const a = this.all, n = a.length, step = TF_SECONDS[this.tf];
    if (i >= n) return a[n - 1].time + (i - n + 1) * step;
    if (i < 0) return a[0].time + i * step;
    return a[Math.round(i)].time;
  }
  private xOf(t: number) {
    const s = this.chart.timeScale(), i = this.indexOf(t), f = Math.floor(i);
    const a = s.logicalToCoordinate(f as any) ?? 0;
    return i === f ? a : a + ((s.logicalToCoordinate((f + 1) as any) ?? 0) - a) * (i - f);
  }
  private xy(d: Drawing): XY[] | null {
    if (!this.all.length) return null;
    const q = d.pts.map((p) => ({ x: this.xOf(p.t), y: this.main.priceToCoordinate(p.p) as number }));
    return q.some((p) => p.y === null) ? null : q;
  }
  private pointAt(p: XY, magnet = cfg.getState().magnet): Point | null {
    const i = this.chart.timeScale().coordinateToLogical(p.x) as number | null;
    let price = this.main.coordinateToPrice(p.y) as number | null;
    if (i === null || price === null) return null;
    const b = this.all[i];
    if (magnet && b && i < this.shown) {
      let best = 18;
      for (const v of [b.open, b.high, b.low, b.close]) {
        const gap = Math.abs((this.main.priceToCoordinate(v) as number) - p.y);
        if (gap < best) { best = gap; price = v; }
      }
    }
    return { t: this.timeOf(i), p: price };
  }

  private paintOverlay(ctx: CanvasRenderingContext2D, w: number, h: number) {
    if (!this.all.length) return;
    const digits = getSymbol(this.symbol).digits, sel = ses.getState().selected;
    const moving = this.drag?.kind === 'move' ? this.drag.d : null;
    const list = [...this.drawings().map((d) => (moving?.id === d.id ? moving : d)), this.draft, this.measure];
    for (const d of list) {
      if (!d) continue;
      const q = this.xy(d);
      if (q) paint(ctx, d, q, w, h, digits, d.id === sel || d.id === this.hover || d === this.draft,
        d.tool === 'measure' ? Math.round(this.indexOf(d.pts[1].t) - this.indexOf(d.pts[0].t)) : 0);
    }
    if (ses.getState().replay === 'pick' && this.pointer) {
      const x = this.pointer.x;
      ctx.fillStyle = alpha(C.ground, 0.72); ctx.fillRect(x, 0, w - x, h);
      ctx.fillStyle = C.accent; ctx.fillRect(x - 1, 0, 2, h);
    }
  }

  // ---------- drawings and pointer ----------

  drawings() { return cfg.getState().drawings[this.symbol] ?? []; }
  private saveDrawings(list: Drawing[], remember = true) {
    if (remember) { this.undo.push(this.drawings()); if (this.undo.length > 60) this.undo.shift(); }
    cfg.getState().set({ drawings: { ...cfg.getState().drawings, [this.symbol]: list } });
    this.requestPaint();
  }
  undoDrawing() { const p = this.undo.pop(); if (p) { this.saveDrawings(p, false); ses.getState().set({ selected: null }); } }
  editDrawing(id: string, patch: Partial<Drawing>, remember = true) { this.saveDrawings(this.drawings().map((d) => (d.id === id ? { ...d, ...patch } : d)), remember); }
  removeDrawing(id: string) { this.saveDrawings(this.drawings().filter((d) => d.id !== id)); ses.getState().set({ selected: null }); }
  clearDrawings() { this.saveDrawings([]); ses.getState().set({ selected: null }); }
  repaint() { this.requestPaint(); }

  /** Drop any half-finished gesture. */
  cancel() { this.drag = null; this.draft = null; this.measure = null; this.requestPaint(); }

  private local(e: PointerEvent): XY | null {
    const r = this.el.getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
    return p.x >= 0 && p.y >= 0 && p.x < this.chart.timeScale().width() && p.y < this.chart.panes()[0].getHeight() ? p : null;
  }
  private pick(p: XY): { d: Drawing; handle: number } | null {
    const w = this.el.clientWidth, h = this.el.clientHeight, sel = ses.getState().selected;
    const list = [...this.drawings()].sort((a, b) => Number(b.id === sel) - Number(a.id === sel));
    for (const d of list) {
      const q = this.xy(d);
      if (!q) continue;
      const handle = handles(d, q).findIndex((a) => Math.hypot(a.x - p.x, a.y - p.y) < 9);
      if (handle >= 0 || hitBody(d, q, p, w, h)) return { d, handle };
    }
    return null;
  }
  private levelAt(p: XY) {
    return this.levels.find((l) => l.onMove && Math.abs((this.main.priceToCoordinate(l.price) as number) - p.y) < 5);
  }

  private finish(d: Drawing) {
    this.draft = null; this.drag = null;
    if (d.tool === 'measure') this.measure = d;
    else this.saveDrawings([...this.drawings(), d]);
    ses.getState().set({ tool: null, selected: d.tool === 'measure' ? null : d.id });
    this.requestPaint();
  }

  private down = (e: PointerEvent) => {
    if (e.button !== 0 || !this.all.length) return;
    const p = this.local(e);
    if (!p) return;
    this.pointer = p;
    const { tool, replay } = ses.getState();
    this.measure = null;
    if (replay === 'pick') {
      const i = this.chart.timeScale().coordinateToLogical(p.x);
      if (i !== null) this.startReplay(i as number);
      return;
    }
    if (tool) {
      const at = this.pointAt(p);
      if (!at) return;
      if (this.draft) {
        const d = { ...this.draft, pts: [this.draft.pts[0], at] };
        this.drag = { kind: 'create', d, from: p, moved: true };
        this.draft = d;
        return;
      }
      const d: Drawing = { id: uid(), tool, pts: [at], color: DRAW_COLORS[0], width: 2 };
      if (tool === 'brush') { this.draft = d; this.drag = { kind: 'brush', d }; return; }
      if (CLICKS[tool] === 1) {
        if (tool === 'long' || tool === 'short') {
          const i = Math.max(0, Math.min(this.indexOf(at.t), this.shown - 1)) | 0;
          const a = atr(this.all.slice(Math.max(0, i - 100), i + 1), 14).at(-1) || at.p * 0.005, s = tool === 'long' ? 1 : -1;
          const t = this.timeOf(this.indexOf(at.t) + 24);
          d.pts = [at, { t, p: at.p + s * a * 4 }, { t, p: at.p - s * a * 2 }];
        }
        if (tool === 'text') d.text = 'Note';
        // Placed on release, so the press does not steal focus from the text box that opens.
        this.draft = d; this.drag = { kind: 'place', d };
        return this.requestPaint();
      }
      d.pts = [at, at];
      this.draft = d; this.drag = { kind: 'create', d, from: p, moved: false };
      return;
    }
    const hit = this.pick(p);
    if (hit) {
      const q = this.xy(hit.d)!;
      this.drag = { kind: 'move', d: hit.d, from: p, idx: hit.d.pts.map((a) => this.indexOf(a.t)), ys: q.map((a) => a.y), handle: hit.handle, moved: false };
      ses.getState().set({ selected: hit.d.id });
      return this.requestPaint();
    }
    const level = this.levelAt(p);
    if (level) { this.drag = { kind: 'level', id: level.id, price: level.price }; return; }
    if (ses.getState().selected) ses.getState().set({ selected: null });
    this.requestPaint();
  };

  private move = (e: PointerEvent) => {
    const p = this.local(e), g = this.drag;
    this.pointer = p;
    if (!this.all.length) return;
    if (!g) {
      if (this.draft && p) {
        const at = this.pointAt(p);
        if (at) this.draft = { ...this.draft, pts: [this.draft.pts[0], at] };
        this.requestPaint();
      } else if (e.target instanceof Node && this.el.contains(e.target)) {
        const { tool, replay } = ses.getState();
        const hit = p && !tool && replay !== 'pick' && e.buttons === 0 ? this.pick(p) : null;
        const cursor = !p ? '' : tool || replay === 'pick' ? 'crosshair' : hit ? (hit.handle >= 0 ? 'grab' : 'move') : this.levelAt(p) ? 'ns-resize' : '';
        // The chart sets its own inline cursor on inner elements, so ours is applied through an attribute selector.
        if (this.el.dataset.cursor !== cursor) this.el.dataset.cursor = cursor;
        if ((hit?.d.id ?? null) !== this.hover) { this.hover = hit?.d.id ?? null; this.requestPaint(); }
        if (replay === 'pick') this.requestPaint();
      }
      return;
    }
    if (!p || g.kind === 'place') return;
    if (g.kind === 'level') {
      const price = this.main.coordinateToPrice(p.y) as number | null;
      if (price !== null) { g.price = price; this.lines.get(g.id)?.applyOptions({ price }); }
      return;
    }
    if (g.kind === 'brush') {
      const at = this.pointAt(p, false);
      if (at) { g.d.pts.push(at); this.requestPaint(); }
      return;
    }
    if (Math.hypot(p.x - g.from.x, p.y - g.from.y) > 3) g.moved = true;
    if (!g.moved) return;
    const at = this.pointAt(p);
    if (!at) return;
    if (g.kind === 'create') { g.d = { ...g.d, pts: [g.d.pts[0], at] }; this.draft = g.d; }
    else if (g.handle >= 0) {
      const pts = [...g.d.pts];
      if ((g.d.tool === 'long' || g.d.tool === 'short') && g.handle > 0) {
        const s = (g.d.tool === 'long' ? 1 : -1) * (g.handle === 1 ? 1 : -1), entry = pts[0].p;
        const price = s > 0 ? Math.max(at.p, entry) : Math.min(at.p, entry);
        pts[g.handle] = { ...pts[g.handle], p: price };
        if (g.handle === 1) { pts[1] = { ...pts[1], t: Math.max(at.t, this.timeOf(this.indexOf(pts[0].t) + 2)) }; pts[2] = { ...pts[2], t: pts[1].t }; }
      } else pts[g.handle] = at;
      g.d = { ...g.d, pts };
    } else {
      const s = this.chart.timeScale(), di = (s.coordinateToLogical(p.x) as number) - (s.coordinateToLogical(g.from.x) as number), dy = p.y - g.from.y;
      g.d = { ...g.d, pts: g.idx.map((i, k) => ({ t: this.timeOf(Math.round(i) + di), p: (this.main.coordinateToPrice(g.ys[k] + dy) as number) ?? g.d.pts[k].p })) };
    }
    this.requestPaint();
  };

  private up = () => {
    const g = this.drag;
    if (!g) return;
    this.drag = null;
    if (g.kind === 'level') this.levels.find((l) => l.id === g.id)?.onMove?.(g.price);
    else if (g.kind === 'place') this.finish(g.d);
    else if (g.kind === 'brush') g.d.pts.length > 2 ? this.finish(g.d) : this.cancel();
    else if (g.kind === 'create') { if (g.moved) this.finish(g.d); }
    else if (g.moved) this.editDrawing(g.d.id, { pts: g.d.pts });
    this.requestPaint();
  };
}

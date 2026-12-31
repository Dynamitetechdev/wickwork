import {
  AreaSeries, BarSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, PriceScaleMode,
  TrackingModeExitMode, createChart, createSeriesMarkers, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi,
  type ISeriesPrimitive, type SeriesMarker, type SeriesType, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import { clock, closedCount, lowerBound } from './bars.ts';
import { barExit, closePosition, openPosition } from './backtest.ts';
import type { Env, XY } from './drawings.ts';
import { fetchBars, followBars } from './feed.ts';
import { INDICATORS, atr, compute, type Indicator, type Series } from './indicators.ts';
import { DrawingController } from './interaction.ts';
import { modKey } from './keys.ts';
import { detect, type Smc } from './smc.ts';
import { paintSmc } from './smcPaint.ts';
import { freshPaper, useSession, useSettings, type Paper, type Pointer } from './store.ts';
import { getSymbol, type Source } from './symbols.ts';
import { C, FONT, alpha, ink } from './theme.ts';
import { TF_SECONDS, type Bar, type ChartStyle, type Drawing, type Point, type Side, type Timeframe, type Trade } from './types.ts';

export type Legend = { /** The newest bar shown, whichever one is being inspected. */ last: Bar; bar: Bar; prev: Bar | null; values: Map<string, (number | null)[]> };
type Level = { id: string; price: number; color: string; title: string; onMove?: (p: number) => void };
type Plot = { ind: Indicator; series: ISeriesApi<any>[]; data: Series[] };

const MAX_BARS = 20000;
/** Smart money detection reads this many of the latest bars. */
const SMC_BARS = 3000;
const ses = useSession, cfg = useSettings;
const ts = (t: number) => t as UTCTimestamp;
/** Whether black text reads better than white on this colour. */
const light = (hex: string) => { const n = parseInt(hex.slice(1, 7), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 160; };

export class ChartEngine {
  private chart: IChartApi;
  private main!: ISeriesApi<any>;
  private markers!: ISeriesMarkersPluginApi<Time>;
  private plots: Plot[] = [];
  /** Everything that can be done to a drawing. */
  readonly draw = new DrawingController(this);
  all: Bar[] = [];
  shown = 0;
  symbol = '';
  tf: Timeframe = '1h';
  private style: ChartStyle = 'candles';
  private token = 0;
  private stopFeed: (() => void) | null = null;
  private loadingOlder: Promise<number> | null = null;
  private noMore = false;
  private source: Source = 'binance';
  private scale = { log: false, percent: false, invert: false };
  /** First bar in view that percentages are counted from. */
  private base = -1;
  private bigPane: number | null = null;
  private smallPanes = new Set<number>();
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
  private smc: { key: string; shift: number; found: Smc } | null = null;
  private levels: Level[] = [];
  private lines = new Map<string, IPriceLine>();
  private testTrades: Trade[] = [];
  private paperLog: { t: number; paper: Paper }[] = [];
  private off: (() => void)[] = [];
  private countdown = false;
  private clockText = '';
  private clockTimer: ReturnType<typeof setTimeout> | undefined;
  /** Bar under the crosshair. New prices leave the legend alone while it is set. */
  private inspected: number | null = null;
  /** Told where the crosshair is, or null when it goes away. */
  onProbe: ((p: XY | null) => void) | null = null;

  constructor(readonly el: HTMLElement, private onLegend: (l: Legend | null) => void) {
    this.chart = createChart(el, {
      autoSize: true, layout: { fontFamily: FONT, fontSize: 12 }, crosshair: { mode: CrosshairMode.Normal },
      timeScale: { timeVisible: true, rightOffset: 8, minBarSpacing: 0.4 }, kineticScroll: { mouse: true, touch: true },
    });
    this.colorChart(cfg.getState().grid);
    this.buildMain();
    this.chart.subscribeCrosshairMove((p) => {
      this.inspected = p.logical == null ? null : Math.round(p.logical);
      this.emitLegend(this.inspected);
      this.onProbe?.(p.logical == null || !p.point || p.paneIndex ? null : { x: p.point.x, y: p.point.y });
    });
    this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      this.movedAt = performance.now();
      if (this.scale.percent) this.rebase();
      if (r && r.from < 600 && this.all.length && this.all.length < MAX_BARS) void this.loadOlder();
    });
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void, target: HTMLElement | Window = el) => {
      target.addEventListener(k, f as EventListener, { capture: true, passive: false });
      this.off.push(() => target.removeEventListener(k, f as EventListener, { capture: true }));
    };
    on('pointerdown', () => { this.pressed = true; });
    for (const k of ['pointerup', 'pointercancel'] as const) on(k, () => { this.pressed = false; }, window);
    const { draw } = this;
    on('pointerdown', draw.down); on('pointermove', draw.move, window); on('pointerup', draw.up, window); on('pointercancel', draw.up, window);
    // While we own the gesture the chart must not pan underneath it.
    const block = (e: Event) => { if (draw.drag) e.stopPropagation(); };
    on('mousedown', block); on('touchstart', block); on('touchmove', block);
    // Browsers follow a touch with a mouse click at the same spot, which would hit whatever sheet or menu has just opened there.
    on('touchend', (e) => { if (e.cancelable && !(e.target as Element).closest('a')) e.preventDefault(); });
    on('dblclick', (e) => { if (!draw.doubleClick(e)) this.sizePane(e); });
    // Browsers on a Mac already turn Shift and the wheel into a sideways scroll. Others leave it to the page.
    on('wheel', (e) => { if (e.shiftKey && !e.deltaX && e.deltaY) { e.preventDefault(); e.stopPropagation(); this.scroll(e.deltaY / (this.chart.timeScale().options().barSpacing || 6)); } });
    on('contextmenu', draw.menu); on('pointerleave', draw.leave);
  }

  destroy() {
    this.token++;
    this.stopFeed?.(); this.off.forEach((f) => f());
    clearInterval(this.playTimer); clearTimeout(this.plotTimer); clearTimeout(this.themeTimer); clearTimeout(this.clockTimer); cancelAnimationFrame(this.frame); this.cancelStaged();
    this.chart.remove();
  }

  // ---------- data ----------

  async load(symbol: string, tf: Timeframe) {
    const token = ++this.token, changed = symbol !== this.symbol, { replay, cutoff } = ses.getState();
    this.stopFeed?.(); this.stopFeed = null;
    if (changed) {
      if (replay !== 'off') this.exitReplay(false);
      this.draw.reset();
    } else this.pause();
    const keep = !changed && replay === 'on' ? cutoff : 0;
    this.setTests([]);
    this.draw.cancel();
    ses.getState().set({ status: 'loading', error: '', selected: [], menu: null, live: false, notice: '' });
    try {
      const { bars, source, more } = await fetchBars(symbol, tf);
      if (token !== this.token) return;
      if (!bars.length) throw new Error('No prices for this timeframe');
      this.symbol = symbol; this.tf = tf; this.all = bars; this.loadingOlder = null;
      this.noMore = !more; this.source = source;
      this.formatPrices();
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
      ses.getState().set({ status: 'ready', atEnd: this.shown >= this.all.length, source });
      this.stopFeed = followBars(symbol, tf, source, (b) => token === this.token && this.merge(b), (p) => token === this.token && this.tick(p),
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
          const { bars: page, more } = await fetchBars(symbol, tf, { before: (older[0] ?? this.all[0]).time, source: this.source });
          if (token !== this.token) return 0;
          older = page.concat(older);
          done = !more;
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
      if (this.inspected === null) this.emitLegend(null);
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
    const labels = [{
      visible: () => !!self.clockText && self.shown > 0, text: () => self.clockText,
      // Just under the price. The library nudges it along if another label is there.
      coordinate: () => (self.shown ? (self.main.priceToCoordinate(self.lastClose()) as number | null) ?? -100 : -100) + 18,
      backColor: () => C.muted, textColor: () => (light(C.muted) ? '#000000' : '#FFFFFF'),
    }];
    // The top layer of the scale is painted after the live price and the crosshair label, so nothing covers a mark or pushes it off its line.
    const marker = { draw: (target: any) => target.useMediaCoordinateSpace((s: any) => self.paintMarks(s.context, s.mediaSize.width, s.mediaSize.height)) };
    const marks = [{ zOrder: () => 'top' as const, renderer: () => marker }];
    const primitive: ISeriesPrimitive<Time> = {
      attached: (p) => { self.requestPaint = p.requestUpdate; }, detached: () => {}, paneViews: () => views, priceAxisViews: () => labels, priceAxisPaneViews: () => marks,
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
    if (this.symbol) this.formatPrices();
    this.main.setData(this.all.slice(0, this.shown).map((b) => this.point(b)));
    this.syncLevels(); this.syncMarkers();
  }

  /** Counts down to the close of the newest candle, beside its price. */
  setCountdown(on: boolean) { this.countdown = on; this.runClock(); }
  private runClock() {
    clearTimeout(this.clockTimer);
    const last = this.all[this.all.length - 1], left = last ? last.time + TF_SECONDS[this.tf] - Date.now() / 1000 : -99;
    // The next candle can take a few seconds to arrive. After that the market is closed and there is nothing to count.
    const text = this.countdown && ses.getState().replay === 'off' && left > -30 ? clock(Math.ceil(left)) : '';
    if (text !== this.clockText) { this.clockText = text; this.requestPaint(); }
    if (this.countdown) this.clockTimer = setTimeout(() => this.runClock(), 1000 - (Date.now() % 1000) + 5);
  }

  setScale(log: boolean, percent: boolean, invert: boolean) {
    this.scale = { log, percent, invert };
    this.chart.priceScale('right').applyOptions({ mode: log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal, invertScale: invert });
    if (this.symbol) this.formatPrices();
    this.requestPaint();
  }
  /**
   * Percentages only change what the axis says. The library's own percentage mode would count
   * each moving average from its own first value and pull it away from the candles.
   */
  private formatPrices() {
    const digits = getSymbol(this.symbol).digits, minMove = 10 ** -digits;
    this.base = this.firstInView();
    const from = this.all[this.base]?.close;
    this.main.applyOptions({ priceFormat: this.scale.percent && from
      ? { type: 'custom', minMove, formatter: (p: number) => { const v = (p / from - 1) * 100; return `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(2)}%`; } }
      : { type: 'price', precision: digits, minMove } });
  }
  private firstInView() { const r = this.chart.timeScale().getVisibleLogicalRange(); return r ? Math.max(0, Math.min(this.shown - 1, Math.ceil(r.from))) : 0; }
  private rebase() { if (this.all.length && this.firstInView() !== this.base) this.formatPrices(); }

  setIndicators(list: Indicator[]) {
    const panes = this.chart.panes().length;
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
    if (this.chart.panes().length !== panes) { this.bigPane = null; this.smallPanes.clear(); }
    this.layPanes();
    this.renderPlots();
    this.emitLegend(null);
  }

  /** Double-click gives a pane the whole height, and with Command it folds the pane away. The same again puts it back. */
  private sizePane(e: MouseEvent) {
    const box = this.el.getBoundingClientRect(), panes = this.chart.panes(), y = e.clientY - box.top;
    if (panes.length < 2 || e.clientX - box.left >= this.chart.timeScale().width()) return;
    let end = 0;
    const i = panes.findIndex((p) => y < (end += p.getHeight() + 1));
    if (i < 0) return;
    if (modKey(e)) { this.bigPane = null; if (!this.smallPanes.delete(i) && this.smallPanes.size < panes.length - 1) this.smallPanes.add(i); }
    else { this.smallPanes.clear(); this.bigPane = this.bigPane === i ? null : i; }
    this.layPanes();
  }
  private layPanes() {
    const panes = this.chart.panes(), room = panes.reduce((a, p) => a + p.getHeight(), 0) || 1;
    const folded = (i: number) => (this.bigPane === null ? this.smallPanes.has(i) : this.bigPane !== i), open = panes.reduce((a, _, i) => a + (folded(i) ? 0 : i ? 1 : 4), 0);
    // A folded pane keeps a strip to double-click.
    const strip = (30 * open) / Math.max(60, room - 30 * panes.filter((_, i) => folded(i)).length);
    panes.forEach((p, i) => p.setStretchFactor(folded(i) ? strip : i ? 1 : 4));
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
    this.renderPlots(); this.syncLevels(); this.syncMarkers(); this.emitLegend(null); this.requestPaint(); this.runClock();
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

  scroll(bars: number) {
    const s = this.chart.timeScale(), r = s.getVisibleLogicalRange();
    if (!r) return;
    // Keeps a few candles in sight at either end.
    const by = Math.max(3 - r.to, Math.min(this.shown - 3 - r.from, bars));
    s.setVisibleLogicalRange({ from: r.from + by, to: r.to + by });
  }
  /** Moves by a share of what is on screen. */
  page(share: number) { const r = this.chart.timeScale().getVisibleLogicalRange(); if (r) this.scroll((r.to - r.from) * share); }
  zoom(by: number) {
    const s = this.chart.timeScale(), r = s.getVisibleLogicalRange();
    if (!r) return;
    const wide = Math.max(8, Math.min(this.el.clientWidth / 0.4, (r.to - r.from) * by));
    // The right edge holds still, so the latest candle stays where it is.
    s.setVisibleLogicalRange({ from: r.to - wide, to: r.to });
  }

  /** A tap shows one bar's prices, and the next tap goes back to the latest. */
  inspect(p: XY) {
    const at = this.pointAt(p, false), i = this.barAt(p.x);
    if (this.inspected !== null || !at || !this.all[i] || i >= this.shown) return this.clearInspect();
    this.chart.setCrosshairPosition(at.p, ts(at.t), this.main);
  }
  clearInspect() {
    this.chart.clearCrosshairPosition();
    // Clearing it from code does not always report back.
    this.inspected = null; this.emitLegend(null); this.onProbe?.(null);
  }
  /** After a long press the crosshair normally stays until the next tap. Over a drawing it should go with the finger, because a menu opens. */
  holdCrosshair(hold: boolean) { this.chart.applyOptions({ trackingMode: { exitMode: hold ? TrackingModeExitMode.OnNextTap : TrackingModeExitMode.OnTouchEnd } }); }

  private emitLegend(at: number | null) {
    const i = at === null || at >= this.shown || at < 0 ? this.shown - 1 : at;
    if (i < 0 || !this.all[i]) return this.onLegend(null);
    this.onLegend({ last: this.all[this.shown - 1], bar: this.all[i], prev: this.all[i - 1] ?? null, values: new Map(this.plots.map((p) => [p.ind.id, p.data.map((s) => s[i] ?? null)])) });
  }

  screenshot() { return this.chart.takeScreenshot(true); }

  // ---------- levels and markers ----------

  syncLevels() {
    const { alerts } = cfg.getState(), { paper, replay } = ses.getState();
    const next: Level[] = alerts.filter((a) => a.symbol === this.symbol && !a.firedAt && !a.drawing && !a.paused).map((a) => ({
      id: a.id, price: a.price, color: C.accent, title: a.note || 'Alert',
      onMove: (price) => cfg.getState().set({ alerts: cfg.getState().alerts.map((x) => (x.id === a.id ? { ...x, price, side: null, ringing: undefined } : x)) }),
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

  /** Loads history back to a date and puts it mid-chart. During replay it goes no further than the candles reached. */
  async goToDate(time: number) {
    const token = this.token;
    if (!this.all.length) return;
    ses.getState().set({ notice: 'Loading history…' });
    await this.reach(time);
    if (token !== this.token) return;
    const first = this.all[0].time, last = this.all[this.shown - 1].time;
    ses.getState().set({ notice: first > time ? `The earliest ${this.tf} bar available is ${new Date(first * 1000).toISOString().slice(0, 10)}.` : '' });
    this.goTo(Math.min(last, time));
  }

  // ---------- replay ----------

  pickReplay() {
    this.pause();
    ses.getState().set({ replay: 'pick', tool: null, selected: [] });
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
    if (this.inspected === null) this.emitLegend(null);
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

  indexOf(t: number) {
    const a = this.all, n = a.length, step = TF_SECONDS[this.tf];
    if (t >= a[n - 1].time) return n - 1 + (t - a[n - 1].time) / step;
    if (t <= a[0].time) return (t - a[0].time) / step;
    const i = lowerBound(a, t);
    return a[i].time === t ? i : i - 1 + (t - a[i - 1].time) / (a[i].time - a[i - 1].time);
  }
  timeOf(i: number) {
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
  /** The middle of the candle nearest to x. */
  snapX(x: number) { const s = this.chart.timeScale(), i = s.coordinateToLogical(x); return i === null ? x : s.logicalToCoordinate(i) ?? x; }
  xy(d: Drawing): XY[] | null {
    if (!this.all.length) return null;
    const q = d.pts.map((p) => ({ x: this.xOf(p.t), y: this.main.priceToCoordinate(p.p) as number }));
    return q.some((p) => p.y === null) ? null : q;
  }
  pointAt(p: XY, magnet = cfg.getState().magnet): Point | null {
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

  /** Exact prices of the selected drawing, on the price scale. */
  private paintMarks(ctx: CanvasRenderingContext2D, w: number, h: number) {
    if (!this.all.length) return;
    const tall = 18, seen = new Set<string>(), format = this.main.priceFormatter();
    const list = this.draw.marks().flatMap(({ p, color }) => {
      const y = this.main.priceToCoordinate(p) as number | null, text = format.format(p), key = text + color;
      if (y === null || y < 0 || y > h || seen.has(key)) return [];
      seen.add(key);
      return [{ y, text, color }];
    }).sort((a, b) => a.y - b.y);
    ctx.save(); ctx.font = `12px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let floor = -Infinity;
    for (const { y, text, color } of list) {
      // Two prices closer together than a label is tall sit one under the other.
      const at = Math.max(y, floor);
      floor = at + tall + 1;
      ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(0, at - tall / 2, w - 3, tall, [0, 2, 2, 0]); ctx.fill();
      ctx.fillStyle = light(color) ? '#000000' : '#FFFFFF'; ctx.fillText(text, 9, at + 0.5, w - 14);
    }
    ctx.restore();
  }

  private paintOverlay(ctx: CanvasRenderingContext2D, w: number, h: number) {
    if (!this.all.length) return;
    const env = this.env(w, h), { smc } = cfg.getState(), { pointer } = this.draw;
    if (smc.on) { const s = this.findSmc(); if (s) paintSmc(ctx, s.found, smc, s.shift, env); }
    this.draw.paint(ctx, env);
    if (ses.getState().replay === 'pick' && pointer) {
      const x = pointer.x;
      ctx.fillStyle = alpha(C.ground, 0.72); ctx.fillRect(x, 0, w - x, h);
      ctx.fillStyle = C.accent; ctx.fillRect(x - 1, 0, 2, h);
    }
  }

  env(w: number, h: number): Env {
    const scale = this.chart.timeScale(), { account, risk } = cfg.getState();
    return {
      w, h, touch: this.draw.touch, digits: getSymbol(this.symbol).digits, bars: this.all, shown: this.shown, step: TF_SECONDS[this.tf], account, risk, dollars: /USD[TC]?(\.P)?$|^(GOLD|SILVER)$/.test(this.symbol),
      x: (i) => { const f = Math.floor(i), a = scale.logicalToCoordinate(f as any) ?? 0; return i === f ? a : a + ((scale.logicalToCoordinate((f + 1) as any) ?? 0) - a) * (i - f); },
      y: (p) => (this.main.priceToCoordinate(p) as number) ?? 0, index: (t) => this.indexOf(t),
    };
  }
  /** Detection runs again only when a bar closes or its settings change, never on a tick. */
  private findSmc() {
    const { length, by, tolerance } = cfg.getState().smc, step = TF_SECONDS[this.tf];
    let end = this.shown;
    if (ses.getState().replay === 'off' && end && this.all[end - 1].time + step > Date.now() / 1000) end--;
    if (end < 30) return null;
    const shift = Math.max(0, end - SMC_BARS), key = [this.symbol, this.tf, this.all[shift].time, this.all[end - 1].time, this.all[end - 1].close, shift, length, by, tolerance].join();
    if (this.smc?.key !== key) this.smc = { key, shift, found: detect(this.all.slice(shift, end), step, { length, by, tolerance }) };
    return this.smc;
  }

  // ---------- drawings and pointer ----------

  repaint() { this.requestPaint(); }
  setPointer(p: Pointer) { this.chart.applyOptions({ crosshair: { mode: p === 'arrow' ? CrosshairMode.Hidden : CrosshairMode.Normal } }); this.el.dataset.pointer = p; }
  ready() { return this.all.length > 0; }
  size() { return { w: this.chart.timeScale().width(), h: this.chart.panes()[0].getHeight() }; }
  lastClose() { return this.all[this.shown - 1].close; }
  priceAt(y: number) { return this.main.coordinateToPrice(y) as number | null; }
  barAt(x: number) { return this.chart.timeScale().coordinateToLogical(x) as number; }
  /** Bars on screen, leaving out any replay has not reached. */
  inView() {
    const r = this.chart.timeScale().getVisibleLogicalRange();
    return r && this.shown ? { from: Math.max(0, Math.ceil(r.from)), to: Math.min(this.shown - 1, Math.floor(r.to)) } : null;
  }
  /** Scroll so bars `a` to `b` are in view, keeping the zoom unless they need more room. */
  reveal(a: number, b: number) {
    const s = this.chart.timeScale(), r = s.getVisibleLogicalRange();
    if (!r || (a >= r.from && b <= r.to)) return;
    const half = Math.max(r.to - r.from, (b - a) * 1.3) / 2, mid = (a + b) / 2;
    s.setVisibleLogicalRange({ from: mid - half, to: mid + half });
  }
  pickBar(p: XY) { const i = this.barAt(p.x); if (i !== null) this.startReplay(i); }
  /** Pointer position inside the price pane, or null. */
  local(e: MouseEvent): XY | null {
    const r = this.el.getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top }, { w, h } = this.size();
    return p.x >= 0 && p.y >= 0 && p.x < w && p.y < h ? p : null;
  }
  /** Whether the pointer is over the price scale beside the candles. */
  onScale(e: MouseEvent) { const r = this.el.getBoundingClientRect(), { w, h } = this.size(), y = e.clientY - r.top; return e.clientX - r.left >= w && y >= 0 && y < h; }
  levelAt(p: XY) { return this.levels.find((l) => l.onMove && Math.abs((this.main.priceToCoordinate(l.price) as number) - p.y) < (this.draw.touch ? 12 : 5)); }
  previewLevel(id: string, price: number) { this.lines.get(id)?.applyOptions({ price }); }
  dropLevel(id: string, price: number) { this.levels.find((l) => l.id === id)?.onMove?.(price); }
}

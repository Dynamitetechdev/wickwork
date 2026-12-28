import type { Drawing, Level, Style, ToolId } from './types.ts';

export type GroupId = 'lines' | 'channels' | 'fib' | 'shapes' | 'notes' | 'measure' | 'smc';
export type Tool = {
  name: string; group: GroupId;
  /** Points to place. Infinity keeps adding until finished; 0 is freehand. */
  clicks: number;
  /** Tools of one family share templates. Null means no style to save. */
  family: string | null; key?: string; /** TradingView's shortcut, written as in `lib/keys.ts`. */ combo?: string; color?: string;
  /** `line` and `box` can carry a label; `own` is made of its text. */
  label?: 'line' | 'box' | 'own';
  /** Filled, so it gives way to lines under the pointer. */
  area?: boolean; extend?: 'right' | 'both'; levels?: number[];
};
const BLUE = '#6FB7E9', GREEN = '#A3CF62', RED = '#F07A5A', GOLD = '#F0B429';
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const line = (name: string, clicks: number, more: Partial<Tool> = {}): Tool => ({ name, group: 'lines', clicks, family: 'line', label: 'line', ...more });
const channel = (name: string, clicks: number, more: Partial<Tool> = {}): Tool => ({ name, group: 'channels', clicks, family: 'channel', color: BLUE, area: true, extend: 'both', ...more });
const fib = (id: string, name: string, clicks: number, levels: number[], more: Partial<Tool> = {}): Tool => ({ name, group: 'fib', clicks, family: id, levels, ...more });
const shape = (name: string, clicks: number, more: Partial<Tool> = {}): Tool => ({ name, group: 'shapes', clicks, family: 'shape', color: BLUE, label: 'box', area: true, ...more });
const note = (name: string, clicks: number, more: Partial<Tool> = {}): Tool => ({ name, group: 'notes', clicks, family: 'text', label: 'own', ...more });
const gauge = (name: string, clicks: number, more: Partial<Tool> = {}): Tool => ({ name, group: 'measure', clicks, family: null, area: true, ...more });

export const TOOLS: Record<ToolId, Tool> = {
  trend: line('Trend line', 2, { key: 't', combo: 'Alt+T', extend: 'both' }), arrow: line('Arrow', 2, { key: 'a' }), ray: line('Ray', 2, { key: 'r' }), extended: line('Extended line', 2),
  hline: line('Horizontal line', 1, { key: 'h', combo: 'Alt+H' }), hray: line('Horizontal ray', 1), hseg: line('Horizontal segment', 2, { extend: 'both' }),
  vline: line('Vertical line', 1, { key: 'v', combo: 'Alt+V' }), cross: line('Cross line', 1, { combo: 'Alt+C', label: undefined }), info: line('Info line', 2), angle: line('Trend angle', 2),
  channel: channel('Parallel channel', 3, { key: 'c' }), regression: channel('Regression trend', 2), flat: channel('Flat top/bottom', 3), disjoint: channel('Disjoint channel', 4, { extend: undefined }),
  pitchfork: channel('Pitchfork', 3, { extend: undefined }), schiff: channel('Schiff pitchfork', 3, { extend: undefined }),
  schiff2: channel('Modified Schiff pitchfork', 3, { extend: undefined }), inside: channel('Inside pitchfork', 3, { extend: undefined }),
  fib: fib('fib', 'Fib retracement', 2, FIB, { key: 'f', combo: 'Alt+F', extend: 'both' }),
  fibext: fib('fibext', 'Trend-based fib extension', 3, [0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618], { extend: 'both' }),
  fibchannel: fib('fibchannel', 'Fib channel', 3, [0, 0.382, 0.5, 0.618, 1, 1.618], { extend: 'both' }),
  fibtime: fib('fibtime', 'Fib time zone', 2, [0, 1, 2, 3, 5, 8, 13, 21, 34, 55]), fibfan: fib('fibfan', 'Fib speed resistance fan', 2, [0.25, 0.382, 0.5, 0.618, 0.75, 1]),
  fibarc: fib('fibarc', 'Fib arcs', 2, [0.236, 0.382, 0.5, 0.618, 0.786, 1]), fibcircle: fib('fibcircle', 'Fib circles', 2, [0.382, 0.618, 1, 1.618, 2.618]),
  fibspiral: { ...fib('fibspiral', 'Fib spiral', 2, []), levels: undefined }, fibwedge: fib('fibwedge', 'Fib wedge', 3, [0.236, 0.382, 0.5, 0.618, 0.786, 1]),
  pitchfan: fib('pitchfan', 'Pitchfan', 3, [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1]),
  premium: fib('premium', 'Premium and discount', 2, [0, 0.5, 1], { group: 'smc', extend: 'right' }),
  path: shape('Path', Infinity, { key: 'p', area: false, color: undefined, family: 'path' }), polyline: shape('Polyline', Infinity, { area: false }), brush: shape('Brush', 0, { key: 'd', family: 'brush', label: undefined, area: false, color: undefined }),
  rect: shape('Rectangle', 2, { key: 'b', combo: 'Alt+Shift+R', family: 'rect', extend: 'right', color: undefined }), rotrect: shape('Rotated rectangle', 3), circle: shape('Circle', 2), ellipse: shape('Ellipse', 2), triangle: shape('Triangle', 3),
  arc: shape('Arc', 3, { area: false }), curve: shape('Curve', 3, { area: false }), curve2: shape('Double curve', 4, { area: false }),
  text: note('Text', 1, { key: 'n' }), note: note('Note', 1), comment: note('Comment', 1, { color: BLUE }), callout: note('Callout', 2, { color: BLUE }), pricenote: note('Price note', 2, { color: BLUE }),
  signpost: note('Signpost', 1, { color: BLUE }), flag: note('Flag mark', 1, { color: RED }), up: note('Arrow up', 1, { color: GREEN }), down: note('Arrow down', 1, { color: RED }),
  long: gauge('Long position', 1, { key: 'l' }), short: gauge('Short position', 1, { key: 's' }), pricerange: gauge('Price range', 2), daterange: gauge('Date range', 2), range: gauge('Date and price range', 2),
  measure: gauge('Quick measure (not saved)', 2, { key: 'm' }), forecast: gauge('Forecast', 2, { area: false }), bars: gauge('Bars pattern', 2), ghost: gauge('Ghost feed', Infinity, { area: false }),
};
export const TOOL_IDS = Object.keys(TOOLS) as ToolId[];
export const GROUPS: [GroupId, string][] = [
  ['lines', 'Lines'], ['channels', 'Channels and pitchforks'], ['fib', 'Fibonacci'], ['shapes', 'Shapes'], ['notes', 'Text and marks'], ['measure', 'Measure and project'], ['smc', 'Smart money'],
];
export const levelsOf = (d: Drawing): Level[] => d.levels ?? (TOOLS[d.tool].levels ?? []).map((v) => ({ v }));
/** What a drawing is called in lists: its given name, then its text, then its tool. */
export const nameOf = (d: Drawing) => d.name || d.text || TOOLS[d.tool].name;
export const startText = (t: ToolId) => (({ text: 'Text', note: 'Note', comment: 'Comment', callout: 'Callout', signpost: 'Event', flag: 'Flag' }) as Partial<Record<ToolId, string>>)[t];

/** What to do next when drawing with a finger. `n` points are down already. */
export function touchHint(tool: ToolId, n: number, aimed: boolean): string {
  const all = TOOLS[tool].clicks;
  if (all === 0) return 'Press and draw';
  if (aimed) return all === Infinity && n > 1 ? 'Tap to add this point' : 'Tap the chart to place it here';
  if (all === Infinity) return n ? 'Tap or drag to the next point' : 'Tap the first point, or drag to aim';
  return all === 1 ? 'Tap the chart, or drag to aim' : `Point ${n + 1} of ${all}: tap, or drag to aim`;
}
export function hintFor(tool: ToolId): string {
  const n = TOOLS[tool].clicks;
  if (tool === 'bars') return 'Drag across the candles to copy';
  if (n === Infinity) return 'Click to add points. Double-click, Enter or Esc to finish';
  return n === 0 ? 'Press and draw' : n === 1 ? 'Click the chart' : n === 2 ? 'Drag, or click two points' : `Click ${n} points`;
}

/** Ready-made smart money markings: a normal tool with its look and label filled in. */
export type Preset = { /** Also the key used to pin it. */ id: string; name: string; section: string; tool: ToolId; style: Style };
const seg = (text: string, name: string, color: string, dash?: Style['dash']): Omit<Preset, 'id' | 'section'> => ({ name, tool: 'hseg', style: { color, width: 1, dash, text } });
const tag = (text: string, name: string, tool: 'up' | 'down'): Omit<Preset, 'id' | 'section'> => ({ name, tool, style: { color: tool === 'up' ? GREEN : RED, width: 1, text } });
const zone = (text: string, name: string, color: string, more: Partial<Style> = {}): Omit<Preset, 'id' | 'section'> => ({ name, tool: 'rect', style: { color, width: 1, fill: 0.16, extend: true, track: true, align: 'end', text, ...more } });
const gapZone = (text: string, name: string, color: string) => zone(text, name, color, { width: 0, mid: true });
const sections: [string, Omit<Preset, 'id' | 'section'>[]][] = [
  ['Structure', [
    seg('BOS', 'Break of structure (BOS)', BLUE), seg('CHoCH', 'Change of character (CHoCH)', GOLD, 'dashed'), seg('MSS', 'Market structure shift (MSS)', '#D58BE0', 'dashed'),
    tag('HH', 'Higher high', 'down'), tag('HL', 'Higher low', 'up'), tag('LH', 'Lower high', 'down'), tag('LL', 'Lower low', 'up'), tag('Swing high', 'Swing high', 'down'), tag('Swing low', 'Swing low', 'up'),
  ]],
  ['Liquidity', [
    seg('BSL $$$', 'Buy-side liquidity', GREEN, 'dotted'), seg('SSL $$$', 'Sell-side liquidity', RED, 'dotted'), seg('EQH', 'Equal highs', GREEN, 'dotted'), seg('EQL', 'Equal lows', RED, 'dotted'),
    seg('Sweep', 'Liquidity sweep', GOLD), seg('IDM', 'Inducement', GOLD, 'dotted'), seg('IRL', 'Internal liquidity', BLUE, 'dotted'), seg('ERL', 'External liquidity', BLUE),
  ]],
  ['Order blocks', [
    zone('Bullish OB', 'Bullish order block', GREEN), zone('Bearish OB', 'Bearish order block', RED), zone('Breaker', 'Breaker block', '#D58BE0'),
    zone('Mitigation', 'Mitigation block', BLUE), zone('Rejection', 'Rejection block', GOLD), zone('Propulsion', 'Propulsion block', BLUE, { dash: 'dashed' }),
  ]],
  ['Imbalances', [
    gapZone('Bullish FVG', 'Bullish fair value gap', GREEN), gapZone('Bearish FVG', 'Bearish fair value gap', RED), gapZone('iFVG', 'Inverse fair value gap', '#D58BE0'),
    gapZone('BPR', 'Balanced price range', BLUE), gapZone('VI', 'Volume imbalance', GOLD),
  ]],
  ['Range', [
    { name: 'Premium and discount', tool: 'premium', style: { color: BLUE, width: 1, extend: true } },
    { name: 'Optimal trade entry (OTE)', tool: 'fib', style: { color: GOLD, width: 1, extend: true, levels: [0, 0.5, 0.618, 0.705, 0.79, 1].map((v) => ({ v })) } },
  ]],
];
export const PRESETS: Preset[] = sections.flatMap(([section, list]) => list.map((p) => ({ ...p, section, id: p.name })));

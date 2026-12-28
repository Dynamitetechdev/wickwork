import { TOOLS } from './tools.ts';
import type { Drawing, Style, Template, ToolId } from './types.ts';

/** Null when there is no look to save, as with positions and ranges. */
export const familyOf = (tool: ToolId) => TOOLS[tool].family;
/** Tools that can carry a label next to them. */
export const canLabel = (tool: ToolId) => TOOLS[tool].label === 'line' || TOOLS[tool].label === 'box';

const KEYS = ['color', 'width', 'dash', 'fill', 'extend', 'extendLeft', 'mid', 'track', 'levels', 'plain', 'opacity', 'fillColor', 'prices', 'stats', 'boxed', 'text', 'size', 'align', 'side'] as const satisfies readonly (keyof Style)[];

/** What a template remembers. Notes keep their own words. */
export function styleOf(d: Drawing): Style {
  const out: Record<string, unknown> = {};
  for (const k of KEYS) if (d[k] !== undefined && d[k] !== '' && !(k === 'text' && TOOLS[d.tool].label === 'own')) out[k] = d[k];
  return out as Style;
}
/** Replaces the whole look. The drawing keeps its own label when the template has none. */
export const applyStyle = (d: Drawing, s: Style): Drawing => ({
  id: d.id, tool: d.tool, pts: d.pts, ...(d.locked && { locked: true }), ...(d.hidden && { hidden: true }), ...(d.name && { name: d.name }), ...(d.group && { group: d.group }), ...(d.closed && { closed: true }), ...(d.tfs && { tfs: d.tfs }), ...(d.candles && { candles: d.candles }), ...(d.text !== undefined && { text: d.text }), ...s,
});

/** Saving under a name that exists for the same kind of tool replaces that template. */
export function saveTemplate(list: Template[], family: string, name: string, style: Style, id: string): Template[] {
  const old = findTemplate(list, family, name);
  return old ? list.map((t) => (t === old ? { ...t, style } : t)) : [...list, { id, family, name: name.trim(), style }];
}
export const findTemplate = (list: Template[], family: string, name: string) =>
  list.find((t) => t.family === family && t.name.toLowerCase() === name.trim().toLowerCase());

const GREEN = '#A3CF62', RED = '#F07A5A', BLUE = '#6FB7E9';
export const STARTERS: Template[] = [
  { id: 'demand', family: 'rect', name: 'Demand zone', style: { color: GREEN, width: 1, fill: 0.18, extend: true, text: 'Demand', align: 'end' } },
  { id: 'supply', family: 'rect', name: 'Supply zone', style: { color: RED, width: 1, fill: 0.18, extend: true, text: 'Supply', align: 'end' } },
  { id: 'fvg', family: 'rect', name: 'Fair value gap', style: { color: BLUE, width: 0, fill: 0.18, mid: true, text: 'FVG' } },
  { id: 'support', family: 'line', name: 'Support', style: { color: GREEN, width: 1, text: 'Support' } },
  { id: 'resistance', family: 'line', name: 'Resistance', style: { color: RED, width: 1, text: 'Resistance' } },
  { id: 'bos', family: 'line', name: 'Break of structure', style: { color: BLUE, width: 1, dash: 'dashed', text: 'BOS' } },
];

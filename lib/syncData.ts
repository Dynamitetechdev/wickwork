import type { Alert, Drawing } from './types.ts';

/**
 * What two linked devices share, cut into small records so that a change to one drawing never overwrites another.
 * Symbol, timeframe, theme and window layout stay with each device.
 */
export type Shared = {
  drawings: Record<string, Drawing[]>; alerts: Alert[]; templates: { id: string }[]; layouts: { name: string }[];
  watchlist: string[]; listName: string; lists: unknown[]; using: object; indicators: unknown[]; smc: object;
};
export type Change = [key: string, value: string | null];
/** Fingerprints of the records as last agreed with the server. */
export type Base = Record<string, string>;

export function hash(s: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Which side price is on is each device's own observation, and sharing it could hide a crossing. */
const outward = ({ side: _, seen: __, ...a }: Alert) => a;

export function flatten(s: Shared): Map<string, string> {
  const out = new Map<string, string>(), put = (k: string, v: unknown) => out.set(k, JSON.stringify(v));
  for (const [symbol, list] of Object.entries(s.drawings)) {
    for (const d of list) put(`d|${symbol}|${d.id}`, d);
    put(`o|${symbol}`, list.map((d) => d.id));
  }
  for (const a of s.alerts) put(`a|${a.id}`, outward(a));
  for (const t of s.templates) put(`t|${t.id}`, t);
  for (const l of s.layouts) put(`y|${l.name}`, l);
  put('s|lists', { listName: s.listName, watchlist: s.watchlist, lists: s.lists }); put('s|using', s.using); put('s|indicators', s.indicators); put('s|smc', s.smc);
  return out;
}

/** What has changed here since the last agreement. */
export function diff(now: Map<string, string>, base: Base): Change[] {
  const out: Change[] = [];
  for (const [k, v] of now) if (base[k] !== hash(v)) out.push([k, v]);
  for (const k in base) if (!now.has(k)) out.push([k, null]);
  return out;
}
export function agree(base: Base, changes: Change[]): Base {
  const next = { ...base };
  for (const [k, v] of changes) if (v === null) delete next[k]; else next[k] = hash(v);
  return next;
}

function patchList<T>(list: T[], id: (x: T) => string, changes: Map<string, T | null>, first = false): T[] {
  const kept = list.flatMap((x) => { const c = changes.get(id(x)); return c === undefined ? [x] : c === null ? [] : [c]; }), have = new Set(list.map(id));
  const added = [...changes].flatMap(([k, v]) => (v && !have.has(k) ? [v] : []));
  return first ? [...added, ...kept] : [...kept, ...added];
}

/** Puts the other device's changes into this one's state. Returns only the parts that changed. */
export function merge(s: Shared, changes: Change[]): { next: Partial<Shared>; drawn: Map<string, Map<string, Drawing | null>> } {
  const drawn = new Map<string, Map<string, Drawing | null>>(), orders = new Map<string, string[]>(), byKind: Record<string, Map<string, any>> = { a: new Map(), t: new Map(), y: new Map(), s: new Map() };
  for (const [k, v] of changes) {
    const cut = k.indexOf('|'), kind = k.slice(0, cut), rest = k.slice(cut + 1), value = v === null ? null : JSON.parse(v);
    if (kind === 'd') { const [symbol, id] = rest.split('|'); if (!drawn.has(symbol)) drawn.set(symbol, new Map()); drawn.get(symbol)!.set(id, value); }
    else if (kind === 'o') { if (value) orders.set(rest, value); }
    else byKind[kind]?.set(rest, value);
  }
  const next: Partial<Shared> = {}, { a, t, y, s: single } = byKind;
  if (drawn.size || orders.size) {
    next.drawings = { ...s.drawings };
    for (const symbol of new Set([...drawn.keys(), ...orders.keys()])) {
      let list = patchList(next.drawings[symbol] ?? [], (d) => d.id, drawn.get(symbol) ?? new Map());
      const order = orders.get(symbol);
      // Later is painted on top. Anything the other device has not seen yet goes last.
      if (order) { const at = new Map(order.map((id, i) => [id, i])); list = list.map((d, i) => ({ d, i: at.get(d.id) ?? order.length + i })).sort((p, q) => p.i - q.i).map((x) => x.d); }
      next.drawings[symbol] = list;
    }
  }
  if (a.size) {
    const mine = new Map(s.alerts.map((x) => [x.id, x]));
    for (const [id, v] of a) if (v) {
      const old = mine.get(id), same = old && old.price === v.price && old.when === v.when && old.repeat === v.repeat && old.tf === v.tf && !old.firedAt === !v.firedAt && !old.paused === !v.paused;
      a.set(id, { ...v, side: same ? old.side : null, ...(same && old.seen !== undefined && { seen: old.seen }) });
    }
    next.alerts = patchList(s.alerts, (x) => x.id, a, true);
  }
  if (t.size) next.templates = patchList(s.templates, (x) => x.id, t);
  if (y.size) next.layouts = patchList(s.layouts, (x) => x.name, y);
  if (single.get('lists')) Object.assign(next, single.get('lists'));
  for (const k of ['using', 'indicators', 'smc'] as const) if (single.get(k)) next[k] = single.get(k);
  return { next, drawn };
}

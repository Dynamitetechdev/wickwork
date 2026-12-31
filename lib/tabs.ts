import { diff, flatten, hash, merge, type Base, type Shared } from './syncData.ts';
import type { Drawing } from './types.ts';

/** Settings every tab should agree on. The open symbol, timeframe and window layout stay with each tab. */
const COMMON = ['theme', 'up', 'down', 'grid', 'countdown', 'pins', 'account', 'risk', 'layout'] as const;
type Link = { key: string; rev: number; base: Base } | null;
export type Saved = Shared & { link: Link } & Partial<Record<(typeof COMMON)[number], unknown>>;
export type Drawn = Map<string, Map<string, Drawing | null>>;

/**
 * Tabs of one browser share one saved copy, and each writes all of it. This works out what another tab changed since
 * this one last read or wrote the copy, so those changes are taken in and not overwritten. What this tab changed itself wins.
 */
export function reconcile(mine: Saved, last: Saved, theirs: Saved): { next: Partial<Saved>; drawn: Drawn } {
  const base: Base = {}, now = flatten(mine);
  for (const [k, v] of flatten(last)) base[k] = hash(v);
  const { next, drawn } = merge(mine, diff(flatten(theirs), base).filter(([k]) => (now.has(k) ? hash(now.get(k)!) : undefined) === base[k])) as { next: Partial<Saved>; drawn: Drawn };
  const text = (x: unknown) => JSON.stringify(x);
  for (const k of COMMON) if (text(theirs[k]) !== text(last[k]) && text(mine[k]) === text(last[k])) next[k] = theirs[k];
  // Sync being started or stopped in the other tab counts here too. Otherwise the record of what was agreed goes with whoever moved it.
  const id = (l: Link) => l?.key, still = id(mine.link) === id(last.link);
  if (still && (id(theirs.link) !== id(last.link) || mine.link?.rev === last.link?.rev)) next.link = theirs.link;
  return { next, drawn };
}

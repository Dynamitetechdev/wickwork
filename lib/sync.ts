import { agree, diff, flatten, hash, merge, type Change } from './syncData';
import { useSession, useSettings } from './store';
import type { Drawing } from './types';

const cfg = useSettings, ses = useSession;
type Listener = (symbol: string, changes: Map<string, Drawing | null>) => void;
class Gone extends Error {}

async function send(key: string, mode: 'new' | 'sync' | 'delete', since: number, changes: Change[]): Promise<{ rev: number; changes: Change[] }> {
  const body = JSON.stringify({ mode, since, changes });
  // Lets the last change get out while the page is being closed. Browsers allow that for small requests only.
  const res = await fetch('/api/sync', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body, keepalive: body.length < 50000 });
  const reply = await res.json().catch(() => ({}));
  if (res.status === 404) throw new Gone(reply.error);
  if (!res.ok) throw new Error(reply.error ?? 'Could not sync');
  return reply;
}

/** As many changes as fit in one request. The rest follow in the next. */
function batch(all: Change[]): Change[] {
  const out: Change[] = [];
  let size = 0;
  for (const c of all) {
    const n = c[0].length + (c[1]?.length ?? 0) * 1.2 + 10;
    if (n > 700000 || c[0].length >= 200) continue;
    if (out.length >= 1000 || (out.length && size + n > 300000)) break;
    size += n; out.push(c);
  }
  return out;
}

let running: Promise<void> | null = null, again = false, tell: Listener = () => {};
/** Sends what changed here and takes in what changed elsewhere. */
export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  running = rounds().finally(() => { running = null; ses.getState().set({ catching: false }); if (again) { again = false; void syncNow(); } });
  return running;
}
async function rounds() {
  for (let i = 0; i < 50; i++) {
    const link = cfg.getState().link;
    if (!link) return;
    try {
      const out = link.rev ? batch(diff(flatten(cfg.getState()), link.base)) : [], reply = await send(link.key, 'sync', link.rev, out);
      if (cfg.getState().link?.key !== link.key) return;
      // The copy was deleted and made again, so nothing agreed before counts.
      if (reply.rev < link.rev) throw new Gone();
      const sent = new Set(out.map(([k]) => k)), incoming = reply.changes.filter(([k]) => !sent.has(k)), state = cfg.getState(), now = flatten(state);
      // What was changed here in the meantime is newer and goes out next. A device that has just joined takes everything instead.
      const base = agree(link.base, out), take = incoming.filter(([k, v]) => !link.rev || (now.has(k) ? hash(now.get(k)!) : undefined) === base[k] || (now.get(k) ?? null) === v);
      const { next, drawn } = merge(state, take);
      // Nothing new either way needs no saving, which would only wake up other tabs.
      if (reply.rev !== link.rev || out.length || incoming.length) cfg.getState().set({ ...(next as object), link: { key: link.key, rev: reply.rev, base: agree(base, incoming) } });
      if (drawn.size) {
        drawn.forEach((changes, symbol) => tell(symbol, changes));
        const { selected } = ses.getState(), gone = selected.filter((id) => [...drawn.values()].some((m) => m.get(id) === null));
        if (gone.length) ses.getState().set({ selected: selected.filter((id) => !gone.includes(id)), menu: null });
      }
      ses.getState().set({ synced: Date.now(), syncError: '' });
      if (!batch(diff(flatten(cfg.getState()), cfg.getState().link!.base)).length) return;
    } catch (e) {
      if (e instanceof Gone) {
        cfg.getState().set({ link: null });
        return ses.getState().toast('Sync is off', 'It was stopped from another device. Everything is still saved here.');
      }
      return ses.getState().set({ syncError: e instanceof Error && !(e instanceof TypeError) ? e.message : 'No connection. It will try again.' });
    }
  }
}

export const LINK = /^[\w-]{43}$/;
/** Accepts the whole address or just the code in it. */
export const readLink = (s: string) => { const k = s.trim().split('#link=').pop()!; return LINK.test(k) ? k : null; };
export const linkUrl = (key: string) => `${location.origin}/#link=${key}`;

/** Makes a new link and puts everything on this device behind it. */
export async function startLink() {
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  const { rev } = await send(key, 'new', 0, []);
  cfg.getState().set({ link: { key, rev, base: {} } });
  await syncNow();
}
/** Joins a link from another device. Drawings and alerts from both are kept. Lists and settings come from the link. */
export async function joinLink(key: string) {
  await send(key, 'sync', 0, []);
  cfg.getState().set({ link: { key, rev: 0, base: {} } });
  await syncNow();
}
export async function deleteLink() {
  const link = cfg.getState().link;
  if (link) { await send(link.key, 'delete', 0, []); cfg.getState().set({ link: null }); }
}

/** Keeps a linked device up to date until the returned function is called. */
export function startSync(onDrawings: Listener) {
  tell = onDrawings;
  let timer: ReturnType<typeof setTimeout> | undefined, soon: ReturnType<typeof setTimeout> | undefined, input = Date.now(), away = 0;
  // Quick while in use, slow when nobody is there, which keeps it well inside the free allowance.
  const next = () => { clearTimeout(timer); timer = setTimeout(async () => { await syncNow(); next(); }, document.hidden ? 60000 : Date.now() - input < 120000 ? 5000 : 15000); };
  // An alert dealt with on the other device must not ring here first.
  const catchUp = () => { if (!cfg.getState().link) return; ses.getState().set({ catching: true }); setTimeout(() => ses.getState().set({ catching: false }), 6000); void syncNow(); next(); };
  const seen = () => { if (document.hidden) { away = Date.now(); void syncNow(); } else if (Date.now() - away > 3000) catchUp(); };
  const used = () => { const idle = Date.now() - input > 15000; input = Date.now(); if (idle) { void syncNow(); next(); } };
  const off = cfg.subscribe((s, old) => { if (!s.link || s.link !== old.link) return; clearTimeout(soon); soon = setTimeout(() => { if (diff(flatten(cfg.getState()), cfg.getState().link?.base ?? {}).length) void syncNow(); }, 600); });
  document.addEventListener('visibilitychange', seen); window.addEventListener('online', catchUp); window.addEventListener('pointerdown', used, true); window.addEventListener('keydown', used, true);
  catchUp(); next();
  return () => { off(); clearTimeout(timer); clearTimeout(soon); document.removeEventListener('visibilitychange', seen); window.removeEventListener('online', catchUp); window.removeEventListener('pointerdown', used, true); window.removeEventListener('keydown', used, true); };
}

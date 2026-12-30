import { NextRequest, NextResponse } from 'next/server';
import type { Change } from '@/lib/syncData';
import { exchange, hasStore } from '@/lib/syncStore';

const MODES = ['new', 'sync', 'delete'] as const, MAX_BODY = 1_000_000;
const fail = (status: number, error: string) => NextResponse.json({ error }, { status });
const valid = (c: unknown): c is Change => Array.isArray(c) && c.length === 2 && typeof c[0] === 'string' && /^[adosty]\|/.test(c[0]) && c[0].length < 200 && (c[1] === null || (typeof c[1] === 'string' && c[1] !== ''));

export const dynamic = 'force-dynamic';
/** Whether this site has somewhere to keep the shared copy. */
export function GET() { return NextResponse.json({ ready: hasStore() }); }

export async function POST(req: NextRequest) {
  if (!hasStore()) return fail(503, 'Sync is not set up');
  // The link itself is the only proof of who may read this, so it travels in a header and never in an address.
  const key = /^Bearer ([\w-]{43})$/.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!key) return fail(401, 'That link is not complete');
  const text = await req.text();
  if (text.length > MAX_BODY) return fail(413, 'Too much at once');
  let body: { mode?: unknown; since?: unknown; changes?: unknown };
  try { body = JSON.parse(text) ?? {}; } catch { return fail(400, 'Not understood'); }
  const mode = MODES.find((m) => m === body.mode), { since, changes } = body;
  if (!mode || !Number.isInteger(since) || !Array.isArray(changes) || changes.length > 2000 || !changes.every(valid)) return fail(400, 'Not understood');
  try {
    const reply = await exchange(key, mode, since as number, changes);
    if (reply.rev === -1) return fail(404, 'That link no longer works');
    if (reply.rev < 0) return fail(507, 'There is no room left');
    return NextResponse.json(reply, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { console.error('sync', e instanceof Error ? e.message : e); return fail(502, 'Could not reach the shared copy'); }
}

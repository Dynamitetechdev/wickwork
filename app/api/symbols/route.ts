import { NextResponse } from 'next/server';
import { listCrypto } from '@/lib/exchanges';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
/** Every crypto pair that can be opened. Kept at the edge for a while, since it is the same for everyone. */
export async function GET() {
  const found = await listCrypto(), whole = !found.missing.length;
  return NextResponse.json(found, { status: found.list.length ? 200 : 502, headers: { 'Cache-Control': found.list.length ? `public, s-maxage=${whole ? 900 : 60}, stale-while-revalidate=${whole ? 86400 : 60}` : 'no-store' } });
}

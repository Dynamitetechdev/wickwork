import { createHash } from 'node:crypto';
import type { Change } from './syncData.ts';

/** The shared copy, kept in an Upstash Redis database that Vercel can add to the project. Server only. */
const env = () => ({ url: process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL, token: process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN });
export const hasStore = () => { const e = env(); return !!(e.url && e.token); };

/** Strangers could otherwise fill the free database by making up links. */
const MAX_LINKS = 50, MAX_RECORDS = 20000;
/**
 * One script does the reading and the writing, so two devices can never slip between each other's steps.
 * Each record is stored as `<revision>|<value>`, and an empty value marks a deletion the other device still has to hear about.
 */
const SCRIPT = `
local rev = tonumber(redis.call('HGET', KEYS[1], '_'))
if ARGV[1] == 'delete' then redis.call('DEL', KEYS[1]); redis.call('SREM', KEYS[2], KEYS[1]); return {0} end
if not rev then
  if ARGV[1] ~= 'new' then return {-1} end
  if redis.call('SCARD', KEYS[2]) >= ${MAX_LINKS} then return {-2} end
  redis.call('SADD', KEYS[2], KEYS[1]); redis.call('HSET', KEYS[1], '_', '1'); rev = 1
end
local since, out = tonumber(ARGV[2]), {}
if since ~= rev then
  local all = redis.call('HGETALL', KEYS[1])
  for i = 1, #all, 2 do
    if all[i] ~= '_' then
      local cut = string.find(all[i + 1], '|', 1, true)
      if tonumber(string.sub(all[i + 1], 1, cut - 1)) > since then out[#out + 1] = all[i]; out[#out + 1] = string.sub(all[i + 1], cut + 1) end
    end
  end
end
if #ARGV > 2 then
  if redis.call('HLEN', KEYS[1]) + (#ARGV - 2) / 2 > ${MAX_RECORDS} then return {-3} end
  rev = rev + 1
  for i = 3, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], rev .. '|' .. ARGV[i + 1]) end
  redis.call('HSET', KEYS[1], '_', tostring(rev))
end
return {rev, out}`;

export type Reply = { rev: number; changes: Change[] };
/** Only a fingerprint of the link is stored, so the database alone cannot be used to make one. */
export async function exchange(key: string, mode: 'new' | 'sync' | 'delete', since: number, changes: Change[]): Promise<Reply> {
  const { url, token } = env(), id = `wickwork:${createHash('sha256').update(key).digest('hex')}`;
  const res = await fetch(url!, {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(['EVAL', SCRIPT, '2', id, 'wickwork:links', mode, String(since), ...changes.flatMap(([k, v]) => [k, v ?? ''])]),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body?.result)) throw new Error(`Storage answered ${res.status}`);
  const [rev, flat = []] = body.result as [number, string[]?], out: Change[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1] || null]);
  return { rev, changes: out };
}

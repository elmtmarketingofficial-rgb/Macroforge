/* Web Push subscriptions + each device's meal schedule. No accounts — a
   subscription is keyed by a hash of its endpoint and carries everything
   the tick needs (times + timezone offset).

   Elite (Dec 2026): a device with sync on and a trainer or assistant linked
   also sends its sync code, so a trainer's change can reach it as a push. Only
   the code's storage hash is kept (the same one api/sync.js uses), and the
   subscription id is added to a per-member set (mf:subs:m:<hash>) so a send
   reads that member's devices and never scans every subscription. A push
   without a code takes the device off any member's set. */
import { createHash } from 'node:crypto';
import { configured as storeConfigured, redis as storeRedis } from '../_store.js';
import { CODE_RE, syncKeyOf } from '../_sync-core.js';

const idFor = (endpoint) => createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 24);
const SUBS = 'mf:subs';

/* 14 Dec 2026: a subscription is only accepted from a real push service (an
   https address on the default port, on one of these hosts) and at most 4 KB,
   so the endpoint cannot be made to send the server's pushes anywhere else and
   the store cannot be filled with large bodies. Subscriptions already stored
   are not looked at again. */
const PUSH_HOSTS = ['.googleapis.com', '.mozilla.com', '.push.apple.com', '.notify.windows.com'];
const MAX_SUB_BYTES = 4096;
export function pushEndpointOk(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || u.port !== '' || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.some((s) => host.endsWith(s));
}
const memberSet = (h) => `mf:subs:m:${h}`;
const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

export function createSubscribeHandler({ redis, configured }) {
  /* the member this device belonged to before, if any, loses it */
  const leave = async (id, prev, nextMember) => {
    if (prev && typeof prev.member === 'string' && prev.member !== nextMember) await redis('SREM', memberSet(prev.member), id);
  };

  return async function handler(req, res) {
    if (!configured) return res.status(503).json({ error: 'storage not configured' });
    if (req.method === 'POST') {
      const { sub, meals, nudge, shopping, tzOffsetMin, syncCode } = req.body || {};
      if (!sub || !sub.endpoint || !sub.keys) return res.status(400).json({ error: 'bad subscription' });
      if (!pushEndpointOk(sub.endpoint) || JSON.stringify(sub).length > MAX_SUB_BYTES) return res.status(400).json({ error: 'bad subscription' });
      const cleanMeals = (Array.isArray(meals) ? meals : []).slice(0, 8)
        .map((m) => ({ id: String(m.id || '').slice(0, 24), label: String(m.label || 'Meal').slice(0, 40), time: String(m.time || '') }))
        .filter((m) => /^\d{1,2}:\d{2}$/.test(m.time));
      const cleanShopping = shopping && shopping.enabled && /^\d{1,2}:\d{2}$/.test(String(shopping.time || ''))
        ? { day: Math.min(6, Math.max(0, Number(shopping.day) || 0)), time: String(shopping.time) }
        : null;
      const code = typeof syncCode === 'string' ? syncCode.toUpperCase() : '';
      const member = CODE_RE.test(code) ? syncKeyOf(code) : null;
      const id = idFor(sub.endpoint);
      await leave(id, parse(await redis('HGET', SUBS, id)), member);
      await redis('HSET', SUBS, id, JSON.stringify({
        sub, meals: cleanMeals, nudge: !!nudge, shopping: cleanShopping, tz: Number(tzOffsetMin) || 0, at: Date.now(),
        ...(member ? { member } : {}),
      }));
      if (member) await redis('SADD', memberSet(member), id);
      return res.status(200).json({ ok: true, meals: cleanMeals.length, ...(member ? { member: true } : {}) });
    }
    if (req.method === 'DELETE') {
      const { endpoint } = req.body || {};
      if (!endpoint) return res.status(400).json({ error: 'bad endpoint' });
      const id = idFor(endpoint);
      await leave(id, parse(await redis('HGET', SUBS, id)), null);
      await redis('HDEL', SUBS, id);
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'POST, DELETE');
    return res.status(405).end();
  };
}

export default createSubscribeHandler({ redis: storeRedis, configured: storeConfigured });

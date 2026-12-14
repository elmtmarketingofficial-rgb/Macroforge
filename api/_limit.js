/* Abuse limits (14 Dec 2026), shared by the endpoints; a module, not a
   function (Hobby's cap is 12 and MacroForge uses all 12). Every counter is a
   Redis INCR that expires on its own. Nothing here stores an address: a
   counter is keyed by a hash of the address bucket (IPv6 by its /64, see
   addressBucket in _elite-core.js), the period and a server secret, the same
   "iphash" key api/photo.js and _elite-core.js use.

   A broken limiter never takes a feature down: if Redis fails, the request
   is allowed, as api/photo.js has always done. */
import { addressLimitKey } from './_elite-core.js';
import { isAdmin, adminTokenOf, ADMIN_HEADER } from './_admin.js';

export const ipOf = (req) =>
  String((req && req.headers && req.headers['x-forwarded-for']) || (req && req.socket && req.socket.remoteAddress) || 'unknown').split(',')[0].trim();

/** The counter for everyone together, for one purpose, today. */
export const globalLimitKey = (purpose, now = Date.now()) => `mf:lim:${purpose}:${new Date(now).toISOString().slice(0, 10)}:all`;
export { addressLimitKey };

/** Count one use and say whether it is within `cap`. Fails open. */
export async function withinLimit(redis, key, cap, ttl = 172800) {
  try {
    const n = Number(await redis('INCR', key));
    if (n === 1) await redis('EXPIRE', key, ttl);
    return n <= cap;
  } catch { return true; }
}

export const ADMIN_FAILS_PER_HOUR = 10;

/** Whether a request carries the admin token: 'ok', 'denied', or 'limited'
 *  (10 wrong tokens an hour from one address bucket). Only a token that was
 *  sent and was wrong counts, so the owner's own correct use never does, and a
 *  request with no token is not a guess. Past the limit even the right token
 *  waits out the hour: otherwise the limit would only slow guessing down. */
export async function adminGate(req, { redis, configured = true, env = process.env, legacyQuery = false, bodyToken = '', now = Date.now() } = {}) {
  const ok = isAdmin(req, { env, legacyQuery }) || (!!bodyToken && isAdmin({ headers: { [ADMIN_HEADER]: bodyToken } }, { env }));
  const sent = adminTokenOf(req, { legacyQuery }) || bodyToken;
  if (!configured || !redis || !env.ADMIN_TOKEN) return ok ? 'ok' : 'denied';
  const key = addressLimitKey(ipOf(req), 'adminfail', { period: 'hour', env, now });
  try {
    if ((Number(await redis('GET', key)) || 0) >= ADMIN_FAILS_PER_HOUR) return 'limited';
    if (!ok && sent) {
      const n = Number(await redis('INCR', key));
      if (n === 1) await redis('EXPIRE', key, 7200);
    }
  } catch { /* fail open: the token check above already decided */ }
  return ok ? 'ok' : 'denied';
}

/** requireAdmin (api/_admin.js) with the failed-attempt limit. */
export async function requireAdminLimited(req, res, opts = {}) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'X-Admin-Token');
  const r = await adminGate(req, opts);
  if (r === 'ok') return true;
  if (r === 'limited') res.status(429).json({ error: 'too many attempts, try again later' });
  else res.status(401).json({ error: 'unauthorized' });
  return false;
}

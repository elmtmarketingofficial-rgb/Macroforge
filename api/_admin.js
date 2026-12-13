/* The admin token (ADMIN_TOKEN), 12 Dec 2026: how a request proves it, and
   the keys derived from it. A shared module, not a function.

   Where it travels. The admin screens (App.jsx ReportsModal) send it in an
   X-Admin-Token header. Until 12 Dec they put it in the URL (?token=), and a
   query string ends up in request logs. A copy of the app installed before
   then can still send the old form, so the four endpoints those screens read
   (track, report, signup, feedback) accept ?token= for now: drop that
   fallback (legacyQuery) no sooner than 30 days after the deploy that carries
   this, the same rule as the sync code's ?code= (ROADMAP.md). Endpoints no
   copy of the app calls (broadcast) never accept it.

   Rotating it. Derived keys keep one use of the token from weakening
   another; they do nothing for a token that has already been seen, and until
   12 Dec this one was sent in URLs. Rotate it at the deploy that carries this
   change: no unsubscribe link has been sent yet, so nothing breaks, and the
   unique-visitor figure (api/track.js) restarts once. The device that uses
   the Developer screen takes the new one from #admin=<token>.

   What it keys. Nothing uses the token itself as a key. Each use gets its
   own key, HMAC(ADMIN_TOKEN, "macroforge/<purpose>/v1"): "unsub" signs
   unsubscribe links (api/_unsub.js), "iphash" hashes addresses for the
   abuse counters (api/photo.js, api/_elite-core.js), "track" salts the
   unique-visitor hash (api/track.js, since 13 Dec 2026). A key for one purpose says nothing about
   the token or about any other purpose's key. */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ADMIN_HEADER = 'x-admin-token'; // Node lower-cases header names

const first = (v) => (Array.isArray(v) ? v[0] : v);
const digest = (s) => createHash('sha256').update(String(s)).digest();

/** The token a request carries: the header, or (legacyQuery only) ?token=. */
export function adminTokenOf(req, { legacyQuery = false } = {}) {
  const h = first(req?.headers?.[ADMIN_HEADER]);
  if (h) return String(h);
  if (legacyQuery) {
    const q = first(req?.query?.token);
    if (q) return String(q);
  }
  return '';
}

/** Whether the request carries the admin token. Compared in constant time. */
export function isAdmin(req, { env = process.env, legacyQuery = false } = {}) {
  const want = env.ADMIN_TOKEN;
  const got = adminTokenOf(req, { legacyQuery });
  // an unset, empty or blank server token opens nothing
  if (typeof want !== 'string' || !want.trim() || !got) return false;
  return timingSafeEqual(digest(got), digest(want));
}

/** For an admin read: never cached anywhere (the URL alone no longer says
 *  who asked), and a 401 unless the request carries the token. */
export function requireAdmin(req, res, opts = {}) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'X-Admin-Token');
  if (isAdmin(req, opts)) return true;
  res.status(401).json({ error: 'unauthorized' });
  return false;
}

/** The key for one purpose, derived from the ADMIN_TOKEN passed in; '' when
 *  none is. No default: a caller that means "no secret" must get no key, never
 *  the process's own token by accident. */
export function subkey(purpose, secret) {
  if (typeof secret !== 'string' || !secret.trim()) return '';
  return createHmac('sha256', String(secret)).update(`macroforge/${purpose}/v1`).digest('hex');
}

/* Invite keys. Signing up mints a key tied to that email; the invite email
   carries it in the link. The app trades the key for local access once per
   device and then never asks again — there's still no account and no password.
   Since 9 Nov 2026 the app is open to everyone, so a key now does one thing:
   it lifts photo scans from 3 a day to 30 (api/photo.js).

   Until 12 Dec 2026 each key also kept a hash of the IP address and browser of
   every device that used it (up to 8), with no expiry, so a key pasted in
   public would stop working. That bought nothing worth keeping: the photo
   allowance is counted per key, not per device, so a shared key never meant
   more scans. The list is no longer made, and a record that still has one
   loses it the next time its key is used. */
import { randomBytes } from 'node:crypto';
import { configured as storeConfigured, redis as storeRedis } from './_store.js';

export const newKey = () => randomBytes(10).toString('base64url'); // ~14 url-safe chars
const clean = (k) => String(k || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);

/** Mint (or reuse) the key for an email. Called by api/signup.js. */
export async function keyFor(email, { redis = storeRedis, configured = storeConfigured } = {}) {
  if (!configured) return null;
  const existing = await redis('HGET', 'mf:invitekeys', email);
  if (existing) return existing;
  const key = newKey();
  await Promise.all([
    redis('HSET', 'mf:invitekeys', email, key),
    redis('HSET', 'mf:invites', key, JSON.stringify({ email, ts: Date.now() })),
  ]);
  return key;
}

export function createInviteHandler({ redis, configured }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).end();
    }
    const key = clean((req.body || {}).key);
    if (!key) return res.status(400).json({ ok: false, error: 'no key' });
    // with no store configured there's nothing to check against — don't lock people out
    if (!configured) return res.status(200).json({ ok: true, note: 'storage not configured' });

    const raw = await redis('HGET', 'mf:invites', key);
    if (!raw) return res.status(403).json({ ok: false, error: 'not a valid invite' });

    let rec;
    try { rec = JSON.parse(raw); } catch { return res.status(403).json({ ok: false, error: 'not a valid invite' }); }
    if (rec && typeof rec === 'object' && ('devices' in rec || 'last' in rec)) {
      const { devices, last, ...kept } = rec; // the old per-device fingerprints go
      await redis('HSET', 'mf:invites', key, JSON.stringify(kept));
    }
    return res.status(200).json({ ok: true });
  };
}

export default createInviteHandler({ redis: storeRedis, configured: storeConfigured });

/* Tester feedback from the landing page (and later the app). Newest first,
   capped at 1,000 entries; read back with the admin token. */
import { configured as storeConfigured, redis as storeRedis } from './_store.js';
import { requireAdminLimited, addressLimitKey, globalLimitKey, withinLimit, ipOf } from './_limit.js';

/* 14 Dec 2026: spam could push real feedback off the end of the list. A
   message now counts against its address bucket (10 a day) and against
   everyone (300 a day), and the list keeps 1,000 instead of 500. */
export const FEEDBACK_PER_ADDRESS_PER_DAY = 10;
export const FEEDBACK_PER_DAY = 300;
export const FEEDBACK_KEPT = 1000;

export function createFeedbackHandler({ redis, configured }) {
  return async function handler(req, res) {
    if (req.method === 'POST') {
      const { message, email } = req.body || {};
      const msg = String(message || '').trim().slice(0, 2000);
      if (msg.length < 5) return res.status(400).json({ error: 'message too short' });
      if (!configured) return res.status(202).json({ stored: false });
      if (!(await withinLimit(redis, addressLimitKey(ipOf(req), 'feedback'), FEEDBACK_PER_ADDRESS_PER_DAY))
        || !(await withinLimit(redis, globalLimitKey('feedback'), FEEDBACK_PER_DAY))) {
        return res.status(429).json({ error: 'Too many messages today. Try again tomorrow.' });
      }
      await redis('LPUSH', 'mf:feedback', JSON.stringify({
        message: msg,
        email: String(email || '').trim().toLowerCase().slice(0, 120),
        ts: Date.now(),
      }));
      await redis('LTRIM', 'mf:feedback', 0, FEEDBACK_KEPT - 1);
      return res.status(200).json({ stored: true });
    }
    if (req.method === 'GET') {
      // the admin token: X-Admin-Token header (api/_admin.js); ?token= only
      // from copies of the app installed before 12 Dec 2026
      if (!(await requireAdminLimited(req, res, { redis, configured, legacyQuery: true }))) return;
      if (!configured) return res.status(200).json({ feedback: [] });
      const raw = (await redis('LRANGE', 'mf:feedback', 0, 199)) || [];
      const feedback = raw.map((v) => { try { return JSON.parse(v); } catch { return null; } }).filter(Boolean);
      return res.status(200).json({ feedback });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  };
}

export default createFeedbackHandler({ redis: storeRedis, configured: storeConfigured });

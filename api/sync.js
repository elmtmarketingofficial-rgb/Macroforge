/* Account-less device sync. The sync code IS the credential; the server keys
   storage by its hash and never logs the raw code. Optimistic concurrency via
   a rev counter with an atomic Lua compare-and-set, so two devices pushing at
   once can't clobber each other — the loser gets a 409 and re-merges.

   Two additions for Elite (7 Dec 2026):
   - A push keeps any top-level key the stored copy has and the push lacks
     (see carryOver), so an old cached app that has never heard of trainer
     assignments cannot wipe them by syncing.
   - Deleting the synced copy also ends every trainer link and the member's
     Elite status (api/_elite-core.js endMember).

   12 Dec 2026: a pull carries the code in the X-Sync-Code header, never the
   URL (api/_sync-core.js pullCodeOf). The old ?code= form is still read. */
import { configured as storeConfigured, redis as storeRedis } from './_store.js';
import { CODE_RE, MAX_BYTES, keysFor, syncKeyOf, CAS_LUA, carryOver, sendsEveryKey, pullCodeOf } from './_sync-core.js';
import { createElite } from './_elite-core.js';
import { addressLimitKey, withinLimit, ipOf } from './_limit.js';

/* 14 Dec 2026: a push that creates a new sync code (base 0) counts against its
   address bucket (IPv6 by /64): 20 new codes a day. A code that already exists
   syncs as before, however often. */
export const NEW_CODES_PER_ADDRESS_PER_DAY = 20;

export function createSyncHandler({ redis, configured, onDelete, env = process.env }) {
  return async function handler(req, res) {
    if (!configured) return res.status(503).json({ error: 'storage not configured' });

    if (req.method === 'GET') {
      // every code pulls from the same URL now, so no cache may ever answer for another
      res.setHeader('Cache-Control', 'no-store');
      const code = pullCodeOf(req);
      if (!CODE_RE.test(code)) return res.status(400).json({ error: 'bad code' });
      const sinceRev = Number((req.query && req.query.sinceRev) ?? -1);
      const k = keysFor(code);
      const rev = Number((await redis('GET', k.rev)) || 0);
      if (rev === 0) return res.status(200).json({ rev: 0, data: null });
      if (Number.isFinite(sinceRev) && sinceRev >= rev) return res.status(200).json({ rev, unchanged: true });
      const raw = await redis('GET', k.data);
      let data = null;
      try { data = raw ? JSON.parse(raw) : null; } catch {}
      return res.status(200).json({ rev, data });
    }

    if (req.method === 'POST') {
      const { code, baseRev, data } = req.body || {};
      const c = String(code || '').toUpperCase();
      if (!CODE_RE.test(c)) return res.status(400).json({ error: 'bad code' });
      if (!data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'bad payload' });
      const k = keysFor(c);
      const base = Number(baseRev) || 0;
      let upload = data;
      /* Only when this push can actually land (its base is the stored rev) is
         the stored copy read for keys to carry over. If another write slips in
         between this read and the compare-and-set below, the rev moves and the
         push is refused with 409 as before — so what is carried over always
         comes from the exact copy being replaced. A current app sends every
         key (PUSH_KEYS), so there is nothing to carry over and nothing is read. */
      if (base > 0 && !sendsEveryKey(data) && Number((await redis('GET', k.rev)) || 0) === base) {
        const raw = await redis('GET', k.data);
        let stored = null;
        try { stored = raw ? JSON.parse(raw) : null; } catch {}
        upload = carryOver(stored, data);
      }
      const body = JSON.stringify(upload);
      if (body.length > MAX_BYTES) return res.status(413).json({ error: 'payload too large' });
      if (base === 0 && !(await withinLimit(redis, addressLimitKey(ipOf(req), 'synccreate', { env }), NEW_CODES_PER_ADDRESS_PER_DAY))) {
        return res.status(429).json({ error: 'Too many new sync codes from this connection today. Your data is safe on this device; try again tomorrow.' });
      }
      const result = Number(await redis('EVAL', CAS_LUA, '2', k.rev, k.data, String(base), body));
      if (result > 0) return res.status(200).json({ rev: result });
      return res.status(409).json({ rev: -result }); // stale baseRev — pull, merge, retry
    }

    if (req.method === 'DELETE') {
      const c = String((req.body && req.body.code) || '').toUpperCase();
      if (!CODE_RE.test(c)) return res.status(400).json({ error: 'bad code' });
      const k = keysFor(c);
      await redis('DEL', k.rev);
      await redis('DEL', k.data);
      if (onDelete) await onDelete(syncKeyOf(c));
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).end();
  };
}

const elite = createElite({ redis: storeRedis });
export default createSyncHandler({ redis: storeRedis, configured: storeConfigured, onDelete: (h) => elite.endMember(h) });

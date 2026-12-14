/* Funnel analytics. Counters only — no cookies, no profiles, nothing that
   identifies a person. Unique visitors are counted in one HyperLogLog per
   day, fed a salted hash of the device (see visitorHash). The salt does NOT
   rotate (corrected 12 Dec 2026; this said it did): the hash stays the same
   across days so a returning visitor isn't counted twice. A HyperLogLog keeps
   only a count estimate, never the hashes put into it, and the raw IP is
   never stored anywhere. Each day's counters expire after 90 days.

   What it answers: how many people saw /join, how many signed up, how many
   actually opened the app, and how many reached the moments that matter —
   first food logged, first week planned. Broken down by traffic source. */
import { createHash } from 'node:crypto';
import { configured, redis, pipeline } from './_store.js';
import { subkey } from './_admin.js';
import { requireAdminLimited } from './_limit.js';

/* Only these are recorded; anything else is dropped. Order is funnel order. */
export const EVENTS = [
  'join_view',   // landing page seen
  'signup',      // email submitted (recorded server-side by api/signup.js)
  'app_new',     // app opened on a device for the first time
  'app_open',    // app opened by a returning device
  'install',     // installed as a PWA
  'first_log',   // first food ever logged on this device — activation
  'first_plan',  // first week generated from groceries — the USP moment
  'first_scan',  // first barcode scanned
];
const EVENT_SET = new Set(EVENTS);

/* 14 Dec 2026: the source is typed by whoever calls, so the per-day source
   hash could grow without end. Past this many fields in a day, a field this
   event just created is moved to "other|<event>". The normal case is one
   Upstash round trip; only the overflow costs a second. */
export const MAX_SOURCE_FIELDS = 400;

const DAYS_KEPT = 90;
const TTL = DAYS_KEPT * 86400;

const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

/** Traffic source, normalised to something readable and low-cardinality. */
const cleanSource = (src) => {
  const s = String(src || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32);
  return s || 'direct';
};

/* One device should count as one visitor. The browser's random device id does
   that reliably; an IP-derived hash does not, because a phone changes IP as it
   moves and each change would look like a new person. The id is salted and
   hashed here so what's stored is opaque even to us, and it stays stable across
   days so a returning visitor isn't counted twice. */
const visitorHash = (req, did) => {
  /* A key derived from ADMIN_TOKEN for this purpose only (api/_admin.js), not
     the token itself. Switched on 13 Dec 2026 in the same deploy that rotates
     ADMIN_TOKEN, so the unique-visitor figure restarts once, not twice. Any
     later change to this salt counts every returning visitor twice in every
     30-day window that spans it (the 30-day count is a union of the daily
     counts, PFCOUNT over the days, below): leave it alone. */
  const salt = subkey('track', process.env.ADMIN_TOKEN) || 'macroforge';
  if (did) return createHash('sha256').update(`d|${did}|${salt}`).digest('hex').slice(0, 16);
  const ip = String(req?.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ua = String(req?.headers['user-agent'] || '');
  return createHash('sha256').update(`n|${ip}|${ua}|${salt}`).digest('hex').slice(0, 16);
};

/** Record one event. Safe to call from other endpoints (see api/signup.js). */
export async function record({ event, source, req, did, store = { configured, redis, pipeline } }) {
  if (!store.configured || !EVENT_SET.has(event)) return;
  const day = dayKey();
  const src = cleanSource(source);
  const field = `${src}|${event}`;
  const cmds = [
    ['HINCRBY', `mf:an:d:${day}`, event, 1],
    ['HINCRBY', `mf:an:s:${day}`, field, 1],
    ['EXPIRE', `mf:an:d:${day}`, TTL],
    ['EXPIRE', `mf:an:s:${day}`, TTL],
  ];
  if (event === 'join_view' || event === 'app_new' || event === 'app_open') {
    cmds.push(['PFADD', `mf:an:u:${day}`, visitorHash(req, did)], ['EXPIRE', `mf:an:u:${day}`, TTL]);
  }
  cmds.push(['HLEN', `mf:an:s:${day}`]);
  const out = await store.pipeline(cmds);
  // this call made a new field and pushed the day past the cap: count it as "other"
  if (out[1] === 1 && Number(out[out.length - 1]) > MAX_SOURCE_FIELDS && src !== 'other') {
    await store.pipeline([
      ['HDEL', `mf:an:s:${day}`, field],
      ['HINCRBY', `mf:an:s:${day}`, `other|${event}`, 1],
    ]);
  }
}

export default async function handler(req, res) {
  if (req.method === 'POST') {
    const { event, source, did } = req.body || {};
    if (!EVENT_SET.has(event)) return res.status(400).json({ error: 'unknown event' });
    if (!configured) return res.status(202).json({ ok: false });
    try {
      await record({ event, source, req, did: String(did || '').replace(/[^a-f0-9]/g, '').slice(0, 32) });
    } catch { /* analytics must never break the page it measures */ }
    return res.status(200).json({ ok: true });
  }

  if (req.method === 'GET') {
    // the admin token: X-Admin-Token header (api/_admin.js); ?token= only
    // from copies of the app installed before 12 Dec 2026
    if (!(await requireAdminLimited(req, res, { redis, configured, legacyQuery: true }))) return;
    if (!configured) return res.status(200).json({ days: [], sources: [], totals: {} });

    const span = Math.min(90, Math.max(1, Number(req.query.days) || 30));
    const dates = Array.from({ length: span }, (_, i) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      return dayKey(d);
    });

    const perDay = await Promise.all(dates.map(async (date) => {
      const [flat, uniques] = await Promise.all([
        redis('HGETALL', `mf:an:d:${date}`),
        redis('PFCOUNT', `mf:an:u:${date}`),
      ]);
      const counts = {};
      for (let i = 0; i + 1 < (flat || []).length; i += 2) counts[flat[i]] = Number(flat[i + 1]) || 0;
      return { date, uniques: Number(uniques) || 0, ...counts };
    }));

    // source × event, summed across the window
    const bySource = {};
    const srcFlats = await Promise.all(dates.map((date) => redis('HGETALL', `mf:an:s:${date}`)));
    for (const flat of srcFlats) {
      for (let i = 0; i + 1 < (flat || []).length; i += 2) {
        const [src, event] = String(flat[i]).split('|');
        if (!src || !event) continue;
        bySource[src] = bySource[src] || { source: src };
        bySource[src][event] = (bySource[src][event] || 0) + (Number(flat[i + 1]) || 0);
      }
    }

    const totals = {};
    for (const d of perDay) {
      for (const k of EVENTS) totals[k] = (totals[k] || 0) + (d[k] || 0);
    }
    /* Distinct people over the whole window — the union of the daily sets, not
       the sum of them. Summing counts a visitor again for every day they came back. */
    totals.uniques = Number(await redis('PFCOUNT', ...dates.map((d) => `mf:an:u:${d}`))) || 0;

    const sources = Object.values(bySource).sort((a, b) => (b.join_view || 0) - (a.join_view || 0));
    return res.status(200).json({ days: perDay, sources, totals, events: EVENTS });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
}

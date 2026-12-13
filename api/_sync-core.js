/* What api/sync.js and api/elite.js both need to agree on: how a sync code
   becomes a storage key, and the one compare-and-set that every write to a
   member's synced copy goes through. The underscore keeps Vercel from making
   this file a function of its own. */
import { createHash } from 'node:crypto';

export const CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
export const MAX_BYTES = 900_000;

/* The sync code is the whole account, and query strings land in request
   logs, so a pull sends it in this header (src/lib/sync.ts SYNC_CODE_HEADER;
   Node lowercases header names). The ?code= form is still read, after the
   header, for copies of the app cached before 12 Dec 2026; ROADMAP.md says
   when it can be removed. */
export const CODE_HEADER = 'x-sync-code';
export const pullCodeOf = (req) => {
  const h = req && req.headers ? req.headers[CODE_HEADER] : '';
  const q = req && req.query ? req.query.code : '';
  return String((Array.isArray(h) ? h[0] : h) || (Array.isArray(q) ? q[0] : q) || '').toUpperCase();
};

/** The member's storage key. The raw code never leaves this function. */
export const syncKeyOf = (code) => createHash('sha256').update(String(code)).digest('hex').slice(0, 32);
export const keysOf = (h) => ({ rev: `mf:sync:${h}:rev`, data: `mf:sync:${h}:data` });
export const keysFor = (code) => keysOf(syncKeyOf(code));

/* rev is bumped and the blob replaced only if rev still equals what the writer
   read; otherwise the negative current rev comes back and nothing is written. */
export const CAS_LUA =
  "local cur = tonumber(redis.call('GET', KEYS[1]) or '0') " +
  "if cur == tonumber(ARGV[1]) then " +
  "redis.call('SET', KEYS[1], cur + 1) redis.call('SET', KEYS[2], ARGV[2]) " +
  "return cur + 1 else return -cur end";

/** Every top-level key a current copy of the app sends: settings plus
 *  SYNC_STORES in src/lib/sync.ts (a test holds the two lists equal). A push
 *  with all of them has nothing to carry over, so the stored copy isn't read. */
export const PUSH_KEYS = [
  'settings', 'foods', 'recipes', 'log', 'plan', 'groceries', 'pantry', 'water',
  'workouts', 'routines', 'weights', 'assignments',
];
export const sendsEveryKey = (data) => PUSH_KEYS.every((k) => Object.prototype.hasOwnProperty.call(data, k));

/** Old cached copies of the app rebuild their upload from their own list of
 *  stores and leave out anything newer (assignments, today). Any top-level key
 *  the stored copy has and the upload lacks is kept, so an old phone pushing
 *  can never erase what a trainer added. A key that is present — even as an
 *  empty list — is the device's answer and is taken as sent. */
export function carryOver(stored, incoming) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return incoming;
  const out = { ...incoming };
  for (const k of Object.keys(stored)) {
    if (!Object.prototype.hasOwnProperty.call(incoming, k)) out[k] = stored[k];
  }
  return out;
}

/* Device sync without accounts: a private sync code is the identity, and a
   three-way merge (base = last-synced snapshot) reconciles devices so
   additions survive, deletions don't resurrect, and same-record conflicts
   resolve to the device you're holding. */

/* `assignments` (7 Dec 2026): targets, goals and notes a member's trainer set,
   one record each, so they merge by id like everything else. Never folded
   into `settings`, which merges as one object and would lose them. Copies of
   the app older than this list drop the store when they push; api/sync.js
   carries it over so they cannot erase it. */
export const SYNC_STORES = [
  'foods', 'recipes', 'log', 'plan', 'groceries', 'pantry', 'water',
  'workouts', 'routines', 'weights', 'assignments',
] as const;

export type SyncPayload = {
  settings?: any;
  [store: string]: any;
};

/* ---- sync codes: 80 bits, Crockford-ish base32, XXXX-XXXX-XXXX-XXXX ---- */
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789'; // no I/L/O/U — unambiguous

export function makeSyncCode(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  const chars = Array.from(bytes, (b) => ALPHABET[b % 32]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

/** Normalize user input: case, separators, common misreads. Null if invalid. */
export function normSyncCode(input: string): string | null {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    .replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  if (raw.length !== 16 || [...raw].some((c) => !ALPHABET.includes(c))) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

/* ---- three-way merge ---- */
const eq = (a: any, b: any): boolean => JSON.stringify(a) === JSON.stringify(b);

const byId = (arr: any[]): Map<string, any> => {
  const m = new Map<string, any>();
  (Array.isArray(arr) ? arr : []).forEach((r, i) => m.set(String(r && r.id != null ? r.id : `#${i}`), r));
  return m;
};

/** Merge one record-array store. Per id:
 *  changed on one side → that side wins (including deletion);
 *  changed on both → an edit beats a deletion, local beats remote. */
export function mergeRecords(base: any[], local: any[], remote: any[]): any[] {
  const b = byId(base), l = byId(local), r = byId(remote);
  const ids = new Set<string>([...l.keys(), ...r.keys(), ...b.keys()]);
  const out: any[] = [];
  for (const id of ids) {
    const bv = b.get(id), lv = l.get(id), rv = r.get(id);
    const localChanged = !eq(lv, bv);
    const remoteChanged = !eq(rv, bv);
    let keep: any;
    if (!localChanged && !remoteChanged) keep = bv;
    else if (localChanged && !remoteChanged) keep = lv;
    else if (!localChanged && remoteChanged) keep = rv;
    else keep = lv !== undefined ? lv : rv; // both changed: edit beats delete, local beats remote
    if (keep !== undefined) out.push(keep);
  }
  // stable, cosmetic ordering: local order first, then remote-only additions
  const pos = new Map(local.map((x: any, i: number) => [String(x?.id), i]));
  return out.sort((a, x) => {
    const pa = pos.has(String(a?.id)) ? (pos.get(String(a?.id)) as number) : local.length;
    const px = pos.has(String(x?.id)) ? (pos.get(String(x?.id)) as number) : local.length;
    return pa - px;
  });
}

/** Full-payload merge. `base` is the snapshot both sides last agreed on
 *  (empty object for a first-time join → pure union). */
export function threeWayMerge(base: SyncPayload, local: SyncPayload, remote: SyncPayload): SyncPayload {
  const out: SyncPayload = {};
  // settings is a single record: one-side change wins, both-changed → local
  const bs = base?.settings, ls = local?.settings, rs = remote?.settings;
  out.settings = !eq(ls, bs) ? ls : !eq(rs, bs) ? rs : ls ?? rs ?? bs;
  for (const store of SYNC_STORES) {
    out[store] = mergeRecords(base?.[store] || [], local?.[store] || [], remote?.[store] || []);
  }
  return out;
}

/** A device joining an existing sync code. Records from both sides are kept
 *  (pure union), but settings — targets, water goal, meal times — come from
 *  the account being joined: a fresh phone's blank defaults must never
 *  overwrite them on every device. Only when the account has no settings at
 *  all does the joining device's settings stand. */
export function joinMerge(local: SyncPayload, remote: SyncPayload): SyncPayload {
  const base: SyncPayload = remote?.settings ? { settings: local?.settings } : {};
  return threeWayMerge(base, local, remote);
}

export const payloadsEqual = (a: SyncPayload | null, b: SyncPayload | null): boolean => eq(a, b);

/** How a device should pull before it pushes. Normally it asks only for
 *  changes since its own rev. But a snapshot saved by an older build of the
 *  app has no key for a store this build added (assignments): that device has
 *  never merged the store, so pushing its empty local copy on an unchanged rev
 *  would erase what is on the server. It must pull the whole copy and merge
 *  first, even though the rev has not moved. */
export function planPull(base: SyncPayload | null | undefined, rev: number): { sinceRev: number; full: boolean } {
  const b = base || {};
  const full = (rev || 0) > 0 && SYNC_STORES.some((s) => !Object.prototype.hasOwnProperty.call(b, s));
  return { sinceRev: full ? -1 : rev || 0, full };
}

/** Whether a pulled response has to be merged into the device's data. */
export function shouldMerge(remote: { rev: number; data?: any; unchanged?: boolean }, rev: number, full: boolean): boolean {
  return !remote.unchanged && !!remote.data && (remote.rev > rev || (full && remote.rev === rev));
}

/* ---- the code never goes in a URL (12 Dec 2026) ----
   The sync code is the whole account, and a query string ends up in request
   logs. A pull sends it in this header instead; a push and a delete already
   carry it in the JSON body. api/sync.js still accepts the old ?code= form
   from copies of the app cached before this change: see ROADMAP.md for when
   that can go. Because every code now pulls from the same URL, the request
   says no-store so a browser cache can never answer one code with another's. */
export const SYNC_CODE_HEADER = 'X-Sync-Code';

/** The request a device makes to pull the synced copy. */
export function pullRequest(code: string, sinceRev: number): { url: string; init: RequestInit } {
  return {
    url: `/api/sync?sinceRev=${encodeURIComponent(String(sinceRev))}`,
    init: { method: 'GET', headers: { [SYNC_CODE_HEADER]: code }, cache: 'no-store' },
  };
}

/** at: when the last round finished (0 until the first). linkedAt: when a new
 *  code was made on this device; App.jsx doSync drops a link older than the
 *  device's last clear. */
export type SyncMeta = { code: string; rev: number; base: SyncPayload; at?: number; linkedAt?: number };
type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
export type SyncRoundResult =
  | { kind: 'stopped' }
  | { kind: 'bare' }
  | { kind: 'conflict'; merged: SyncPayload | null }
  | { kind: 'done'; merged: SyncPayload | null; meta: SyncMeta };

/** How many records a payload holds across the synced stores (settings aside). */
export function recordCount(p: SyncPayload | null | undefined): number {
  let n = 0;
  for (const s of SYNC_STORES) if (Array.isArray(p?.[s])) n += p![s].length;
  return n;
}

/** One pull, merge and push for a device: App.jsx's doSync without React.
 *  `stillLinked` is asked after every network call. When it says no (the
 *  device was unlinked or cleared while the round was out), the round stops
 *  and hands nothing back, so it can neither restore the link nor push.
 *  'conflict' means another device pushed first: pull again and re-merge.
 *  'bare' means the device holds no records at all while its last sync held
 *  some: it was emptied (cleared in another window of the app, say) but is
 *  still linked. Merging would read every record as deleted and delete it
 *  from the synced copy and every other device, so the round makes no
 *  request at all: the device must leave sync instead (12 Dec 2026). */
export async function syncRound({ meta, payload, fetchFn, stillLinked = () => true }: {
  meta: SyncMeta; payload: SyncPayload; fetchFn: FetchLike; stillLinked?: () => boolean;
}): Promise<SyncRoundResult> {
  if (recordCount(payload) === 0 && recordCount(meta.base) > 0) return { kind: 'bare' };
  let rev = meta.rev || 0;
  let base = meta.base || {};
  let current = payload;
  let merged: SyncPayload | null = null;
  // a snapshot from before a store existed pulls the whole copy once (see planPull)
  const pull = planPull(base, rev);
  const req = pullRequest(meta.code, pull.sinceRev);
  const res = await fetchFn(req.url, req.init);
  if (!stillLinked()) return { kind: 'stopped' };
  if (!res.ok) throw new Error(`sync server ${res.status}`);
  const remote = await res.json();
  if (!stillLinked()) return { kind: 'stopped' };
  if (remote.rev === 0 && rev > 0) throw new Error('synced copy was deleted on the server');
  if (shouldMerge(remote, rev, pull.full)) {
    merged = threeWayMerge(base, current, remote.data);
    current = merged; rev = remote.rev; base = remote.data;
  }
  if (!payloadsEqual(current, base)) {
    const pres = await fetchFn('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: meta.code, baseRev: rev, data: current }) });
    if (!stillLinked()) return { kind: 'stopped' };
    if (pres.status === 409) return { kind: 'conflict', merged };
    if (!pres.ok) throw new Error(`sync push ${pres.status}`);
    const pj = await pres.json();
    if (!stillLinked()) return { kind: 'stopped' };
    rev = pj.rev; base = current;
  }
  return { kind: 'done', merged, meta: { code: meta.code, rev, base, at: Date.now() } };
}

/** "Clear this device" (12 Dec 2026), in the only safe order. Before this,
 *  clearing emptied every store and kept the link, so the next sync pushed the
 *  empty stores: the merge read that as "everything deleted" and the wipe
 *  reached the synced copy and every linked device.
 *  1. unlink: synchronous; a round already out stops (syncRound's
 *     stillLinked) and no new round starts without a code;
 *  2. saveUnlink: the unlink is written to storage before anything is wiped,
 *     so a reload part-way through can never find empty stores still linked;
 *  3. wipe.
 *  If the unlink cannot be saved, nothing is wiped and the error is thrown. */
export async function clearThisDevice({ unlink, saveUnlink, wipe }: {
  unlink: () => void; saveUnlink: () => Promise<unknown>; wipe: () => void;
}): Promise<void> {
  unlink();
  await saveUnlink();
  wipe();
}

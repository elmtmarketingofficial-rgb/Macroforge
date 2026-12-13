/* "Clear this device" against the real api/sync.js handler (PRIVACY-FIXES.md,
   item 1). Two devices share a sync code. Each device runs the app's own sync
   round (src/lib/sync.ts syncRound, which App.jsx doSync calls) and clears
   through the app's own clearThisDevice; only the React state around them is
   modelled here.

   The first test is the control: it does what the app did before the fix
   (empty every store, keep the link) and shows the wipe reaching the server
   copy and the other device. That the test sees the defect is what makes the
   passing tests after it worth anything. */
import { describe, it, expect } from 'vitest';
import { createRedisMock, call } from './redis-mock';
// @ts-ignore — plain JS module
import { createSyncHandler } from '../api/sync.js';
// @ts-ignore — plain JS module
import { keysFor } from '../api/_sync-core.js';
import { syncRound, clearThisDevice, joinMerge, threeWayMerge, pullRequest, payloadsEqual, SYNC_STORES, type SyncMeta, type SyncPayload } from '../src/lib/sync';

const CODE = 'ABCD-EFGH-JKMN-PQRS';

type Device = { meta: SyncMeta | null; payload: SyncPayload; epoch: number; saved: { meta: SyncMeta | null } };

function server() {
  const mock = createRedisMock();
  const handler = createSyncHandler({ redis: mock.redis, configured: true });
  let beforeAnswer: null | (() => void | Promise<void>) = null;
  /* What the browser's fetch does, answered by the real handler. Headers go
     through lower-cased, the way Node hands them to a Vercel function. */
  const fetchFn = async (url: string, init: any = {}) => {
    const u = new URL(url, 'http://local');
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = String(v);
    const out = await call(handler, {
      method: init.method || 'GET',
      query: Object.fromEntries(u.searchParams),
      headers,
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    if (beforeAnswer) { const f = beforeAnswer; beforeAnswer = null; await f(); }
    return { ok: out.status >= 200 && out.status < 300, status: out.status, json: async () => out.body };
  };
  const stored = async () => {
    const raw = mock.kv.get(keysFor(CODE).data);
    return raw ? JSON.parse(raw) : null;
  };
  return { mock, fetchFn, stored, onNextAnswer(f: () => void | Promise<void>) { beforeAnswer = f; } };
}

const emptyPayload = (): SyncPayload => {
  const p: SyncPayload = { settings: { unit: 'lb', goals: { protein: '', carbs: '', fat: '' } } };
  for (const s of SYNC_STORES) p[s] = [];
  return p;
};
const withData = (): SyncPayload => ({
  ...emptyPayload(),
  settings: { unit: 'lb', goals: { protein: '180', carbs: '200', fat: '70' } },
  log: [{ id: 'l1', date: '2026-12-10', name: 'Oats', protein: 10 }, { id: 'l2', date: '2026-12-11', name: 'Eggs', protein: 18 }],
  foods: [{ id: 'f1', name: 'Chicken thigh' }],
  workouts: [{ id: 'w1', date: '2026-12-11', name: 'Squat day' }],
  weights: [{ id: 'k1', date: '2026-12-11', weight: 200 }],
});

const device = (payload: SyncPayload): Device => ({ meta: null, payload, epoch: 0, saved: { meta: null } });

/** App.jsx doSync around syncRound: no code, no round; a round that comes
 *  back 'stopped' changes nothing; 'done' stores the merge and the new meta. */
async function doSync(d: Device, fetchFn: any): Promise<string> {
  if (!d.meta || !d.meta.code) return 'not linked';
  const epoch = d.epoch;
  for (let tries = 0; tries < 5; tries++) {
    const r = await syncRound({ meta: d.meta, payload: d.payload, fetchFn, stillLinked: () => d.epoch === epoch });
    if (r.kind === 'stopped') return 'stopped';
    if (r.kind === 'bare') { d.epoch += 1; d.meta = null; d.saved.meta = null; return 'bare'; } // doSync leaves sync
    if (r.merged) d.payload = r.merged;
    if (r.kind === 'conflict') continue;
    d.meta = r.meta; d.saved.meta = r.meta;
    return 'done';
  }
  throw new Error('kept conflicting');
}

/** The round as App.jsx ran it before 12 Dec 2026: pull, merge, push, with
 *  no check that the device still holds anything. Used only by the control. */
async function oldRound(d: Device, fetchFn: any): Promise<string> {
  const meta = d.meta!;
  const req = pullRequest(meta.code, meta.rev);
  const remote = await (await fetchFn(req.url, req.init)).json();
  let current = d.payload, rev = meta.rev, base = meta.base;
  if (remote.data && remote.rev > rev) { current = threeWayMerge(base, current, remote.data); rev = remote.rev; base = remote.data; }
  if (!payloadsEqual(current, base)) {
    const pj = await (await fetchFn('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: meta.code, baseRev: rev, data: current }) })).json();
    rev = pj.rev; base = current;
  }
  d.payload = current; d.meta = { code: meta.code, rev, base };
  return 'done';
}

/** App.jsx syncUnlink + clearAll, through the real clearThisDevice. */
const clearDevice = (d: Device, { saveFails = false } = {}) => clearThisDevice({
  unlink: () => { d.epoch += 1; d.meta = null; },
  saveUnlink: async () => { if (saveFails) throw new Error('disk full'); d.saved.meta = null; },
  wipe: () => { d.payload = emptyPayload(); },
});

/** Phone A makes the account; laptop B joins it. Both end up holding it all. */
async function linkedPair() {
  const s = server();
  const a = device(withData());
  a.meta = { code: CODE, rev: 0, base: {} };
  expect(await doSync(a, s.fetchFn)).toBe('done');
  const b = device(emptyPayload());
  const pulled = await (await s.fetchFn(`/api/sync?sinceRev=-1`, { headers: { 'X-Sync-Code': CODE } })).json();
  b.payload = joinMerge(b.payload, pulled.data);
  b.meta = { code: CODE, rev: pulled.rev, base: pulled.data };
  expect(await doSync(b, s.fetchFn)).toBe('done');
  expect(b.payload.log).toHaveLength(2);
  expect((await s.stored()).log).toHaveLength(2);
  return { s, a, b };
}

describe('clearing one device (item 1)', () => {
  it('CONTROL: the old clear (empty the stores, keep the link) wipes the server copy and the other device', async () => {
    const { s, a, b } = await linkedPair();
    a.payload = emptyPayload(); // what clearAll did before 12 Dec 2026: the link stayed
    expect(await oldRound(a, s.fetchFn)).toBe('done'); // and the round as it was then
    const server = await s.stored();
    expect(server.log).toHaveLength(0);
    expect(server.foods).toHaveLength(0);
    expect(await doSync(b, s.fetchFn)).toBe('done');
    expect(b.payload.log).toHaveLength(0); // the laptop lost everything too
    expect(b.payload.workouts).toHaveLength(0);
  });

  it('clearing the phone leaves the server copy and the laptop exactly as they were', async () => {
    const { s, a, b } = await linkedPair();
    const before = JSON.stringify(await s.stored());
    const revBefore = s.mock.kv.get(keysFor(CODE).rev);
    await clearDevice(a);
    expect(a.meta).toBeNull();
    expect(a.saved.meta).toBeNull(); // the unlink is on disk, so a reload can't relink empty stores
    expect(a.payload.log).toHaveLength(0);
    expect(await doSync(a, s.fetchFn)).toBe('not linked'); // the cleared phone can't push anything
    expect(JSON.stringify(await s.stored())).toBe(before);
    expect(s.mock.kv.get(keysFor(CODE).rev)).toBe(revBefore);
    expect(await doSync(b, s.fetchFn)).toBe('done');
    expect(b.payload.log).toHaveLength(2);
    expect(b.payload.foods).toHaveLength(1);
    expect(b.payload.workouts).toHaveLength(1);
    expect(b.payload.settings.goals.protein).toBe('180');
  });

  it('a sync round already out when the phone is cleared stops, and cannot relink or push', async () => {
    const { s, a, b } = await linkedPair();
    a.payload = { ...a.payload, log: [...a.payload.log, { id: 'l3', date: '2026-12-12', name: 'Rice', protein: 4 }] };
    const before = JSON.stringify(await s.stored());
    // the clear lands while the round's pull is on its way back
    s.onNextAnswer(() => clearDevice(a));
    expect(await doSync(a, s.fetchFn)).toBe('stopped');
    expect(a.meta).toBeNull();
    expect(a.saved.meta).toBeNull();
    expect(a.payload.log).toHaveLength(0);
    expect(JSON.stringify(await s.stored())).toBe(before); // nothing was pushed
    expect(await doSync(b, s.fetchFn)).toBe('done');
    expect(b.payload.log).toHaveLength(2);
  });

  it('if the unlink cannot be saved, nothing is wiped', async () => {
    const { s, a } = await linkedPair();
    await expect(clearDevice(a, { saveFails: true })).rejects.toThrow('disk full');
    expect(a.meta).toBeNull(); // it has left sync in memory
    expect(a.payload.log).toHaveLength(2); // and kept its data
    expect((await s.stored()).log).toHaveLength(2);
  });

  /* Review finding, 12 Dec 2026: two windows of the app on one phone (two
     tabs, or the installed app and a browser tab) share its storage. Window 1
     clears; window 2, still holding the data and the link in memory, saves the
     link back over the cleared storage on its next round. The next launch
     reads empty stores that are still linked: the control above shows what a
     merge does with that. */
  it('a device holding nothing while its last sync held something leaves sync instead of merging; the server is untouched', async () => {
    const { s, a, b } = await linkedPair();
    const window2Link = a.saved.meta; // what the second window saves back
    await clearDevice(a); // window 1: stores emptied, link removed from storage
    a.saved.meta = window2Link; // window 2's next round
    const relaunched = device(emptyPayload()); // the next launch reads storage
    relaunched.meta = a.saved.meta;
    relaunched.saved.meta = a.saved.meta;
    const calls: string[] = [];
    const counting = async (u: string, i?: any) => { calls.push(`${i?.method || 'GET'} ${u}`); return s.fetchFn(u, i); };
    const before = JSON.stringify(await s.stored());
    expect(await doSync(relaunched, counting)).toBe('bare');
    expect(calls).toEqual([]); // not even a pull
    expect(relaunched.meta).toBeNull();
    expect(relaunched.saved.meta).toBeNull();
    expect(JSON.stringify(await s.stored())).toBe(before);
    expect(await doSync(b, s.fetchFn)).toBe('done');
    expect(b.payload.log).toHaveLength(2);
    expect(b.payload.foods).toHaveLength(1);
  });

  it('the guard leaves real deletions alone: a device that still holds records syncs them as before', async () => {
    const { s, a, b } = await linkedPair();
    a.payload = { ...a.payload, log: a.payload.log.slice(0, 1), foods: [] }; // delete a log entry and the only food
    expect(await doSync(a, s.fetchFn)).toBe('done');
    expect((await s.stored()).log).toHaveLength(1);
    expect((await s.stored()).foods).toHaveLength(0);
    expect(await doSync(b, s.fetchFn)).toBe('done');
    expect(b.payload.log).toHaveLength(1);
  });

  it('and an account with nothing in it anywhere still syncs (a new code made on an empty device)', async () => {
    const s = server();
    const d = device(emptyPayload());
    d.meta = { code: CODE, rev: 0, base: {} };
    expect(await doSync(d, s.fetchFn)).toBe('done');
    expect(d.meta).not.toBeNull();
  });

  it('a cleared device that links again merges in the account rather than erasing it', async () => {
    const { s, a, b } = await linkedPair();
    await clearDevice(a);
    const pulled = await (await s.fetchFn(`/api/sync?sinceRev=-1`, { headers: { 'X-Sync-Code': CODE } })).json();
    a.payload = joinMerge(a.payload, pulled.data);
    a.meta = { code: CODE, rev: pulled.rev, base: pulled.data };
    expect(await doSync(a, s.fetchFn)).toBe('done');
    expect(a.payload.log).toHaveLength(2);
    expect((await s.stored()).log).toHaveLength(2);
    expect(await doSync(b, s.fetchFn)).toBe('done');
    expect(b.payload.log).toHaveLength(2);
  });
});

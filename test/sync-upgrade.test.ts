/* Old and new copies of the app syncing against the real api/sync.js handler.
   `deviceSync` is App.jsx's doSync, step for step, as pure code; `oldDeviceSync`
   is the same function as it was before Elite (its own store list, pull only
   since its rev). Together they show trainer assignments surviving every mix
   of old and new devices, including the moment an old phone updates. */
import { describe, it, expect } from 'vitest';
import { createRedisMock, call } from './redis-mock';
// @ts-ignore — plain JS module
import { createSyncHandler } from '../api/sync.js';
import { threeWayMerge, payloadsEqual, planPull, shouldMerge, SYNC_STORES, mergeRecords } from '../src/lib/sync';

const CODE = 'MNPQ-RSTV-WXYZ-2345';
const OLD_STORES = SYNC_STORES.filter((s) => s !== 'assignments');

type Device = { payload: any; meta: { code: string; rev: number; base: any } };

function server() {
  const mock = createRedisMock();
  const handler = createSyncHandler({ redis: mock.redis, configured: true });
  const get = async (sinceRev: number) => (await call(handler, { method: 'GET', query: { code: CODE, sinceRev } })).body;
  const post = (baseRev: number, data: any) => call(handler, { method: 'POST', body: { code: CODE, baseRev, data } });
  return { mock, get, post };
}

/** App.jsx doSync after this change. */
async function deviceSync(d: Device, s: ReturnType<typeof server>) {
  let rev = d.meta.rev || 0; let base = d.meta.base || {}; let current = d.payload;
  const plan = planPull(base, rev);
  const remote = await s.get(plan.sinceRev);
  if (shouldMerge(remote, rev, plan.full)) {
    const merged = threeWayMerge(base, current, remote.data);
    current = merged; rev = remote.rev; base = remote.data;
  }
  if (!payloadsEqual(current, base)) {
    const pres = await s.post(rev, current);
    if (pres.status === 409) return deviceSync({ ...d, payload: current }, s);
    rev = pres.body.rev; base = current;
  }
  d.payload = current; d.meta = { code: CODE, rev, base };
}

/** The pre-Elite doSync and merge: no `assignments`, pull only since its rev. */
const oldMerge = (b: any, l: any, r: any) => {
  const out: any = { settings: JSON.stringify(l?.settings) !== JSON.stringify(b?.settings) ? l?.settings : JSON.stringify(r?.settings) !== JSON.stringify(b?.settings) ? r?.settings : l?.settings ?? r?.settings ?? b?.settings };
  for (const st of OLD_STORES) out[st] = mergeRecords(b?.[st] || [], l?.[st] || [], r?.[st] || []);
  return out;
};
async function oldDeviceSync(d: Device, s: ReturnType<typeof server>) {
  let rev = d.meta.rev || 0; let base = d.meta.base || {}; let current = d.payload;
  const remote = await s.get(rev);
  if (!remote.unchanged && remote.rev > rev && remote.data) {
    const merged = oldMerge(base, current, remote.data);
    current = merged; rev = remote.rev; base = remote.data;
  }
  if (!payloadsEqual(current, base)) {
    const pres = await s.post(rev, current);
    if (pres.status === 409) return oldDeviceSync({ ...d, payload: current }, s);
    rev = pres.body.rev; base = current;
  }
  d.payload = current; d.meta = { code: CODE, rev, base };
}

const emptyOld = () => { const p: any = { settings: { unit: 'kg', goals: { protein: '140', carbs: '180', fat: '55' } } }; for (const st of OLD_STORES) p[st] = []; return p; };
const trainerTargets = { id: 'a1', kind: 'targets', data: { protein: 170, carbs: 200, fat: 60 }, by: { trainerId: 't1', name: 'Coach' }, at: '2026-12-07T10:00:00.000Z' };

/** What api/elite.js does on a trainer write: read, add, compare-and-set. */
async function trainerAdds(s: ReturnType<typeof server>, rec: any) {
  const cur = await s.get(-1);
  const next = { ...cur.data, assignments: [rec, ...(cur.data.assignments || [])] };
  expect((await s.post(cur.rev, next)).status).toBe(200);
}

describe('old and new devices with trainer assignments', () => {
  it('an old phone keeps syncing after a trainer write and the assignment survives on the server', async () => {
    const s = server();
    const phone: Device = { payload: emptyOld(), meta: { code: CODE, rev: 0, base: {} } };
    await oldDeviceSync(phone, s);
    await trainerAdds(s, trainerTargets);
    phone.payload = { ...phone.payload, weights: [{ id: 'w1', date: '2026-12-07', weight: 80 }] };
    await oldDeviceSync(phone, s);
    const stored = JSON.parse([...s.mock.kv.entries()].find(([k]) => k.endsWith(':data'))![1]);
    expect(stored.assignments).toEqual([trainerTargets]);
    expect(stored.weights).toHaveLength(1);
    expect('assignments' in phone.meta.base).toBe(false); // the old phone never learnt about them
  });

  it('when that phone updates, it pulls the assignment instead of pushing an empty list over it', async () => {
    const s = server();
    const phone: Device = { payload: emptyOld(), meta: { code: CODE, rev: 0, base: {} } };
    await oldDeviceSync(phone, s);
    await trainerAdds(s, trainerTargets);
    await oldDeviceSync(phone, s); // old build: pulls, merges its own stores, pushes, server carries the assignment over
    // the app updates: same saved snapshot, but the new build's payload has an (empty) assignments store
    const updated: Device = { payload: { ...phone.payload, assignments: [] }, meta: phone.meta };
    expect(planPull(updated.meta.base, updated.meta.rev)).toEqual({ sinceRev: -1, full: true });
    await deviceSync(updated, s);
    expect(updated.payload.assignments).toEqual([trainerTargets]); // the device now has it
    const stored = JSON.parse([...s.mock.kv.entries()].find(([k]) => k.endsWith(':data'))![1]);
    expect(stored.assignments).toEqual([trainerTargets]); // and the server still does
  });

  it('control: without the full pull the updated phone would have erased it', async () => {
    const s = server();
    const phone: Device = { payload: emptyOld(), meta: { code: CODE, rev: 0, base: {} } };
    await oldDeviceSync(phone, s);
    await trainerAdds(s, trainerTargets);
    await oldDeviceSync(phone, s);
    // the same updated phone, but pulling only since its rev, as doSync did before this change
    const naive = await s.get(phone.meta.rev);
    expect(naive.unchanged).toBe(true);
    const r = await s.post(phone.meta.rev, { ...phone.payload, assignments: [] });
    expect(r.status).toBe(200);
    const stored = JSON.parse([...s.mock.kv.entries()].find(([k]) => k.endsWith(':data'))![1]);
    expect(stored.assignments).toEqual([]); // the loss the full pull prevents
  });

  it('two new devices: one deletes an assignment, the other learns of the deletion', async () => {
    const s = server();
    const a: Device = { payload: { ...emptyOld(), assignments: [] }, meta: { code: CODE, rev: 0, base: {} } };
    await deviceSync(a, s);
    await trainerAdds(s, trainerTargets);
    const b: Device = { payload: { ...emptyOld(), assignments: [] }, meta: { ...a.meta } };
    await deviceSync(a, s);
    await deviceSync(b, s);
    expect(a.payload.assignments).toHaveLength(1);
    expect(b.payload.assignments).toHaveLength(1);
    a.payload = { ...a.payload, assignments: [] };
    await deviceSync(a, s);
    await deviceSync(b, s);
    expect(b.payload.assignments).toEqual([]);
  });

  it('a device with no sync history yet does a normal first push', () => {
    expect(planPull({}, 0)).toEqual({ sinceRev: 0, full: false });
    const full: any = {}; for (const st of SYNC_STORES) full[st] = [];
    expect(planPull(full, 7)).toEqual({ sinceRev: 7, full: false });
  });
});

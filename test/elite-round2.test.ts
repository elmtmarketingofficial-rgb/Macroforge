/* Elite, round 2: trainer edits and removals, "your trainer added something"
   pushes, AI assistants on the link model, the admin code list, and the
   global trainer-account cap. Same rules as elite-server.test.ts: driven
   through the real dispatcher against the in-memory Redis, and every gate is
   shown refusing AND accepting. All names and data are made up. */
import { describe, it, expect } from 'vitest';
import { createRedisMock, call } from './redis-mock';
// @ts-ignore — plain JS modules
import { createElite, KEYS, PUSH_TEXT } from '../api/_elite-core.js';
// @ts-ignore
import { createSyncHandler } from '../api/sync.js';
// @ts-ignore
import { createSubscribeHandler } from '../api/push/subscribe.js';
// @ts-ignore
import { syncKeyOf } from '../api/_sync-core.js';
import { threeWayMerge } from '../src/lib/sync';
// @ts-ignore
import { resolveTargets, LIMITS, newFromTrainers, newsLine, describeAccess, cleanScopes, AGENT_SCOPE_IDS, AGENT_SCOPES, SCOPES } from '../src/lib/elite.js';

const ADMIN = 'test-admin-token';
const MEMBER = 'ABCD-EFGH-JKMN-PQRS';
const OTHER_MEMBER = 'WXYZ-2345-6789-ABCD';
const TODAY = '2026-12-07';
const NOW = Date.parse('2026-12-07T15:00:00Z');
const ALL = ['see_food', 'see_weight', 'see_training', 'log_workouts', 'add_shopping', 'set_targets'];

function setup(opts: { sendPush?: any; env?: Record<string, string> } = {}) {
  const mock = createRedisMock();
  let clock = NOW;
  const pushes: any[] = [];
  const sendPush = opts.sendPush || (async (sub: any, payload: string) => { pushes.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); return 'sent'; });
  const elite = createElite({
    redis: mock.redis, now: () => clock, env: { ADMIN_TOKEN: ADMIN, ANTHROPIC_API_KEY: 'test-key', ...opts.env },
    callModel: async () => ({ text: 'ok' }), sendPush, log: { error() {} },
  });
  const sync = createSyncHandler({ redis: mock.redis, configured: true, onDelete: (h: string) => elite.endMember(h) });
  const subscribe = createSubscribeHandler({ redis: mock.redis, configured: true });
  const act = (action: string, body: any = {}, ctx: any = { ip: '203.0.113.5' }) => elite.handle({ action, ...body }, ctx);
  const push = (code: string, baseRev: number, data: any) => call(sync, { method: 'POST', body: { code, baseRev, data } });
  const pull = async (code: string) => (await call(sync, { method: 'GET', query: { code, sinceRev: -1 } })).body;
  const blobOf = (code: string) => JSON.parse(mock.kv.get(`mf:sync:${syncKeyOf(code)}:data`) || 'null');
  const revOf = (code: string) => Number(mock.kv.get(`mf:sync:${syncKeyOf(code)}:rev`) || 0);
  const sub = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`, keys: { p256dh: 'made-up', auth: 'made-up' } });
  const subscribeDevice = (n: number, syncCode?: string) => call(subscribe, { method: 'POST', body: { sub: sub(n), meals: [{ id: 'm1', label: 'Lunch', time: '12:30' }], nudge: true, tzOffsetMin: 360, ...(syncCode ? { syncCode } : {}) } });
  return { mock, elite, act, push, pull, blobOf, revOf, pushes, subscribe, subscribeDevice, sub, tick: (ms: number) => { clock += ms; } };
}

const memberBlob = () => ({
  settings: { unit: 'lb', goals: { protein: '150', carbs: '200', fat: '60' }, goalsAt: '2026-11-01T00:00:00.000Z', meals: [{ id: 'm1', label: 'Lunch', time: '12:30', kind: 'lunch' }] },
  foods: [], recipes: [], water: [], routines: [],
  log: [{ id: 'l1', date: TODAY, servings: 1, protein: 40, carbs: 50, fat: 10, name: 'Chicken and rice' }],
  plan: [{ id: 'p1', date: TODAY, meal: 'm1', name: 'Turkey chili', servings: 2, protein: 30, carbs: 20, fat: 8, unitLabel: null, category: 'Protein' }],
  groceries: [{ id: 'g0', name: 'Salmon', category: 'Protein', qty: 2, protein: 25, carbs: 0, fat: 12, checked: false, source: 'manual' }],
  pantry: [{ id: 'pa1', name: 'Rolled oats', category: 'Grains', qty: 1, protein: 5, carbs: 27, fat: 3 }],
  workouts: [{ id: 'w0', date: '2026-12-05', title: 'Legs', routineId: null, exercises: [{ id: 'e0', name: 'Squat', rest: 90, sets: [{ id: 's0', weight: '185', reps: '5', done: true }] }] }],
  weights: [{ id: 'wt1', date: '2026-11-20', weight: 190 }, { id: 'wt2', date: '2026-12-06', weight: 188 }],
  assignments: [],
});

async function eliteMember(t: ReturnType<typeof setup>, code = MEMBER) {
  expect((await t.push(code, 0, memberBlob())).status).toBe(200);
  const minted = await t.act('admin.mintCodes', { token: ADMIN, count: 1 });
  expect((await t.act('member.redeem', { code, eliteCode: minted.body.codes[0] })).status).toBe(200);
  return minted.body.codes[0];
}
async function trainerFor(t: ReturnType<typeof setup>, name: string, scopes = ALL, code = MEMBER, ip = '203.0.113.5') {
  const tr = await t.act('trainer.create', { name }, { ip });
  expect(tr.status).toBe(200);
  const link = await t.act('member.link', { code, trainerCode: tr.body.trainer.code, scopes, memberName: 'Sam' });
  expect(link.status).toBe(200);
  return { key: tr.body.key, id: tr.body.trainer.id, clientId: link.body.link.linkId };
}
const workout = (title = 'Push day') => ({ date: TODAY, title, exercises: [{ name: 'Bench press', sets: [{ weight: 135, reps: 8 }] }] });
const writesUsed = (t: ReturnType<typeof setup>, linkId: string) => Number(t.mock.kv.get(KEYS.quota('twrite', linkId, TODAY)) || 0);

/* ======================= 1. trainer edits and removals ======================= */
describe('a trainer edits and removes only what he made', () => {
  it('edits his own workout under the compare-and-set: re-stamped, original logging kept, one change spent', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    const logged = await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() });
    expect(logged.status).toBe(200);
    const firstAt = t.blobOf(MEMBER).workouts.find((w: any) => w.id === logged.body.id).loggedBy.at;
    t.tick(60_000);
    const before = writesUsed(t, d.clientId);
    const rev = t.revOf(MEMBER);
    const ed = await t.act('trainer.editWorkout', { key: d.key, clientId: d.clientId, workoutId: logged.body.id, workout: { ...workout('Push day (corrected)'), exercises: [{ name: 'Bench press', sets: [{ weight: 145, reps: 6 }] }] } });
    expect(ed.status).toBe(200);
    expect(t.revOf(MEMBER)).toBe(rev + 1);
    expect(writesUsed(t, d.clientId)).toBe(before + 1);
    const w = t.blobOf(MEMBER).workouts.find((x: any) => x.id === logged.body.id);
    expect(w.title).toBe('Push day (corrected)');
    expect(w.exercises[0].sets[0]).toMatchObject({ weight: '145', reps: '6' });
    expect(w.loggedBy).toMatchObject({ trainerId: d.id, name: 'Coach Dana', at: firstAt, editedAt: new Date(NOW + 60_000).toISOString() });
  });

  it('refuses to edit or remove the member’s own workout or another trainer’s, and changes nothing', async () => {
    const t = setup();
    await eliteMember(t);
    const dana = await trainerFor(t, 'Coach Dana');
    const lee = await trainerFor(t, 'Coach Lee');
    const lees = await t.act('trainer.logWorkout', { key: lee.key, clientId: lee.clientId, workout: workout('Lee session') });
    const snapshot = JSON.stringify(t.blobOf(MEMBER));
    for (const workoutId of ['w0', lees.body.id, 'no-such-id']) {
      expect((await t.act('trainer.editWorkout', { key: dana.key, clientId: dana.clientId, workoutId, workout: workout('hijack') })).status).toBe(404);
      expect((await t.act('trainer.removeWorkout', { key: dana.key, clientId: dana.clientId, workoutId })).status).toBe(404);
    }
    expect(JSON.stringify(t.blobOf(MEMBER))).toBe(snapshot);
    // control: Lee can remove his own
    expect((await t.act('trainer.removeWorkout', { key: lee.key, clientId: lee.clientId, workoutId: lees.body.id })).status).toBe(200);
    expect(t.blobOf(MEMBER).workouts.some((w: any) => w.id === lees.body.id)).toBe(false);
    expect(t.blobOf(MEMBER).workouts.some((w: any) => w.id === 'w0')).toBe(true);
  });

  it('needs the log_workouts permission to edit or remove; bad input is refused before a change is spent', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    const logged = await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() });
    const used = writesUsed(t, d.clientId);
    expect((await t.act('trainer.editWorkout', { key: d.key, clientId: d.clientId, workoutId: logged.body.id, workout: { date: 'not-a-date' } })).status).toBe(400);
    expect(writesUsed(t, d.clientId)).toBe(used);
    // the member takes log_workouts away by linking again with fewer permissions
    await t.act('member.link', { code: MEMBER, trainerCode: (await t.act('trainer.me', { key: d.key })).body.trainer.code, scopes: ['see_food'], memberName: 'Sam' });
    expect((await t.act('trainer.editWorkout', { key: d.key, clientId: d.clientId, workoutId: logged.body.id, workout: workout('x') })).body.reason).toBe('scope');
    expect((await t.act('trainer.removeWorkout', { key: d.key, clientId: d.clientId, workoutId: logged.body.id })).body.reason).toBe('scope');
  });

  it('removes his own shopping item while it is unticked; a ticked one, or the member’s own, stays', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    const added = await t.act('trainer.addShopping', { key: d.key, clientId: d.clientId, items: [{ name: 'Greek yogurt', category: 'Dairy & Eggs' }, { name: 'Eggs', category: 'Dairy & Eggs' }] });
    const [yogurt, eggs] = added.body.ids;
    // the member ticks the eggs on their phone and syncs
    const b = t.blobOf(MEMBER);
    b.groceries = b.groceries.map((g: any) => (g.id === eggs ? { ...g, checked: true } : g));
    expect((await t.push(MEMBER, t.revOf(MEMBER), b)).status).toBe(200);
    expect((await t.act('trainer.removeShopping', { key: d.key, clientId: d.clientId, itemId: eggs })).status).toBe(409);
    expect((await t.act('trainer.removeShopping', { key: d.key, clientId: d.clientId, itemId: 'g0' })).status).toBe(404);
    expect((await t.act('trainer.removeShopping', { key: d.key, clientId: d.clientId, itemId: yogurt })).status).toBe(200);
    const ids = t.blobOf(MEMBER).groceries.map((g: any) => g.id);
    expect(ids).toContain(eggs);
    expect(ids).toContain('g0');
    expect(ids).not.toContain(yogurt);
  });

  it('a removal stays removed on a device that has not touched the record; a device that changed it keeps it (edit beats delete)', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    const w = await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() });
    const s = await t.act('trainer.addShopping', { key: d.key, clientId: d.clientId, items: [{ name: 'Greek yogurt' }] });
    // a device syncs: its base and local copy both hold the trainer's records
    const base = (await t.pull(MEMBER)).data;
    const untouched = JSON.parse(JSON.stringify(base));
    const ticked = JSON.parse(JSON.stringify(base));
    ticked.workouts = ticked.workouts.map((x: any) => (x.id === w.body.id ? { ...x, title: 'I renamed it' } : x));
    expect((await t.act('trainer.removeWorkout', { key: d.key, clientId: d.clientId, workoutId: w.body.id })).status).toBe(200);
    expect((await t.act('trainer.removeShopping', { key: d.key, clientId: d.clientId, itemId: s.body.ids[0] })).status).toBe(200);
    const remote = (await t.pull(MEMBER)).data;
    const merged = threeWayMerge(base, untouched, remote);
    expect(merged.workouts.some((x: any) => x.id === w.body.id)).toBe(false);
    expect(merged.groceries.some((x: any) => x.id === s.body.ids[0])).toBe(false);
    // control: the device that changed the workout keeps its edit
    const kept = threeWayMerge(base, ticked, remote);
    expect(kept.workouts.find((x: any) => x.id === w.body.id)?.title).toBe('I renamed it');
  });

  it('an edit reaches a device that has not touched the record, and survives a device push racing the write', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    const w = await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() });
    const base = (await t.pull(MEMBER)).data;
    // the member logs a weigh-in on their phone just as the trainer saves the edit
    t.mock.raceBeforeNextEval(async () => {
      const b = t.blobOf(MEMBER);
      b.weights = [...b.weights, { id: 'wt3', date: TODAY, weight: 187 }];
      expect((await t.push(MEMBER, t.revOf(MEMBER), b)).status).toBe(200);
    });
    expect((await t.act('trainer.editWorkout', { key: d.key, clientId: d.clientId, workoutId: w.body.id, workout: workout('Edited') })).status).toBe(200);
    const remote = (await t.pull(MEMBER)).data;
    expect(remote.weights.some((x: any) => x.id === 'wt3')).toBe(true);
    const merged = threeWayMerge(base, JSON.parse(JSON.stringify(base)), remote);
    expect(merged.workouts.find((x: any) => x.id === w.body.id)?.title).toBe('Edited');
  });

  it('his summary lists his own workouts and unticked items to correct, never anyone else’s', async () => {
    const t = setup();
    await eliteMember(t);
    const dana = await trainerFor(t, 'Coach Dana');
    const lee = await trainerFor(t, 'Coach Lee');
    const mine = await t.act('trainer.logWorkout', { key: dana.key, clientId: dana.clientId, workout: workout('Dana') });
    await t.act('trainer.logWorkout', { key: lee.key, clientId: lee.clientId, workout: workout('Lee') });
    await t.act('trainer.addShopping', { key: lee.key, clientId: lee.clientId, items: [{ name: 'Lee item' }] });
    const myItem = await t.act('trainer.addShopping', { key: dana.key, clientId: dana.clientId, items: [{ name: 'Dana item' }] });
    // one of his items the member has already ticked off: it is not his to correct any more
    const ticked = (await t.act('trainer.addShopping', { key: dana.key, clientId: dana.clientId, items: [{ name: 'Dana ticked' }] })).body.ids[0];
    const b = t.blobOf(MEMBER);
    b.groceries = b.groceries.map((g: any) => (g.id === ticked ? { ...g, checked: true } : g));
    expect((await t.push(MEMBER, t.revOf(MEMBER), b)).status).toBe(200);
    const s = (await t.act('trainer.client', { key: dana.key, clientId: dana.clientId, today: TODAY })).body.summary;
    expect(s.yourWorkouts.map((w: any) => w.id)).toEqual([mine.body.id]);
    expect(s.yourShopping.map((g: any) => g.id)).toEqual(myItem.body.ids);
    expect(s.yourShopping.map((g: any) => g.id)).not.toContain(ticked);
    // the 14-day list carries an id only on his own workouts
    const withIds = s.training.workouts.filter((w: any) => w.id);
    expect(withIds.map((w: any) => w.id)).toEqual([mine.body.id]);
    // control: without log_workouts / add_shopping those lists are absent
    await t.act('member.link', { code: MEMBER, trainerCode: (await t.act('trainer.me', { key: dana.key })).body.trainer.code, scopes: ['see_training'], memberName: 'Sam' });
    const s2 = (await t.act('trainer.client', { key: dana.key, clientId: dana.clientId, today: TODAY })).body.summary;
    expect(s2.yourWorkouts).toBeUndefined();
    expect(s2.yourShopping).toBeUndefined();
  });
});

/* ======================= 2. push to the member's devices ======================= */
describe('push subscriptions remember the member by hash only', () => {
  it('stores the sync code’s hash, never the code, and keeps a per-member set; no code means no member', async () => {
    const t = setup();
    expect((await t.subscribeDevice(1, MEMBER)).body).toMatchObject({ ok: true, member: true });
    const h = syncKeyOf(MEMBER);
    expect(t.mock.sets.get(KEYS.memberSubs(h))?.size).toBe(1);
    const dump = JSON.stringify([...t.mock.hashes.get('mf:subs')!.entries()]);
    expect(dump).not.toContain(MEMBER);
    expect(dump).toContain(h);
    // the same device posting again without a code leaves the member's set
    expect((await t.subscribeDevice(1)).body).toEqual({ ok: true, meals: 1 });
    expect(t.mock.sets.get(KEYS.memberSubs(h))).toBeUndefined();
    // moving to another sync code moves the device
    await t.subscribeDevice(1, MEMBER);
    await t.subscribeDevice(1, OTHER_MEMBER);
    expect(t.mock.sets.get(KEYS.memberSubs(h))).toBeUndefined();
    expect(t.mock.sets.get(KEYS.memberSubs(syncKeyOf(OTHER_MEMBER)))?.size).toBe(1);
    // unsubscribing removes it from the set and the hash
    await call(t.subscribe, { method: 'DELETE', body: { endpoint: t.sub(1).endpoint } });
    expect(t.mock.sets.get(KEYS.memberSubs(syncKeyOf(OTHER_MEMBER)))).toBeUndefined();
    expect(t.mock.hashes.get('mf:subs')).toBeUndefined();
  });
});

describe('a trainer write tells the member’s devices, at most once per 10 minutes', () => {
  it('pushes the kind of sender and of change only — never the name, the food, the numbers or the note', async () => {
    const t = setup();
    await eliteMember(t);
    await t.subscribeDevice(1, MEMBER);
    await t.subscribeDevice(2, MEMBER);
    await t.subscribeDevice(3, OTHER_MEMBER); // someone else's phone
    await t.subscribeDevice(4); // reminders only, no sync
    const d = await trainerFor(t, 'Coach Dana');
    const r = await t.act('trainer.assign', { key: d.key, clientId: d.clientId, kind: 'note', data: { text: 'Eat 2 lb of salmon, 1800 kcal' } });
    expect(r.status).toBe(200);
    expect(t.pushes.map((p) => p.endpoint).sort()).toEqual([t.sub(1).endpoint, t.sub(2).endpoint]);
    expect(t.pushes[0].payload).toEqual({ title: 'MacroForge', body: `Your trainer ${PUSH_TEXT.note}`, tag: 'mf-trainer' });
    const text = JSON.stringify(t.pushes);
    for (const leak of ['salmon', '1800', '2 lb', 'Dana']) expect(text).not.toContain(leak);
    // the throttle key is set to expire after 10 minutes
    expect(t.mock.calls.some((c) => c[0] === 'SET' && c[1] === KEYS.pushGate(syncKeyOf(MEMBER)) && c.includes('NX') && c.includes(600))).toBe(true);
  });

  it('a second change inside the window sends nothing; once the window has passed it sends again', async () => {
    const t = setup();
    await eliteMember(t);
    await t.subscribeDevice(1, MEMBER);
    const d = await trainerFor(t, 'Coach Dana');
    await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() });
    await t.act('trainer.addShopping', { key: d.key, clientId: d.clientId, items: [{ name: 'Rice' }] });
    expect(t.pushes).toHaveLength(1);
    expect(t.pushes[0].payload.body).toBe(`Your trainer ${PUSH_TEXT.logWorkout}`);
    t.mock.kv.delete(KEYS.pushGate(syncKeyOf(MEMBER))); // the mock does not expire keys: this is the 10 minutes passing
    await t.act('trainer.addShopping', { key: d.key, clientId: d.clientId, items: [{ name: 'Oats' }] });
    expect(t.pushes).toHaveLength(2);
    expect(t.pushes[1].payload.body).toBe(`Your trainer ${PUSH_TEXT.addShopping}`);
  });

  it('a removal sends nothing; a refused write sends nothing', async () => {
    const t = setup();
    await eliteMember(t);
    await t.subscribeDevice(1, MEMBER);
    const d = await trainerFor(t, 'Coach Dana', ['see_food', 'log_workouts']);
    const w = await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() });
    t.mock.kv.delete(KEYS.pushGate(syncKeyOf(MEMBER)));
    t.pushes.length = 0;
    expect((await t.act('trainer.removeWorkout', { key: d.key, clientId: d.clientId, workoutId: w.body.id })).status).toBe(200);
    expect((await t.act('trainer.addShopping', { key: d.key, clientId: d.clientId, items: [{ name: 'Rice' }] })).status).toBe(403);
    // refused inside the compare-and-set (not his record), after the gate has passed
    expect((await t.act('trainer.editWorkout', { key: d.key, clientId: d.clientId, workoutId: 'w_not_his', workout: workout() })).status).toBe(404);
    expect(t.pushes).toHaveLength(0);
    // control: an allowed write in the same state does send
    await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() });
    expect(t.pushes).toHaveLength(1);
  });

  it('a push that fails or throws never fails the write; a subscription the browser dropped is pruned', async () => {
    let mode = 'throw';
    const t = setup({ sendPush: async () => { if (mode === 'throw') throw new Error('push service down'); return mode; } });
    await eliteMember(t);
    await t.subscribeDevice(1, MEMBER);
    const d = await trainerFor(t, 'Coach Dana');
    expect((await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() })).status).toBe(200);
    t.mock.kv.delete(KEYS.pushGate(syncKeyOf(MEMBER)));
    mode = 'failed';
    expect((await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() })).status).toBe(200);
    expect(t.mock.sets.get(KEYS.memberSubs(syncKeyOf(MEMBER)))?.size).toBe(1); // a plain failure keeps it
    t.mock.kv.delete(KEYS.pushGate(syncKeyOf(MEMBER)));
    mode = 'gone';
    expect((await t.act('trainer.logWorkout', { key: d.key, clientId: d.clientId, workout: workout() })).status).toBe(200);
    expect(t.mock.sets.get(KEYS.memberSubs(syncKeyOf(MEMBER)))).toBeUndefined();
    expect(t.mock.hashes.get('mf:subs')).toBeUndefined();
    expect(t.blobOf(MEMBER).workouts.filter((w: any) => w.loggedBy)).toHaveLength(3);
  });

  it('deleting the synced copy forgets which devices were the member’s, and keeps their meal reminders', async () => {
    const t = setup();
    await eliteMember(t);
    await t.subscribeDevice(1, MEMBER);
    const h = syncKeyOf(MEMBER);
    await call(createSyncHandler({ redis: t.mock.redis, configured: true, onDelete: (x: string) => t.elite.endMember(x) }), { method: 'DELETE', body: { code: MEMBER } });
    expect(t.mock.sets.get(KEYS.memberSubs(h))).toBeUndefined();
    const cfg = JSON.parse(t.mock.hashes.get('mf:subs')!.values().next().value as string);
    expect(cfg.member).toBeUndefined();
    expect(cfg.meals).toHaveLength(1);
  });
});

/* ======================= 3. AI assistants ======================= */
async function agentFor(t: ReturnType<typeof setup>, scopes: string[], name = 'Claude Desktop') {
  const r = await t.act('member.createAgent', { code: MEMBER, name, scopes });
  expect(r.status).toBe(200);
  return { key: r.body.key, linkId: r.body.agent.linkId, agentId: r.body.agent.agent.id };
}

/* Ethan, 12 Dec 2026: assistants are open to every member by default. The
   Elite-only rule stays one setting away (ASSISTANTS_NEED_ELITE=true), and
   the tests below that need it say so. */
const ELITE_ONLY = { ASSISTANTS_NEED_ELITE: 'true' };

describe('connecting an AI assistant is member-made and stores only a hash', () => {
  it('open to every member by default: a key without Elite, but only once something is synced', async () => {
    const t = setup();
    const unsynced = await t.act('member.createAgent', { code: MEMBER, name: 'Claude Desktop', scopes: ['see_food'] });
    expect(unsynced.status).toBe(409);
    expect(unsynced.body.reason).toBe('sync');
    expect((await t.push(MEMBER, 0, memberBlob())).status).toBe(200);
    const yes = await t.act('member.createAgent', { code: MEMBER, name: 'Claude Desktop', scopes: ['see_food'] });
    expect(yes.status).toBe(200);
    expect(yes.body.key).toMatch(/^AK(-[A-Z0-9]{4}){7}$/);
    expect((await t.act('agent.summary', { key: yes.body.key, today: TODAY })).status).toBe(200);
    // trainers and the coach chat stay Elite
    expect((await t.act('member.lookupTrainer', { code: MEMBER, trainerCode: 'TR-AAAA-BBBB' })).status).toBe(403);
    expect((await t.act('member.chat', { code: MEMBER, messages: [{ role: 'user', content: 'hi' }] })).status).toBe(403);
  });

  it('with ASSISTANTS_NEED_ELITE=true: refuses a member without Elite; gives an Elite member a key once and keeps only its hash', async () => {
    const t = setup({ env: ELITE_ONLY });
    expect((await t.push(MEMBER, 0, memberBlob())).status).toBe(200);
    const no = await t.act('member.createAgent', { code: MEMBER, name: 'Claude Desktop', scopes: ['see_food'] });
    expect(no.status).toBe(403);
    expect(no.body.reason).toBe('elite');
    const minted = await t.act('admin.mintCodes', { token: ADMIN, count: 1 });
    await t.act('member.redeem', { code: MEMBER, eliteCode: minted.body.codes[0] });
    const yes = await t.act('member.createAgent', { code: MEMBER, name: 'Claude Desktop', scopes: ['see_food', 'see_plan', 'bogus'] });
    expect(yes.status).toBe(200);
    expect(yes.body.key).toMatch(/^AK(-[A-Z0-9]{4}){7}$/);
    expect(yes.body.agent.scopes).toEqual(['see_food', 'see_plan']);
    const dump = JSON.stringify([...t.mock.kv.entries()]);
    expect(dump).not.toContain(yes.body.key);
    const st = await t.act('member.status', { code: MEMBER });
    expect(st.body.agents).toEqual([{ linkId: yes.body.agent.linkId, agent: { id: yes.body.agent.agent.id, name: 'Claude Desktop' }, scopes: ['see_food', 'see_plan'], created: expect.any(String) }]);
    expect(st.body.links).toEqual([]);
  });

  it('needs a name and at least one permission; at most three assistants', async () => {
    const t = setup();
    await eliteMember(t);
    expect((await t.act('member.createAgent', { code: MEMBER, name: '', scopes: ['see_food'] })).status).toBe(400);
    expect((await t.act('member.createAgent', { code: MEMBER, name: 'X', scopes: [] })).status).toBe(400);
    for (let i = 0; i < LIMITS.agentsPerMember; i++) await agentFor(t, ['see_food'], `A${i}`);
    expect((await t.act('member.createAgent', { code: MEMBER, name: 'One too many', scopes: ['see_food'] })).status).toBe(409);
  });

  it('a trainer can never be given the plan or the shopping-list views', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana', ['see_food', 'see_plan', 'see_groceries']);
    const s = (await t.act('trainer.client', { key: d.key, clientId: d.clientId, today: TODAY })).body;
    expect(s.client.scopes).toEqual(['see_food']);
    expect(s.summary.plan).toBeUndefined();
    expect(s.summary.groceries).toBeUndefined();
  });
});

describe('agent.summary: the scoped summary, never the raw copy', () => {
  it('without see_plan / see_groceries there is no plan or list, and food is daily totals only', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, ['see_food', 'see_weight', 'see_training']);
    const r = await t.act('agent.summary', { key: a.key, today: TODAY });
    expect(r.status).toBe(200);
    expect(r.body.assistant).toMatchObject({ name: 'Claude Desktop', label: 'Claude Desktop (AI assistant)' });
    expect(r.body.summary.food.today.kcal).toBe(Math.round(40 * 4 + 50 * 4 + 10 * 9));
    expect(r.body.summary.food.days).toHaveLength(30);
    expect(r.body.summary.plan).toBeUndefined();
    expect(r.body.summary.groceries).toBeUndefined();
    const text = JSON.stringify(r.body);
    for (const food of ['Chicken and rice', 'Turkey chili', 'Salmon', 'Rolled oats']) expect(text).not.toContain(food);
    expect(text).not.toContain(MEMBER);
  });

  it('with see_plan and see_groceries the member has granted the plan and the list, foods named', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, ['see_plan', 'see_groceries']);
    const s = (await t.act('agent.summary', { key: a.key, today: TODAY })).body.summary;
    expect(s.food).toBeUndefined();
    expect(s.plan.entries).toEqual([{ date: TODAY, meal: 'm1', name: 'Turkey chili', servings: 2, unit: 'serving', protein: 60, carbs: 40, fat: 16, category: 'Protein' }]);
    expect(s.plan.meals[0]).toMatchObject({ id: 'm1', label: 'Lunch' });
    expect(s.groceries.shopping.map((g: any) => g.name)).toEqual(['Salmon']);
    expect(s.groceries.pantry.map((g: any) => g.name)).toEqual(['Rolled oats']);
    // still never the food log
    expect(JSON.stringify(s)).not.toContain('Chicken and rice');
  });

  it('by default, pausing Elite does not pause an assistant', async () => {
    const t = setup();
    const code = await eliteMember(t);
    const a = await agentFor(t, ['see_food']);
    await t.act('admin.setElite', { token: ADMIN, eliteCode: code, active: false });
    expect((await t.act('agent.summary', { key: a.key, today: TODAY })).status).toBe(200);
  });

  it('with ASSISTANTS_NEED_ELITE=true: pauses with Elite and comes back with it; deleting nothing', async () => {
    const t = setup({ env: ELITE_ONLY });
    const code = await eliteMember(t);
    const a = await agentFor(t, ['see_food']);
    await t.act('admin.setElite', { token: ADMIN, eliteCode: code, active: false });
    const p = await t.act('agent.summary', { key: a.key, today: TODAY });
    expect(p.status).toBe(403);
    expect(p.body.reason).toBe('elite');
    await t.act('admin.setElite', { token: ADMIN, eliteCode: code, active: true });
    expect((await t.act('agent.summary', { key: a.key, today: TODAY })).status).toBe(200);
  });

  it('the member removes it and the key stops working; a trainer key or a made-up key never works', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, ['see_food']);
    const d = await trainerFor(t, 'Coach Dana');
    expect((await t.act('agent.summary', { key: d.key, today: TODAY })).status).toBe(401);
    expect((await t.act('agent.summary', { key: 'AK-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', today: TODAY })).status).toBe(401);
    expect((await t.act('trainer.client', { key: a.key, clientId: a.linkId, today: TODAY })).status).toBe(401);
    expect((await t.act('agent.summary', { key: a.key, today: TODAY })).status).toBe(200);
    expect((await t.act('member.unlink', { code: MEMBER, linkId: a.linkId })).status).toBe(200);
    expect((await t.act('agent.summary', { key: a.key, today: TODAY })).status).toBe(401);
    expect(t.mock.keys('mf:agentkey:')).toEqual([]);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
  });

  it('deleting the synced copy ends every assistant too', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, ['see_food']);
    await call(createSyncHandler({ redis: t.mock.redis, configured: true, onDelete: (x: string) => t.elite.endMember(x) }), { method: 'DELETE', body: { code: MEMBER } });
    expect((await t.act('agent.summary', { key: a.key, today: TODAY })).status).toBe(401);
    expect(t.mock.keys('mf:link')).toEqual([]);
  });
});

describe('assistant writes take the trainer paths, labelled as an AI assistant', () => {
  it('refuses a change it was not given; with the permission it writes, labelled, and spends a change', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, ['see_food']);
    const no = await t.act('agent.logWorkout', { key: a.key, workout: workout('From the assistant') });
    expect(no.status).toBe(403);
    expect(no.body.reason).toBe('scope');
    const b = await agentFor(t, ['see_food', 'log_workouts', 'add_shopping', 'set_targets'], 'Claude Code');
    const w = await t.act('agent.logWorkout', { key: b.key, workout: workout('From the assistant') });
    expect(w.status).toBe(200);
    const rec = t.blobOf(MEMBER).workouts.find((x: any) => x.id === w.body.id);
    expect(rec.loggedBy).toMatchObject({ trainerId: b.agentId, name: 'Claude Code (AI assistant)', agent: true });
    expect(writesUsed(t, b.linkId)).toBe(1);
    const g = await t.act('agent.addShopping', { key: b.key, items: [{ name: 'Cottage cheese' }] });
    expect(t.blobOf(MEMBER).groceries.find((x: any) => x.id === g.body.ids[0])).toMatchObject({ source: 'trainer', loggedBy: { name: 'Claude Code (AI assistant)' } });
    // it can correct and remove its own, and never the member's
    expect((await t.act('agent.removeWorkout', { key: b.key, workoutId: 'w0' })).status).toBe(404);
    expect((await t.act('agent.editWorkout', { key: b.key, workoutId: w.body.id, workout: workout('Fixed') })).status).toBe(200);
  });

  it('targets an assistant sets drive the Coach like a trainer’s (newest wins), with the same 1,200 kcal floor', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, ['set_targets']);
    expect((await t.act('agent.assign', { key: a.key, kind: 'targets', data: { protein: 50, carbs: 50, fat: 10 } })).body.reason).toBe('floor');
    expect((await t.act('agent.assign', { key: a.key, kind: 'targets', data: { protein: 180, carbs: 220, fat: 70 } })).status).toBe(200);
    const blob = t.blobOf(MEMBER);
    const st = (await t.act('member.status', { code: MEMBER })).body;
    const ids = [...st.links.map((l: any) => l.trainer.id), ...st.agents.map((x: any) => x.agent.id)];
    const r = resolveTargets({ settings: blob.settings, assignments: blob.assignments, eliteActive: true, linkedTrainerIds: ids });
    expect(r.source).toBe('trainer');
    expect(r.goals).toEqual({ protein: '180', carbs: '220', fat: '70' });
    expect(r.trainer.by).toMatchObject({ name: 'Claude Desktop (AI assistant)', agent: true });
    // control: once the assistant is removed its targets stop applying
    await t.act('member.unlink', { code: MEMBER, linkId: a.linkId });
    const st2 = (await t.act('member.status', { code: MEMBER })).body;
    const r2 = resolveTargets({ settings: blob.settings, assignments: blob.assignments, eliteActive: true, linkedTrainerIds: st2.agents.map((x: any) => x.agent.id) });
    expect(r2.source).toBe('member');
  });

  it('shares the daily change limit with trainers: 60 a day, then 429', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, ['add_shopping']);
    t.mock.kv.set(KEYS.quota('twrite', a.linkId, TODAY), String(LIMITS.trainerWritesPerDay - 1));
    expect((await t.act('agent.addShopping', { key: a.key, items: [{ name: 'Rice' }] })).status).toBe(200);
    expect((await t.act('agent.addShopping', { key: a.key, items: [{ name: 'Oats' }] })).status).toBe(429);
  });
});

describe('a read limit per link per day, for trainers and assistants', () => {
  it('allows the 500th read and refuses the 501st', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    const a = await agentFor(t, ['see_food']);
    for (const [act, body, id] of [['trainer.client', { key: d.key, clientId: d.clientId }, d.clientId], ['agent.summary', { key: a.key }, a.linkId]] as const) {
      t.mock.kv.set(KEYS.quota('read', id, TODAY), String(LIMITS.readsPerDay - 1));
      expect((await t.act(act, { ...body, today: TODAY })).status).toBe(200);
      expect((await t.act(act, { ...body, today: TODAY })).status).toBe(429);
    }
  });
});

/* ======================= 4. admin: the code list ======================= */
describe('admin.listCodes: every minted code by hash, with its state, and no key scan', () => {
  it('needs the token; lists unused, active, paused and ended codes; never a plaintext code', async () => {
    const t = setup();
    expect((await t.act('admin.listCodes', { token: 'wrong' })).status).toBe(401);
    const code = await eliteMember(t);
    const spare = (await t.act('admin.mintCodes', { token: ADMIN, count: 1, days: 30 })).body.codes[0];
    let list = (await t.act('admin.listCodes', { token: ADMIN })).body.codes;
    expect(list).toHaveLength(2);
    expect(list.map((c: any) => c.status).sort()).toEqual(['active', 'unused']);
    expect(list.find((c: any) => c.status === 'unused').days).toBe(30);
    const used = list.find((c: any) => c.status === 'active');
    expect(used.redeemed).toBe(new Date(NOW).toISOString());
    expect(used.minted).toBe(new Date(NOW).toISOString());
    const text = JSON.stringify(list);
    expect(text).not.toContain(code);
    expect(text).not.toContain(spare);
    // pause and resume from the list, by id
    expect((await t.act('admin.setElite', { token: ADMIN, codeId: used.id, active: false })).body.elite).toMatchObject({ active: false, paused: true });
    list = (await t.act('admin.listCodes', { token: ADMIN })).body.codes;
    expect(list.find((c: any) => c.id === used.id).status).toBe('paused');
    expect((await t.act('admin.setElite', { token: ADMIN, codeId: used.id, active: true })).body.elite).toMatchObject({ active: true, paused: false });
    // the member deletes their synced copy: the code shows as ended
    await call(createSyncHandler({ redis: t.mock.redis, configured: true, onDelete: (x: string) => t.elite.endMember(x) }), { method: 'DELETE', body: { code: MEMBER } });
    list = (await t.act('admin.listCodes', { token: ADMIN })).body.codes;
    expect(list.find((c: any) => c.id === used.id).status).toBe('ended');
    // the mock throws on any command it does not know, so a SCAN or KEYS would have failed this test
    expect(t.mock.calls.some((c) => ['SCAN', 'KEYS'].includes(String(c[0]).toUpperCase()))).toBe(false);
  });

  it('pausing keeps a dated Elite’s end date; resuming does not extend it', async () => {
    const t = setup();
    expect((await t.push(MEMBER, 0, memberBlob())).status).toBe(200);
    const code = (await t.act('admin.mintCodes', { token: ADMIN, count: 1, days: 30 })).body.codes[0];
    const until = (await t.act('member.redeem', { code: MEMBER, eliteCode: code })).body.elite.until;
    await t.act('admin.setElite', { token: ADMIN, eliteCode: code, active: false });
    const back = await t.act('admin.setElite', { token: ADMIN, eliteCode: code, active: true });
    expect(back.body.elite).toMatchObject({ active: true, until });
  });

  it('a record paused the old way (end date set to the pause) comes back open-ended, as before', async () => {
    const t = setup();
    const code = await eliteMember(t);
    const h = syncKeyOf(MEMBER);
    const rec = JSON.parse(t.mock.kv.get(KEYS.elite(h))!);
    t.mock.kv.set(KEYS.elite(h), JSON.stringify({ ...rec, until: new Date(NOW - 1000).toISOString() }));
    expect((await t.act('member.status', { code: MEMBER })).body.elite.active).toBe(false);
    expect((await t.act('admin.setElite', { token: ADMIN, eliteCode: code, active: true })).body.elite).toMatchObject({ active: true, until: null });
  });
});

/* ======================= 5. trainer accounts: a cap across everyone ======================= */
describe('new trainer accounts: 5 a day per address and 100 a day across everyone', () => {
  it('refuses the 101st account of the day even from a fresh address; the 100th is made', async () => {
    const t = setup();
    for (let i = 0; i < LIMITS.trainerAccountsPerDay; i++) {
      const r = await t.act('trainer.create', { name: `Trainer ${i}` }, { ip: `198.51.100.${i}` });
      expect(r.status).toBe(200);
    }
    const r = await t.act('trainer.create', { name: 'One more' }, { ip: '192.0.2.200' });
    expect(r.status).toBe(429);
    expect(r.body.error).toMatch(/as many trainer accounts as it can today/);
    t.tick(24 * 3600 * 1000);
    expect((await t.act('trainer.create', { name: 'Next day' }, { ip: '192.0.2.200' })).status).toBe(200);
  });

  it('the per-address limit still applies first', async () => {
    const t = setup();
    for (let i = 0; i < LIMITS.trainerAccountsPerDayPerIp; i++) expect((await t.act('trainer.create', { name: `T${i}` }, { ip: '192.0.2.9' })).status).toBe(200);
    expect((await t.act('trainer.create', { name: 'T6' }, { ip: '192.0.2.9' })).body.error).toMatch(/from here today/);
    expect((await t.act('trainer.create', { name: 'T7' }, { ip: '192.0.2.10' })).status).toBe(200);
  });
});

/* ======================= shared rules the screens use ======================= */
describe('the "New from …" card: what arrived since the member last looked', () => {
  const at = (m: number) => new Date(NOW + m * 60_000).toISOString();
  const records = {
    workouts: [
      { id: 'w1', loggedBy: { trainerId: 't1', name: 'Coach Dana', at: at(10) } },
      { id: 'w2', loggedBy: { trainerId: 't1', name: 'Coach Dana', at: at(-60), editedAt: at(20) } },
      { id: 'w3', loggedBy: { trainerId: 't1', name: 'Coach Dana', at: at(-60) } }, // old, untouched
      { id: 'w4' }, // the member's own
    ],
    groceries: [
      { id: 'g1', source: 'trainer', loggedBy: { trainerId: 'ag1', name: 'Claude Desktop (AI assistant)', at: at(5) } },
      { id: 'g2', source: 'manual' },
    ],
    assignments: [
      { id: 'a1', kind: 'note', data: { text: 'Secret note words' }, by: { trainerId: 't1', name: 'Coach Dana' }, at: at(30) },
      { id: 'a2', kind: 'targets', data: { protein: 180 }, by: { trainerId: 't1', name: 'Coach Dana' }, at: at(31), removed: { at: at(32) } },
    ],
  };
  it('counts by person and kind, newest person first, and leaves out what is older or removed', () => {
    const rows = newFromTrainers({ ...records, since: new Date(NOW).toISOString() });
    expect(rows.map((r: any) => r.name)).toEqual(['Coach Dana', 'Claude Desktop (AI assistant)']);
    expect(rows[0]).toMatchObject({ workouts: 1, edited: 1, notes: 1, targets: 0 });
    expect(newsLine(rows[0])).toBe('a workout, an updated workout and a note');
    expect(newsLine(rows[1])).toBe('a shopping item');
    expect(JSON.stringify(rows.map(newsLine))).not.toContain('Secret note words');
  });
  it('control: once the member has looked, nothing is new', () => {
    expect(newFromTrainers({ ...records, since: at(60) })).toEqual([]);
  });
});

describe('privacy lines cover assistants', () => {
  it('one sentence per trainer and per assistant, naming the plan and list views', () => {
    const line = describeAccess(
      [{ trainer: { id: 't1', name: 'Coach Dana' }, scopes: ['see_food'] }],
      [{ agent: { id: 'ag1', name: 'Claude Desktop' }, scopes: ['see_plan', 'see_groceries', 'log_workouts'] }],
    );
    expect(line).toBe('Coach Dana can see your daily food totals and targets. Claude Desktop (AI assistant) can see your meal plan (with the foods in it) and your shopping list and pantry, and can log workouts. Neither sees the foods you log.');
    // control: no assistants gives exactly the trainer-only sentence
    expect(describeAccess([{ trainer: { id: 't1', name: 'Coach Dana' }, scopes: ['see_food'] }], [])).toBe('Coach Dana can see your daily food totals and targets. Not the foods you log.');
  });
  it('trainer permissions never include the assistant-only views; assistant permissions do', () => {
    expect(cleanScopes(['see_plan', 'see_food', 'see_groceries'])).toEqual(['see_food']);
    expect(cleanScopes(['see_groceries', 'see_food', 'see_plan'], AGENT_SCOPE_IDS)).toEqual(['see_food', 'see_plan', 'see_groceries']);
    expect(AGENT_SCOPES.map((s: any) => s.id)).toEqual(expect.arrayContaining(SCOPES.map((s: any) => s.id)));
  });
});

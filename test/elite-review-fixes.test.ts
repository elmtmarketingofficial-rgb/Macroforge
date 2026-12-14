/* Fixes from the independent review of Elite (both rounds). Every test here
   except the two named "control" failed against the code before the fixes
   (9925590); the controls pass on both, which is their job. See
   ELITE-VERIFY.md. Driven through the real dispatcher and sync handler over
   the in-memory Redis. All names and data are made up. */
import { describe, it, expect } from 'vitest';
import { createRedisMock, call } from './redis-mock';
// @ts-ignore — plain JS modules
import { createElite, KEYS, PUSH_TEXT, addressBucket } from '../api/_elite-core.js';
// @ts-ignore
import { createSyncHandler } from '../api/sync.js';
// @ts-ignore
import { createSubscribeHandler } from '../api/push/subscribe.js';
// @ts-ignore
import { syncKeyOf, PUSH_KEYS } from '../api/_sync-core.js';
// @ts-ignore
import { LIMITS } from '../src/lib/elite.js';
import { SYNC_STORES } from '../src/lib/sync';

const ADMIN = 'test-admin-token';
const MEMBER = 'ABCD-EFGH-JKMN-PQRS';
const H = syncKeyOf(MEMBER);
const TODAY = '2026-12-07';
const NOW = Date.parse('2026-12-07T15:00:00Z');
const ALL = ['see_food', 'see_weight', 'see_training', 'log_workouts', 'add_shopping', 'set_targets'];
const AGENT_ALL = [...ALL, 'see_plan', 'see_groceries'];

/* `wrap` lets a test run something just before a given link record is
   written (a race on demand), or make the next read of the member's link set
   come back empty (two link taps at once). */
function setup() {
  const mock = createRedisMock();
  let clock = NOW;
  const pushes: any[] = [];
  let armed: null | { id: string; f: () => Promise<any> } = null;
  let fired = false;
  let missLinks = false;
  const redis = async (...cmd: any[]) => {
    const op = String(cmd[0]).toUpperCase();
    if (armed && (op === 'SET' || op === 'EVAL') && cmd.includes(KEYS.link(armed.id))) {
      const f = armed.f; armed = null; fired = true; await f();
    }
    if (missLinks && op === 'SMEMBERS' && cmd[1] === KEYS.memberLinks(H)) { missLinks = false; return []; }
    return mock.redis(...cmd);
  };
  const elite = createElite({
    redis, now: () => clock, env: { ADMIN_TOKEN: ADMIN, ANTHROPIC_API_KEY: 'test-key' },
    callModel: async () => ({ text: 'ok' }), log: { error() {} },
    sendPush: async (sub: any, payload: string) => { pushes.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); return 'sent'; },
  });
  const sync = createSyncHandler({ redis: mock.redis, configured: true, onDelete: (h: string) => elite.endMember(h) });
  const subscribe = createSubscribeHandler({ redis: mock.redis, configured: true });
  const act = (action: string, body: any = {}, ctx: any = { ip: '203.0.113.5' }) => elite.handle({ action, ...body }, ctx);
  const push = (code: string, baseRev: number, data: any) => call(sync, { method: 'POST', body: { code, baseRev, data } });
  const blobOf = () => JSON.parse(mock.kv.get(`mf:sync:${H}:data`) || 'null');
  const revOf = () => Number(mock.kv.get(`mf:sync:${H}:rev`) || 0);
  const subscribeDevice = (n: number) => call(subscribe, { method: 'POST', body: { sub: { endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`, keys: { p256dh: 'made-up', auth: 'made-up' } }, meals: [], nudge: true, tzOffsetMin: 0, syncCode: MEMBER } });
  return {
    mock, act, push, blobOf, revOf, pushes, subscribeDevice,
    tick: (ms: number) => { clock += ms; },
    beforeLinkWrite: (id: string, f: () => Promise<any>) => { armed = { id, f }; fired = false; },
    fired: () => fired,
    missNextLinkRead: () => { missLinks = true; },
  };
}
type T = ReturnType<typeof setup>;

const memberBlob = () => ({
  settings: { unit: 'lb', goals: { protein: '150', carbs: '200', fat: '60' }, goalsAt: '2026-11-01T00:00:00.000Z' },
  foods: [], recipes: [], water: [], routines: [], plan: [], pantry: [], weights: [],
  log: [{ id: 'l1', date: TODAY, servings: 1, protein: 40, carbs: 50, fat: 10, name: 'Chicken and rice' }],
  groceries: [{ id: 'g0', name: 'Salmon', category: 'Protein', qty: 1, checked: false, source: 'manual' }],
  workouts: [{ id: 'w0', date: '2026-12-05', title: 'Legs', routineId: null, exercises: [] }],
  assignments: [],
});
async function eliteMember(t: T) {
  expect((await t.push(MEMBER, 0, memberBlob())).status).toBe(200);
  const minted = await t.act('admin.mintCodes', { token: ADMIN, count: 1 });
  expect((await t.act('member.redeem', { code: MEMBER, eliteCode: minted.body.codes[0] })).status).toBe(200);
}
async function trainerFor(t: T, name: string, scopes = ALL, ip = '203.0.113.5') {
  const tr = await t.act('trainer.create', { name }, { ip });
  expect(tr.status).toBe(200);
  const link = await t.act('member.link', { code: MEMBER, trainerCode: tr.body.trainer.code, scopes, memberName: 'Sam' });
  expect(link.status).toBe(200);
  return { key: tr.body.key, id: tr.body.trainer.id, code: tr.body.trainer.code, clientId: link.body.link.linkId };
}
async function agentFor(t: T, scopes: string[], name = 'Claude Desktop') {
  const r = await t.act('member.createAgent', { code: MEMBER, name, scopes });
  expect(r.status).toBe(200);
  return { key: r.body.key, linkId: r.body.agent.linkId };
}
const workout = (title = 'Push day') => ({ date: TODAY, title, exercises: [{ name: 'Bench press', sets: [{ weight: 135, reps: 8 }] }] });
const WRITES: [string, any][] = [
  ['logWorkout', { workout: workout() }],
  ['editWorkout', { workoutId: 'w0', workout: workout() }],
  ['removeWorkout', { workoutId: 'w0' }],
  ['addShopping', { items: [{ name: 'Rice' }] }],
  ['removeShopping', { itemId: 'g0' }],
  ['assign', { kind: 'note', data: { text: 'Protein first' } }],
  ['removeAssignment', { assignmentId: 'a1' }],
];

/* ============ 1. a removed link stays removed, and an orphan grants nothing ============ */
describe('review 1: a trainer link that was removed cannot come back', () => {
  it('re-saving what is shared while the link is being removed does not resurrect it', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana', ['see_food']);
    // on another device the member removes Dana just as this one saves wider permissions
    t.beforeLinkWrite(d.clientId, () => t.act('member.unlink', { code: MEMBER, linkId: d.clientId }));
    const r = await t.act('member.link', { code: MEMBER, trainerCode: d.code, scopes: ALL, memberName: 'Sam' });
    expect(t.fired()).toBe(true); // control: the removal really landed between the read and the write
    expect(r.status).toBe(409);
    expect(t.mock.kv.has(KEYS.link(d.clientId))).toBe(false);
    expect((await t.act('trainer.client', { key: d.key, clientId: d.clientId, today: TODAY })).status).toBe(404);
    expect((await t.act('member.status', { code: MEMBER })).body.links).toHaveLength(0);
  });

  it('the same for two link taps at once, where the second updates the first’s link', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana', ['see_food']);
    t.missNextLinkRead(); // this tap read the links before the other tap's link was listed
    t.beforeLinkWrite(d.clientId, () => t.act('trainer.unlink', { key: d.key, clientId: d.clientId }));
    const r = await t.act('member.link', { code: MEMBER, trainerCode: d.code, scopes: ALL, memberName: 'Sam' });
    expect(t.fired()).toBe(true);
    expect(r.status).toBe(409);
    expect(t.mock.kv.has(KEYS.link(d.clientId))).toBe(false);
    expect((await t.act('trainer.client', { key: d.key, clientId: d.clientId, today: TODAY })).status).toBe(404);
  });

  it('control: without a removal, re-saving updates the permissions as before', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana', ['see_food']);
    const r = await t.act('member.link', { code: MEMBER, trainerCode: d.code, scopes: ALL, memberName: 'Sam' });
    expect(r.body.updated).toBe(true);
    expect((await t.act('member.status', { code: MEMBER })).body.links[0].scopes).toEqual(ALL);
  });

  it('a trainer link record outside the member’s set grants nothing, on every action', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    expect((await t.act('trainer.client', { key: d.key, clientId: d.clientId, today: TODAY })).status).toBe(200); // control
    // what the race used to leave: the record, outside both sets
    t.mock.sets.get(KEYS.memberLinks(H))!.delete(d.clientId);
    t.mock.sets.get(KEYS.trainerLinks(d.id))!.delete(d.clientId);
    // and one planted from nothing
    const planted = 'l' + 'a'.repeat(24);
    t.mock.kv.set(KEYS.link(planted), JSON.stringify({ id: planted, memberKey: H, trainerId: d.id, scopes: ALL, memberName: 'Sam', created: '2026-12-01T00:00:00.000Z' }));
    const before = JSON.stringify(t.blobOf());
    for (const clientId of [d.clientId, planted]) {
      for (const [name, extra] of [['client', {}], ...WRITES, ['unlink', {}]] as [string, any][]) {
        const r = await t.act(`trainer.${name}`, { key: d.key, clientId, today: TODAY, ...extra });
        expect([401, 404], `trainer.${name} on ${clientId === planted ? 'planted' : 'orphaned'} record`).toContain(r.status);
      }
    }
    expect(JSON.stringify(t.blobOf())).toBe(before);
  });

  it('an assistant link record outside the member’s set grants nothing, on every action', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await agentFor(t, AGENT_ALL);
    expect((await t.act('agent.summary', { key: a.key, today: TODAY })).status).toBe(200); // control
    t.mock.sets.get(KEYS.memberAgents(H))!.delete(a.linkId);
    const before = JSON.stringify(t.blobOf());
    for (const [name, extra] of [['summary', {}], ...WRITES] as [string, any][]) {
      const r = await t.act(`agent.${name}`, { key: a.key, today: TODAY, ...extra });
      expect([401, 404], `agent.${name}`).toContain(r.status);
    }
    expect(JSON.stringify(t.blobOf())).toBe(before);
  });
});

/* ============ 2. the assignment cap counts linked trainers and assistants only ============ */
describe('review 2: an unlinked trainer’s assignments do not fill the cap', () => {
  const notesFrom = (id: string, n: number, at = '2026-12-01T00:00:00.000Z') =>
    Array.from({ length: n }, (_, i) => ({ id: `a${id}${i}`, kind: 'note', data: { text: `note ${i}` }, by: { trainerId: id, name: 'Coach A' }, at }));

  it('300 notes from a trainer who is then unlinked do not block the next trainer, and are dropped', async () => {
    const t = setup();
    await eliteMember(t);
    const a = await trainerFor(t, 'Coach A');
    const b0 = t.blobOf();
    b0.assignments = notesFrom(a.id, LIMITS.assignments);
    expect((await t.push(MEMBER, t.revOf(), b0)).status).toBe(200);
    const b = await trainerFor(t, 'Coach B');
    const note = { key: b.key, clientId: b.clientId, kind: 'note', data: { text: 'from B' } };
    // control: while A is linked his 300 count, so the cap holds
    expect((await t.act('trainer.assign', note)).status).toBe(409);
    expect((await t.act('member.unlink', { code: MEMBER, linkId: a.clientId })).status).toBe(200);
    expect((await t.act('trainer.assign', note)).status).toBe(200);
    const left = t.blobOf().assignments;
    expect(left.filter((x: any) => x.by.trainerId === a.id)).toHaveLength(0);
    expect(left.filter((x: any) => x.by.trainerId === b.id)).toHaveLength(1);
  });

  it('a record newer than the write’s own read is kept, whoever made it (a link made meanwhile)', async () => {
    const t = setup();
    await eliteMember(t);
    const b0 = t.blobOf();
    b0.assignments = [...notesFrom('t_gone', 2), ...notesFrom('t_new', 1, new Date(NOW + 60_000).toISOString())];
    expect((await t.push(MEMBER, t.revOf(), b0)).status).toBe(200);
    const b = await trainerFor(t, 'Coach B');
    expect((await t.act('trainer.assign', { key: b.key, clientId: b.clientId, kind: 'goal', data: { text: 'Ten pull-ups' } })).status).toBe(200);
    const ids = t.blobOf().assignments.map((x: any) => x.by.trainerId);
    expect(ids).not.toContain('t_gone');
    expect(ids).toContain('t_new');
  });
});

/* ============ 3. the per-address signup limit groups an IPv6 /64 ============ */
describe('review 3: new trainer accounts per address, with IPv6 counted per /64', () => {
  it('a sixth account from the same /64 is refused, however the address is written', async () => {
    const t = setup();
    for (let i = 1; i <= LIMITS.trainerAccountsPerDayPerIp; i++) {
      expect((await t.act('trainer.create', { name: `T${i}` }, { ip: `2001:db8:abcd:12::${i}` })).status).toBe(200);
    }
    expect((await t.act('trainer.create', { name: 'T6' }, { ip: '2001:0DB8:ABCD:0012:0000:0000:0000:0099' })).status).toBe(429);
    // control: the next /64 is somewhere else
    expect((await t.act('trainer.create', { name: 'T7' }, { ip: '2001:db8:abcd:13::1' })).status).toBe(200);
  });

  it('the bucket for each way an address can be written', () => {
    expect(addressBucket('2001:db8:abcd:12::1')).toBe('2001:db8:abcd:12::/64');
    expect(addressBucket('2001:0DB8:ABCD:0012:ffff:0:0:9')).toBe('2001:db8:abcd:12::/64');
    expect(addressBucket('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(addressBucket('::1')).toBe('0:0:0:0::/64');
    expect(addressBucket('2001:db8::ffff:192.0.2.1')).toBe('2001:db8:0:0::/64');
    expect(addressBucket('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(addressBucket(' 203.0.113.9 ')).toBe('203.0.113.9');
    // not an address: counted exactly as written, never merged into a shared bucket
    for (const junk of ['unknown', '1::2::3', '2001:db8:zz::1', '1:2:3:4:5:6:7:8:9']) expect(addressBucket(junk)).toBe(junk);
  });

  it('IPv4 stays per full address, and an IPv4-mapped IPv6 address is that IPv4 address', async () => {
    const t = setup();
    for (let i = 1; i <= LIMITS.trainerAccountsPerDayPerIp; i++) {
      expect((await t.act('trainer.create', { name: `V${i}` }, { ip: '198.51.100.7' })).status).toBe(200);
    }
    expect((await t.act('trainer.create', { name: 'V6' }, { ip: '::ffff:198.51.100.7' })).status).toBe(429);
    expect((await t.act('trainer.create', { name: 'V7' }, { ip: '198.51.100.8' })).status).toBe(200);
  });
});

/* ============ 4. no typed name on the lock screen ============ */
describe('review 4: the push says "Your trainer" or "Your AI assistant", never a typed name', () => {
  it('a trainer’s and an assistant’s pushes carry the kind of sender and change only', async () => {
    const t = setup();
    await eliteMember(t);
    await t.subscribeDevice(1);
    const d = await trainerFor(t, 'Dana Q. Private');
    expect((await t.act('trainer.assign', { key: d.key, clientId: d.clientId, kind: 'note', data: { text: 'x' } })).status).toBe(200);
    t.mock.kv.delete(KEYS.pushGate(H)); // the mock does not expire keys: this is the 10 minutes passing
    const a = await agentFor(t, ['log_workouts'], 'Sam’s Claude');
    expect((await t.act('agent.logWorkout', { key: a.key, workout: workout() })).status).toBe(200);
    expect(t.pushes.map((p) => p.payload.body)).toEqual([`Your trainer ${PUSH_TEXT.note}`, `Your AI assistant ${PUSH_TEXT.logWorkout}`]);
    const all = JSON.stringify(t.pushes);
    for (const typed of ['Dana', 'Private', 'Claude', 'Sam']) expect(all).not.toContain(typed);
  });
});

/* ============ 5. shopping items per link per day, counted per item ============ */
describe('review 5: at most 60 shopping items a day per link, counted per item', () => {
  const items = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ name: `${p}${i}` }));
  const added = (t: T, p: string) => t.blobOf().groceries.filter((g: any) => String(g.name).startsWith(p)).length;

  it('refuses a call that would pass 60, adds nothing from it, and spends no change on it', async () => {
    const t = setup();
    await eliteMember(t);
    const d = await trainerFor(t, 'Coach Dana');
    const add = (list: any[]) => t.act('trainer.addShopping', { key: d.key, clientId: d.clientId, items: list });
    expect((await add(items(30, 'a'))).status).toBe(200);
    expect((await add(items(25, 'b'))).status).toBe(200); // 55 today, in two calls
    const over = await add(items(10, 'c'));
    expect(over.status).toBe(429);
    expect(over.body.error).toMatch(/5 more today/);
    expect(added(t, 'c')).toBe(0);
    expect((await add(items(5, 'd'))).status).toBe(200); // exactly 60
    expect((await add(items(1, 'e'))).status).toBe(429);
    expect(Number(t.mock.kv.get(KEYS.quota('twrite', d.clientId, TODAY)))).toBe(3); // the refused calls spent nothing
    // control: another link has its own 60, and the next day starts again
    const a = await agentFor(t, ['add_shopping']);
    expect((await t.act('agent.addShopping', { key: a.key, items: items(30, 'f') })).status).toBe(200);
    t.tick(24 * 3600 * 1000);
    expect((await add(items(1, 'g'))).status).toBe(200);
  });
});

/* ============ 6. a current app's push does not read the stored copy ============ */
describe('review 6: the carry-over read happens only for an old app’s push', () => {
  it('the server’s list of keys a current app sends is the app’s own list', () => {
    expect([...PUSH_KEYS].sort()).toEqual(['settings', ...SYNC_STORES].sort());
  });

  it('a push carrying every key makes no read of the stored copy', async () => {
    const t = setup();
    expect((await t.push(MEMBER, 0, memberBlob())).status).toBe(200);
    t.mock.calls.length = 0;
    expect((await t.push(MEMBER, 1, { ...memberBlob(), log: [] })).status).toBe(200);
    expect(t.mock.calls.filter((c) => c[0] === 'GET' && c[1] === `mf:sync:${H}:data`)).toHaveLength(0);
    expect(t.blobOf().log).toEqual([]);
  });

  it('control: an old app’s push (no assignments) still reads and keeps what a trainer added', async () => {
    const t = setup();
    const withNote = { ...memberBlob(), assignments: [{ id: 'a1', kind: 'note', data: { text: 'hi' }, by: { trainerId: 't1', name: 'Coach' }, at: '2026-12-01T00:00:00.000Z' }] };
    expect((await t.push(MEMBER, 0, withNote)).status).toBe(200);
    const old: any = memberBlob(); delete old.assignments;
    t.mock.calls.length = 0;
    expect((await t.push(MEMBER, 1, old)).status).toBe(200);
    expect(t.mock.calls.filter((c) => c[0] === 'GET' && c[1] === `mf:sync:${H}:data`)).toHaveLength(1);
    expect(t.blobOf().assignments).toHaveLength(1);
  });
});

/* A made-up member and the REAL server: api/_elite-core.js and api/sync.js
   over the in-memory Redis the app's own server tests use. Nothing here is a
   stub of the server's answer — what the tools read is what agent.summary
   actually returns for this data. All names and numbers are invented. */
import http from 'node:http';
import { engine } from '../lib/app.js';
import { createRedisMock, call } from '../../test/redis-mock.ts';
import { createElite } from '../../api/_elite-core.js';
import { createSyncHandler } from '../../api/sync.js';

export const CODE = 'ABCD-EFGH-JKMN-PQRS'; // the member's sync code: never given to the assistant
export const ADMIN = 'made-up-admin-token';

/** 28 days of food on 20 of them, weigh-ins across 26 days, a plan, a list, workouts. */
export function makePayload(today) {
  const d = (n) => engine.addDays(today, -n);
  const log = [];
  for (let i = 0; i < 28; i++) {
    if (i % 7 === 3 || i % 7 === 5) continue; // 8 unlogged days
    log.push({ id: `l${i}`, date: d(i), meal: 'lunch', name: 'Chicken thighs', servings: 2, protein: 26, carbs: 0, fat: 10, category: 'Protein' });
    log.push({ id: `r${i}`, date: d(i), meal: 'dinner', name: 'Jasmine rice', servings: 1.5, protein: 4, carbs: 45, fat: 0.5, category: 'Grains' });
  }
  return {
    settings: {
      unit: 'lb', goals: { protein: '160', carbs: '220', fat: '60' }, goalsAt: engine.addDays(today, -40) + 'T00:00:00.000Z',
      /* the ids the app writes today; legacy m1/m2 schedules are migrated on load (App.jsx) */
      meals: [{ id: 'breakfast', label: 'Breakfast', time: '07:30', kind: 'breakfast' }, { id: 'lunch', label: 'Lunch', time: '12:30', kind: 'lunch' }, { id: 'dinner', label: 'Dinner', time: '18:30', kind: 'dinner' }],
    },
    foods: [], recipes: [], water: [], routines: [], assignments: [],
    log,
    weights: [0, 5, 10, 15, 20, 26].map((n, i) => ({ id: `w${n}`, date: d(n), weight: 190 - i * 0.4 })),
    workouts: [
      { id: 'k1', date: d(2), title: 'Upper', routineId: null, exercises: [{ id: 'e1', name: 'Bench press', rest: 90, sets: [{ id: 's1', weight: '185', reps: '5', done: true }, { id: 's2', weight: '175', reps: '8', done: true }] }] },
      { id: 'k2', date: d(6), title: 'Lower', routineId: null, exercises: [{ id: 'e2', name: 'Squat', rest: 120, sets: [{ id: 's3', weight: '225', reps: '5', done: true }] }] },
    ],
    plan: [
      { id: 'p1', date: today, meal: 'lunch', name: 'Turkey chili', servings: 1, protein: 35, carbs: 30, fat: 9, unitLabel: null, category: 'Protein' },
      { id: 'p2', date: engine.addDays(today, 1), meal: 'dinner', name: 'Salmon and potatoes', servings: 1, protein: 38, carbs: 40, fat: 18, unitLabel: null, category: 'Protein' },
    ],
    groceries: [
      { id: 'g1', name: 'Eggs', category: 'Dairy & Eggs', qty: 12, protein: 6, carbs: 0, fat: 5, checked: false, source: 'manual' },
      { id: 'g2', name: 'Spinach', category: 'Produce', qty: 1, protein: 3, carbs: 4, fat: 0, checked: true, source: 'manual' },
    ],
    pantry: [{ id: 'pa1', name: 'Rolled oats', category: 'Grains', qty: 1, protein: 5, carbs: 27, fat: 3 }],
  };
}

/** The real server for one Elite member with synced data. */
/* Assistants are open to every member by default (Ethan, 12 Dec 2026);
   pass env: { ASSISTANTS_NEED_ELITE: 'true' } for the Elite-only setting. */
export async function makeServer(today, { payload = makePayload(today), env = {} } = {}) {
  const mock = createRedisMock();
  const elite = createElite({ redis: mock.redis, env: { ADMIN_TOKEN: ADMIN, ...env }, sendPush: async () => 'sent', log: { error() {} } });
  const sync = createSyncHandler({ redis: mock.redis, configured: true, onDelete: (h) => elite.endMember(h) });
  const act = (action, body = {}) => elite.handle({ action, ...body }, { ip: '192.0.2.1' });
  if (payload) {
    const pushed = await call(sync, { method: 'POST', body: { code: CODE, baseRev: 0, data: payload } });
    if (pushed.status !== 200) throw new Error(`fixture: push failed ${pushed.status}`);
  }
  const minted = await act('admin.mintCodes', { token: ADMIN, count: 1 });
  // with nothing synced, as the app does on a device without sync: newSync (its code is new)
  const redeemed = await act('member.redeem', { code: CODE, eliteCode: minted.body.codes[0], ...(payload ? {} : { newSync: true }) });
  if (redeemed.status !== 200) throw new Error('fixture: redeem failed');
  return {
    mock, elite, act, eliteCode: minted.body.codes[0],
    /** The member connects an assistant in the app. */
    async connect(scopes, name = 'Claude Desktop') {
      const r = await act('member.createAgent', { code: CODE, name, scopes });
      if (r.status !== 200) throw new Error(`fixture: createAgent ${r.status} ${r.body.error}`);
      return { key: r.body.key, linkId: r.body.agent.linkId };
    },
    blob: () => JSON.parse(mock.kv.get([...mock.kv.keys()].find((k) => k.endsWith(':data'))) || 'null'),
    /** fetch() as the MCP client calls it, answered in-process by the real dispatcher. */
    fetchImpl: async (url, opts) => {
      const u = new URL(url);
      if (u.pathname !== '/api/elite' || opts.method !== 'POST') return { ok: false, status: 405, json: async () => ({}) };
      const out = await elite.handle(JSON.parse(opts.body), { ip: '192.0.2.1' });
      return { ok: out.status >= 200 && out.status < 300, status: out.status, json: async () => out.body };
    },
  };
}

/** The same dispatcher behind a real HTTP port, for the stdio end-to-end test. */
export function listen(server) {
  const requests = [];
  const h = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch {}
    requests.push({ method: req.method, path: req.url, action: body.action, hasKey: typeof body.key === 'string' });
    const out = req.method === 'POST' && req.url === '/api/elite' ? await server.elite.handle(body, { ip: '192.0.2.1' }) : { status: 405, body: {} };
    res.writeHead(out.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out.body));
  });
  return new Promise((resolve) => h.listen(0, '127.0.0.1', () => resolve({ http: h, requests, url: `http://127.0.0.1:${h.address().port}` })));
}

export { call };

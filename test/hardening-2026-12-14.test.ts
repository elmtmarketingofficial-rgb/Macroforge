/* The 14 Dec 2026 hardening: every new limit and check, each shown to allow
   under the limit, refuse over it, and leave the normal path alone. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRedisMock, call } from './redis-mock';
// @ts-ignore — plain JS modules
import { createSyncHandler, NEW_CODES_PER_ADDRESS_PER_DAY } from '../api/sync.js';
// @ts-ignore
import { createReportHandler, MAX_REPORTS } from '../api/report.js';
// @ts-ignore
import { createFeedbackHandler, FEEDBACK_PER_ADDRESS_PER_DAY, FEEDBACK_PER_DAY, FEEDBACK_KEPT } from '../api/feedback.js';
// @ts-ignore
import { record, MAX_SOURCE_FIELDS } from '../api/track.js';
// @ts-ignore
import { createSubscribeHandler, pushEndpointOk } from '../api/push/subscribe.js';
// @ts-ignore
import { keyOk } from '../api/push/tick.js';
// @ts-ignore
import { createSignupHandler, SIGNUPS_PER_ADDRESS_PER_HOUR, SIGNUPS_PER_DAY, UNSUBS_PER_ADDRESS_PER_HOUR } from '../api/signup.js';
// @ts-ignore
import { createBroadcastHandler } from '../api/broadcast.js';
// @ts-ignore
import { checkQuota, addressBucket, GLOBAL_DAILY_SCANS, BUSY_MESSAGE } from '../api/photo.js';
// @ts-ignore
import { createElite } from '../api/_elite-core.js';
// @ts-ignore
import { adminGate, addressLimitKey, globalLimitKey } from '../api/_limit.js';
// @ts-ignore
import { pipeline } from '../api/_store.js';
// @ts-ignore
import { unsubToken } from '../api/_unsub.js';

const ADMIN = 'a-long-admin-token-for-tests-only';
const ENV = { ADMIN_TOKEN: ADMIN };
const CODE = 'WXYZ-2345-6789-ABCD';
const payload = () => ({ settings: { unit: 'kg' }, log: [] });
const from = (ip: string, extra: any = {}) => ({ headers: { 'x-forwarded-for': ip, ...(extra.headers || {}) }, ...extra, });
const codeN = (n: number) => `WXYZ-2345-6789-${String(2000 + n).replace(/[01]/g, '2').slice(-4).replace(/[^2-9]/g, '3')}`;

describe('1. new sync codes: 20 a day per address bucket', () => {
  const codes = (n: number) => Array.from({ length: n }, (_, i) => {
    const A = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
    return `${A[i % 30]}${A[(i * 7 + 3) % 30]}${A[(i * 11 + 5) % 30]}${A[(i * 13 + 1) % 30]}-2345-6789-ABCD`.replace(/^(.{4})/, (m) => m);
  });
  it('allows 20, refuses the 21st with a 429, and another address is unaffected', async () => {
    const m = createRedisMock();
    const h = createSyncHandler({ redis: m.redis, configured: true, env: ENV });
    const cs = [...new Set(codes(60))].slice(0, 25);
    expect(cs.length).toBe(25);
    for (let i = 0; i < NEW_CODES_PER_ADDRESS_PER_DAY; i++) {
      expect((await call(h, { method: 'POST', ...from('203.0.113.9'), body: { code: cs[i], baseRev: 0, data: payload() } })).status).toBe(200);
    }
    const over = await call(h, { method: 'POST', ...from('203.0.113.9'), body: { code: cs[20], baseRev: 0, data: payload() } });
    expect(over.status).toBe(429);
    expect(over.body.error).toMatch(/Too many new sync codes/);
    expect(m.kv.has(`mf:sync:${cs[20]}:rev`)).toBe(false);
    expect((await call(h, { method: 'POST', ...from('203.0.113.10'), body: { code: cs[20], baseRev: 0, data: payload() } })).status).toBe(200);
  });
  it('an existing code keeps syncing past the limit (base above 0 is never counted)', async () => {
    const m = createRedisMock();
    const h = createSyncHandler({ redis: m.redis, configured: true, env: ENV });
    const ip = '198.51.100.7';
    expect((await call(h, { method: 'POST', ...from(ip), body: { code: CODE, baseRev: 0, data: payload() } })).body.rev).toBe(1);
    for (let i = 0; i < 40; i++) {
      const r = await call(h, { method: 'POST', ...from(ip), body: { code: CODE, baseRev: i + 1, data: { ...payload(), n: i } } });
      expect(r.status).toBe(200);
    }
  });
  it('an IPv6 address is counted by its /64', async () => {
    const m = createRedisMock();
    const h = createSyncHandler({ redis: m.redis, configured: true, env: ENV });
    const cs = [...new Set(codes(60))].slice(0, 22);
    for (let i = 0; i < 20; i++) await call(h, { method: 'POST', ...from(`2001:db8:1:2:${i}::1`), body: { code: cs[i], baseRev: 0, data: payload() } });
    expect((await call(h, { method: 'POST', ...from('2001:db8:1:2:ffff::9'), body: { code: cs[20], baseRev: 0, data: payload() } })).status).toBe(429);
    expect((await call(h, { method: 'POST', ...from('2001:db8:1:3::9'), body: { code: cs[20], baseRev: 0, data: payload() } })).status).toBe(200);
  });
});

describe('2a. reports: at most 5,000 barcodes', () => {
  it('stores under the cap, updates an existing one at the cap, refuses a new one over it', async () => {
    const m = createRedisMock();
    const h = createReportHandler({ redis: m.redis, configured: true });
    expect((await call(h, { method: 'POST', body: { code: '123', name: 'Oats' } })).body).toEqual({ stored: true });
    const hash = m.hashes.get('mf:reports')!;
    for (let i = 0; i < MAX_REPORTS - 1; i++) hash.set(`9${i}`, '{}');
    expect(hash.size).toBe(MAX_REPORTS);
    expect((await call(h, { method: 'POST', body: { code: '123', name: 'Oats 2' } })).status).toBe(200);
    const over = await call(h, { method: 'POST', body: { code: '555555', name: 'New' } });
    expect(over.status).toBe(429);
    expect(hash.has('555555')).toBe(false);
    expect(hash.size).toBe(MAX_REPORTS);
  });
});

describe('2b. feedback: 10 a day per address bucket, 300 a day in all, 1,000 kept', () => {
  const msg = { message: 'The scanner missed my oats', email: 'a@b.co' };
  it('allows 10, refuses the 11th, another address still works, and the list keeps 1,000', async () => {
    const m = createRedisMock();
    const h = createFeedbackHandler({ redis: m.redis, configured: true });
    for (let i = 0; i < FEEDBACK_PER_ADDRESS_PER_DAY; i++) expect((await call(h, { method: 'POST', ...from('203.0.113.20'), body: msg })).status).toBe(200);
    const over = await call(h, { method: 'POST', ...from('203.0.113.20'), body: msg });
    expect(over.status).toBe(429);
    expect(m.lists.get('mf:feedback')!.length).toBe(10);
    expect((await call(h, { method: 'POST', ...from('203.0.113.21'), body: msg })).status).toBe(200);
    for (let i = 0; i < FEEDBACK_KEPT; i++) m.lists.get('mf:feedback')!.push(String(i));
    await call(h, { method: 'POST', ...from('203.0.113.22'), body: msg });
    expect(m.lists.get('mf:feedback')!.length).toBe(FEEDBACK_KEPT);
  });
  it('refuses everyone once the day has 300', async () => {
    const m = createRedisMock();
    const h = createFeedbackHandler({ redis: m.redis, configured: true });
    m.kv.set(globalLimitKey('feedback'), String(FEEDBACK_PER_DAY));
    expect((await call(h, { method: 'POST', ...from('203.0.113.30'), body: msg })).status).toBe(429);
  });
  it('still rejects a short message with 400 and answers 202 with no store', async () => {
    const m = createRedisMock();
    expect((await call(createFeedbackHandler({ redis: m.redis, configured: true }), { method: 'POST', body: { message: 'hi' } })).status).toBe(400);
    expect((await call(createFeedbackHandler({ redis: m.redis, configured: false }), { method: 'POST', body: msg })).status).toBe(202);
  });
});

describe('2c + 11. track: one pipeline call, same keys and values, source cap', () => {
  const store = (m: any) => {
    const batches: any[][] = [];
    return { batches, store: { configured: true, redis: m.redis, pipeline: async (c: any[][]) => { batches.push(c); return m.pipeline(c); } } };
  };
  it('a page view is one call and writes the same keys and values as before', async () => {
    const m = createRedisMock();
    const s = store(m);
    const day = new Date().toISOString().slice(0, 10);
    await record({ event: 'join_view', source: 'Instagram!', req: { headers: {} }, did: 'abc123', store: s.store });
    expect(s.batches.length).toBe(1);
    expect(m.calls.filter((c) => c[0] !== 'HLEN').map((c) => c.join(' '))).toEqual([
      `HINCRBY mf:an:d:${day} join_view 1`, `HINCRBY mf:an:s:${day} instagram|join_view 1`,
      `EXPIRE mf:an:d:${day} 7776000`, `EXPIRE mf:an:s:${day} 7776000`,
      expect.stringMatching(new RegExp(`^PFADD mf:an:u:${day} [0-9a-f]{16}$`)), `EXPIRE mf:an:u:${day} 7776000`,
    ]);
    expect(m.hashes.get(`mf:an:d:${day}`)!.get('join_view')).toBe('1');
    expect(m.hashes.get(`mf:an:s:${day}`)!.get('instagram|join_view')).toBe('1');
  });
  it('an event that is not counted for visitors has no visitor commands; an unknown event or no store does nothing', async () => {
    const m = createRedisMock(); const s = store(m);
    await record({ event: 'signup', source: 'x', req: { headers: {} }, store: s.store });
    expect(m.calls.some((c) => c[0] === 'PFADD')).toBe(false);
    await record({ event: 'nope', source: 'x', req: { headers: {} }, store: s.store });
    await record({ event: 'signup', source: 'x', req: { headers: {} }, store: { ...s.store, configured: false } });
    expect(s.batches.length).toBe(1);
  });
  it('past the cap a new source is counted as "other", an existing one is not touched', async () => {
    const m = createRedisMock(); const s = store(m);
    const day = new Date().toISOString().slice(0, 10);
    const h = new Map<string, string>(); m.hashes.set(`mf:an:s:${day}`, h);
    for (let i = 0; i < MAX_SOURCE_FIELDS; i++) h.set(`src${i}|join_view`, '1');
    await record({ event: 'join_view', source: 'src1', req: { headers: {} }, did: 'a', store: s.store });
    expect(h.get('src1|join_view')).toBe('2');
    expect(s.batches.length).toBe(1);
    await record({ event: 'join_view', source: 'spam-new', req: { headers: {} }, did: 'a', store: s.store });
    expect(h.has('spam-new|join_view')).toBe(false);
    expect(h.get('other|join_view')).toBe('1');
  });
  it('pipeline() makes one request to /pipeline and throws on a failed command', async () => {
    const seen: any[] = [];
    const orig = globalThis.fetch;
    // the no-network guard allows localhost only
    (globalThis as any).fetch = async (u: string, init: any) => { seen.push([u, JSON.parse(init.body)]); return { json: async () => (seen.length === 1 ? [{ result: 1 }, { result: 'OK' }] : [{ result: 1 }, { error: 'boom' }]) }; };
    try {
      expect(await pipeline([['INCR', 'a'], ['SET', 'b', '1']])).toEqual([1, 'OK']);
      expect(seen[0][0]).toMatch(/\/pipeline$/);
      await expect(pipeline([['INCR', 'a'], ['SET', 'b']])).rejects.toThrow('boom');
    } finally { (globalThis as any).fetch = orig; }
  });
});

describe('3. push subscriptions: real push services only, 4 KB', () => {
  const ok = ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/Qx', 'https://db5p.notify.windows.com/?token=abc', 'https://wns2-par02p.notify.windows.com/w/?token=1'];
  const bad = ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://evil.example.com/x', 'https://googleapis.com.evil.io/x', 'https://evilgoogleapis.com/x', 'https://user:pw@fcm.googleapis.com/x', 'ftp://fcm.googleapis.com/x', 'not a url', '', 42, null, 'https://localhost/x', 'https://127.0.0.1/x'];
  it('accepts the four services and refuses anything else', () => {
    for (const e of ok) expect(pushEndpointOk(e), e).toBe(true);
    for (const e of bad) expect(pushEndpointOk(e as any), String(e)).toBe(false);
    expect(pushEndpointOk('https://fcm.googleapis.com:443/x')).toBe(true); // 443 is the default port
  });
  it('the handler answers 400 for a bad endpoint or a body over 4 KB, 200 for a good one, and leaves DELETE alone', async () => {
    const m = createRedisMock();
    const h = createSubscribeHandler({ redis: m.redis, configured: true });
    const keys = { p256dh: 'k', auth: 'a' };
    const post = (sub: any) => call(h, { method: 'POST', body: { sub, meals: [], tzOffsetMin: 0 } });
    expect((await post({ endpoint: ok[0], keys })).status).toBe(200);
    expect((await post({ endpoint: 'https://evil.example.com/x', keys })).status).toBe(400);
    expect((await post({ endpoint: ok[0], keys: { ...keys, pad: 'x'.repeat(4100) } })).status).toBe(400);
    expect(m.hashes.get('mf:subs')!.size).toBe(1);
    // an old stored subscription on any host can still be removed
    m.hashes.get('mf:subs')!.set('old', '{}');
    expect((await call(h, { method: 'DELETE', body: { endpoint: 'https://push.example.test/old' } })).status).toBe(200);
  });
});

describe('4 + 6. signup and unsubscribe limits', () => {
  const mk = () => {
    const m = createRedisMock();
    const h = createSignupHandler({ redis: m.redis, configured: true, env: ENV, recordFn: async () => {} });
    const sign = (ip: string, n: number) => call(h, { method: 'POST', ...from(ip), body: { email: `p${n}@example.com`, source: 'x' } });
    return { m, h, sign };
  };
  it('10 an hour per address bucket: the 11th is a 429 with the card\'s words, another address is fine', async () => {
    const { sign } = mk();
    for (let i = 0; i < SIGNUPS_PER_ADDRESS_PER_HOUR; i++) expect((await sign('203.0.113.40', i)).status).toBe(200);
    const over = await sign('203.0.113.40', 99);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe('Too many tries, please try again later');
    expect((await sign('203.0.113.41', 99)).status).toBe(200);
  });
  it('500 a day across everyone', async () => {
    const { m, sign } = mk();
    m.kv.set(globalLimitKey('signup'), String(SIGNUPS_PER_DAY - 1));
    expect((await sign('203.0.113.50', 1)).status).toBe(200);
    expect((await sign('203.0.113.51', 2)).status).toBe(429);
  });
  it('a bad email is still a 400 and a store-less call still 202 (nothing is counted)', async () => {
    const { m, h } = mk();
    expect((await call(h, { method: 'POST', body: { email: 'nope' } })).status).toBe(400);
    expect(m.keys('mf:lim:').length).toBe(0);
    const off = createSignupHandler({ redis: m.redis, configured: false, env: ENV });
    expect((await call(off, { method: 'POST', body: { email: 'a@b.co' } })).status).toBe(202);
  });
  it('unsubscribe: 30 an hour per address bucket, and the 31st never reads the list', async () => {
    const { m, h } = mk();
    const token = unsubToken('p1@example.com', ADMIN);
    await call(h, { method: 'POST', ...from('203.0.113.60'), body: { email: 'p1@example.com' } });
    const unsub = () => call(h, { method: 'POST', ...from('198.51.100.60'), query: { u: token } });
    for (let i = 0; i < UNSUBS_PER_ADDRESS_PER_HOUR; i++) expect((await unsub()).status).toBe(200);
    const before = m.calls.length;
    const over = await unsub();
    expect(over.status).toBe(429);
    expect(m.calls.slice(before).some((c) => /^HGETALL$/i.test(c[0]))).toBe(false);
    // the page that shows the button is a GET and is never limited
    expect((await call(h, { method: 'GET', ...from('198.51.100.60'), query: { u: token } })).status).toBe(200);
  });
});

describe('5. photo: /64 buckets and the 1,000 a day ceiling', () => {
  it('two IPv6 addresses in one /64 share a bucket; another /64 and IPv4 do not', () => {
    const b = (ip: string) => addressBucket({ headers: { 'x-forwarded-for': ip } }, '2026-12-14', 's');
    expect(b('2001:db8:1:2::1')).toBe(b('2001:db8:1:2:abcd::ffff'));
    expect(b('2001:db8:1:2::1')).not.toBe(b('2001:db8:1:3::1'));
    expect(b('203.0.113.5')).not.toBe(b('203.0.113.6'));
  });
  it('under the ceiling a scan is allowed; the 1,001st is "busy", and the per-person answer is unchanged', async () => {
    const m = createRedisMock();
    const now = new Date('2026-12-14T15:00:00Z');
    const req = { headers: { 'x-forwarded-for': '203.0.113.70' } };
    expect(await checkQuota(req, '', { redis: m.redis, configured: true, salt: 's', now })).toMatchObject({ ok: true, keyed: false });
    m.kv.set(globalLimitKey('photo', now.getTime()), String(GLOBAL_DAILY_SCANS));
    const busy = await checkQuota({ headers: { 'x-forwarded-for': '203.0.113.71' } }, '', { redis: m.redis, configured: true, salt: 's', now });
    expect(busy).toMatchObject({ ok: false, busy: true });
    expect(BUSY_MESSAGE).toBe('Photo scans are busy today, try again tomorrow');
    // a person over their own cap is still the old 429 (not busy), and is not counted against everyone
    const g = Number(m.kv.get(globalLimitKey('photo', now.getTime())));
    for (let i = 0; i < 3; i++) await checkQuota(req, '', { redis: m.redis, configured: true, salt: 's', now: new Date('2026-12-15T15:00:00Z') });
    const own = await checkQuota(req, '', { redis: m.redis, configured: true, salt: 's', now: new Date('2026-12-15T15:00:00Z') });
    expect(own).toMatchObject({ ok: false, cap: 3 });
    expect(own.busy).toBeUndefined();
    expect(Number(m.kv.get(globalLimitKey('photo', now.getTime())))).toBe(g);
  });
});

describe('7. admin token: 10 wrong an hour per address bucket, correct use never counts', () => {
  const req = (ip: string, token?: string, query?: any) => ({ headers: { 'x-forwarded-for': ip, ...(token ? { 'x-admin-token': token } : {}) }, query });
  it('refuses with 429 after 10 wrong tokens, even for the right one, and only for that address', async () => {
    const m = createRedisMock();
    const g = (r: any, extra: any = {}) => adminGate(r, { redis: m.redis, env: ENV, legacyQuery: true, ...extra });
    for (let i = 0; i < 10; i++) expect(await g(req('203.0.113.80', 'wrong' + i))).toBe('denied');
    expect(await g(req('203.0.113.80', 'wrong'))).toBe('limited');
    expect(await g(req('203.0.113.80', ADMIN))).toBe('limited');
    expect(await g(req('203.0.113.81', ADMIN))).toBe('ok');
    // the hour after, it is open again
    expect(await g(req('203.0.113.80', ADMIN), { now: Date.now() + 3700_000 })).toBe('ok');
  });
  it('the owner is never locked out by correct use, and a request with no token is not a guess; ?token= still works', async () => {
    const m = createRedisMock();
    const g = (r: any) => adminGate(r, { redis: m.redis, env: ENV, legacyQuery: true });
    for (let i = 0; i < 50; i++) expect(await g(req('203.0.113.82', ADMIN))).toBe('ok');
    for (let i = 0; i < 50; i++) expect(await g(req('203.0.113.82'))).toBe('denied');
    expect(await g(req('203.0.113.82', undefined, { token: ADMIN }))).toBe('ok');
    expect(await g(req('203.0.113.82', undefined, { token: 'nope' }))).toBe('denied');
    // no store: the plain check decides
    expect(await adminGate(req('203.0.113.82', ADMIN), { redis: undefined, configured: false, env: ENV })).toBe('ok');
  });
  it('the broadcast endpoint answers 401 then 429, and a correct token reads normally', async () => {
    const m = createRedisMock();
    const h = createBroadcastHandler({ redis: m.redis, configured: true, env: ENV });
    for (let i = 0; i < 10; i++) expect((await call(h, { method: 'GET', ...req('203.0.113.83', 'bad' + i) })).status).toBe(401);
    expect((await call(h, { method: 'GET', ...req('203.0.113.83', 'bad') })).status).toBe(429);
    expect((await call(h, { method: 'GET', ...req('203.0.113.84', ADMIN) })).status).toBe(200);
    expect((await call(h, { method: 'POST', ...req('203.0.113.85'), body: { token: ADMIN, subject: 's', body: 'b' } })).status).not.toBe(401);
  });
  it('the Elite admin actions share the same counter', async () => {
    const m = createRedisMock();
    const elite = createElite({ redis: m.redis, env: ENV, callModel: async () => ({ text: '' }), log: { error() {} } });
    const ip = '203.0.113.86';
    for (let i = 0; i < 10; i++) expect((await elite.handle({ action: 'admin.listCodes', token: 'bad' + i }, { ip })).status).toBe(401);
    expect((await elite.handle({ action: 'admin.listCodes', token: ADMIN }, { ip })).status).toBe(429);
    expect((await elite.handle({ action: 'admin.listCodes', token: ADMIN }, { ip: '203.0.113.87' })).status).toBe(200);
    // and a wrong token sent over HTTP from that address counts toward the same ten
    const m2 = createRedisMock();
    const e2 = createElite({ redis: m2.redis, env: ENV, callModel: async () => ({ text: '' }), log: { error() {} } });
    for (let i = 0; i < 6; i++) await e2.handle({ action: 'admin.listCodes', token: 'bad' }, { ip });
    for (let i = 0; i < 4; i++) await adminGate({ headers: { 'x-forwarded-for': ip, 'x-admin-token': 'bad' } }, { redis: m2.redis, env: ENV });
    expect((await e2.handle({ action: 'admin.listCodes', token: ADMIN }, { ip })).status).toBe(429);
  });
});

describe('8. the cron key is compared in constant time', () => {
  it('equal keys pass; different, shorter, longer, empty and repeated ones do not', () => {
    expect(keyOk('s3cret', 's3cret')).toBe(true);
    expect(keyOk('s3creT', 's3cret')).toBe(false);
    expect(keyOk('s3cre', 's3cret')).toBe(false);
    expect(keyOk('s3cret!', 's3cret')).toBe(false);
    expect(keyOk('', 's3cret')).toBe(false);
    expect(keyOk(undefined, 's3cret')).toBe(false);
    expect(keyOk(['s3cret', 'x'], 's3cret')).toBe(true); // ?key=a&key=b: the first, as before
  });
});

describe('9 + 10. vercel.json headers', () => {
  const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const blocks: any[] = cfg.headers;
  const headersFor = (path: string) => {
    // Vercel applies every matching block, a later one overriding an earlier one on the same header
    const out: Record<string, string> = {};
    for (const b of blocks) {
      const re = new RegExp(`^${b.source.replace(/\(\.\*\)/g, '.*')}$`);
      if (re.test(path)) for (const h of b.headers) out[h.key] = h.value;
    }
    return out;
  };
  it('every path gets the three global headers, and the global block comes first', () => {
    expect(blocks[0].source).toBe('/(.*)');
    for (const p of ['/', '/assets/x.js', '/sw.js', '/api/track', '/privacy']) {
      const h = headersFor(p);
      expect(h['X-Content-Type-Options']).toBe('nosniff');
      expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
      expect(h['Permissions-Policy']).toBe('camera=(self), microphone=(), geolocation=()');
    }
  });
  it('the existing per-route headers still win', () => {
    expect(headersFor('/connect')['Referrer-Policy']).toBe('no-referrer');
    expect(headersFor('/connect.html')['Cache-Control']).toBe('no-store');
    expect(headersFor('/')['X-Frame-Options']).toBe('DENY');
  });
  it('the legal pages are not frameable, as / is', () => {
    for (const p of ['/privacy', '/privacy.html', '/terms', '/terms.html', '/support', '/support.html']) {
      const h = headersFor(p);
      expect(h['X-Frame-Options'], p).toBe('DENY');
      expect(h['Content-Security-Policy'], p).toBe("frame-ancestors 'none'");
    }
  });
  it('no full CSP is set globally tonight', () => {
    expect(blocks[0].headers.some((h: any) => /content-security-policy/i.test(h.key))).toBe(false);
  });
  it('hashed assets are immutable for a year; pages, the service worker and the manifest are not given a long life', () => {
    expect(headersFor('/assets/index-abc123.js')['Cache-Control']).toBe('public, max-age=31536000, immutable');
    for (const p of ['/', '/index.html', '/sw.js', '/manifest.webmanifest', '/landing.html', '/privacy.html', '/registerSW.js', '/pwa-192.png']) {
      expect(headersFor(p)['Cache-Control'] || '', p).not.toMatch(/immutable|max-age=3\d{7}/);
    }
  });
});

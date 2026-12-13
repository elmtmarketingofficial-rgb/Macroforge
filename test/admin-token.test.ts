/* The admin token stays out of URLs, and nothing uses it directly as a key
   (PRIVACY-FIXES.md, round 3). The Developer screens send it in an
   X-Admin-Token header; the four endpoints they read still take the old
   ?token= from copies of the app installed before 12 Dec 2026; broadcast,
   which no copy of the app calls, takes it only from the header or a POST
   body. Unsubscribe links and address hashes use keys derived from it. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRedisMock } from './redis-mock';
import { adminGet, ADMIN_TOKEN_HEADER } from '../src/lib/privacy';
// @ts-ignore — plain JS modules
import { adminTokenOf, isAdmin, subkey } from '../api/_admin.js';
// @ts-ignore
import trackHandler from '../api/track.js';
// @ts-ignore
import reportHandler from '../api/report.js';
// @ts-ignore
import feedbackHandler from '../api/feedback.js';
// @ts-ignore
import { createSignupHandler } from '../api/signup.js';
// @ts-ignore
import { createBroadcastHandler } from '../api/broadcast.js';
// @ts-ignore
import { unsubToken } from '../api/_unsub.js';
// @ts-ignore
import { addressBucket } from '../api/photo.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = 'made-up-admin-token-for-tests';

function run(handler: any, req: { method: string; query?: any; body?: any; headers?: any }) {
  return new Promise<{ status: number; body: any; headers: Record<string, string> }>((resolve, reject) => {
    let status = 200; const headers: Record<string, string> = {};
    const res: any = {
      status(s: number) { status = s; return res; },
      json(b: any) { resolve({ status, body: b, headers }); return res; },
      send(b: any) { resolve({ status, body: b, headers }); return res; },
      end(b?: any) { resolve({ status, body: b ?? null, headers }); return res; },
      setHeader(k: string, v: string) { headers[k] = v; return res; },
    };
    Promise.resolve(handler({ headers: {}, query: {}, ...req }, res)).catch(reject);
  });
}

let saved: string | undefined;
beforeAll(() => { saved = process.env.ADMIN_TOKEN; process.env.ADMIN_TOKEN = ADMIN; });
afterAll(() => { if (saved === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = saved; });

/* A URL in app source that carries the admin token, however it is built:
   a literal "?token=" or "&token=", or URLSearchParams given a token. */
const TOKEN_URL = /[?&]token=|searchParams\.(set|append)\(\s*['"`]token['"`]|URLSearchParams\(\s*\{[^}]*\btoken\b/;
const appSources = (dir = join(root, 'src')): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return appSources(p);
    return /\.(jsx?|tsx?)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });

describe('the Developer screens send the token in a header', () => {
  it('CONTROL: the check finds the token in a URL however it is written', () => {
    // App.jsx ReportsModal until 12 Dec 2026, then three other ways to build one
    for (const line of [
      'fetch(`/api/track?token=${encodeURIComponent(token)}&days=30`)',
      "fetch('/api/report?token=' + token)",
      "u.searchParams.set('token', token)",
      'new URLSearchParams({ days: 30, token })',
    ]) expect(TOKEN_URL.test(line)).toBe(true);
    expect(TOKEN_URL.test("adminGet('/api/track?days=30', token)")).toBe(false);
  });
  it('no app source builds a URL with the token in it', () => {
    expect(appSources().filter((f) => TOKEN_URL.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
  it('an admin read puts the token in the header, not the URL, and is never cached', () => {
    const r = adminGet('/api/track?days=30', ADMIN);
    expect(r.url).toBe('/api/track?days=30');
    expect(r.url).not.toContain(ADMIN);
    expect((r.init.headers as Record<string, string>)[ADMIN_TOKEN_HEADER]).toBe(ADMIN);
    expect(r.init.cache).toBe('no-store');
  });
});

describe('the four endpoints the Developer screens read', () => {
  const signup = createSignupHandler({ redis: createRedisMock().redis, configured: false, env: { ADMIN_TOKEN: ADMIN } });
  const endpoints: [string, any][] = [['track', trackHandler], ['report', reportHandler], ['feedback', feedbackHandler], ['signup', signup]];
  for (const [name, h] of endpoints) {
    it(`${name}: the header opens it, uncached; no token, a wrong one, or an empty one is refused`, async () => {
      const ok = await run(h, { method: 'GET', headers: { 'x-admin-token': ADMIN } });
      expect(ok.status).toBe(200);
      expect(ok.headers['Cache-Control']).toBe('no-store');
      for (const headers of [{}, { 'x-admin-token': 'wrong' }, { 'x-admin-token': '' }]) {
        const no = await run(h, { method: 'GET', headers });
        expect(no.status).toBe(401);
        expect(no.headers['Cache-Control']).toBe('no-store'); // refusals are never cached either
      }
    });
    it(`${name}: still takes ?token= from a copy of the app installed before the change`, async () => {
      expect((await run(h, { method: 'GET', query: { token: ADMIN } })).status).toBe(200);
      expect((await run(h, { method: 'GET', query: { token: 'wrong' } })).status).toBe(401);
    });
  }
  it('with no ADMIN_TOKEN on the server, or a blank one, nothing opens them', async () => {
    for (const env of [{}, { ADMIN_TOKEN: '' }, { ADMIN_TOKEN: ' ' }]) {
      const h = createSignupHandler({ redis: createRedisMock().redis, configured: false, env });
      // "undefined" and "null" are what a missing value turns into as a string
      for (const t of [ADMIN, 'undefined', 'null', ' ', '']) {
        expect((await run(h, { method: 'GET', headers: { 'x-admin-token': t } })).status).toBe(401);
        expect((await run(h, { method: 'GET', query: { token: t } })).status).toBe(401);
        expect(isAdmin({ headers: { 'x-admin-token': t } }, { env })).toBe(false);
      }
    }
  });
  it('the header wins over a query token', () => {
    expect(adminTokenOf({ headers: { 'x-admin-token': 'from-header' }, query: { token: 'from-query' } }, { legacyQuery: true })).toBe('from-header');
    expect(adminTokenOf({ headers: {}, query: { token: 'from-query' } })).toBe(''); // legacy only where allowed
  });
});

describe('broadcast, which no copy of the app calls, never takes the token from a URL', () => {
  // the shared mock has no HVALS, which the signup list reads
  const withHvals = () => {
    const m = createRedisMock();
    return (op: string, ...a: any[]) => (op === 'HVALS' ? Promise.resolve([...(m.hashes.get(a[0])?.values() || [])]) : m.redis(op, ...a));
  };
  const make = () => createBroadcastHandler({ redis: withHvals(), configured: true, env: { ADMIN_TOKEN: ADMIN, RESEND_API_KEY: 'x' }, fetchFn: async () => ({ ok: true }) });
  it('GET opens with the header and is refused with ?token=', async () => {
    const b = make();
    const ok = await run(b, { method: 'GET', headers: { 'x-admin-token': ADMIN } });
    expect(ok.status).toBe(200);
    expect(ok.headers['Cache-Control']).toBe('no-store');
    expect((await run(b, { method: 'GET', query: { token: ADMIN } })).status).toBe(401);
  });
  it('POST opens with the header or the JSON body, not with ?token=', async () => {
    const b = make();
    // no subject: past the token check, refused for the message itself
    expect((await run(b, { method: 'POST', headers: { 'x-admin-token': ADMIN }, body: {} })).status).not.toBe(401);
    expect((await run(b, { method: 'POST', body: { token: ADMIN } })).status).not.toBe(401);
    expect((await run(b, { method: 'POST', query: { token: ADMIN }, body: {} })).status).toBe(401);
    expect((await run(b, { method: 'POST', body: { token: 'wrong' } })).status).toBe(401);
  });
});

describe('nothing uses the admin token itself as a key', () => {
  it('no secret given means no key and no link, whatever the process itself holds', () => {
    expect(process.env.ADMIN_TOKEN).toBe(ADMIN); // the process has one (beforeAll)
    expect(subkey('unsub', undefined)).toBe('');
    expect(subkey('unsub', '  ')).toBe('');
    expect(unsubToken('tester@example.com', undefined)).toBe('');
    expect(unsubToken('tester@example.com', '')).toBe('');
  });
  it('each purpose gets its own key, and none of them is the token', () => {
    const u = subkey('unsub', ADMIN); const i = subkey('iphash', ADMIN);
    expect(u).toMatch(/^[0-9a-f]{64}$/);
    expect(u).not.toBe(i);
    expect(u).not.toContain(ADMIN);
    expect(subkey('unsub', '')).toBe('');
  });
  it('CONTROL and check: an unsubscribe token is not what signing with the raw token gives', () => {
    const email = 'tester@example.com';
    const raw = createHmac('sha256', ADMIN).update(`macroforge-unsubscribe-v1|${email}`).digest('base64url').slice(0, 22);
    const derived = createHmac('sha256', subkey('unsub', ADMIN)).update(`macroforge-unsubscribe-v1|${email}`).digest('base64url').slice(0, 22);
    expect(unsubToken(email, ADMIN)).toBe(derived);
    expect(unsubToken(email, ADMIN)).not.toBe(raw);
  });
  it('the photo limiter hashes an address under its own key by default, not under the token', () => {
    const req = { headers: { 'x-forwarded-for': '203.0.113.9' } }; // documentation range
    expect(addressBucket(req, '2026-12-12')).toBe(addressBucket(req, '2026-12-12', subkey('iphash', ADMIN)));
    expect(addressBucket(req, '2026-12-12')).not.toBe(addressBucket(req, '2026-12-12', ADMIN));
  });
});

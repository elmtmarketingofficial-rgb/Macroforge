/* Every email MacroForge sends can be unsubscribed from (PRIVACY-FIXES.md,
   item 5): a link with a signed token (never the address) and a
   List-Unsubscribe header. GET shows a page; only POST takes the address off,
   so a mail scanner opening the link unsubscribes nobody. The signup and any
   Afterload consent on it go; the invite key keeps working but no longer
   names the address. Resend is never called: fetch is a recorder. */
import { describe, it, expect } from 'vitest';
import { createRedisMock } from './redis-mock';
// @ts-ignore — plain JS module
import { createSignupHandler } from '../api/signup.js';
// @ts-ignore — plain JS module
import { createBroadcastHandler } from '../api/broadcast.js';
// @ts-ignore — plain JS module
import { unsubToken, unsubUrl, unsubscribe, TOKEN_RE } from '../api/_unsub.js';

const SECRET = 'made-up-admin-token';
const ENV = { ADMIN_TOKEN: SECRET, RESEND_API_KEY: 're_not_real', INVITE_FROM: 'MacroForge <hello@example.com>', APP_URL: 'https://app.example' };
const A = 'first.tester+mf@example.com';
const B = 'second@example.org';

/** The redis mock plus HVALS, which only the admin list and broadcast read. */
function store() {
  const mock = createRedisMock();
  const redis = async (...cmd: any[]) => (String(cmd[0]).toUpperCase() === 'HVALS'
    ? [...(mock.hashes.get(cmd[1])?.values() || [])]
    : mock.redis(...cmd));
  return { mock, redis };
}
/** Records what would have gone to Resend. */
function mailer() {
  const sent: any[] = [];
  const fetchFn = async (url: string, init: any) => { sent.push({ url, ...JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({}) }; };
  return { sent, fetchFn };
}
/** A Vercel-style req/res that also takes send() and keeps headers. */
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
const tokenIn = (url: string) => new URL(url).searchParams.get('u')!;

describe('the unsubscribe token', () => {
  it('is signed, per address, and never carries the address', () => {
    const t = unsubToken(A, SECRET);
    expect(t).toMatch(TOKEN_RE);
    expect(unsubToken(A.toUpperCase(), SECRET)).toBe(t); // the list stores addresses lower-cased
    expect(unsubToken(B, SECRET)).not.toBe(t);
    expect(unsubToken(A, 'another-secret')).not.toBe(t);
    expect(unsubToken(A, '')).toBe('');
    const url = unsubUrl(ENV.APP_URL, A, SECRET);
    expect(url).toBe(`https://app.example/api/signup?u=${t}`);
    for (const piece of [A, encodeURIComponent(A), 'first.tester', 'example.com', '@']) expect(url).not.toContain(piece);
  });
});

describe('the invite email carries the link and the header', () => {
  it('a new signup gets an invite with an unsubscribe link in both bodies and a one-click header', async () => {
    const { redis } = store();
    const { sent, fetchFn } = mailer();
    const h = createSignupHandler({ redis, configured: true, env: ENV, fetchFn, recordFn: async () => {} });
    const r = await run(h, { method: 'POST', body: { email: A, device: 'iPhone', afterload: true } });
    expect(r.status).toBe(200);
    expect(r.body.invited).toBe(true);
    expect(sent).toHaveLength(1);
    const m = sent[0];
    const link = unsubUrl(ENV.APP_URL, A, SECRET);
    expect(m.headers['List-Unsubscribe']).toBe(`<${link}>`);
    expect(m.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(m.text).toContain(`Unsubscribe: ${link}`);
    expect(m.html).toContain(`href="${link}"`);
  });

  it('without a secret to sign with, no invite is sent at all', async () => {
    const { redis } = store();
    const { sent, fetchFn } = mailer();
    const h = createSignupHandler({ redis, configured: true, env: { ...ENV, ADMIN_TOKEN: '' }, fetchFn, recordFn: async () => {} });
    const r = await run(h, { method: 'POST', body: { email: A } });
    expect(r.body.stored).toBe(true);
    expect(r.body.invited).toBe(false);
    expect(sent).toHaveLength(0);
  });
});

describe('unsubscribing', () => {
  async function signedUp() {
    const s = store();
    const m = mailer();
    const h = createSignupHandler({ redis: s.redis, configured: true, env: ENV, fetchFn: m.fetchFn, recordFn: async () => {} });
    await run(h, { method: 'POST', body: { email: A, afterload: true } });
    await run(h, { method: 'POST', body: { email: B } });
    return { ...s, ...m, h };
  }

  it('opening the link (GET) shows the page and changes nothing', async () => {
    const { mock, h, sent } = await signedUp();
    const before = JSON.stringify([...mock.hashes.entries()].map(([k, v]) => [k, [...v.entries()]]));
    const r = await run(h, { method: 'GET', query: { u: tokenIn(sent[0].text.match(/https:\S+/g).pop()) } });
    expect(r.status).toBe(200);
    expect(r.headers['Content-Type']).toMatch(/text\/html/);
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.headers['Referrer-Policy']).toBe('no-referrer');
    expect(r.body).toContain('<form method="post"');
    expect(r.body).not.toContain(A);
    expect(JSON.stringify([...mock.hashes.entries()].map(([k, v]) => [k, [...v.entries()]]))).toBe(before);
  });

  it('the one tap (POST) removes the signup and its Afterload consent, and unhooks the key from the address', async () => {
    const { mock, redis, h } = await signedUp();
    const key = mock.hashes.get('mf:invitekeys')!.get(A)!;
    expect(JSON.parse(mock.hashes.get('mf:signups')!.get(A)!).afterload).toBe(true);
    const r = await run(h, { method: 'POST', query: { u: unsubToken(A, SECRET) }, body: { 'List-Unsubscribe': 'One-Click' } });
    expect(r.status).toBe(200);
    expect(r.body).toContain("You're unsubscribed");
    expect(mock.hashes.get('mf:signups')!.has(A)).toBe(false);
    expect(mock.hashes.get('mf:invitekeys')!.has(A)).toBe(false);
    const rec = JSON.parse(mock.hashes.get('mf:invites')!.get(key)!);
    expect(rec.email).toBeUndefined(); // the key still works for scans, but names nobody
    expect(JSON.stringify([...mock.hashes.entries()].map(([k, v]) => [k, [...v.entries()]]))).not.toContain(A);
    // the other person is untouched
    expect(mock.hashes.get('mf:signups')!.has(B)).toBe(true);
    // and a broadcast now reaches only them
    const { sent, fetchFn } = mailer();
    const b = createBroadcastHandler({ redis, configured: true, env: ENV, fetchFn });
    const list = await run(b, { method: 'GET', headers: { 'x-admin-token': SECRET } });
    expect(list.body.emails).toEqual([B]);
    const afterloadList = await run(b, { method: 'GET', headers: { 'x-admin-token': SECRET }, query: { audience: 'afterload' } });
    expect(afterloadList.body.recipients).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('a second tap, or a token that matches nobody, removes nothing else and does not claim it did', async () => {
    const { mock, h } = await signedUp();
    const t = unsubToken(A, SECRET);
    const first = await run(h, { method: 'POST', query: { u: t } });
    expect(first.body).toContain("You're unsubscribed");
    const again = await run(h, { method: 'POST', query: { u: t } });
    expect(again.status).toBe(200);
    expect(again.body).toContain('Nothing to unsubscribe');
    expect(again.body).not.toContain("You're unsubscribed");
    const stranger = await run(h, { method: 'POST', query: { u: unsubToken('nobody@example.net', SECRET) } });
    expect(stranger.status).toBe(200);
    expect(stranger.body).toContain('Nothing to unsubscribe');
    expect(mock.hashes.get('mf:signups')!.has(B)).toBe(true);
    expect((await unsubscribe({ redis: mock.redis, token: t, secret: SECRET })).removed).toBe(false);
  });

  it('a broken token is refused without touching the list', async () => {
    const { mock, h } = await signedUp();
    for (const u of ['', 'short', 'x'.repeat(40), 'has spaces in it......', '<script>alert(1)</s']) {
      const r = await run(h, { method: 'POST', query: { u } });
      expect(r.status).toBe(400);
      expect(r.body).not.toContain('<script>alert');
    }
    expect(mock.hashes.get('mf:signups')!.size).toBe(2);
  });

  it('a token signed with another secret matches nobody, and the page says so', async () => {
    const { mock, h } = await signedUp();
    const r = await run(h, { method: 'POST', query: { u: unsubToken(A, 'not-the-server-secret') } });
    expect(mock.hashes.get('mf:signups')!.has(A)).toBe(true);
    expect(r.body).toContain('Nothing to unsubscribe');
    expect(r.body).not.toContain("You're unsubscribed");
  });
});

describe('the broadcast carries each recipient their own link', () => {
  it('every message has its recipient\'s link in the body and the header, and no one else\'s', async () => {
    const { redis } = store();
    const sign = createSignupHandler({ redis, configured: true, env: { ...ENV, RESEND_API_KEY: '' }, recordFn: async () => {} });
    await run(sign, { method: 'POST', body: { email: A, afterload: true } });
    await run(sign, { method: 'POST', body: { email: B } });
    const { sent, fetchFn } = mailer();
    const b = createBroadcastHandler({ redis, configured: true, env: ENV, fetchFn });
    const r = await run(b, { method: 'POST', body: { token: SECRET, subject: 'Week 3', body: 'Hello.\n\n- one\n- two', confirmCount: 2 } });
    expect(r.body.sent).toBe(2);
    for (const m of sent) {
      const mine = unsubUrl(ENV.APP_URL, m.to[0], SECRET);
      const theirs = unsubUrl(ENV.APP_URL, m.to[0] === A ? B : A, SECRET);
      expect(m.headers['List-Unsubscribe']).toBe(`<${mine}>`);
      expect(m.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      expect(m.text).toContain(mine);
      expect(m.html).toContain(mine);
      expect(m.html).not.toContain(theirs);
    }
    // the shop audience still goes only to the person who ticked the box
    const shop = await run(b, { method: 'POST', body: { token: SECRET, subject: 'Shop', body: 'Hi', confirmCount: 1, audience: 'afterload' } });
    expect(shop.body.sent).toBe(1);
    expect(sent[sent.length - 1].to).toEqual([A]);
  });
});

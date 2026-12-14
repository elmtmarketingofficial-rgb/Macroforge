/* The hosted assistant connector (/mcp, /oauth/*, /.well-known/*, the connect
   page's actions), driven through the real api/elite.js handler over the
   in-memory Redis, with vercel.json's real rewrites applied by
   test/vercel-emulator.js. No network: every request is answered in-process.
   All names, codes and data are made up. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { createRedisMock } from './redis-mock';
// @ts-ignore — plain JS modules
import { createElite, KEYS, NOT_ON_PLAN, addressBucket } from '../api/_elite-core.js';
// @ts-ignore
import { subkey } from '../api/_admin.js';
// @ts-ignore
import { syncKeyOf } from '../api/_sync-core.js';
// @ts-ignore
import { createEliteHandler } from '../api/elite.js';
// @ts-ignore
import { createSyncHandler } from '../api/sync.js';
// @ts-ignore
import { redirectAllowed, describeClient, TTL, RATE, placeOf, placeText, errorsMayGoBack, isLoopbackUri } from '../api/_connector.js';
// @ts-ignore
import { createVercel, loadVercelConfig } from './vercel-emulator.js';
// @ts-ignore
import { todayIn, cleanTimeZone, shareSummary, actorsInForce, resolveTargets, LIMITS, AGENT_SCOPES, AGENT_SCOPE_IDS } from '../src/lib/elite.js';
// @ts-ignore
import { encodeToken, decodeToken, WEEK_LIMITS, saveWeekInto, planWeek as planWeekJs, readNever } from '../api/_week.js';
// @ts-ignore
import { WEEK_TOKEN_CHARS } from '../mcp/lib/tools.js';
import { WEEK_FOODS } from '../src/lib/week-foods';
import * as engine from '../src/lib/engine';
import * as reminders from '../src/lib/reminders';
import * as tsWeek from '../src/lib/week';
import { slotsOf } from '../src/lib/reminders';
// @ts-ignore
import * as basics from '../src/lib/basics.js';
// @ts-ignore
import * as meals from '../src/lib/meals.js';

const ORIGIN = 'https://macroforge.club';
const MEMBER = 'QWER-TYUP-ASDF-GHJK'; // a made-up sync code
const OTHER = 'ZXCV-BNMQ-WERT-YUPA';
const ADMIN = 'made-up-admin-token';
const CLAUDE_CB = 'https://claude.ai/api/mcp/auth_callback';
const CHATGPT_CB = 'https://chatgpt.com/connector_platform_oauth_redirect';
const START = Date.parse('2026-12-12T15:00:00Z');
const TODAY = '2026-12-12';
/* Ethan, 12 Dec 2026: assistants are open to every member by default; the
   Elite-only rule is one setting away, and the tests that need it say so. */
const ELITE_ONLY = { ASSISTANTS_NEED_ELITE: 'true' };

const payload = () => ({
  settings: { unit: 'lb', goals: { protein: '160', carbs: '220', fat: '60' }, goalsAt: '2026-11-01T00:00:00.000Z', meals: [] },
  foods: [], recipes: [], water: [], routines: [], assignments: [], plan: [], groceries: [], pantry: [],
  log: [{ id: 'l1', date: TODAY, meal: 'lunch', name: 'Chicken thighs', servings: 2, protein: 26, carbs: 0, fat: 10 }],
  weights: [{ id: 'w1', date: TODAY, weight: 190 }],
  workouts: [],
});

const b64 = (buf: Buffer) => buf.toString('base64url');
function pkce() {
  const verifier = b64(randomBytes(48));
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function setup({ env = {} as Record<string, string> } = {}) {
  const mock = createRedisMock();
  /* The store the server sees: the mock, with something injectable once just
     before a chosen command (a failure, or another caller's request). */
  const hooks: Array<{ when: (cmd: any[]) => boolean; run: () => any }> = [];
  const redis = async (...cmd: any[]) => {
    const i = hooks.findIndex((h) => h.when(cmd));
    if (i >= 0) { const [h] = hooks.splice(i, 1); await h.run(); }
    return mock.redis(...cmd);
  };
  const clock = { t: START };
  const now = () => clock.t;
  const logs: string[] = [];
  const log = { error: (...a: any[]) => logs.push(a.map(String).join(' ')) };
  const fullEnv = { ADMIN_TOKEN: ADMIN, ...env };
  const elite = createElite({ redis, env: fullEnv, now, log, sendPush: async () => 'sent' });
  const handler = createEliteHandler({ redis, configured: true, env: fullEnv, now, log, elite });
  const sync = createSyncHandler({ redis, configured: true, onDelete: (h: string) => elite.endMember(h) });
  const v = createVercel({ '/api/elite': handler, '/api/sync': sync });
  const json = (r: any) => { try { return JSON.parse(r.body); } catch { return null; } };

  const t = {
    mock, clock, logs, v,
    before(when: (cmd: any[]) => boolean, run: () => any) { hooks.push({ when, run }); },
    failOnce(when: (cmd: any[]) => boolean) { hooks.push({ when, run: () => { throw new Error('store unavailable (test)'); } }); },
    async push(code = MEMBER) {
      const r = await v({ method: 'POST', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, baseRev: 0, data: payload() }) });
      expect(r.status).toBe(200);
    },
    async act(action: string, body: any = {}, headers: any = { origin: ORIGIN }) {
      const r = await v({ method: 'POST', url: '/api/elite', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ action, ...body }) });
      return { status: r.status, body: json(r) };
    },
    async elite(code = MEMBER) {
      await t.push(code);
      const minted = await t.act('admin.mintCodes', { token: ADMIN, count: 1 });
      expect((await t.act('member.redeem', { code, eliteCode: minted.body.codes[0] })).status).toBe(200);
      return minted.body.codes[0];
    },
    async register(redirect = CLAUDE_CB, name = 'Claude', ip = '198.51.100.7') {
      const r = await v({ method: 'POST', url: '/oauth/register', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }), ip });
      return { status: r.status, body: json(r) };
    },
    async authorize(params: Record<string, string>) {
      const q = new URLSearchParams(params).toString();
      const r = await v({ method: 'GET', url: `/oauth/authorize?${q}` });
      return { status: r.status, location: r.headers.location, body: r.body, headers: r.headers };
    },
    /** register → authorize → the page token, as Claude's servers and the member's browser would. */
    async start({ redirect = CLAUDE_CB, name = 'Claude', state = 'st-123' } = {}) {
      const client = (await t.register(redirect, name)).body;
      const p = pkce();
      const a = await t.authorize({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: p.challenge, code_challenge_method: 'S256', state, resource: `${ORIGIN}/mcp` });
      expect(a.status).toBe(302);
      const page = new URL(a.location);
      expect(page.origin + page.pathname).toBe(`${ORIGIN}/connect`);
      const pt = new URLSearchParams(page.hash.slice(1)).get('t')!;
      return { client, p, pt, redirect, state };
    },
    async approve(pt: string, scopes: string[], code = MEMBER, tz = 'America/Chicago') {
      return t.act('connect.approve', { t: pt, code, scopes, tz });
    },
    async token(form: Record<string, string>) {
      const r = await v({ method: 'POST', url: '/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
      return { status: r.status, body: json(r), headers: r.headers };
    },
    /** The whole flow to a token pair. */
    async connect(scopes: string[], opts: any = {}) {
      const s = await t.start(opts);
      const ok = await t.approve(s.pt, scopes, opts.code);
      expect(ok.status).toBe(200);
      const back = new URL(ok.body.redirect);
      const tok = await t.token({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: s.redirect, code_verifier: s.p.verifier, client_id: s.client.client_id, resource: `${ORIGIN}/mcp` });
      expect(tok.status).toBe(200);
      return { ...s, back, tokens: tok.body, linkId: ok.body.assistant.linkId };
    },
    async mcp(bearer: string | null, msg: any, headers: any = {}) {
      const r = await v({ method: 'POST', url: '/mcp', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...headers }, body: JSON.stringify(msg) });
      return { status: r.status, body: json(r), headers: r.headers, raw: r.body };
    },
  };
  return t;
}
const rpc = (method: string, params: any = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const toolText = (r: any) => JSON.parse(r.body.result.content[0].text);

afterEach(() => { vi.restoreAllMocks(); });

/* ======================= shared code, not copies ======================= */
describe('one copy of the maths', () => {
  it('engine.ts and reminders.ts re-export basics.js and meals.js: the same functions, not equal ones', () => {
    for (const k of ['num', 'round', 'e1rm', 'localDate', 'todayISO', 'parseISO', 'addDays', 'daysBetween', 'calsFrom']) expect((engine as any)[k]).toBe((basics as any)[k]);
    for (const k of ['DEFAULT_MEALS', 'EMOJI_BY_KIND', 'minutesOf', 'kindForTime', 'migrateMeals', 'slotsOf']) expect((reminders as any)[k]).toBe((meals as any)[k]);
  });
  it('vercel.json routes every connector path into the existing elite function', () => {
    const rw = loadVercelConfig().rewrites;
    const to = (s: string) => rw.find((r: any) => r.source === s)?.destination;
    expect(to('/mcp')).toBe('/api/elite?route=mcp');
    for (const s of ['/oauth/register', '/oauth/authorize', '/oauth/token', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/.well-known/openai-apps-challenge']) {
      expect(to(s)).toMatch(/^\/api\/elite\?route=/);
    }
  });
});

/* ======================= discovery ======================= */
describe('metadata documents', () => {
  it('protected resource metadata names /mcp and this origin, at both well-known paths', async () => {
    const t = setup();
    for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const r = await t.v({ method: 'GET', url: p });
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body)).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    }
  });
  it('authorization server metadata: PKCE S256 only, public clients, registration, iss in responses, no client-id documents', async () => {
    const t = setup();
    const m = JSON.parse((await t.v({ method: 'GET', url: '/.well-known/oauth-authorization-server' })).body);
    expect(m).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      response_types_supported: ['code'],
      authorization_response_iss_parameter_supported: true,
    });
    expect(m.client_id_metadata_document_supported).toBeUndefined();
  });
  it('the OpenAI domain check answers exactly the configured value as plain text, and 404 when unset', async () => {
    const unset = await setup().v({ method: 'GET', url: '/.well-known/openai-apps-challenge' });
    expect(unset.status).toBe(404);
    const t = setup({ env: { OPENAI_APPS_CHALLENGE: 'made-up-challenge-value-123' } });
    const r = await t.v({ method: 'GET', url: '/.well-known/openai-apps-challenge' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/plain/);
    expect(r.body).toBe('made-up-challenge-value-123'); // no JSON, no newline
  });
});

/* ======================= registration ======================= */
describe('client registration', () => {
  it('takes Claude’s and ChatGPT’s callbacks and loopback; refuses plain http, custom schemes and look-alikes', () => {
    for (const ok of [CLAUDE_CB, CHATGPT_CB, 'https://chatgpt.com/connector/oauth/abc123', 'http://localhost:3118/callback', 'http://127.0.0.1:5000/cb', 'http://[::1]:7000/cb']) expect(redirectAllowed(ok)).toBe(true);
    for (const bad of ['http://evil.example/cb', 'myapp://cb', `${CLAUDE_CB}#x`, 'http://localhost.evil.example/cb', 'http://127.0.0.1.evil.example/cb', 'javascript:alert(1)', 'https://user:pw@claude.ai/cb', '', 'x'.repeat(600)]) {
      expect(redirectAllowed(bad)).toBe(false);
    }
  });
  it('registers a public client and refuses a non-https redirect over HTTP too', async () => {
    const t = setup();
    const ok = await t.register(CHATGPT_CB, 'ChatGPT');
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ redirect_uris: [CHATGPT_CB], token_endpoint_auth_method: 'none', response_types: ['code'] });
    expect(ok.body.client_secret).toBeUndefined();
    const bad = await t.register('http://evil.example/cb');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('invalid_redirect_uri');
  });
  it('is rate-limited per address: 20 an hour for other apps, 120 for exactly Claude’s or ChatGPT’s callback', async () => {
    expect([RATE.registerPerIp, RATE.registerKnownPerIp]).toEqual([20, 120]);
    const t = setup();
    for (let i = 0; i < RATE.registerPerIp; i++) expect((await t.register('https://helper.example/cb', 'Helper', '203.0.113.9')).status).toBe(201);
    expect((await t.register('https://helper.example/cb', 'Helper', '203.0.113.9')).status).toBe(429);
    expect((await t.register('https://helper.example/cb', 'Helper', '203.0.113.10')).status).toBe(201); // control: another address is fine
    // Claude's own callback, from the same address, has its own allowance
    for (let i = 0; i < RATE.registerKnownPerIp; i++) expect((await t.register(CLAUDE_CB, 'Claude', '203.0.113.9')).status).toBe(201);
    expect((await t.register(CLAUDE_CB, 'Claude', '203.0.113.9')).status).toBe(429);
  });
});

/* ======================= the authorization endpoint ======================= */
describe('authorize', () => {
  it('an unknown client or an unregistered redirect gets a page, never a redirect', async () => {
    const t = setup();
    const c = (await t.register()).body;
    const p = pkce();
    const base = { response_type: 'code', code_challenge: p.challenge, code_challenge_method: 'S256', state: 's' };
    const unknown = await t.authorize({ ...base, client_id: 'mfc_' + '0'.repeat(32), redirect_uri: CLAUDE_CB });
    expect(unknown.status).toBe(400);
    expect(unknown.location).toBeUndefined();
    for (const wrong of [`${CLAUDE_CB}/x`, 'https://evil.example/cb', `${CLAUDE_CB}?a=1`, CLAUDE_CB.toUpperCase()]) {
      const r = await t.authorize({ ...base, client_id: c.client_id, redirect_uri: wrong });
      expect(r.status).toBe(400);
      expect(r.location).toBeUndefined();
      expect(r.body).not.toContain('evil.example');
    }
    const control = await t.authorize({ ...base, client_id: c.client_id, redirect_uri: CLAUDE_CB });
    expect(control.status).toBe(302); // the exact registered URI is accepted
  });
  it('PKCE S256 is mandatory; errors go back with state and iss (to an app that has signed in before)', async () => {
    const t = setup();
    await t.push();
    const c = (await t.connect(['see_food'])).client; // this app has completed a sign-in
    const p = pkce();
    const base = { response_type: 'code', client_id: c.client_id, redirect_uri: CLAUDE_CB, state: 'keep-me' };
    for (const params of [{ ...base }, { ...base, code_challenge: p.challenge, code_challenge_method: 'plain' }, { ...base, code_challenge: 'short', code_challenge_method: 'S256' }]) {
      const r = await t.authorize(params);
      expect(r.status).toBe(302);
      const u = new URL(r.location);
      expect(u.origin + u.pathname).toBe(CLAUDE_CB);
      expect(u.searchParams.get('error')).toBe('invalid_request');
      expect(u.searchParams.get('state')).toBe('keep-me');
      expect(u.searchParams.get('iss')).toBe(ORIGIN);
    }
    const target = await t.authorize({ ...base, code_challenge: p.challenge, code_challenge_method: 'S256', resource: 'https://other.example/mcp' });
    expect(new URL(target.location).searchParams.get('error')).toBe('invalid_target');
  });
  it('a good request goes to /connect with the page token only in the fragment', async () => {
    const t = setup();
    const s = await t.start();
    expect(s.pt).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const page = await t.act('connect.request', { t: s.pt });
    expect(page.status).toBe(200);
    expect(page.body.client).toMatchObject({ brand: 'Claude', company: 'Anthropic', host: 'claude.ai', mismatch: false });
    // stored by hash only
    expect(JSON.stringify([...t.mock.kv.keys()])).not.toContain(s.pt);
  });
  it('a registration that calls itself Claude but returns elsewhere is named by its address, with a warning', () => {
    const v = describeClient({ name: 'Claude' }, 'https://evil.example/cb');
    expect(v).toMatchObject({ brand: null, company: null, host: 'evil.example', mismatch: true, label: 'evil.example', name: 'Claude' });
    expect(describeClient({ name: 'x' }, 'https://constructor/cb').brand).toBeNull(); // no prototype lookups
    expect(describeClient({ name: 'Claude Code' }, 'http://localhost:3118/callback')).toMatchObject({ local: true, mismatch: false, label: 'Program on this computer' });
    // look-alikes and spacing tricks are caught (review finding 2)
    for (const name of ['Chat GPT', 'Chat-GPT', 'Open AI', 'Сlaude', 'Ｃｌａｕｄｅ', 'MacroForge Sync', 'GPT helper']) {
      expect(describeClient({ name }, 'https://evil.example/cb')).toMatchObject({ mismatch: true, label: 'evil.example' });
    }
    // control: an ordinary name on its own address is not flagged, and is still not used as the label
    expect(describeClient({ name: 'Meal Helper' }, 'https://helper.example/cb')).toMatchObject({ mismatch: false, label: 'helper.example' });
  });
});

/* ======================= the connect page ======================= */
describe('the connect page', () => {
  it('refuses another origin (CSRF) and a missing or unknown page token', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    expect((await t.act('connect.approve', { t: s.pt, code: MEMBER, scopes: ['see_food'] }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await t.act('connect.approve', { t: s.pt, code: MEMBER, scopes: ['see_food'] }, {})).status).toBe(403);
    expect((await t.act('connect.approve', { t: 'x'.repeat(43), code: MEMBER, scopes: ['see_food'] })).status).toBe(410);
    expect((await t.act('connect.approve', { t: s.pt, code: MEMBER, scopes: ['see_food'] })).status).toBe(200); // control
  });
  it('with ASSISTANTS_NEED_ELITE=true, a member without Elite is told plainly, with no price or upgrade, and nothing is approved', async () => {
    const t = setup({ env: ELITE_ONLY });
    await t.push();
    const s = await t.start();
    const acct = await t.act('connect.account', { t: s.pt, code: MEMBER });
    expect(acct.body).toMatchObject({ allowed: false, message: NOT_ON_PLAN.connect });
    const r = await t.approve(s.pt, ['see_food']);
    expect(r.status).toBe(403);
    expect(r.body.error).toBe(NOT_ON_PLAN.connect);
    for (const text of [NOT_ON_PLAN.connect, NOT_ON_PLAN.agent]) expect(text).not.toMatch(/\$|price|upgrade|subscri|elite|buy/i);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    expect((await t.act('connect.request', { t: s.pt })).status).toBe(200); // still pending: the member can cancel
  });
  it('a typed sync code that has nothing synced, or is malformed, is refused', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    expect((await t.act('connect.account', { t: s.pt, code: OTHER })).body.reason).toBe('unknown');
    expect((await t.act('connect.account', { t: s.pt, code: 'not a code' })).body.reason).toBe('format');
    expect((await t.act('connect.account', { t: s.pt, code: MEMBER })).body.allowed).toBe(true);
  });
  it('signing in with a sync code is rate-limited per page and per address', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    for (let i = 0; i < 8; i++) await t.act('connect.account', { t: s.pt, code: OTHER });
    expect((await t.act('connect.account', { t: s.pt, code: MEMBER })).status).toBe(429);
  });
  it('Cancel sends the assistant access_denied with its state, and nothing is made', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const r = await t.act('connect.deny', { t: s.pt });
    const u = new URL(r.body.redirect);
    expect(u.searchParams.get('error')).toBe('access_denied');
    expect(u.searchParams.get('state')).toBe(s.state);
    expect(u.searchParams.get('iss')).toBe(ORIGIN);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
  });
  it('the three-assistant cap holds, and a reconnect of the same app replaces rather than adds', async () => {
    const t = setup();
    await t.elite();
    const first = await t.connect(['see_food']);
    // the same registered app, approved again with more ticked
    const p = pkce();
    const again = await t.authorize({ response_type: 'code', client_id: first.client.client_id, redirect_uri: CLAUDE_CB, code_challenge: p.challenge, code_challenge_method: 'S256' });
    const pt = new URLSearchParams(new URL(again.location).hash.slice(1)).get('t')!;
    const r = await t.approve(pt, ['see_food', 'log_workouts']);
    expect(r.status).toBe(200);
    const agents = (await t.act('member.status', { code: MEMBER })).body.agents;
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ scopes: ['see_food', 'log_workouts'], connector: { host: 'claude.ai' } });
    // the first connection's tokens are gone
    expect((await t.mcp(first.tokens.access_token, rpc('tools/list'))).status).toBe(401);
    await t.connect(['see_food'], { name: 'Other app', redirect: 'https://assistant-two.example/cb' });
    await t.connect(['see_food'], { name: 'Third app', redirect: 'https://assistant-three.example/cb' });
    const s = await t.start({ name: 'Fourth', redirect: 'https://assistant-four.example/cb' });
    const full = await t.approve(s.pt, ['see_food']);
    expect(full.status).toBe(409);
    expect(full.body.reason).toBe('full');
  });
});

/* ======================= the token endpoint ======================= */
describe('token', () => {
  async function codeFor(t: ReturnType<typeof setup>) {
    await t.elite();
    const s = await t.start();
    const ok = await t.approve(s.pt, ['see_food']);
    return { s, code: new URL(ok.body.redirect).searchParams.get('code')! };
  }
  it('a wrong PKCE verifier is refused, and the code is spent by the try', async () => {
    const t = setup();
    const { s, code } = await codeFor(t);
    const wrong = await t.token({ grant_type: 'authorization_code', code, redirect_uri: CLAUDE_CB, code_verifier: pkce().verifier, client_id: s.client.client_id });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toBe('invalid_grant');
    const right = await t.token({ grant_type: 'authorization_code', code, redirect_uri: CLAUDE_CB, code_verifier: s.p.verifier, client_id: s.client.client_id });
    expect(right.body.error).toBe('invalid_grant');
  });
  it('a wrong redirect_uri is refused', async () => {
    const t = setup();
    const { s, code } = await codeFor(t);
    const r = await t.token({ grant_type: 'authorization_code', code, redirect_uri: 'https://claude.ai/other', code_verifier: s.p.verifier, client_id: s.client.client_id });
    expect(r.body.error).toBe('invalid_grant');
  });
  it('a code used twice is refused the second time, and what the first use got is revoked', async () => {
    const t = setup();
    const { s, code } = await codeFor(t);
    const form = { grant_type: 'authorization_code', code, redirect_uri: CLAUDE_CB, code_verifier: s.p.verifier, client_id: s.client.client_id };
    const first = await t.token(form);
    expect(first.status).toBe(200);
    expect((await t.mcp(first.body.access_token, rpc('tools/list'))).status).toBe(200); // control: it worked
    const second = await t.token(form);
    expect(second.body.error).toBe('invalid_grant');
    expect((await t.mcp(first.body.access_token, rpc('tools/list'))).status).toBe(401);
  });
  it('an expired code is refused', async () => {
    const t = setup();
    const { s, code } = await codeFor(t);
    t.clock.t += (TTL.code + 1) * 1000;
    const r = await t.token({ grant_type: 'authorization_code', code, redirect_uri: CLAUDE_CB, code_verifier: s.p.verifier, client_id: s.client.client_id });
    expect(r.body.error).toBe('invalid_grant');
    expect(r.body.error_description).toMatch(/expired/);
  });
  it('a code issued to one app cannot be exchanged by another', async () => {
    const t = setup();
    const { s, code } = await codeFor(t);
    const other = (await t.register(CLAUDE_CB, 'Claude')).body;
    const r = await t.token({ grant_type: 'authorization_code', code, redirect_uri: CLAUDE_CB, code_verifier: s.p.verifier, client_id: other.client_id });
    expect(r.body.error).toBe('invalid_grant');
  });
  it('refresh rotates; an old refresh token used again revokes the assistant’s tokens', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    const r1 = await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id });
    expect(r1.status).toBe(200);
    expect(r1.body.refresh_token).not.toBe(c.tokens.refresh_token);
    expect((await t.mcp(r1.body.access_token, rpc('tools/list'))).status).toBe(200);
    const replay = await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id });
    expect(replay.body.error).toBe('invalid_grant');
    expect((await t.mcp(r1.body.access_token, rpc('tools/list'))).status).toBe(401);
  });
  it('an expired access token is refused with a challenge the client can act on', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    t.clock.t += (TTL.access + 1) * 1000;
    const r = await t.mcp(c.tokens.access_token, rpc('tools/list'));
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toMatch(/error="invalid_token"/);
    expect((await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id })).status).toBe(200);
  });
  it('tokens are stored only as hashes', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    const dump = JSON.stringify([...t.mock.kv.entries(), ...[...t.mock.sets.entries()].map(([k, s]) => [k, [...s]])]);
    for (const secret of [c.tokens.access_token, c.tokens.refresh_token, c.back.searchParams.get('code')!, c.pt, MEMBER]) expect(dump).not.toContain(secret);
  });
});

/* ======================= /mcp ======================= */
describe('/mcp', () => {
  it('asks for authorization with a 401 that points at the metadata', async () => {
    const t = setup();
    const r = await t.mcp(null, rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } }));
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
  });
  it('refuses another Origin, GET, and an unsupported protocol version', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    expect((await t.mcp(c.tokens.access_token, rpc('tools/list'), { origin: 'https://evil.example' })).status).toBe(403);
    expect((await t.v({ method: 'GET', url: '/mcp', headers: { authorization: `Bearer ${c.tokens.access_token}` } })).status).toBe(405);
    const v = await t.mcp(c.tokens.access_token, rpc('tools/list'), { 'mcp-protocol-version': '1999-01-01' });
    expect(v.status).toBe(400);
    expect(v.body.error.data.supported).toContain('2025-11-25');
    expect((await t.mcp(c.tokens.access_token, rpc('tools/list'), { 'mcp-protocol-version': '2025-06-18' })).status).toBe(200); // control
  });
  it('initializes statelessly, accepts the initialized notification with 202, and mints no session', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    const init = await t.mcp(c.tokens.access_token, rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } }));
    expect(init.status).toBe(200);
    expect(init.body.result.protocolVersion).toBe('2025-11-25');
    expect(init.body.result.serverInfo.name).toBe('macroforge');
    expect(init.headers['mcp-session-id']).toBeUndefined();
    const note = await t.mcp(c.tokens.access_token, { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(note.status).toBe(202);
    expect(note.raw).toBe('');
  });
  it('lists a write tool only when its permission was ticked, with honest annotations', async () => {
    const t = setup();
    await t.elite();
    const reads = await t.connect(['see_food']);
    const names = (await t.mcp(reads.tokens.access_token, rpc('tools/list'))).body.result.tools.map((x: any) => x.name);
    expect(names).toContain('macroforge_targets');
    for (const w of ['macroforge_log_workout', 'macroforge_set_targets', 'macroforge_add_to_shopping_list', 'macroforge_add_goal_or_note']) expect(names).not.toContain(w);
    const writer = await t.connect(['see_food', 'set_targets', 'log_workouts'], { name: 'ChatGPT', redirect: CHATGPT_CB });
    const tools = (await t.mcp(writer.tokens.access_token, rpc('tools/list'))).body.result.tools;
    const by = Object.fromEntries(tools.map((x: any) => [x.name, x.annotations]));
    expect(by.macroforge_set_targets).toEqual({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    expect(by.macroforge_log_workout).toEqual({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    expect(by.macroforge_targets).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    expect(by.macroforge_add_to_shopping_list).toBeUndefined();
    // calling an unticked write directly is refused, not run
    const sneaky = await t.mcp(reads.tokens.access_token, rpc('tools/call', { name: 'macroforge_set_targets', arguments: { protein: 100, carbs: 100, fat: 100 } }));
    expect(sneaky.body.result.isError).toBe(true);
  });
  it('reads real numbers, and a write lands in the member’s copy labelled as the assistant', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food', 'log_workouts'], { name: 'ChatGPT', redirect: CHATGPT_CB });
    const targets = toolText(await t.mcp(c.tokens.access_token, rpc('tools/call', { name: 'macroforge_targets', arguments: {} })));
    expect(targets.dailyTargets).toEqual({ protein: 160, carbs: 220, fat: 60, kcal: 160 * 4 + 220 * 4 + 60 * 9 });
    const logged = toolText(await t.mcp(c.tokens.access_token, rpc('tools/call', { name: 'macroforge_log_workout', arguments: { title: 'Pull', exercises: [{ name: 'Row', sets: [{ weight: 95, reps: 10 }] }] } })));
    expect(logged.logged).toBe(true);
    const r = await t.v({ method: 'GET', url: `/api/sync?code=${MEMBER}` });
    const w = JSON.parse(r.body).data.workouts.find((x: any) => x.id === logged.id);
    expect(w.loggedBy).toMatchObject({ name: 'ChatGPT (AI assistant)', agent: true });
  });
  it('dates default to the member’s own day from the time zone recorded at approval', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const ok = await t.act('connect.approve', { t: s.pt, code: MEMBER, scopes: ['see_food'], tz: 'Pacific/Kiritimati' }); // UTC+14: already the 13th
    const code = new URL(ok.body.redirect).searchParams.get('code')!;
    const tok = (await t.token({ grant_type: 'authorization_code', code, redirect_uri: CLAUDE_CB, code_verifier: s.p.verifier, client_id: s.client.client_id })).body;
    expect(toolText(await t.mcp(tok.access_token, rpc('tools/call', { name: 'macroforge_status', arguments: {} }))).today).toBe('2026-12-13');
    expect(todayIn(null, START)).toBe(TODAY);
    expect(cleanTimeZone('Not/AZone')).toBeNull();
    expect(cleanTimeZone('America/Chicago')).toBe('America/Chicago');
  });
  it('an AK- key made in the app works as a bearer header, with the same tools', async () => {
    const t = setup();
    await t.elite();
    const made = await t.act('member.createAgent', { code: MEMBER, name: 'Sterling', scopes: ['see_food', 'add_shopping'], tz: 'America/Chicago' });
    expect(made.status).toBe(200);
    const names = (await t.mcp(made.body.key, rpc('tools/list'))).body.result.tools.map((x: any) => x.name);
    expect(names).toContain('macroforge_add_to_shopping_list');
    expect((await t.mcp('AK-' + 'A'.repeat(28), rpc('tools/list'))).status).toBe(401);
  });
});

/* ======================= revocation ======================= */
describe('removing an assistant ends its tokens at once', () => {
  it('removed in the app: the next call is refused, refresh fails, and the token records are deleted', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    expect((await t.mcp(c.tokens.access_token, rpc('tools/list'))).status).toBe(200);
    expect((await t.act('member.unlink', { code: MEMBER, linkId: c.linkId })).status).toBe(200);
    expect((await t.mcp(c.tokens.access_token, rpc('tools/list'))).status).toBe(401);
    expect((await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id })).body.error).toBe('invalid_grant');
    expect([...t.mock.kv.keys()].filter((k) => k.startsWith('mf:oauth:at:') || k.startsWith('mf:oauth:rt:'))).toEqual([]);
    expect(t.mock.sets.get(KEYS.oauthTokensOf(c.linkId))).toBeUndefined();
  });
  it('either layer refuses on its own: a link off the member’s list, or a token record deleted', async () => {
    // a removal that stopped half-way (the list updated, the token records not)
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    const h = JSON.parse(t.mock.kv.get(KEYS.link(c.linkId))!).memberKey;
    await t.mock.redis('SREM', KEYS.memberAgents(h), c.linkId);
    expect((await t.mock.redis('GET', `mf:oauth:at:${createHash('sha256').update(c.tokens.access_token).digest('hex')}`))).not.toBeNull(); // the token record is still there
    expect((await t.mcp(c.tokens.access_token, rpc('tools/list'))).status).toBe(401);
    expect((await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id })).body.error).toBe('invalid_grant');
    // and the other way round: the link is fine, the token record is gone
    const u = setup();
    await u.elite();
    const d = await u.connect(['see_food']);
    await u.mock.redis('DEL', `mf:oauth:at:${createHash('sha256').update(d.tokens.access_token).digest('hex')}`);
    expect((await u.mcp(d.tokens.access_token, rpc('tools/list'))).status).toBe(401);
  });
  it('deleting the synced copy ends the assistant too', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    const del = await t.v({ method: 'DELETE', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: MEMBER }) });
    expect(del.status).toBe(200);
    expect((await t.mcp(c.tokens.access_token, rpc('tools/list'))).status).toBe(401);
  });
  it('with ASSISTANTS_NEED_ELITE=true, pausing Elite pauses it: the reads say so in plan words, the writes disappear, nothing is deleted', async () => {
    const t = setup({ env: ELITE_ONLY });
    const el = await t.elite();
    const c = await t.connect(['see_food', 'log_workouts']);
    await t.act('admin.setElite', { token: ADMIN, eliteCode: el, active: false });
    const list = (await t.mcp(c.tokens.access_token, rpc('tools/list'))).body.result.tools.map((x: any) => x.name);
    expect(list).not.toContain('macroforge_log_workout');
    const r = await t.mcp(c.tokens.access_token, rpc('tools/call', { name: 'macroforge_targets', arguments: {} }));
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toContain(NOT_ON_PLAN.agent);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toHaveLength(1);
  });
});

/* ======================= the one switch ======================= */
describe('ASSISTANTS_NEED_ELITE', () => {
  it('"true": Elite required for the connector, the key screen, and every call', async () => {
    const t = setup({ env: ELITE_ONLY });
    await t.push();
    expect((await t.act('member.createAgent', { code: MEMBER, name: 'X', scopes: ['see_food'] })).status).toBe(403);
    expect((await t.act('member.status', { code: MEMBER })).body.assistantsNeedElite).toBe(true);
    const s = await t.start();
    expect((await t.approve(s.pt, ['see_food'])).status).toBe(403);
  });
  it('only "true" (any case, any spacing) turns the Elite rule on; anything else is the open default', async () => {
    for (const [v, want] of [[' TRUE ', true], ['true', true], ['false', false], ['0', false], ['yes', false], ['', false]] as const) {
      const t = setup({ env: { ASSISTANTS_NEED_ELITE: v } });
      await t.push();
      expect((await t.act('member.status', { code: MEMBER })).body.assistantsNeedElite).toBe(want);
    }
  });
  it('default (unset): every member with a synced copy may connect, and pausing Elite does not pause assistants', async () => {
    const t = setup();
    const s0 = await t.start();
    expect((await t.act('connect.account', { t: s0.pt, code: MEMBER })).body.reason).toBe('unknown'); // nothing synced yet
    await t.push();
    expect((await t.act('member.status', { code: MEMBER })).body.assistantsNeedElite).toBe(false);
    const c = await t.connect(['see_food', 'log_workouts']);
    const list = (await t.mcp(c.tokens.access_token, rpc('tools/list'))).body.result.tools.map((x: any) => x.name);
    expect(list).toContain('macroforge_log_workout');
    expect(toolText(await t.mcp(c.tokens.access_token, rpc('tools/call', { name: 'macroforge_targets', arguments: {} }))).dailyTargets.protein).toBe(160);
    expect((await t.act('member.createAgent', { code: MEMBER, name: 'Key', scopes: ['see_food'] })).status).toBe(200);
    // trainers stay Elite either way
    expect((await t.act('member.lookupTrainer', { code: MEMBER, trainerCode: 'TR-AAAA-BBBB' })).status).toBe(403);
  });
});

/* ======================= approving on the phone ======================= */
describe('pairing: the page shows a code, the app approves it', () => {
  it('lookup, approve, then the number typed on the page: only that hands it the way back, once', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start({ name: 'ChatGPT', redirect: CHATGPT_CB });
    const pair = await t.act('connect.pair', { t: s.pt });
    expect(pair.body.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect((await t.act('connect.poll', { t: s.pt })).body.status).toBe('pending');
    expect((await t.act('member.pairLookup', { code: MEMBER, pairCode: 'AAAA-AAAA' })).status).toBe(404);
    const look = await t.act('member.pairLookup', { code: MEMBER, pairCode: pair.body.code.toLowerCase() });
    // nothing proves who holds the page showing the code, so no maker is vouched for (second review, finding 1)
    expect(look.body.client).toMatchObject({ brand: null, company: null, host: 'chatgpt.com', label: 'chatgpt.com', name: 'ChatGPT', viaCode: true });
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'], tz: 'America/Chicago' });
    expect(ok.status).toBe(200);
    expect(ok.body.confirm).toMatch(/^\d{6}$/);
    // the phone names the connector's own connect page, not the address the app is open on
    expect(ok.body.connectAt).toBe('macroforge.club/connect');
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] })).status).toBe(404); // spent
    // approved, yet nothing is connected and the page is not sent on: it is asked for the number
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    expect((await t.act('connect.poll', { t: s.pt })).body).toEqual({ status: 'confirm' });
    const polled = await t.act('connect.confirm', { t: s.pt, number: ok.body.confirm });
    expect(polled.status).toBe(200);
    expect((await t.act('connect.confirm', { t: s.pt, number: ok.body.confirm })).status).toBe(410); // only once
    expect((await t.act('connect.poll', { t: s.pt })).status).toBe(410);
    const agents = (await t.act('member.status', { code: MEMBER })).body.agents;
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ scopes: ['see_food'], connector: { host: 'chatgpt.com', via: 'code' } });
    const back = new URL(polled.body.redirect);
    expect(back.searchParams.get('state')).toBe(s.state);
    const tok = await t.token({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: CHATGPT_CB, code_verifier: s.p.verifier, client_id: s.client.client_id });
    expect(tok.status).toBe(200);
  });
  it('with ASSISTANTS_NEED_ELITE=true, a member without Elite cannot approve from the app either', async () => {
    const t = setup({ env: ELITE_ONLY });
    await t.push();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt });
    const look = await t.act('member.pairLookup', { code: MEMBER, pairCode: pair.body.code });
    expect(look.body).toMatchObject({ allowed: false, message: NOT_ON_PLAN.connect });
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] })).status).toBe(403);
  });
});

/* ======================= the logs ======================= */
describe('nothing secret is ever logged', () => {
  it('a whole flow, with failures, leaves no key, token, code or sync code in any log line', async () => {
    const out: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: any[]) => { out.push(a.map(String).join(' ')); });
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food', 'log_workouts']);
    await t.mcp(c.tokens.access_token, rpc('tools/call', { name: 'macroforge_targets', arguments: {} }));
    await t.mcp('mfat_' + 'x'.repeat(43), rpc('tools/list'));
    await t.token({ grant_type: 'authorization_code', code: c.back.searchParams.get('code')!, redirect_uri: CLAUDE_CB, code_verifier: c.p.verifier, client_id: c.client.client_id });
    const made = await t.act('member.createAgent', { code: MEMBER, name: 'K', scopes: ['see_food'] });
    await t.mcp(made.body.key, rpc('tools/call', { name: 'macroforge_daily_intake', arguments: { date: 'nope' } }));
    // control: the capture works, so the check below can fail
    console.error('capture-check');
    expect(out).toContain('capture-check');
    const all = [...out, ...t.logs].join('\n');
    for (const secret of [MEMBER, c.tokens.access_token, c.tokens.refresh_token, c.back.searchParams.get('code')!, c.pt, made.body.key]) expect(all).not.toContain(secret);
  });
});

/* ======================= fixes from the independent review ======================= */
describe('review fixes', () => {
  const quotaKeys = (t: ReturnType<typeof setup>, what: string) => [...t.mock.kv.keys()].filter((k) => k.startsWith(`mf:eliteq:${what}:`));

  it('1. no unbounded batches: refused on 2025-06-18 and later, at most ten before, run in order', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    const many = (n: number) => Array.from({ length: n }, (_, i) => rpc('tools/list', {}, i + 1));
    expect((await t.mcp(c.tokens.access_token, many(2), { 'mcp-protocol-version': '2025-06-18' })).status).toBe(400);
    expect((await t.mcp(c.tokens.access_token, many(2), { 'mcp-protocol-version': '2025-11-25' })).status).toBe(400);
    expect((await t.mcp(c.tokens.access_token, many(11), { 'mcp-protocol-version': '2025-03-26' })).status).toBe(400);
    const ok = await t.mcp(c.tokens.access_token, many(10), { 'mcp-protocol-version': '2025-03-26' });
    expect(ok.status).toBe(200);
    expect(ok.body.map((r: any) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('1. each assistant has an hourly request budget on /mcp', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    for (let i = 0; i < RATE.mcpPerLink; i++) await t.mcp(c.tokens.access_token, rpc('ping'));
    const over = await t.mcp(c.tokens.access_token, rpc('ping'));
    expect(over.status).toBe(429);
    t.clock.t += 3600 * 1000; // the next hour
    const r = await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id });
    expect((await t.mcp(r.body.access_token, rpc('ping'))).status).toBe(200);
  });

  it('2. an app on an unknown address is stored, and marks its changes, by that address — never by the name it gave', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food', 'log_workouts'], { name: 'Claude', redirect: 'https://evil.example/cb' });
    const agents = (await t.act('member.status', { code: MEMBER })).body.agents;
    expect(agents[0].agent.name).toBe('evil.example');
    const logged = toolText(await t.mcp(c.tokens.access_token, rpc('tools/call', { name: 'macroforge_log_workout', arguments: { title: 'Pull', exercises: [{ name: 'Row', sets: [{ weight: 95, reps: 10 }] }] } })));
    const blob = JSON.parse((await t.v({ method: 'GET', url: `/api/sync?code=${MEMBER}` })).body).data;
    expect(blob.workouts.find((w: any) => w.id === logged.id).loggedBy.name).toBe('evil.example (AI assistant)');
  });

  it('3a. failed registrations do not use up the day’s registrations for everyone', async () => {
    const t = setup();
    for (let i = 0; i < 40; i++) {
      const r = await t.v({ method: 'POST', url: '/oauth/register', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }), ip: `203.0.113.${i}` });
      expect(r.status).toBe(400);
    }
    expect(quotaKeys(t, 'oreg').filter((k) => k.includes(':all:'))).toEqual([]);
    expect((await t.register()).status).toBe(201); // Claude's callback: never counted toward the day's cap
    expect(quotaKeys(t, 'oreg').filter((k) => k.includes(':all:'))).toEqual([]);
    expect((await t.register('https://helper.example/cb', 'Helper')).status).toBe(201);
    expect(quotaKeys(t, 'oreg').filter((k) => k.includes(':all:'))).toHaveLength(1);
  });

  it('3b. junk token requests naming an app cannot lock that app out', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    for (let i = 0; i < 130; i++) {
      await t.v({ method: 'POST', url: '/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: `mfrt_junk${i}`, client_id: c.client.client_id }).toString(), ip: '198.51.100.99' });
    }
    const real = await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id });
    expect(real.status).toBe(200);
  });

  it('5. looking up, approving and turning down pairing codes share one budget; turning down needs an account', async () => {
    const t = setup();
    await t.elite();
    for (let i = 0; i < 30; i++) await t.act('member.pairLookup', { code: MEMBER, pairCode: 'AAAA-AAAA' });
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: 'AAAA-AAAA', scopes: ['see_food'] })).status).toBe(429);
    expect((await t.act('member.pairDeny', { code: MEMBER, pairCode: 'AAAA-AAAA' })).status).toBe(429);
    const u = setup();
    await u.elite();
    const s = await u.start();
    const pair = await u.act('connect.pair', { t: s.pt });
    // a made-up sync code with nothing synced cannot turn a real request down
    expect((await u.act('member.pairDeny', { code: OTHER, pairCode: pair.body.code })).status).toBe(409);
    expect((await u.act('connect.poll', { t: s.pt })).body.status).toBe('pending');
  });

  it('6. one answer per request: the page approves, then the phone is told it was just answered', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt });
    const look = await t.act('member.pairLookup', { code: MEMBER, pairCode: pair.body.code });
    expect(look.status).toBe(200);
    expect((await t.approve(s.pt, ['see_food'])).status).toBe(200);
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] })).status).toBe(404);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toHaveLength(1);
  });

  it('6. while the page is mid-approval (its claim held, the request still pending), the phone cannot approve too', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt });
    await t.mock.redis('SET', KEYS.oauthClaim(createHash('sha256').update(s.pt).digest('hex')), '1');
    const r = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] });
    expect(r.status).toBe(404);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    // and the same for turning it down
    expect((await t.act('member.pairDeny', { code: MEMBER, pairCode: pair.body.code })).status).toBe(404);
  });

  it('6. approved on the phone, then Cancel on the page: nothing was connected, and nothing is', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt });
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] });
    expect(ok.status).toBe(200);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    const deny = await t.act('connect.deny', { t: s.pt });
    expect((await t.act('connect.confirm', { t: s.pt, number: ok.body.confirm })).status).toBe(410); // the number is dead with it
    expect(new URL(deny.body.redirect).searchParams.get('error')).toBe('access_denied');
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    expect((await t.act('connect.poll', { t: s.pt })).status).toBe(410);
  });

  it('6. a page Cancel while the phone is mid-approval is refused rather than reported as nothing shared', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    // the phone's claim, as it stands between claiming and recording its approval
    await t.mock.redis('SET', KEYS.oauthClaim(createHash('sha256').update(s.pt).digest('hex')), '1');
    const deny = await t.act('connect.deny', { t: s.pt });
    expect(deny.status).toBe(409);
    expect(deny.body.reason).toBe('busy');
  });

  it('7. refreshing retires the old pair: the token list stays short, and the old access token stops', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    let rt = c.tokens.refresh_token;
    let at = c.tokens.access_token;
    const first = at;
    for (let i = 0; i < 20; i++) {
      const r = await t.token({ grant_type: 'refresh_token', refresh_token: rt, client_id: c.client.client_id });
      expect(r.status).toBe(200);
      rt = r.body.refresh_token; at = r.body.access_token;
    }
    expect([...(t.mock.sets.get(KEYS.oauthTokensOf(c.linkId)) || [])]).toHaveLength(2);
    expect((await t.mcp(first, rpc('ping'))).status).toBe(401);
    expect((await t.mcp(at, rpc('ping'))).status).toBe(200);
  });

  it('8. a reconnect through another of the app’s addresses shows the new address', async () => {
    const t = setup();
    await t.elite();
    const reg = await t.v({ method: 'POST', url: '/oauth/register', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Helper', redirect_uris: ['https://good.example/cb', 'https://other.example/cb'] }) });
    const client = JSON.parse(reg.body);
    for (const redirect of ['https://good.example/cb', 'https://other.example/cb']) {
      const p = pkce();
      const a = await t.authorize({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: p.challenge, code_challenge_method: 'S256' });
      const pt = new URLSearchParams(new URL(a.location).hash.slice(1)).get('t')!;
      expect((await t.approve(pt, ['see_food'])).status).toBe(200);
    }
    const agents = (await t.act('member.status', { code: MEMBER })).body.agents;
    expect(agents).toHaveLength(1);
    expect(agents[0].connector.host).toBe('other.example');
  });
});

/* ======================= fixes from the second independent review ======================= */
describe('second review fixes', () => {
  const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');

  it('1. a code approved on the phone vouches for no one: no maker, named by its return address, marked as approved with a code', async () => {
    const t = setup();
    await t.elite();
    // anyone can register Claude's name and Claude's real callback, then show a code
    const s = await t.start({ name: 'Claude', redirect: CLAUDE_CB });
    const pair = await t.act('connect.pair', { t: s.pt });
    const look = await t.act('member.pairLookup', { code: MEMBER, pairCode: pair.body.code });
    expect(look.body.client).toMatchObject({ brand: null, company: null, label: 'claude.ai', host: 'claude.ai', name: 'Claude', viaCode: true });
    const said = shareSummary(['see_food'], look.body.client).text;
    expect(said).toContain('whoever has the connect page showing your code open.');
    expect(said).not.toMatch(/Anthropic|Claude|claude\.ai|returns to/); // its return address is not offered as reassurance (review, H1c)
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] });
    expect(ok.status).toBe(200);
    expect((await t.act('connect.confirm', { t: s.pt, number: ok.body.confirm })).status).toBe(200);
    const agents = (await t.act('member.status', { code: MEMBER })).body.agents;
    expect(agents[0].agent.name).toBe('claude.ai');
    expect(agents[0].connector).toEqual({ host: 'claude.ai', via: 'code' });
    // control: the same app approved on the page itself, where the way back is the real callback
    const u = setup();
    await u.elite();
    await u.connect(['see_food']);
    const direct = (await u.act('member.status', { code: MEMBER })).body.agents;
    expect(direct[0].agent.name).toBe('Claude');
    expect(direct[0].connector).toEqual({ host: 'claude.ai' });
  });

  it('2. a registration is kept a day until it is used; tokens keep it for longer', async () => {
    const t = setup();
    await t.elite();
    expect(TTL.clientUnused).toBe(86400);
    expect(RATE.registerPerDay).toBe(20000);
    const c = await t.connect(['see_food']);
    const key = KEYS.oauthClient(c.client.client_id);
    const sets = t.mock.calls.filter((x) => x[0] === 'SET' && x[1] === key);
    expect(sets[0].slice(3)).toEqual(['EX', 86400]);
    // its first tokens mark it as used (authorize may then send errors back to it) and keep it longer
    expect(sets[1].slice(3)).toEqual(['EX', TTL.clientUsed]);
    expect(JSON.parse(sets[1][2]).used).toBe(true);
    // a refresh keeps it longer again without rewriting it
    expect((await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id })).status).toBe(200);
    expect(t.mock.calls.some((x) => x[0] === 'EXPIRE' && x[1] === key && x[2] === TTL.clientUsed)).toBe(true);
    expect(t.mock.calls.filter((x) => x[0] === 'SET' && x[1] === key)).toHaveLength(2);
  });

  it('3. a store failure after the page claims the request leaves no assistant behind, and Approve works again', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    t.failOnce((cmd) => cmd[0] === 'DEL' && cmd[1] === KEYS.oauthRequest(hashOf(s.pt)));
    expect((await t.approve(s.pt, ['see_food'])).status).toBe(500);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    expect(t.mock.kv.has(KEYS.oauthClaim(hashOf(s.pt)))).toBe(false);
    const again = await t.approve(s.pt, ['see_food']);
    expect(again.status).toBe(200);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toHaveLength(1);
  });

  it('3. the same on the phone: nothing is left half-made and the page can still approve', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt });
    t.failOnce((cmd) => cmd[0] === 'SET' && cmd[1] === KEYS.oauthRequest(hashOf(s.pt)) && String(cmd[2]).includes('"confirm"'));
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] })).status).toBe(500);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    expect((await t.act('connect.poll', { t: s.pt })).body.status).toBe('pending');
    expect((await t.approve(s.pt, ['see_food'])).status).toBe(200);
  });

  it('4. a phone answer landing while the page changes its code is turned away, never written over', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const first = await t.act('connect.pair', { t: s.pt });
    let phone: any = null;
    // the phone approves the old code at the moment the page is replacing it
    t.before((cmd) => cmd[0] === 'DEL' && cmd[1] === KEYS.oauthPair(hashOf(first.body.code)), async () => {
      phone = await t.act('member.pairApprove', { code: MEMBER, pairCode: first.body.code, scopes: ['see_food'] });
    });
    const second = await t.act('connect.pair', { t: s.pt });
    expect(second.status).toBe(200);
    expect(phone.status).toBe(404);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    expect((await t.act('connect.poll', { t: s.pt })).body.status).toBe('pending');
    expect(t.mock.kv.has(KEYS.oauthClaim(hashOf(s.pt)))).toBe(false); // released
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: second.body.code, scopes: ['see_food'] })).status).toBe(200);
    expect((await t.act('connect.poll', { t: s.pt })).body.status).toBe('confirm');
  });

  it('4. while the phone holds the request, asking for a new code is refused as busy', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    await t.mock.redis('SET', KEYS.oauthClaim(hashOf(s.pt)), '1');
    const r = await t.act('connect.pair', { t: s.pt });
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe('busy');
  });

  it('5. a rotated-away refresh token is remembered for a week, not for the token’s whole life', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    expect((await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id })).status).toBe(200);
    const mark = t.mock.calls.find((x) => x[0] === 'SET' && x[1] === KEYS.oauthRefreshUsed(hashOf(c.tokens.refresh_token)))!;
    expect(mark.slice(3)).toEqual(['NX', 'EX', 7 * 86400]);
    // a replay inside the window still cuts the assistant off
    expect((await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id })).status).toBe(400);
    expect((await t.mcp(c.tokens.access_token, rpc('ping'))).status).toBe(401);
  });

  it('6. ASCII and address look-alikes are caught too', () => {
    for (const name of ['CIaude', 'C1aude', 'OpenAl', 'Anthroplc', 'Chat GPT', 'MacroForge']) {
      expect(describeClient({ name }, 'https://evil.example/cb')).toMatchObject({ mismatch: true, label: 'evil.example' });
    }
    for (const uri of ['https://claude.ai.example.com/cb', 'https://claude-ai.app/cb', 'https://openai-connect.example/cb', 'https://\u0441laude.app/cb']) {
      const v = describeClient({}, uri);
      expect(v.mismatch).toBe(true);
      expect(v.brand).toBeNull();
      expect(v.label).toBe(new URL(uri).host); // an international name is shown in its xn-- form, never as look-alike letters
    }
    expect(describeClient({}, 'https://\u0441laude.app/cb').label).toMatch(/^xn--/);
    // controls: an ordinary app is not flagged; a loopback program is not either
    expect(describeClient({ name: 'Meal Helper' }, 'https://helper.example/cb').mismatch).toBe(false);
    expect(describeClient({ name: 'Claude Code' }, 'http://127.0.0.1:4000/cb').mismatch).toBe(false);
  });

  it('7. the maker is named only for the exact callback; another page on the same site is just its address', () => {
    expect(describeClient({ name: 'Claude' }, CLAUDE_CB)).toMatchObject({ brand: 'Claude', company: 'Anthropic', label: 'Claude', mismatch: false });
    expect(describeClient({ name: 'ChatGPT' }, CHATGPT_CB)).toMatchObject({ brand: 'ChatGPT', company: 'OpenAI', label: 'ChatGPT' });
    for (const uri of ['https://claude.ai/somewhere/else', `${CLAUDE_CB}?next=x`, 'https://chatgpt.com/', `${CHATGPT_CB}/`]) {
      expect(describeClient({ name: 'Claude' }, uri)).toMatchObject({ brand: null, company: null, label: new URL(uri).host, mismatch: false });
    }
  });
});

/* ======================= "Plan my week" through the connector ======================= */
describe('plan my week, from an assistant', () => {
  const call = async (t: any, bearer: string, name: string, args: any = {}) => t.mcp(bearer, rpc('tools/call', { name, arguments: args }));
  const out = (r: any) => JSON.parse(r.body.result.content[0].text);
  const errText = (r: any) => { expect(r.body.result.isError).toBe(true); return r.body.result.content[0].text as string; };
  const blobOf = async (t: any) => JSON.parse((await t.v({ method: 'GET', url: `/api/sync?code=${MEMBER}` })).body);
  const pushData = async (t: any, data: any, baseRev = 0) => {
    const r = await t.v({ method: 'POST', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: MEMBER, baseRev, data }) });
    expect(r.status).toBe(200);
  };
  const withKitchen = () => ({
    ...payload(),
    pantry: [{ id: 'p1', name: 'Oats (dry)', qty: 1000, unitLabel: 'g', category: 'Grains' }],
    plan: [
      { id: 'old-in', date: '2026-12-13', meal: 'dinner', name: 'Leftover chili', servings: 1, protein: 30, carbs: 40, fat: 12 },
      { id: 'old-out', date: '2026-12-25', meal: 'dinner', name: 'Holiday ham', servings: 1, protein: 30, carbs: 5, fat: 20 },
    ],
    groceries: [
      { id: 'mine', name: 'Coffee', category: 'Beverages', qty: 1, checked: false },
      { id: 'w-old', name: 'Old week item', category: 'Produce', qty: 1, checked: false, source: 'week', weekOf: TODAY },
      { id: 'w-ticked', name: 'Bought week item', category: 'Produce', qty: 1, checked: true, source: 'week', weekOf: TODAY },
    ],
  });
  const ALL = ['see_food', 'see_groceries', 'see_plan', 'plan_week'];

  it('the tools say what they do: planning and swapping only read; saving replaces; all three only with "Plan your week"', async () => {
    const t = setup();
    await t.push();
    const tools = (await t.mcp((await t.connect(['see_food'])).tokens.access_token, rpc('tools/list'))).body.result.tools;
    const names = tools.map((x: any) => x.name);
    for (const n of ['macroforge_plan_week', 'macroforge_swap_meal', 'macroforge_save_week']) expect(names).not.toContain(n);
    const u = setup();
    await u.push();
    const byName = new Map((await u.mcp((await u.connect(['plan_week'])).tokens.access_token, rpc('tools/list'))).body.result.tools.map((x: any) => [x.name, x]));
    for (const n of ['macroforge_plan_week', 'macroforge_swap_meal']) expect((byName.get(n) as any).annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    expect((byName.get('macroforge_save_week') as any).annotations).toEqual({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
  });

  it('plans a week to the member’s own targets, the same week the app’s planner builds, and saves nothing', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'plan_week']);
    const before = await blobOf(t);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week', { budget: 100, priorities: ['protein'] }));
    expect(w.start).toBe(TODAY);
    expect(w.days).toHaveLength(7);
    expect(w.targetsPerDay).toMatchObject({ protein: 160, carbs: 220, fat: 60, source: 'the member\'s own' });
    expect(w.week).toMatch(/^wk1\./);
    expect(w.shoppingList.total).toMatch(/^About \$\d+/);
    expect(w.shoppingList.byAisle.length).toBeGreaterThan(0);
    expect(w.shoppingList.prices).toMatch(/items? · US average prices/);
    // the app's own planner, on the same answers and targets
    const app = tsWeek.buildWeek({ goals: { protein: 160, carbs: 220, fat: 60 }, slots: slotsOf([]), startDate: TODAY, days: 7, budget: 100, priorities: ['protein'], never: [], kitchen: tsWeek.DEFAULT_KITCHEN, basics: false, pantry: [], lastWeek: [] } as any);
    expect(w.days.flatMap((d: any) => d.meals.map((m: any) => m.dish))).toEqual(app.meals.map((m: any) => (m.recipeId ? m.name : null)));
    expect(w.shoppingList.total).toBe(tsWeek.budgetLine(app.budget));
    expect(w.budget.line).toBe(tsWeek.budgetLine(app.budget));
    expect(await blobOf(t)).toEqual(before); // nothing saved
  });

  it('without the targets shared it plans to the stated default day; without the pantry shared it leaves nothing off', async () => {
    const t = setup();
    await pushData(t, withKitchen());
    const c = await t.connect(['see_weight', 'plan_week']);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week'));
    expect(w.targetsPerDay).toMatchObject({ protein: 125, carbs: 225, fat: 67, source: 'MacroForge\'s default day' });
    expect(w.notes.join(' ')).toMatch(/not shared with this assistant, so this week aims at MacroForge's default day: 125 g protein, 225 g carbs and 67 g fat/);
    expect(w.notes.join(' ')).toMatch(/shopping list and pantry are not shared/);
    expect(w.shoppingList.alreadyHave).toBeUndefined();
    expect(w.days[0].meals.every((m: any) => !('mealName' in m))).toBe(true);
    // with both shared: their targets, and the oats in the pantry come off the list
    const u = setup();
    await pushData(u, withKitchen());
    const d = await u.connect(['see_food', 'see_groceries', 'plan_week']);
    const v = out(await call(u, d.tokens.access_token, 'macroforge_plan_week'));
    expect(v.targetsPerDay.protein).toBe(160);
    if (v.days.some((day: any) => day.meals.some((m: any) => /oat/i.test(m.dish || '')))) expect(v.shoppingList.alreadyHave.join(' ')).toMatch(/Oats/);
  });

  it('swaps one meal and leaves the rest; a preference is looked for in the dish', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'plan_week']);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week'));
    const day = w.days[1].date;
    const s = out(await call(t, c.tokens.access_token, 'macroforge_swap_meal', { week: w.week, day, meal: 'lunch' }));
    const lunch = (x: any) => x.days[1].meals.find((m: any) => m.meal === 'lunch').dish;
    expect(lunch(s)).not.toBe(lunch(w));
    expect(s.days[0]).toEqual(w.days[0]);
    expect(s.week).not.toBe(w.week);
    const e = out(await call(t, c.tokens.access_token, 'macroforge_swap_meal', { week: s.week, day, meal: 'breakfast', prefer: 'eggs' }));
    const br = e.days[1].meals.find((m: any) => m.meal === 'breakfast');
    const lib = tsWeek.WEEK_RECIPES.find((r: any) => r.name === br.dish)!;
    expect(/egg/i.test([lib.name, ...lib.items.map((i: any) => i[0])].join(' ')) || e.notes.some((n: string) => /Nothing matching "eggs"/.test(n))).toBe(true);
    expect(errText(await call(t, c.tokens.access_token, 'macroforge_swap_meal', { week: s.week, day: '2027-03-01', meal: 'lunch' }))).toMatch(/day must be one of this week's dates/);
    expect(errText(await call(t, c.tokens.access_token, 'macroforge_swap_meal', { week: s.week, day, meal: 'brunch' }))).toMatch(/meal must be one of/);
  });

  it('saves exactly what the app’s Save writes, marked as the assistant’s, replacing only those seven days', async () => {
    const t = setup();
    await pushData(t, withKitchen());
    const c = await t.connect(ALL);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week', { budget: 120 }));
    const saved = out(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: w.week }));
    expect(saved).toMatchObject({ saved: true, start: TODAY, end: '2026-12-18' });
    const blob = (await blobOf(t)).data;
    const label = 'Claude (AI assistant)';
    const ours = blob.plan.filter((e: any) => e.source === 'week');
    expect(ours).toHaveLength(saved.plannedMeals);
    expect(ours.every((e: any) => e.loggedBy && e.loggedBy.name === label && e.loggedBy.agent === true)).toBe(true);
    expect(blob.plan.find((e: any) => e.id === 'old-in')).toBeUndefined(); // in those seven days: replaced
    expect(blob.plan.find((e: any) => e.id === 'old-out')).toBeTruthy(); // after them: kept
    const rows = blob.groceries.filter((g: any) => g.source === 'week' && !g.checked);
    expect(rows).toHaveLength(saved.shoppingItems);
    expect(rows.every((g: any) => g.weekOf === TODAY && g.loggedBy.name === label)).toBe(true);
    expect(blob.groceries.find((g: any) => g.id === 'w-old')).toBeUndefined(); // the earlier unticked row for this week: replaced
    expect(blob.groceries.find((g: any) => g.id === 'w-ticked')).toBeTruthy(); // ticked: kept
    expect(blob.groceries.find((g: any) => g.id === 'mine')).toBeTruthy();
    expect(blob.settings.week).toEqual({ ...w.answers, asked: true });
    // the app's own save of the same week, ids and labels aside
    const app = tsWeek.buildWeek({ goals: { protein: 160, carbs: 220, fat: 60 }, slots: slotsOf([]), startDate: TODAY, days: 7, ...w.answers, pantry: withKitchen().pantry, lastWeek: [] } as any);
    let n = 0;
    const m = tsWeek.materialize(app, { foods: [], recipes: [], idFn: () => `r${n++}` });
    const strip = (x: any) => { const { id, refId, loggedBy, ...rest } = x; return rest; };
    expect(ours.map(strip)).toEqual(tsWeek.toPlanEntries(app, m.recipeIdFor).map(strip));
    expect(rows.map(strip)).toEqual(tsWeek.toGroceryRows(app, () => 'g').map(strip));
    expect(blob.recipes.map((r: any) => r.lib).sort()).toEqual(m.recipes.map((r: any) => r.lib).sort());
    // a planned meal points at a recipe now in the member's own library
    for (const e of ours) expect(blob.recipes.some((r: any) => r.id === e.refId && r.lib === e.lib)).toBe(true);
  });

  it('planning and saving need their tick, a save spends one of the day’s changes, and saving the same week again replaces it', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food']);
    expect(errText(await call(t, c.tokens.access_token, 'macroforge_plan_week'))).toMatch(/Plan your week/);
    const w = { week: encodeToken({ start: TODAY, given: {}, swaps: [], digest: '0'.repeat(16) }) };
    expect(errText(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: w.week }))).toMatch(/Plan your week/);
    const u = setup();
    await u.push();
    const d = await u.connect(['plan_week']);
    const v = out(await call(u, d.tokens.access_token, 'macroforge_plan_week'));
    out(await call(u, d.tokens.access_token, 'macroforge_save_week', { week: v.week }));
    out(await call(u, d.tokens.access_token, 'macroforge_save_week', { week: v.week }));
    const blob = (await blobOf(u)).data;
    expect(blob.plan.filter((e: any) => e.source === 'week')).toHaveLength(v.days.flatMap((x: any) => x.meals).filter((m: any) => m.dish).length);
    expect(blob.groceries.filter((g: any) => g.source === 'week')).toHaveLength(v.shoppingList.items);
    expect(u.mock.kv.get(KEYS.quota('twrite', d.linkId, TODAY))).toBe('2');
  });

  it('a forged or edited week token can’t write anything the planner didn’t build', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'plan_week']);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week'));
    const body = JSON.parse(Buffer.from(w.week.slice(4), 'base64url').toString('utf8'));
    const tok = (o: any) => `wk1.${Buffer.from(JSON.stringify(o)).toString('base64url')}`;
    const before = await blobOf(t);
    const otherId = tsWeek.WEEK_RECIPES.find((r: any) => r.meals.includes('dinner'))!.id;
    // rows or meals smuggled in, answers the app would not allow, a swap to an unknown dish, a token
    // without the digest of the week it showed, or junk: refused, and nothing written
    const INVALID = /That week token isn’t valid/;
    const noDigest = { ...body }; delete noDigest.h;
    for (const [bad, says] of [
      [tok({ ...body, rows: [{ name: 'Forged item' }], meals: [{ name: 'Forged meal' }] }), INVALID],
      [tok(noDigest), INVALID],
      [tok({ ...body, a: { ...body.a, never: ['peanuts'] } }), INVALID], // only the planner's own values, never raw words
      [tok({ ...body, a: { ...body.a, extra: 1 } }), INVALID],
      [tok({ ...body, w: [[3, otherId, 'x']] }), INVALID],
      [tok({ ...body, w: [[-1, otherId]] }), INVALID],
      [tok({ ...body, w: [[1.5, otherId]] }), INVALID],
      [tok({ ...body, w: Array.from({ length: 61 }, () => [0, otherId]) }), INVALID],
      [tok({ ...body, a: { ...body.a, budget: 999999 } }), INVALID],
      [tok({ ...body, a: { ...body.a, priorities: ['anything'] } }), INVALID],
      [tok({ ...body, w: [[3, ['not-a-recipe']]] }), INVALID],
      [tok({ ...body, h: 'zz' }), INVALID],
      ['wk1.%%%', INVALID], ['not a token', INVALID], [w.week.slice(0, -4), INVALID],
      [tok({ ...body, w: [[180, otherId]] }), /doesn’t match this member’s meals/],
      [tok({ ...body, w: [[0, tsWeek.WEEK_RECIPES.find((r: any) => !r.meals.includes('breakfast'))!.id]] }), /doesn’t match what the planner can build now/],
      [tok({ ...body, s: '2031-01-01' }), /outside the dates MacroForge plans/],
      [tok({ ...body, s: '2026-02-30' }), INVALID], // not a real date
    ] as [string, RegExp][]) {
      const rev = (await blobOf(t)).rev;
      expect(errText(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: bad }))).toMatch(says);
      expect((await blobOf(t)).rev).toBe(rev);
    }
    // a different week than the one shown (the digest no longer matches): refused
    expect(errText(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: tok({ ...body, a: { ...body.a, budget: 60 } }) }))).toMatch(/changed since that week was planned/);
    expect((await blobOf(t)).rev).toBe(before.rev);
    // control: the token as it was handed out saves
    expect(out(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: w.week })).saved).toBe(true);
    expect((await blobOf(t)).rev).toBeGreaterThan(before.rev);
  });

  it('if the member’s targets change after planning, saving the old week is refused and says to plan again', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'plan_week']);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week'));
    const cur = await blobOf(t);
    await pushData(t, { ...cur.data, settings: { ...cur.data.settings, goals: { protein: '200', carbs: '150', fat: '70' }, goalsAt: '2026-12-12T16:00:00.000Z' } }, cur.rev);
    expect(errText(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: w.week }))).toMatch(/changed since that week was planned/);
    const again = out(await call(t, c.tokens.access_token, 'macroforge_plan_week'));
    expect(again.targetsPerDay.protein).toBe(200);
    expect(out(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: again.week })).saved).toBe(true);
  });
  it('the server itself refuses a save without the "Plan your week" tick, whatever the tool layer does', async () => {
    const t = setup();
    await t.push();
    const made = await t.act('member.createAgent', { code: MEMBER, name: 'Helper', scopes: ['see_food'], tz: 'America/Chicago' });
    // planning and swapping are refused too: they read the planner answers (security review, L3)
    const refused = await t.act('agent.planWeek', { key: made.body.key, today: TODAY });
    expect([refused.status, refused.body.reason]).toEqual([403, 'scope']);
    const swap = await t.act('agent.swapMeal', { key: made.body.key, week: 'wk1.x', day: TODAY, meal: 'lunch', today: TODAY });
    expect([swap.status, swap.body.reason]).toEqual([403, 'scope']);
    const planner = await t.act('member.createAgent', { code: MEMBER, name: 'Planner0', scopes: ['plan_week'], tz: 'America/Chicago' });
    const plan = await t.act('agent.planWeek', { key: planner.body.key, today: TODAY });
    expect(plan.status).toBe(200);
    const rev = JSON.parse((await t.v({ method: 'GET', url: `/api/sync?code=${MEMBER}` })).body).rev;
    const save = await t.act('agent.saveWeek', { key: made.body.key, week: plan.body.week, today: TODAY });
    expect(save.status).toBe(403);
    expect(save.body.reason).toBe('scope');
    expect(JSON.parse((await t.v({ method: 'GET', url: `/api/sync?code=${MEMBER}` })).body).rev).toBe(rev);
    // control: with the tick, the same call saves
    const ok = await t.act('member.createAgent', { code: MEMBER, name: 'Planner', scopes: ['see_food', 'plan_week'], tz: 'America/Chicago' });
    const plan2 = await t.act('agent.planWeek', { key: ok.body.key, today: TODAY });
    expect((await t.act('agent.saveWeek', { key: ok.body.key, week: plan2.body.week, today: TODAY })).status).toBe(200);
  });
});

/* ===== "plan my week": what the adversarial review of 12 Dec 2026 found ===== */
describe('plan my week: the review fixes', () => {
  const call = async (t: any, bearer: string, name: string, args: any = {}) => t.mcp(bearer, rpc('tools/call', { name, arguments: args }));
  const out = (r: any) => { expect(r.body.result.isError).toBeFalsy(); return JSON.parse(r.body.result.content[0].text); };
  const errText = (r: any) => { expect(r.body.result.isError).toBe(true); return r.body.result.content[0].text as string; };
  const blobOf = async (t: any) => JSON.parse((await t.v({ method: 'GET', url: `/api/sync?code=${MEMBER}` })).body);
  const pushData = async (t: any, data: any, baseRev = 0) => {
    const r = await t.v({ method: 'POST', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: MEMBER, baseRev, data }) });
    expect(r.status).toBe(200);
  };
  const FOOD = new Map(WEEK_FOODS.map((f: any) => [f.name, f]));
  const RECIPE = new Map(tsWeek.WEEK_RECIPES.map((r: any) => [r.name, r]));
  const dishes = (w: any) => w.days.flatMap((d: any) => d.meals.map((m: any) => m.dish)).filter(Boolean);
  const ingredients = (w: any) => dishes(w).flatMap((d: string) => (RECIPE.get(d) as any).items.map((i: any) => FOOD.get(i[0]) as any));
  const withGroup = (w: any, g: string) => ingredients(w).filter((f: any) => (f.groups || []).includes(g)).map((f: any) => f.name);
  const named = (w: any, n: string) => ingredients(w).filter((f: any) => f.name === n).map((f: any) => f.name);
  const CHIPS = new Set([...tsWeek.NEVER_GROUPS.map((g: any) => g.id), ...WEEK_FOODS.map((f: any) => f.name)]);
  const settingsWith = (week: any) => ({ ...payload(), settings: { ...payload().settings, week } });

  it('"never": everyday words are read the cautious way and shown, an unknown word is refused, and the save stores the app’s own chips', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'plan_week']);
    // control: with nothing left out, the default week has these foods in it
    const plain = out(await call(t, c.tokens.access_token, 'macroforge_plan_week'));
    expect(withGroup(plain, 'egg').length + withGroup(plain, 'treenut').length + named(plain, 'Chicken breast').length).toBeGreaterThan(0);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week', { never: ['peanuts', 'Tree nuts', 'eggs', 'chicken'] }));
    for (const g of ['peanut', 'treenut', 'egg']) expect(withGroup(w, g)).toEqual([]);
    expect([...named(w, 'Chicken breast'), ...named(w, 'Chicken thigh')]).toEqual([]);
    expect(w.notes.join(' ')).toContain('Never, as read: "peanuts" means Peanuts (food group); "Tree nuts" means Tree nuts (food group); "eggs" means Eggs (food group); "chicken" means Chicken breast, Chicken thigh.');
    expect(w.answers.never).toEqual(['peanut', 'treenut', 'egg', 'Chicken breast', 'Chicken thigh']);
    // a word the recipes don't know is refused, with the words they do know
    const e = errText(await call(t, c.tokens.access_token, 'macroforge_plan_week', { never: ['peanuts', 'cilantro'] }));
    expect(e).toMatch(/no food or food group called "cilantro", so it can't be left out by that name/);
    expect(e).toMatch(/peanut, treenut/);
    expect(errText(await call(t, c.tokens.access_token, 'macroforge_plan_week', { never: ['constructor'] }))).toMatch(/no food or food group called "constructor"/);
    // saved as the app's chips store them, so the member sees each one ticked and can untick it
    out(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: w.week }));
    const kept = (await blobOf(t)).data.settings.week.never;
    expect(kept).toEqual(['peanut', 'treenut', 'egg', 'Chicken breast', 'Chicken thigh']);
    for (const v of kept) expect(CHIPS.has(v)).toBe(true);
  });

  it('"never" reads the cautious way for compound names, and a member’s long or repeated never-list loses nothing', async () => {
    expect(readNever('berries')).toEqual(['Blueberries', 'Strawberries', 'Frozen berries']);
    const t = setup();
    // 100 repeats of junk first, then the entries that matter: none may fall off, before or after a save
    await pushData(t, settingsWith({ never: [...Array(100).fill('zz'), 'peanut', ...Array(100).fill('peanut'), 'egg'], basics: 1, asked: true }));
    const c = await t.connect(['see_food', 'plan_week']);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week', { never: ['berries'] }));
    expect(w.answers.basics).toBe(true); // read as the app reads it (!!basics)
    expect(withGroup(w, 'peanut')).toEqual([]);
    expect(withGroup(w, 'egg')).toEqual([]);
    expect([...named(w, 'Blueberries'), ...named(w, 'Strawberries'), ...named(w, 'Frozen berries')]).toEqual([]);
    out(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: w.week }));
    expect((await blobOf(t)).data.settings.week.never).toEqual(['zz', 'peanut', 'egg', 'Blueberries', 'Strawberries', 'Frozen berries']);
  });

  it('the member’s own planner answers: read only with "Plan your week", and then all of them; an assistant can add to the never-list but never empty it', async () => {
    const mine = { never: ['peanut', 'treenut'], kitchen: ['stovetop'], budget: 90, priorities: ['budget'], basics: false, asked: true };
    const t = setup();
    await pushData(t, settingsWith(mine));
    // control: the same member without those answers gets nuts, and an oven dish, in the default week
    const u = setup();
    await u.push();
    const plain = out(await call(u, (await u.connect(['see_food', 'plan_week'])).tokens.access_token, 'macroforge_plan_week'));
    expect(withGroup(plain, 'peanut').length + withGroup(plain, 'treenut').length).toBeGreaterThan(0);
    expect(dishes(plain).some((d: string) => !(RECIPE.get(d) as any).needs.every((a: string) => a === 'stovetop'))).toBe(true);
    // without "Plan your week" nothing is planned, so nothing of their answers reaches the assistant, not even by what a week leaves out (review, L3)
    const seeOnly = await t.connect(['see_food', 'log_workouts']);
    const refused = errText(await call(t, seeOnly.tokens.access_token, 'macroforge_plan_week'));
    expect(refused).toMatch(/Plan your week/);
    expect(refused).not.toMatch(/peanut|treenut|stovetop|90/);
    // with it: all their answers, the assistant's never added to theirs
    const planner = await t.connect(['see_food', 'plan_week']);
    const w2 = out(await call(t, planner.tokens.access_token, 'macroforge_plan_week', { never: ['salmon'] }));
    expect(w2.answers).toEqual({ budget: 90, priorities: ['budget'], never: ['peanut', 'treenut', 'Salmon'], kitchen: ['stovetop'], basics: false });
    expect(dishes(w2).every((d: string) => (RECIPE.get(d) as any).needs.every((a: string) => a === 'stovetop'))).toBe(true);
    expect(w2.budget.limit).toBe(90);
    // an answer it gives wins for that answer only; its save keeps the member's never-list
    const w3 = out(await call(t, planner.tokens.access_token, 'macroforge_plan_week', { budget: 0, kitchen: ['stovetop', 'oven'], never: [] }));
    expect(w3.answers).toMatchObject({ budget: null, kitchen: ['stovetop', 'oven'], never: ['peanut', 'treenut'], priorities: ['budget'] });
    out(await call(t, planner.tokens.access_token, 'macroforge_save_week', { week: w3.week }));
    expect((await blobOf(t)).data.settings.week).toEqual({ budget: null, priorities: ['budget'], never: ['peanut', 'treenut'], kitchen: ['stovetop', 'oven'], basics: false, asked: true });
    // and if the member changes their own answers after planning, that week is not saved
    const cur = await blobOf(t);
    await pushData(t, { ...cur.data, settings: { ...cur.data.settings, week: { ...mine, never: ['peanut', 'treenut', 'soy'] } } }, cur.rev);
    expect(errText(await call(t, planner.tokens.access_token, 'macroforge_save_week', { week: w3.week }))).toMatch(/changed since that week was planned/);
  });

  it('swapping one meal again and again goes the way the app’s swap button does, all the way round, and the token stays small', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'plan_week']);
    // a stovetop-only kitchen has few enough dinners for the swaps to go all the way round
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week', { kitchen: ['stovetop'] }));
    const day = w.days[2].date;
    // the app's own swap button (src/core/WeekPlanner.jsx swap()), pressed on the same week
    let week = tsWeek.buildWeek({ goals: { protein: 160, carbs: 220, fat: 60 }, slots: slotsOf([]), startDate: TODAY, days: 7, budget: null, priorities: [], never: [], kitchen: ['stovetop'], basics: false, pantry: [], lastWeek: [] } as any);
    expect(w.days.flatMap((d: any) => d.meals.map((m: any) => m.dish))).toEqual(week.meals.map((m: any) => (m.recipeId ? m.name : null)));
    const i = week.meals.findIndex((m: any) => m.date === day && m.kind === 'dinner');
    let seen: string[] = [];
    const app: string[] = [];
    for (let k = 0; k < 20; k++) {
      const ex = seen;
      let next = tsWeek.swapMeal(week, i, ex);
      let over = false;
      if (!next && ex.length) { next = tsWeek.swapMeal(week, i, []); over = true; }
      if (!next) break;
      seen = [...(over ? [] : ex), week.meals[i].recipeId!];
      week = next;
      app.push(next.meals[i].name);
    }
    let tok = w.week;
    const ours: string[] = [];
    for (let k = 0; k < app.length; k++) {
      const s = out(await call(t, c.tokens.access_token, 'macroforge_swap_meal', { week: tok, day, meal: 'dinner' }));
      ours.push(s.days[2].meals.find((m: any) => m.meal === 'dinner').dish);
      tok = s.week;
    }
    expect(ours).toEqual(app);
    expect(new Set(app).size).toBeLessThan(app.length); // it went all the way round at least once
    expect(tok.length).toBeLessThan(1200);
    // the largest token the limits allow still fits under the limit both sides enforce
    const worst = encodeToken({
      start: '2026-12-12',
      given: { budget: 1999.99, priorities: tsWeek.PRIORITIES.map((p: any) => p.id), never: [...CHIPS], kitchen: tsWeek.APPLIANCES.map((a: any) => a.id), basics: true },
      swaps: Array.from({ length: WEEK_LIMITS.swaps }, () => [199, tsWeek.WEEK_RECIPES.map((r: any) => r.id).sort((a: string, b: string) => b.length - a.length)[0]]),
      digest: 'f'.repeat(16),
    });
    expect(worst.length).toBeLessThan(WEEK_LIMITS.tokenChars);
    expect(decodeToken(worst).error).toBeUndefined();
    expect(WEEK_TOKEN_CHARS).toBe(WEEK_LIMITS.tokenChars);
  });

  it('every save attempt spends a read, refused or not; a new week counts toward the day’s new weeks, not item by item; saving the same week again isn’t counted', async () => {
    const t = setup();
    await t.push();
    // the raw API with a key, so the only reads counted are the week calls' own
    const made = await t.act('member.createAgent', { code: MEMBER, name: 'Counter', scopes: ['see_food', 'plan_week', 'add_shopping'], tz: 'UTC' });
    const key = made.body.key;
    const linkId = made.body.agent.linkId;
    const count = (kind: string) => Number(t.mock.kv.get(KEYS.quota(kind, linkId, TODAY)) || 0);
    const act = (action: string, body: any) => t.act(action, { key, today: TODAY, ...body });
    const w = (await act('agent.planWeek', {})).body;
    expect(count('read')).toBe(1);
    const body = JSON.parse(Buffer.from(w.week.slice(4), 'base64url').toString('utf8'));
    const wrong = `wk1.${Buffer.from(JSON.stringify({ ...body, h: '0'.repeat(16) })).toString('base64url')}`;
    for (let k = 0; k < 3; k++) expect((await act('agent.saveWeek', { week: wrong })).status).toBe(409);
    expect([count('read'), count('twrite'), count('tweeks')]).toEqual([4, 0, 0]);
    // items added by hand first: the week's list still saves on top of them, and isn't counted item by item
    expect((await act('agent.addShopping', { items: Array.from({ length: 10 }, (_, k) => ({ name: `Hand ${k}` })) })).status).toBe(200);
    expect((await act('agent.saveWeek', { week: w.week })).status).toBe(200);
    expect([count('titems'), count('tweeks')]).toEqual([10, 1]);
    expect((await act('agent.saveWeek', { week: w.week })).status).toBe(200);
    expect(count('tweeks')).toBe(1); // the same week again: its rows replaced, none added, not a new week
    // new weeks up to the day's allowance, then refused with nothing written
    const starts = Array.from({ length: LIMITS.weekSavesPerDay }, (_, k) => basics.addDays(TODAY, 7 * (k + 1)));
    for (const s of starts.slice(0, LIMITS.weekSavesPerDay - 1)) {
      const p = (await act('agent.planWeek', { start: s })).body;
      expect((await act('agent.saveWeek', { week: p.week })).status).toBe(200);
    }
    expect(count('tweeks')).toBe(LIMITS.weekSavesPerDay);
    const extra = (await act('agent.planWeek', { start: starts[LIMITS.weekSavesPerDay - 1] })).body;
    const rev = (await blobOf(t)).rev;
    const refused = await act('agent.saveWeek', { week: extra.week });
    expect(refused.status).toBe(429);
    expect(refused.body.error).toBe(`That’s today’s ${LIMITS.weekSavesPerDay} new weeks for this assistant. Saving a week it already saved still works; new weeks again tomorrow.`);
    expect((await blobOf(t)).rev).toBe(rev);
    expect(count('tweeks')).toBe(LIMITS.weekSavesPerDay);
    // a week already saved still saves
    expect((await act('agent.saveWeek', { week: w.week })).status).toBe(200);
  });

  it('with "Plan your week" it says what a save would replace and where the member’s saved weeks end; without it, no planning at all', async () => {
    const t = setup();
    const saved = ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'].map((date, k) => ({ id: `p${k}`, date, meal: 'dinner', name: 'Their dinner', servings: 1, protein: 30, carbs: 30, fat: 10, source: 'week' }));
    await pushData(t, { ...payload(), plan: saved });
    const p = await t.connect(['see_food', 'plan_week']);
    const w = out(await call(t, p.tokens.access_token, 'macroforge_plan_week'));
    expect(w.notes).toContain('Saving this week replaces the 4 meals already planned from 2026-12-12 to 2026-12-18. Tell the member before saving.');
    expect(w.notes).toContain('A week the member saved runs through 2026-12-15; the days after it start 2026-12-16.');
    const s = out(await call(t, p.tokens.access_token, 'macroforge_save_week', { week: w.week }));
    expect(s.replacedMeals).toBe(4);
    const q = await t.connect(['see_food']);
    const v = errText(await call(t, q.tokens.access_token, 'macroforge_plan_week'));
    expect(v).not.toMatch(/already planned|runs through|Nothing is planned|2026-12-15/);
    // and with it, nothing about saved days outside the seven it would replace
    const later = out(await call(t, p.tokens.access_token, 'macroforge_plan_week', { start: '2026-12-26' }));
    expect(later.notes.join(' ')).not.toMatch(/runs through|already planned/);
    expect(later.notes).toContain('Nothing is planned yet from 2026-12-26 to 2027-01-01.');
  });

  it('last week’s dishes count only from the days "Your meal plan" shows', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'see_plan', 'plan_week']);
    const at = async (start: string) => dishes(out(await call(t, c.tokens.access_token, 'macroforge_plan_week', { start })));
    const near = await at('2026-12-20');
    const far = await at('2027-01-30');
    const lib = (name: string) => (tsWeek.WEEK_RECIPES.find((r: any) => r.name === name) as any).id;
    const entry = (date: string, name: string) => ({ id: `e${date}`, date, meal: 'dinner', name, servings: 1, protein: 1, carbs: 1, fat: 1, lib: lib(name) });
    const cur = await blobOf(t);
    await pushData(t, { ...cur.data, plan: [entry('2026-12-15', near[0]), entry('2027-01-25', far[0])] }, cur.rev);
    // inside the window (a week back to two weeks ahead): last week's dish is skipped, as in the app
    expect(await at('2026-12-20')).not.toEqual(near);
    // past it: the member's plan there is not shared, so it changes nothing
    expect(await at('2027-01-30')).toEqual(far);
  });

  it('a null among the member’s foods doesn’t stop a save, and is left where it was', async () => {
    const t = setup();
    await pushData(t, { ...payload(), foods: [null, { id: 'f1', name: 'Mine', protein: 1, carbs: 1, fat: 1 }] });
    const c = await t.connect(['see_food', 'plan_week']);
    const w = out(await call(t, c.tokens.access_token, 'macroforge_plan_week'));
    out(await call(t, c.tokens.access_token, 'macroforge_save_week', { week: w.week }));
    const foods = (await blobOf(t)).data.foods;
    expect(foods).toContain(null);
    expect(foods.find((f: any) => f && f.id === 'f1')).toBeTruthy();
  });

  it('the raw API’s save reports nothing about the member’s own recipe or food library', async () => {
    const t = setup();
    await t.push();
    const made = await t.act('member.createAgent', { code: MEMBER, name: 'Raw', scopes: ['plan_week'], tz: 'UTC' });
    const plan = await t.act('agent.planWeek', { key: made.body.key, today: TODAY });
    const saved = await t.act('agent.saveWeek', { key: made.body.key, week: plan.body.week, today: TODAY });
    expect(saved.status).toBe(200);
    expect(Object.keys(saved.body).sort()).toEqual(['end', 'ok', 'plannedMeals', 'replacedMeals', 'shoppingItems', 'start', 'total']);
  });

  it('an assistant’s targets count for a member without Elite, in the app and on the server alike', async () => {
    const t = setup();
    await t.push();
    const c = await t.connect(['see_food', 'set_targets', 'plan_week']);
    out(await call(t, c.tokens.access_token, 'macroforge_set_targets', { protein: 181, carbs: 202, fat: 71 }));
    expect(out(await call(t, c.tokens.access_token, 'macroforge_targets')).dailyTargets.protein).toBe(181);
    expect(out(await call(t, c.tokens.access_token, 'macroforge_plan_week')).targetsPerDay).toMatchObject({ protein: 181, carbs: 202, fat: 71 });
    // the app, from what member.status tells it (src/core/App.jsx)
    const st = (await t.act('member.status', { code: MEMBER })).body;
    expect(st.elite.active).toBeFalsy();
    const elite = { active: !!st.elite.active, links: st.links, agents: st.agents, assistantsNeedElite: !!st.assistantsNeedElite };
    const { links, agents } = actorsInForce(elite);
    const blob = (await blobOf(t)).data;
    const app = resolveTargets({ settings: blob.settings, assignments: blob.assignments, eliteActive: links.length + agents.length > 0, linkedTrainerIds: [...links.map((l: any) => l.trainer.id), ...agents.map((a: any) => a.agent.id)] });
    expect(app.goals).toMatchObject({ protein: '181', carbs: '202', fat: '71' });
    expect(app.source).toBe('trainer');
  });

  it('whose changes count: a trainer only while Elite is active; an assistant whenever it may act', () => {
    const L = [{ trainer: { id: 't1' } }];
    const A = [{ agent: { id: 'a1' } }];
    expect(actorsInForce(null)).toEqual({ links: [], agents: [] });
    expect(actorsInForce({ active: false, links: L, agents: A, assistantsNeedElite: false })).toEqual({ links: [], agents: A });
    expect(actorsInForce({ active: false, links: L, agents: A, assistantsNeedElite: true })).toEqual({ links: [], agents: [] });
    expect(actorsInForce({ active: true, links: L, agents: A, assistantsNeedElite: true })).toEqual({ links: L, agents: A });
    expect(actorsInForce({ active: true, links: L, agents: A })).toEqual({ links: L, agents: A });
  });
  it('a trainer’s targets stop counting for an assistant once the member’s Elite pauses, as they do in the app', async () => {
    const t = setup();
    const eliteCode = await t.elite();
    const tr = await t.act('trainer.create', { name: 'Coach' });
    expect(tr.status).toBe(200);
    const link = await t.act('member.link', { code: MEMBER, trainerCode: tr.body.trainer.code, scopes: ['see_food', 'set_targets'], memberName: 'Sam' });
    expect(link.status).toBe(200);
    expect((await t.act('trainer.assign', { key: tr.body.key, clientId: link.body.link.linkId, kind: 'targets', data: { protein: 190, carbs: 180, fat: 65 } })).status).toBe(200);
    const c = await t.connect(['see_food', 'plan_week']);
    const planned = async () => out(await call(t, c.tokens.access_token, 'macroforge_plan_week')).targetsPerDay.protein;
    const told = async () => out(await call(t, c.tokens.access_token, 'macroforge_targets')).dailyTargets.protein;
    const inApp = async () => {
      const st = (await t.act('member.status', { code: MEMBER })).body;
      const { links, agents } = actorsInForce({ active: !!st.elite.active, links: st.links, agents: st.agents, assistantsNeedElite: !!st.assistantsNeedElite });
      const blob = (await blobOf(t)).data;
      return Number(resolveTargets({ settings: blob.settings, assignments: blob.assignments, eliteActive: links.length + agents.length > 0, linkedTrainerIds: [...links.map((l: any) => l.trainer.id), ...agents.map((a: any) => a.agent.id)] }).goals.protein);
    };
    expect([await planned(), await told(), await inApp()]).toEqual([190, 190, 190]);
    expect((await t.act('admin.setElite', { token: ADMIN, eliteCode, active: false })).status).toBe(200);
    expect([await planned(), await told(), await inApp()]).toEqual([160, 160, 160]);
  });

  it('saveWeekInto itself refuses without "Plan your week", whatever calls it', () => {
    const data = { ...payload(), settings: { ...payload().settings } };
    const ctx = { scopes: ['see_food', 'plan_week'], linkedTrainerIds: [], today: TODAY };
    const view = planWeekJs(data, ctx, { answers: {}, today: TODAY }).view;
    const state = decodeToken(view.week).state;
    expect(saveWeekInto(data, { ...ctx, scopes: ['see_food'] }, state, { by: {}, idFn: () => 'x' })).toMatchObject({ status: 403 });
    expect(saveWeekInto(data, ctx, state, { by: {}, idFn: () => 'x' }).data).toBeTruthy(); // control
  });
});


/* ===== the independent security review of 13 Dec 2026 (release branch) =====
   Each finding's test shows the other answer once (a control), so it can
   fail. scratchpad prove.mjs drove the same attacks before the fixes. */
describe('security review, 13 Dec 2026', () => {
  const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');
  const ATTACKER = '198.51.100.66';
  const atIp = (ip: string, extra: any = {}) => ({ origin: ORIGIN, 'x-forwarded-for': ip, ...extra });
  const wrong = (n: string) => String((Number(n) + 1) % 1_000_000).padStart(6, '0');

  /* ---- H1: a pairing code someone else's page shows ---- */
  it('H1a. the phone is told roughly where the page was opened; unknown says so; the place is kept only on the request, never logged', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt }, atIp(ATTACKER, { 'x-vercel-ip-city': 'S%C3%A3o%20Paulo', 'x-vercel-ip-country': 'BR' }));
    const look = await t.act('member.pairLookup', { code: MEMBER, pairCode: pair.body.code });
    expect(look.body.openedIn).toBe('São Paulo, Brazil');
    // the page itself is never told
    expect(JSON.stringify((await t.act('connect.request', { t: s.pt })).body)).not.toContain('Paulo');
    // kept only on the request record, which lives at most 15 minutes
    const holding = [...t.mock.kv.entries()].filter(([, v]) => String(v).includes('Paulo')).map(([k]) => k);
    expect(holding).toEqual([KEYS.oauthRequest(hashOf(s.pt))]);
    const saved = t.mock.calls.filter((x) => x[0] === 'SET' && String(x[2]).includes('Paulo'));
    expect(saved.every((x) => x[3] === 'EX' && Number(x[4]) <= TTL.request)).toBe(true);
    // approving drops it
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] })).status).toBe(200);
    expect([...t.mock.kv.values()].some((v) => String(v).includes('Paulo'))).toBe(false);
    expect(t.logs.join('\n')).not.toContain('Paulo');
    // so does turning it down
    const s3 = await t.start();
    const pair3 = await t.act('connect.pair', { t: s3.pt }, atIp(ATTACKER, { 'x-vercel-ip-city': 'Lagos', 'x-vercel-ip-country': 'NG' }));
    expect([...t.mock.kv.values()].some((v) => String(v).includes('Lagos'))).toBe(true); // control: it was there
    expect((await t.act('member.pairDeny', { code: MEMBER, pairCode: pair3.body.code })).status).toBe(200);
    expect([...t.mock.kv.values()].some((v) => String(v).includes('Lagos'))).toBe(false);
    // control: without the headers (a local run) the phone is told the place is unknown
    const u = setup();
    await u.elite();
    const s2 = await u.start();
    const pair2 = await u.act('connect.pair', { t: s2.pt });
    expect((await u.act('member.pairLookup', { code: MEMBER, pairCode: pair2.body.code })).body.openedIn).toBeNull();
  });

  it('H1a. the place headers are read narrowly: URL-decoded city, two-letter country, junk dropped', () => {
    expect(placeOf({ headers: { 'x-vercel-ip-city': 'San%20Francisco', 'x-vercel-ip-country': 'us' } })).toEqual({ city: 'San Francisco', country: 'US' });
    expect(placeText({ city: 'San Francisco', country: 'US' })).toBe('San Francisco, United States');
    expect(placeText({ city: null, country: 'GB' })).toBe('United Kingdom');
    expect(placeOf({ headers: { 'x-vercel-ip-city': '%E0%A4%A', 'x-vercel-ip-country': 'USA' } })).toBeNull(); // malformed and not two letters
    expect(placeOf({ headers: {} })).toBeNull();
    expect(placeText(null)).toBeNull();
  });

  it('H1b. an approval talked out of a member gives the page that asked nothing: no way back without the number, and five wrong tries end it', async () => {
    const t = setup();
    await t.elite();
    // the attacker's own registration, with Claude's real callback, and the attacker's page
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt }, atIp(ATTACKER));
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food', 'see_weight'] });
    expect(ok.status).toBe(200);
    const polled = await t.act('connect.poll', { t: s.pt }, atIp(ATTACKER));
    expect(polled.body).toEqual({ status: 'confirm' }); // no redirect, no code
    for (let i = 1; i < RATE.confirmTries; i++) {
      const r = await t.act('connect.confirm', { t: s.pt, number: wrong(ok.body.confirm) }, atIp(ATTACKER));
      expect([r.status, r.body.triesLeft]).toEqual([400, RATE.confirmTries - i]);
    }
    const last = await t.act('connect.confirm', { t: s.pt, number: wrong(ok.body.confirm) }, atIp(ATTACKER));
    expect([last.status, last.body.reason]).toEqual([410, 'confirm-ended']);
    // ended: even the right number does nothing now, and nothing was connected
    expect((await t.act('connect.confirm', { t: s.pt, number: ok.body.confirm }, atIp(ATTACKER))).status).toBe(410);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    expect([...t.mock.kv.keys()].filter((k) => k.startsWith('mf:oauth:code:'))).toEqual([]);
    // control: the same flow with the number the phone showed, typed after four wrong ones, connects
    const u = setup();
    await u.elite();
    const s2 = await u.start();
    const pair2 = await u.act('connect.pair', { t: s2.pt });
    const ok2 = await u.act('member.pairApprove', { code: MEMBER, pairCode: pair2.body.code, scopes: ['see_food'] });
    for (let i = 1; i < RATE.confirmTries; i++) expect((await u.act('connect.confirm', { t: s2.pt, number: wrong(ok2.body.confirm) })).status).toBe(400);
    const done = await u.act('connect.confirm', { t: s2.pt, number: ok2.body.confirm.replace(/(\d{3})/, '$1 ') }); // spaces typed in are fine
    expect(done.status).toBe(200);
    expect(new URL(done.body.redirect).searchParams.get('code')).toMatch(/^mfac_/);
  });

  it('H1b. the number is six random digits, stored only as a hash, and a page that was never approved cannot confirm', async () => {
    expect(RATE.confirmTries).toBe(5);
    const t = setup();
    await t.elite();
    const s = await t.start();
    expect((await t.act('connect.confirm', { t: s.pt, number: '000000' })).status).toBe(410); // nothing approved yet
    const pair = await t.act('connect.pair', { t: s.pt });
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] });
    expect([...t.mock.kv.values()].some((v) => String(v).includes(ok.body.confirm))).toBe(false);
    // the page's own Approve cannot step around it either
    expect((await t.approve(s.pt, ['see_food'])).status).toBe(410);
  });

  it('H1c. the phone’s words vouch for nothing about the page: no maker, no "returns to"', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start({ name: 'Claude', redirect: CLAUDE_CB });
    const pair = await t.act('connect.pair', { t: s.pt });
    const look = await t.act('member.pairLookup', { code: MEMBER, pairCode: pair.body.code });
    for (const scopes of [['see_food'], ['plan_week'], AGENT_SCOPE_IDS]) {
      const s1 = shareSummary(scopes, look.body.client);
      expect(s1.to).toBe('whoever has the connect page showing your code open');
      expect(s1.text).not.toMatch(/returns to|claude\.ai|Anthropic|Claude/);
    }
    // control: approved on the page itself, the way back proves the maker, and the summary names it
    const page = await t.act('connect.request', { t: s.pt });
    expect(shareSummary(['see_food'], page.body.client).to).toBe('Anthropic');
  });

  /* ---- M1: a phone approval never takes over an existing assistant ---- */
  it('M1. a phone approval for an app the member already connected makes a new assistant; the first keeps working', async () => {
    const t = setup();
    await t.elite();
    const legit = await t.connect(['see_food']);
    const before = (await t.act('member.status', { code: MEMBER })).body.agents.map((a: any) => a.linkId);
    // the same client id, approved on the phone from someone else's page
    const p = pkce();
    const a = await t.authorize({ response_type: 'code', client_id: legit.client.client_id, redirect_uri: CLAUDE_CB, code_challenge: p.challenge, code_challenge_method: 'S256' });
    const pt = new URLSearchParams(new URL(a.location).hash.slice(1)).get('t')!;
    const pair = await t.act('connect.pair', { t: pt }, atIp(ATTACKER));
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food', 'see_weight', 'see_training'] });
    expect((await t.act('connect.confirm', { t: pt, number: ok.body.confirm })).status).toBe(200);
    const after = (await t.act('member.status', { code: MEMBER })).body.agents;
    expect(after).toHaveLength(2);
    expect(after.find((x: any) => x.linkId === before[0])).toMatchObject({ scopes: ['see_food'], agent: { name: 'Claude' } });
    expect((await t.mcp(legit.tokens.access_token, rpc('tools/list'))).status).toBe(200);
    // control: approved again on the page itself (the browser that holds the account), the same app is reconnected in place
    const p2 = pkce();
    const a2 = await t.authorize({ response_type: 'code', client_id: legit.client.client_id, redirect_uri: CLAUDE_CB, code_challenge: p2.challenge, code_challenge_method: 'S256' });
    const pt2 = new URLSearchParams(new URL(a2.location).hash.slice(1)).get('t')!;
    const again = await t.approve(pt2, ['see_food', 'see_weight']);
    expect(again.body.assistant.linkId).toBe(before[0]);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toHaveLength(2);
  });

  it('M1. an error after the page reconnects an existing assistant leaves that assistant in place; Cancel never removes one', async () => {
    const t = setup();
    await t.elite();
    const legit = await t.connect(['see_food']);
    const p = pkce();
    const a = await t.authorize({ response_type: 'code', client_id: legit.client.client_id, redirect_uri: CLAUDE_CB, code_challenge: p.challenge, code_challenge_method: 'S256' });
    const pt = new URLSearchParams(new URL(a.location).hash.slice(1)).get('t')!;
    t.failOnce((cmd) => cmd[0] === 'SET' && String(cmd[1]).startsWith('mf:oauth:code:'));
    expect((await t.approve(pt, ['see_food'])).status).toBe(500);
    expect((await t.act('member.status', { code: MEMBER })).body.agents.map((x: any) => x.linkId)).toEqual([legit.linkId]);
    // control: the same failure for an app connected for the first time leaves nothing behind (it made the assistant)
    const u = setup();
    await u.elite();
    const s = await u.start();
    u.failOnce((cmd) => cmd[0] === 'SET' && String(cmd[1]).startsWith('mf:oauth:code:'));
    expect((await u.approve(s.pt, ['see_food'])).status).toBe(500);
    expect((await u.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
    // Cancel after a phone approval: the member's existing assistant stays
    const s3 = await t.start();
    const pair = await t.act('connect.pair', { t: s3.pt });
    expect((await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] })).status).toBe(200);
    expect((await t.act('connect.deny', { t: s3.pt })).status).toBe(200);
    expect((await t.act('member.status', { code: MEMBER })).body.agents.map((x: any) => x.linkId)).toEqual([legit.linkId]);
  });

  /* ---- M2: registrations ---- */
  it('M2. one IPv6 /48 is one registration limit; the next /48 is another', async () => {
    expect(addressBucket('2001:db8:abcd:12::1', 48)).toBe('2001:db8:abcd::/48');
    expect(addressBucket('2001:db8:abcd:12::1')).toBe('2001:db8:abcd:12::/64'); // the default is unchanged
    const t = setup();
    // twenty /64s inside one /56 inside one /48
    for (let i = 0; i < RATE.registerPerIp; i++) expect((await t.register('https://helper.example/cb', 'Helper', `2001:db8:0:${(0x100 + i).toString(16)}::1`)).status).toBe(201);
    expect((await t.register('https://helper.example/cb', 'Helper', '2001:db8:0:1ff::9')).status).toBe(429);
    expect((await t.register('https://helper.example/cb', 'Helper', '2001:db8:1::1')).status).toBe(201); // control: another /48
  });

  it('M2. a full day’s cap refuses other apps but never a registration to exactly Claude’s or ChatGPT’s callback', async () => {
    const t = setup();
    await t.mock.redis('SET', KEYS.quota('oreg', 'all', TODAY), String(RATE.registerPerDay));
    const other = await t.register('https://helper.example/cb', 'Helper');
    expect([other.status, other.body.error_description]).toEqual([429, 'MacroForge is not taking new connections right now. Try again later.']);
    expect((await t.register(CLAUDE_CB, 'Claude')).status).toBe(201);
    expect((await t.register(CHATGPT_CB, 'ChatGPT')).status).toBe(201);
    // control: one known callback beside another address is not exempt
    const mixed = await t.v({ method: 'POST', url: '/oauth/register', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [CLAUDE_CB, 'https://helper.example/cb'] }) });
    expect(mixed.status).toBe(429);
  });

  /* ---- L1: no open redirect from /oauth/authorize ---- */
  it('L1. errors go back only to Claude’s or ChatGPT’s callback or to loopback, and only after a sign-in; any other address gets MacroForge’s own page', async () => {
    const t = setup();
    await t.push();
    const evil = (await t.register('https://evil.example/landing', 'Anything')).body;
    const r = await t.authorize({ client_id: evil.client_id, redirect_uri: 'https://evil.example/landing', response_type: 'token' });
    expect(r.status).toBe(400);
    expect(r.location).toBeUndefined();
    expect(r.body).not.toContain('evil.example');
    // the second review's way round it: sign in once with an account of one's own. Still the page.
    const c = await t.connect(['see_food'], { redirect: 'https://evil.example/landing', name: 'Anything' });
    const after = await t.authorize({ client_id: c.client.client_id, redirect_uri: 'https://evil.example/landing', response_type: 'token', state: 'st' });
    expect(after.status).toBe(400);
    expect(after.location).toBeUndefined();
    // controls: after a sign-in, Claude's callback and a program on this computer get the error back, as OAuth says
    const claude = await t.connect(['see_food']);
    const toClaude = await t.authorize({ client_id: claude.client.client_id, redirect_uri: CLAUDE_CB, response_type: 'token', state: 'st' });
    expect(toClaude.status).toBe(302);
    expect(new URL(toClaude.location).searchParams.get('error')).toBe('unsupported_response_type');
    const local = await t.connect(['see_food'], { redirect: 'http://127.0.0.1:33418/callback', name: 'Local' });
    const toLocal = await t.authorize({ client_id: local.client.client_id, redirect_uri: 'http://127.0.0.1:33418/callback', response_type: 'token' });
    expect(toLocal.status).toBe(302);
    expect(new URL(toLocal.location).origin).toBe('http://127.0.0.1:33418');
    // and Claude's callback before any sign-in: the page
    const fresh = (await t.register(CLAUDE_CB, 'Claude')).body;
    expect((await t.authorize({ client_id: fresh.client_id, redirect_uri: CLAUDE_CB, response_type: 'token' })).status).toBe(400);
  });

  it('L1. which addresses may receive errors: whole known callbacks and parsed loopback hosts only', () => {
    expect(errorsMayGoBack(CLAUDE_CB)).toBe(true);
    expect(errorsMayGoBack(CHATGPT_CB)).toBe(true);
    expect(errorsMayGoBack('http://localhost:8080/cb')).toBe(true);
    expect(errorsMayGoBack('http://[::1]:9/cb')).toBe(true);
    expect(errorsMayGoBack(CLAUDE_CB + '?x=1')).toBe(false);
    expect(errorsMayGoBack('https://claude.ai/elsewhere')).toBe(false);
    expect(errorsMayGoBack('http://localhost.evil.example/cb')).toBe(false);
    expect(errorsMayGoBack('https://127.0.0.1.nip.io/cb')).toBe(false);
    expect(errorsMayGoBack('constructor')).toBe(false);
    expect(errorsMayGoBack(undefined as any)).toBe(false);
  });

  /* ---- L2: a replay that races a refresh revokes the winner's tokens too ---- */
  it('L2. a replayed refresh token landing while the first use is still issuing kills what that first use issues', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    const form = { grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id };
    let replay: any = null;
    // the second use arrives after the first has spent the token, before the first writes its new pair
    t.before((cmd) => cmd[0] === 'SET' && String(cmd[1]).startsWith('mf:oauth:at:'), async () => { replay = await t.token(form); });
    const first = await t.token(form);
    expect(replay.status).toBe(400);
    expect(first.status).toBe(400);
    expect(first.body.error).toBe('invalid_grant');
    expect([...t.mock.kv.keys()].filter((k) => k.startsWith('mf:oauth:at:') || k.startsWith('mf:oauth:rt:'))).toEqual([]);
    expect((await t.mcp(c.tokens.access_token, rpc('ping'))).status).toBe(401);
    // control: the two uses one after the other: the first works, the replay cuts it off (as before)
    const u = setup();
    await u.elite();
    const d = await u.connect(['see_food']);
    const f2 = { grant_type: 'refresh_token', refresh_token: d.tokens.refresh_token, client_id: d.client.client_id };
    const ok = await u.token(f2);
    expect(ok.status).toBe(200);
    expect((await u.mcp(ok.body.access_token, rpc('ping'))).status).toBe(200);
    expect((await u.token(f2)).status).toBe(400);
    expect((await u.mcp(ok.body.access_token, rpc('ping'))).status).toBe(401);
  });

  it('L2. a token whose record outlived a revocation is refused on /mcp and at refresh', async () => {
    const t = setup();
    await t.elite();
    const c = await t.connect(['see_food']);
    expect((await t.mcp(c.tokens.access_token, rpc('ping'))).status).toBe(200); // control
    await t.mock.redis('INCR', KEYS.oauthGen(c.linkId)); // a revocation the records did not see
    expect((await t.mcp(c.tokens.access_token, rpc('ping'))).status).toBe(401);
    expect((await t.token({ grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.client.client_id })).status).toBe(400);
    // the generation outlives the tokens it guards: refreshed with every pair issued
    const u = setup();
    await u.elite();
    const d = await u.connect(['see_food']);
    await u.mock.redis('INCR', KEYS.oauthGen(d.linkId));
    await u.mock.redis('DECR', KEYS.oauthGen(d.linkId)); // back to the number the tokens carry, now as a stored key
    const r = await u.token({ grant_type: 'refresh_token', refresh_token: d.tokens.refresh_token, client_id: d.client.client_id });
    expect(r.status).toBe(200);
    expect(u.mock.calls.some((x) => x[0] === 'EXPIRE' && x[1] === KEYS.oauthGen(d.linkId) && x[2] === TTL.refresh)).toBe(true);
  });

  /* ---- L3: what "Plan your week" says it reads ---- */
  it('L3. for every combination of permissions, the summary says it can read something exactly when one of them reads', () => {
    const reads = new Set(['see_food', 'see_weight', 'see_training', 'see_plan', 'see_groceries', 'plan_week']);
    const ids = AGENT_SCOPE_IDS as string[];
    let checked = 0;
    for (let mask = 0; mask < 1 << ids.length; mask++) {
      const scopes = ids.filter((_, i) => mask & (1 << i));
      const s = shareSummary(scopes, { brand: 'Claude', company: 'Anthropic', host: 'claude.ai' });
      const readsSome = scopes.some((x) => reads.has(x));
      expect(/won’t be able to read any of your data/.test(s.text)).toBe(!readsSome);
      expect(s.health).toBe(readsSome);
      if (scopes.includes('plan_week')) expect(s.text).toMatch(/your planner answers \(foods you never eat, budget, priorities and kitchen\)/);
      checked++;
    }
    expect(checked).toBe(512);
    expect(AGENT_SCOPES.find((x: any) => x.id === 'plan_week').detail).toMatch(/^uses your planner answers \(foods you never eat, budget, priorities, kitchen\)/);
  });

  /* ---- L5: the connect page's own limits, and no framing ---- */
  it('L5. loading connect pages is limited per address', async () => {
    expect(RATE.pagePerIp).toBe(120);
    const t = setup();
    const s = await t.start();
    for (let i = 0; i < RATE.pagePerIp; i++) expect((await t.act('connect.request', { t: s.pt }, atIp(ATTACKER))).status).toBe(200);
    const over = await t.act('connect.request', { t: s.pt }, atIp(ATTACKER));
    expect([over.status, over.body.reason]).toEqual([429, 'limit']);
    expect((await t.act('connect.request', { t: s.pt }, atIp('203.0.113.77'))).status).toBe(200); // control: another address
  });

  it('L5. pairing codes are limited per page and per address', async () => {
    expect([RATE.pairCodesPerRequest, RATE.pairCodesPerIp]).toEqual([5, 20]);
    const t = setup();
    const s = await t.start();
    for (let i = 0; i < RATE.pairCodesPerRequest; i++) expect((await t.act('connect.pair', { t: s.pt }, atIp(ATTACKER))).status).toBe(200);
    expect((await t.act('connect.pair', { t: s.pt }, atIp('203.0.113.78'))).status).toBe(429); // this page's codes are used up, from anywhere
    // per address: four more pages of five from the same address reach twenty, then the twenty-first is refused
    for (let p = 0; p < 3; p++) {
      const sp = await t.start();
      for (let i = 0; i < RATE.pairCodesPerRequest; i++) expect((await t.act('connect.pair', { t: sp.pt }, atIp(ATTACKER))).status).toBe(200);
    }
    const sx = await t.start();
    expect((await t.act('connect.pair', { t: sx.pt }, atIp(ATTACKER))).status).toBe(429);
    expect((await t.act('connect.pair', { t: sx.pt }, atIp('203.0.113.79'))).status).toBe(200); // control: another address, same page
  });

  it('L5. the app’s own pages refuse to be framed; /connect still does; nothing else gained a header', () => {
    const cfg = loadVercelConfig();
    const headersOf = (path: string) => Object.fromEntries((cfg.headers || []).filter((h: any) => h.source === path).flatMap((h: any) => h.headers.map((x: any) => [x.key, x.value])));
    for (const path of ['/', '/index.html', '/join', '/landing.html', '/connect', '/connect.html']) {
      expect(headersOf(path)).toMatchObject({ 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" });
    }
    // 14 Dec 2026: the legal pages are not frameable either, and there are the global and asset blocks (test/hardening-2026-12-14.test.ts)
    for (const path of ['/privacy', '/privacy.html', '/terms', '/terms.html', '/support', '/support.html']) {
      expect(headersOf(path)).toMatchObject({ 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" });
    }
    expect(headersOf('/api/elite')).toEqual({}); // control: the matcher can say no
    expect((cfg.headers || []).map((h: any) => h.source).sort()).toEqual(['/', '/(.*)', '/assets/(.*)', '/connect', '/connect.html', '/index.html', '/join', '/landing.html', '/privacy', '/privacy.html', '/support', '/support.html', '/terms', '/terms.html']);
  });

  /* ---- left by the privacy branch ---- */
  it('privacy: deleting the synced copy strips the member from the record that their Elite code was used', async () => {
    const t = setup();
    const code = await t.elite();
    const s = hashOf(code.toUpperCase());
    const rec = () => JSON.parse(t.mock.kv.get(KEYS.eliteRedeemed(s))!);
    expect(rec().h).toBe(syncKeyOf(MEMBER)); // control: before, it names the member
    const del = await t.v({ method: 'DELETE', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: MEMBER }) });
    expect(del.status).toBe(200);
    expect(rec().h).toBeUndefined();
    expect(rec()).toMatchObject({ ended: expect.any(String) });
    expect(JSON.stringify([...t.mock.kv.values()])).not.toContain(syncKeyOf(MEMBER));
    const listed = (await t.act('admin.listCodes', { token: ADMIN })).body.codes;
    expect(listed.find((c: any) => c.id === s).status).toBe('ended');
  });

  it('privacy: deleting a sync code that never had Elite reads no redeemed records (anyone may delete any code)', async () => {
    const t = setup();
    const code = await t.elite(); // one redeemed record exists
    const smembers = () => t.mock.calls.filter((x) => x[0] === 'SMEMBERS' && x[1] === KEYS.eliteCodes).length;
    const stranger = 'ZZZZ-YYYY-XXXX-WWWW';
    const n0 = smembers();
    const del = await t.v({ method: 'DELETE', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: stranger }) });
    expect(del.status).toBeLessThan(500);
    expect(smembers()).toBe(n0);
    expect(JSON.parse(t.mock.kv.get(KEYS.eliteRedeemed(hashOf(code.toUpperCase())))!).h).toBe(syncKeyOf(MEMBER)); // untouched
    // control: the member who redeemed does
    await t.v({ method: 'DELETE', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: MEMBER }) });
    expect(smembers()).toBe(n0 + 1);
  });

  it('privacy: a code minted before the minted-codes set existed is still found, because redeeming adds it', async () => {
    const t = setup();
    await t.push();
    const minted = (await t.act('admin.mintCodes', { token: ADMIN, count: 1 })).body.codes[0];
    const s = hashOf(minted.toUpperCase());
    await t.mock.redis('SREM', KEYS.eliteCodes, s); // as a code minted on 7 Dec before the set was added
    expect((await t.act('member.redeem', { code: MEMBER, eliteCode: minted })).status).toBe(200);
    await t.v({ method: 'DELETE', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: MEMBER }) });
    expect(JSON.parse(t.mock.kv.get(KEYS.eliteRedeemed(s))!).h).toBeUndefined();
  });

  it('privacy: per-address counters hold a keyed hash, never the address or a plain hash of it', async () => {
    const ip = '203.0.113.50';
    const t = setup();
    expect((await t.act('trainer.create', { name: 'Coach' }, atIp(ip))).status).toBe(200);
    const s = await t.start();
    await t.act('connect.request', { t: s.pt }, atIp(ip));
    await t.register('https://helper.example/cb', 'Helper', ip);
    const plain = hashOf(addressBucket(ip)).slice(0, 16);
    const keys = [...t.mock.kv.keys()].filter((k) => k.startsWith('mf:eliteq:'));
    expect(keys.some((k) => k.startsWith('mf:eliteq:tcreate:'))).toBe(true);
    expect(keys.join('\n')).not.toContain(plain);
    expect(keys.join('\n')).not.toContain(ip);
    // the trainer counter is the keyed hash of the address and the day
    const keyed = hashOf(`tcreate|${TODAY}|${addressBucket(ip)}|${subkey('iphash', ADMIN)}`).slice(0, 16);
    expect(t.mock.kv.has(KEYS.quota('tcreate', keyed, TODAY))).toBe(true);
    // control: what the old code stored is computable from the address alone, which is the problem
    expect(plain).toMatch(/^[0-9a-f]{16}$/);
    expect(plain).not.toBe(keyed);
  });
});

/* ===== the re-review of 13 Dec 2026 (four small fixes) ===== */
describe('re-review, 13 Dec 2026', () => {
  const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');
  const wrong = (n: string) => String((Number(n) + 1) % 1_000_000).padStart(6, '0');
  const delSync = (t: any, code: string) => t.v({ method: 'DELETE', url: '/api/sync', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const OTHER = 'WXYZ-2345-6789-ABCD';

  /* ---- 1. programs on the member's own computer and the day's cap ---- */
  it('1. with the day’s cap used up, a loopback-only registration still succeeds; a mixed list and an ordinary app do not', async () => {
    expect(RATE.registerLoopbackPerIp).toBe(20);
    const t = setup();
    await t.mock.redis('SET', KEYS.quota('oreg', 'all', TODAY), String(RATE.registerPerDay));
    for (const cb of ['http://localhost:33418/callback', 'http://127.0.0.1:5000/cb', 'http://[::1]:9/cb', 'https://localhost:8443/cb']) {
      expect((await t.register(cb, 'Claude Code')).status).toBe(201);
    }
    // controls: anything that is not all loopback still meets the cap
    const mixed = await t.v({ method: 'POST', url: '/oauth/register', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://localhost:33418/callback', 'https://helper.example/cb'] }) });
    expect([mixed.status, JSON.parse(mixed.body).error_description]).toEqual([429, 'MacroForge is not taking new connections right now. Try again later.']);
    for (const cb of ['https://helper.example/cb', 'https://localhost.evil.example/cb', 'http://127.0.0.2/cb']) {
      const r = await t.register(cb, 'Other');
      expect(r.status).not.toBe(201);
    }
  });

  it('1. loopback-only registrations have their own 20 an hour per address, and never count toward the day’s cap', async () => {
    const t = setup();
    for (let i = 0; i < RATE.registerLoopbackPerIp; i++) expect((await t.register(`http://127.0.0.1:${4000 + i}/cb`, 'Local', '203.0.113.30')).status).toBe(201);
    expect((await t.register('http://127.0.0.1:5999/cb', 'Local', '203.0.113.30')).status).toBe(429);
    expect((await t.register('http://127.0.0.1:5999/cb', 'Local', '203.0.113.31')).status).toBe(201); // control: another address
    expect(t.mock.kv.get(KEYS.quota('oreg', 'all', TODAY))).toBeUndefined();
    // the other apps' allowance at that address is untouched by them
    expect((await t.register('https://helper.example/cb', 'Helper', '203.0.113.30')).status).toBe(201);
    expect(t.mock.kv.get(KEYS.quota('oreg', 'all', TODAY))).toBe('1');
  });

  it('1. what counts as loopback: parsed hostnames, exactly', () => {
    for (const u of ['http://localhost:1/x', 'http://127.0.0.1/', 'https://[::1]:443/cb']) expect(isLoopbackUri(u)).toBe(true);
    for (const u of ['http://127.0.0.2/', 'http://localhost.evil.example/', 'ftp://localhost/', 'http://0.0.0.0/', 'localhost', '', null as any]) expect(isLoopbackUri(u)).toBe(false);
  });

  /* ---- 2. the place shown on the phone ---- */
  it('2. a city is a city name or nothing: a forged sentence never reaches the phone', async () => {
    const city = (raw: string) => (placeOf({ headers: { 'x-vercel-ip-city': raw, 'x-vercel-ip-country': 'US' } }) as any).city;
    expect(city('St.%20Louis')).toBe('St. Louis');
    expect(city('Saint-%C3%89tienne')).toBe('Saint-Étienne');
    expect(city("N'Djamena")).toBe("N'Djamena");
    expect(city('S%C3%A3o%20Paulo')).toBe('São Paulo');
    expect(city('%E6%9D%B1%E4%BA%AC')).toBe('東京');
    for (const bad of ['Your home, MacroForge checked this page', 'Room 101', 'Austin (verified)', 'Austin%0AMacroForge', 'Austin: safe', 'Austin!', 'A'.repeat(41), '%3Cb%3EAustin%3C%2Fb%3E', '   ']) {
      expect(city(bad)).toBeNull();
    }
    // the country rule is unchanged, and the country is still shown alone
    expect(placeOf({ headers: { 'x-vercel-ip-city': 'Room%20101', 'x-vercel-ip-country': 'gb' } })).toEqual({ city: null, country: 'GB' });
    // end to end: a forged city on the page's request reaches the phone as the country alone
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt }, { origin: ORIGIN, 'x-vercel-ip-city': 'Your%20home%2C%20MacroForge%20checked%20this%20page', 'x-vercel-ip-country': 'US' });
    expect((await t.act('member.pairLookup', { code: MEMBER, pairCode: pair.body.code })).body.openedIn).toBe('United States');
  });

  /* ---- 3. the try counter ---- */
  it('3. a confirm already on its way when five wrong numbers end the request gets 410, never "tries left"', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt });
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] });
    const triesKey = KEYS.oauthConfirmTries(hashOf(s.pt));
    for (let i = 0; i < RATE.confirmTries - 2; i++) expect((await t.act('connect.confirm', { t: s.pt, number: wrong(ok.body.confirm) })).status).toBe(400);
    // this confirm has read the request; before it counts, two more wrong numbers end it
    const meanwhile: any[] = [];
    t.before((cmd) => cmd[0] === 'INCR' && cmd[1] === triesKey, async () => {
      meanwhile.push(await t.act('connect.confirm', { t: s.pt, number: wrong(ok.body.confirm) }));
      meanwhile.push(await t.act('connect.confirm', { t: s.pt, number: wrong(ok.body.confirm) }));
    });
    const late = await t.act('connect.confirm', { t: s.pt, number: wrong(ok.body.confirm) });
    expect(meanwhile.map((r) => [r.status, r.body.reason])).toEqual([[400, 'confirm'], [410, 'confirm-ended']]);
    expect(late.status).toBe(410);
    expect(late.body.triesLeft).toBeUndefined();
    expect(late.body.error).not.toMatch(/tries? left/);
    // the counter is left to expire with the request, not deleted
    expect(Number(t.mock.kv.get(triesKey))).toBeGreaterThan(RATE.confirmTries);
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toEqual([]);
  });

  it('3. a wrong number on its way when the right one connects gets 410, never "tries left"', async () => {
    const t = setup();
    await t.elite();
    const s = await t.start();
    const pair = await t.act('connect.pair', { t: s.pt });
    const ok = await t.act('member.pairApprove', { code: MEMBER, pairCode: pair.body.code, scopes: ['see_food'] });
    const triesKey = KEYS.oauthConfirmTries(hashOf(s.pt));
    let right: any = null;
    t.before((cmd) => cmd[0] === 'INCR' && cmd[1] === triesKey, async () => { right = await t.act('connect.confirm', { t: s.pt, number: ok.body.confirm }); });
    const stale = await t.act('connect.confirm', { t: s.pt, number: wrong(ok.body.confirm) });
    expect(right.status).toBe(200);
    expect(stale.status).toBe(410);
    expect(stale.body.triesLeft).toBeUndefined();
    expect((await t.act('member.status', { code: MEMBER })).body.agents).toHaveLength(1);
    // control: with the request still open, a wrong number does say how many tries are left
    const u = setup();
    await u.elite();
    const s2 = await u.start();
    const pair2 = await u.act('connect.pair', { t: s2.pt });
    const ok2 = await u.act('member.pairApprove', { code: MEMBER, pairCode: pair2.body.code, scopes: ['see_food'] });
    expect((await u.act('connect.confirm', { t: s2.pt, number: wrong(ok2.body.confirm) })).body.triesLeft).toBe(RATE.confirmTries - 1);
  });

  /* ---- 4. a redeem and a deleted synced copy ---- */
  it('4. a redeem arriving after the synced copy was deleted writes nothing, and leaves the code unused', async () => {
    const t = setup();
    await t.push();
    const minted = (await t.act('admin.mintCodes', { token: ADMIN, count: 1 })).body.codes[0];
    const s = hashOf(minted.toUpperCase());
    const h = syncKeyOf(MEMBER);
    expect((await delSync(t, MEMBER)).status).toBe(200);
    const r = await t.act('member.redeem', { code: MEMBER, eliteCode: minted });
    expect([r.status, r.body.reason]).toEqual([409, 'sync']);
    expect(t.mock.kv.has(KEYS.elite(h))).toBe(false);
    expect(t.mock.kv.has(KEYS.eliteRedeemed(s))).toBe(false);
    expect(JSON.stringify([...t.mock.kv.values()])).not.toContain(h);
    // control: the code was not spent, and works for a member who has a synced copy
    await t.push(OTHER);
    expect((await t.act('member.redeem', { code: OTHER, eliteCode: minted })).status).toBe(200);
    expect(JSON.parse(t.mock.kv.get(KEYS.eliteRedeemed(s))!).h).toBe(syncKeyOf(OTHER));
  });

  it('4. a device without sync redeems with a code it just made (newSync); without that, a code with no synced copy is refused', async () => {
    const t = setup();
    const fresh = 'QWER-TYUP-ASDF-GHJK';
    const [a, b] = (await t.act('admin.mintCodes', { token: ADMIN, count: 2 })).body.codes;
    expect((await t.act('member.redeem', { code: fresh, eliteCode: a })).status).toBe(409); // control
    expect((await t.act('member.redeem', { code: fresh, eliteCode: a, newSync: true })).status).toBe(200);
    expect((await t.act('member.status', { code: fresh })).body.elite.active).toBe(true);
    // newSync is not a way past a copy that exists: with one, the guard simply passes
    await t.push(OTHER);
    expect((await t.act('member.redeem', { code: OTHER, eliteCode: b, newSync: true })).status).toBe(200);
  });

  it('4. a redeem whose synced copy is deleted while it runs is undone, as the deletion’s sweep would leave it', async () => {
    const t = setup();
    await t.push();
    const minted = (await t.act('admin.mintCodes', { token: ADMIN, count: 1 })).body.codes[0];
    const s = hashOf(minted.toUpperCase());
    const h = syncKeyOf(MEMBER);
    // the member deletes their synced copy (on another device) just as the redeem writes
    t.before((cmd) => cmd[0] === 'SET' && cmd[1] === KEYS.elite(h), async () => { expect((await delSync(t, MEMBER)).status).toBe(200); });
    const r = await t.act('member.redeem', { code: MEMBER, eliteCode: minted });
    expect([r.status, r.body.reason]).toEqual([409, 'sync']);
    expect(t.mock.kv.has(KEYS.elite(h))).toBe(false);
    const red = JSON.parse(t.mock.kv.get(KEYS.eliteRedeemed(s))!);
    expect(red.h).toBeUndefined();
    expect(red).toMatchObject({ ended: expect.any(String) });
    expect(JSON.stringify([...t.mock.kv.values()])).not.toContain(h);
    // control: the same redeem with nothing deleted meanwhile keeps both records, naming the member
    const u = setup();
    await u.push();
    const m2 = (await u.act('admin.mintCodes', { token: ADMIN, count: 1 })).body.codes[0];
    expect((await u.act('member.redeem', { code: MEMBER, eliteCode: m2 })).status).toBe(200);
    expect(u.mock.kv.has(KEYS.elite(h))).toBe(true);
    expect(JSON.parse(u.mock.kv.get(KEYS.eliteRedeemed(hashOf(m2.toUpperCase())))!).h).toBe(h);
  });
});

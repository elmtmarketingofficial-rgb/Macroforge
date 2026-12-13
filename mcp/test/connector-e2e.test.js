/* The hosted connector, end to end: the round trip, not the log line.
 *
 * The REAL api/elite.js handler (api/_connector.js + api/_elite-core.js over
 * the in-memory Redis) answers on a real loopback HTTP port, behind
 * vercel.json's own rewrites (test/vercel-emulator.js). The reference MCP
 * client (@modelcontextprotocol/sdk, devDependency only), with its own OAuth
 * client, does what Claude does when a member pastes the link:
 *
 *   register → authorize → (the member approves on /connect) → token →
 *   initialize → tools/list → tools/call (read and write) → refresh →
 *   the member removes the assistant in the app → the next call is refused.
 *
 * The browser's part (following the redirect, the connect page's POSTs) is
 * done here with fetch, as the page does it. Nothing leaves this machine:
 * the assistant's callback address is Claude's real one, but it is never
 * requested — the test reads the code out of the redirect instead. All names,
 * codes and numbers are made up. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { createRedisMock } from '../../test/redis-mock.ts';
import { createElite } from '../../api/_elite-core.js';
import { createEliteHandler } from '../../api/elite.js';
import { createSyncHandler } from '../../api/sync.js';
import { keysFor } from '../../api/_sync-core.js';
import { createVercel, listenVercel } from '../../test/vercel-emulator.js';
import { todayIn } from '../../src/lib/elite.js';
import { createAgentClient } from '../lib/client.js';
import { callTool } from '../lib/tools.js';
import { shopName } from '../../src/lib/compiled/week.js';
import { makePayload, CODE, ADMIN } from './fixture.js';

const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const clock = { t: Date.now() };
const TODAY = todayIn('UTC', clock.t);
const parse = (r) => JSON.parse(r.content[0].text);

/** What Claude keeps for one connector: its registration, tokens and PKCE verifier. */
class ClaudeLike {
  constructor() {
    this.info = undefined;
    this.saved = [];
    this.verifier = '';
    this.authUrls = [];
    this.states = [];
  }
  get redirectUrl() { return CLAUDE_CALLBACK; }
  get clientMetadata() {
    return { client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
  }
  state() { const s = `state-${this.states.length + 1}-made-up`; this.states.push(s); return s; }
  clientInformation() { return this.info; }
  saveClientInformation(i) { this.info = i; }
  tokens() { return this.saved[this.saved.length - 1]; }
  saveTokens(t) { this.saved.push(t); }
  redirectToAuthorization(url) { this.authUrls.push(new URL(url)); }
  saveCodeVerifier(v) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
  invalidateCredentials(scope) {
    if (scope === 'all' || scope === 'tokens') this.saved.push(undefined);
    if (scope === 'all' || scope === 'client') this.info = undefined;
  }
}

describe('hosted connector, end to end with the reference MCP client', () => {
  let web, state, provider, client, transport;
  const captured = [];
  const secrets = new Set([CODE]);
  const log = { error: (...a) => captured.push(a.map(String).join(' ')), warn: (...a) => captured.push(a.map(String).join(' ')), log: (...a) => captured.push(a.map(String).join(' ')) };

  /** The connect page, as the browser runs it: same origin, JSON body. */
  const page = async (action, body) => {
    const r = await fetch(`${web.url}/api/elite`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web.url }, body: JSON.stringify({ action, ...body }) });
    return { status: r.status, body: await r.json() };
  };
  const app = page; // the app is on the same origin too

  beforeAll(async () => {
    for (const m of ['log', 'info', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation((...a) => { captured.push(a.map(String).join(' ')); });
    web = await listenVercel(async (url) => {
      const mock = createRedisMock();
      const env = { ADMIN_TOKEN: ADMIN, CONNECTOR_ORIGIN: url };
      const now = () => clock.t;
      const elite = createElite({ redis: mock.redis, env, now, log, sendPush: async () => 'sent' });
      const handler = createEliteHandler({ redis: mock.redis, configured: true, env, now, log, elite });
      const sync = createSyncHandler({ redis: mock.redis, configured: true, onDelete: (h) => elite.endMember(h) });
      state = { mock, elite };
      return createVercel({ '/api/elite': handler, '/api/sync': sync });
    });
    // the member's phone syncs its data; no Elite (assistants are open to every member)
    const pushed = await fetch(`${web.url}/api/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: CODE, baseRev: 0, data: makePayload(TODAY) }) });
    expect(pushed.status).toBe(200);
    provider = new ClaudeLike();
  });
  afterAll(async () => {
    try { await client?.close(); } catch { /* already closed */ }
    await web?.close();
    vi.restoreAllMocks();
  });

  it('1. the first connection asks for authorization: the client registers itself and sends the member to MacroForge', async () => {
    transport = new StreamableHTTPClientTransport(new URL(`${web.url}/mcp`), { authProvider: provider });
    client = new Client({ name: 'claude-like', version: '1.0.0' });
    await expect(client.connect(transport)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(provider.info.client_id).toMatch(/^mfc_[0-9a-f]{32}$/);
    expect(provider.info.redirect_uris).toEqual([CLAUDE_CALLBACK]);
    const u = provider.authUrls[0];
    expect(u.origin + u.pathname).toBe(`${web.url}/oauth/authorize`);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('resource')).toBe(`${web.url}/mcp`);
    expect(u.searchParams.get('redirect_uri')).toBe(CLAUDE_CALLBACK);
  });

  let authCode;
  it('2. the member approves on the connect page, and the browser goes back to Claude with a code, the state and the issuer', async () => {
    const r = await fetch(provider.authUrls[0], { redirect: 'manual' });
    expect(r.status).toBe(302);
    const to = new URL(r.headers.get('location'));
    expect(to.origin + to.pathname).toBe(`${web.url}/connect`);
    const t = new URLSearchParams(to.hash.slice(1)).get('t');
    secrets.add(t);
    const req = await page('connect.request', { t });
    expect(req.body.client).toMatchObject({ brand: 'Claude', company: 'Anthropic', host: 'claude.ai', mismatch: false });
    const acct = await page('connect.account', { t, code: CODE });
    expect(acct.body).toMatchObject({ allowed: true, assistants: 0, max: 3 });
    const ok = await page('connect.approve', { t, code: CODE, scopes: ['see_food', 'see_weight', 'see_plan', 'see_groceries', 'log_workouts', 'plan_week'], tz: 'UTC' });
    expect(ok.status).toBe(200);
    const back = new URL(ok.body.redirect);
    expect(back.origin + back.pathname).toBe(CLAUDE_CALLBACK);
    expect(back.searchParams.get('state')).toBe(provider.states[0]);
    expect(back.searchParams.get('iss')).toBe(web.url);
    authCode = back.searchParams.get('code');
    secrets.add(authCode);
  });

  it('3. the client exchanges the code (PKCE) for tokens, initializes, and lists only what was ticked', async () => {
    await transport.finishAuth(authCode);
    const tokens = provider.tokens();
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
    secrets.add(tokens.access_token).add(tokens.refresh_token);
    transport = new StreamableHTTPClientTransport(new URL(`${web.url}/mcp`), { authProvider: provider });
    client = new Client({ name: 'claude-like', version: '1.0.0' });
    await client.connect(transport);
    expect(client.getServerVersion()).toMatchObject({ name: 'macroforge' });
    expect(transport.sessionId).toBeUndefined(); // stateless: no session
    const { tools } = await client.listTools();
    const names = tools.map((x) => x.name);
    expect(names).toContain('macroforge_log_workout');
    expect(names).not.toContain('macroforge_set_targets');
    expect(names).not.toContain('macroforge_add_to_shopping_list');
    for (const x of tools) expect(Object.keys(x.annotations).sort()).toEqual(['destructiveHint', 'openWorldHint', 'readOnlyHint']);
  });

  it('4. a read returns the same numbers the stdio server’s own client gets for the same member', async () => {
    const hosted = parse(await client.callTool({ name: 'macroforge_targets', arguments: {} }));
    const trend = parse(await client.callTool({ name: 'macroforge_weight_and_tdee', arguments: {} }));
    expect(hosted.dailyTargets.protein).toBeGreaterThan(0);
    // the stdio route: a key the member makes, read through mcp/lib/client.js
    const made = await app('member.createAgent', { code: CODE, name: 'Stdio twin', scopes: ['see_food', 'see_weight', 'log_workouts'], tz: 'UTC' });
    expect(made.status).toBe(200);
    secrets.add(made.body.key);
    const twin = createAgentClient({
      baseUrl: web.url, key: made.body.key, today: TODAY, cacheTtlMs: 0,
      fetchImpl: (url, opts) => fetch(url, opts),
    });
    const view = await twin.read();
    const run = async (name) => (await callTool(name, {}, { ...view, today: TODAY, write: () => null })).result;
    expect(await run('macroforge_targets')).toEqual(hosted);
    expect(await run('macroforge_weight_and_tdee')).toEqual(trend);
    // and the same key works as a bearer header on /mcp
    const viaKey = await fetch(`${web.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${made.body.key}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'macroforge_targets', arguments: {} } }),
    });
    expect(JSON.parse((await viaKey.json()).result.content[0].text)).toEqual(hosted);
    await app('member.unlink', { code: CODE, linkId: made.body.agent.linkId });
  });

  it('5. a write lands in the member’s synced copy, labelled as the assistant', async () => {
    const r = parse(await client.callTool({ name: 'macroforge_log_workout', arguments: { title: 'Pull', exercises: [{ name: 'Row', sets: [{ weight: 95, reps: 10 }] }] } }));
    expect(r.logged).toBe(true);
    const blob = JSON.parse(state.mock.kv.get(keysFor(CODE).data));
    const w = blob.workouts.find((x) => x.id === r.id);
    expect(w.loggedBy).toMatchObject({ name: 'Claude (AI assistant)', agent: true });
  });

  it('5b. plan my week: plan, swap a meal, save it, and read it back through the meal plan and the shopping list', async () => {
    const names = (await client.listTools()).tools.map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['macroforge_plan_week', 'macroforge_swap_meal', 'macroforge_save_week']));
    const week = parse(await client.callTool({ name: 'macroforge_plan_week', arguments: { budget: 110, priorities: ['quick'] } }));
    expect(week.days).toHaveLength(7);
    expect(week.start).toBe(TODAY);
    expect(week.shoppingList.total).toMatch(/^About \$\d+/);
    expect(week.budget.limit).toBe(110);
    const day = week.days[2].date;
    const dinner = (w) => w.days[2].meals.find((m) => m.meal === 'dinner').dish;
    const swapped = parse(await client.callTool({ name: 'macroforge_swap_meal', arguments: { week: week.week, day, meal: 'dinner' } }));
    expect(dinner(swapped)).not.toBe(dinner(week));
    const saved = parse(await client.callTool({ name: 'macroforge_save_week', arguments: { week: swapped.week } }));
    expect(saved).toMatchObject({ saved: true, start: week.start, end: week.end });
    // read back through the read tools, as an assistant would
    const plan = parse(await client.callTool({ name: 'macroforge_meal_plan', arguments: { from: week.start, to: week.end } }));
    const items = plan.days.flatMap((d) => d.byMeal.flatMap((m) => m.items.map((i) => ({ ...i, date: d.date }))));
    expect(items.map((i) => i.name).sort()).toEqual(swapped.days.flatMap((d) => d.meals.map((m) => m.dish)).filter(Boolean).sort());
    expect(items.filter((i) => i.date === day).map((i) => i.name)).toContain(dinner(swapped));
    expect(items.every((i) => i.plannedBy === 'Claude (AI assistant)')).toBe(true);
    const list = parse(await client.callTool({ name: 'macroforge_grocery_list', arguments: {} }));
    const rows = list.shoppingList.byCategory.flatMap((c) => c.items);
    const planned = swapped.shoppingList.byAisle.flatMap((a) => a.items.map((i) => i.name));
    expect(rows.filter((r) => r.addedBy === 'Claude (AI assistant)').map((r) => shopName(r.name)).sort()).toEqual([...planned].sort());
    // and in the synced copy the app reads: the app's own week rows, marked as the assistant's
    const blob = JSON.parse(state.mock.kv.get(keysFor(CODE).data));
    expect(blob.groceries.filter((g) => g.source === 'week' && g.weekOf === week.start)).toHaveLength(planned.length);
    expect(blob.plan.filter((e) => e.source === 'week').every((e) => e.loggedBy.name === 'Claude (AI assistant)')).toBe(true);
  });

  it('6. when the access token expires, the client refreshes (rotated) and carries on', async () => {
    const before = provider.tokens();
    clock.t += 3601 * 1000;
    const r = parse(await client.callTool({ name: 'macroforge_targets', arguments: {} }));
    expect(r.dailyTargets.protein).toBeGreaterThan(0);
    const after = provider.tokens();
    expect(after.access_token).not.toBe(before.access_token);
    expect(after.refresh_token).not.toBe(before.refresh_token);
    secrets.add(after.access_token).add(after.refresh_token);
    const grants = web.requests.filter((x) => x.url === '/oauth/token').map((x) => new URLSearchParams(x.body).get('grant_type'));
    expect(grants).toEqual(['authorization_code', 'refresh_token']);
  });

  it('7. the member removes the assistant in the app: the very next call is refused and the client must ask again', async () => {
    const st = await app('member.status', { code: CODE });
    const mine = st.body.agents.find((a) => a.connector && a.connector.host === 'claude.ai');
    expect(mine).toBeTruthy();
    expect((await app('member.unlink', { code: CODE, linkId: mine.linkId })).status).toBe(200);
    const asksBefore = provider.authUrls.length;
    await expect(client.callTool({ name: 'macroforge_targets', arguments: {} })).rejects.toThrow();
    expect(provider.authUrls.length).toBe(asksBefore + 1); // it went back to asking the member
    // and the old refresh token is dead on its own too
    const dead = await fetch(`${web.url}/oauth/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: provider.saved.filter(Boolean).at(-1).refresh_token, client_id: provider.info.client_id }).toString(),
    });
    expect((await dead.json()).error).toBe('invalid_grant');
  });

  it('8. no key, token, code or sync code reached any log line, and none was ever put in a URL our server received', () => {
    // control: the capture is live, so a leak would have been seen
    console.error('capture-check');
    expect(captured).toContain('capture-check');
    const logs = captured.join('\n');
    const urls = web.requests.map((x) => x.url).join('\n');
    expect(secrets.size).toBeGreaterThanOrEqual(8);
    for (const s of secrets) {
      expect(logs).not.toContain(s);
      expect(urls).not.toContain(s);
    }
  });
});

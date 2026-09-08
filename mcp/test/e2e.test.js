/* The round trip, not the log line.
 *
 * A stub of api/sync.js stands in for the real endpoint so the assertions can
 * cover what it actually RECEIVED, and the reference MCP client
 * (@modelcontextprotocol/sdk, devDependency only) drives the real server binary
 * over a real stdio pipe. If this passes, the protocol works against the
 * implementation every other MCP client is built from — not against our own
 * idea of it. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { engine } from '../lib/app.js';
import { makePayload, CODE } from './fixture.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const TODAY = engine.todayISO(); // the server dates against its own clock, so the test must too

/* api/sync.js's GET contract, reproduced: reject a malformed code, answer rev 0
   for an unknown one, and skip the body when sinceRev is already current. */
const SYNC_CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

function startStubSync({ rev = 4, data, failWith = null } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ method: req.method, path: url.pathname, code: url.searchParams.get('code'), sinceRev: url.searchParams.get('sinceRev') });
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (failWith) return send(failWith, { error: 'stub failure' });
    if (url.pathname !== '/api/sync' || req.method !== 'GET') return send(405, { error: 'method' });
    const code = String(url.searchParams.get('code') || '').toUpperCase();
    if (!SYNC_CODE_RE.test(code)) return send(400, { error: 'bad code' });
    if (data == null) return send(200, { rev: 0, data: null });
    const sinceRev = Number(url.searchParams.get('sinceRev') ?? -1);
    if (Number.isFinite(sinceRev) && sinceRev >= rev) return send(200, { rev, unchanged: true });
    send(200, { rev, data });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, requests, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function connect({ url, code = CODE }) {
  const stderr = [];
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...getDefaultEnvironment(), MACROFORGE_SYNC_CODE: code, MACROFORGE_BASE_URL: url, MACROFORGE_CACHE_TTL_MS: '1' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'macroforge-e2e', version: '1.0.0' });
  await client.connect(transport);
  transport.stderr?.on('data', (b) => stderr.push(String(b)));
  return { client, transport, stderr: () => stderr.join('') };
}

const parse = (result) => JSON.parse(result.content[0].text);

describe('end to end, driven by the reference MCP client', () => {
  let stub, session;

  beforeAll(async () => {
    stub = await startStubSync({ rev: 4, data: makePayload(TODAY) });
    session = await connect({ url: stub.url });
  });

  afterAll(async () => {
    await session?.client.close();
    stub?.server.close();
    await once(stub.server, 'close');
  });

  it('completes the handshake and reports itself', () => {
    expect(session.client.getServerVersion()).toEqual({ name: 'macroforge', version: '0.1.0' });
    expect(session.client.getServerCapabilities()).toMatchObject({ tools: {} });
    expect(session.client.getInstructions()).toContain('read-only');
  });

  it('advertises all eight read tools and no write tool', async () => {
    const { tools } = await session.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'macroforge_adherence', 'macroforge_daily_intake', 'macroforge_grocery_list', 'macroforge_meal_plan',
      'macroforge_status', 'macroforge_targets', 'macroforge_training_log', 'macroforge_weight_and_tdee',
    ]);
    /* A naming check only — it says nothing about behaviour. The assertion
       that actually holds "read-only" is the one below on the requests the
       stub received; this exists so a new mutating tool cannot be added
       without someone editing a test that says so out loud. */
    const mutating = /^macroforge_(log|add|create|update|edit|set|delete|remove|clear|write|push|post|sync)_/;
    expect(tools.filter((t) => mutating.test(t.name))).toEqual([]);
  });

  it('reads real data back through the endpoint the app already uses', async () => {
    const status = parse(await session.client.callTool({ name: 'macroforge_status', arguments: {} }));
    expect(status.hasData).toBe(true);
    expect(status.syncRev).toBe(4);
    expect(status.records.log).toBe(22);

    const targets = parse(await session.client.callTool({ name: 'macroforge_targets', arguments: {} }));
    expect(targets.dailyTargets).toEqual({ protein: 180, carbs: 250, fat: 70, kcal: 2350 });

    const intake = parse(await session.client.callTool({ name: 'macroforge_daily_intake', arguments: {} }));
    expect(intake.totals).toEqual({ protein: 225, carbs: 267, fat: 68, kcal: 2580 });

    const training = parse(await session.client.callTool({ name: 'macroforge_training_log', arguments: {} }));
    expect(training.workouts[0].exercises[0].sets[0].e1rm).toBe(234.3);
  });

  it('sent the sync code as a GET query parameter and nothing else', () => {
    expect(stub.requests.length).toBeGreaterThan(0);
    for (const r of stub.requests) {
      expect(r.method).toBe('GET');
      expect(r.path).toBe('/api/sync');
      expect(r.code).toBe(CODE);
    }
    // sinceRev=-1 on the first read, then revalidation against the rev it holds
    expect(stub.requests[0].sinceRev).toBe('-1');
    expect(stub.requests.slice(1).every((r) => r.sinceRev === '4')).toBe(true);
  });

  it('never puts the sync code in anything the client or the logs can see', async () => {
    const result = await session.client.callTool({ name: 'macroforge_grocery_list', arguments: {} });
    expect(JSON.stringify(result)).not.toContain(CODE);
    expect(session.stderr()).not.toContain(CODE);
  });

  it('surfaces a bad argument as a readable tool error, not a transport failure', async () => {
    const result = await session.client.callTool({ name: 'macroforge_daily_intake', arguments: { date: 'last tuesday' } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('YYYY-MM-DD');
  });

  it('rejects an unknown tool at the protocol level', async () => {
    await expect(session.client.callTool({ name: 'macroforge_log_meal', arguments: {} })).rejects.toThrow(/Unknown tool/);
  });

  it('answers ping', async () => {
    await expect(session.client.ping()).resolves.toBeDefined();
  });
});

describe('end to end, degraded paths', () => {
  it('reports "sync is not on" instead of failing to start', async () => {
    const stub = await startStubSync({ data: null });
    const s = await connect({ url: stub.url, code: '' });
    const result = await s.client.callTool({ name: 'macroforge_status', arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Settings → Device sync');
    await s.client.close();
    stub.server.close();
    await once(stub.server, 'close');
  });

  it('handles a code that has never synced as an empty, explained result', async () => {
    const stub = await startStubSync({ data: null });
    const s = await connect({ url: stub.url });
    const status = parse(await s.client.callTool({ name: 'macroforge_status', arguments: {} }));
    expect(status.connected).toBe(true);
    expect(status.hasData).toBe(false);
    expect(status.syncRev).toBe(0);
    await s.client.close();
    stub.server.close();
    await once(stub.server, 'close');
  });

  it('reports a server-side failure without leaking the code into the message', async () => {
    const stub = await startStubSync({ failWith: 500 });
    const s = await connect({ url: stub.url });
    const result = await s.client.callTool({ name: 'macroforge_targets', arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('HTTP 500');
    expect(JSON.stringify(result)).not.toContain(CODE);
    expect(s.stderr()).not.toContain(CODE);
    await s.client.close();
    stub.server.close();
    await once(stub.server, 'close');
  });
});

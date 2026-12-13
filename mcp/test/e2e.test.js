/* The round trip, not the log line.
 *
 * The REAL server code (api/_elite-core.js over the in-memory Redis) answers on
 * a real HTTP port, and the reference MCP client (@modelcontextprotocol/sdk,
 * devDependency only) drives the real server binary over a real stdio pipe.
 * The member connects an assistant, the assistant reads and writes through
 * it, the member removes it, and the same running server is refused. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { engine } from '../lib/app.js';
import { makeServer, listen, CODE } from './fixture.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const TODAY = engine.todayISO(); // the server dates against its own clock, so the test must too
const parse = (result) => JSON.parse(result.content[0].text);

async function connect({ url, key, extraEnv = {} }) {
  const stderr = [];
  const env = { ...getDefaultEnvironment(), MACROFORGE_BASE_URL: url, MACROFORGE_CACHE_TTL_MS: '1', ...extraEnv };
  if (key) env.MACROFORGE_AGENT_KEY = key;
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: 'pipe' });
  const client = new Client({ name: 'macroforge-e2e', version: '1.0.0' });
  // listen before the handshake so startup output is inside the leak check too
  const early = transport.stderr;
  early?.on('data', (b) => stderr.push(String(b)));
  await client.connect(transport);
  if (!early) transport.stderr?.on('data', (b) => stderr.push(String(b)));
  return { client, stderr: () => stderr.join(''), listening: !!early };
}

describe('end to end: a member-made key, used, then removed', () => {
  let server, web, mcp, key, linkId;
  beforeAll(async () => {
    server = await makeServer(TODAY);
    ({ key, linkId } = await server.connect(['see_food', 'see_weight', 'see_training', 'log_workouts']));
    web = await listen(server);
    mcp = await connect({ url: web.url, key });
  });
  afterAll(async () => { await mcp?.client.close(); web?.http.close(); });

  it('completes the handshake and reports itself', () => {
    expect(mcp.client.getServerVersion()).toMatchObject({ name: 'macroforge' });
    expect(mcp.listening).toBe(true); // stderr was captured from before the handshake
  });

  it('lists the reads, and the one write the member allowed', async () => {
    const names = (await mcp.client.listTools()).tools.map((t) => t.name);
    expect(names).toContain('macroforge_daily_intake');
    expect(names).toContain('macroforge_log_workout');
    expect(names).not.toContain('macroforge_set_targets');
    expect(names).not.toContain('macroforge_add_to_shopping_list');
  });

  it('reads real numbers back through agent.summary', async () => {
    const t = parse(await mcp.client.callTool({ name: 'macroforge_targets', arguments: {} }));
    expect(t.dailyTargets).toEqual({ protein: 160, carbs: 220, fat: 60, kcal: 160 * 4 + 220 * 4 + 60 * 9 });
    const plan = parse(await mcp.client.callTool({ name: 'macroforge_meal_plan', arguments: {} }));
    expect(plan).toMatchObject({ shared: false, missingPermission: 'see_plan' });
  });

  it('writes what it was allowed, and the member’s copy has it, labelled', async () => {
    const r = parse(await mcp.client.callTool({ name: 'macroforge_log_workout', arguments: { title: 'Pull', exercises: [{ name: 'Row', sets: [{ weight: 95, reps: 10 }] }] } }));
    expect(r.logged).toBe(true);
    const rec = server.blob().workouts.find((w) => w.id === r.id);
    expect(rec.loggedBy).toMatchObject({ name: 'Claude Desktop (AI assistant)', agent: true });
  });

  it('sent only POST /api/elite with the key in the body — never the sync code, never /api/sync', () => {
    expect(web.requests.length).toBeGreaterThan(0);
    for (const r of web.requests) {
      expect(r).toMatchObject({ method: 'POST', path: '/api/elite', hasKey: true });
      expect(String(r.action)).toMatch(/^agent\./);
    }
  });

  it('never puts the key or the sync code in anything the client or the logs can see', async () => {
    const out = JSON.stringify(await mcp.client.callTool({ name: 'macroforge_status', arguments: {} })) + mcp.stderr();
    expect(mcp.stderr()).toMatch(/assistant key configured; not logged/); // control: the log was captured, so the check below can fail
    expect(out).not.toContain(key);
    expect(out).not.toContain(CODE);
  });

  it('surfaces a bad argument as a readable tool error, not a transport failure', async () => {
    const r = await mcp.client.callTool({ name: 'macroforge_daily_intake', arguments: { date: 'yesterday' } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/YYYY-MM-DD/);
  });

  it('once the member removes the assistant, the same running server is refused', async () => {
    expect((await server.act('member.unlink', { code: CODE, linkId })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 5)); // past the 1 ms cache
    const r = await mcp.client.callTool({ name: 'macroforge_targets', arguments: {} });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/removed this assistant/);
    // and the write tools are no longer offered
    const names = (await mcp.client.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain('macroforge_log_workout');
  });
});

describe('end to end, degraded paths', () => {
  it('without a key it starts, and every tool explains how the member makes one', async () => {
    const mcp = await connect({ url: 'http://127.0.0.1:9' });
    try {
      const r = await mcp.client.callTool({ name: 'macroforge_status', arguments: {} });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/Settings → AI assistants → Other assistants \(advanced\) → Make a key/);
    } finally { await mcp.client.close(); }
  });

  it('an old configuration with a sync code is refused, and the code is never echoed', async () => {
    const mcp = await connect({ url: 'http://127.0.0.1:9', extraEnv: { MACROFORGE_SYNC_CODE: CODE } });
    try {
      const r = await mcp.client.callTool({ name: 'macroforge_targets', arguments: {} });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/no longer reads by sync code/);
      expect(JSON.stringify(r) + mcp.stderr()).not.toContain(CODE);
    } finally { await mcp.client.close(); }
  });

  it('with ASSISTANTS_NEED_ELITE=true, a paused Elite is reported as paused, and nothing is deleted', async () => {
    const server = await makeServer(TODAY, { env: { ASSISTANTS_NEED_ELITE: 'true' } });
    const { key } = await server.connect(['see_food']);
    await server.act('admin.setElite', { token: 'made-up-admin-token', eliteCode: server.eliteCode, active: false });
    const web = await listen(server);
    const mcp = await connect({ url: web.url, key });
    try {
      const r = await mcp.client.callTool({ name: 'macroforge_targets', arguments: {} });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/paused/);
      expect(server.blob().log.length).toBeGreaterThan(0);
    } finally { await mcp.client.close(); web.http.close(); }
  });
});

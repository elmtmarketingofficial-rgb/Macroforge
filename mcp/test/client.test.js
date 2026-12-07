import { describe, it, expect } from 'vitest';
import { createAgentClient, AgentError } from '../lib/client.js';
import { redactError } from '../lib/redact.js';
import { engine } from '../lib/app.js';
import { makeServer, CODE } from './fixture.js';

const KEY = 'AK-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23-4567';
const BASE = 'https://macroforge.example.test';
const TODAY = engine.todayISO();
const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function harness({ responses, clock = { t: 0 } }) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    const next = responses.shift();
    return typeof next === 'function' ? next(url, opts) : next;
  };
  const client = createAgentClient({ baseUrl: BASE, key: KEY, fetchImpl, now: () => clock.t, cacheTtlMs: 30_000, timeoutMs: 200 });
  return { client, calls, clock };
}

describe('createAgentClient against the real server', () => {
  it('reads the scoped summary with the key; the sync code is never sent or received', async () => {
    const s = await makeServer(TODAY);
    const a = await s.connect(['see_food', 'see_weight']);
    const sent = [];
    const client = createAgentClient({ baseUrl: BASE, key: a.key, fetchImpl: async (u, o) => { sent.push(o.body); return s.fetchImpl(u, o); }, today: TODAY });
    const v = await client.read();
    expect(v.synced).toBe(true);
    expect(v.assistant).toMatchObject({ name: 'Claude Desktop', scopes: ['see_food', 'see_weight'] });
    expect(v.summary.food.days.length).toBe(60);
    expect(v.summary.training).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain(CODE);
    expect(JSON.stringify(v)).not.toContain(CODE);
    expect(JSON.stringify(v)).not.toContain('Chicken thighs'); // food names never come back
  });

  it('a removed key is refused with a message the model can act on', async () => {
    const s = await makeServer(TODAY);
    const a = await s.connect(['see_food']);
    await s.act('member.unlink', { code: CODE, linkId: a.linkId });
    const client = createAgentClient({ baseUrl: BASE, key: a.key, fetchImpl: s.fetchImpl, today: TODAY });
    const err = await client.read().catch((e) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect(err.kind).toBe('bad-key');
    expect(err.message).toMatch(/removed this assistant/);
  });

  it('a write goes to agent.<action> with the key last, and drops the cached summary', async () => {
    const s = await makeServer(TODAY);
    const a = await s.connect(['see_training', 'log_workouts']);
    const client = createAgentClient({ baseUrl: BASE, key: a.key, fetchImpl: s.fetchImpl, today: TODAY, cacheTtlMs: 60_000 });
    expect((await client.read()).summary.training.workouts).toHaveLength(2);
    // a smuggled "action" or "key" in the payload cannot redirect the call
    const r = await client.write('logWorkout', { action: 'member.unlink', key: 'AK-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', workout: { date: TODAY, exercises: [{ name: 'Row', sets: [{ weight: 95, reps: 10 }] }] } });
    expect(r.id).toBeTruthy();
    expect((await client.read()).summary.training.workouts).toHaveLength(3);
  });
});

describe('createAgentClient: transport rules', () => {
  it('POSTs to /api/elite with redirect manual and the key in the body, never the URL', async () => {
    const h = harness({ responses: [json({ assistant: { scopes: [] }, summary: {}, synced: true })] });
    await h.client.read();
    expect(h.calls[0].url).toBe(`${BASE}/api/elite`);
    expect(h.calls[0].url).not.toContain(KEY);
    expect(h.calls[0].opts).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(h.calls[0].body).toMatchObject({ action: 'agent.summary', key: KEY, days: 60 });
  });

  it('serves from memory inside the TTL, then reads again', async () => {
    const body = { assistant: { scopes: [] }, summary: {}, synced: true };
    const h = harness({ responses: [json(body), json(body)] });
    await h.client.read();
    h.clock.t += 5_000;
    expect((await h.client.read()).cached).toBe(true);
    expect(h.calls).toHaveLength(1);
    h.clock.t += 31_000;
    expect((await h.client.read()).cached).toBe(false);
    expect(h.calls).toHaveLength(2);
  });

  it('collapses concurrent reads into one request', async () => {
    const h = harness({ responses: [json({ assistant: { scopes: [] }, summary: {}, synced: true })] });
    await Promise.all([h.client.read(), h.client.read(), h.client.read()]);
    expect(h.calls).toHaveLength(1);
  });

  it('refuses to follow a redirect — the destination was never checked for https', async () => {
    const h = harness({ responses: [{ ok: false, status: 307, json: async () => ({}) }] });
    const err = await h.client.read().catch((e) => e);
    expect(err.kind).toBe('redirect');
  });

  it('does not quote the response body when it fails to parse', async () => {
    const h = harness({ responses: [{ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token in {"weights":[190'); } }] });
    const err = await h.client.read().catch((e) => e);
    expect(err.kind).toBe('parse');
    expect(err.message).not.toContain('190');
  });

  it('times out a stalled body, with the budget', async () => {
    const h = harness({ responses: [(u, o) => ({ ok: true, status: 200, json: () => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) })] });
    const err = await h.client.read().catch((e) => e);
    expect(err.kind).toBe('timeout');
    expect(err.message).toMatch(/200ms/);
  });

  it('maps paused, not-permitted and limit answers to kinds, keeping the server’s words', async () => {
    const h = harness({ responses: [
      json({ error: 'paused words', reason: 'elite' }, 403),
      json({ error: 'scope words', reason: 'scope' }, 403),
      json({ error: 'That’s today’s 500 reads for this link.' }, 429),
    ] });
    for (const [kind, words] of [['paused', 'paused words'], ['scope', 'scope words'], ['limit', '500 reads']]) {
      const err = await h.client.read().catch((e) => e);
      expect(err.kind).toBe(kind);
      expect(err.message).toContain(words);
    }
  });

  it('never lets the key escape inside a network error', async () => {
    const h = harness({ responses: [() => { throw new TypeError(`fetch failed`, { cause: new Error(`connect ECONNREFUSED body={"key":"${KEY}"}`) }); }] });
    const err = await h.client.read().catch((e) => e);
    expect(redactError(err)).not.toContain(KEY);
    expect(redactError(err)).not.toContain('EFGH-JKMN');
  });

  it('forget() drops the summary — the only copy is in memory', async () => {
    const body = { assistant: { scopes: [] }, summary: {}, synced: true };
    const h = harness({ responses: [json(body), json(body)] });
    await h.client.read();
    h.client.forget();
    await h.client.read();
    expect(h.calls).toHaveLength(2);
  });
});

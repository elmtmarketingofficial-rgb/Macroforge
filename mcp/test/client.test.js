import { describe, it, expect } from 'vitest';
import { createSyncClient, SyncError } from '../lib/client.js';

const CODE = 'ABCD-EFGH-JKMN-PQRS';
const BASE = 'https://macroforge.club';

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function harness({ responses, clock = { t: 0 } }) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    const next = responses.shift();
    if (typeof next === 'function') return next(url);
    return next;
  };
  const client = createSyncClient({ baseUrl: BASE, code: CODE, fetchImpl, now: () => clock.t, cacheTtlMs: 30_000 });
  return { client, calls, clock };
}

describe('createSyncClient', () => {
  it('asks for the full snapshot first, then revalidates with sinceRev', async () => {
    const h = harness({ responses: [json({ rev: 3, data: { settings: {} } }), json({ rev: 3, unchanged: true })] });

    const first = await h.client.read();
    expect(first.rev).toBe(3);
    expect(first.cached).toBe(false);
    expect(h.calls[0].url).toContain('sinceRev=-1');
    expect(h.calls[0].url).toContain(`code=${CODE}`);

    h.clock.t += 31_000;
    const second = await h.client.read();
    expect(h.calls[1].url).toContain('sinceRev=3');
    expect(second.rev).toBe(3);
    // `unchanged` carries no body, so the snapshot has to survive it
    expect(second.data).toEqual({ settings: {} });
  });

  it('serves from memory inside the TTL instead of re-reading health data', async () => {
    const h = harness({ responses: [json({ rev: 1, data: { settings: {} } })] });
    await h.client.read();
    h.clock.t += 5_000;
    const again = await h.client.read();
    expect(again.cached).toBe(true);
    expect(h.calls).toHaveLength(1);
  });

  it('treats rev 0 as "nothing synced yet", not as a failure', async () => {
    const h = harness({ responses: [json({ rev: 0, data: null })] });
    const out = await h.client.read();
    expect(out.empty).toBe(true);
    expect(out.rev).toBe(0);
    expect(out.data).toBeNull();
  });

  it('picks the snapshot up once a rev-0 code starts syncing', async () => {
    const h = harness({ responses: [json({ rev: 0, data: null }), json({ rev: 1, data: { settings: { unit: 'kg' } } })] });
    await h.client.read();
    h.clock.t += 31_000;
    const out = await h.client.read();
    expect(h.calls[1].url).toContain('sinceRev=0');
    expect(out.empty).toBe(false);
    expect(out.data.settings.unit).toBe('kg');
  });

  it('maps the endpoint\'s own status codes to something a model can act on', async () => {
    for (const [status, kind] of [[400, 'bad-code'], [503, 'unconfigured'], [500, 'http']]) {
      const h = harness({ responses: [json({ error: 'x' }, status)] });
      await expect(h.client.read()).rejects.toMatchObject({ name: 'SyncError', kind, status });
    }
  });

  it('never lets the code escape inside a network error', async () => {
    const leaky = new Error('fetch failed', { cause: new Error(`ECONNREFUSED https://macroforge.club/api/sync?code=${CODE}&sinceRev=-1`) });
    const h = harness({ responses: [() => { throw leaky; }] });
    let thrown;
    try { await h.client.read(); } catch (err) { thrown = err; }
    expect(thrown).toBeInstanceOf(SyncError);
    expect(thrown.message).not.toContain(CODE);
    expect(thrown.message).toContain('code=[redacted]');
  });

  it('reports an aborted request as a timeout, with the budget', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const h = harness({ responses: [() => { throw abort; }] });
    await expect(h.client.read()).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('forget() drops the snapshot — the only copy is in memory', async () => {
    const h = harness({ responses: [json({ rev: 1, data: { settings: {} } }), json({ rev: 1, data: { settings: {} } })] });
    await h.client.read();
    h.client.forget();
    await h.client.read();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].url).toContain('sinceRev=-1');
  });
});

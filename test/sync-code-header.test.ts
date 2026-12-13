/* The sync code never goes in a URL (PRIVACY-FIXES.md, item 2). The code is
   the whole account and query strings land in request logs, so a pull sends
   it in the X-Sync-Code header. The server still reads the old ?code= form
   from copies of the app cached before the change. */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRedisMock, call } from './redis-mock';
// @ts-ignore — plain JS module
import { createSyncHandler } from '../api/sync.js';
// @ts-ignore — plain JS module
import { pullCodeOf, CODE_HEADER } from '../api/_sync-core.js';
import { pullRequest, syncRound, SYNC_CODE_HEADER, SYNC_STORES } from '../src/lib/sync';

const CODE = 'WXYZ-2345-6789-ABCD';
const OTHER = 'MNPQ-RSTV-WXYZ-2345';

function setup() {
  const mock = createRedisMock();
  const handler = createSyncHandler({ redis: mock.redis, configured: true });
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn = async (url: string, init: any = {}) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = String(v);
    seen.push({ url, headers });
    const u = new URL(url, 'http://local');
    const out = await call(handler, { method: init.method || 'GET', query: Object.fromEntries(u.searchParams), headers, body: init.body ? JSON.parse(init.body) : undefined });
    return { ok: out.status < 300, status: out.status, json: async () => out.body };
  };
  return { mock, handler, fetchFn, seen };
}
const payload = () => {
  const p: any = { settings: { unit: 'kg' } };
  for (const s of SYNC_STORES) p[s] = [];
  p.log = [{ id: 'a', name: 'Oats' }];
  return p;
};

describe('the sync code travels in a header (item 2)', () => {
  it('the pull request the app builds has no code in its URL, only in the header', () => {
    const r = pullRequest(CODE, 7);
    expect(r.url).toBe('/api/sync?sinceRev=7');
    expect(r.url).not.toContain(CODE);
    expect(r.url).not.toMatch(/[?&]code=/);
    expect((r.init.headers as any)[SYNC_CODE_HEADER]).toBe(CODE);
    expect(SYNC_CODE_HEADER.toLowerCase()).toBe(CODE_HEADER); // client and server agree on the name
    expect(r.init.cache).toBe('no-store');
  });

  it('a whole sync round never puts the code in any URL, and the server answers it', async () => {
    const { fetchFn, seen, mock } = setup();
    const r = await syncRound({ meta: { code: CODE, rev: 0, base: {} }, payload: payload(), fetchFn });
    expect(r.kind).toBe('done');
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (const s of seen) expect(s.url).not.toContain(CODE);
    expect(seen[0].headers['x-sync-code']).toBe(CODE);
    // and the copy really landed under this code
    expect(mock.keys('mf:sync:').length).toBe(2);
    const again = await syncRound({ meta: { code: CODE, rev: 0, base: {} }, payload: payload(), fetchFn });
    expect(again.kind).toBe('done');
  });

  it('the server reads the header, still reads the old ?code= form, and refuses neither-nor', async () => {
    const { handler, fetchFn } = setup();
    await syncRound({ meta: { code: CODE, rev: 0, base: {} }, payload: payload(), fetchFn });
    const viaHeader = await call(handler, { method: 'GET', query: { sinceRev: '-1' }, headers: { 'x-sync-code': CODE } });
    expect(viaHeader.status).toBe(200);
    expect(viaHeader.body.data.log[0].name).toBe('Oats');
    const viaOldQuery = await call(handler, { method: 'GET', query: { code: CODE, sinceRev: '-1' } });
    expect(viaOldQuery.status).toBe(200);
    expect(viaOldQuery.body.data.log[0].name).toBe('Oats');
    const neither = await call(handler, { method: 'GET', query: { sinceRev: '-1' } });
    expect(neither.status).toBe(400);
    const lower = await call(handler, { method: 'GET', query: { sinceRev: '-1' }, headers: { 'x-sync-code': CODE.toLowerCase() } });
    expect(lower.status).toBe(200);
  });

  it('the header wins over a query code, so one URL can never be answered for another code', async () => {
    const { handler, fetchFn } = setup();
    await syncRound({ meta: { code: CODE, rev: 0, base: {} }, payload: payload(), fetchFn });
    const r = await call(handler, { method: 'GET', query: { code: CODE, sinceRev: '-1' }, headers: { 'x-sync-code': OTHER } });
    expect(r.status).toBe(200);
    expect(r.body.data).toBeNull(); // OTHER has no copy
    expect(pullCodeOf({ headers: {}, query: { code: ['abcd-efgh-jkmn-pqrs'] } })).toBe('ABCD-EFGH-JKMN-PQRS');
  });

  it('a pull answer is never cacheable', async () => {
    const { mock } = setup();
    const handler = createSyncHandler({ redis: mock.redis, configured: true });
    const set: Record<string, string> = {};
    await new Promise<void>((resolve) => {
      const res: any = { status() { return res; }, json() { resolve(); return res; }, end() { resolve(); return res; }, setHeader(k: string, v: string) { set[k] = v; return res; } };
      handler({ method: 'GET', query: { sinceRev: '0' }, headers: { 'x-sync-code': CODE } }, res);
    });
    expect(set['Cache-Control']).toBe('no-store');
  });

  it('no app source builds a sync URL with the code in it', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(jsx?|tsx?)$/.test(n) && !/\.test\./.test(n)) files.push(p);
      }
    };
    walk(join(dirname(fileURLToPath(import.meta.url)), '..', 'src'));
    expect(files.length).toBeGreaterThan(10);
    const offenders = files.filter((f) => /api\/sync\?[^`'"]*code=/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

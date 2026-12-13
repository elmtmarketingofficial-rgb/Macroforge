/* No raw IP address, and no lasting fingerprint, is stored (PRIVACY-FIXES.md,
   item 3). The photo limiter counts a keyless device by a daily-salted hash of
   its address; the invite key no longer keeps a hash of each device that used
   it. The first test is the control: the old bucket, built the old way, does
   carry the address, so the check below can see one when it is there. */
import { describe, it, expect } from 'vitest';
import { createRedisMock, call } from './redis-mock';
// @ts-ignore — plain JS module
import { checkQuota, addressBucket } from '../api/photo.js';
// @ts-ignore — plain JS module
import { createInviteHandler, keyFor } from '../api/invite.js';

const IP = '203.0.113.77'; // documentation range, not a real visitor
const req = (ip = IP) => ({ headers: { 'x-forwarded-for': `${ip}, 10.0.0.1`, 'user-agent': 'Mozilla/5.0 (test)' } });
const everythingStored = (mock: ReturnType<typeof createRedisMock>) =>
  JSON.stringify([...mock.kv.entries(), ...[...mock.hashes.entries()].map(([k, h]) => [k, [...h.entries()]])]) + JSON.stringify(mock.calls);
const DAY1 = new Date('2026-12-12T15:00:00Z');
const DAY2 = new Date('2026-12-13T15:00:00Z');

describe('the photo limiter stores no address (item 3)', () => {
  it('CONTROL: the old bucket held the raw address, and this check sees it', async () => {
    const mock = createRedisMock();
    await mock.redis('INCR', `mf:photoq:i:${IP}:2026-12-12`); // what api/photo.js wrote until 12 Dec 2026
    expect(everythingStored(mock)).toContain(IP);
  });

  it('a keyless scan is counted under a hash: the address is in no key, value or call', async () => {
    const mock = createRedisMock();
    const q = await checkQuota(req(), '', { redis: mock.redis, configured: true, salt: 'server-secret', now: DAY1 });
    expect(q.ok).toBe(true);
    expect(q.keyed).toBe(false);
    const keys = mock.keys('mf:photoq:');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^mf:photoq:i:[0-9a-f]{24}:2026-12-12$/);
    expect(everythingStored(mock)).not.toContain(IP);
    expect(everythingStored(mock)).not.toContain('203.0.113');
  });

  it('same address, same day: one bucket that still limits; next day or another address: a different one', async () => {
    const mock = createRedisMock();
    const opts = { redis: mock.redis, configured: true, salt: 'server-secret', now: DAY1 };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await checkQuota(req(), '', opts));
    expect(results.map((r) => r.ok)).toEqual([true, true, true, false]); // 3 a day without a key
    expect(mock.keys('mf:photoq:')).toHaveLength(1);
    expect(addressBucket(req(), '2026-12-12', 's')).not.toBe(addressBucket(req(), '2026-12-13', 's'));
    expect(addressBucket(req(), '2026-12-12', 's')).not.toBe(addressBucket(req('198.51.100.4'), '2026-12-12', 's'));
    expect(addressBucket(req(), '2026-12-12', 's')).not.toBe(addressBucket(req(), '2026-12-12', 'other-secret'));
    const next = await checkQuota(req(), '', { ...opts, now: DAY2 });
    expect(next.ok).toBe(true);
  });

  it('a device with a valid key is still counted by the key, 30 a day', async () => {
    const mock = createRedisMock();
    const key = await keyFor('tester@example.com', { redis: mock.redis, configured: true });
    const q = await checkQuota(req(), key, { redis: mock.redis, configured: true, salt: 's', now: DAY1 });
    expect(q.keyed).toBe(true);
    expect(q.cap).toBe(30);
    expect(everythingStored(mock)).not.toContain(IP);
  });
});

describe('an invite key keeps no device fingerprints (item 3)', () => {
  it('redeeming a key stores nothing about the device', async () => {
    const mock = createRedisMock();
    const handler = createInviteHandler({ redis: mock.redis, configured: true });
    const key = await keyFor('tester@example.com', { redis: mock.redis, configured: true });
    const r = await call(handler, { method: 'POST', body: { key }, headers: req().headers });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const rec = JSON.parse(mock.hashes.get('mf:invites')!.get(key)!);
    expect(Object.keys(rec).sort()).toEqual(['email', 'ts']);
    expect(everythingStored(mock)).not.toContain(IP);
  });

  it('a record from before the change loses its device list the next time its key is used', async () => {
    const mock = createRedisMock();
    await mock.redis('HSET', 'mf:invites', 'oldkey123', JSON.stringify({ email: 'early@example.com', ts: 1, devices: ['aaaabbbbccccdddd', 'eeeeffff00001111'], last: 2 }));
    const handler = createInviteHandler({ redis: mock.redis, configured: true });
    const r = await call(handler, { method: 'POST', body: { key: 'oldkey123' }, headers: req().headers });
    expect(r.status).toBe(200);
    const rec = JSON.parse(mock.hashes.get('mf:invites')!.get('oldkey123')!);
    expect(rec).toEqual({ email: 'early@example.com', ts: 1 });
  });

  it('there is no device cap any more, and an unknown key is still refused', async () => {
    const mock = createRedisMock();
    const handler = createInviteHandler({ redis: mock.redis, configured: true });
    const key = await keyFor('tester@example.com', { redis: mock.redis, configured: true });
    for (let i = 0; i < 12; i++) {
      const r = await call(handler, { method: 'POST', body: { key }, headers: req(`198.51.100.${i}`).headers });
      expect(r.status).toBe(200);
    }
    const bad = await call(handler, { method: 'POST', body: { key: 'notarealkey' } });
    expect(bad.status).toBe(403);
  });
});

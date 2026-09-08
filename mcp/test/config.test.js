import { describe, it, expect } from 'vitest';
import { loadConfig, DEFAULT_BASE_URL } from '../lib/config.js';

const CODE = 'ABCD-EFGH-JKMN-PQRS';

describe('loadConfig', () => {
  it('treats a missing code as "sync is off", not as an error to shout about', () => {
    const c = loadConfig({});
    expect(c.ok).toBe(false);
    expect(c.reason).toBe('no-sync-code');
    expect(c.message).toContain('Settings → Device sync');
  });

  it('rejects a malformed code without repeating it back', () => {
    const c = loadConfig({ MACROFORGE_SYNC_CODE: 'hunter2-not-a-code' });
    expect(c.ok).toBe(false);
    expect(c.reason).toBe('bad-sync-code');
    expect(c.message).not.toContain('hunter2');
  });

  it('normalises the code the same way the app does', () => {
    expect(loadConfig({ MACROFORGE_SYNC_CODE: 'abcd efgh jkmn pqrs' }).code).toBe(CODE);
    expect(loadConfig({ MACROFORGE_SYNC_CODE: 'ABCDEFGHJKMNPQRS' }).code).toBe(CODE);
    // O→0 and I→1, matching normSyncCode's misread handling
    expect(loadConfig({ MACROFORGE_SYNC_CODE: 'ABCO-EFGH-JKMN-PQRS' }).code).toBe('ABC0-EFGH-JKMN-PQRS');
  });

  it('defaults to the production origin', () => {
    expect(loadConfig({ MACROFORGE_SYNC_CODE: CODE }).baseUrl).toBe(DEFAULT_BASE_URL);
  });

  it('refuses plaintext http to anywhere but loopback — this is health data', () => {
    const c = loadConfig({ MACROFORGE_SYNC_CODE: CODE, MACROFORGE_BASE_URL: 'http://macroforge.club' });
    expect(c.ok).toBe(false);
    expect(c.reason).toBe('insecure-base-url');
  });

  it('allows http on loopback so `vercel dev` works', () => {
    expect(loadConfig({ MACROFORGE_SYNC_CODE: CODE, MACROFORGE_BASE_URL: 'http://127.0.0.1:3000' }).baseUrl).toBe('http://127.0.0.1:3000');
    expect(loadConfig({ MACROFORGE_SYNC_CODE: CODE, MACROFORGE_BASE_URL: 'http://localhost:3000/' }).baseUrl).toBe('http://localhost:3000');
  });

  it('strips a trailing slash so URLs do not double up', () => {
    expect(loadConfig({ MACROFORGE_SYNC_CODE: CODE, MACROFORGE_BASE_URL: 'https://example.test/' }).baseUrl).toBe('https://example.test');
  });

  it('falls back on nonsense timeouts rather than disabling them', () => {
    const c = loadConfig({ MACROFORGE_SYNC_CODE: CODE, MACROFORGE_TIMEOUT_MS: '-1', MACROFORGE_CACHE_TTL_MS: 'abc' });
    expect(c.timeoutMs).toBe(10_000);
    expect(c.cacheTtlMs).toBe(30_000);
  });
});

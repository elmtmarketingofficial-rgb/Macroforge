import { describe, it, expect } from 'vitest';
import { loadConfig, DEFAULT_BASE_URL } from '../lib/config.js';

const KEY = 'AK-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23-4567';

describe('loadConfig', () => {
  it('needs an assistant key, and says where the member makes one', () => {
    const c = loadConfig({});
    expect(c.ok).toBe(false);
    expect(c.reason).toBe('no-agent-key');
    expect(c.message).toMatch(/Settings → Elite → AI assistants/);
  });

  it('no longer accepts a sync code, and says why without repeating it', () => {
    const code = 'ABCD-EFGH-JKMN-PQRS';
    const c = loadConfig({ MACROFORGE_SYNC_CODE: code });
    expect(c.ok).toBe(false);
    expect(c.reason).toBe('sync-code-retired');
    expect(c.message).toMatch(/whole account/);
    expect(c.message).not.toContain(code);
  });

  it('rejects a malformed key without repeating it back', () => {
    const c = loadConfig({ MACROFORGE_AGENT_KEY: 'AK-NOT-A-REAL-KEY-12' });
    expect(c.ok).toBe(false);
    expect(c.reason).toBe('bad-agent-key');
    expect(c.message).not.toContain('NOT-A-REAL');
  });

  it('normalises the key the way the server does (case, separators, misread letters)', () => {
    const c = loadConfig({ MACROFORGE_AGENT_KEY: 'ak abcd efgh jkmn pqrs tvwx yz23 4567' });
    expect(c.ok).toBe(true);
    expect(c.key).toBe(KEY);
    // control: a sync-code-shaped value is not a key
    expect(loadConfig({ MACROFORGE_AGENT_KEY: 'ABCD-EFGH-JKMN-PQRS' }).ok).toBe(false);
  });

  it('defaults to the production origin', () => {
    expect(loadConfig({ MACROFORGE_AGENT_KEY: KEY }).baseUrl).toBe(DEFAULT_BASE_URL);
  });

  it('refuses plaintext http to anywhere but loopback — this is health data', () => {
    for (const url of ['http://macroforge.club', 'http://localhost.evil.com', 'http://127.0.0.1.evil.com', 'ftp://localhost']) {
      const c = loadConfig({ MACROFORGE_AGENT_KEY: KEY, MACROFORGE_BASE_URL: url });
      expect(c.ok, url).toBe(false);
      expect(c.reason).toBe('insecure-base-url');
    }
  });

  it('allows http on loopback so `vercel dev` works, and https anywhere', () => {
    for (const url of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'https://preview.example.test']) {
      expect(loadConfig({ MACROFORGE_AGENT_KEY: KEY, MACROFORGE_BASE_URL: url }).ok, url).toBe(true);
    }
  });

  it('drops any query or fragment the base URL carried, and a trailing slash', () => {
    expect(loadConfig({ MACROFORGE_AGENT_KEY: KEY, MACROFORGE_BASE_URL: 'https://a.example.test/?x=1#y' }).baseUrl).toBe('https://a.example.test');
    expect(loadConfig({ MACROFORGE_AGENT_KEY: KEY, MACROFORGE_BASE_URL: 'https://a.example.test/app/' }).baseUrl).toBe('https://a.example.test/app');
  });

  it('falls back on nonsense timeouts rather than disabling them', () => {
    const c = loadConfig({ MACROFORGE_AGENT_KEY: KEY, MACROFORGE_TIMEOUT_MS: 'soon', MACROFORGE_CACHE_TTL_MS: '-5' });
    expect(c.timeoutMs).toBe(10_000);
    expect(c.cacheTtlMs).toBe(30_000);
  });
});

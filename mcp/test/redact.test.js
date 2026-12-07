import { describe, it, expect } from 'vitest';
import { redact, redactError } from '../lib/redact.js';

describe('redact: assistant keys', () => {
  const KEY = 'AK-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23-4567';
  it('strips a whole key, not a 16-character bite of it', () => {
    const out = redact(`using ${KEY} now`);
    expect(out).toBe('using [redacted-assistant-key] now');
  });
  it('strips a key typed lower-case, with spaces, or with no separators', () => {
    for (const k of [KEY.toLowerCase(), KEY.replace(/-/g, ' '), KEY.replace(/-/g, '')]) expect(redact(`x ${k} y`)).not.toMatch(/ABCD|abcd/);
  });
  it('strips "key":"…" in a quoted request body', () => {
    expect(redact('{"action":"agent.summary","key":"whatever-it-is"}')).toBe('{"action":"agent.summary","key":"[redacted]"}');
  });
  it('control: leaves ordinary text alone', () => {
    expect(redact('Bench press 185x5 on 2026-12-07')).toBe('Bench press 185x5 on 2026-12-07');
  });
});

const CODE = 'ABCD-EFGH-JKMN-PQRS';

describe('redact', () => {
  it('strips the code out of a request URL', () => {
    const out = redact(`fetch failed: https://macroforge.club/api/sync?code=${CODE}&sinceRev=3`);
    expect(out).not.toContain(CODE);
    expect(out).toContain('code=[redacted]');
    expect(out).toContain('sinceRev=3');
  });
  it('strips a bare code anywhere in the string', () => {
    expect(redact(`no data for ${CODE} yet`)).toBe('no data for [redacted-sync-code] yet');
  });
  it('strips an unnormalised, lower-case code', () => {
    expect(redact('abcd-efgh-jkmn-pqrs')).toBe('[redacted-sync-code]');
  });
  it('handles a code=… parameter that is not last', () => {
    expect(redact(`?sinceRev=1&code=${CODE}&x=2`)).toBe('?sinceRev=1&code=[redacted]&x=2');
  });
  it('leaves ordinary text alone', () => {
    expect(redact('HTTP 500 from the sync endpoint')).toBe('HTTP 500 from the sync endpoint');
  });
  it('is idempotent — strings pass through it more than once', () => {
    const once = redact(`https://macroforge.club/api/sync?code=${CODE}&sinceRev=3`);
    expect(redact(once)).toBe(once);
    expect(redact(redact(redact(`bare ${CODE}`)))).toBe('bare [redacted-sync-code]');
  });
});

describe('redactError', () => {
  it('follows Error.cause, where fetch hides the URL', () => {
    const cause = new Error(`connect ECONNREFUSED for https://macroforge.club/api/sync?code=${CODE}`);
    const out = redactError(new Error('fetch failed', { cause }));
    expect(out).not.toContain(CODE);
    expect(out).toContain('cause:');
  });
  it('collapses to a single line, because stdio messages cannot contain newlines', () => {
    const err = new Error('line one\nline two');
    expect(redactError(err)).toBe('Error: line one line two');
  });
  it('survives a non-Error throw', () => {
    expect(redactError({ weird: true })).toBe('{"weird":true}');
    expect(redactError(undefined)).toBe('undefined');
  });
});

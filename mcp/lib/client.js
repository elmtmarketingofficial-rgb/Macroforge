/* Reads the user's synced snapshot through the endpoint the app already uses
   (api/sync.js GET). No second sync path, no second store, and nothing is
   written back — v1 is read-only, so this client only ever issues GET.

   The snapshot is held in memory for cacheTtlMs and then revalidated with
   `sinceRev`, which the endpoint answers with `{rev, unchanged:true}` and no
   body. That keeps a chatty assistant from re-downloading a megabyte of food
   log every question, and keeps the data off disk entirely — there is no cache
   file to delete. */
import { redactError } from './redact.js';

export class SyncError extends Error {
  constructor(message, { status = null, kind = 'network' } = {}) {
    super(message);
    this.name = 'SyncError';
    this.status = status;
    this.kind = kind;
  }
}

export function createSyncClient({ baseUrl, code, timeoutMs = 10_000, cacheTtlMs = 30_000, fetchImpl, now = Date.now }) {
  const doFetch = fetchImpl || globalThis.fetch;
  let cache = null; // { rev, data, at }

  async function get(sinceRev) {
    const url = `${baseUrl}/api/sync?code=${encodeURIComponent(code)}&sinceRev=${sinceRev}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await doFetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    } catch (err) {
      /* A fetch rejection carries the URL — and therefore the code — in its
         cause on several runtimes. It does not get through unredacted. */
      const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
      throw new SyncError(
        aborted
          ? `Timed out after ${timeoutMs}ms reaching the MacroForge sync endpoint.`
          : `Could not reach the MacroForge sync endpoint: ${redactError(err)}`,
        { kind: aborted ? 'timeout' : 'network' },
      );
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 400) throw new SyncError('The sync endpoint rejected the sync code as malformed.', { status: 400, kind: 'bad-code' });
    if (res.status === 503) throw new SyncError('MacroForge sync storage is not configured on the server.', { status: 503, kind: 'unconfigured' });
    if (!res.ok) throw new SyncError(`The MacroForge sync endpoint returned HTTP ${res.status}.`, { status: res.status, kind: 'http' });

    let body;
    try {
      body = await res.json();
    } catch (err) {
      throw new SyncError(`The sync endpoint returned a body that is not JSON: ${redactError(err)}`, { status: res.status, kind: 'parse' });
    }
    return body;
  }

  return {
    /** @returns {Promise<{rev:number, data:object|null, empty:boolean, fetchedAt:number, cached:boolean}>} */
    async read() {
      const t = now();
      if (cache && t - cache.at < cacheTtlMs) {
        return { rev: cache.rev, data: cache.data, empty: cache.rev === 0, fetchedAt: cache.at, cached: true };
      }

      const body = await get(cache ? cache.rev : -1);
      const rev = Number(body && body.rev) || 0;

      /* rev 0 means this code has never pushed — a real, expected state, not an
         error. It is what a user who created a code and has not synced yet has. */
      if (rev === 0) {
        cache = { rev: 0, data: null, at: t };
        return { rev: 0, data: null, empty: true, fetchedAt: t, cached: false };
      }
      if (body.unchanged && cache) {
        cache = { rev, data: cache.data, at: t };
        return { rev, data: cache.data, empty: false, fetchedAt: t, cached: true };
      }
      const data = body && typeof body.data === 'object' ? body.data : null;
      cache = { rev, data, at: t };
      return { rev, data, empty: data == null, fetchedAt: t, cached: false };
    },

    /** Drop the in-memory snapshot. Nothing else holds it. */
    forget() {
      cache = null;
    },
  };
}

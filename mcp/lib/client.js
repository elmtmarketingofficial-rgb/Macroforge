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
  let inFlight = null;

  /* One definition of "there is nothing usable here", used by every return
     path. Deriving it from `rev` on one path and from `data` on another is how
     the same snapshot came back empty once and then as a set of zeros — which
     an assistant reads as "you ate nothing today" rather than "the read
     failed". `api/sync.js:30-36` can genuinely return rev > 0 with data null
     when the blob is missing or fails to parse. */
  const snapshot = (rev, data, at, cached) => ({ rev, data, empty: data == null, fetchedAt: at, cached });

  async function get(sinceRev) {
    const url = `${baseUrl}/api/sync?code=${encodeURIComponent(code)}&sinceRev=${sinceRev}`;
    const ctrl = new AbortController();
    /* The deadline covers the body, not just the headers. Clearing it once
       headers arrive leaves a stalled body hanging a tool call forever, with
       no error and no timeout — the quietest failure available. */
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const abortError = (err) => {
      const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
      return new SyncError(
        aborted
          ? `Timed out after ${timeoutMs}ms reading from the MacroForge sync endpoint.`
          : `Could not reach the MacroForge sync endpoint: ${redactError(err)}`,
        { kind: aborted ? 'timeout' : 'network' },
      );
    };

    try {
      let res;
      try {
        /* `manual` rather than `follow`: the https check in config.js applies
           to the configured origin, and a redirect would carry the code in the
           query string to somewhere that was never checked. */
        res = await doFetch(url, { signal: ctrl.signal, redirect: 'manual', headers: { accept: 'application/json' } });
      } catch (err) {
        /* A fetch rejection carries the URL — and therefore the code — in its
           cause on several runtimes. It does not get through unredacted. */
        throw abortError(err);
      }

      if (res.status >= 300 && res.status < 400) {
        throw new SyncError(`The sync endpoint redirected (HTTP ${res.status}). Redirects are not followed, because the destination has not been checked for https.`, { status: res.status, kind: 'redirect' });
      }
      if (res.status === 400) throw new SyncError('The sync endpoint rejected the sync code as malformed.', { status: 400, kind: 'bad-code' });
      if (res.status === 503) throw new SyncError('MacroForge sync storage is not configured on the server.', { status: 503, kind: 'unconfigured' });
      if (!res.ok) throw new SyncError(`The MacroForge sync endpoint returned HTTP ${res.status}.`, { status: res.status, kind: 'http' });

      try {
        return await res.json();
      } catch (err) {
        if (err instanceof SyncError) throw err;
        /* The parse error is deliberately not quoted: V8 puts a fragment of
           the body into it, and the body is the user's health data. */
        if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) throw abortError(err);
        throw new SyncError('The sync endpoint returned a body that is not valid JSON.', { status: res.status, kind: 'parse' });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async function refresh(t) {
    const body = await get(cache ? cache.rev : -1);
    const rev = Number(body && body.rev) || 0;

    /* rev 0 means this code has never pushed — a real, expected state, not an
       error. It is what a user who created a code and has not synced yet has. */
    if (rev === 0) {
      cache = { rev: 0, data: null, at: t };
      return snapshot(0, null, t, false);
    }
    if (body.unchanged && cache) {
      cache = { rev, data: cache.data, at: t };
      return snapshot(rev, cache.data, t, true);
    }
    const data = body && typeof body.data === 'object' ? body.data : null;
    cache = { rev, data, at: t };
    return snapshot(rev, data, t, false);
  }

  return {
    /** @returns {Promise<{rev:number, data:object|null, empty:boolean, fetchedAt:number, cached:boolean}>} */
    async read() {
      const t = now();
      if (cache && t - cache.at < cacheTtlMs) return snapshot(cache.rev, cache.data, cache.at, true);
      /* Several tool calls can arrive together — a JSON-RPC batch is enough —
         and they all want the same snapshot. One read serves all of them. */
      if (!inFlight) inFlight = refresh(t).finally(() => { inFlight = null; });
      return inFlight;
    },

    /** Drop the in-memory snapshot. Nothing else holds it. */
    forget() {
      cache = null;
    },
  };
}

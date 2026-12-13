/* Talks to MacroForge's Elite endpoint (POST /api/elite) with the assistant
   key the member made. Reads are `agent.summary`: the scoped summary the
   server builds, never the raw synced copy. Writes are `agent.<action>`, and
   the server allows each only if the member ticked that permission.

   The summary is held in memory for cacheTtlMs, so a chatty assistant does
   not spend the member's daily read allowance on every question, and it is
   never written to disk — there is no cache file to delete. A write drops it,
   so the next read shows the change. */
import { redactError } from './redact.js';

export class AgentError extends Error {
  constructor(message, { status = null, kind = 'network' } = {}) {
    super(message);
    this.name = 'AgentError';
    this.status = status;
    this.kind = kind;
  }
}

/** The member's view of what this assistant may do, kept short for the model. */
const MESSAGES = {
  401: ['bad-key', 'MacroForge does not recognise this assistant key. The member may have removed this assistant in the app (Settings → AI assistants); a new key is needed.'],
  429: ['limit', null],
  503: ['unconfigured', 'MacroForge\'s server is not available right now.'],
};

export function createAgentClient({ baseUrl, key, timeoutMs = 10_000, cacheTtlMs = 30_000, days = 60, fetchImpl, now = Date.now, today }) {
  const doFetch = fetchImpl || globalThis.fetch;
  let cache = null; // { body, at }
  let inFlight = null;

  async function post(payload) {
    const ctrl = new AbortController();
    /* The deadline covers the body, not just the headers. Clearing it once
       headers arrive leaves a stalled body hanging a tool call forever, with
       no error and no timeout — the quietest failure available. */
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const abortError = (err) => {
      const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
      return new AgentError(
        aborted ? `Timed out after ${timeoutMs}ms talking to MacroForge.` : `Could not reach MacroForge: ${redactError(err)}`,
        { kind: aborted ? 'timeout' : 'network' },
      );
    };
    try {
      let res;
      try {
        /* `manual` rather than `follow`: the https check in config.js applies
           to the configured origin, and a redirect would carry the key to
           somewhere that was never checked. */
        res = await doFetch(`${baseUrl}/api/elite`, {
          method: 'POST',
          signal: ctrl.signal,
          redirect: 'manual',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ ...payload, key }),
        });
      } catch (err) {
        throw abortError(err);
      }
      if (res.status >= 300 && res.status < 400) {
        throw new AgentError(`MacroForge redirected (HTTP ${res.status}). Redirects are not followed, because the destination has not been checked for https.`, { status: res.status, kind: 'redirect' });
      }
      let body;
      try {
        body = await res.json();
      } catch (err) {
        if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) throw abortError(err);
        /* The parse error is deliberately not quoted: V8 puts a fragment of
           the body into it, and the body is the member's health data. */
        if (res.ok) throw new AgentError('MacroForge returned a body that is not valid JSON.', { status: res.status, kind: 'parse' });
        body = {};
      }
      if (!res.ok) {
        const [kind, fixed] = MESSAGES[res.status] || [res.status === 403 ? (body && body.reason === 'elite' ? 'paused' : 'scope') : 'http', null];
        /* The server's own error text is written for people and names no
           secret; it is still scrubbed on the way out. */
        const said = body && typeof body.error === 'string' ? body.error : `MacroForge returned HTTP ${res.status}.`;
        throw new AgentError(fixed || said, { status: res.status, kind });
      }
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  const todayOf = () => (typeof today === 'function' ? today() : today);
  async function refresh(t) {
    const body = await post({ action: 'agent.summary', days, ...(todayOf() ? { today: todayOf() } : {}) });
    cache = { body, at: t };
    return view(body, t, false);
  }
  const view = (body, at, cached) => ({
    assistant: body.assistant || null,
    summary: body.summary || null,
    synced: !!body.synced,
    empty: !body.synced,
    fetchedAt: at,
    cached,
  });

  return {
    /** @returns {Promise<{assistant: object, summary: object, synced: boolean, empty: boolean, fetchedAt: number, cached: boolean}>} */
    async read() {
      const t = now();
      if (cache && t - cache.at < cacheTtlMs) return view(cache.body, cache.at, true);
      /* Several tool calls can arrive together — a JSON-RPC batch is enough —
         and they all want the same summary. One read serves all of them. */
      if (!inFlight) inFlight = refresh(t).finally(() => { inFlight = null; });
      return inFlight;
    },

    /** A change the member allowed: agent.logWorkout, agent.addShopping, agent.assign … */
    async write(action, payload) {
      const body = await post({ ...payload, ...(todayOf() ? { today: todayOf() } : {}), action: `agent.${action}` });
      cache = null; // the next read shows the change
      return body;
    },

    /** A computation on the member's data that changes nothing (agent.planWeek,
     *  agent.swapMeal): the summary in memory stays valid. */
    async ask(action, payload) {
      return post({ ...payload, ...(todayOf() ? { today: todayOf() } : {}), action: `agent.${action}` });
    },

    /** Drop the in-memory summary. Nothing else holds it. */
    forget() {
      cache = null;
    },
  };
}

/* The sync code is the whole credential — there is no password behind it. Any
   string this server hands to a client (or writes to stderr) goes through here
   first, because the two places a code leaks are a URL in a fetch error and an
   error message that echoes its input. Over-redacting is the safe failure, so
   the pattern is deliberately broad: a date range like 2026-0101-2026-0101
   would be scrubbed too, and that costs nothing. */

/* `?code=` / `&code=` in any URL, including the one the fetch error carries.
   The lookahead makes this idempotent: strings pass through here more than
   once (redactError on the way out of a catch, then again at the stderr
   boundary) and a second pass must not chew into its own placeholder. */
const QUERY_RE = /([?&](?:code|sync_?code)=)(?!\[redacted\])[^&\s"'`)\]]*/gi;
/* A bare code in XXXX-XXXX-XXXX-XXXX form. The server's own CODE_RE
   (api/sync.js:8) accepts any [A-Z0-9], so match that, not the narrower
   alphabet the generator uses. Case-insensitive: an unnormalised env value
   can reach an error message before normSyncCode has touched it. */
const CODE_RE = /\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/gi;

/** Scrub sync codes out of any value, following Error.cause chains. */
export function redact(value) {
  return scrub(stringify(value));
}

/** A redacted, single-line description of a thrown value — safe for stderr and
 *  for the `isError` payload a client will show its model. */
export function redactError(err) {
  const text = stringify(err);
  const cause = err && err.cause != null && err.cause !== err ? ` (cause: ${stringify(err.cause)})` : '';
  return scrub(`${text}${cause}`).replace(/\s+/g, ' ').trim();
}

const scrub = (s) => s.replace(QUERY_RE, '$1[redacted]').replace(CODE_RE, '[redacted-sync-code]');

function stringify(v) {
  if (v == null) return String(v);
  if (typeof v === 'string') return v;
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return Object.prototype.toString.call(v); } }
  return String(v);
}

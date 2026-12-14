/* Upstash Redis over REST. Reads env from either the Upstash Vercel
   integration (UPSTASH_*) or Vercel KV naming (KV_REST_API_*). When neither
   is present every endpoint degrades gracefully instead of erroring. */
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

export const configured = Boolean(URL_ && TOKEN);

export async function redis(...cmd) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

/* Several commands in one round trip (14 Dec 2026: api/track.js made six
   calls per event). Upstash's /pipeline takes an array of commands and
   returns one { result } or { error } per command, in order. Nothing is
   atomic: it is only fewer trips. Throws on the first command that failed,
   as Promise.all over redis() would have. */
export async function pipeline(cmds) {
  const res = await fetch(`${URL_}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error((data && data.error) || 'pipeline failed');
  return data.map((d) => { if (d.error) throw new Error(d.error); return d.result; });
}

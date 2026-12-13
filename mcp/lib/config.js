/* Configuration is one key, one origin and one rule: health data never leaves
   the machine over plaintext. Nothing here is written to disk, and no failure
   message ever contains the key itself.

   The key is an assistant key the member made in the app (Settings → AI
   assistants → Other assistants (advanced) → Make a key). It names exactly one link the
   member approved, reaches only what they ticked, and stops working the
   moment they remove it. It is never the sync code: a sync code is the whole
   account, readable and writable, and cannot be withdrawn without moving
   every device to a new one. */
import { eliteLib } from './app.js';

export const DEFAULT_BASE_URL = 'https://macroforge.club';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * @returns {{ok: true, key: string, baseUrl: string, timeoutMs: number, cacheTtlMs: number}}
 *        | {ok: false, reason: string, message: string}
 */
export function loadConfig(env = process.env) {
  const raw = env.MACROFORGE_AGENT_KEY;
  if (!raw || !String(raw).trim()) {
    return {
      ok: false,
      reason: env.MACROFORGE_SYNC_CODE ? 'sync-code-retired' : 'no-agent-key',
      message:
        (env.MACROFORGE_SYNC_CODE
          ? 'This server no longer reads by sync code — a sync code is your whole account, so it is not given to an assistant. Remove MACROFORGE_SYNC_CODE from this server\'s configuration. '
          : 'No assistant key configured. ') +
        'In MacroForge: Settings → AI assistants → Other assistants (advanced) → Make a key. Name it, tick what it may see ' +
        'and do, and put the key it shows you in MACROFORGE_AGENT_KEY in this server\'s MCP configuration.',
    };
  }

  const key = eliteLib.normAgentKey(String(raw));
  if (!key) {
    return {
      ok: false,
      reason: 'bad-agent-key',
      message:
        'MACROFORGE_AGENT_KEY is not a valid assistant key. It starts AK- and has seven groups of four characters. ' +
        'Copy it from the app when you connect the assistant; it is shown once. (The value you set is not repeated here ' +
        'on purpose — it is a credential.)',
    };
  }

  const baseRaw = String(env.MACROFORGE_BASE_URL || DEFAULT_BASE_URL).trim();
  let url;
  try {
    url = new URL(baseRaw);
  } catch {
    return { ok: false, reason: 'bad-base-url', message: `MACROFORGE_BASE_URL is not a URL: ${baseRaw}` };
  }
  /* https anywhere, or http against loopback for `vercel dev`. Stated as an
     allowlist of two literal shapes rather than "not https implies loopback",
     which also admitted ftp:, ws: and anything else pointed at localhost.
     `url.hostname` is parsed and normalised, and it is compared against a Set
     of literals — no prefix match, no interpolation. That is what keeps
     `localhost.evil.com` and `127.0.0.1.evil.com` out. */
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
  if (!secure) {
    return {
      ok: false,
      reason: 'insecure-base-url',
      message: `MACROFORGE_BASE_URL must be https (this is health data), or http on loopback for local development. Got ${url.protocol}//${url.hostname}.`,
    };
  }

  return {
    ok: true,
    key,
    baseUrl: url.origin + url.pathname.replace(/\/+$/, ''),
    timeoutMs: positive(env.MACROFORGE_TIMEOUT_MS, 10_000),
    cacheTtlMs: positive(env.MACROFORGE_CACHE_TTL_MS, 30_000),
  };
}

const positive = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/* Configuration is two environment variables and one rule: health data never
   leaves the machine over plaintext. Nothing here is written to disk, and no
   failure message ever contains the code itself. */
import { syncLib } from './app.js';

export const DEFAULT_BASE_URL = 'https://macroforge.club';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * @returns {{ok: true, code: string, baseUrl: string, timeoutMs: number, cacheTtlMs: number}}
 *        | {ok: false, reason: string, message: string}
 */
export function loadConfig(env = process.env) {
  const raw = env.MACROFORGE_SYNC_CODE;
  if (!raw || !String(raw).trim()) {
    return {
      ok: false,
      reason: 'no-sync-code',
      message:
        'No sync code configured. MacroForge keeps everything on-device until you turn sync on, so there is ' +
        'nothing for this server to read yet. In the app: Settings → Device sync → create a sync code, then set ' +
        'MACROFORGE_SYNC_CODE to it in this server\'s MCP configuration.',
    };
  }

  const code = syncLib.normSyncCode(String(raw));
  if (!code) {
    return {
      ok: false,
      reason: 'bad-sync-code',
      message:
        'MACROFORGE_SYNC_CODE is not a valid sync code. It is 16 characters in four groups, like ' +
        'ABCD-EFGH-JKMN-PQRS. Copy it from Settings → Device sync in the app. (The value you set is not ' +
        'repeated here on purpose — it is a credential.)',
    };
  }

  const baseRaw = String(env.MACROFORGE_BASE_URL || DEFAULT_BASE_URL).trim();
  let url;
  try {
    url = new URL(baseRaw);
  } catch {
    return { ok: false, reason: 'bad-base-url', message: `MACROFORGE_BASE_URL is not a URL: ${baseRaw}` };
  }
  /* http is allowed only against a loopback host, for `vercel dev`. Anywhere
     else it would put weigh-ins and food logs on the wire in the clear. */
  if (url.protocol !== 'https:' && !LOCAL_HOSTS.has(url.hostname)) {
    return {
      ok: false,
      reason: 'insecure-base-url',
      message: `MACROFORGE_BASE_URL must be https (this is health data). Got ${url.protocol}//${url.hostname}.`,
    };
  }

  return {
    ok: true,
    code,
    baseUrl: url.origin + url.pathname.replace(/\/+$/, ''),
    timeoutMs: positive(env.MACROFORGE_TIMEOUT_MS, 10_000),
    cacheTtlMs: positive(env.MACROFORGE_CACHE_TTL_MS, 30_000),
  };
}

const positive = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

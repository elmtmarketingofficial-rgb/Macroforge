/* The hosted assistant connector: https://macroforge.club/mcp.

   A member pastes that one link into Claude (Customize → Connectors → Add
   custom connector) or ChatGPT, a MacroForge page opens, they tick what the
   assistant may see and do, and approve. Nothing to install, no key to copy.

   What it is, piece by piece, all inside the existing api/elite.js function
   (the Hobby plan allows 12 functions and MacroForge uses all 12; vercel.json
   rewrites /mcp, /oauth/* and the /.well-known documents to it):

   - /mcp: the Model Context Protocol over Streamable HTTP, stateless, JSON
     responses. Protocol, tools and the read/write client are the stdio
     server's own modules (mcp/lib/protocol.js, tools.js, client.js), so both
     routes list the same tools and return the same results. Every request is
     authorised by `Authorization: Bearer` — an access token from the flow
     below, or an AK- key a member made in the app.
   - OAuth 2.1 as the MCP authorization spec describes it: protected-resource
     metadata (RFC 9728), authorization-server metadata (RFC 8414), dynamic
     client registration (RFC 7591), authorization code with PKCE S256 only,
     exact redirect_uri match, `iss` on every authorization response
     (RFC 9207), rotating refresh tokens. Every code and token is stored as a
     SHA-256 hash only.
   - The member's approval: /oauth/authorize checks the request and sends the
     browser to /connect (connect.html) with a one-time page token in the URL
     fragment, which never reaches a server log. That page calls the
     `connect.*` actions below; the app calls the `member.pair*` actions when
     the member approves on their phone instead. A phone approval connects
     nothing by itself: the phone shows a six-digit number, and only the page
     that number is typed on gets the way back (connect.confirm). The phone is
     also shown roughly where the page was opened, and is never told that the
     assistant is who it says it is.

   An approved assistant IS an ordinary assistant link made by the same code
   as a key-made one (_elite-core.js mintAgent): same permissions, same cap of
   three, same plan rule, same daily limits, the same "<name> (AI assistant)"
   label. Removing it in the app, or deleting the synced copy, takes it off the
   member's list; every request checks that list, so its tokens stop at once,
   and the token records are deleted with it.

   Nothing here logs a key, token, code or sync code: the only log lines are
   fixed strings. */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { domainToUnicode } from 'node:url';
import { KEYS, NOT_ON_PLAN } from './_elite-core.js';
import { LIMITS, AGENT_SCOPE_IDS, cleanScopes, cleanText, normAgentKey, formatCode, todayIn } from '../src/lib/elite.js';
import { createSession, SUPPORTED_PROTOCOL_VERSIONS } from '../mcp/lib/protocol.js';
import { TOOLS, toolsFor, callTool, instructionsFor } from '../mcp/lib/tools.js';
import { createAgentClient } from '../mcp/lib/client.js';

export const DEFAULT_ORIGIN = 'https://macroforge.club';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/* How long each thing lives, in seconds, and the rate limits. */
export const TTL = {
  request: 15 * 60, // the connect page's window to approve
  pair: 10 * 60, // a pairing code shown on that page
  code: 120, // an authorization code, exchanged by the assistant's server right after the redirect
  access: 60 * 60,
  refresh: 60 * 86400, // rotated on every use, so an assistant used at least every 60 days stays connected
  clientUnused: 86400, // a registration nobody finished connecting: a day, so registrations made only to fill the store go away
  clientUsed: 400 * 86400, // extended whenever it gets tokens
  spent: 10 * 60, // how long a spent code is remembered, so a second try is noticed
  reuseWindow: 7 * 86400, // how long a rotated-away refresh token is remembered, so a replay revokes the connection
};
/* Registration and token requests come from the assistants' own servers, so
   their per-address limits are per platform address, not per member: they are
   set for abuse from one address, not for one person's use.

   Registrations are counted per IPv4 address or per IPv6 /48 (a site is often
   given a /56: counted by /64, that was 256 separate limits). Two kinds:
   - exactly Claude's or ChatGPT's callback (KNOWN_CALLBACKS, every one of its
     redirect_uris): these come from those platforms' own servers, one per
     member connecting, so their limit stays where it was, 120 an hour, and
     they are never refused by the day's cap below. Filling that cap therefore
     cannot stop a real Claude or ChatGPT member connecting (review, M2).
   - only loopback addresses (localhost, 127.0.0.1 or [::1], any port, every
     one of its redirect_uris): a program on the member's own computer, such
     as Claude Code, which registers once per attempt to connect. 20 an hour
     covers retries and several programs, and the day's cap never refuses
     them either, so filling it cannot stop them (re-review of 13 Dec).
   - anything else, 20 an hour. At 20 an hour one address or /48 can fill at
     most 480 of the day's 20,000 (2.4%), so filling the cap takes about 42
     of them. */
export const RATE = {
  registerPerIp: 20, // an hour, every attempt that is not exactly a known callback, per IPv4 address or IPv6 /48
  registerKnownPerIp: 120, // an hour, registrations whose return addresses are exactly Claude's or ChatGPT's callback
  registerLoopbackPerIp: 20, // an hour, registrations whose return addresses are all loopback (a program on the member's own computer)
  registerPerDay: 20000, // across everyone, counting only registrations that pass validation and are neither known callbacks nor loopback-only; it bounds what a day of unused registrations can store
  authorizePerIp: 60, // an hour
  pagePerIp: 120, // an hour: connect pages loaded (two for every authorization allowed above, for reloads)
  tokenPerIp: 3000, // an hour, every attempt
  tokenPerClient: 120, // an hour, per registered app, counting only requests that carry a real code or refresh token for it
  signinPerIp: 20, // an hour: typing a sync code on the connect page
  signinPerRequest: 8, // tries on one connect page
  pairCodesPerIp: 20, // an hour: pairing codes made from one address (a third of the authorizations it may start)
  pairCodesPerRequest: 5, // pairing codes for one connect page (each reload or "Approve on my phone" replaces the last)
  pairPerIp: 30, // an hour: looking up, approving or turning down a pairing code
  pairPerMember: 30, // a day, the same
  confirmTries: 5, // confirmation numbers typed on one connect page before the request ends (one in 200,000 for a guesser)
  pollPerRequest: 500, // the connect page checking whether the phone approved
  mcpPerLink: 300, // an hour: requests to /mcp by one assistant
  batchMax: 10, // messages in one JSON-RPC batch (older protocol versions only)
};

/* The two assistants named in MacroForge's own instructions. Their names and
   companies are shown only when the address the member is sent back to is
   exactly their sign-in callback — never because a registration says so, and
   not for any other page on the same site (one that passed its query on would
   carry the code with it). Literal URLs, compared as whole strings. */
export const KNOWN_CALLBACKS = {
  'https://claude.ai/api/mcp/auth_callback': { brand: 'Claude', company: 'Anthropic' },
  'https://chatgpt.com/connector_platform_oauth_redirect': { brand: 'ChatGPT', company: 'OpenAI' },
};
const KNOWN_SITES = new Set(Object.keys(KNOWN_CALLBACKS).map((u) => new URL(u).host));
/* Names an app may not pass itself off with on an address that is not
   theirs, compared after folding look-alike letters, width and spacing away
   ("Chat GPT", "Ｃｌａｕｄｅ", a Cyrillic "Сlaude"). Any name still holding a
   non-ASCII letter after that is treated as a possible look-alike too. */
const BRAND_WORDS = ['claude', 'anthropic', 'chatgpt', 'openai', 'gpt', 'macroforge'];
const CONFUSABLES = {
  'а': 'a', 'в': 'b', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ԁ': 'd', 'ӏ': 'l',
  'α': 'a', 'β': 'b', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x',
};
const fold = (s) => [...String(s).normalize('NFKC').toLowerCase()].map((c) => (Object.prototype.hasOwnProperty.call(CONFUSABLES, c) ? CONFUSABLES[c] : c)).join('');
/* ASCII look-alikes as well: "CIaude" (a capital i), "C1aude", "OpenAl", "rn" for "m". */
const skeleton = (s) => s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[1i|!]/g, 'l').replace(/0/g, 'o');
export function claimsBrand(name) {
  const f = fold(name);
  const plain = skeleton(f.replace(/[^a-z0-9|!]/g, ''));
  const lettersOnly = f.replace(/[^\p{L}]/gu, '');
  return BRAND_WORDS.some((w) => plain.includes(skeleton(w))) || /[^a-z]/.test(lettersOnly);
}

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const token = (prefix) => `${prefix}${randomBytes(32).toString('base64url')}`;
const parse = (raw) => { if (raw == null) return null; try { return JSON.parse(raw); } catch { return null; } };
const R = (status, body) => ({ status, body });
const PKCE_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const PAGE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** The address a request came from, as api/elite.js has always read it. */
export const ipOf = (req) =>
  String((req.headers && req.headers['x-forwarded-for']) || (req.socket && req.socket.remoteAddress) || 'unknown').split(',')[0].trim();

const CITY_RE = /^[\p{L}\p{M} .'-]{1,40}$/u;
/** Roughly where a request came from, as Vercel's edge works it out from the
 *  address: the city (URL-encoded in its header) and the two-letter country.
 *  Read only for the connect page asking for a pairing code, kept only on that
 *  request's record (15 minutes at most), shown only on the member's phone,
 *  and never logged. Null where the headers are absent (local runs). */
export function placeOf(req) {
  const h = (req && req.headers) || {};
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  let city = '';
  const rawCity = one(h['x-vercel-ip-city']);
  if (typeof rawCity === 'string' && rawCity) {
    /* a city name and nothing else: letters (any script, with their marks),
       spaces, and . ' - (St. Louis, Saint-Étienne, N'Djamena), at most 40.
       Vercel sets this header itself (it replaced forged ones in a test on
       13 Dec); this is a second line, so a forged one that got through could
       carry no digits and no punctuation beyond those. A short sentence of
       plain words would still pass. */
    try { const d = decodeURIComponent(rawCity).trim(); city = CITY_RE.test(d) ? d : ''; } catch { city = ''; }
  }
  const rawCountry = one(h['x-vercel-ip-country']);
  const country = typeof rawCountry === 'string' && /^[A-Za-z]{2}$/.test(rawCountry.trim()) ? rawCountry.trim().toUpperCase() : '';
  return city || country ? { city: city || null, country: country || null } : null;
}
const REGION = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
/** "São Paulo, Brazil", "Brazil", or null when nothing is known. */
export function placeText(place) {
  if (!place || typeof place !== 'object') return null;
  const city = cleanText(place.city, 60);
  const cc = typeof place.country === 'string' && /^[A-Z]{2}$/.test(place.country) ? place.country : '';
  let country = cc;
  if (cc && REGION) { try { country = REGION.of(cc) || cc; } catch { country = cc; } }
  const parts = [city, country].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}
const cleanPlace = (p) => (p && typeof p === 'object' ? placeOf({ headers: { 'x-vercel-ip-city': p.city ? encodeURIComponent(String(p.city)) : undefined, 'x-vercel-ip-country': p.country || undefined } }) : null);

/** A redirect URI a client may register: https anywhere, or http on loopback
 *  (Claude Code and other programs on the member's own computer). Parsed, and
 *  the hostname compared against literals — no prefix or pattern matching. */
export function redirectAllowed(uri) {
  if (typeof uri !== 'string' || !uri || uri.length > 512) return false;
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return !!u.hostname;
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname);
}

/** Whether /oauth/authorize may send an error back to this registered
 *  address: exactly a known callback, or http(s) on loopback. Whole strings
 *  and parsed hostnames, compared against literals. */
export function errorsMayGoBack(uri) {
  if (typeof uri !== 'string') return false;
  return Object.prototype.hasOwnProperty.call(KNOWN_CALLBACKS, uri) || isLoopbackUri(uri);
}
/** http(s) on this computer: a parsed hostname that is exactly localhost,
 *  127.0.0.1 or [::1], any port. */
export function isLoopbackUri(uri) {
  if (typeof uri !== 'string') return false;
  let u;
  try { u = new URL(uri); } catch { return false; }
  return (u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK.has(u.hostname);
}

/** Who the member is told they are letting in: a known assistant only when the
 *  return address is exactly its own. Anything else is named by where it sends
 *  the member back (its host), or as a program on this computer; the name the
 *  app registered is only ever shown as its own words, in quotes. `label` is
 *  what the page's heading says and what the assistant's changes are marked
 *  with in the member's data. */
export function describeClient(client, redirectUri) {
  const u = new URL(redirectUri);
  const host = u.host;
  const local = u.protocol === 'http:' && LOOPBACK.has(u.hostname);
  // the whole callback, as registered; own keys only, so "constructor" finds nothing
  const known = Object.prototype.hasOwnProperty.call(KNOWN_CALLBACKS, redirectUri) ? KNOWN_CALLBACKS[redirectUri] : null;
  const said = cleanText(client && client.name, 60);
  // another page on Claude's or ChatGPT's own site is not a look-alike: it is just not their callback
  const elsewhere = !known && !local && !KNOWN_SITES.has(host);
  return {
    name: said || null,
    host,
    local,
    brand: known ? known.brand : null,
    company: known ? known.company : null,
    // it uses a name it may not, or a look-alike, in what it calls itself or in its address (read as Unicode)
    mismatch: elsewhere && ((!!said && claimsBrand(said)) || claimsBrand(domainToUnicode(u.hostname) || u.hostname)),
    label: known ? known.brand : local ? 'Program on this computer' : host,
  };
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function send(res, status, body, headers = {}) {
  res.statusCode = status;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (body === null || body === undefined) return res.end();
  if (typeof body === 'string') return res.end(body);
  if (!headers['Content-Type']) res.setHeader('Content-Type', 'application/json');
  return res.end(JSON.stringify(body));
}
const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

/** A page for a link that cannot be trusted enough to redirect anywhere. It
 *  repeats nothing from the request. */
function errorPage(res, status, title, text) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MacroForge</title>`
    + '<style>body{background:#0c0c0e;color:#f3f3f1;font:16px/1.55 system-ui,sans-serif;margin:0;padding:48px 20px}main{max-width:460px;margin:0 auto}h1{font-size:20px}p{color:#8c8c96}</style>'
    + `</head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></main></body></html>`;
  return send(res, status, html, {
    ...NO_STORE,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
}

/** Parameters from a parsed query object, refusing repeats (OAuth forbids
 *  sending one twice) and anything that is not a string. */
function single(q, name) {
  const v = q ? q[name] : undefined;
  if (v === undefined) return { value: undefined };
  if (typeof v !== 'string') return { repeated: true };
  return { value: v };
}

/** A form or JSON body as an object. Vercel parses both; a raw string or
 *  buffer (another host, or a missing content type) is parsed here. */
function formOf(req) {
  const b = req.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) return b;
  const s = Buffer.isBuffer(b) ? b.toString('utf8') : typeof b === 'string' ? b : '';
  if (!s) return {};
  const t = s.trim();
  if (t.startsWith('{')) return parse(t) || {};
  return Object.fromEntries(new URLSearchParams(t));
}

export function createConnector({ redis, elite, env = process.env, now = () => Date.now(), log = console } = {}) {
  const core = elite.connector;
  const configured = String((env && env.CONNECTOR_ORIGIN) || DEFAULT_ORIGIN).replace(/\/+$/, '');
  /* The connector's own address, from one literal default; another value is
     only for a preview deployment or the local tests, and must be https or
     loopback http. */
  let ORIGIN = DEFAULT_ORIGIN;
  try {
    const u = new URL(configured);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname))) ORIGIN = u.origin;
  } catch { /* keep the default */ }
  const ISSUER = ORIGIN;
  const RESOURCE = `${ORIGIN}/mcp`;
  const PRM_URL = `${ORIGIN}/.well-known/oauth-protected-resource/mcp`;
  const RESOURCES = new Set([RESOURCE, `${RESOURCE}/`, ORIGIN, `${ORIGIN}/`]);
  const nowS = () => Math.floor(now() / 1000);
  const hour = () => new Date(now()).toISOString().slice(0, 13);
  const day = () => new Date(now()).toISOString().slice(0, 10);
  // per-address counters hold a keyed hash of the address (_elite-core.js addressKeyOf), never the address
  const who = (ip) => core.addressKeyOf(ip, 'connector');
  const whoRegisters = (ip) => core.addressKeyOf(ip, 'oreg', 48);
  const limit = (what, key, cap, period = hour()) => core.hit(KEYS.quota(what, key, period), cap);
  const fail = (what) => { try { log.error(`connector: ${what}`); } catch { /* logging never breaks a request */ } };

  /* ---------------- metadata documents ---------------- */
  const protectedResource = () => ({
    resource: RESOURCE,
    authorization_servers: [ISSUER],
    bearer_methods_supported: ['header'],
    resource_name: 'MacroForge',
    resource_documentation: `${ORIGIN}/`,
  });
  const authorizationServer = () => ({
    issuer: ISSUER,
    authorization_endpoint: `${ORIGIN}/oauth/authorize`,
    token_endpoint: `${ORIGIN}/oauth/token`,
    registration_endpoint: `${ORIGIN}/oauth/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${ORIGIN}/`,
  });

  /* ---------------- client registration (RFC 7591) ---------------- */
  async function register(req, res) {
    if (req.method !== 'POST') return send(res, 405, null, { Allow: 'POST' });
    const ip = ipOf(req);
    const m = formOf(req);
    const uris = Array.isArray(m.redirect_uris) ? m.redirect_uris : null;
    // exactly Claude's or ChatGPT's callback, every one of them: whole strings, own keys only
    const known = !!uris && uris.length > 0 && uris.every((u) => typeof u === 'string' && Object.prototype.hasOwnProperty.call(KNOWN_CALLBACKS, u));
    // only addresses on the member's own computer, every one of them (a mixed list counts as anything else)
    const loopback = !known && !!uris && uris.length > 0 && uris.every(isLoopbackUri);
    const [kind, cap] = known ? ['oregk', RATE.registerKnownPerIp] : loopback ? ['oregl', RATE.registerLoopbackPerIp] : ['oreg', RATE.registerPerIp];
    if (!(await limit(kind, whoRegisters(ip), cap))) {
      return send(res, 429, { error: 'too_many_requests', error_description: 'Too many registrations from here. Try again later.' }, NO_STORE);
    }
    const bad = (error, why) => send(res, 400, { error, error_description: why }, NO_STORE);
    if (!uris || !uris.length || uris.length > 5) return bad('invalid_redirect_uri', 'Register between one and five redirect_uris.');
    if (!uris.every(redirectAllowed)) return bad('invalid_redirect_uri', 'Every redirect_uri must be https, or http on localhost, with no fragment.');
    const grants = m.grant_types === undefined ? ['authorization_code', 'refresh_token'] : m.grant_types;
    if (!Array.isArray(grants) || !grants.length || !grants.every((g) => g === 'authorization_code' || g === 'refresh_token')) {
      return bad('invalid_client_metadata', 'Only the authorization_code and refresh_token grants are supported.');
    }
    const types = m.response_types === undefined ? ['code'] : m.response_types;
    if (!Array.isArray(types) || !types.every((t) => t === 'code')) return bad('invalid_client_metadata', 'Only response_type "code" is supported.');
    // Claude's and ChatGPT's own registrations, and programs on the member's own computer, never count here, so nobody can use the day up on them
    if (!known && !loopback && !(await limit('oreg', 'all', RATE.registerPerDay, day()))) {
      return send(res, 429, { error: 'too_many_requests', error_description: 'MacroForge is not taking new connections right now. Try again later.' }, NO_STORE);
    }
    const id = `mfc_${randomBytes(16).toString('hex')}`;
    const client = { id, name: cleanText(m.client_name, 60), redirectUris: [...new Set(uris)], created: new Date(now()).toISOString() };
    await redis('SET', KEYS.oauthClient(id), JSON.stringify(client), 'EX', TTL.clientUnused);
    /* Public clients only: there is no client secret to keep, and PKCE carries
       the proof. A client asking for another method is told what it got. */
    return send(res, 201, {
      client_id: id,
      client_id_issued_at: nowS(),
      ...(client.name ? { client_name: client.name } : {}),
      redirect_uris: client.redirectUris,
      grant_types: [...new Set(grants)],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }, NO_STORE);
  }
  const clientById = async (id) => (typeof id === 'string' && /^mfc_[0-9a-f]{32}$/.test(id) ? parse(await redis('GET', KEYS.oauthClient(id))) : null);

  /* ---------------- the authorization endpoint ---------------- */
  /** Back to the assistant with `params` added, and `iss` always (RFC 9207). */
  function backTo(redirectUri, params) {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
    u.searchParams.set('iss', ISSUER);
    return u.toString();
  }

  async function authorize(req, res) {
    if (req.method !== 'GET') return send(res, 405, null, { Allow: 'GET' });
    const q = req.query || {};
    const p = {};
    for (const k of ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']) {
      const s = single(q, k);
      if (s.repeated) return errorPage(res, 400, 'This link isn’t valid', 'Go back to your assistant and start connecting MacroForge again.');
      p[k] = s.value;
    }
    const invalid = () => errorPage(res, 400, 'This link isn’t valid', 'Go back to your assistant and start connecting MacroForge again. If it keeps happening, remove MacroForge there and add it again.');
    const client = await clientById(p.client_id);
    /* An unknown app, or a return address it never registered: nothing can be
       trusted enough to send the browser back to, so the member gets a page. */
    if (!client || typeof p.redirect_uri !== 'string' || !client.redirectUris.includes(p.redirect_uri)) return invalid();
    const state = typeof p.state === 'string' ? p.state : undefined;
    /* An error goes back to the app's return address only when that address
       can't be used to send someone elsewhere: exactly Claude's or ChatGPT's
       callback, or a program on the member's own computer (loopback), and
       only once that app has completed a sign-in (client.used, set when it
       first gets tokens). Anyone can register any https address and sign in
       with an account of their own, so an error sent there would make this
       an open redirect to it (review, L1; second look: client.used alone
       could be had in five requests). Everything else gets the error page. */
    const back = (error, description) => (client.used && errorsMayGoBack(p.redirect_uri)
      ? send(res, 302, null, { ...NO_STORE, Location: backTo(p.redirect_uri, { error, error_description: description, state }) })
      : invalid());
    if (state !== undefined && state.length > 2048) return back('invalid_request', 'state is too long');
    if (p.response_type !== 'code') return back('unsupported_response_type', 'Only response_type=code is supported.');
    if (p.code_challenge_method !== 'S256' || typeof p.code_challenge !== 'string' || !PKCE_RE.test(p.code_challenge)) {
      return back('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
    }
    if (p.resource !== undefined && !RESOURCES.has(p.resource)) return back('invalid_target', `This server's resource is ${RESOURCE}.`);
    if (!(await limit('oauth', who(ipOf(req)), RATE.authorizePerIp))) {
      return errorPage(res, 429, 'Too many tries', 'Wait a few minutes, then go back to your assistant and connect MacroForge again.');
    }
    const t = randomBytes(32).toString('base64url');
    const view = describeClient(client, p.redirect_uri);
    const rec = {
      status: 'pending', clientId: client.id, client: view, redirectUri: p.redirect_uri,
      challenge: p.code_challenge, state: state ?? null, started: nowS(), exp: nowS() + TTL.request,
    };
    await redis('SET', KEYS.oauthRequest(sha(t)), JSON.stringify(rec), 'EX', TTL.request);
    /* The page token rides in the fragment: the browser keeps it, and no
       server (ours, a proxy, a log) ever sees it in a request line. */
    return send(res, 302, null, { ...NO_STORE, 'Referrer-Policy': 'no-referrer', Location: `${ORIGIN}/connect#t=${t}` });
  }

  /* ---------------- the connect page and the app ---------------- */
  const requestOf = async (t) => {
    if (typeof t !== 'string' || !PAGE_TOKEN_RE.test(t)) return null;
    const rec = parse(await redis('GET', KEYS.oauthRequest(sha(t))));
    return rec && rec.exp > nowS() ? rec : null;
  };
  const saveRequest = (t, rec) => redis('SET', KEYS.oauthRequest(sha(t)), JSON.stringify(rec), 'EX', Math.max(1, rec.exp - nowS()));
  const GONE = R(410, { error: 'This connection request has expired or was already used. Go back to your assistant and connect again.', reason: 'gone' });
  const pageView = (rec) => ({ client: rec.client, startedAt: new Date((rec.started || rec.exp - TTL.request) * 1000).toISOString(), expiresAt: new Date(rec.exp * 1000).toISOString() });
  /* Exactly one answer per request: approving here, approving on the phone,
     or turning it down. SET NX is true for one caller only; the loser is told
     the request was just answered. Released if the approval it guards fails. */
  const claim = async (tHash, rec) => (await redis('SET', KEYS.oauthClaim(tHash), '1', 'NX', 'EX', Math.max(1, rec.exp - nowS()))) === 'OK';
  const release = (tHash) => redis('DEL', KEYS.oauthClaim(tHash));
  /** After an error past the claim: nothing half-made stays behind, and the
   *  request can be answered again. Only a link this request created is
   *  removed: a reconnect that reused the member's existing assistant leaves
   *  it in place (review, M1). */
  const undo = async (tHash, made) => {
    try { if (made && made.status === 200 && made.link && made.created === true) await core.removeAgentLink(made.link.id); } catch { /* the caller's error is what gets reported */ }
    try { if (tHash) await release(tHash); } catch { /* the claim lapses with the request */ }
  };
  const BUSY = R(409, { error: 'This request is being answered right now, perhaps on your phone. Wait a moment, then try again.', reason: 'busy' });
  /** What the phone is shown for a pairing code. Unlike Approve on the page
   *  itself, nothing proves who holds the page showing the code: its way back
   *  goes to that page, not through the return address, and whoever holds it
   *  can read the code out of what it is given. So no maker is vouched for and
   *  the return address is not offered as reassurance; the assistant is
   *  labelled by that address only so the member can tell it apart later. */
  const codeView = (client) => ({ ...client, brand: null, company: null, label: client.host, viaCode: true });
  const deniedBack = (rec) => backTo(rec.redirectUri, { error: 'access_denied', error_description: 'The member did not approve the connection.', state: rec.state ?? undefined });
  /** Looking up, approving or turning down a pairing code: one budget per address and per member. */
  const pairBudget = async (h, ip) => (await limit('opair', who(ip), RATE.pairPerIp)) && (await limit('opair', h.slice(0, 16), RATE.pairPerMember, day()));
  const PAIR_LIMIT = R(429, { error: 'Too many tries. Try again later.' });
  const PAIR_GONE = R(404, { error: 'That code isn’t valid or has expired. Check the code on the connect page.' });

  /** One authorization code for an approved request: single use, short-lived,
   *  bound to the app, its return address and its PKCE challenge. */
  async function issueCode(rec, linkId) {
    const code = token('mfac_');
    await redis('SET', KEYS.oauthCode(sha(code)), JSON.stringify({
      linkId, clientId: rec.clientId, redirectUri: rec.redirectUri, challenge: rec.challenge, exp: nowS() + TTL.code,
    }), 'EX', TTL.code);
    return backTo(rec.redirectUri, { code, state: rec.state ?? undefined });
  }

  /** The member's account from a sync code: this browser's, or one they typed
   *  on this page. Checked against what an approval needs. */
  async function account(code) {
    const h = core.memberKeyOf({ code });
    if (!h) return { error: R(400, { error: 'That doesn’t look like a sync code. It looks like ABCD-EFGH-JKMN-PQRS: Settings → Device sync in the app shows yours.', reason: 'format' }) };
    const synced = await core.synced(h);
    if (!synced) return { error: R(404, { error: 'Nothing is synced under that code. Check it in the app: Settings → Device sync.', reason: 'unknown' }) };
    return { h, allowed: await core.agentAllowed(h), count: await core.agentCount(h) };
  }
  const notAllowed = R(403, { error: NOT_ON_PLAN.connect, reason: 'plan' });

  /** Same-origin only: the connect page and the app are on this origin, and
   *  every connect action also needs the page token or the sync code. */
  const sameOrigin = (ctx) => !!ctx && ctx.origin === ORIGIN;
  const CROSS = R(403, { error: 'This request must come from MacroForge itself.', reason: 'origin' });

  const actions = {
    /** What the page shows: who is asking and where they would be sent back. */
    async 'connect.request'(body, ctx) {
      if (!sameOrigin(ctx)) return CROSS;
      if (!(await limit('opage', who(ctx.ip), RATE.pagePerIp))) return R(429, { error: 'Too many connect pages opened from here. Wait a few minutes, then reload this page.', reason: 'limit' });
      const rec = await requestOf(body.t);
      if (!rec || rec.status !== 'pending') return GONE;
      return R(200, pageView(rec));
    },

    /** The account an approval would use. `code` is this browser's sync code,
     *  or one the member typed on the page; it travels in this body only. */
    async 'connect.account'(body, ctx) {
      if (!sameOrigin(ctx)) return CROSS;
      const rec = await requestOf(body.t);
      if (!rec || rec.status !== 'pending') return GONE;
      if (!(await limit('osign', who(ctx.ip), RATE.signinPerIp)) || !(await limit('osign', sha(body.t).slice(0, 16), RATE.signinPerRequest, 'req'))) {
        return R(429, { error: 'Too many tries. Wait a while, then try again.', reason: 'limit' });
      }
      const a = await account(body.code);
      if (a.error) return a.error;
      return R(200, { allowed: a.allowed, assistants: a.count, max: LIMITS.agentsPerMember, ...(a.allowed ? {} : { message: NOT_ON_PLAN.connect }) });
    },

    /** Approve in this browser. */
    async 'connect.approve'(body, ctx) {
      if (!sameOrigin(ctx)) return CROSS;
      if (!(await limit('osign', who(ctx.ip), RATE.signinPerIp))) return R(429, { error: 'Too many tries. Wait a while, then try again.', reason: 'limit' });
      const t = body.t;
      const rec = await requestOf(t);
      if (!rec || rec.status !== 'pending') return GONE;
      const a = await account(body.code);
      if (a.error) return a.error;
      if (!a.allowed) return notAllowed;
      // two taps, or this page and the phone at once: one approval only
      const tHash = sha(t);
      if (!(await claim(tHash, rec))) return BUSY;
      let made = null;
      try {
        const cur = await requestOf(t); // as it stands now that this caller holds it
        if (!cur || cur.status !== 'pending') { await release(tHash); return GONE; }
        made = await core.approveConnectorAgent(a.h, { clientId: cur.clientId, host: cur.client.host, name: cur.client.label, scopes: body.scopes, tz: body.tz });
        if (made.status !== 200) {
          await release(tHash); // nothing was approved; the page can try again
          return R(made.status, made.body);
        }
        await redis('DEL', KEYS.oauthRequest(tHash));
        if (cur.pairHash) await redis('DEL', KEYS.oauthPair(cur.pairHash));
        return R(200, { redirect: await issueCode(cur, made.link.id), assistant: made.body.agent });
      } catch (err) {
        await undo(tHash, made);
        throw err;
      }
    },

    /** Cancel: back to the assistant with access_denied, and nothing
     *  connected. An approval made on the phone connects nothing until its
     *  number is typed on this page, so there is nothing to take back; this
     *  never removes an assistant (review, M1). */
    async 'connect.deny'(body, ctx) {
      if (!sameOrigin(ctx)) return CROSS;
      const tHash = sha(body.t);
      const rec = await requestOf(body.t);
      if (!rec) return GONE;
      if (rec.status === 'pending' && !(await claim(tHash, rec))) return BUSY;
      if (Number(await redis('DEL', KEYS.oauthRequest(tHash))) !== 1) return GONE;
      if (rec.pairHash) await redis('DEL', KEYS.oauthPair(rec.pairHash));
      await redis('DEL', KEYS.oauthConfirmTries(tHash));
      return R(200, { redirect: deniedBack(rec) });
    },

    /** Approve on the phone instead: a short code for the app. Records roughly
     *  where this page was opened (placeOf), for the phone to show. */
    async 'connect.pair'(body, ctx) {
      if (!sameOrigin(ctx)) return CROSS;
      const t = body.t;
      const first = await requestOf(t);
      if (!first || first.status !== 'pending') return GONE;
      /* held while its code changes, so an answer from the phone can't land
         between the read and the write and be written over */
      const tHash = sha(t);
      if (!(await limit('opairc', who(ctx.ip), RATE.pairCodesPerIp)) || !(await limit('opairc', tHash.slice(0, 16), RATE.pairCodesPerRequest, 'req'))) {
        return R(429, { error: 'Too many codes asked for. Wait a while, then try again.', reason: 'limit' });
      }
      if (!(await claim(tHash, first))) return BUSY;
      try {
        const rec = await requestOf(t);
        if (!rec || rec.status !== 'pending') return GONE;
        // asking again (a reload) replaces the code; the old one stops working
        if (rec.pairHash) await redis('DEL', KEYS.oauthPair(rec.pairHash));
        let code = null;
        for (let i = 0; i < 5 && !code; i++) {
          const c = formatCode(randomBytes(8), 'MF', [4, 4]).slice(3); // eight characters, the sync code's alphabet
          if (await redis('SET', KEYS.oauthPair(sha(c)), tHash, 'NX', 'EX', TTL.pair)) code = c;
        }
        if (!code) return R(503, { error: 'Couldn’t make a code. Try again.' });
        const exp = Math.min(rec.exp, nowS() + TTL.pair);
        const place = cleanPlace(ctx.place);
        const { place: _old, ...kept } = rec;
        await saveRequest(t, { ...kept, pairHash: sha(code), pairExp: exp, ...(place ? { place } : {}) });
        return R(200, { pairing: true, code, expiresAt: new Date(exp * 1000).toISOString() });
      } finally {
        await release(tHash);
      }
    },

    /** The page asking whether the phone has answered. An approval on the
     *  phone never hands this page the way back: the page is told to ask for
     *  the confirmation number instead (connect.confirm). */
    async 'connect.poll'(body, ctx) {
      if (!sameOrigin(ctx)) return CROSS;
      const t = body.t;
      const rec = await requestOf(t);
      if (!rec) return GONE;
      if (!(await limit('opoll', sha(t).slice(0, 16), RATE.pollPerRequest, 'req'))) return GONE;
      if (rec.status === 'pending') return R(200, { status: 'pending' });
      if (rec.status === 'confirm') return R(200, { status: 'confirm' });
      if (rec.status !== 'denied') return GONE;
      // turned down on the phone: exactly one poll gets the way back
      if (Number(await redis('DEL', KEYS.oauthRequest(sha(t)))) !== 1) return GONE;
      return R(200, { status: 'denied', redirect: deniedBack(rec) });
    },

    /** The number the phone showed after Approve, typed on this page. Only the
     *  page the member opened, held by the person holding the phone, can
     *  finish: someone who got the pairing code out of a member still needs
     *  this number, which the phone tells them never to read out or send.
     *  RATE.confirmTries tries, then the request ends with nothing connected.
     *  The assistant is made only now, so an approval that is never confirmed
     *  leaves nothing behind. */
    async 'connect.confirm'(body, ctx) {
      if (!sameOrigin(ctx)) return CROSS;
      const t = body.t;
      const rec = await requestOf(t);
      if (!rec || rec.status !== 'confirm' || !rec.approval || typeof rec.confirmHash !== 'string') return GONE;
      const tHash = sha(t);
      const triesKey = KEYS.oauthConfirmTries(tHash);
      const n = Number(await redis('INCR', triesKey));
      if (n === 1) await redis('EXPIRE', triesKey, Math.max(1, rec.exp - nowS()));
      const typed = String(body.number ?? '').replace(/\D/g, '');
      const got = Buffer.from(sha(`confirm|${typed}`));
      const want = Buffer.from(rec.confirmHash);
      const right = typed.length === 6 && got.length === want.length && timingSafeEqual(got, want);
      /* the counter is never deleted, only left to expire with the request:
         a confirm already on its way then keeps counting, instead of starting
         again at 1 after the request has ended (re-review of 13 Dec) */
      if (n > RATE.confirmTries || (!right && n >= RATE.confirmTries)) {
        await redis('DEL', KEYS.oauthRequest(tHash));
        return R(410, { error: 'That number didn’t match, so this request has ended and nothing was connected. If you started it yourself, go back to your assistant and connect again.', reason: 'confirm-ended' });
      }
      if (!right) {
        // ended meanwhile (confirmed, given up or cancelled): say so, not "tries left"
        if (!(await requestOf(t))) return GONE;
        const left = RATE.confirmTries - n;
        return R(400, { error: `That isn’t the number your phone shows. ${left} ${left === 1 ? 'try' : 'tries'} left.`, reason: 'confirm', triesLeft: left });
      }
      // exactly one caller takes the request
      if (Number(await redis('DEL', KEYS.oauthRequest(tHash))) !== 1) return GONE;
      let made = null;
      try {
        const shown = codeView(rec.client);
        made = await core.approveConnectorAgent(rec.approval.h, { clientId: rec.clientId, host: shown.host, name: shown.label, via: 'code', scopes: rec.approval.scopes, tz: rec.approval.tz });
        if (made.status !== 200) return R(made.status, { error: `${made.body.error} Nothing was connected: go back to your assistant and connect again.`, reason: 'failed' });
        return R(200, { redirect: await issueCode(rec, made.link.id), assistant: made.body.agent });
      } catch (err) {
        await undo(null, made);
        throw err;
      }
    },

    /* ---- in the app: Settings → AI assistants → Approve a connection ---- */
    async 'member.pairLookup'(body, ctx) {
      const h = core.memberKeyOf(body);
      if (!h) return R(400, { error: 'bad code' });
      if (!(await pairBudget(h, ctx && ctx.ip))) return PAIR_LIMIT;
      const found = await pairing(body.pairCode);
      if (!found) return PAIR_GONE;
      const allowed = await core.agentAllowed(h);
      return R(200, {
        ...pageView(found.rec), client: codeView(found.rec.client),
        // where the page showing this code was opened, as Vercel places its address; null when unknown
        openedIn: placeText(found.rec.place),
        allowed, assistants: await core.agentCount(h), max: LIMITS.agentsPerMember, ...(allowed ? {} : { message: NOT_ON_PLAN.connect }),
      });
    },
    /** Approve on the phone. Nothing is connected yet: the phone is given a
     *  six-digit number to type on the connect page the member opened, and
     *  only that (connect.confirm) makes the assistant and sends the page on.
     *  Whoever holds a page they talked a member into approving does not get
     *  the number, so they get nothing (review, H1). */
    async 'member.pairApprove'(body, ctx) {
      const h = core.memberKeyOf(body);
      if (!h) return R(400, { error: 'bad code' });
      if (!(await pairBudget(h, ctx && ctx.ip))) return PAIR_LIMIT;
      const found = await pairing(body.pairCode);
      if (!found) return PAIR_GONE;
      if (!(await core.synced(h))) return R(409, { error: 'Turn on device sync first, so the assistant has something to read.' });
      if (!(await core.agentAllowed(h))) return notAllowed;
      // what the assistant will be made with on confirmation, checked now so the phone hears about a problem
      const scopes = cleanScopes(body.scopes, AGENT_SCOPE_IDS);
      if (!scopes.length) return R(400, { error: 'Choose at least one thing the assistant can see or do.' });
      if ((await core.agentCount(h)) >= LIMITS.agentsPerMember) return R(409, { error: `You can connect up to ${LIMITS.agentsPerMember} assistants. Remove one first.`, reason: 'full' });
      // one answer per request: this, the page's own Approve, or a Cancel
      if (!(await claim(found.tHash, found.rec))) return R(404, { error: 'That request was just answered.' });
      try {
        const cur = parse(await redis('GET', KEYS.oauthRequest(found.tHash))); // as it stands now that this caller holds it
        if (!cur || cur.status !== 'pending' || cur.pairHash !== found.pairHash || !(cur.exp > nowS())) { await release(found.tHash); return PAIR_GONE; }
        await redis('DEL', KEYS.oauthPair(found.pairHash));
        const number = String(randomInt(0, 1_000_000)).padStart(6, '0');
        // the place is dropped here: it was only for the phone to check before approving
        const { pairHash, pairExp, place, ...rest } = cur;
        const tz = typeof body.tz === 'string' ? body.tz.slice(0, 64) : null;
        await redis('SET', KEYS.oauthRequest(found.tHash), JSON.stringify({ ...rest, status: 'confirm', confirmHash: sha(`confirm|${number}`), approval: { h, scopes, tz } }), 'EX', Math.max(1, rest.exp - nowS()));
        // where the number may be typed: this connector's own connect page, whatever
        // address the app asking was opened on (an older install can be on another)
        return R(200, { ok: true, confirm: number, expiresAt: new Date(rest.exp * 1000).toISOString(), connectAt: `${new URL(ORIGIN).host}/connect` });
      } catch (err) {
        await undo(found.tHash, null);
        throw err;
      }
    },
    async 'member.pairDeny'(body, ctx) {
      const h = core.memberKeyOf(body);
      if (!h) return R(400, { error: 'bad code' });
      if (!(await pairBudget(h, ctx && ctx.ip))) return PAIR_LIMIT;
      // only someone with an account can turn a request down
      if (!(await core.synced(h))) return R(409, { error: 'Turn on device sync first.' });
      const found = await pairing(body.pairCode);
      if (!found) return PAIR_GONE;
      if (!(await claim(found.tHash, found.rec))) return R(404, { error: 'That request was just answered.' });
      try {
        const cur = parse(await redis('GET', KEYS.oauthRequest(found.tHash)));
        if (!cur || cur.status !== 'pending' || cur.pairHash !== found.pairHash || !(cur.exp > nowS())) { await release(found.tHash); return PAIR_GONE; }
        await redis('DEL', KEYS.oauthPair(found.pairHash));
        // the place goes too: it was only for the phone to check
        const { pairHash, pairExp, place, ...rest } = cur;
        await redis('SET', KEYS.oauthRequest(found.tHash), JSON.stringify({ ...rest, status: 'denied' }), 'EX', Math.max(1, rest.exp - nowS()));
        return R(200, { ok: true });
      } catch (err) {
        await undo(found.tHash, null);
        throw err;
      }
    },
  };

  /** A pairing code → the request waiting on it. */
  async function pairing(input) {
    const c = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
    if (c.length !== 8) return null;
    const code = `${c.slice(0, 4)}-${c.slice(4)}`;
    const pairHash = sha(code);
    const tHash = await redis('GET', KEYS.oauthPair(pairHash));
    if (!tHash) return null;
    const rec = parse(await redis('GET', KEYS.oauthRequest(tHash)));
    if (!rec || rec.status !== 'pending' || rec.pairHash !== pairHash || !(rec.pairExp > nowS()) || !(rec.exp > nowS())) return null;
    return { rec, tHash, pairHash };
  }

  /* ---------------- the token endpoint ---------------- */
  const tokenError = (res, status, error, description) => send(res, status, { error, error_description: description }, NO_STORE);
  const clientBudget = (clientId) => limit('otokc', sha(clientId).slice(0, 16), RATE.tokenPerClient);

  /** A token pair for a link, under the revocation generation `gen` the
   *  grant read before it spent its code or refresh token. If the link's
   *  tokens were revoked meanwhile (a replay noticed by a request running at
   *  the same moment), the pair is deleted again and null comes back: the
   *  revocation must cover the request that raced it, not only the tokens it
   *  could see (review, L2). */
  async function issueTokens(link, client, gen) {
    const access = token('mfat_');
    const refresh = token('mfrt_');
    const at = KEYS.oauthAccess(sha(access));
    const rt = KEYS.oauthRefresh(sha(refresh));
    await redis('SET', at, JSON.stringify({ linkId: link.id, clientId: client.id, resource: RESOURCE, gen, exp: nowS() + TTL.access }), 'EX', TTL.access);
    await redis('SET', rt, JSON.stringify({ linkId: link.id, clientId: client.id, at, gen, exp: nowS() + TTL.refresh }), 'EX', TTL.refresh);
    await redis('SADD', KEYS.oauthTokensOf(link.id), at, rt);
    await redis('EXPIRE', KEYS.oauthTokensOf(link.id), TTL.refresh);
    if ((await core.tokenGeneration(link.id)) !== gen) {
      await redis('DEL', at, rt);
      await redis('SREM', KEYS.oauthTokensOf(link.id), at, rt);
      return null;
    }
    // the generation outlives every token issued under it (no-op while it is still 0)
    await redis('EXPIRE', KEYS.oauthGen(link.id), TTL.refresh);
    /* the app has now completed a sign-in: from here on, errors may go back
       to its return address (authorize, L1) */
    if (client.used) await redis('EXPIRE', KEYS.oauthClient(client.id), TTL.clientUsed);
    else await redis('SET', KEYS.oauthClient(client.id), JSON.stringify({ ...client, used: true }), 'EX', TTL.clientUsed);
    return { access_token: access, token_type: 'Bearer', expires_in: TTL.access, refresh_token: refresh };
  }
  const REVOKED = 'This connection was revoked while it was being renewed, because the same sign-in was used twice. Connect again.';

  async function tokenEndpoint(req, res) {
    if (req.method !== 'POST') return send(res, 405, null, { Allow: 'POST' });
    const f = formOf(req);
    const str = (k) => (typeof f[k] === 'string' ? f[k] : undefined);
    const clientId = str('client_id');
    if (!(await limit('otok', who(ipOf(req)), RATE.tokenPerIp))) return tokenError(res, 429, 'temporarily_unavailable', 'Too many requests from here. Try again shortly.');
    const resource = str('resource');
    if (resource !== undefined && !RESOURCES.has(resource)) return tokenError(res, 400, 'invalid_target', `This server's resource is ${RESOURCE}.`);
    const client = await clientById(clientId);
    if (!client) return tokenError(res, 401, 'invalid_client', 'Unknown client_id. Register again.');
    const grant = str('grant_type');

    if (grant === 'authorization_code') {
      const code = str('code');
      if (!code) return tokenError(res, 400, 'invalid_request', 'code is required.');
      const h = sha(code);
      const rec = parse(await redis('GET', KEYS.oauthCode(h)));
      if (!rec) {
        /* A code that was already spent: whatever it was exchanged for is
           revoked, because one of the two callers should not have it. */
        const spent = parse(await redis('GET', KEYS.oauthCodeUsed(h)));
        if (spent && spent.linkId) await core.revokeAgentTokens(spent.linkId);
        return tokenError(res, 400, 'invalid_grant', 'This code is not valid, has expired or was already used.');
      }
      // counted only for a real code of this app, so nobody else can use up its budget
      if (rec.clientId === client.id && !(await clientBudget(client.id))) return tokenError(res, 429, 'temporarily_unavailable', 'Too many requests for this app. Try again shortly.');
      // read before the code is spent: a replay that revokes after this point kills what this issues too
      const gen = await core.tokenGeneration(rec.linkId);
      // spend it now, whatever happens next: a code is tried at most once
      if ((await redis('SET', KEYS.oauthCodeUsed(h), JSON.stringify({ linkId: rec.linkId }), 'NX', 'EX', TTL.spent)) !== 'OK') {
        await core.revokeAgentTokens(rec.linkId);
        return tokenError(res, 400, 'invalid_grant', 'This code was already used.');
      }
      await redis('DEL', KEYS.oauthCode(h));
      if (!(rec.exp > nowS())) return tokenError(res, 400, 'invalid_grant', 'This code has expired. Connect again.');
      if (rec.clientId !== client.id) return tokenError(res, 400, 'invalid_grant', 'This code was issued to another app.');
      if (str('redirect_uri') !== rec.redirectUri) return tokenError(res, 400, 'invalid_grant', 'redirect_uri does not match the one this code was issued for.');
      const verifier = str('code_verifier');
      if (!verifier || !PKCE_RE.test(verifier)) return tokenError(res, 400, 'invalid_grant', 'A valid code_verifier is required (PKCE).');
      const got = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
      const want = Buffer.from(String(rec.challenge));
      if (got.length !== want.length || !timingSafeEqual(got, want)) return tokenError(res, 400, 'invalid_grant', 'code_verifier does not match the code_challenge (PKCE).');
      const link = await core.agentLinkById(rec.linkId);
      if (!link) return tokenError(res, 400, 'invalid_grant', 'The member removed this assistant. Connect again.');
      const issued = await issueTokens(link, client, gen);
      if (!issued) return tokenError(res, 400, 'invalid_grant', REVOKED);
      return send(res, 200, issued, NO_STORE);
    }

    if (grant === 'refresh_token') {
      const refresh = str('refresh_token');
      if (!refresh) return tokenError(res, 400, 'invalid_request', 'refresh_token is required.');
      const h = sha(refresh);
      const rec = parse(await redis('GET', KEYS.oauthRefresh(h)));
      if (!rec) {
        /* A refresh token that was already rotated away being used again means
           two holders: everything issued for this assistant is revoked and it
           must be connected again. */
        const spent = parse(await redis('GET', KEYS.oauthRefreshUsed(h)));
        if (spent && spent.linkId) await core.revokeAgentTokens(spent.linkId);
        return tokenError(res, 400, 'invalid_grant', 'This refresh token is not valid. Connect again.');
      }
      if (rec.clientId === client.id && !(await clientBudget(client.id))) return tokenError(res, 429, 'temporarily_unavailable', 'Too many requests for this app. Try again shortly.');
      // read before this refresh token is spent (see the code grant above)
      const gen = await core.tokenGeneration(rec.linkId);
      if ((await redis('SET', KEYS.oauthRefreshUsed(h), JSON.stringify({ linkId: rec.linkId }), 'NX', 'EX', TTL.reuseWindow)) !== 'OK') {
        await core.revokeAgentTokens(rec.linkId);
        return tokenError(res, 400, 'invalid_grant', 'This refresh token was already used. Connect again.');
      }
      // rotation retires the pair it replaces: the old refresh token and the access token issued with it
      const retired = [KEYS.oauthRefresh(h), ...(typeof rec.at === 'string' && rec.at.startsWith('mf:oauth:at:') ? [rec.at] : [])];
      await redis('DEL', ...retired);
      await redis('SREM', KEYS.oauthTokensOf(rec.linkId), ...retired);
      if (!(rec.exp > nowS())) return tokenError(res, 400, 'invalid_grant', 'This refresh token has expired. Connect again.');
      if (rec.clientId !== client.id) return tokenError(res, 400, 'invalid_grant', 'This refresh token was issued to another app.');
      // issued before a revocation it survived only by being written after it
      if (Number(rec.gen) !== gen) return tokenError(res, 400, 'invalid_grant', REVOKED);
      const link = await core.agentLinkById(rec.linkId);
      if (!link) return tokenError(res, 400, 'invalid_grant', 'The member removed this assistant. Connect again.');
      const issued = await issueTokens(link, client, gen);
      if (!issued) return tokenError(res, 400, 'invalid_grant', REVOKED);
      return send(res, 200, issued, NO_STORE);
    }

    return tokenError(res, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  /* ---------------- /mcp ---------------- */
  /* A header value must be plain ASCII with no double quotes inside a quoted
     string (Node refuses anything past Latin-1), so the description is
     reduced to that; the JSON body carries the readable sentence. */
  const headerSafe = (s) => String(s).replace(/[’‘]/g, "'").replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, "'");
  const challenge = (error, description) => [
    'Bearer',
    [error ? `error="${error}"` : null, description ? `error_description="${headerSafe(description)}"` : null, `resource_metadata="${PRM_URL}"`].filter(Boolean).join(', '),
  ].join(' ');
  const unauthorized = (res, error, description) => send(res, 401, { error: error || 'unauthorized', error_description: description || 'Connect MacroForge first.' }, {
    ...NO_STORE, 'WWW-Authenticate': challenge(error, description),
  });

  /** The bearer credential → a live assistant link, or why not. */
  async function authenticate(req) {
    const header = String((req.headers && req.headers.authorization) || '');
    const m = /^Bearer[ ]+([A-Za-z0-9._~+/=-]+)[ ]*$/i.exec(header);
    if (!m) return { error: null };
    const presented = m[1];
    if (/^AK-/i.test(presented)) {
      const key = normAgentKey(presented);
      const link = key ? await core.agentLinkByKey(key) : null;
      return link ? { link } : { error: 'invalid_token', why: 'This assistant key isn’t recognised. The member may have removed it in MacroForge.' };
    }
    if (!presented.startsWith('mfat_')) return { error: 'invalid_token', why: 'Unknown token.' };
    const rec = parse(await redis('GET', KEYS.oauthAccess(sha(presented))));
    if (!rec || !(rec.exp > nowS()) || rec.resource !== RESOURCE) return { error: 'invalid_token', why: 'The access token is not valid or has expired.' };
    // revoked after it was issued, even if its record outlived the revocation (a refresh racing a replay)
    if (Number(rec.gen) !== (await core.tokenGeneration(rec.linkId))) return { error: 'invalid_token', why: 'This connection was revoked. Connect MacroForge again.' };
    const link = await core.agentLinkById(rec.linkId);
    return link ? { link } : { error: 'invalid_token', why: 'The member removed this assistant in MacroForge.' };
  }

  const rpcError = (code, message, data) => ({ jsonrpc: '2.0', id: null, error: { code, message, ...(data ? { data } : {}) } });

  async function mcp(req, res) {
    /* A browser page on another site must never drive this endpoint with a
       member's credentials (DNS rebinding, a stray CORS request). Assistants'
       servers send no Origin at all. */
    const origin = req.headers && req.headers.origin;
    if (origin !== undefined && origin !== ORIGIN) return send(res, 403, rpcError(-32600, 'Origin not allowed.'), NO_STORE);
    if (req.method !== 'POST') return send(res, 405, null, { Allow: 'POST' });
    const auth = await authenticate(req);
    if (!auth.link) return unauthorized(res, auth.error, auth.why);
    if (!(await limit('omcp', auth.link.id, RATE.mcpPerLink))) {
      return send(res, 429, rpcError(-32000, 'Too many requests from this assistant. Try again in a few minutes.'), { ...NO_STORE, 'Retry-After': '120' });
    }
    const version = req.headers['mcp-protocol-version'];
    if (version !== undefined && !SUPPORTED_PROTOCOL_VERSIONS.includes(version)) {
      return send(res, 400, rpcError(-32600, `Unsupported MCP-Protocol-Version. Supported: ${SUPPORTED_PROTOCOL_VERSIONS.join(', ')}.`, { supported: SUPPORTED_PROTOCOL_VERSIONS, requested: String(version).slice(0, 40) }), NO_STORE);
    }
    /* Vercel hands over a parsed JSON body; anything else (a raw string or
       buffer, from another host or a missing content type) is parsed here. */
    let msg = req.body;
    if (typeof msg === 'string' || Buffer.isBuffer(msg)) {
      msg = parse(Buffer.isBuffer(msg) ? msg.toString('utf8') : msg);
      if (msg === null) return send(res, 400, rpcError(-32700, 'Invalid JSON.'), NO_STORE);
    }

    const link = auth.link;
    const ip = ipOf(req);
    const today = todayIn(link.tz, now());
    /* The stdio server's own client, with its HTTPS hop replaced by a call into
       this process: the same reads, the same error wording, the same cache
       (which lives for this one request). The link id comes from the bearer
       check above, never from the request body. */
    const client = createAgentClient({
      baseUrl: ORIGIN,
      key: undefined,
      today,
      cacheTtlMs: 30_000,
      now,
      fetchImpl: async (_url, opts) => {
        const body = parse(opts && opts.body) || {};
        if (typeof body.action !== 'string' || !body.action.startsWith('agent.')) return new Response('{}', { status: 400 });
        delete body.key;
        const out = await elite.handle(body, { ip, agentLinkId: link.id });
        return new Response(JSON.stringify(out.body ?? {}), { status: out.status, headers: { 'content-type': 'application/json' } });
      },
    });
    const allowed = await core.agentAllowed(link.memberKey);
    const session = createSession({
      serverInfo: { name: 'macroforge', version: '0.1.0' }, // the stdio server's name and version: one server, two transports
      instructions: instructionsFor({
        access: [
          'MacroForge is a macro, meal-planning and training app. These tools reach one member\'s data through a connection',
          'they approved for this assistant, limited to what they ticked when they approved it.',
        ],
        dates: `- Dates default to the member's local date (${link.tz ? 'their time zone' : 'UTC, as no time zone was recorded'}); today is ${today}. Pass an explicit date if unsure.`,
      }),
      /* the write tools exist only for what the member allowed, and only while
         assistants are part of their plan — the stdio server's rule, without
         spending a read to learn the permissions it already has */
      tools: () => toolsFor(allowed ? link.scopes : []),
      log: () => {},
      async callTool(name, args) {
        if (!TOOLS.some((t) => t.name === name)) return { unknown: true };
        const view = await client.read();
        return callTool(name, args, { ...view, today, write: (action, payload) => client.write(action, payload), ask: (action, payload) => client.ask(action, payload) });
      },
    });

    /* Batches were dropped from MCP in 2025-06-18. For older clients a batch
       stays small and runs in order, so one request cannot become thousands
       of reads and writes. */
    if (Array.isArray(msg)) {
      if (version !== undefined && version >= '2025-06-18') return send(res, 400, rpcError(-32600, `Batches are not part of MCP ${version}. Send one message per request.`), NO_STORE);
      if (!msg.length) return send(res, 400, rpcError(-32600, 'Empty batch.'), NO_STORE);
      if (msg.length > RATE.batchMax) return send(res, 400, rpcError(-32600, `At most ${RATE.batchMax} messages in one batch.`), NO_STORE);
      const replies = [];
      for (const m of msg) {
        const r = await session.handle(m);
        if (r) replies.push(r);
      }
      return replies.length ? send(res, 200, replies, NO_STORE) : send(res, 202, null, NO_STORE);
    }
    if (!msg || typeof msg !== 'object') return send(res, 400, rpcError(-32600, 'Expected a JSON-RPC object.'), NO_STORE);
    const reply = await session.handle(msg);
    // a notification or a response: accepted, nothing to say back
    return reply ? send(res, 200, reply, NO_STORE) : send(res, 202, null, NO_STORE);
  }

  /* ---------------- routing ---------------- */
  const ROUTES = {
    mcp,
    prm: (req, res) => (req.method === 'GET' || req.method === 'HEAD' ? send(res, 200, protectedResource(), { 'Cache-Control': 'public, max-age=300' }) : send(res, 405, null, { Allow: 'GET' })),
    asm: (req, res) => (req.method === 'GET' || req.method === 'HEAD' ? send(res, 200, authorizationServer(), { 'Cache-Control': 'public, max-age=300' }) : send(res, 405, null, { Allow: 'GET' })),
    register,
    authorize,
    token: tokenEndpoint,
    /* OpenAI's domain check for the plugin directory: exactly the value it
       issued, as plain text, or nothing at all. */
    'openai-challenge': (req, res) => {
      const v = env && typeof env.OPENAI_APPS_CHALLENGE === 'string' ? env.OPENAI_APPS_CHALLENGE.trim() : '';
      if (!v) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
      return send(res, 200, v, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    },
  };

  return {
    origin: ORIGIN,
    resource: RESOURCE,
    /** Whether a POST /api/elite action belongs to the connector. */
    owns: (action) => typeof action === 'string' && Object.prototype.hasOwnProperty.call(actions, action),
    async action(body, ctx) {
      try {
        return await actions[body.action](body, ctx || {});
      } catch {
        fail('unexpected error in an action');
        return R(500, { error: 'Something went wrong on our side — try again.' });
      }
    },
    /** A rewritten path: /mcp, /oauth/*, /.well-known/*. */
    async route(name, req, res) {
      const fn = Object.prototype.hasOwnProperty.call(ROUTES, name) ? ROUTES[name] : null;
      if (!fn) return send(res, 404, { error: 'not found' });
      try {
        return await fn(req, res);
      } catch {
        fail(`unexpected error on ${name}`);
        if (!res.headersSent) return send(res, 500, { error: 'server_error', error_description: 'Something went wrong on our side.' }, NO_STORE);
        return undefined;
      }
    },
  };
}

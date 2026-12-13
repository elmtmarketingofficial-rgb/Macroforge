/* Unsubscribing (12 Dec 2026). /join promised "unsubscribe any time" and no
   email had a way to do it. Every email MacroForge sends now carries a link,
   and a List-Unsubscribe header the mail app's own button uses.

   The link holds a signed token for the address, never the address: an HMAC
   of the address, cut to 132 bits, under a key derived from the server's
   ADMIN_TOKEN for this purpose only (subkey "unsub", api/_admin.js). Nothing new
   is stored to make it work; unsubscribing works out which signup a token
   belongs to by signing each address on the list again. Once links are out,
   changing ADMIN_TOKEN makes them stop matching (the page then says
   "Nothing to unsubscribe"): rotate it at the deploy that first ships this,
   when no link exists yet (api/_admin.js), not casually after. With no
   ADMIN_TOKEN no link can be made, and nothing is sent.

   It lives in api/signup.js (GET shows the page, POST does it) because
   MacroForge is at Vercel Hobby's limit of 12 functions. The underscore keeps
   Vercel from making this file a function of its own. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { subkey } from './_admin.js';

export const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
const norm = (email) => String(email || '').trim().toLowerCase();

/** The token for one address. Same address and secret, same token. The
 *  secret (ADMIN_TOKEN) only derives the key; it never signs anything itself. */
export function unsubToken(email, secret) {
  if (!secret) return ''; // no secret given: no link, whatever the process holds
  const key = subkey('unsub', secret);
  if (!key) return '';
  return createHmac('sha256', key).update(`macroforge-unsubscribe-v1|${norm(email)}`).digest('base64url').slice(0, 22);
}

/** The link that goes in the email, or '' when it can't be made. */
export function unsubUrl(appUrl, email, secret) {
  const t = unsubToken(email, secret);
  return t ? `${String(appUrl || '').replace(/\/+$/, '')}/api/signup?u=${t}` : '';
}

/** Headers for the mail app's own unsubscribe button (RFC 2369 and RFC 8058
 *  one-click: the mail app POSTs to the link, which needs no page). */
export const unsubHeaders = (url) => (url ? { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {});

const same = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const fieldsOf = (flat) => {
  const out = [];
  for (let i = 0; i + 1 < (Array.isArray(flat) ? flat.length : 0); i += 2) out.push(String(flat[i]));
  return out;
};
const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

/** Take an address off everything MacroForge mails, from its token:
 *  - the signup goes, and with it any Afterload consent recorded on it;
 *  - the address's invite key is unhooked from the address: the key keeps
 *    working on the devices that have it (30 photo scans a day), but nothing
 *    links it to the address any more.
 *  Returns { ok, removed }. A token that matches nothing is not an error:
 *  that address is already off the list. */
export async function unsubscribe({ redis, token, secret }) {
  const t = String(token || '');
  if (!secret || !TOKEN_RE.test(t)) return { ok: false, removed: false };
  const [signups, invitekeys] = await Promise.all([redis('HGETALL', 'mf:signups'), redis('HGETALL', 'mf:invitekeys')]);
  const emails = [...new Set([...fieldsOf(signups), ...fieldsOf(invitekeys)])];
  const matches = emails.filter((e) => same(unsubToken(e, secret), t));
  for (const e of matches) {
    await redis('HDEL', 'mf:signups', e);
    const key = await redis('HGET', 'mf:invitekeys', e);
    await redis('HDEL', 'mf:invitekeys', e);
    if (key) {
      const rec = parse(await redis('HGET', 'mf:invites', key));
      if (rec) {
        const { email, devices, last, ...kept } = rec;
        await redis('HSET', 'mf:invites', key, JSON.stringify(kept));
      }
    }
  }
  return { ok: true, removed: matches.length > 0 };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page the email's link opens. Only a POST unsubscribes: mail scanners
 *  and link previews open links with GET, and must not unsubscribe anyone. */
export function unsubPage({ token, done, nomatch, bad, unavailable }) {
  const body = bad
    ? `<h1>That link isn't complete</h1><p>Copy the whole unsubscribe link from the email, or reply to the email and ask to be taken off.</p>`
    : unavailable
      ? `<h1>That didn't go through</h1><p>Try the link again in a little while, or reply to the email and ask to be taken off.</p>`
    : nomatch
      ? `<h1>Nothing to unsubscribe</h1><p>No signup matches this link, so there is nothing to take off: it may have been used already. If MacroForge emails still reach you, reply to one and ask to be taken off.</p>`
    : done
      ? `<h1>You're unsubscribed</h1><p>MacroForge won't email you again. Your signup is deleted, and so is any Afterload consent you gave with it.</p><p>The app itself works the same. If you change your mind, sign up again at /join.</p>`
      : `<h1>Unsubscribe from MacroForge emails?</h1><p>This stops every MacroForge email to you and deletes your signup, including any Afterload consent you gave with it.</p>
<form method="post" action="/api/signup?u=${esc(token)}"><button type="submit">Unsubscribe</button></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex" /><title>MacroForge — email</title>
<style>body{margin:0;background:#0c0c0e;color:#f3f3f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.6}
main{max-width:480px;margin:0 auto;padding:48px 24px}h1{font-size:22px;margin:0 0 12px}p{color:#c9c9cf;font-size:15px;margin:0 0 14px}
button{background:#cbff3a;color:#0c0c0e;font-weight:800;font-size:15px;border:0;border-radius:12px;padding:13px 24px;cursor:pointer}</style></head>
<body><main><div style="font-weight:800;letter-spacing:1.5px;margin-bottom:24px">MACROFORGE</div>${body}</main></body></html>`;
}

/** Headers for that page: no caching, no referrer (the token is in its own
 *  address), no framing, nothing loaded from anywhere, forms only to here. */
export const UNSUB_PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

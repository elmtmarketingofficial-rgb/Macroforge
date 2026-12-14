/* Beta signups from the landing page. One row per email; read back with the
   admin token alongside unknown-food reports. New signups get the invite
   emailed immediately — cold traffic goes cold within the hour. */
import { configured as storeConfigured, redis as storeRedis } from './_store.js';
import { record } from './track.js';
import { keyFor } from './invite.js';
import { unsubUrl, unsubHeaders, unsubscribe, unsubPage, UNSUB_PAGE_HEADERS, TOKEN_RE } from './_unsub.js';
import { requireAdminLimited, addressLimitKey, globalLimitKey, withinLimit, ipOf } from './_limit.js';

/* 14 Dec 2026: signing up sends an email, so it is limited: 10 an hour per
   address bucket (IPv6 by /64) and 500 a day across everyone. Unsubscribing
   is limited too: 30 an hour per address bucket, checked before the list is
   read (the lookup reads every signup). */
export const SIGNUPS_PER_ADDRESS_PER_HOUR = 10;
export const SIGNUPS_PER_DAY = 500;
export const UNSUBS_PER_ADDRESS_PER_HOUR = 30;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const APP_URL = process.env.APP_URL || 'https://macroforge-v2.vercel.app';

const SUBJECT = "You're in — MacroForge beta";

const inviteText = (link, key, unsub) => `Thanks for jumping on the beta.

MacroForge is a macro tracker that starts where your week actually starts: the grocery store. It builds your meal plan from the food you'll actually have, and while you're shopping you can scan a barcode and find out whether that item is worth buying for the week you're having.

Open this on your phone — it also switches on 30 photo scans a day there:
${link}

Using it on a second device? Enter this key there, under Settings → Updates & photo scans: ${key}

Three things worth doing first (about two minutes):

1. Install it. Your browser will offer "Add to Home Screen" or "Install app" — do that. It runs like a normal app and works offline.

2. Walk through the setup. It asks your height, weight and age to work out daily targets. Don't skip it — the meal planner and the barcode scanner both need targets before they can do anything useful.

3. Create a sync code at the end. There are no accounts or passwords: the code links your phone and computer to one history, kept on MacroForge's server, and it is your backup. Without a code, what you log stays on your device. Keep it somewhere safe.

What would help most:

- Log a few days of food. Search pulls from a big product database, and barcodes work too.
- Add some groceries, then open Plan and hit "Generate plan from groceries".
- Scan things at the store and tell me whether the verdicts feel right.

Feedback goes straight to me from inside the app: Settings, then Send feedback. Bugs, confusion, anything that annoys you — the annoying stuff is the most useful thing you can send.

It's early, so expect rough edges. Free now, free for the whole beta.

— Ethan

—
Don't want these emails? Unsubscribe: ${unsub}`;

const inviteHtml = (link, key, unsub) => `<!doctype html><html><body style="margin:0;padding:0;background:#0c0c0e;">
<div style="max-width:560px;margin:0 auto;padding:32px 24px;background:#0c0c0e;color:#f3f3f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.6;">
  <div style="font-size:26px;font-weight:800;letter-spacing:1px;color:#f3f3f1;">MACROFORGE</div>
  <div style="font-size:13px;color:#8c8c96;margin-bottom:26px;">fuel &middot; plan &middot; train &middot; adapt</div>

  <div style="font-size:22px;font-weight:700;margin-bottom:12px;">You're in.</div>
  <p style="color:#c9c9cf;margin:0 0 18px;">MacroForge is a macro tracker that starts where your week actually starts: the grocery store. It builds your meal plan from the food you'll actually have, and while you're shopping you can scan a barcode and find out whether that item is worth buying for the week you're having.</p>

  <p style="margin:0 0 10px;"><a href="${link}" style="display:inline-block;background:#cbff3a;color:#0c0c0e;font-weight:800;text-decoration:none;padding:13px 24px;border-radius:12px;">Open MacroForge</a></p>
  <p style="color:#85858f;font-size:12px;margin:0 0 26px;">This link switches on 30 photo scans a day on the device you open it on. On another device? Enter your key under Settings → Updates & photo scans: <span style="color:#c9c9cf;font-family:ui-monospace,monospace;">${key}</span></p>

  <div style="font-size:11px;letter-spacing:1.5px;color:#85858f;font-weight:700;margin-bottom:10px;">THREE THINGS FIRST</div>
  <p style="color:#c9c9cf;margin:0 0 10px;"><b style="color:#f3f3f1;">1. Install it.</b> Your browser will offer &ldquo;Add to Home Screen&rdquo; or &ldquo;Install app&rdquo;. It then runs like a normal app and works offline.</p>
  <p style="color:#c9c9cf;margin:0 0 10px;"><b style="color:#f3f3f1;">2. Do the setup.</b> It asks height, weight and age to work out your targets. Don't skip it — the planner and the scanner both need targets to be useful.</p>
  <p style="color:#c9c9cf;margin:0 0 22px;"><b style="color:#f3f3f1;">3. Save your sync code.</b> No accounts, no passwords: the code links phone and laptop to one history, kept on MacroForge's server, and is your backup. Without a code, what you log stays on your device.</p>

  <div style="font-size:11px;letter-spacing:1.5px;color:#85858f;font-weight:700;margin-bottom:10px;">WHAT WOULD HELP MOST</div>
  <p style="color:#c9c9cf;margin:0 0 6px;">&bull; Log a few days of food</p>
  <p style="color:#c9c9cf;margin:0 0 6px;">&bull; Add groceries, then Plan &rarr; &ldquo;Generate plan from groceries&rdquo;</p>
  <p style="color:#c9c9cf;margin:0 0 22px;">&bull; Scan things at the store and tell me if the verdicts feel right</p>

  <p style="color:#c9c9cf;margin:0 0 22px;">Feedback goes straight to me inside the app: <b style="color:#f3f3f1;">Settings &rarr; Send feedback</b>. Bugs, confusion, anything that annoys you — the annoying stuff is the most useful thing you can send.</p>

  <p style="color:#85858f;font-size:13px;margin:0;border-top:1px solid #27272f;padding-top:18px;">It's early, so expect rough edges. Free now, free for the whole beta.<br />&mdash; Ethan</p>
  <p style="color:#85858f;font-size:12px;margin:18px 0 0;">Don't want these emails? <a href="${unsub}" style="color:#8c8c96;">Unsubscribe</a></p>
</div></body></html>`;

/** Fire the invite. Returns quietly if no mail provider is configured, and
 *  sends nothing when no unsubscribe link can be made (no ADMIN_TOKEN). */
async function sendInvite(email, inviteKey, { env, fetchFn }) {
  const key = env.RESEND_API_KEY;
  const from = env.INVITE_FROM;
  if (!key || !from) return { sent: false, reason: 'mail not configured' };
  const appUrl = env.APP_URL || APP_URL;
  const unsub = unsubUrl(appUrl, email, env.ADMIN_TOKEN);
  if (!unsub) return { sent: false, reason: 'unsubscribe not configured' };
  const link = inviteKey ? `${appUrl}/?k=${encodeURIComponent(inviteKey)}` : appUrl;
  /* Testers hit reply on the first email they get. The sending address is a
     brand one that may not have a mailbox behind it, so point replies at one
     that definitely does — a bounced reply is a tester lost on day one. */
  const replyTo = env.REPLY_TO || '';
  try {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: [email], subject: SUBJECT,
        ...(replyTo ? { reply_to: replyTo } : {}),
        headers: unsubHeaders(unsub),
        html: inviteHtml(link, inviteKey || '', unsub), text: inviteText(link, inviteKey || '', unsub),
      }),
    });
    if (!res.ok) return { sent: false, reason: `resend ${res.status}` };
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: String((e && e.message) || e) };
  }
}

const sendPage = (res, status, html) => {
  for (const [k, v] of Object.entries(UNSUB_PAGE_HEADERS)) res.setHeader(k, v);
  return res.status(status).send(html);
};

export function createSignupHandler({ redis, configured, env = process.env, fetchFn = (u, i) => fetch(u, i), recordFn = record }) {
  return async function handler(req, res) {
    /* Unsubscribe, from the link in every email (?u=<token>, see api/_unsub.js).
       GET only shows the page with its one button; POST does it, which is also
       what a mail app's own unsubscribe button sends (RFC 8058). */
    const uq = req.query && req.query.u;
    if (uq !== undefined) {
      const token = String(Array.isArray(uq) ? uq[0] : uq);
      if (!TOKEN_RE.test(token)) return sendPage(res, 400, unsubPage({ bad: true }));
      if (req.method === 'POST') {
        if (!configured || !env.ADMIN_TOKEN) return sendPage(res, 503, unsubPage({ unavailable: true }));
        if (!(await withinLimit(redis, addressLimitKey(ipOf(req), 'unsub', { period: 'hour', env }), UNSUBS_PER_ADDRESS_PER_HOUR, 7200))) {
          return sendPage(res, 429, unsubPage({ unavailable: true }));
        }
        let out;
        try {
          out = await unsubscribe({ redis, token, secret: env.ADMIN_TOKEN });
        } catch {
          return sendPage(res, 503, unsubPage({ unavailable: true }));
        }
        // only say it's done when something was taken off: a link signed with
        // another secret, or one already used, matches nobody
        if (!out.removed) console.warn('unsubscribe: link matched no signup');
        return sendPage(res, 200, unsubPage(out.removed ? { done: true } : { nomatch: true }));
      }
      return sendPage(res, 200, unsubPage({ token }));
    }
    if (req.method === 'POST') {
      const { email, device, source, afterload } = req.body || {};
      const e = String(email || '').trim().toLowerCase().slice(0, 120);
      if (!EMAIL_RE.test(e)) return res.status(400).json({ error: 'bad email' });
      if (!configured) return res.status(202).json({ stored: false });
      if (!(await withinLimit(redis, addressLimitKey(ipOf(req), 'signup', { period: 'hour', env }), SIGNUPS_PER_ADDRESS_PER_HOUR, 7200))
        || !(await withinLimit(redis, globalLimitKey('signup'), SIGNUPS_PER_DAY))) {
        return res.status(429).json({ error: 'Too many tries, please try again later' });
      }

      const existing = await redis('HGET', 'mf:signups', e);
      let prev = {};
      if (existing) { try { prev = JSON.parse(existing); } catch { prev = {}; } }
      // count the conversion once, against whatever channel sent them
      if (!existing) { try { await recordFn({ event: 'signup', source }); } catch {} }

      // one key per person, minted on the way in and reused on every re-signup
      const inviteKey = await keyFor(e, { redis, configured });
      /* Someone who already signed up can ask again — they've lost the email, or
         they're on a new device. Resend, but not more than once an hour, so this
         can't be used to bury a stranger's inbox. */
      const lastSent = Number(prev.lastInvite) || 0;
      const mayResend = !existing || Date.now() - lastSent > 3600_000;
      const invite = mayResend ? await sendInvite(e, inviteKey, { env, fetchFn }) : { sent: false, reason: 'invited recently' };

      /* Consent to shop email is separate, opt-in, and recorded with the moment it
         was given. Re-signing up can grant it but never silently revokes it. */
      const shopOptIn = afterload === true;
      await redis('HSET', 'mf:signups', e, JSON.stringify({
        email: e,
        device: String(device || '').slice(0, 40) || prev.device || '',
        ts: prev.ts || Date.now(),
        lastInvite: invite.sent ? Date.now() : lastSent,
        afterload: shopOptIn || prev.afterload === true,
        afterloadAt: prev.afterloadAt || (shopOptIn ? Date.now() : null),
      }));
      // recent: an invite went out within the hour, so it is already in the inbox
      return res.status(200).json({ stored: true, invited: invite.sent, recent: !mayResend, resent: Boolean(existing && invite.sent) });
    }
    if (req.method === 'GET') {
      // the admin token: X-Admin-Token header (api/_admin.js); ?token= only
      // from copies of the app installed before 12 Dec 2026
      if (!(await requireAdminLimited(req, res, { redis, configured, env, legacyQuery: true }))) return;
      if (!configured) return res.status(200).json({ signups: [] });
      const vals = (await redis('HVALS', 'mf:signups')) || [];
      const signups = vals
        .map((v) => { try { return JSON.parse(v); } catch { return null; } })
        .filter(Boolean)
        .sort((a, b) => (b.ts || 0) - (a.ts || 0));
      return res.status(200).json({ signups });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  };
}

export default createSignupHandler({ redis: storeRedis, configured: storeConfigured });

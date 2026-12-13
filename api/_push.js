/* Web Push for the server code that is not the meal-reminder tick: the same
   web-push package and the same VAPID environment variables api/push/tick.js
   uses, so there is one set of keys. The underscore keeps Vercel from making
   this file a function of its own. */
import webpush from 'web-push';

/** The contact web-push sends with every push, used by the tick too. It is
 *  MacroForge's own mailbox: MacroForge mail never goes through another
 *  business's inbox. The VAPID_SUBJECT environment variable overrides it. */
export const VAPID_SUBJECT_DEFAULT = 'mailto:ethan@macroforge.club';

let ready = null;
/** True once VAPID keys are present and set. Without them nothing is sent. */
export function pushReady(env = process.env) {
  if (ready !== null) return ready;
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return (ready = false);
  webpush.setVapidDetails(env.VAPID_SUBJECT || VAPID_SUBJECT_DEFAULT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  return (ready = true);
}

/** Send one push. 'sent', 'gone' (the browser dropped the subscription; prune
 *  it) or 'failed'. Never throws, and gives up after five seconds, so a slow
 *  push service cannot hold up the write that triggered it. */
export async function sendPush(sub, payload) {
  try {
    await webpush.sendNotification(sub, payload, { TTL: 3600, timeout: 5000 });
    return 'sent';
  } catch (e) {
    const status = e && (e.statusCode || e.status);
    return status === 404 || status === 410 ? 'gone' : 'failed';
  }
}

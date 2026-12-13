/* Small rules that keep what the app says about privacy true (12 Dec 2026,
   PRIVACY-FIXES.md). Pure functions, so tests can hold the app to them. */

/* ---- age ----
   MacroForge is for ages 13 and over. The only place it asks an age is to
   work out calorie targets (first run and the Coach's goal wizard); an age
   under 13 is refused there and never saved. Nothing else about age is asked. */
export const MIN_AGE = 13;

/** The plain message to show for an entered age, or '' when it is fine.
 *  An empty field is not an error here: the form's own rule asks for it. */
export function ageProblem(age: unknown): string {
  const s = String(age ?? '').trim();
  if (!s) return '';
  const n = Number(s);
  if (!Number.isFinite(n)) return '';
  if (n < MIN_AGE) return `MacroForge is for ages ${MIN_AGE} and over.`;
  return '';
}

/* ---- Vercel Web Analytics ----
   The invite email's link carries the photo-scan key as ?k=, and developer
   mode arrives as #admin=…; the app strips both from the address bar, but
   only after Vercel's script may already have read the page address. So every
   address it records goes through this first: the page path, plus only the
   campaign tags listed here. Everything else in the query, and the whole
   fragment, is dropped. An allowlist, so a new secret parameter is dropped too. */
export const ANALYTICS_KEEP_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;

export function analyticsUrl(raw: string): string {
  const s = String(raw ?? '');
  try {
    const u = new URL(s);
    const kept = new URLSearchParams();
    for (const k of ANALYTICS_KEEP_PARAMS) {
      const v = u.searchParams.get(k);
      if (v != null) kept.set(k, v);
    }
    const q = kept.toString();
    return `${u.origin}${u.pathname}${q ? `?${q}` : ''}`;
  } catch {
    // not an absolute address: keep only what comes before any ? or #
    return s.split(/[?#]/)[0];
  }
}

/* ---- the admin token stays out of URLs (12 Dec 2026) ----
   The Developer screens used to put it in the query string, which request
   logs keep. It goes in a header now; the server side is api/_admin.js. */
export const ADMIN_TOKEN_HEADER = 'X-Admin-Token';

/** An admin read: the token in a header, never in the URL, never cached. */
export function adminGet(path: string, token: string): { url: string; init: RequestInit } {
  return { url: path, init: { method: 'GET', headers: { [ADMIN_TOKEN_HEADER]: token }, cache: 'no-store' } };
}

/* ---- "Clear this device" ----
   What the confirm screen says, built from the device's own state so it says
   exactly what will happen and nothing that will not. */
export function clearDeviceText({ syncLinked, trainerOnDevice }: { syncLinked: boolean; trainerOnDevice: boolean }): string[] {
  const lines = [
    'This erases your log, plans, shopping list, pantry, workouts, weigh-ins, foods, recipes, coach chat and settings from this device, with the key from your invite email, and stops its reminders. It can’t be undone, so export a backup first if you might want it.',
  ];
  if (syncLinked) {
    lines.push('This device leaves sync first, so only this device is cleared. Your synced copy and your other devices keep everything.');
    lines.push('To delete the synced copy too, do that first (below). Once this device has left sync it can’t, unless you link it again with your sync code.');
  }
  if (trainerOnDevice) {
    lines.push('Your trainer account is signed out of this device too. Your clients keep everything you added; you’ll need your recovery key to use the account here again.');
  }
  return lines;
}

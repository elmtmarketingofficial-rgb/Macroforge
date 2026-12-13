# Privacy fixes — 12 Dec 2026 (branch `fix/privacy-truth`)

Made so a first privacy policy can be true. Each item below was checked
against the code before it was changed. Live only once this branch is merged
and deployed; nothing here was tried against macroforge.club.

**How it was checked**
- Unit suite: 316 passing before, 364 passing after (21 files).
- `tsc --noEmit`: 11 errors before and after, the same files, none in changed code.
- `vite build`: passes.
- Vercel functions: 12 before and after.
- Browser walk-through `test/browser/privacy-walkthrough.mjs`: 39 of 39 checks.
  - It ran against Vite started from the repo folder.
  - `/api/sync` was answered by the real handler over an in-memory Redis.
  - Every request off the machine was refused and recorded.
- An independent adversarial review found 13 issues; how each was handled is
  at the end.

Where a check is called a CONTROL, it shows the defect being present first,
so the passing check after it means something.

---

## 1. "Clear all data" wiped every device and the synced copy

**Before.** The button emptied every store but kept the sync code. The next
sync pushed the empty stores, and the merge read that as "everything deleted".
The deletion reached the synced copy and every linked device.
- `test/clear-device.test.ts` CONTROL: the old clear, run through the old
  round, leaves 0 log entries on the server and on the laptop.

**After.** It is now "Clear this device".
- **Order:** the device leaves sync first. The unlink is written to storage
  before anything is wiped. If that write fails, nothing is wiped.
- **In-flight rounds:** a round already out stops at its next step. It can
  neither push nor put the link back (`clearThisDevice`, `syncRound`'s
  `stillLinked` in `src/lib/sync.ts`).
- **The confirm** (`src/lib/privacy.ts` `clearDeviceText`):
  - says exactly what is erased, including the invite-email key;
  - on a linked device, says only this device is cleared;
  - says that to delete the synced copy too, you must do it first (Device sync
    → Delete synced copy). Once cleared, the device can't reach the copy
    without the code.
- **Nothing left pointing at nothing:**
  - the trainer account, Elite state, the push subscription (deleted on the
    server and unsubscribed in the browser), the invite key, a pending Elite
    code and an admin token all go;
  - the push "member" record is forgotten before the unlink, so the reminder
    effect cannot re-register the device under no code.
- **Other windows** (review finding, HIGH). Two windows of the app on one
  device share its storage: two tabs, or the installed app beside a browser
  tab. The window that clears leaves a mark (`mf2_cleared`), and every other
  window that sees it (storage event, or at its next sync) leaves sync and
  empties itself without touching the server.
- **Two last-line checks** for any route into "empty but still linked":
  - a link saved before the device's last clear is dropped before any request;
  - a device holding no records while its last sync held some never merges.
    It leaves sync instead (`syncRound` returns `bare`).

**Evidence.**
- `test/clear-device.test.ts`, 8 tests:
  - the server copy and the laptop are unchanged after the clear, same rev;
  - an in-flight round stops;
  - a failed save wipes nothing;
  - relinking merges;
  - the empty-but-linked device makes no request at all;
  - real deletions still sync.
- Removing the `bare` guard makes its test fail (mutation run, file restored
  and hash-checked).
- Browser walk-through:
  - phone and laptop linked, a third device adds a weigh-in, a second window
    is open on the phone;
  - after the clear, the server copy is byte-for-byte unchanged at the same
    rev, the laptop keeps everything, and the second window clears itself and
    makes no sync request;
  - the phone is then restocked with the starter pack and the old link
    written back over it. On relaunch it leaves sync with no request, and the
    weigh-in survives on the server.
  - CONTROL: the same relaunch without the clear mark deletes the weigh-in
    from the synced copy.

**Found along the way.** Device sync → Delete synced copy reported "deleted"
even when the request failed. It now says so only when the server answers OK.

## 2. The sync code travelled in URLs

**Before.** Both pulls in `src/core/App.jsx` put the code in the query string:
`/api/sync?code=…`. A query string lands in request logs.

**After.**
- Pulls send it in an `X-Sync-Code` header (`pullRequest` in
  `src/lib/sync.ts`), with `cache: 'no-store'`.
- `api/sync.js` reads the header first (`pullCodeOf` in `api/_sync-core.js`)
  and still accepts `?code=` from copies of the app cached before the change.
  Its GET answers `Cache-Control: no-store`.
- Pushes and deletes already carried the code in the body.
- When the old form can go is in `ROADMAP.md` ("Privacy fixes — 12 Dec 2026").

**Evidence.**
- `test/sync-code-header.test.ts`, 6 tests: header works, old query works,
  header wins, no-store.
- The built JS has no `sync?code`.
- In the walk-through, all 13 sync calls kept the code out of the URL, and
  every pull sent the header.

## 3. Raw IP addresses stored

**Before.** `api/photo.js` counted a keyless device under
`mf:photoq:i:<raw IP>:<day>`, kept 48 hours. `api/invite.js` kept a list of
device fingerprints (a hash of IP and browser string) on each invite key, to
cap a key at a few devices.

**After.**
- **Photo limiter:** the bucket is a hash of the address, the day and a server
  secret (`addressBucket`), so it changes daily and stores no address.
- **Invite records:** they keep only `{ email, ts }`. The device cap is gone,
  because the photo allowance is per key, so the cap protected nothing. A
  record loses any old `devices` and `last` the next time its key is used.
- **`api/track.js`:** stores counts only (HyperLogLog). Its header comment was
  corrected: its salt does not rotate daily, as it claimed.

**Evidence.** `test/no-raw-addresses.test.ts`, 7 tests:
- the address appears in no key, value or Redis call;
- the limit still works;
- the CONTROL stores the old bucket and shows the check catching the address;
- a mutation run with the raw address restored failed the tests.

**Not done** (see ROADMAP open questions 10 and 11):
- Invite records from before today keep their fingerprints until used. A
  one-off scrub writes to production data.
- The secret is `ADMIN_TOKEN`, which the admin screens send as `?token=`.
- `api/_elite-core.js` `trainer.create` stores an unsalted hash of the caller's
  address for two days. That file belongs to the hosted-connector branch, so
  it was left alone.

## 4. The push "subject" named a non-MacroForge mailbox

**Before.** `VAPID_SUBJECT_DEFAULT` in `api/_push.js` was a Gmail address
outside MacroForge.

**After.** It is `mailto:ethan@macroforge.club`.

**But:** production has its own `VAPID_SUBJECT` variable. The name was seen in
`vercel env ls`; its value was not read. Production uses that value, not this
default. ROADMAP open question 9.

**Evidence.** `test/privacy-words.test.ts` checks the default, and that the
old mailbox appears in no shipped file (`src/`, `api/`, both pages).

## 5. No way to unsubscribe

**Before.** The invite email (`api/signup.js`) and broadcasts
(`api/broadcast.js`) had no unsubscribe link and no unsubscribe header.

**After.**
- **The link:** every message carries its recipient's own link, in the text
  body and the HTML footer, plus `List-Unsubscribe` and
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
- **The token:** the link is `/api/signup?u=<token>`. The token is an HMAC of
  the address under `ADMIN_TOKEN` (`api/_unsub.js`). The address is never in
  the URL, the page or the logs.
- **GET vs POST:**
  - GET only shows a page with one button, so mail scanners can't unsubscribe
    anyone.
  - POST (the button, or a mail app's own one-click) deletes the signup with
    its Afterload consent, and unhooks the invite key from the address. The
    key keeps working.
- **Honest page:** a link that matches nobody (already used, or signed with
  another secret) says "Nothing to unsubscribe" rather than claiming success
  (review finding).
- **No secret, no email:** with no `ADMIN_TOKEN`, no invite is sent at all
  rather than one without a working link. `/join` now says "check your inbox"
  only when an email actually went out.
- **No new function.**

**Evidence.** `test/unsubscribe.test.ts`:
- each message carries its own link and no one else's;
- GET changes nothing;
- POST removes signup and consent;
- a second tap and a stranger's token remove nothing and say so;
- broken tokens are refused and escaped;
- after unsubscribing, the Afterload audience no longer includes them.

**Not checked:**
- that Resend passes the custom headers through;
- that its DKIM signature covers them;
- how Gmail or Apple Mail act on one-click.

No real email was sent.

## 6. Untrue "stays on this device" wording

**Before:**
- Welcome step: "Everything lives on this device".
- Email prompt: "your food data stays on this device".
- Sync step: "Your log lives on this device only", even after a code was made.
- Invite email: "your data lives on your device".
- Photo screen: did not say where the photo goes.

**After:**
- **Welcome:** "What you log is kept on this device. Food search, scans,
  reminders and sync send data off it only when you use them, and the app
  counts visits without what you log." (`src/lib/track.ts` sends only an
  event name, a source and a random device id.)
- **Email prompt:** says every email has an unsubscribe link.
- **Sync step:** says the shared history is "kept on MacroForge's server". The
  invite email says the same.
- **Photo screen:** before Analyze, it says "Tapping Analyze sends this photo
  to Anthropic, the AI company, to be read. MacroForge doesn't keep the
  photo." `api/photo.js` was read to check this: it stores no image, its Redis
  calls are HGET, INCR and EXPIRE on the quota, and its error log carries only
  status and message.

**Evidence.**
- `test/privacy-words.test.ts`.
- Walk-through: the wording on screen, and that no photo request is made
  before Analyze.

**Left:** the "Private by design" card on `/join` still opens "Your data lives
on your device". It goes on to describe the sync code and deleting the synced
copy. That is marketing copy outside the lines named.

## 7. Fonts came from Google

**Before.** `src/core/App.jsx` (inline `@import`) and `landing.html` loaded
`fonts.googleapis.com`. Every visit handed Google the visitor's address.

**After.**
- `src/fonts.css` and `src/fonts/` hold 42 woff2 files from the `@fontsource`
  5.3.1 packages, SIL OFL with licences included.
- They cover the same families, weights and subsets Google served, with the
  packages' own unicode ranges. A browser fetches a subset only when the page
  uses a character in its range.
- `vite.config.ts` keeps fonts as files rather than inlining small ones into
  the stylesheet.
- The service worker caches same-origin fonts on first use and deletes the
  old Google font cache.
- `HANDOFF.md` said "no third-party scripts"; it is corrected and dated.

**Evidence.**
- No Google font host in `src/`, `api/`, `index.html`, `landing.html` or the
  built `dist/`.
- All 42 files are emitted by the build.
- Walk-through: zero requests to `fonts.googleapis.com` or `fonts.gstatic.com`
  from the app or `/join`, and all three families load from the machine.
- CONTROL: a page that asks Google for a font is caught by the same recorder.

## 8. Vercel Analytics could see keys in URLs

**Before.** `src/main.tsx` rendered `<Analytics />` with nothing filtered.
An invite link (`?k=`) or the admin fragment (`#admin=`) reached it whole.

**After.** `beforeSend` hands it `analyticsUrl(url)`: origin and path, plus
`utm_*` tags only, and no fragment (`src/lib/privacy.ts`). The installed
`@vercel/analytics` 2.0.1 supports `beforeSend` on the React component.

**Evidence.**
- `src/lib/privacy.test.ts`. Its CONTROL shows the leak check catching the
  raw URLs.
- Walk-through: the app's registered `beforeSend` turns
  `/?k=…&utm_source=reddit#admin=…` into `/?utm_source=reddit`.

**Not checked:** what Vercel's dashboard receives in production.

## 9. Age

**After:**
- The targets step (onboarding and Coach) refuses an age under 13 with
  "MacroForge is for ages 13 and over.", computes no targets and saves
  nothing.
- The welcome step says "For ages 13 and over" once.
- No new data is collected (no birth date).

**Evidence.**
- `src/lib/privacy.test.ts`.
- Walk-through: age 12 refused and nothing saved; 13 accepted.

**Open:** it blocks the calculator, not the person. "Skip" still leads in.
How hard the refusal should be is ROADMAP open question 8.

## 10. Elite code record after the synced copy is deleted

The record that outlives the deletion is `mf:eliteredeemed:*`, which keeps the
member's code hash. It is written and kept by `api/_elite-core.js`, not the
sync files, so it was left for the hosted-connector branch and noted in
`ROADMAP.md`.

---

## Defaults chosen here (Ethan's to change)

- The invite device cap was dropped rather than given a limit.
- Unsubscribe links are signed with `ADMIN_TOKEN`. Rotating it breaks every
  link already sent; a page then says "Nothing to unsubscribe".
- No `ADMIN_TOKEN` means no invite email; preview deployments don't have one.
- Clearing a device also removes the invite key from it; the key is still in
  the person's email.
- The old `?code=` sync form can go no sooner than 30 days after deploy (not a
  measured figure).

## The independent review (13 findings) and what happened to each

1. HIGH, another window could put the link back over a cleared device:
   fixed (§1), with unit and browser tests and a control.
2. Unsubscribe claimed success when nothing was removed: fixed (§5).
3. The confirm made deleting the synced copy sound possible afterwards:
   fixed (§1).
4. The under-13 refusal blocks the calculator, not the person: left for Ethan
   (open question 8).
5. Old invite records keep fingerprints: left for Ethan (open question 10).
6. Leftover credentials after a clear: fixed (§1). An Elite redeem in flight
   during a clear lives in `src/core/Elite.jsx`, the connector branch's file;
   left.
7. The push subscription could be re-registered during a clear: fixed (§1).
8. `ADMIN_TOKEN` in admin URLs: comment corrected, left for Ethan (open
   question 11).
9. `/join` said "check your inbox" when no email went out: fixed (§5).
10. Fewer font subsets than Google's: fixed (§7).
11. Welcome and invite-email wording: fixed (§6).
12. Roadmap and this file missing: written.
13. Two control tests could not fail: replaced with controls that run the
    real check.

## Not checked at all

- Anything in production: no request was made to macroforge.club.
- Real email delivery.
- A real installed PWA:
  - iOS Safari;
  - offline font caching through the service worker (the walk-through blocks
    service workers);
  - push unsubscribe on a real device.
- How long Vercel keeps request logs.

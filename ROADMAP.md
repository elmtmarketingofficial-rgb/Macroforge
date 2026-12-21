# MacroForge — roadmap and rules of engagement

*Written 7 Aug 2026. Reconciled 12 Aug 2026. The shared reference for both
workstreams. If a decision isn't in here, it hasn't been made yet — bring it
back to Ethan rather than assuming.*

**When reality has moved past this file, fix this file.** Working around a
stale roadmap is how the last five days got spent chasing an item that was
already done. Correct it in the same session, and date the correction.

---

## Where things actually stand

> **21 Dec 2026: the table below is a 13 Oct snapshot, kept for history.** It
> still shows `/api/photo` at 503 and production on the 30 Aug deployment;
> both are out of date. Photo logging returned 200 on 16 Dec, and production
> has been deployed several times since, most recently 16 Dec. For today's state, read
> `START-HERE.md` and the dated sections further down, latest first. A fresh
> health check has not been run since 16 Dec.

**Full stack health check — 13 Oct 2026.** Every line below was exercised
against production this session, not inferred:

| Thing | State |
|---|---|
| `macroforge.club`, `/join`, OG card | 200 |
| Invite pipeline (signup → email → `?k=` unlock → app) | works end to end |
| Resend domain | verified, us-east-1; last send delivered 6 Oct |
| Reminder cron (QStash `scd_68Uiof…`) | active, every 10 min, not paused |
| `/api/push/tick` | 200, 1 live subscription |
| Starter pack, food logging, header nav | work (63 foods + 12 recipes, log + `first_log` fire) |
| `/api/invite`, `/api/feedback`, `/api/report`, `/api/sync` | alive, rejecting correctly |
| Tests / build | 133 passing, builds clean |
| Vercel Web Analytics | installed 30 Aug via PR #1, serving (runs alongside the first-party funnel) |
| **`/api/photo`** | **503 — out of credits, see below** |

Production has been running the 30 Aug deployment untouched for 44 days.

**Built and verified previously:** the app (macroforge.club) — open to anyone since 9 Nov, no gate —
automated invite email, real mailbox, privacy-preserving funnel analytics,
device sync, barcode scanner, ingredients-first planner, reminders.

**AI photo logging — LIVE AGAIN as of 9 Nov 2026.** Ethan topped up the shared
Anthropic balance; a real `POST /api/photo` returned 200 the same day and
correctly read the test image as "a logo, no food visible" rather than
inventing a meal. It was dark from roughly early September until then.

*History, so nobody trusts this line blindly: live 7 Aug → dark ~Sep → live
12 Aug claim → found dark 13 Oct → live 9 Nov. The cause every time is the
balance it shares with the Prediction Desk, and nothing alerts when it drains
(open question 1). Re-verify with a real POST before writing this either way.*
**Not built:** anything to do with membership, billing, or the shop.

**The number that matters:** signups vs `first_log`.

**Reading taken 13 Oct 2026** — the first clean one, and the blocker this
table used to carry is now cleared.

| Window | Signups | Opened app | **Logged food** | Planned a week | Scanned |
|---|---|---|---|---|---|
| 60d (14 Aug – 13 Oct, all post-`560b76f`) | 3 | 1 | **1** | 0 | 1 |
| **27d (13 Oct – 9 Nov)** | **0** | **0** | **0** | 0 | 0 |
| **28d (9 Nov – 7 Dec), gate removed** | **0** | **4** | **0** | 0 | 0 |
| 90d (all time, pre-fix data contaminated) | 9 events / 5 real rows | 81 | **2** | 0 | 1 |

Signup list holds **5 real addresses** (7 Aug ×2, 14 Aug, 22 Aug, 6 Oct). The
6 Oct one is the first to tick the Afterload consent box.

**9 Nov update:** the four weeks since the last reading produced nothing — no
signups, no new opens, no logs; only 8 returning opens. Signup list is 6 (the
13 Oct arrival ticked the Afterload box, so 2 of 6 have shop consent). Ethan's
own diagnosis of why is in Phase 1 below.

Read honestly: **5 people have signed up over two months and 2 have ever logged
food. Nobody has generated a week's plan — the thing the product is for.** No
tester feedback has ever been submitted (`/api/feedback` returns 0). The gate to
monetisation is nowhere near open.

Caveat on the pre-fix column: commit `560b76f` (10 Aug) fixed `app_new` firing
ahead of the invite gate, which had been counting crawlers. Anything older than
10 Aug overstates the top of the funnel by roughly an order of magnitude.

Re-read with `GET /api/track?days=30` and the header `X-Admin-Token:
<ADMIN_TOKEN>` (token in `.secrets.local`; never in the URL, which request
logs keep). Record the date, numbers and window here each time.

---

## The rule that overrides everything else

> **Nothing gets monetised until activation is proven.**

Do not build billing, design pricing tiers, or promote a paid membership while
`first_log` sits at zero. A checkout built before anyone wants the free product
is a checkout built for an audience that doesn't exist.

The gate to open monetisation work: **a meaningful share of signups reach
"logged food," and some come back a second week.** Until then, both workstreams
are about making the free product land.

**This gate is currently unmeasurable.** The instrument that reads it was
repaired on 10 Aug and has not been read since. Reading it is therefore the
first task in Phase 1, ahead of everything else — a gate nobody can measure is
a gate that gets stepped over by accident.

---

## Live risk to the gate: the shared Anthropic balance

Confirmed by Ethan, 12 Aug 2026. Photo logging and the Prediction Intelligence
Desk bill the **same metered Anthropic account**.

| | Burn |
|---|---|
| Prediction Desk | ~$2.89/night (~$87/mo), paper-only, no revenue |
| MacroForge photo logging | ~$0.023/photo (~$2/mo per active tester) |

When that balance drains, photo logging does not warn anybody — it degrades
silently. `api/photo.js:167-172` maps an out-of-credits `400` to
`503 {"error":"not configured"}`, which the app renders to the tester as
"not switched on for this beta yet". That was the right call for the tester's
experience and the wrong shape for an operator: the flagship feature can go
dark, with testers who were personally told to use it hitting a polite refusal,
and nothing on the MacroForge side reports it.

Consequences to hold in view:

- The 20×-costlier project on the shared card can switch off the only feature
  in the portfolio with actual users.
- A drained balance during a promotion window turns an activation push into a
  broken promise, which is exactly the failure this roadmap's constraint 6
  exists to prevent.
- Lever, if it is ever needed: `RESEARCH_AI_MAX_DAILY_REQUESTS` in the
  Prediction Desk's Render blueprint. **That is Ethan's call, not a
  session's** — it is a cross-project budget decision.

Open, unowned: nothing alerts on the balance. See "Open questions" below.

---

## Phase 1 — Prove the thing works (now)

Nothing else starts until this is done.

**Reordered 9 Nov 2026 by Ethan** (`jarvis/work/handoffs/HANDOFF-AFTERLOAD.md`,
from his 7–8 Nov voice notes). The funnel is not under-promoted, it is
**blocked at the install step**. His words: *"Nobody wants to go through all the
download and access hassle... that was a lot of work just to download a single
app."* So activation is not failing — it is currently **unmeasurable**, which
must not be reported as a pass or a fail. Order is now: remove install
friction → measure activation → decide the USP and promote.

Engineering note on that diagnosis: the hassle has two halves. **Download**
(no store listing; iOS has no install prompt) is what an app store fixes.
**Access** (the invite gate: email → wait → open mail → tap link, and on iOS
the home-screen app has its own storage so it asks for the key *again*) is
self-inflicted, and an app store does not fix it. Both are in the table.

| Item | Owner | Status |
|---|---|---|
| **Remove access friction — the invite gate** | Ethan decided, Claude Code built | **done 9 Nov** — gate removed, email now an optional card after first log; verified on production |
| **Read the open-access funnel** | Claude Code | **taken late, 7 Dec** (missed on 23 Nov). 28 days without the gate: 4 people opened the app, 0 signups, **0 food logged**. Too few people to prove much, but install friction no longer explains it — what happens after someone opens the app does |
| **Store listing** | Ethan decides | **on hold** (decided 9 Nov, pending the read). The 7 Dec read does not make the case for a store: a store fixes installing, and the people who already got in did not log anything. Still his call. If it goes ahead, iPhone first — see open question 6 |
| Read the funnel post-`560b76f` and record it above | Claude Code | **done 13 Oct, again 9 Nov** |
| Add Anthropic credits → photo logging on | Ethan | **done again 9 Nov** (verified 200) |
| Real screenshots from a phone with real data | Ethan | open since 7 Aug |
| Get Afterload actually stocked | Ethan | open since 7 Aug (also blocks Phase 3) |
| First channel post (r/mealprep, tagged `?utm_source=reddit`) | Cowork | open |
| Watch funnel; act on whatever testers report | Claude Code | continuous |

**Success looks like:** people signing up, opening the app, and logging food
without being talked through it.

Note for whoever picks up the copy work: photo logging is **live again as of
9 Nov** and is still not on `landing.html`. Constraint 6 now permits it, but
whether it leads is open question 2 — and check it returns 200 on the day the
copy goes out, because it has gone dark without warning twice.

## Phase 2 — Fix what Phase 1 exposes

Driven entirely by evidence, not by plans made in advance. The last round of
tester feedback produced four real fixes; expect the same again. Landing page
and gate copy get iterated here based on where the funnel actually leaks.

## Phase 3 — The club (only after Phase 1 succeeds)

The membership: a monthly club giving VIP status at Afterload — member pricing,
member-only items, early access — alongside unlimited photo logging.

**Blocked on:** Afterload existing and being stocked. The membership's value is
entirely derivative of the shop; with a thin shop it is worth nothing and churns
in month two.

**The mechanic worth building toward:** the app already knows what someone is
short on. "Your week is 300g protein short — members get X off these three
things" is a recommendation with a reason, not an advert. No supplement shop can
do this, because none of them know what you're short on. That is the moat.

## Phase 4 — Reach

Voice logging (Cronometer shipped it April 2026; it's becoming table stakes).
Deferred. *App store distribution lived here until 9 Nov 2026, when Ethan named
the install as the blocker; it is now in Phase 1.*

---

## Constraints neither workstream may break

These come from product decisions Ethan has already made. They are not open
questions.

1. **The inverse food pyramid is settled.** Whole foods at the base,
   ultra-processed at the tip. Never question, hedge, or invert this framing —
   in copy, in the shop, or in the app.

2. **The shop must agree with the app.** The scanner tells people ultra-processed
   items are a "SKIP IT". If Afterload then sells exactly that, the product
   contradicts itself and the credibility is gone. Applied properly this is an
   advantage: *the only shop that sells what the app would actually tell you to
   buy.* Stock what the pyramid endorses.

3. **Email consent is split and cannot be merged.** Everyone who signed up
   consented to MacroForge beta mail. Only people who ticked the Afterload box
   consented to shop mail. This is enforced in the broadcast endpoint
   (`listSignups` in `api/broadcast.js` filters on `afterload === true`), not left to
   judgement. Since 12 Dec 2026 every invite and broadcast carries an
   unsubscribe link (and one-click headers); using it deletes the signup and
   its Afterload consent together. **The two existing testers signed up before the checkbox existed,
   so they have no shop consent and cannot be sent shop content** — winning it
   back requires a MacroForge-flavoured email *asking* them to opt in, never
   shop content sent presumptively.

4. **Honesty over hype.** The product tells users when their cart can't cover
   the week. The marketing matches that register. No "effortless", no
   "AI-powered revolution", no fake precision. Competitors over-claim; not doing
   so is a differentiator.

5. **Ethan built this personally.** Every channel expects a person who made a
   thing, not a brand doing marketing.

6. **Don't promote what isn't on — and check, don't assume.** Photo logging is
   **ON as of 9 Nov 2026** (it was off 13 Oct), so this does not block it today. The rule, in
   its sharpest form: **before any copy claims a feature works, confirm the
   feature works that day**, because the shared Anthropic balance above takes
   photo logging down without notice — it has now done so twice. A tester
   hitting a disabled feature on first contact is a broken promise. The check
   is one POST to `/api/photo`; `503 {"configured": false}` means it is off,
   200 with an analysis means it is on. Do not take this document’s word for
   it in either direction.

7. **Publish `info@macroforge.club` only.** `ethan@` is the real mailbox;
   `info@` is an alias. Everything else on the domain hard-bounces.
   **21 Dec 2026:** the support, privacy and terms pages (live since 13 Dec) and
   the ChatGPT listing's `plugin.json` showed `ethan@`. Ethan was asked which
   address the public should see, and answered "info@ only". The fix is guarded
   by `test/public-address.test.ts`. Two places outside the code still carry `ethan@`:
   the `REPLY_TO` setting on invite and broadcast mail, and replies sent from the
   Zoho inbox. Both are his to change.
   **22 Dec 2026:** live on his yes (main 79e143e). The live support, privacy and
   terms pages were read once each: `info@` only, no `ethan@`. A fresh ChatGPT
   listing ZIP was packed the same day at `chatgpt-plugin/dist/macroforge-1.0.0.zip`
   (not in git). It differs from the 13 Dec ZIP only in the `email` line. The
   13 Dec ZIP in the `listing-1213` worktree still says `ethan@`, so it is not the
   one to upload.
   **22 Dec 2026, later:** on his yes, `REPLY_TO` was changed to `info@macroforge.club`
   (one setting covering production, preview and development; read back as `info@`
   on production and preview). Production was then redeployed with the same code
   (79e143e). Invite and broadcast replies now go to `info@`. No test email was sent.
   The one place still showing `ethan@` is replies Ethan sends from Zoho, which
   are his to switch to `info@`.

---

## Documents that still need correcting

Tracked here so the next session doesn't re-litigate settled facts. These are
outside this file and need someone with edit rights on them:

- ~~`HANDOFF.md` photo blocks~~ — fixed 9 Nov (now: live, verify on the day).
- `PROMO-QUEUE-2026-09.md:161` and `:189` — two drafted posts still say the app is
  "invite-only". **False since 9 Nov.** That is Cowork's copy; it should be corrected there
  before either post goes out, and the CTA changed from "get an invite" to "open it".
---

## Open questions — not decided, do not invent an answer

1. **Nothing watches the shared Anthropic balance.** A drained account takes
   photo logging dark silently. Options range from a cheap synthetic check on
   `/api/photo` to a spend cap on the Desk to separate billing. No option has
   been chosen. Ethan's call — it is a money and cross-project priority
   decision.
2. **Whether photo logging leads the public copy.** Permitted now, not
   decided. Cowork and Ethan.
3. **What activation number opens the monetisation gate.** "A meaningful
   share" was written before any trustworthy funnel reading existed. Once the
   post-`560b76f` figure is on the table, it should be replaced with an actual
   threshold, agreed by Ethan and written here.
4. **Whether the two pre-checkbox testers get the Afterload opt-in email.**
   Constraint 3 says it is the only legitimate route to shop consent, and it
   is gated on Afterload being stocked. Not scheduled.
5. ~~**The invite gate.**~~ **DECIDED 9 Nov: optional.** Ethan asked for it on
   6 Aug ("they can't just access the application without going through the
   email sign up first"). On 7–8 Nov he named access hassle as the reason
   nobody uses the app. Those pull against each other; reversing his own
   instruction is his call. *Raised 9 Nov.*
6. ~~**Which store listings.**~~ **DECIDED 9 Nov: hold all stores ~2 weeks and measure.**
   Briefly decided as "Android now" the same day, on a claim from this side that Android
   would take "days not weeks" — **that was wrong and was corrected before anything was
   spent.** Facts that drove the reversal, so they are not re-derived:
   - Google Play makes personal developer accounts created after Nov 2023 run a closed
     test with **12+ testers opted in for 14 consecutive days** before going public
     (Play Console Help, answer 14151465). MacroForge has one Android user. Organization
     accounts are exempt but need a D-U-N-S number, and the business name is shown
     publicly as the developer.
   - Android already installs in about one tap: Chrome offers "Install app" for the PWA.
     **The download hassle is an iPhone problem** (Safari has no install prompt), and 3 of
     4 known signup devices are iPhone. So if a store is bought, it should be Apple's
     ($99/yr, no tester gate, review usually 1–2 days; risk of a guideline-4.2 rejection
     for a plain web wrapper, so it needs native push + camera).
   Original framing, kept for the record: Google Play is $25 once; Apple is
   $99 a year. Spend is being held down for now. 3 of the 4 signups with a known
   device are iPhone, so Android-first serves the minority and iOS is the
   expensive one. *Raised 9 Nov.*
   **16 Dec 2026:** Ethan asked again how to get MacroForge onto the app stores.
   - **Recommended:** Apple first. Enroll as an individual, so the seller shown is
     "Ethan Leard-Means". Enrolling as a company needs a formed LLC and a D-U-N-S
     number, and MacroForge has neither. Apple converts an individual account to a
     company one on request.
   - **App:** Capacitor around the existing app, with native camera and push. Leave
     the EU out until there is an LLC, because EU business sellers must show their
     address and phone on the store page.
   - **His answer:** he read Apple's enrollment page and said the $99 has to wait
     ("I'll have to do that later"). Nothing is built. The PC runs Windows and there
     is no account, so an iPhone build could not be tested until he enrolls.
   - **Until then:** the app's own iPhone guide (Share, then Add to Home Screen) is
     the install route.
7. **Afterload's launch shape** — compromise/dropship start versus a tiny
   catalogue he can stand behind. Explicitly his call per the handoff; the
   engineering side owes him a one-page choice, not a recommendation.
   *Raised 9 Nov.*
   **21 Dec:** the one-page choice exists. It was written 9 Nov in Afterload's own folder
   (`C:\Users\ethan\Projects\Afterload\DECISION-LAUNCH-SHAPE.md`). What he chose
   is in Afterload's records, not here.
8. ~~**How hard the under-13 refusal should be.**~~ **Ruled 12 Dec by the
   engineering lead: refusing the calculator is enough, no hard stop.** The
   privacy policy should describe it that way. The question as raised:
   since 12 Dec the targets
   step refuses an age under 13 with "MacroForge is for ages 13 and over.",
   computes nothing and saves nothing, and the welcome step says "For ages 13
   and over". It blocks the calculator, not the person: "Skip" and "I know my
   numbers" still lead into the app. A hard stop (remember the answer on the
   device, refuse the app) is the stricter reading, but a typed age passes
   through "1" on its way to "19", so it would have to act on a tap, never on
   the field. *Raised 12 Dec.*
9. **The `VAPID_SUBJECT` value in production.** The code's default became
   `mailto:ethan@macroforge.club` on 12 Dec, but production has its own
   `VAPID_SUBJECT` variable (name seen in `vercel env ls`; value not read), and
   that is what production uses. If it names any non-MacroForge mailbox, it
   needs changing in Vercel. Ethan's; env values are his. *Raised 12 Dec.*
   **Done 13 Dec** (Ethan's go-ahead with the release): set to
   `mailto:ethan@macroforge.club` before the deploy.
10. **Scrubbing device fingerprints from old invite records.** Since 12 Dec
   `api/invite.js` stores no device hashes and strips them from a record
   when its key is next used, or when its owner unsubscribes. Records from
   before that keep their `devices` hashes (IP and browser) and `last` until
   then, which for most is never. A one-off scrub of `mf:invites` would end
   it; it writes to production data, so it is Ethan's to approve. *Raised 12 Dec.*
   **Approved by Ethan 12 Dec ("yes to both"):** scrub once this ships.
   **13 Dec:** shipped. The scrub is a tested script (dry run first, then a
   compare-and-set per record so a key use or unsubscribe at the same
   moment is never written over; counts only). Reading production's
   database settings is refused to the engineering session, so Ethan runs
   it from his own PowerShell.
   **Done 13 Dec** (Ethan ran it): 6 invite records, all 6 had fingerprints,
   all 6 stripped, none changed meanwhile, 6 records after, 0 with
   fingerprints. His Vercel sign-in had expired, so he pasted the database
   address and token into the script instead of it fetching them.
11. ~~**A secret of its own for hashing addresses and signing unsubscribe
   links.**~~ **Resolved 12 Dec without a new variable** (the engineering
   lead's brief):
   - the admin screens send the token in an `X-Admin-Token` header;
   - unsubscribe links and the photo limiter's address hash use keys derived
     from `ADMIN_TOKEN` for that purpose alone (`api/_admin.js`).
   Rotating `ADMIN_TOKEN` still breaks every unsubscribe link already sent.
   The visitor-count salt in `api/track.js` became `subkey('track', …)` in
   the deploy that rotated the token (13 Dec), so the 30-day unique figure
   restarted once. Never change it again: every change double-counts
   returning visitors across it (PRIVACY-FIXES.md §11). *Raised 12 Dec.*
12. **Rotate `ADMIN_TOKEN` at the deploy that ships `fix/privacy-truth`.**
   Until then the Developer screen sent it in URLs, so request logs may hold
   it, and derived keys don't help a token that has already been seen.
   - Rotating then costs nothing: no unsubscribe link has been sent yet.
   - It costs one restart of the unique-visitor figure. Switch `api/track.js`
     to `subkey('track', …)` in the same deploy so it restarts only once.
   - Afterwards, re-seed the Developer device with `#admin=<new token>` and
     update `.secrets.local`.
   Ethan's: env values are his. *Raised 12 Dec.*
   **Done 13 Dec** before the deploy, with Ethan's go-ahead: production
   accepts the new token and refuses the old one; `.secrets.local` holds the
   new one. Left: re-seed the Developer device (Ethan's, with the line he
   was given).

## Security, speed and design pass — live 16 Dec 2026 (main b072546)

Ethan asked for MacroForge and the /join page "up to par" (security, speed,
efficiency, design) on 14 Dec. Live since 16 Dec 2026, about 09:45 Central,
on his yes. Commits fe73111 (hardening), 5e28a91 + c2aac2b (design), 643251f
(four wording changes he approved with the push), b072546 (web design review fixes).

- **Abuse limits** (`api/_limit.js`): sign-ups 10 an hour per address and 500 a
  day in total; feedback 10 a day per address and 300 a day in total; sync codes
  20 a day per address; photo scans 1,000 a day in total (then "busy today");
  admin tokens 10 wrong tries an hour. IPv6 is counted per /64. Limits fail open
  if Redis is down.
- **Other server checks:** push subscriptions only to the known push services;
  the cron key is compared in constant time; analytics source names are capped
  at 400; reports are capped at 5,000 barcodes.
- **Headers on every page:** nosniff, Referrer-Policy and Permissions-Policy
  (camera for the site only). The legal pages also refuse framing. Built files
  are cached for a year.
- **Design:** a picture of Plan my week on /join; grey text made readable
  (#85858f); the email card moved below the day in the app; focus rings; 44 px
  tap targets; reduced motion respected; legal pages readable at 320 px.
- **Checked live on 16 Dec:**
  - headers on /, /join, /connect, /privacy, /terms and /support;
  - one photo scan (200 in 3.7 s);
  - the server logs;
  - /join at 390 and 1900 px and the app at 390 px, with no sideways scroll.
  Tests: 542/542, with no network calls during the run.
- **Not done yet, in order:**
  - font preloads;
  - dropping the barcode and chart code from the offline cache;
  - one Redis call per assistant request;
  - major library upgrades, one at a time (lucide, recharts, React 19, Vite and
    Vitest, then Tailwind 4);
  - a Content-Security-Policy in report-only mode;
  - og tags on the legal pages;
  - a desktop layout for the app;
  - a fresh /join picture (the current one shows the week of 14–20 Dec).

## Privacy fixes — 12 Dec 2026 (branch `fix/privacy-truth`)

Made so a first privacy policy can be true. Each fix, with its evidence and
what was not checked, is in `PRIVACY-FIXES.md`. Live only once that branch is
merged and deployed: check `git log main` before saying so. **Live on
macroforge.club since 13 Dec 2026** (main e697273, with the connector).

- **The old `?code=` sync pull.** Pulls now send the sync code in an
  `X-Sync-Code` header; `api/sync.js` still accepts `?code=` for copies of the
  app cached before the change. Remove that fallback (`pullCodeOf` in
  `api/_sync-core.js`) no sooner than 30 days after the deploy that carries
  this branch (13 Dec 2026, so from 12 Jan 2027). The app offers its update whenever it comes to the
  foreground, so a copy older than that gets one sync error, then the
  update. (30 days is the engineer's default, not a measured figure.)
- **The old `?token=` admin read.** The Developer screen sends the admin
  token in an `X-Admin-Token` header. `api/track.js`, `api/report.js`,
  `api/signup.js` and `api/feedback.js` still accept `?token=` from copies of
  the app installed before the change (`legacyQuery` in their
  `requireAdmin` calls, `api/_admin.js`). Remove it on the same timing as
  `?code=`. `api/broadcast.js` already refuses it (no copy of the app calls
  it): use the header, or the token in a POST body.
- ~~**Left for the hosted-connector branch** (its files): the Elite redeem
  record `mf:eliteredeemed:*` keeps the member's code hash after the synced
  copy is deleted, and `trainer.create` stores an unsalted hash of the
  caller's address for two days. Both are in `api/_elite-core.js`.~~
  **Done 13 Dec 2026** on `release/connector-privacy`, live since 13 Dec (e697273):
  deleting the synced copy now strips the member from every redeem record it
  finds through the minted-codes set, for a member who has an Elite record (a
  code redeemed before then and minted before that set existed, on 7 Dec, is
  not found); `trainer.create` and
  every connector counter use a keyed hash of the address (`subkey('iphash')`
  and the day); and an Elite redeem answer that arrives after "Clear this
  device" writes nothing back (`redeemElite` in `src/lib/elite.js`). A redeem
  arriving after the synced copy was deleted is refused on the server, and one
  racing the deletion is undone (re-review, 13 Dec; checked with a real delete
  against the 985c8b2 control).
- **Still true after deletion, and said in the live policy (13 Dec):** per-member
  allowance counters (redeem, lookup and assistant tries a day) are keyed by
  the hash of the sync code and expire within 2 days of the deletion.

**Merged with `feat/hosted-connector` on 13 Dec 2026** (branch
`release/connector-privacy`). That branch's own open question, numbered 8
there, is settled and kept here as 13:

13. ~~**The plugin-directory demo account, the deploy and the application.**~~
   **Settled 12 Dec.** Ethan: "apply for the ChatGPT directory too". The
   engineering lead makes the reviewers' demo account (a sync code holding
   made-up sample data only, never a real member's), deploys after review,
   and prepares the submission. Ethan presses the final Submit, because its
   policy attestations are made in his name. *Raised 12 Dec 2026.*

## "Plan my week for me" — decided 12 Dec 2026

Ethan, 12 Dec 2026, after looking at whipp.app: *"not the app itself, but we
need to have that as part of the weekly planning as that IS EXACTLY WHAT WEVE
BEEN MISSING. it makes it easy for consumer, and then also justifies a price
too."*

What that means here (whipp's public page, read 12 Dec): a few answers once
(weekly budget, what matters to you, foods you never want, what your kitchen
has), then a full week of meals in about a minute, ONE shopping list grouped
by aisle with an estimated total, recipe cards with steps and macros, and
"swap this meal" that updates the list and the total. We build our own
version of the idea. Nothing of theirs is copied: no name, words, images or
recipes.

Why it fits the numbers above: nobody has ever generated a week's plan, and
the people who opened the app since 9 Nov logged nothing. The current planner
asks for a stocked shopping list before it will plan, which is work before
any reward. This gives the reward first.

Decided defaults (change them by saying so):
- **Both ways stay.** "Plan my week for me" becomes the main way in; the
  existing plan-from-your-list-and-pantry stays. Food already in the pantry
  is used first and left off the shopping list.
- **Free for everyone while the rule above holds.** It is the first thing a
  price would rest on once activation is proven, but no billing, paywall or
  price is built for it now.
- **Honest money.** Prices are US averages from public sources where they
  exist, marked as estimates where they do not; the total says "about" and
  names its basis. If the week cannot fit the budget the app says so
  (constraint 4).
- **Whole foods only** in the recipe library (constraint 1); macros computed
  from the food data, never guessed.
- **Not in the first version** (each needs an outside account or more work):
  real prices from your own store, sending the list to a store or delivery
  app, importing a recipe from a link or photo, cooking for a household.

Status 12 Dec: **live on macroforge.club** (main `d4ebbe0`). The Plan tab
opens with "Plan my week for me"; "Plan from what I have" is the old
generator, kept. First run offers "Build my first week" after the targets.
43 recipes, 64 foods, prices for all 64 (16 BLS November 2026 averages, 22
USDA ERS 2023 figures, 26 marked estimates). Checks and what was not checked
are in `WEEK-VERIFY.md`. Testers have not been told (`TESTER-NOTES.md`).

Smaller defaults the build chose, where nothing above settled it (change any
by saying so):
- A budget never costs the targets: the week stays near the day's calories
  and protein and the app shows the overage instead. Measured at 150 g
  protein a day: about $128–132 against $100, about $98–100 once "I already
  have the basics" is ticked.
- The first list includes cupboard basics (oil, butter, honey, peanut butter,
  spices: about $25–36 of a week) until the person ticks that they have them.
- A week starts today, not next Monday.
- "Plant-forward" means no meat or fish; eggs and dairy stay.
- Budget buttons: no budget (the default), $75, $100, $125, $150, or any amount.
- Every shopping list is now grouped by aisle, including rows added by hand,
  by a trainer or by an assistant (their category is unchanged).

---

## Elite and the trainer side — decided 7 Dec 2026

Ethan raised a personal-trainer side on 7 Dec 2026 and answered the plan
("MacroForge — trainer side plan") the same day:

- **Fix the sync-join bug first: yes.** Fixed 7 Dec (`joinMerge` in
  `src/lib/sync.ts`). A device joining a sync code merged against an empty
  base, so a fresh phone's blank defaults overwrote the account's targets,
  water goal and meal times on every device. It now keeps the account's
  settings and still unions every record.
- **Elite is a new top tier, built on top of the existing app.** Trainers get
  their own MacroForge account and are trainers on the platform. In his words,
  the goal is for an Elite member's trainer to *"log the workouts they do
  during the workout sessions, log what food they should be buying ... from
  the grocery store, and log the goals that they should be attempting to
  achieve."*
- **The coach changes with the tier.** *"The internal AI of MacroForge should
  adapt to what the personal trainer is putting in"* for an Elite member with
  a trainer. Everyone else keeps the coach as it is today. Elite's coach is
  more advanced and has a chat section where the member can talk to it.
- **Clients pay for Elite; trainer accounts are free.** Price not set
  ($49.99 a month proposed in the plan).
- **Parked, in his words "out of the scope":** listing trainers publicly on
  the platform.

**The rule above still holds for billing.** No checkout is built while
`first_log` is at zero. Elite is switched on by hand for testers, starting
with Ethan and his own trainer; building the features is allowed, charging
for them is not yet. The trainer test doubles as the most direct activation
experiment so far.

Build constraints, from the plan:

- Trainer-set targets and goals live in a new record-merged `assignments`
  store, never written into `settings` (settings merges as one object, so a
  trainer's change would be lost the day the member edits any setting).
- Trainers and AI agents reach a member only through a link the member
  approves, limited to what the member allows and removable from either
  side. The member's sync code is never shared with them.
- Every trainer change records who made it and when. Screens that say food
  data stays on the device must say otherwise for a member with a trainer.

**Built and live 7 Dec 2026 (main 98b4ed2).** Both parts of the plan's build
are in production; the record of how each rule was checked is
`ELITE-VERIFY.md`.

- **Trainer side.** Settings → "I'm a personal trainer" makes a free trainer
  account (public `TR-` code, private recovery key). Settings → Elite takes a
  one-time `EL-` code, then links a trainer by code; the member ticks what the
  trainer can see and change. The trainer can log workouts, add to the
  shopping list, and set targets, goals and notes. Each one shows who made it
  and when. Either side can remove the link. Elite lapsing pauses the
  trainer, and nothing is deleted.
- **Coach.** For an Elite member with a trainer, the Coach uses the trainer's
  newest targets ("Set by <name> · <date>") until the member changes a number
  themselves. Everyone else's Coach is unchanged (9 of 11 screens
  text-identical to before; the two differences are the new Settings rows).
- **Elite coach chat** on the Coach tab: `claude-opus-5`, 40 messages a day,
  history kept on the device, inverse pyramid and no medical advice in its
  instructions.
- **Server:** one new function, `api/elite.js` (12 in all). `api/sync.js` now
  keeps any store an older cached app leaves out of its push, so an old phone
  cannot erase trainer data.
- **Checked:** 224 tests, a 43-step three-device browser run, and a 31-step
  live test on macroforge.club with throwaway data, deleted afterwards. The
  live test included the code being refused twice, the trainer paused when
  Elite pauses, an old-app push keeping the trainer's targets, and one real
  coach reply.
- **Defaults the engineer chose, Ethan's to change:** both new Settings rows
  show to everyone; deleting the synced copy also ends Elite and every
  trainer link; trainer targets under 1,200 kcal are refused; the chat's
  privacy note names Anthropic; "Clear all data" (renamed "Clear this device"
  12 Dec, when it began leaving sync first so the synced copy survives) also
  removes a trainer account from the device; limits of 3 trainers per member, 200 clients per
  trainer, 60 trainer changes per client per day.
**Round 2, live 7 Dec 2026 (main cb7e69a), after Ethan said "Build the rest
out":**

- **Trainer edits.** A trainer can edit or remove a workout he logged, and
  remove a shopping item he added that the member hasn't ticked off.
- **Telling the member.** A "New from <trainer>" card on Today and Coach, and
  a phone notification to devices with notifications on: at most one per
  10 minutes, saying "Your trainer added …". The lock screen never shows a
  typed name, food, number or note.
- **AI assistants (Stage 3).** *(Moved 12 Dec 2026 to Settings → AI
  assistants and opened to every member; see the hosted-connector entry
  below.)* Settings → Elite → "Connect an AI assistant"
  makes an `AK-` key; the member ticks what it can see and change, and
  changes default to off. The MCP server in `mcp/` (merged from
  `feat/mcp-server`) now uses that key instead of the sync code. It works
  with Claude Desktop, Claude Code or Sterling. Its changes are labelled as
  the assistant, and removing it in the app cuts it off at once.
- **Admin screen.** Settings → "Elite admin", in developer mode only
  (`#admin=<ADMIN_TOKEN>`). It makes codes, lists them with status, pauses
  and resumes Elite, and lists and removes trainers.
- **Limits:** 500 reads per link a day; at most 60 shopping items per link a
  day; new trainer accounts are capped at 100 a day overall and 5 per address
  (IPv6 counted per /64).
- **Independent review of both rounds** found two real defects, both fixed
  before this deploy:
  - a trainer link could survive removal in a narrow race. Removed links now
    stay removed, and every action checks that the link is still on the
    member's list;
  - a removed trainer's records could block the next trainer from setting
    targets.
  - Four minor ones were fixed as well.
- **Checked:** 278 app tests and 82 connector tests, an 82-step three-device
  browser run, and two live runs on macroforge.club with throwaway data
  (19 steps for round 2, 31 for round 1 again), all deleted afterwards. The
  live round-2 run included the real MCP server reading production through
  a key, then being refused once the key was removed.
- **Not built:** billing (the rule above); a public trainer directory (out of
  scope, his words).
- **Not yet seen live:** a real phone notification (none of the test
  accounts had notifications on).

### AI assistants: the hosted connector — decided 12 Dec 2026

Ethan, 12 Dec 2026, on what connecting an assistant took (an `AK-` key, the
whole repo, Node 22.18+, and hand-editing Claude Desktop's JSON file):
*"That's not very practical. How in the world are my customers supposed to be
able to do this if they have to have this certain thing in order to connect
their agent?"*

**Decision: the hosted connector is the member route; the stdio server in
`mcp/` is the advanced route.** A member pastes `https://macroforge.club/mcp`
into Claude (Customize → Connectors → Add custom connector) or ChatGPT, a
MacroForge page opens ("Let Claude see and do:"), they tick what it may see
and change (all off to start) and approve. No key, no install, no file to
edit. **Live on macroforge.club since 13 Dec 2026** (main e697273). What was built,
every check and what was not checked: `CONNECTOR-VERIFY.md`.

**Who may connect — Ethan's decision, 12 Dec 2026: "Every member", not
"Elite only".** He chose it after being told that OpenAI bans upgrade pitches
inside ChatGPT and that Elite cannot be bought yet. AI assistants (the
connector and `AK-` keys alike) are open to every member with a synced copy,
free. Trainer links and the coach chat stay Elite. Every other limit stays:
3 assistants per member, 500 reads a day per assistant, 60 changes a day per
assistant (the same cap as a trainer link), changes stop once the synced copy
is 60% full. The rule is one setting, `ASSISTANTS_NEED_ELITE`: unset is
"every member"; `true` puts assistants back behind Elite without a rebuild
(and pausing Elite then pauses them). With it unset, a lapsed or paused Elite
no longer pauses a member's assistants; it pauses trainer links and the coach
chat only.

- **Where it lives in the app:** Settings → **AI assistants** (its own row,
  no longer under Elite). It leads with "Connect Claude or ChatGPT": the link,
  a Copy button and three steps for each. "Approve a connection" takes the
  short code a computer without MacroForge shows. The `AK-` key flow is under
  "Other assistants (advanced)".
- **Accounts:** none. A browser that already holds the member's sync code
  approves on the spot. Otherwise the page offers **Approve on my phone** (an
  8-character code entered in the app; the phone says roughly where the page
  was opened, and after Approve shows a six-digit number that must be typed
  on the page before anything connects, and the one address to type it on —
  security review, 13 Dec 2026) or
  **Sign in with your sync code**
  (typed on MacroForge's own page, sent in a POST body only, never in a URL,
  not saved, rate-limited).
- **Same credential model as a key:** approval mints an assistant link
  through the same code (`mintAgent`): same scopes, cap, limits and
  "<name> (AI assistant)" label. Removing it in the app, or deleting the
  synced copy, stops its tokens at once.
- **No new function:** `vercel.json` rewrites `/mcp`, `/oauth/*` and the
  `/.well-known/*` documents into `api/elite.js`. Still 12 of 12.
- **ChatGPT reach (OpenAI's help page, read 12 Dec 2026):** members can add a
  custom server themselves only on ChatGPT Business, Enterprise and Edu, on
  the web. Free, Plus and Pro members reach MacroForge only once it is listed
  in ChatGPT's plugin directory. Not submitted yet. The Terms of Use and
  Help pages OpenAI requires are live at /terms and /support since 13 Dec
  (main `6a843c9`, wording approved by Ethan as drafted, checked live); the
  package and the demo account's date refresh are on main; the demo
  account exists (made-up data only, its sync code in `.secrets.local` as
  `DEMO_SYNC_CODE`). Waiting on Ethan: how the video walkthrough OpenAI
  requires gets recorded (a free
  ChatGPT account can't add a custom server). Notes: `PLUGIN-SUBMISSION.md`.
- **"Plan my week" is part of the connector. Ethan, 12 Dec 2026: *"don't
  forget about whipp.app"*.** The week planner works from Claude and ChatGPT
  through the same connector: `macroforge_plan_week` and
  `macroforge_swap_meal` plan and swap and save nothing;
  `macroforge_save_week` does exactly what the Plan tab's Save does. All
  three need their own permission, "Plan your week" (off to start, like
  every permission), which says it uses the member's planner answers to plan
  and can replace planned meals and add the shopping list: since the
  security review of 13 Dec 2026, planning reads those answers only with it. It is the
  app's own planner, compiled for the server from `src/lib/week*.ts` by
  `npm run compile:week` (a test fails if the copy and the source differ).
  Foods the member never wants always apply; a saved week's items count
  toward the assistant's 60 shopping items a day. Live since 13 Dec 2026.
- **Security review, 13 Dec 2026 (three rounds, independent reviewer):** one
  high (pairing-code phishing), two medium (a phone approval replacing an
  existing link; the day's registration cap) and five low findings, all
  closed on `release/connector-privacy` at 21c1fbf, each replayed as an attack
  that works on 985c8b2 and fails on the release. Programs on the member's own
  computer (loopback-only redirect URIs, e.g. Claude Code) are exempt from the
  day's registration cap, at 20 an hour per address or /48. Error redirects
  from `/oauth/authorize` go only to the known callbacks or loopback, after a
  sign-in (stricter than first briefed; accepted by the engineering lead).
  Vercel replaced forged `x-vercel-ip-*` headers on its own geolocation
  example, and on macroforge.club after the deploy (13 Dec): a pairing code
  asked for with a forged city and country showed the real place, the same
  as the control asked for without them.
- **Accepted for now:** reconnecting the same app by phone adds a second
  assistant rather than replacing the first (the price of the M1 fix; the
  member removes the old one, and the cap of 3 holds).
- **Follow-up, not in this release:** assistant changes send a push notice
  only to devices with Elite on (`pushWant` in `App.jsx`); with assistants
  free for every member, the notice should follow the assistant rule.
- **Privacy policy:** the release changed 8 lines of `public/privacy.html`.
  Ethan, 13 Dec 2026: "yes to all 8, put it live". Live with the release.
- **Checked live on 13 Dec, after the deploy,** with the made-up demo
  account: register as ChatGPT, sign in with the sync code, approve, token
  exchange, all 15 tools listed, six reads and `macroforge_plan_week`
  answered, the refresh token rotated, and the token was refused once the
  assistant was removed.
- **Settled:** the demo account, deploy and application (Open question 13).

---

## Division of labour

**Cowork owns:** social strategy, content and calendars, channel selection,
campaign copy, community management, positioning, membership pricing strategy,
competitive response.

**Claude Code owns:** everything that requires a code change — landing page and
gate copy, funnel instrumentation, the app itself, email templates and sending
infrastructure, and eventually billing and entitlements.

**Ethan owns:** anything that spends money, anything that goes out to real
people (invariant: outward-facing sends are draft-first), and every item marked
"Ethan's call" above.

**The handoff in both directions is this file.** Marketing work that needs code
comes back to Claude Code; product decisions that change the story go to Cowork.

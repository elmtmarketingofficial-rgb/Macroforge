# MacroForge — marketing handoff

*Written Aug 6, 2026, at the point where the product is finished and promotion begins.
This is the self-contained brief: everything needed to run marketing without reading
the build history. Companion docs in this repo: `PROMO.md` (ready-to-post copy),
`RESEARCH.md` (competitor landscape, Aug 2026).*

---

## The product in one paragraph

MacroForge is a macro tracker and meal planner that starts at the grocery store instead of
the plate. You put in what you bought — or scan barcodes in the aisle — and it builds the
week's meals from that, aimed at your macro targets. At the store, scanning an item tells you
whether it's worth buying *for the week you're actually having* ("your week still needs 300g
protein — this covers three meals' worth"), not a generic health score. It's a local-first web
app: no accounts, no passwords, no server holding your data; devices link with a private sync
code. Free through the beta.

**USP, exact wording:** *Plan from your cart. Hit your macros.*

**The line that does the work in every channel:** every other macro app starts at the plate;
this one starts at the grocery store. Lead with that, never with a feature list.

---

## Where to reach it

| Thing | URL / location |
|---|---|
| App | https://macroforge.club |
| Signup / landing page | https://macroforge.club/join |
| Social preview card | auto-renders on any link (1200×630, branded) |
| Funnel + signups + feedback | inside the app: Settings → Developer (needs the admin token) |
| Admin unlock | open the app with `#admin=<ADMIN_TOKEN>` — token is in `macroforge-v2\.secrets.local` |

Never promote the old `macroforge-v2.vercel.app` URL. It still works for already-installed
apps, but every public link should be macroforge.club.

---

## What's live and honest to claim

Everything below is built, deployed, and verified in production:

- **Ingredients-first planning** — the week's meals are generated from the grocery list + pantry
- **Barcode scanner with verdicts** — judged against the user's remaining weekly macro gap
- **Whole-foods scoring** — ultra-processed items can't score well by having convenient macros
- **Recipe-aware planner** — real dishes in slots ("Overnight Oats", "Salmon Plate"), not "180g chicken"
- **Pantry tracking** — stock draws down as food is logged, so next week plans from what's left
- **Adaptive TDEE coach** — recalculates from actual logged intake and weigh-ins
- **Configurable meals per day** with per-meal times (not everyone eats three)
- **Push reminders** — meal times, missed-meal nudges, weekly shopping-day heads-up
- **Device sync via private code** — no account, no password, no email required
- **Water, fiber, added-sugar tracking**, meal-prep batch portions
- **Works offline, installs from the browser** on phone and desktop
- **Automated invite email** on signup, from info@macroforge.club (replies go to ethan@macroforge.club)

**Contact addresses:** `ethan@macroforge.club` is the real mailbox (Zoho — its own app,
deliberately separate from the ELMT Marketing Gmail so a beta tester is never mistaken for a
sales lead). `info@macroforge.club` is an alias landing in the same inbox; it's what the app
sends from and the only address safe to publish. Anything else on the domain bounces —
`support@`, `hello@` and friends have no mailbox, so never print them in a post, bio, or video.

## Open to anyone: how access works (changed 9 Nov 2026)

**The app is open.** Anyone who lands on macroforge.club gets the app straight away — no
email, no invite, no wait. Until 9 Nov it sat behind an invite gate; Ethan removed it after
naming the "download and access hassle" as the reason nobody used it. **The call to action
is now "open it", never "get an invite"**, and exclusivity is no longer an angle — don't use
it in copy.

Email is now an offer, not a wall. It's made in two places: a card on Today that appears
*after* someone logs their first food, and a permanent Settings row ("Updates & photo
scans"). Signing up gets beta updates and lifts AI photo scans from 3 a day to 30 — the key
in the email is what the daily allowance counts against. It is **not** a backup (sync codes
are) and copy must not imply it is.

The Afterload consent box sits under both, unticked, exactly as before.

Practical consequences for marketing:

- **Signups stop being the top-of-funnel number.** Opening the app no longer requires one,
  so `app_new` (counted on a first real tap, which also screens out crawlers) is now the
  arrival count, and signups are a measure of who wanted more.
- **Demos need nothing.** Send anyone the link.
- **The landing page leads with "Open MacroForge"**; the email form is under "Get updates".

## Measurement: what you can see

Analytics are built in and use no cookies. The funnel below (`api/track.js`) keeps counts, not
people. Vercel Web Analytics also runs, from the site's own domain, and since 12 Dec 2026 it is
handed each page's address without its query string or fragment (`utm_*` tags kept), so an
invite key or token in a link never reaches it. *Corrected 12 Dec 2026:* this said "no
third-party scripts", but until that day every page fetched its fonts from Google's servers,
which handed Google each visitor's address; the fonts are self-hosted now. What does leave the
device, and only when used: food search and barcodes go from the browser to Open Food Facts,
photo scans go through `/api/photo` to Anthropic, reminders and sync go to MacroForge's own
server. See `PRIVACY-FIXES.md`. Settings → Developer shows a 30-day
funnel: **saw the landing page → signed up → opened the app → logged food → generated a week**,
each step showing conversion from the step above, plus unique visitors, installs and first scans,
broken down by traffic source.

**Tag every campaign link** or the source shows as "direct". Append `?utm_source=NAME` —
e.g. `https://macroforge.club/join?utm_source=reddit`. First touch is what gets the credit, so
whoever brought someone in keeps it even if they return later by typing the address. Use one
clear name per channel (`reddit`, `instagram`, `tiktok`, `x`) and keep it consistent — the
dashboard groups by exactly that string.

### AI photo logging — live, but check it on the day

Live as of 9 Nov 2026: snap a plate and get a macro breakdown, or photograph an unlabelled
item in the store for a buy/skip verdict. It is arguably the strongest hook available.

**It has gone dark without warning twice**, because it shares an Anthropic balance with another
project and nothing alerts when that drains. So: before any post, script or caption leads with
it, confirm it works *that day* (a real `POST /api/photo` returning 200). Testers see a polite
"temporarily unavailable" when it is off — survivable for a tester, a broken promise for someone
who just clicked an ad for it.

Anyone can use it without signing up — 3 scans a day. Adding an email lifts that to 30.

---

## Voice and hard rules

These are non-negotiable and come from the product's design, not preference:

1. **The inverse food pyramid is settled.** Whole foods form the foundation; refined and
   ultra-processed sit at the narrow tip. Never question, hedge, or suggest flipping this
   framing in any copy.
2. **Honesty over hype.** The product tells users when their cart *can't* cover the week. Copy
   should match that tone — no "effortless", no "AI-powered nutrition revolution", no fake
   precision. The competitive research shows the whole category over-claims; not doing that
   is a differentiator.
3. **Ethan built this, personally.** Every channel expects a person who made a thing, not a
   brand doing marketing. Disclose that he built it, reply to comments, never argue with critics.
4. **No accounts / no data harvesting is a selling point.** Lead with it in privacy-conscious
   channels — it's true and rivals can't copy it without rebuilding.
5. **Email consent is narrow.** The signup fine print promises MacroForge updates only. The
   list must not be used for Afterload (Ethan's fitness ecom shop) or anything else without a
   separate, explicit opt-in. This is a legal/trust line, not a style preference.
6. **Ethan's personal diet is not the product's opinion** and shouldn't appear in content.

---

## Competitive position (details in RESEARCH.md)

- **MyFitnessPal** — $80–100/yr, ad-choked free tier, barcode paywalled, has fallen out of
  favor on Reddit. It also now **owns Cal AI**.
- **Cal AI** — the photo-logging breakout; Apple briefly pulled it in April 2026 over a
  deceptive paywall. Trust is its soft spot.
- **MacroFactor** — $72/yr, best-in-class adaptive TDEE, but **no photo logging, no meal
  planning, no free tier**.
- **Cronometer / Lose It** — $40–50/yr, photo logging paywalled or weak, plan nothing.
- **Eat This Much** — nearest neighbor: auto-plans to macro targets, but backwards — it
  invents a plan then tells you what to buy (reviewers cite oversized lists, repetition by week 3).
- **SuperCook / Mealime** — plan from your pantry, but completely macro-blind.

**The empty seat we occupy:** nobody combines grocery-first planning with macro tracking.
That's the story, and it's defensible in a way features aren't.

**Pricing narrative:** free through the beta; at launch, free core plus a one-time Pro unlock
(~$29–39) instead of a subscription. Against $12–20/month incumbents, "pay once" is a strong
angle — subscription fatigue is a recurring, documented complaint in the category.

---

## Channels already chosen and prepped

`PROMO.md` has finished copy for each. Summary of what's there and the traps:

- **Reddit** — r/mealprep is the best fit (full post drafted). r/EatCheapAndHealthy reframed
  around food waste, r/loseit around adherence, r/SideProject as a build story.
  **r/fitness bans app self-promo outright — do not post there.** Don't post the same text to
  multiple subs the same day; Reddit's spam filter catches it. A zero-history account posting
  a link reads as spam — comment elsewhere for a few days first.
- **Instagram / TikTok** — 25-second script, shot-by-shot, filmed in a real store. The scanner
  verdict is the hook, not an app tour.
- **X / Threads** — six-tweet thread; link goes in the LAST post (reach is throttled on links).

---

## What's missing and blocking good marketing

Honest list of gaps, roughly in priority order:

1. **Real screenshots.** Every piece of promo needs them and none exist yet. Needed from a real
   phone, not a mockup: the scanner verdict card, a generated week, and the Today screen with
   real numbers in it. This is the single highest-leverage thing to produce first.
2. **No demo video or GIF** for people who won't install anything to evaluate it.
4. **No App Store presence.** It's a web app; every competitor is in the stores. A Capacitor
   wrapper is on the roadmap but deliberately deferred.
5. **Photo logging is dark** until credits (see above).

---

## The split: what to bring back to Claude Code

Marketing strategy, content, scheduling, community management, and creative direction are
better handled elsewhere. But some marketing *needs* code changes, and those come back here:

- **Landing page and gate copy** — new headlines, social proof, restructured layout, A/B variants
- **New funnel steps or metrics** if a campaign needs something the dashboard doesn't show
- **The social preview card** — the image that renders when links are shared is generated in code
- **UTM handling** — if campaigns need per-channel attribution
- **Anything about how the product behaves** in response to what testers say
- **Separate consent checkbox** if the Afterload cross-promotion ever goes ahead
- **Turning on photo logging** once credits are added (no code change needed — it self-enables)

---

## Immediate next moves, in order

1. **Take the screenshots** (phone, real data) — blocks everything else.
2. **Add Anthropic credits**, then decide whether photo logging launches with round one or
   as a follow-up beat.
3. **Post to r/mealprep first** — best fit, copy is ready, single channel so the result is
   readable. Tag the link `?utm_source=reddit`.
4. Watch the funnel in Settings → Developer. Signups auto-receive their invite; the number that
   matters is not signups but how many reach **logged food** — that's the one that predicts
   whether anyone stays.

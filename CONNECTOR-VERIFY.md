# The hosted connector: what was built, what was checked, what was not

Branch `feat/hosted-connector`, from main at `4132789`, on 12 Dec 2026.
Everything below was built and checked before deploying, without contacting
macroforge.club. **Live on macroforge.club since 13 Dec 2026** (main
`e697273`); the checks run there after the deploy are in "Checked live" at
the end.

## What was built

- **One link for members:** `https://macroforge.club/mcp`.
  - It serves MCP over Streamable HTTP, statelessly.
  - It accepts a bearer token from the connector's own sign-in, or an `AK-`
    key.
  - Routes are rewritten by `vercel.json` into the existing `api/elite.js`,
    so there is no new function. The code is in `api/_connector.js`.
- **Sign-in (OAuth 2.1):**
  - protected-resource and authorization-server metadata;
  - dynamic client registration;
  - PKCE S256, exact redirect-URI match, `state` and `iss` passed back;
  - codes last 120 seconds and work once;
  - refresh tokens rotate, and a reused one ends the connection;
  - tokens and codes are stored only as hashes.
- **The approval page (`/connect`):**
  - "Let <assistant> see and do:", with nine permissions, none ticked;
  - before Approve, a sentence naming the health data that goes to which
    company;
  - three ways to approve: in a browser that already holds the member's
    MacroForge, on the phone with an 8-character code, or by typing the sync
    code (POST body only).
  - An unknown or look-alike app is shown by its real address, with a warning.
  - A phone code vouches for no one. The phone leads with "Approve only if
    you opened this connect page yourself, on your own computer, in the last
    few minutes", says roughly where the page was opened (Vercel's city and
    country for the page's address), and never offers the return address as
    reassurance.
  - A phone approval connects nothing by itself: the phone shows a six-digit
    number, and only the page it is typed on gets the way back (five tries,
    then the request ends). The assistant is made only then.
- **The app:**
  - Settings → AI assistants, open to every member.
  - "Connect Claude or ChatGPT" shows the link, a Copy button and three steps
    each.
  - "Approve a connection" takes a pairing code.
  - The `AK-` key flow is under "Other assistants (advanced)".
  - Connected assistants are listed with where they connect through.
  - Anything an assistant saved is marked with its name.
- **"Plan my week" through the connector:**
  - `macroforge_plan_week` and `macroforge_swap_meal` compute only;
    `macroforge_save_week` writes. All three need the permission "Plan your
    week", because planning reads the member's planner answers.
  - The server runs the app's own planner, compiled from `src/lib/week*.ts`
    into `src/lib/compiled/` (`npm run compile:week`).
  - The server code is in `api/_week.js`.
- **The Elite switch:** `ASSISTANTS_NEED_ELITE`. Unset, every member may
  connect assistants (Ethan, 12 Dec 2026); `true` restores Elite-only.
- **The tools:** they come only from `mcp/lib/tools.js`, with one copy of the
  maths (`src/lib/basics.js`, `src/lib/meals.js`, `src/lib/elite.js`). The
  stdio server in `mcp/` still works as the advanced route.

## Checks run, and their results

All of these ran on this laptop, one at a time: first on 12 Dec 2026, and
again on 13 Dec 2026 after the security review's fixes (the numbers below are
the 13 Dec run).

**Test suites**

| Check | Result |
|---|---|
| Root tests (`npx vitest run`) | **513 of 513 pass**, 25 files. Main: 316. |
| — of which `test/connector.test.ts` | 116 tests: sign-in, `/mcp`, rate limits, pairing, review fixes, week tools, and the 13 Dec security review and re-review (each fix with a control) |
| — of which `test/elite-redeem-race.test.ts` | 4 tests: an Elite answer arriving after the device was cleared writes nothing back, each with a control |
| — of which `test/week-compiled.test.ts` | 6 tests: no drift, a control that an edit is caught, the same exports, the same results on 7 input cases |
| mcp tests (`cd mcp && npx vitest run`) | **91 of 91 pass**, 7 files. Main: 82. |
| — of which `mcp/test/connector-e2e.test.js` | 9 steps with the reference MCP SDK client (see the list below) |
| `npx tsc --noEmit` | 10 errors, the same 10 as before the week work (main has 11). None new. |
| `npm run build` | passes; `dist/connect.html` loads its own `connect-*.js` (15.27 kB) |
| `node scripts/compile-week.mjs --check` | "src/lib/compiled/ matches the TypeScript." |
| Functions under `api/` | 12, the same list as main (Vercel Hobby's cap is 12) |

**The SDK end-to-end test.** The reference MCP SDK client:
1. registers;
2. is sent to the connect page;
3. gets a code back with `state` and `iss`;
4. exchanges it with PKCE;
5. lists only the ticked tools;
6. reads the same numbers the stdio route returns;
7. logs a workout, which is labelled;
8. plans, swaps and saves a week, then reads it back through
   `macroforge_meal_plan` and `macroforge_grocery_list`;
9. refreshes, and is refused once removed.

No key, token, code or sync code appeared in any log line or URL.

**The browser walk-through**

- `test/browser/connector-walkthrough.mjs`: **52 of 52**. On the same run:
  `elite-walkthrough.mjs` 84 of 84, `privacy-walkthrough.mjs` 41 of 41,
  `week-walkthrough.mjs` 44 of 44.
- It ran against Vite from this worktree (`127.0.0.1:5197`), with every
  outside request stubbed. Screenshots are in `connector-screens/`, which git
  ignores.
- What it covers:
  - Settings without Elite;
  - no "MCP" or "OAuth" in member-facing text;
  - Claude approved in the browser, with the disclosure shown and nothing
    ticked to start;
  - the nine permissions, including "Plan your week";
  - the typed sync code, which stays out of every URL;
  - Cancel;
  - ChatGPT approved on the phone with a code: the phone's warning, where the
    page was opened (from Vercel's headers, set by the test), the six-digit
    number and the one address to type it on; the page asks for it instead of
    moving on; a wrong number is refused with the tries left; the right one
    connects;
  - the connected list;
  - removal;
  - a look-alike app;
  - Cancel after the phone approved: nothing is connected and the number then
    does nothing; without Vercel's headers the phone says it couldn't tell
    where the page was opened;
  - the Elite-only setting.

**Mutation controls.** Each fix was broken on purpose; the tests failed; the
file was restored.

| Round | Controls caught |
|---|---|
| Second connector review | 6 of 6 |
| Week tools, first pass | 7 of 7 |
| Week review fixes | 12 of 12 |
| Week re-review fixes | 7 of 7 |
| Late-Cancel guard in the walk-through | 1 of 1 |
| Security review of the release branch (13 Dec) | 25 of 25 |
| Its follow-up review | 4 of 4 |
| The re-review of the follow-up (13 Dec) | 9 of 9 |
| Elite answer after "Clear this device", in the browser | 1 of 1 |

**Measured numbers**

- **Planner timings** (this laptop, not Vercel): one week build took 24 to
  427 ms across four answer sets; one swap took 1 to 5 ms.
- **Shopping list size:** a week's list on four default setups (3, 4, 6 and 12
  meals a day) was 49 to 55 rows.

## Independent reviews

Seven adversarial reviews were run by separate agents. Every confirmed finding
was fixed, except those listed under accepted residual risks.

1. **Connector, first review:**
   - Findings were fixed with tests.
   - The two not caught by the first tests (a per-request claim, the client
     budget) got tests that catch them.
2. **Connector, second review:** 8 findings, all fixed.
   - The phone path vouched for a brand.
   - The registration cap could be exhausted.
   - A stuck request after a store error.
   - A stale write in pairing.
   - Long-lived reuse markers.
   - ASCII and host look-alikes.
   - A badge matched any path on a site.
   - A Cancel race on the page.
3. **Week tools:** 2 high, 4 medium and 9 low findings, all fixed.
   - Saved planner answers were ignored, then overwritten.
   - Never-words were silently ignored.
   - A token without a digest was accepted.
   - Refused saves cost nothing.
   - Tokens grew with the square of the number of swaps.
   - Saves got around the shopping-item cap.
   - Smaller items: the default start, chip-incompatible never values, targets
     resolved as Elite, the plan window, the library leak, swap order, and a
     null food crash.
   - A further defect was found while fixing these: a non-Elite member's
     assistant-set targets were ignored by the app but reported as in force by
     the server. It is fixed by one rule, `actorsInForce` in `src/lib/elite.js`
     and `inForceIdsOf` on the server.
4. **Week re-review:** 2 confirmed and 3 low findings, fixed.
   - "berries" was read too narrowly.
   - A long or repeated member never-list could lose entries.
   - A plan note named saved days outside the seven being planned.
   - The item cap made a week's list hard to save; a new-weeks-per-day limit
     replaced it.
   - Smaller items: `basics` was read differently from the app, and impossible
     dates were accepted in a token.
5. **Security review of the release branch (13 Dec 2026):** 1 high, 2 medium
   and 5 low findings, fixed (the low one about Elite pausing assistants needed
   no code: ROADMAP records it). A throwaway script drove each attack against
   the handlers before and after; before, all five worked; after, none did.
   - Someone could open a connect page, get its pairing code, and talk a
     member into approving it on their phone: the page then got in. Now the
     phone shows roughly where the page was opened and a six-digit number that
     must be typed on the page; five wrong tries end the request.
   - A phone approval for an app already connected replaced that connection.
   - The day's registration cap could be filled from a few IPv6 /64s, which
     then refused real Claude and ChatGPT registrations.
   - Authorize errors were an open redirect to any registered address.
   - Two refreshes racing a replay left the winner's tokens alive.
   - Planning and swapping read planner answers without "Plan your week".
   - The connect page's own actions had no per-address limit, and the app's
     pages could be framed.
   - Privacy leftovers: a deleted member's Elite redemption still named them,
     trainer sign-up counted by an unsalted address hash, and an Elite answer
     arriving after "Clear this device" could switch sync back on.
6. **Follow-up review of those fixes:** no critical, high or medium findings;
   2 confirmed low ones, fixed.
   - Signing in once with an account of one's own made the authorize error
     redirect work again. Errors now go back only to Claude's or ChatGPT's
     exact callback or to loopback.
   - Deleting any sync code, even a made-up one, read every redeemed Elite
     record. Only a member with an Elite record now does.
   - Also taken: the phone names the one address to type the number on, and
     turning a request down drops the place too.
7. **Re-review of the follow-up (13 Dec 2026):** four small findings, fixed.
   - With the day's cap used up, a program on the member's own computer
     (Claude Code registers through DCR) was still refused. Registrations
     whose return addresses are all loopback are now exempt from the cap,
     with their own 20 an hour per address or /48.
   - A forged city header would have reached the phone as written. A city is
     now letters, marks, spaces and . ' - only, at most 40; anything else is
     dropped and the country is shown alone.
   - The confirmation try counter was deleted when a request ended, so a
     confirm already on its way counted from 1 again and said "tries left".
     It now expires with the request, and a wrong number on a request that
     has ended gets "expired".
   - A redeem arriving after the synced copy was deleted still wrote an Elite
     record and a redeemed record naming the member. The server now refuses
     a code with no synced copy (unless the app says it has just made the
     code, as a device without sync does), and undoes a redeem whose copy is
     deleted while it runs.

## Not checked

- **No real connection** from Claude or ChatGPT. Their clients were imitated:
  the SDK client in tests, and stubbed callback pages in the browser.
- **Production Vercel behaviour:**
  - that rewrites pass the query and body exactly as `test/vercel-emulator.js`
    assumes;
  - that the function bundles `src/lib/compiled/` and `src/lib/*.js`, which
    sit outside `api/`;
  - timings and memory on Vercel.
- **Real Upstash** under concurrent pushes. The compare-and-set was tested
  against the repo's Redis mock only.
- **No build gate** keeps the compiled planner in step with its TypeScript.
  The test fails on drift, but there is no CI and `npm run build` is only
  `vite build`. A planner change deployed without running the tests would
  leave the server on the old planner. (Saves would then be refused, not
  wrong, because the digest would differ.)
- **`https://claude.com/...` callbacks:** not recognised by exact URL. Claude's
  connector docs (claude.com/docs/connectors/building/authentication, read
  13 Dec 2026) say the hosted Claude apps use exactly
  `https://claude.ai/api/mcp/auth_callback`, which is recognised, and Claude
  Code a loopback redirect on any port, which since 21c1fbf is exempt from the
  day's cap. An older help article said the callback "may" move to claude.com;
  if it does, add it to `KNOWN_CALLBACKS`.
- **Vercel's place headers:** checked on macroforge.club after the deploy
  (13 Dec): Vercel replaces an `x-vercel-ip-city` or `x-vercel-ip-country`
  header a client sends itself (see "Checked live"). A city is now accepted only as a name
  (letters, marks, spaces and . ' -, at most 40), so a forged one cannot
  carry punctuation or digits; a short sentence of plain words still could.
- **ChatGPT's own screens:** they say "MCP" in places. Member-facing text here
  paraphrases them.
- **Push notices:** an assistant's change notifies only devices with Elite on
  (`App.jsx`, `pushWant`). Members without Elite don't get those notices. This
  was not changed.

## Accepted residual risks

- **Registration cap:** it can still be filled from about 42 addresses or
  IPv6 /48s (20 an hour each). The effect is that apps other than Claude,
  ChatGPT and programs on the member's own computer cannot register until
  00:00 UTC; registrations to exactly Claude's or ChatGPT's callback, or only
  to loopback addresses, are never refused by it. Those are bounded only per
  address (120 and 20 an hour per address or /48), so how much an attacker
  with many addresses can store in a day is bounded by their addresses, not by
  a global number. Each unused registration expires after a day.
- **Per-address limits:** platforms that share outgoing addresses share these
  limits.
- **Pairing codes:** a member can still be talked into approving a page
  someone else opened. That approval connects nothing unless the member also
  hands over the six-digit number the phone then shows, which the phone tells
  them never to read out or send. The place shown is Vercel's estimate from an
  address, so a VPN can make a faraway page look local. A look-alike page on
  another address can pass a member's typing through to MacroForge; the phone
  names the one address the number belongs on.
- **Authorize errors for other apps:** an app whose return address is not
  Claude's or ChatGPT's callback or loopback gets errors on MacroForge's own
  page rather than back at its address.
- **Pre-existing:** `GET /api/sync?code=` puts the sync code in a URL. This
  existed before this branch.
- **Unused registrations:** they expire after a day, so a setup abandoned for
  longer has to be added again.
- **Swap tokens:** a token may name any dish the planner itself can place in a
  meal (right kind, within the never-list and kitchen, not twice a day). So a
  hand-made token can repeat a dish across days, as the swap tool's own
  "prefer" search can.
- **Meal slots:** a week always uses the member's own meal slots, so without
  "Your meal plan" an assistant still learns how many meals a day they have and
  of which kinds (never their names).
- **Saving:** a saved week replaces every planned meal on its seven days,
  including a trainer's, as the app's own Save does. The permission says so,
  and the plan's notes say how many will be replaced.

## Checked live, 13 Dec 2026, after the deploy (main `e697273`)

Each from this computer against macroforge.club, with the made-up demo
account or a made-up sync code, and cleaned up afterwards.

- **Discovery and refusals:** both metadata documents answer as built; `/mcp`
  without a token answers 401 with its `WWW-Authenticate` resource-metadata
  header, and a made-up `AK-` key is refused (401).
- **Place shown on the phone:** a pairing code asked for with a forged
  `x-vercel-ip-city` and `x-vercel-ip-country` showed the real place, the same
  as the control asked for without them. Both requests were then denied.
- **Full flow, as ChatGPT:** register with ChatGPT's callback (201);
  authorize; the page named the app "ChatGPT" from OpenAI; sign in with the
  demo sync code; approve (redirect to ChatGPT's callback with code, state and
  `iss`); token exchange (1 hour); `initialize`; 15 tools listed; six reads and
  `macroforge_plan_week` answered; the refresh token rotated; after the
  assistant was removed in the app, its token was refused (401).
- **Admin token:** rotated before the deploy; the new one is accepted, the
  old one and none are refused (401).
- **Real phone, inside Claude (13 Dec, Ethan's screen recording, iPhone):**
  added the connector in the Claude app, chose Approve on my phone, entered
  the code in MacroForge, ticked, approved, typed the six-digit number, and
  Claude read his targets back. It worked end to end. It also showed a
  defect: his phone app is an older install on macroforge-v2.vercel.app, and
  the phone said to type the number only on `macroforge-v2.vercel.app/connect`
  while the real page was on macroforge.club. Fixed in `7b9c1e8`: the server
  returns `connectAt` (its own origin) and the app shows that. Checked live
  after the deploy with the demo account: the phone is told
  `macroforge.club/connect` from both addresses; both requests turned down,
  nothing connected.
- **Not checked live:** anything inside chatgpt.com (a free account cannot
  add a custom server).

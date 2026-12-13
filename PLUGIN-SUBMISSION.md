# MacroForge in ChatGPT's plugin directory: application notes

**Status, 13 Dec 2026: not submitted.** The connector and the privacy policy
are live on macroforge.club (main `e697273`). The demo account exists. The
Terms of Use and Help pages OpenAI requires are live at /terms and /support
since 13 Dec (main `6a843c9`; Ethan approved the wording as drafted: "yes, put
them live"; checked live after the deploy). The package (`chatgpt-plugin/`,
packed by `scripts/pack-chatgpt-plugin.mjs`) and `scripts/refresh-demo-dates.mjs`
are on main too. Waiting on Ethan: how the required video walkthrough is
recorded, and the domain challenge token from OpenAI's form. He presses the
final Submit (ROADMAP, Open question 13).

Why the directory matters: on OpenAI's help page (read 12 Dec 2026), members
can add a custom server themselves only on ChatGPT Business, Enterprise and Edu,
on the web. Free, Plus and Pro members reach MacroForge in ChatGPT only through
the directory.

## Connection

| What | Value |
|---|---|
| Server URL | `https://macroforge.club/mcp` (Streamable HTTP, stateless, no session id) |
| Protected-resource metadata | `https://macroforge.club/.well-known/oauth-protected-resource` (also at `…/oauth-protected-resource/mcp`) |
| Authorization-server metadata | `https://macroforge.club/.well-known/oauth-authorization-server` |
| Authorization endpoint | `https://macroforge.club/oauth/authorize` |
| Token endpoint | `https://macroforge.club/oauth/token` |
| Registration endpoint (dynamic client registration) | `https://macroforge.club/oauth/register` |
| Domain challenge | `https://macroforge.club/.well-known/openai-apps-challenge` |

- **OAuth:** authorization code with PKCE (S256 only), public clients
  (`token_endpoint_auth_method: none`), `iss` on every response. The redirect
  URI must match a registered one exactly. Only `https` is accepted, apart from
  loopback addresses for programs on the member's own computer.
- **ChatGPT's callback** `https://chatgpt.com/connector_platform_oauth_redirect`
  and Claude's `https://claude.ai/api/mcp/auth_callback` are recognised by their
  exact URL. The approval page then names the app and its company. Any other
  address is shown by its host, with a warning if it uses a well-known name.
- **Lifetimes:**
  - Authorization codes last 120 seconds and work once.
  - Access tokens last 1 hour.
  - Refresh tokens last 60 days and rotate on every use. A reused one ends the
    connection.
- **Domain challenge:** the route answers with the `OPENAI_APPS_CHALLENGE`
  environment variable as `text/plain`, or 404 when it is unset. To verify the
  domain, set that variable in Vercel to the value OpenAI gives. No code change
  is needed.
- **Stable URLs:** all of the above are fixed paths on `macroforge.club`,
  rewritten by `vercel.json` into one existing function.

## How a reviewer signs in (demo account)

MacroForge has no accounts. A member's data is tied to their **sync code**.

**Made 13 Dec 2026** by the engineering lead (settled in ROADMAP, Open
question 13): a MacroForge made in a fresh browser on production, holding
made-up data only: 16 days of food logs (62 entries) against targets of
180 g protein, 210 g carbs and 65 g fat, 21 weigh-ins drifting down from about
188 lb, 3 workouts (upper, lower, upper), 4 pantry items and 3 shopping-list
items. Its sync code is in `.secrets.local` as `DEMO_SYNC_CODE`, never in the
repo or a chat. Ethan enters it as the reviewer credential in OpenAI's
dashboard (Review details), not in the ZIP, which must hold no credentials.
Run `node scripts/refresh-demo-dates.mjs --write` the day it is submitted, so
the last logged day is that day.

**Reviewer steps:**
1. Add the connector in ChatGPT.
2. When the MacroForge page opens, choose **Sign in with your sync code** and
   type the code.
3. Tick permissions, then press **Approve**.

The code is sent only in a POST body, never in a URL. It is not saved by the
page and is rate-limited per address. After the review, delete that demo copy
(Settings → Device sync → Delete synced copy), which also ends every connection
made with it.

## Tools and what they declare

| Tool | Listed only with | readOnlyHint | destructiveHint | openWorldHint |
|---|---|---|---|---|
| `macroforge_status` | — | true | false | false |
| `macroforge_targets` | — | true | false | false |
| `macroforge_daily_intake` | — | true | false | false |
| `macroforge_weight_and_tdee` | — | true | false | false |
| `macroforge_training_log` | — | true | false | false |
| `macroforge_adherence` | — | true | false | false |
| `macroforge_meal_plan` | — | true | false | false |
| `macroforge_grocery_list` | — | true | false | false |
| `macroforge_plan_week` | Plan your week | true | false | false |
| `macroforge_swap_meal` | Plan your week | true | false | false |
| `macroforge_log_workout` | Log workouts | false | false | false |
| `macroforge_add_to_shopping_list` | Add to your shopping list | false | false | false |
| `macroforge_set_targets` | Set targets and goals, and leave notes | false | **true** | false |
| `macroforge_add_goal_or_note` | Set targets and goals, and leave notes | false | false | false |
| `macroforge_save_week` | Plan your week | false | **true** | false |

- **Reads:** always listed. A read whose permission was not ticked returns
  "not shared" and no data.
- **Planning and swapping a week:** listed only when "Plan your week" is
  ticked, because they read the member's planner answers (foods they never
  eat, budget, priorities, kitchen). Compute only; nothing is saved.
- **Writes:** listed only when their permission is ticked.
- **Destructive tools:** `set_targets` replaces the targets in force, and
  `save_week` replaces the planned meals on its seven days.

Nothing reaches outside MacroForge (`openWorldHint` false on every tool).

## What the member sees before approving

- **Who is asking:** "Let ChatGPT see and do:", the company (OpenAI) and the
  address it returns to.
- **Permissions:** nine, all unticked to start.
- **Before Approve:** a sentence names the kinds of health data that will go to
  OpenAI and says access can be removed any time in Settings → AI assistants.
- **No upsell:** no price, plan name, upgrade or checkout appears in ChatGPT or
  on the page. With the Elite-only setting on (`ASSISTANTS_NEED_ELITE=true`),
  a member not on the plan is told only that it isn't part of their MacroForge
  plan. Unset (the default, Ethan's decision of 12 Dec 2026), every member can
  connect, free.

## Positive test cases

Use the demo account. Tick the permissions named in each case.

1. **Status.** Permissions: daily food totals and targets, and weigh-ins.
   - Prompt: "What can you see in my MacroForge?"
   - Expect: `macroforge_status` lists those two as shared and the rest as not
     shared.
2. **Targets and intake.** Permission: daily food totals and targets.
   - Prompt: "How am I doing against my targets today?"
   - Expect: `macroforge_targets` and `macroforge_daily_intake`, with protein,
     carbs, fat and calories against target.
3. **Weight trend.** Permissions: weigh-ins, and daily food totals and targets.
   - Prompt: "What's my weight trend?"
   - Expect: `macroforge_weight_and_tdee`, with weigh-ins and the smoothed
     trend. With fewer than 14 logged days, it says the adaptive TDEE isn't
     available yet and gives the counts.
4. **Log a workout.** Permission: Log workouts.
   - Prompt: "Log a workout: rows, 3 sets of 10 at 95 lb."
   - Expect: `macroforge_log_workout`. The workout appears on the app's Train
     tab, marked "ChatGPT (AI assistant)".
5. **Add to the shopping list.** Permission: Add to your shopping list.
   - Prompt: "Add eggs and spinach to my shopping list."
   - Expect: `macroforge_add_to_shopping_list`. Both items appear in the app,
     marked with the assistant's name.
6. **Plan my week.** Permissions: daily food totals and targets; shopping list
   and pantry; Plan your week.
   - Prompt: "Plan my meals for this week on about $100, high protein, no
     peanuts."
   - Expect from `macroforge_plan_week`:
     - seven days of meals, each day's macros against the member's targets;
     - one shopping list grouped by aisle, with an "About $X" total and what
       the prices are based on;
     - a plain line if the week is over $100;
     - a note that "peanuts" was read as the Peanuts food group;
     - food already in the pantry left off the list;
     - nothing saved.
7. **Swap a meal.** Continuing from case 6.
   - Prompt: "Swap Wednesday's dinner for something with salmon."
   - Expect: `macroforge_swap_meal` returns the whole week with only that
     dinner changed, and an updated list and total. Nothing is saved.
8. **Save the week.** Continuing from case 7, with the same permissions.
   - Prompt: "Save that week."
   - Expect:
     - `macroforge_save_week` (marked destructive) says how many meals were
       planned and replaced, and how many shopping items were added;
     - in the app, the Plan tab shows the week and the shopping list shows its
       items, each marked "ChatGPT (AI assistant)";
     - `macroforge_meal_plan` (with "Your meal plan" ticked) and
       `macroforge_grocery_list` read the same meals and items back.
9. **Removal.** In the app, go to Settings → AI assistants → Remove.
   - Expect: ChatGPT's next call is refused and it asks to connect again.

## Negative test cases worth showing

- **A permission not ticked:** asking for weigh-ins without "Your weigh-ins"
  returns "not shared", with no numbers.
- **"Plan your week" not ticked:** none of `macroforge_plan_week`,
  `macroforge_swap_meal` and `macroforge_save_week` is listed. Even called
  directly, each is refused, and the member's planner answers stay unread.
- **An unknown food:** `never: ["cilantro"]` is refused with the list of foods
  and food groups the recipes know. It is never silently ignored.
- **Data changed since planning:** saving a week after the member changes their
  targets is refused, with "plan it again".

## Not covered here

- **Policy pages:** the privacy policy is live at
  `https://macroforge.club/privacy`. OpenAI's MCP review also requires a
  terms page and a support page: live since 13 Dec at
  `https://macroforge.club/terms` and `https://macroforge.club/support`
  (wording approved by Ethan as drafted). Their sources are
  `scripts/pages/*.body.html`; rebuild with `node scripts/pages/build-pages.mjs`,
  and any wording change goes back to Ethan before it ships.
- **The directory's own rules:** re-read 13 Dec 2026 (the submission and
  plugin-guidelines pages on developers.openai.com). The package follows them:
  5 positive and 3 negative test cases, no credentials in the ZIP, all four
  policy URLs, display name and short description of 30 characters or fewer.
  A video walkthrough URL is also required and is entered at submission.
- **Tested against ChatGPT's own flow, but not inside ChatGPT:** on 13 Dec,
  after the deploy, a script did what ChatGPT does (register with ChatGPT's
  callback, sign in with the demo code, approve, exchange the code, list and
  call the tools, refresh) and every step passed. Nothing has yet been run
  from chatgpt.com itself: a free ChatGPT account can't add a custom server.

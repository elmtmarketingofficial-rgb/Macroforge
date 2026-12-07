# Elite: verification record

Branch `elite`, built 7 Dec 2026 against the decisions in `ROADMAP.md`
("Elite and the trainer side — decided 7 Dec 2026"). Nothing here is deployed.
Billing is not built: there is no checkout, no Stripe and no price anywhere in
the app.

Commits on top of `main` (67debe1):

| Commit | What |
|---|---|
| b607653 | Server: Elite status, trainer accounts, member-approved links, trainer writes, coach chat, sync carry-over, tests |
| 702ea97 | Screens: Settings → Elite, Settings → I'm a personal trainer, trainer client screen, Coach card and chat, labels |
| 4f1eb2b | Fixes from the independent adversarial review, each with a test |
| (this commit) | This file, the browser checks in `test/browser/`, `.gitignore` for screenshots |

---

## What was built

**Stage 1 (items 1–7, 9, 10, with screens)**

- **Elite status.** It lives on the server per member, at `mf:elite:<h>`, where `h` is the same hash of the sync code that `api/sync.js` stores data under.
  - An admin mints one-time Elite codes (`EL-XXXX-XXXX-XXXX`, 60 random bits). The server stores only their hashes.
  - The member redeems a code in Settings → Elite. A device without sync gets a sync code, but only after the Elite code has worked, so a mistyped code never switches sync on.
  - Elite is checked on lookup, on link, on every trainer read and write, and on every chat message.
  - When Elite lapses, trainer access and the chat pause. Nothing is deleted.
- **Trainer accounts.** No password.
  - The public code `TR-XXXX-XXXX` grants nothing by itself.
  - The private key `TK-` is 140 random bits. The server stores only its SHA-256 hash.
  - The key is shown once when the account is made, can be shown again on the trainer's own device, and recovers the account on a second device.
  - A trainer uses MacroForge normally as a member too; the trainer screen is separate.
- **Linking.** Only the member starts a link.
  - They enter the trainer's code and see his name and six permissions, each marked "See" or "Change". They choose which to give, preview the exact sentence about what he will see, then approve.
  - The trainer holds an opaque client id and never gets the sync code or its hash; the browser test checks every response he receives.
  - Either side can unlink. A trainer can delete his account, which ends all his links; members keep everything he added.
  - The member's "Delete synced copy" ends every link. An admin can remove any trainer.
  - Limits: up to 3 trainers per member and 200 clients per trainer.
- **Trainer writes.** They go into the member's synced copy on the server, under the same compare-and-set as sync, and bump the rev, so every device picks them up through ordinary sync.
  - Workouts carry `loggedBy: {trainerId, name, at}` and show "Logged by <name> · <date>" on the Train tab.
  - Shopping items carry `source: 'trainer'` and `loggedBy`, and show the trainer's name on the Plan tab's list.
  - Targets, goals and notes go into a new synced store, `assignments`, as `{id, kind, data, by:{trainerId,name}, at}`. They are never written into `settings`.
  - A trainer removes only his own assignments. The record stays, marked `removed: {trainerId, name, at}`, so the change is recorded; it is never shown or used again.
- **Backward compatibility.**
  - When a push's base equals the stored rev, `api/sync.js` POST carries over any top-level key the stored copy has and the push lacks (`carryOver` in `api/_sync-core.js`). An old cached app cannot wipe `assignments`.
  - An updated app whose saved snapshot predates `assignments` pulls the whole copy once before pushing (`planPull` / `shouldMerge` in `src/lib/sync.ts`).
- **Trainer reads.** A scoped summary, never the raw copy (`summarizeMember` in `src/lib/elite.js`), covering:
  - today's intake against the targets in force
  - 14 days of daily totals, with days logged, protein-hit days and average kcal
  - 30 days of weigh-ins with the smoothed trend
  - 14 days of workouts
  - only the assignments he set himself

  Food names are never included, only daily totals. A trainer is never shown another trainer's name.
- **Coach adaptation.** Applies only to an Elite member with a linked trainer.
  - The trainer's newest targets drive the Today, Plan and Coach tabs, labelled "Set by <name> · <date>".
  - If the member edits any target, their own numbers win as the newest, and "Use <name>'s" switches back. A phone whose clock is behind the server's still stamps the member's edit as newest.
  - The trainer's goals and notes show on the Coach tab, and the member can dismiss them.
  - Trainer targets must be at least 1,200 kcal a day, the same floor MacroForge's own coach uses (`suggestMacros` in `src/lib/engine.ts`).
- **One function.** Every new route is in `api/elite.js`, which routes by `action` to `api/_elite-core.js`. The only other server change is in `api/sync.js`. The project now has 12 functions; it had 11.
- **Privacy copy.** For a member with a linked trainer, every on-screen claim that data stays on the device is replaced by one sentence per trainer saying exactly what he can see and change, ending with the fact that food names are not shared (`describeAccess`). That covers onboarding steps 1 and 4, the email prompt in both its places, Settings, the sync screen (which adds "Your trainer never gets this code") and the Coach card.

**Stage 2 (item 8): the Elite coach chat**

- **Where.** On the Coach tab, for Elite members only.
- **Context.** The server builds it from the member's own synced copy (`buildMemberContext`): targets and whose they are, 7 days of food totals, 28 days of weigh-ins, 14 days of workouts, and the trainer's goals and notes.
- **System prompt.** `COACH_SYSTEM` coaches inside the inverse pyramid of `src/lib/pyramid.ts` and never questions it. It also:
  - puts the trainer's targets first
  - gives no medical advice
  - uses only real numbers
  - says what outranks what: its own rules over anything quoted, and safety over the trainer

  Everything a person typed (names, notes, goals, workout titles) goes to the model as a JSON string with invisible characters removed.
- **Model call.** `@anthropic-ai/sdk` (already a dependency; `api/photo.js` uses it), model `claude-opus-5`, `thinking: {type:'adaptive'}`, `output_config: {effort:'low'}`.
  - The stable prompt is the first system block, with `cache_control: {type:'ephemeral'}`. It is 4,068 characters (measured). At roughly four characters a token that is about 1,000 tokens, comfortably above the 512-token minimum Anthropic's prompt-caching page gives for `claude-opus-5`. It was not counted with the tokenizer.
  - The member's context goes in a second block after the cache breakpoint.
- **Daily cap.** 40 messages per member per day, counted with an atomic `INCR` at `mf:chatq:<h>:<day>`, with a plain message when reached.
  - A message is not counted if it fails before the model runs or the model call errors.
  - It is counted if the model ran but gave an empty or refused answer; refunding those would make them free retries.
  - Errors are reported plainly: offline (bad key or billing), busy (429), overloaded (529), or couldn't answer.
- **History.** Kept on the device (`mf2_chat`), last 100 messages; the last 12 are sent. "Clear all data" and the chat's own "clear" remove it.
- **Privacy note.** The chat says that each message goes, with a summary of the member's data, to MacroForge's server and Anthropic's AI, and that the conversation is kept on the device.

**Stage 3: not built.** See the note at the end.

---

## How each requirement was tested

All server logic runs against an in-memory Redis (`test/redis-mock.ts`). It speaks the same call shape and result types as the Upstash REST helper. Its `EVAL` recognises only the sync compare-and-set script and runs a line-for-line copy of it; any other script throws. Every gate test shows the refusal and the acceptance side by side.

| Requirement | Proof |
|---|---|
| Compare-and-set | `elite-server`: a device push between the trainer's read and write makes him re-read and redo it; a stale member push gets 409, then `threeWayMerge` keeps the trainer's record |
| Elite gate on link and lookup | `elite-server` "Elite gate on linking": refuses a non-Elite member, accepts an Elite one |
| Elite gate on every trainer action | "refuses every action while Elite has lapsed, without deleting anything, and accepts them again once restored" |
| Elite gate on chat | "refuses a non-Elite member and answers an Elite one" |
| One-time codes | redeem once; two members racing for one code, exactly one wins; dated codes lapse; 10 tries a day |
| Admin token | missing, wrong, or `ADMIN_TOKEN` unset → 401; correct → 200 (constant-time compare) |
| Trainer key hash only | the stored keys and values never contain the key; the browser test re-checks this |
| Sync code never reaches the trainer | `elite-server` scans every trainer response; the browser test scans all 16 responses his device received, alongside a check that the scan does see his own code |
| Scope limits | the summary carries only the approved sections; each write is refused without its scope and accepted with it; a trainer removes only what he set |
| Link, unlink, delete | member unlink, trainer unlink, trainer delete (members keep his records), sync DELETE ends links and Elite, admin remove, concurrent links make one link and never pass 3 |
| Carry-over (old client) | an old client's push without `assignments` keeps them; control: a push that includes the key, even empty, is taken as sent; a stale old-client push still gets 409 |
| Old phone and updated phone | `sync-upgrade`: drives the real handler with the pre-Elite device logic and the new one. Control: without the full pull, the assignment is erased |
| Trainer records survive a concurrent member edit | the CAS and merge tests above |
| Chat cap | 40 a day then 429, resets the next day; failures before or at the model are refunded; empty or refused answers are counted |
| Prompt caching shape | `system[0]` is the stable prompt with `cache_control`; `system[1]` holds the member's numbers with none |
| Prompt injection | a note that tries to close its quotes arrives as one escaped JSON string; tag-block, joiner, soft-hyphen and variation-selector characters never reach the model |
| Non-Elite unchanged | `resolveTargets` returns the member's own goals object untouched; browser comparison against `main` below |
| Shared maths | `elite-shared` pins `num`, `calsFrom`, `entryMacros`, `weightTrend` and `dayScore` to `engine.ts`'s output; the grocery categories equal the pyramid's |

### Commands and results (run on 7 Dec 2026 in the branch's worktree)

| Command | Result |
|---|---|
| `npx vitest run` | **224 passed, 11 files.** 137 existing tests plus 87 new: `test/elite-server.test.ts` 54, `test/elite-shared.test.ts` 28, `test/sync-upgrade.test.ts` 5. |
| `npx tsc --noEmit -p .` | **11 errors, all pre-existing:** `starter.test.ts` 6, `engine.test.ts` 1, `off.test.ts` 1, `planner.test.ts` 1, `reminders.ts` 1, `main.tsx` 1. `main` has 12; the one fixed was in `src/lib/importer.ts`, whose type now lists `pantry`, `water` and `assignments`. None are new. |
| `npm run build` | **Passes.** Sizes as Vite reports them. `Elite-*.js` is its own lazy chunk at 39.12 kB (10.75 kB gzip); it is downloaded only by someone who opens Elite, the trainer screen, or has a trainer. The main chunk is 358.55 kB (105.18 kB gzip); I did not measure `main`'s for comparison. PWA precache: 17 entries. |
| Control: the new tests against the code before the review fixes (702ea97) | **22 fail:** every review-fix test plus the three assertions changed on purpose. So the tests detect the bugs they guard against. |

### In a browser

Both scripts drive real Chromium (Playwright) against the Vite dev server. `/api/elite` and `/api/sync` are answered in-process by the real server code over the in-memory Redis; the only fake is the model reply, so no Anthropic call is made. Playwright is not a MacroForge dependency, so point `PLAYWRIGHT_DIR` at any folder that has it installed.

```
npx vite --port 5199 --strictPort --host 127.0.0.1        # terminal 1
PLAYWRIGHT_DIR=<folder with node_modules/playwright> \
  node test/browser/elite-walkthrough.mjs http://127.0.0.1:5199/
```

**Result: 43 passed, 0 failed.** The run uses three devices (member, trainer, the member's second device):

1. The trainer creates an account.
2. The member onboards, logs a food and a weigh-in, and sees today's Coach without Elite (the control).
3. A wrong Elite code is refused, and sync stays off.
4. The member redeems a real code, which turns on Elite and sync.
5. The member finds the trainer, sees exactly what he will get, and approves.
6. The trainer reads the summary (no food names) and logs a workout, sets targets, a goal and a note, and adds a shopping item.
7. The member's Coach, Today, Train and Plan tabs show it all, labelled.
8. The member's second device joins the sync code and shows the trainer's targets, the chat and the privacy line without ever opening Elite.
9. The chat answers, counts down, and stops at the cap with the question kept in the box.
10. The member overrides the targets and switches back.
11. Elite is paused: the trainer sees only the pause, the member's Coach returns to their own targets, and nothing is deleted.
12. The member unlinks, the trainer deletes his account, and the member keeps everything.

The only browser console errors are the deliberate 404 (wrong code), 429 (cap) and 403 (paused) responses.

Screenshots (24) are written to `elite-screens/`, which is gitignored. They include:
- `01-settings-rows`
- `06-link-approve`
- `09-trainer-client-summary`
- `12-trainer-summary-after-writes`
- `13-member-coach-trainer-targets`
- `13b-second-device-coach`
- `14-member-train-logged-by`
- `15-member-plan-shopping`
- `17-member-chat-cap`
- `18-member-override`
- `19-member-settings-access-line`
- `20-trainer-paused`
- `21-member-paused-coach`

**What a member without Elite sees, compared with `main`.** I put `main`'s front end in a throwaway folder (`git archive 67debe1 src index.html vite.config.ts tailwind.config.cjs postcss.config.cjs public`) and served it beside the branch. The same flow ran on both with `test/browser/non-elite-capture.mjs`, compared with `test/browser/non-elite-diff.mjs`. The flow was onboarding, a food, a weigh-in, a target edit, Settings, then turning on sync.

- **9 of 11 views are identical**, text line for line: onboarding steps 1 and 4, Today, Plan, Train, Coach, Coach after a target edit, sync off, and Today after sync.
- **The two differences:**
  - Settings has the two new rows, "Elite" and "I'm a personal trainer".
  - The sync screen shows a different clock time.
- **No `/api/elite` call** is made for a member without Elite. The `/api/sync` calls match `main` up to a timing-dependent extra pull, which `main` also makes on some runs.
- **The synced copy** gains an empty `assignments` list. `settings` gains `goalsAt`, the time of the member's own last target edit.

---

## Independent adversarial review

A separate reviewer, who did not write the code, was given the spec and the diff, but not my conclusions. It ran the suite and wrote throwaway probe scripts.

**It found no critical or high bugs.** It confirmed as sound:
- access control on every trainer action, and the dispatcher (no `__proto__` or `constructor` route)
- handling of the sync code, the trainer key and the admin token
- carry-over and the compare-and-set
- the upgrade path, the merge, and chat isolation, including the cap
- the pyramid wording
- Redis mock fidelity for the commands used
- the model call parameters

Every confirmed finding was fixed in 4f1eb2b with a test. Those tests fail on the code before the fix.

| # | Finding (severity as reported) | Fix |
|---|---|---|
| 1 | Medium: a trainer could fill the member's synced copy until the member's own sync was refused | Trainer writes stop at 60% of the copy, and at 60 changes a day per client |
| 2 | Medium: a member's second device never learned about Elite, so it kept saying data stays on the device | A device holding trainer-made data asks for status; an open app asks again on returning to the foreground (at most every 10 minutes) |
| 3 | Medium: trainer text reached the model raw (quote breakout, invisible characters) | JSON-quoted strings, every Unicode format character removed, and an explicit rule on what outranks what |
| 4 | Medium (safety): no floor on trainer targets, and the prompt said never to question them | 1,200 kcal floor; the prompt now puts safety above the trainer and says to flag numbers that look off |
| 5 | Low–medium: a second trainer saw the first trainer's targets labelled as his own, with the first trainer's name | "another trainer's targets"; the name is never sent |
| 6 | Low–medium: Clear all data kept the trainer key | Cleared, along with cached Elite status |
| 7 | Low: two trainers' permissions were merged into one sentence | One sentence per trainer |
| 8 | Low: two link taps at once made two links and could pass the limits | Pair key claimed with `SET NX`, and a recount after linking |
| 9 | Low: a failure before the model call used up a message; malformed member records crashed the summary | Refunded; records guarded at every level |
| 10 | Low: deleting the synced copy also ends Elite, and admin can't restore it | Not changed: an owner decision, below |
| 11 | Low: a trainer's removal left no record | Soft removal records who and when |
| 12 | Low: members without Elite see two new rows and `goalsAt` | Not changed: an owner decision, below |
| — | Small: fractional code lengths, bare codes starting with the prefix letters, impossible dates | Fixed |
| — | Suspicions, also fixed: a lost redeem response, refusals refunded, a stale open app, a phone clock behind the server's, the chat's "stays on this device" note | Fixed |
| — | Suspicion, not fixed: `trainer.create` can be repeated by changing IP address (5 a day per IP); `admin.listTrainers` reads trainers one by one | Left; see "Not done" |

The fixes have not had a second independent review.

---

## Not done, and not verified

- **Nothing has run against real Upstash or the real Anthropic API.** The Lua compare-and-set is emulated in the mock; the script is unchanged from `main`'s. Not yet observed live:
  - **Prompt caching**, e.g. `cache_read_input_tokens > 0` on a second message.
  - **How the model behaves under a hostile trainer note.** The structure is tested; the model's obedience to it is not.
  - **Whether `claude-opus-5` with these parameters is accepted by the account's key.**

  The first real chat message after deploy is the check for all three.
- **The `claude-api` skill could not be invoked:** this agent had no Skill tool. The SDK usage was checked against Anthropic's documentation through a documentation subagent instead (model id, adaptive thinking, `output_config.effort`, `cache_control`, the 512-token minimum, and the 402 and 529 error codes).
- **No admin screen.** Admin actions are API calls (below).
- **Not done:**
  - No notification to the member when a trainer adds something; it arrives on the next sync, within 45 seconds while the app is open.
  - A trainer cannot edit or delete a workout he logged; the member can delete it on the Train tab.
  - Trainer shopping items have no unit.
  - No IndexedDB version bump. The app stores everything in one key-value store, and `mf2_assignments` is just a new key, so there is nothing to migrate. A bump would only add the risk of an upgrade blocked by another open tab.
- **Copy not changed:** `landing.html` and the signup email (`api/signup.js`) were left alone, as the brief said not to touch email and signup code. Those pages speak to everyone, before signup.
- **Abuse limits not added:**
  - nothing beyond 5 new trainer accounts a day per IP address
  - no limit on trainer reads (`trainer.client`)
  - no per-day limit on Elite status checks
- **Stage 3**, below.

## Deploy notes

- **No new environment variables.** It uses ones `main` already has:
  - `ADMIN_TOKEN` for minting codes, pausing Elite and removing trainers
  - `ANTHROPIC_API_KEY` for the chat. Without it the chat says it isn't switched on and counts nothing.
  - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, or the `KV_REST_API_*` pair
- **New Redis keys,** all under `mf:`: `mf:elite:*`, `mf:elitecode:*`, `mf:eliteredeemed:*`, `mf:trainer*`, `mf:link*`, `mf:links:*`, `mf:eliteq:*` and `mf:chatq:*`. Counters expire after two days; nothing else expires.
- **12 functions.** If the project is on a plan that caps the number of functions per deployment, check the cap before adding another.
- **Testers.** The roadmap says Elite is switched on by hand for testers. Mint a code and give it to the tester, who enters it in Settings → Elite.

### Admin calls (POST `/api/elite`, JSON)

```
{"action":"admin.mintCodes","token":"<ADMIN_TOKEN>","count":1}              → {"codes":["EL-…"],"days":null}   open-ended
{"action":"admin.mintCodes","token":"<ADMIN_TOKEN>","count":5,"days":30}    → five 30-day codes (a later code extends from the current end)
{"action":"admin.setElite","token":"<ADMIN_TOKEN>","eliteCode":"EL-…","active":false}  → pause the member who redeemed that code
{"action":"admin.setElite","token":"<ADMIN_TOKEN>","eliteCode":"EL-…","active":true}   → restore (open-ended, even if the code had a length)
{"action":"admin.listTrainers","token":"<ADMIN_TOKEN>"}                     → trainers with their client counts
{"action":"admin.removeTrainer","token":"<ADMIN_TOKEN>","trainerCode":"TR-…"}
```

## Decisions for the owner

1. **Settings shows "Elite" and "I'm a personal trainer" to everyone**, including members who can't get Elite yet. Hiding them until a code is redeemed is a small change.
2. **"Delete synced copy" also ends Elite** for that sync code, not only the trainer links. The code is spent and an admin can't restore it, so the fix is to mint a new code. Keeping Elite instead would leave it on a sync code the member has just abandoned.
3. **Trainer targets under 1,200 kcal are refused.** That is the floor MacroForge's own coach already uses. Members can still set any targets for themselves.
4. **The chat names Anthropic** in its privacy note.
5. **Clear all data now also removes a trainer account from the device.** Without the recovery key, that trainer account cannot be recovered.
6. **Limits I chose** (all in `LIMITS` in `src/lib/elite.js`):
   - 3 trainers per member and 200 clients per trainer
   - 60 trainer changes a day per client, with trainer data capped at 60% of a member's synced copy
   - 300 active assignments per member, with 50 removal records kept
   - 5 trainer accounts a day per IP address
   - 10 Elite-code tries and 30 trainer lookups a day per member

   The 40 chat messages a day came from the brief.

---

## Stage 3 note: AI assistants on the link model (not built)

Branch `feat/mcp-server` (not merged) already holds a read-only MCP server in `mcp/`.
- `mcp/lib/config.js` reads `MACROFORGE_SYNC_CODE` and `MACROFORGE_BASE_URL`, which must be https, or loopback http.
- `mcp/lib/client.js` only ever issues `GET /api/sync?code=…&sinceRev=…` and caches the result.
- `mcp/lib/tools.js` computes eight read-only tools from the whole synced copy: `macroforge_status`, `macroforge_targets`, `macroforge_daily_intake`, `macroforge_weight_and_tdee`, `macroforge_training_log`, `macroforge_adherence`, `macroforge_meal_plan` and `macroforge_grocery_list`.

The problem with that design is the credential. A sync code is the whole account: whoever holds it can also `POST /api/sync` over the data or `DELETE` it, and it can't be withdrawn without moving every device to a new code. The roadmap's own build rule already covers this: *"Trainers and AI agents reach a member only through a link the member approves, limited to what the member allows and removable from either side. The member's sync code is never shared with them."* The Elite link model is that mechanism. Moving the MCP server onto it:

1. **The member makes an agent key, the way a trainer is linked.**
   - Where: Settings → Elite → "Connect an AI assistant". The member names it ("Claude Desktop") and picks from the same `SCOPES`, the "See" ones only.
   - What the server stores:
     - an agent key, `AK-` plus 140 random bits like a trainer key, of which it keeps only the SHA-256 hash
     - a link record `mf:link:<id>` with `{kind:'agent', memberKey, name, scopes, created}`
     - the link id added to `mf:links:m:<h>`

     So the agent appears in the member's list beside their trainers, with a Remove button that already works (`member.unlink`).
   - No trainer account is involved.
2. **New actions in the same `api/elite.js` (no new function):**
   - `member.createAgentKey` (Elite-gated or not: an owner decision) returns the key once.
   - `agent.summary` takes the key and returns `summarizeMember(blob, {scopes: link.scopes, …})`, the same scoped summary trainers get and never the raw copy. It needs a read limit per link, in the style of `spendWrite`.
   - The gate is today's `trainerGate` generalised to `linkGate(credential, scope)`: hash the key, find the link, confirm it is the member's, Elite active if required, scope. The rules stay the same; agent links are just a second kind.
   - `describeAccess` gets an agent wording ("Claude Desktop can see …") so the privacy lines stay true.
3. **The MCP server changes:**
   - `config.js`: `MACROFORGE_AGENT_KEY` replaces `MACROFORGE_SYNC_CODE`. It is validated the same way, and the redaction in `mcp/lib/redact.js` treats it as the secret.
   - `client.js`: `POST /api/elite {action:'agent.summary', key}` replaces the GET of `/api/sync`, keeping the cache, timeouts and `redirect:'manual'`.
   - `tools.js`: computes its tools from the summary.
     - `macroforge_targets`, `macroforge_adherence`, `macroforge_weight_and_tdee` and `macroforge_training_log` map onto `see_food`, `see_weight` and `see_training`.
     - `macroforge_daily_intake` keeps to daily totals.
     - `macroforge_meal_plan` and `macroforge_grocery_list` need data the summary doesn't carry today: the plan and the shopping list. They need new "See" scopes (for example `see_plan` and `see_groceries`) that the member grants explicitly, and until then they answer "not shared".
     - `macroforge_status` reports which scopes the key has.
4. **Still read-only.** Writes by an agent would follow trainer writes (labelled, compare-and-set, size budget, daily limit), but they are out of scope for v1, as on the branch.

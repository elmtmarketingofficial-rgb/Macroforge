# Elite: verification record

Round 1 (branch `elite`) built Stages 1 and 2 on 7 Dec 2026 against the decisions in `ROADMAP.md` ("Elite and the trainer side — decided 7 Dec 2026"). It is live (main 98b4ed2).

Round 2 (branch `elite-2`, from main 030e3e7) builds the rest: trainer edits, notifying the member, Stage 3 (AI assistants), the admin screen and the abuse limits. An independent review of both rounds then found two important and four minor defects, all fixed in e43b70f (see "Independent adversarial review (both rounds)"). **Round 2 is not deployed.**

Billing is not built: there is no checkout, no Stripe and no price anywhere in the app.

| Commit | What |
|---|---|
| b607653 | Round 1 server: Elite status, trainer accounts, member-approved links, trainer writes, coach chat, sync carry-over, tests |
| 702ea97 | Round 1 screens: Settings → Elite, Settings → I'm a personal trainer, trainer client screen, Coach card and chat, labels |
| 4f1eb2b | Round 1 fixes from the independent adversarial review, each with a test |
| 98b4ed2 | Round 1 verification record and browser checks |
| ca275f0 | Round 2: merge `feat/mcp-server` (adds `mcp/` only) |
| 6c3e768 | Round 2 server: trainer edits and removals, pushes, AI assistants, admin code list, limits, tests |
| e906327 | Round 2 screens: trainer edit and remove, "New from" card, push sign-up, AI assistants, Elite admin |
| a66ec17 | Round 2: the MCP server moved onto assistant keys, with scoped write tools, tests and README |
| 7a563bd | Round 2: two test gaps found by the mutation run, and the admin note on Resume |
| 9925590 | Round 2 browser checks, this record, and the Elite admin row's wording |
| e43b70f | Fixes from the independent review of both rounds, each with a test |
| (this commit) | This record, updated for the fixes |

---

## What was built

**Stage 1 (items 1–7, 9, 10, with screens)**

- **Elite status.** It lives on the server per member, at `mf:elite:<h>`, where `h` is the same hash of the sync code that `api/sync.js` stores data under.
  - An admin mints one-time Elite codes (`EL-XXXX-XXXX-XXXX`, 60 random bits). The server stores only their hashes.
  - The member redeems a code in Settings → Elite. A device without sync gets a sync code, but only after the Elite code has worked, so a mistyped code never switches sync on.
  - Elite is checked on lookup, on link, on every trainer or assistant read and write, and on every chat message.
  - When Elite lapses, trainer and assistant access and the chat pause. Nothing is deleted.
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
  - When a push's base equals the stored rev, `api/sync.js` POST carries over any top-level key the stored copy has and the push lacks (`carryOver` in `api/_sync-core.js`). An old cached app cannot wipe `assignments`. Since e43b70f the stored copy is read only when the push lacks one of the keys a current app sends (`PUSH_KEYS`: `settings` plus `SYNC_STORES`), so a current app's push costs no read.
  - An updated app whose saved snapshot predates `assignments` pulls the whole copy once before pushing (`planPull` / `shouldMerge` in `src/lib/sync.ts`).
- **Trainer reads.** A scoped summary, never the raw copy (`summarizeMember` in `src/lib/elite.js`), covering:
  - today's intake against the targets in force
  - 14 days of daily totals, with days logged, protein-hit days and average kcal
  - 30 days of weigh-ins with the smoothed trend
  - 14 days of workouts
  - only the assignments he set himself

  Food names are never included, only daily totals. A trainer is never shown another trainer's name.
- **Coach adaptation.** Applies only to an Elite member with a linked trainer (or, since round 2, an assistant allowed to set targets).
  - The newest trainer targets drive the Today, Plan and Coach tabs, labelled "Set by <name> · <date>".
  - If the member edits any target, their own numbers win as the newest, and "Use <name>'s" switches back. A phone whose clock is behind the server's still stamps the member's edit as newest.
  - The trainer's goals and notes show on the Coach tab, and the member can dismiss them.
  - Trainer targets must be at least 1,200 kcal a day, the same floor MacroForge's own coach uses (`suggestMacros` in `src/lib/engine.ts`).
- **One function.** Every Elite route is in `api/elite.js`, which routes by `action` to `api/_elite-core.js`. The project has 12 functions (`api/og.tsx` plus 11 `.js` files); round 2 added none.
- **Privacy copy.** For a member with a linked trainer or assistant, every on-screen claim that data stays on the device is replaced by one sentence per trainer or assistant saying exactly what it can see and change, ending with the fact that food names are not shared (`describeAccess`). That covers onboarding steps 1 and 4, the email prompt in both its places, Settings, the sync screen (which adds "Your trainer never gets this code") and the Coach card.

**Stage 2 (item 8): the Elite coach chat**

- **Where.** On the Coach tab, for Elite members only.
- **Context.** The server builds it from the member's own synced copy (`buildMemberContext`): targets and whose they are, 7 days of food totals, 28 days of weigh-ins, 14 days of workouts, and the goals and notes from trainers and assistants.
- **System prompt.** `COACH_SYSTEM` coaches inside the inverse pyramid of `src/lib/pyramid.ts` and never questions it. It also:
  - puts the trainer's targets first
  - gives no medical advice
  - uses only real numbers
  - says what outranks what: its own rules over anything quoted, and safety over the trainer

  Everything a person typed (names, notes, goals, workout titles) goes to the model as a JSON string with invisible characters removed.
- **Model call.** `@anthropic-ai/sdk` (already a dependency; `api/photo.js` uses it), model `claude-opus-5`, `thinking: {type:'adaptive'}`, `output_config: {effort:'low'}`.
  - The stable prompt is the first system block, with `cache_control: {type:'ephemeral'}`. It is 4,068 characters (measured in round 1). At roughly four characters a token that is about 1,000 tokens, comfortably above the 512-token minimum Anthropic's prompt-caching page gives for `claude-opus-5`. It was not counted with the tokenizer.
  - The member's context goes in a second block after the cache breakpoint.
- **Daily cap.** 40 messages per member per day, counted with an atomic `INCR` at `mf:chatq:<h>:<day>`, with a plain message when reached.
  - A message is not counted if it fails before the model runs or the model call errors.
  - It is counted if the model ran but gave an empty or refused answer; refunding those would make them free retries.
  - Errors are reported plainly: offline (bad key or billing), busy (429), overloaded (529), or couldn't answer.
- **History.** Kept on the device (`mf2_chat`), last 100 messages; the last 12 are sent. "Clear all data" and the chat's own "clear" remove it.
- **Privacy note.** The chat says that each message goes, with a summary of the member's data, to MacroForge's server and Anthropic's AI, and that the conversation is kept on the device.

### Round 2

**1. A trainer edits and removes what he made**

- New actions: `trainer.editWorkout`, `trainer.removeWorkout` and `trainer.removeShopping`.
  - Each passes the same gate as every trainer write: his key, his link, Elite active, and the scope (`log_workouts` or `add_shopping`).
  - Bad input is refused before a daily change is spent; then one change is spent.
  - Ownership is checked inside the compare-and-set: only a record whose `loggedBy.trainerId` is his. Anything else is a 404 and nothing changes.
- An edit keeps the record's id and its original `loggedBy.at`, and adds `loggedBy.editedAt`. Removals run under the full size budget, so a full copy can always be trimmed.
- A trainer removes a shopping item only while it is unticked; a ticked one answers 409 and stays.
- His summary gains two lists, each only with the matching permission:
  - `yourWorkouts`: his own sessions in the last 30 days, at most 30, with sets.
  - `yourShopping`: his own unticked items, at most 60.

  The `add_shopping` description now says "They can see which of their own items are still on your list", so the permission text stays true.
- Screens: the client summary shows "Sessions you logged · last 30 days" with Edit (the same form, filled in) and a two-tap remove, and "Your items still on their list" with a two-tap remove.
- Stickiness across devices: a removal reaches each device through `mergeRecords`. It sticks on a device that has not changed the record. A device that edited the record keeps it, because an edit beats a delete. Both cases are tested, and the browser run checks a second device.

**2. Telling the member**

- **The "New from <name>" card** (Today and Coach). It is worked out on the device from the records alone (`newFromTrainers`):
  - workouts by `loggedBy.at`, edits by `loggedBy.editedAt`, trainer shopping by `loggedBy.at`, and assignments by `at`, all newer than a last-seen stamp kept on the device (`mf2_trainerSeen`);
  - removed assignments and removed records are not counted.

  It is grouped by person, and the line names kinds only ("a workout, a shopping item, new targets, a goal and a note"). "Got it" dismisses it. A device that has never looked starts a week back. "Clear all data" clears the stamp.
- **Web Push.**
  - A device with Elite, sync and reminders on sends its sync code with its push subscription. `api/push/subscribe.js` keeps only `syncKeyOf(code)` on the subscription and adds the subscription id to `mf:subs:m:<h>`, so a send reads that set and never scans `mf:subs`.
  - A subscription POST without a code takes the device off any member's set. A DELETE does the same. Sync DELETE (`endMember`) strips the member from every subscription of theirs and deletes the set; the devices' meal reminders stay.
  - The client re-sends only when its registration changes (`mf2_pushMember`). A device that never had Elite sends exactly what it sent before.
  - Trainer and assistant adds and edits push; removals and refused writes do not. At most one push per member per 10 minutes (`SET mf:pushq:<h> NX EX 600`).
  - The text is title "MacroForge" with a body of "Your trainer" or "Your AI assistant" plus one of: "added a workout to MacroForge", "updated a workout in MacroForge", "added to your shopping list in MacroForge", "set new targets in MacroForge", "added a goal in MacroForge", "left you a note in MacroForge". It never carries a typed name (since e43b70f; it used to start with the trainer's name), a food, a number or a note. The in-app card still names the person.
  - It uses `web-push` and the VAPID variables `api/push/tick.js` already uses (`api/_push.js`, which the tick now imports its default subject from). There are no new variables, a 5-second timeout, and a subscription the browser dropped (404/410) is pruned. A failed or throwing push never fails the write.

**3. Stage 3: AI assistants on the link model**

- **The member makes the key.** Settings → Elite → AI assistants → "Connect an AI assistant" (`member.createAgent`). This is Elite only.
  - The member names it and ticks from `AGENT_SCOPES`. Nothing is ticked to start, and a preview sentence shows what it will get.
  - The scopes are the trainer's six plus two views a trainer can never be given: `see_plan` (the plan, foods named) and `see_groceries` (the shopping list and pantry).
  - The key is `AK-` plus seven groups of four (140 bits), shown once. The server keeps its SHA-256 hash (`mf:agentkey:<hash>`) and a link record `{kind:'agent', memberKey, agentId, name, scopes, keyHash, created}` in its own set, `mf:links:a:<h>`, so trainer counts are unchanged.
  - Limits: 3 assistants per member and 10 keys a day. Remove works through `member.unlink`, and `endMember` ends them too.
- **Gates.** `linkGate(link, actor, scope)` holds the rules for both kinds: the link still in the member's set (`mf:links:m:<h>` or `mf:links:a:<h>`, since e43b70f), Elite active, then scope. `trainerGate` (trainer key plus client id, which refuses an assistant's link) and `agentGate` (the key names exactly one link) both end in it.
- **`agent.summary`.** The same scoped `summarizeMember`, over a window of 7–90 days (default 30; the MCP server asks for 60). It adds the plan (`today−7` to `today+13`) and the lists only with their scopes. It also carries the app's adaptive TDEE (`computeTdee`, pinned to `engine.ts`) when food and weight are both shared. A trainer's summary does not carry the TDEE, because it averages 28 days of intake, longer than his 14-day view.
- **Writes.** With the matching scope ticked, an assistant uses the same write implementations as a trainer (`agent.logWorkout`, `agent.addShopping`, `agent.assign` and their edit and remove), labelled `"<name> (AI assistant)"` with `agent: true`, under the same compare-and-set, size budget and shared 60-a-day cap.
- **Read limit.** 500 summaries per link per day, for trainers (`trainer.client`) and assistants alike.
- **`describeAccess`** covers assistants: one sentence each, naming the plan and list views when given. Every privacy line in the app uses it.
- **The MCP server (`mcp/`)** is still a local stdio server (no hosted endpoint).
  - It reads `MACROFORGE_AGENT_KEY` and refuses a configuration that still sets `MACROFORGE_SYNC_CODE`, without echoing the code.
  - It only sends `POST /api/elite {action:'agent.*', key}`, with the key in the body, `redirect:'manual'`, the same timeouts, and redaction that now covers `AK-` keys and `"key":"…"`.
  - Eight read tools answer "not shared" without their scope. The four write tools are listed only when the key is scoped for them.
  - The README shows setup for Claude Desktop and Claude Code, and warns against `--scope project`, which would write the key into a committed `.mcp.json`.

**4. The admin screen**

- Settings → "Elite admin" appears only with the developer token on the device (`#admin=<token>`). Every action is checked against `ADMIN_TOKEN` on the server.
- **Mint** (count up to 20, days or none). The codes are shown once.
- **The codes list.** `admin.listCodes` reads a set of minted code hashes (`mf:elitecodes`, added to by `mintCodes`) with MGETs only, no key scan.
  - Each row: the first 8 hex of the hash, made, days, used, until.
  - Status: not used, active, paused, ended (date passed), ended (synced copy deleted), or gone.
- **Pause and Resume** by code hash (`admin.setElite` with `codeId`).
  - Pause sets `paused` and keeps the end date.
  - Resume clears it. A record that ended on its date, or one paused the round-1 way, comes back open-ended.
- **Trainers** with client counts, and Remove.

**5. Abuse limit.** At most 100 new trainer accounts a day across everyone (`mf:eliteq:tcreate:all:<day>`), checked after the per-address limit of 5. Since e43b70f the per-address limit counts an IPv6 address by its /64 (`addressBucket`), so one connection's addresses share one 5.

---

## How each requirement was tested

All server logic runs against an in-memory Redis (`test/redis-mock.ts`). It speaks the same call shape and result types as the Upstash REST helper, and since round 2 it covers hashes (`HSET`, `HGET`, `HMGET`, `HDEL`, `HGETALL`). Its `EVAL` recognises only the sync compare-and-set script and runs a line-for-line copy of it; any other script throws. Every gate test shows the refusal and the acceptance side by side.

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
| Chat cap | 40 a day then 429, resets the next day; failures before or at the model are refunded; empty or refused answers are counted |
| Prompt caching shape | `system[0]` is the stable prompt with `cache_control`; `system[1]` holds the member's numbers with none |
| Prompt injection | a note that tries to close its quotes arrives as one escaped JSON string; tag-block, joiner, soft-hyphen and variation-selector characters never reach the model |
| Non-Elite unchanged | `resolveTargets` returns the member's own goals object untouched; browser comparison against `main` below |
| Shared maths | `elite-shared` pins `num`, `calsFrom`, `entryMacros`, `weightTrend`, `dayScore` and (round 2) `computeTdee` to `engine.ts`'s output; the grocery categories equal the pyramid's |

Round 2, all in `test/elite-round2.test.ts` unless marked:

| Requirement | Proof |
|---|---|
| Edit: his own only, re-stamped, one change spent | edits his own workout (original `at` kept, `editedAt` added, one change spent); refuses the member's own workout and another trainer's, changing nothing |
| Scope and input before spending | without `log_workouts`, edit and remove are 403; bad input is 400 with no change spent |
| Shopping removal | removes his unticked item; a ticked one is 409; the member's own is 404; both stay |
| Removal sticks on every device | `mergeRecords`: a device that has not touched the record drops it; control: a device that edited it keeps it |
| Edit reaches a device, races | an edit reaches an untouched device, and survives a device push racing the write (CAS retry) |
| His correction lists | his own workouts and his own unticked items only; a ticked item and another trainer's are absent; control: without the scopes the lists are absent |
| Subscribe keeps the hash only | stores `syncKeyOf(code)`, never the code; per-member set; moving to another code leaves the old set; no code means no member; response unchanged without a code |
| Push text | "Your trainer" and the kind of change only; the note "Eat 2 lb of salmon, 1800 kcal" from "Coach Dana" leaks none of "salmon", "1800", "2 lb", "Dana"; only that member's devices; throttle key set with `NX` and 600 seconds |
| Throttle | a second change inside 10 minutes sends nothing; after the window it sends again |
| What does not push | a removal, a 403 at the gate, and a 404 inside the compare-and-set send nothing; control: an allowed write in the same state sends |
| Push failure | a failing and a throwing push never fail the write; a 'gone' subscription is pruned |
| `endMember` and devices | deleting the synced copy forgets which devices were the member's and keeps their meal reminders |
| Assistant: Elite, hash only, limits | refused without Elite; key once, only its hash stored; name and a scope needed; at most 3 |
| Assistant-only views | a trainer can never be given `see_plan` or `see_groceries`; an assistant can |
| `agent.summary` scoping | without the plan and list scopes there is no plan or list, and food is daily totals; with them, foods are named; it pauses with Elite and comes back, deleting nothing |
| Revoke | removed by the member, the key stops working; a trainer key or a made-up key never works; `endMember` ends assistants |
| Assistant writes | refused without the scope; with it, written, labelled "(AI assistant)", one change spent; its targets drive the Coach like a trainer's, with the same 1,200 kcal floor; control: they stop applying once it is removed |
| Shared caps | 60 changes a day shared with trainers, then 429; the 500th read allowed and the 501st refused, for a trainer and an assistant |
| Admin code list | needs the token; lists unused, active, paused and ended codes; never a plaintext code |
| Pause and Resume | pausing keeps a dated Elite's end date and resuming does not extend it; a record paused the round-1 way comes back open-ended |
| Trainer-account caps | the 101st account of the day is refused even from a fresh address; the 100th is made; the per-address limit applies first |
| "New from" | counts by person and kind, newest person first, leaving out what is older or removed; control: once looked, nothing is new |
| Privacy lines | one sentence per trainer and per assistant, naming the plan and list views |
| TDEE (`elite-shared`) | `computeTdee` equals `engine.computeTDEE` on an ok case, kg with malformed rows, and both not-ok branches; control: the unit alone moves the number; only `agent.summary` carries it |
| MCP (`mcp/test/`) | `e2e`: the real server code on a real port, `server.js` spawned and driven by the MCP SDK client through a key made, read with, written with, removed and refused; every request a `POST /api/elite` with the key in the body; key and sync code in neither results nor stderr (control: stderr was captured). `tools`: reads say "not shared" without their scope, writes are listed and allowed only with theirs, numbers equal the app's. `client`: key in the body, never the URL; `redirect:'manual'`; timeouts; no body quoted on a parse error. `config`: sync code refused, key normalised, https only. `redact`: `AK-` keys in every form |

### Commands and results

Review fixes (e43b70f), run on 7 Dec 2026 in the `elite-2` worktree:

| Command | Result |
|---|---|
| `npx vitest run` | **278 passed, 13 files.** Adds `test/elite-review-fixes.test.ts` (15). Three expectations in `elite-round2` changed from "Coach Dana …" to "Your trainer …" (fix 4), and its leak list now includes the name. |
| `cd mcp && npx vitest run` | **82 passed, 6 files** (`tools` 17, one new). |
| `npx tsc --noEmit -p .` | **11 errors, the same pre-existing 11.** None in a file this round touched. |
| `npx vite build` | **Passes.** Main chunk 364.81 kB (107.05 kB gzip) and Elite chunk 51.49 kB (13.45 kB gzip), both as at 9925590. |
| Functions | **12**, unchanged. No new file under `api/` that Vercel would make a function. |
| Browser walkthrough | **82 passed, 0 failed.** The `/api/**` answers come from the real server code imported fresh by the walkthrough, so this ran against the fixed code. |
| The new tests against 9925590 | **13 of 15 fail.** The two that pass are the controls (a re-save with no removal still updates; an old app's push still reads and carries over). Run by putting 9925590's `api/_elite-core.js`, `api/sync.js`, `api/_sync-core.js` and `src/lib/elite.js` in place, then restoring the fixed files and checking them by SHA-256. |
| The new MCP test against 9925590's `mcp/lib/tools.js` | **Fails** (no `textIsData`); passes on the fixed file. |

Round 2, run on 7 Dec 2026 in the `elite-2` worktree:

| Command | Result |
|---|---|
| `npx vitest run` | **263 passed, 12 files.** Round 1 had 224; round 2 adds `test/elite-round2.test.ts` (34) and 5 in `test/elite-shared.test.ts` (now 33). |
| `cd mcp && npx vitest run` | **81 passed, 6 files:** `e2e` 11, `tools` 16, `client` 12, `config` 9, `protocol` 20, `redact` 13. The 106 on `feat/mcp-server` tested the sync-code design, which is gone. |
| `npx tsc --noEmit -p .` | **11 errors, the same 11 pre-existing ones as round 1** (`starter.test.ts` 6, `engine.test.ts` 1, `off.test.ts` 1, `planner.test.ts` 1, `reminders.ts` 1, `main.tsx` 1). None in a round-2 file. |
| `npm run build` | **Passes.** Main chunk 364.81 kB (107.05 kB gzip), against 358.55 kB recorded in round 1. The Elite chunk is 51.49 kB (13.45 kB gzip), up from 39.12 kB, and loads only for someone who opens Elite, the trainer screen or the admin screen, or has a trainer. PWA precache: 17 entries. |
| Functions | **12**, as on main: `api/og.tsx` and 11 `.js` files. The new `api/_push.js` starts with `_`, so Vercel does not make it a function. |

Round 1, run on 7 Dec 2026 at 98b4ed2: `npx vitest run` gave 224 passed in 11 files; the type check showed the same 11; the build passed.

### Controls: do the tests fail when the rule is broken?

- **Round-2 tests against main's code (030e3e7):** 39 of 67 fail (`elite-round2` plus `elite-shared`). That only shows they can fail: 30 of them fail because the subscribe factory does not exist yet.
- **Mutations, one rule broken at a time** in a scratch copy of the round-2 code, each followed by the test file that should catch it. The runner is `node_modules/.scratch/mutate.mjs`, not committed. It uses literal replacement and every search string must match exactly once. The unmutated copies pass first (67/67 server, 41/41 MCP). **34 of 34 are caught.**
  - The first run caught 32. The two it missed were real gaps:
    - a push on a write refused inside the compare-and-set;
    - a ticked item in his correction list.

    The tests were strengthened in 7a563bd and both are now caught.
  - Server rules mutated:
    - edit and remove ownership
    - the original logging kept on edit
    - the ticked item staying
    - push text
    - push throttle `NX`
    - no push on a refused write
    - push failure not failing the write
    - `endMember` forgetting devices
    - subscribe hashing
    - assistant key hash only
    - the Elite gate on connecting
    - `agent.summary` scoping
    - revocation
    - the scope gate
    - the Elite gate on links
    - the read cap
    - the shared write cap
    - the global trainer cap
    - trainers never getting assistant views
    - pause keeping the end date
    - legacy resume
    - "New from" since and removed
    - his lists (own only, unticked only)
    - the privacy line for assistants
    - the plan only with `see_plan`
    - TDEE for assistants only
  - MCP rules mutated:
    - writes listed only when scoped
    - an unscoped write refused before any request
    - the key never in the URL
    - redirects not followed
    - `AK-` redaction

### In a browser

Both scripts drive real Chromium (Playwright) against the Vite dev server. `/api/elite` and `/api/sync` are answered in-process by the real server code over the in-memory Redis; the only fake is the model reply, so no Anthropic call is made. Since round 2 the same server instance also listens on a loopback port for the MCP server binary. Playwright is not a MacroForge dependency, so point `PLAYWRIGHT_DIR` at any folder that has it installed. Run Vite from the repo folder itself, or Tailwind does not load.

```
npx vite --port 5199 --strictPort --host 127.0.0.1        # terminal 1, in the repo folder
PLAYWRIGHT_DIR=<folder with node_modules/playwright> \
  node test/browser/elite-walkthrough.mjs http://127.0.0.1:5199/
```

**Result: 82 passed, 0 failed, run twice** (43 from round 1, 39 new). The devices are the member, the trainer, the member's second device and, for the admin screen, a fourth.

Round 1 steps:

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

Round 2 additions:

- **"New from".** After step 7, Coach and Today show "New from Coach Dana: a workout, a shopping item, new targets, a goal and a note", followed directly by the card's hint, so no title or note text is in it. "Got it" removes it from both tabs and keeps the stamp on the device.
- **Edits and removals.**
  - The trainer logs a second session and item. Control: the second device holds both, read from its own IndexedDB.
  - In the trainer's lists he edits "Leg day" (the form opens with what is on record) and removes the session and the item, two taps each.
  - The server copy shows the edit re-stamped with the original `at` kept.
  - The second device then holds the corrected session and neither removed record, and its Train tab shows the new title. The first device follows, and its card says only "New from Coach Dana: an updated workout".
  - After both devices sync again, the removals are still gone from the server copy.
- **An assistant, end to end.**
  - In Settings → Elite the member connects "Claude Desktop". The form shows 8 permissions with none ticked; three are ticked, and the preview reads "Claude Desktop (AI assistant) can see your daily food totals and targets and your workouts".
  - The key is shown once in the `AK-` format, and the server holds only its hash.
  - The real `mcp/server.js` is spawned with that key and driven over stdio:
    - the handshake completes;
    - the tools are the reads plus only the ticked write;
    - targets equal the 180 g the member's Coach uses;
    - the plan says "not shared";
    - a workout is logged and lands labelled "Claude Desktop (AI assistant)";
    - all 5 requests were `POST /api/elite` with the key in the body;
    - its log carries neither the key nor the sync code.
  - The member's card says "New from Claude Desktop (AI assistant): a workout", Train says "Logged by Claude Desktop (AI assistant)", and Settings' privacy line names it.
  - The member removes it in the app. The same running MCP server is then refused, says the member removed it, and no longer lists the write tool.
- **Admin.**
  - Control: there is no "Elite admin" row without the token. With `#admin=` the row appears.
  - The list shows the member's code as Active.
  - Minting 2 thirty-day codes shows them once, and the list grows to 3 rows with no plaintext code.
  - Pause pauses the member's Elite on the server, and Resume brings it back open-ended.
  - Trainers are listed with client counts, and Remove deletes only the one removed.

The only browser console errors are the deliberate 404 (wrong code), 429 (cap) and two 403 (paused) responses. There are no page exceptions.

Screenshots (36) are written to `elite-screens/`, which is gitignored. Round 2's are:
- `12b-trainer-your-sessions-items`
- `12c-trainer-edit-form`
- `12d-trainer-after-edit-remove`
- `13c-member-today-new-from`
- `13d-member-new-from-edit`
- `14b-second-device-train-after-edit`
- `24-member-connect-assistant`
- `25-member-assistant-key-once`
- `26-member-new-from-assistant`
- `27-member-assistant-removed`
- `28-admin-codes`
- `29-admin-trainers`

**What a member without Elite sees, compared with `main`.** I served `main`'s front end beside the branch from a throwaway folder (`git archive 030e3e7 src index.html vite.config.ts tailwind.config.cjs postcss.config.cjs public`). The same flow ran on both with `test/browser/non-elite-capture.mjs`, compared with `test/browser/non-elite-diff.mjs`. The flow was onboarding, a food, a weigh-in, a target edit, Settings, then turning on sync.

- **10 of 11 views are identical**, text line for line. The one difference is the sync screen's clock time, which also shows the diff can report a difference.
- **The API calls are identical:** `/api/track` ×2, then `/api/sync` (GET, POST, GET, GET). There is no `/api/elite` and no `/api/push` call.
- **Synced keys and settings keys are identical.** There are 0 page errors on both sides.

Round 1's comparison was against 67debe1, before Elite. Settings gained the "Elite" and "I'm a personal trainer" rows, and the synced copy gained `assignments` and `settings.goalsAt`. Those differences are now on main.

---

## Independent adversarial review (round 1)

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
| — | Suspicion: `trainer.create` can be repeated by changing IP address; `admin.listTrainers` reads trainers one by one | Round 2 added the global cap of 100 a day; `admin.listTrainers` still reads one by one |

## Independent adversarial review (both rounds)

One reviewer read the whole Elite diff (67debe1..elite-2 at 9925590) and confirmed its two important findings with probes. All six findings, and one small note, were fixed in e43b70f. Each fix has a test in `test/elite-review-fixes.test.ts` (or `mcp/test/tools.test.js`) that fails on 9925590 and passes on e43b70f. This was the only review round, and the fixes themselves have not been reviewed independently.

| # | Finding (severity as reported) | Fix | Test |
|---|---|---|---|
| 1 | Important: a re-save of a trainer link racing an unlink (or the losing tap of two) wrote the record back after `removeLink`, outside the member's and trainer's sets. `trainerGate` trusted the record alone, so the trainer kept access with the new scopes while the member saw no link, and `endMember` never found it | (a) The update is a compare-and-set, `LINK_UPDATE_LUA`: write only while the pair key names this link and the link is in `mf:links:m:<h>`, otherwise 409. `removeLink` now deletes the record last. (b) Every gate, trainer and assistant, also requires the link in the member's set (`SISMEMBER`), so a stray record grants nothing. `trainer.unlink` on such a record clears it and answers 404 | The removal is run between the read and the write in both paths; the race is shown to have fired; the answer is 409, the record is gone and `trainer.client` is 404. A record taken out of the sets, and one planted from nothing: every trainer action is 401 or 404 and the synced copy is unchanged. The same for an assistant on `agent.summary` and all seven writes |
| 2 | Important: `assign` counted every non-removed assignment toward the 300, including those from unlinked trainers and assistants, which the member cannot dismiss | Only records from someone linked now count. On each new assignment the others are **dropped**, not turned into removed records, since they are never shown or used. A record newer than the write's own read (one minute's grace for clocks) is kept, whoever made it, in case its link was made meanwhile | 300 notes from A; while A is linked, B gets 409 (control); after A is unlinked, B gets 200 and none of A's are left. A record from an unknown actor dated after the read is kept |
| 3 | Minor: 20 IPv6 addresses could use up the global 100 trainer accounts a day | The per-address limit counts IPv6 by its /64 and an IPv4-mapped address as its IPv4 address (`addressBucket`); IPv4 stays per full address; anything unparseable is counted as written | Five from one /64, then the sixth written in full form is 429; another /64 is 200 (control). Five from one IPv4, then the mapped form is 429; the next address is 200. A unit table of written forms |
| 4 | Minor: the trainer's free-text name showed on lock screens | "Your trainer …" or "Your AI assistant …"; the in-app card keeps the name | Trainer named "Dana Q. Private" and an assistant named "Sam's Claude": the two bodies are exact and no typed word appears in any payload |
| 5 | Minor: many small shopping adds could bloat the synced copy | At most 60 shopping items per link per day, counted per item (`LIMITS.shoppingItemsPerDay`, `mf:eliteq:titems:<link>:<day>`). A call that would pass 60 is refused whole, says how many are left, and spends no daily change; a write that fails after counting gives its items back | 30 + 25 pass; 10 is 429 "5 more today" with nothing added; 5 passes; 1 is 429; three changes spent. Control: another link has its own 60; the next day starts again |
| 6 | Minor cost: every push read the whole stored copy before its compare-and-set | The read happens only when the push lacks one of `PUSH_KEYS` (`settings` plus `SYNC_STORES`, held equal by a test), i.e. an old app | A current app's push makes no `GET` of the data key. Control: an old app's push without `assignments` still reads it and keeps the trainer's note |
| — | Small: trainer-written names and titles reach an assistant unmarked | `macroforge_status`, `_targets`, `_training_log`, `_meal_plan` and `_grocery_list` carry `textIsData` and say it in their descriptions; the server instructions say it too | The five results and descriptions carry it; a hostile grocery name comes back as data |

**Behaviour change from fix 2:** an unlinked trainer's or assistant's targets, goals and notes are deleted from the synced copy the next time anyone linked assigns something. Before, they stayed, hidden, and came back if the same trainer was linked again. Now they come back only if no assignment happened in between.

**The mock:** `test/redis-mock.ts` gained `SISMEMBER`, `INCRBY` and `DECRBY`, and its `EVAL` now recognises two scripts by their exact text (`CAS_LUA` and `LINK_UPDATE_LUA`), each run as a line-for-line JS copy. Any other script still throws.

---

## Not done, and not verified

- **Nothing has run against real Upstash, the real Anthropic API, or a real push service.** The Lua compare-and-set is emulated in the mock; the script is unchanged from `main`'s. **`LINK_UPDATE_LUA` (e43b70f) is new and has only run as the mock's JS copy**; that real Redis treats a missing pair key as `false` (so the script returns 0) is from the Lua-to-Redis conversion rules, not from a run. Not yet observed live:
  - **Prompt caching**, e.g. `cache_read_input_tokens > 0` on a second message.
  - **How the model behaves under a hostile trainer note.** The structure is tested; the model's obedience to it is not.
  - **A real Web Push arriving.** No push was sent to any device. `api/_push.js` (`web-push` with `TTL 3600` and `timeout 5000`, and 404/410 mapped to 'gone') is not exercised by any test; the tests replace the send. Whether iOS and Android show the lock-screen text as written is unverified.
  - **Upstash's replies** to `SMEMBERS`, `HMGET`, `SREM`, `SET … NX EX`, and since e43b70f `SISMEMBER`, `INCRBY` and `DECRBY`, in the shapes the code expects. The mock speaks the shapes `api/_store.js` documents. The code reads each counter and `SISMEMBER` through `Number()`, so a numeric string would work as well as an integer.
- **The push registration in the browser is not exercised.** The walkthrough blocks service workers, so the App effect that re-sends the subscription with the sync code (`mf2_pushMember`) has run in no test. It was checked by reading against what Meals & reminders sends (same meals, nudge and shopping defaults; a mismatch there was found and fixed before commit) and through the server-side handler tests.
  - If the very first registration races the render that turns reminders on, the app re-sends on the next load. This is designed, not observed.
- **The MCP server has not been run in Claude Desktop or Claude Code.** It is tested against the MCP SDK's reference client (`e2e`) and the walkthrough's raw JSON-RPC driver. The README's `claude mcp add` line was not run, because that would change a real configuration.
- **Still not done:**
  - Trainer shopping items have no unit.
  - `admin.listTrainers` reads each trainer and his client count one by one.
  - Codes minted before `mf:elitecodes` existed are not in the admin list. Pause those with `eliteCode` (the API call below).
  - No limit on Elite status checks.
  - No IndexedDB version bump. `mf2_assignments` is a new key in the one key-value store, so there is nothing to migrate.
  - `endMember` still walks only the member's sets, so a link record left outside them would not be deleted. Since e43b70f none can be made by the update race, and any that existed would grant nothing. Round 2 is not deployed, so none exist in production.
  - The review fixes (e43b70f) have had no independent review of their own.
- **Copy not changed:** `landing.html` and the signup email (`api/signup.js`) were left alone, as the brief said not to touch email and signup code.
- **The "New from" stamp is per device.** Dismissing on one device does not dismiss on another. That is what "kept on the device" means, but it may not be what a member expects.

## Deploy notes

- **No new environment variables.** It uses ones `main` already has:
  - `ADMIN_TOKEN` for minting codes, the admin screen, pausing Elite and removing trainers
  - `ANTHROPIC_API_KEY` for the chat. Without it the chat says it isn't switched on and counts nothing.
  - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (and optional `VAPID_SUBJECT`) for the trainer pushes, the same ones the reminder tick uses. Without them nothing is sent and writes are unaffected.
  - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, or the `KV_REST_API_*` pair
- **New Redis keys in round 2,** all under `mf:`:
  - `mf:elitecodes` (set of minted code hashes)
  - `mf:links:a:<h>` (a member's assistants)
  - `mf:agentkey:<hash>`
  - `mf:subs:m:<h>` (a member's push subscriptions)
  - `mf:pushq:<h>` (10-minute throttle, expires)
  - counters `mf:eliteq:read:*` and `mf:eliteq:tcreate:all:*`, and since e43b70f `mf:eliteq:titems:*` (shopping items per link per day)
  - a second Lua script, `LINK_UPDATE_LUA`, sent with `EVAL` (no `SCRIPT LOAD` needed)

  Subscriptions in the existing `mf:subs` hash may now carry `member: <h>`. Counters expire after two days.
- **12 functions,** unchanged from main.
- **`mcp/` is not deployed.** It runs on the member's own machine.

### Admin calls (POST `/api/elite`, JSON)

The admin screen does all of these. The calls still work directly.

```
{"action":"admin.mintCodes","token":"<ADMIN_TOKEN>","count":1}              → {"codes":["EL-…"],"days":null}   open-ended
{"action":"admin.mintCodes","token":"<ADMIN_TOKEN>","count":5,"days":30}    → five 30-day codes (a later code extends from the current end)
{"action":"admin.listCodes","token":"<ADMIN_TOKEN>"}                        → codes minted since round 2, by hash, with status
{"action":"admin.setElite","token":"<ADMIN_TOKEN>","eliteCode":"EL-…","active":false}  → pause the member who redeemed that code (end date kept)
{"action":"admin.setElite","token":"<ADMIN_TOKEN>","codeId":"<64 hex>","active":true}  → resume by hash, from the list
{"action":"admin.listTrainers","token":"<ADMIN_TOKEN>"}                     → trainers with their client counts
{"action":"admin.removeTrainer","token":"<ADMIN_TOKEN>","trainerCode":"TR-…"}
```

## Decisions for the owner

Round 1 (still open):

1. **Settings shows "Elite" and "I'm a personal trainer" to everyone**, including members who can't get Elite yet. Hiding them until a code is redeemed is a small change.
2. **"Delete synced copy" also ends Elite** for that sync code, not only the trainer and assistant links. The code is spent, so the fix is to mint a new code.
3. **Trainer targets under 1,200 kcal are refused** (assistants too). That is the floor MacroForge's own coach already uses. Members can still set any targets for themselves.
4. **The chat names Anthropic** in its privacy note.
5. **Clear all data also removes a trainer account from the device.** Without the recovery key, that account cannot be recovered.

Round 2:

6. **AI assistants are Elite only.** This was the lead's default. Assistants pause when Elite pauses.
7. **Assistants may be given the plan and the shopping list and pantry, with foods named.** A trainer cannot be given either. Both are unticked until the member ticks them, and the privacy sentence names them.
8. **The lock-screen text** is "Your trainer added a workout to MacroForge" or "Your AI assistant …" (and five similar lines, listed above). It says which kind of sender and which kind of change, never a typed name (changed in e43b70f after the review). Removals do not notify.
9. **At most one push per member per 10 minutes.** Later changes in the window arrive silently through sync and still appear on the "New from" card.
10. **A trainer can see which of his own shopping items the member has not ticked yet.** It is needed to let him remove only unticked ones, and the permission's description says so.
11. **Admin Resume.** A paused code keeps its end date. Resume on a code that ended on its date makes it open-ended, as round-1 restore did. The alternative is to mint a new code.
12. **Codes minted before round 2 are not in the admin list.** They can be paused by code. Backfilling would need the plaintext codes or a key scan, and neither is available.
13. **The MCP server no longer reads by sync code.** That was a branch-only design and was never released.
14. **New limits** (all in `LIMITS` in `src/lib/elite.js`):
    - 500 summaries per link per day (trainers and assistants)
    - 3 assistants per member and 10 assistant keys a day
    - 100 new trainer accounts a day across everyone, on top of 5 per address (an IPv6 /64 counts as one address)
    - 60 shopping items per link per day, counted per item (e43b70f)
    - an assistant's plan and list views carry at most 300 items each
    - its summary window is 7–90 days
    - round 1's limits stand: 3 trainers per member, 200 clients per trainer, 60 changes a day per link (now shared with assistants), trainer data at most 60% of a synced copy, 300 active assignments (since e43b70f, from people linked now), 10 code tries and 30 lookups a day, 40 chat messages a day
15. **An unlinked trainer's or assistant's assignments are deleted on the next assignment** (review fix 2, my call, as the brief allowed). The alternative was to turn them into removed records, which keeps a trace but fills the 50 kept removal records with someone else's history. The cost of deleting: if the same trainer is linked again later, his old targets, goals and notes are gone, unless no one linked assigned anything in between.

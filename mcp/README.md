# MacroForge for AI assistants

Connects MacroForge to the AI assistant you already use. The assistant can
answer questions about your targets, intake, weight trend, training, plan and
shopping list with your real numbers instead of a guess. If you allow it, it
can also log a workout, add to your shopping list, or set targets, goals and
notes.

There are two ways to connect. Both reach only what you tick, both stop the
moment you remove the assistant in the app, and neither ever gives the
assistant your sync code: that code is your whole account.

## Connect Claude or ChatGPT (the way most people should)

Add this link to your assistant:

```
https://macroforge.club/mcp
```

**Claude**

1. In Claude, open **Customize → Connectors** and choose **Add custom connector**.
2. Paste the link and choose **Connect**.
3. A MacroForge page opens. Tick what Claude may see and do, then **Approve**.

Claude's free plan allows one custom connector. Once added, it works in Claude
on the web, desktop and phone.

**ChatGPT**

1. On chatgpt.com, open **Plugins**, choose **+**, and add a custom server.
2. Name it MacroForge, paste the link as its address, and create it.
3. A MacroForge page opens. Tick what ChatGPT may see and do, then **Approve**.

ChatGPT lets Business, Enterprise and Edu workspaces add their own connections,
on the web (OpenAI's help page, read 12 Dec 2026).

**The MacroForge page.** It says which assistant is asking and the address it
will send you back to, lists the nine permissions below with nothing ticked,
and says plainly, before you approve, which of your data will go to the
assistant's company. MacroForge has no accounts, so the page needs your
MacroForge:

- In a browser where you already use MacroForge, it approves on the spot.
- Anywhere else, choose **Approve on my phone**: the page shows an
  8-character code, and you enter it in the app under **Settings → AI
  assistants → Approve a connection**. The phone says roughly where the page
  was opened (a city and country). After you approve, the phone shows a
  six-digit number: type it on the page to finish. Nothing connects until
  you do, so never read that number out or send it to anyone.
- Or choose **Sign in with your sync code** and type it on that page. It is
  sent only to MacroForge, in the body of the request, never in a link, and it
  is not saved.

Nothing to install and no key to copy. Your assistant gets a token that
MacroForge stores only as a one-way hash, renews it by itself, and loses it
the moment you remove the assistant.

AI assistants are open to every MacroForge member with device sync on. An
assistant reads the copy device sync keeps on MacroForge's server, so sync
comes first.

## The local server (advanced)

`server.js` in this folder is a [Model Context Protocol](https://modelcontextprotocol.io)
server over stdio, for programs that take a key instead of a link (Claude
Desktop's config file, Claude Code, or your own agent). It needs a MacroForge
checkout and Node 22.18 or newer.

### 1. Make an assistant key in MacroForge

In the app: **Settings → AI assistants → Other assistants (advanced) → Make a key.**

1. Name it (for example "Claude Desktop"). The name is how its changes are
   labelled in your app: a workout it logs shows as logged by
   "Claude Desktop (AI assistant)".
2. Tick what it may see and do. Nothing is ticked until you tick it.

   | Permission | What the assistant gets |
   |---|---|
   | Your daily food totals and targets | Protein, carbs, fat and calories per day, and how often you hit your targets. Not the foods you log. |
   | Your weigh-ins | The last 30 days and the smoothed trend. With food totals also ticked, the app's adaptive TDEE. |
   | Your workouts | Exercises, sets, weights and reps. |
   | Your meal plan | Meals planned from a week ago to two weeks ahead, with the foods in them. |
   | Your shopping list and pantry | Every item on them, by name. |
   | Log workouts | Added to your Train tab, marked as logged by the assistant. |
   | Add to your shopping list | Marked with the assistant's name. |
   | Set targets and goals, and leave notes | Shown on your Coach tab. You can always change your own targets back. |
   | Plan your week | Replace planned meals for those days and add the shopping list, as the Plan tab's Save does. |

3. Tap **Make the key**. You get a key that starts `AK-` and has seven groups
   of four characters. **It is shown once.** Copy it now. MacroForge keeps
   only a one-way hash of it, so nobody can show it to you again. If you lose
   it, remove that assistant and connect a new one.

You can connect up to 3 assistants, counting both kinds.

A key also works against the hosted link, sent as an
`Authorization: Bearer AK-…` header, for programs that speak MCP over HTTP but
cannot sign in. Never put a key in a URL.

### 2a. Claude Desktop

Open the config file. In Claude Desktop that is **Settings → Developer → Edit
Config**, or open it directly:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Add the server under `mcpServers`:

```json
{
  "mcpServers": {
    "macroforge": {
      "command": "node",
      "args": ["/absolute/path/to/macroforge-v2/mcp/server.js"],
      "env": {
        "MACROFORGE_AGENT_KEY": "AK-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
      }
    }
  }
}
```

On Windows the path looks like `C:/Users/you/macroforge-v2/mcp/server.js`.
Use forward slashes, or double every backslash. Fully quit and reopen Claude
Desktop afterwards. Closing the window is not enough.

### 2b. Claude Code

```
claude mcp add --transport stdio macroforge --env MACROFORGE_AGENT_KEY=AK-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX -- node /absolute/path/to/macroforge-v2/mcp/server.js
```

The key is stored in Claude Code's own settings for you. Add `--scope user` to
use it from every folder. **Do not use `--scope project`.** That writes the key
into `.mcp.json` in the project folder, where it is one `git add` away from
being published. Check the result with `claude mcp list`, or with `/mcp` inside
a session.

### 2c. Any other MCP client

Every client needs the same three things:

- **command**: `node` (Node 22.18 or newer)
- **args**: the path to `server.js` in this directory
- **env**: `MACROFORGE_AGENT_KEY` set to your key

### 3. Check it

Ask the assistant "what does MacroForge let you see?". It calls
`macroforge_status`, which lists what you shared, what you did not, and which
changes it may make. Then ask "what are my macro targets?" and compare the
answer with the app.

## Tools

Both routes list the same tools and return the same results: the hosted
connector runs this folder's own `lib/tools.js`, `lib/protocol.js` and
`lib/client.js`.

These reads are always listed, except the two week tools, which need "Plan
your week". A read whose permission you did not tick returns "not shared" and
no data.

| Tool | Needs | What it returns |
|---|---|---|
| `macroforge_status` | none | What this assistant may see and change, and whether anything is synced yet |
| `macroforge_targets` | food totals | Daily protein, carb and fat targets, their calories, and who set them |
| `macroforge_daily_intake` | food totals | One day's totals against target, with that day's adherence score |
| `macroforge_weight_and_tdee` | weigh-ins | Weigh-ins with the smoothed trend. Adaptive TDEE also needs food totals. |
| `macroforge_training_log` | workouts | Workouts, every set, Epley e1RM and the best per lift |
| `macroforge_adherence` | food totals | Per-day adherence across a range, with averages |
| `macroforge_meal_plan` | meal plan | Planned meals by day and meal slot, with the foods and each day's macros |
| `macroforge_grocery_list` | shopping list and pantry | The shopping list and pantry, item by item |
| `macroforge_plan_week` | Plan your week | "Plan my week": seven days of meals with each day's macros against target, one shopping list by aisle with its "about $X" total and what the prices rest on, any budget overage, and a `week` token. Nothing is saved. |
| `macroforge_swap_meal` | Plan your week | One meal of that week swapped for the next best dish (or one matching a word, or "quick"); the whole week, list and total come back. Nothing is saved. |

The week tools need "Plan your week", because they read your own planner
answers (foods you never eat, budget, priorities, kitchen), your meals a day
and how many meals are already planned on the days they plan. They run the
app's own planner on MacroForge's server and otherwise use only what you
shared: your targets with food totals ticked (otherwise a stated default
day), your pantry with the shopping list ticked (so food you have is left off
the list), and last week's dishes with the meal plan ticked. Foods you told
the planner never to include are always left out; an assistant can add to
that list but never remove from it, and a word the recipes don't know
("cilantro") is refused rather than ignored.

A write tool is listed **only if you ticked its permission**:

| Tool | Needs |
|---|---|
| `macroforge_log_workout` | Log workouts |
| `macroforge_add_to_shopping_list` | Add to your shopping list |
| `macroforge_set_targets` | Set targets and goals, and leave notes |
| `macroforge_add_goal_or_note` | Set targets and goals, and leave notes |
| `macroforge_save_week` | Plan your week |

`macroforge_save_week` does exactly what the Plan tab's Save does: the
planned meals on that week's seven days are replaced, the week's shopping
items are added (an earlier save of the same week has its unticked items
replaced), the recipes go into your library, and the planner remembers the
answers. Every meal and item it adds is marked "<name> (AI assistant)". It
saves only the week the planner built from your data as it stands: if your
targets, pantry, plan or planner answers change after the assistant planned
it, the save is refused and the assistant is told to plan again. Its items
count toward the day's 60 shopping items for that assistant, so one new
week's list fits in a day; saving the same week again adds none.

Every tool says what it does to the assistant (`readOnlyHint`,
`destructiveHint`, `openWorldHint`): the reads, and planning or swapping a
week, are read-only; logging a workout and adding to the list or a goal only
add; setting targets replaces the targets in force, and saving a week replaces
the planned meals on its days, so both are marked destructive.

No tool logs food or changes permissions, and nothing is deleted except the
planned meals a saved week replaces, which "Plan your week" says before you
tick it. The rest stays in the app, where you can see what happened.

The numbers come from the app's own code (`src/lib/basics.js` and
`src/lib/meals.js`, which the app's `engine.ts` and `reminders.ts` re-export,
and `src/lib/elite.js`; the week planner is `src/lib/week*.ts`, compiled
to plain JavaScript in `src/lib/compiled/` by `npm run compile:week` for
the server, with a test that fails if the two ever differ). There is no second
copy of the maths, so a tool
result cannot drift from your screen. Where the app cannot compute something
yet, the tool says so and returns no number. The adaptive TDEE, for example,
needs 14 logged days and a 14-day weigh-in span. Below that it returns
`available: false` with your actual counts.

## Your data

- **Remove an assistant at any time:** Settings → AI assistants → Remove. Its
  next request is refused, and the tokens or key it held are deleted. Nothing
  it logged is deleted. Those records stay labelled with its name. Targets it
  set stop applying, and yours are back in force.
- **Deleting your synced copy** (Settings → Device sync) also removes every
  assistant.
- **Limits per assistant:** 500 reads a day. Its changes count toward the same
  60-a-day cap a trainer has. A change is also refused once your synced copy
  is 60% full, so your own sync always has room.
- **Who may connect one** is a single setting on MacroForge's server,
  `ASSISTANTS_NEED_ELITE`. Unset (today, by Ethan's decision of 12 Dec 2026),
  every member may. If it is ever set to `true`, assistants become part of
  Elite again and pausing Elite pauses them, deleting nothing.
- **Nothing secret is logged.** No key, token, code or sync code reaches a log
  line or an error message, on either route.
- **The local server** sends its key in the body of an HTTPS POST, never in a
  URL. It refuses a plaintext `http://` base URL for anything but loopback,
  because this is health data, and it does not follow redirects: a redirect
  would carry your key to a destination nobody checked. It writes nothing to
  disk, holds the last answer in memory for `MACROFORGE_CACHE_TTL_MS`, and has
  no runtime dependencies. The MCP SDK is a devDependency, used by the tests.

### Environment variables (local server)

| Variable | Default | Purpose |
|---|---|---|
| `MACROFORGE_AGENT_KEY` | none | Your assistant key. Required. |
| `MACROFORGE_BASE_URL` | `https://macroforge.club` | Another deployment. Must be `https`, unless it is loopback for local development. |
| `MACROFORGE_TIMEOUT_MS` | `10000` | How long to wait for MacroForge. |
| `MACROFORGE_CACHE_TTL_MS` | `30000` | How long an answer is reused before asking again. |

`MACROFORGE_SYNC_CODE` is no longer read. A configuration that still sets it is
refused with an explanation, and the code is not repeated back.

## How it fits together

```
Claude / ChatGPT  --MCP over HTTPS + sign-in-->  /mcp  (api/elite.js → api/_connector.js)  --+
                                                                                              +-->  agent.*  -->  Upstash
your program      --MCP/stdio-->  mcp/server.js  --HTTPS POST-->  /api/elite                 --+
```

`/mcp`, `/oauth/*` and the `/.well-known/*` sign-in documents are rewritten by
`vercel.json` into the existing `api/elite.js` function. `agent.summary`
returns the same scoped summary a trainer gets, plus the meal plan and
shopping views if you ticked them. The writes go through the trainer write
path: the same compare-and-set on your synced copy, the same size budget and
the same daily cap, labelled "<name> (AI assistant)".

## Running the tests

```
cd mcp
npm install
npm test
```

`test/e2e.test.js` is the local server's round trip. It runs the real
`/api/elite` code over an in-memory store on a real HTTP port, spawns this
server as a child process, and drives it with the official MCP SDK client. A
key is made, used to read and to log a workout, and then removed, and the same
running server is refused.

`test/connector-e2e.test.js` is the hosted connector's round trip: the real
handler behind `vercel.json`'s own rewrites on a real port, driven by the
official MCP SDK client with its own sign-in support. It registers, is
approved, exchanges the code, initializes, lists and calls tools (a read and a
write), refreshes, and is refused the moment the member removes it. Both tests
check that no key, token, code or sync code reached a log line or a URL.

The app's own test suite (`npm test` in the repo root) does not include these,
so it keeps working without installing anything here. It has the connector's
unit tests (`test/connector.test.ts`).

## Not included

- **The local server is not published to npm.** Run it from a checkout, where
  `mcp/` sits next to `src/` and picks up the app's code directly.
- **The local server's dates default to the clock of the machine running it.**
  If you log food in a different timezone, pass an explicit `date`. The hosted
  connector uses the time zone of the browser or phone that approved it.

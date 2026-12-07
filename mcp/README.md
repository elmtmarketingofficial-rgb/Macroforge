# MacroForge MCP server

Connects MacroForge to the AI assistant you already use. It speaks the
[Model Context Protocol](https://modelcontextprotocol.io) over stdio, so Claude
Desktop, Claude Code or any other MCP client can answer questions about your
targets, intake, weight trend, training, plan and shopping list with your real
numbers instead of a guess. If you allow it, the assistant can also log a
workout, add to your shopping list, or set targets, goals and notes.

It works through an **assistant key** that you make in the app. The key reaches
only what you ticked when you made it, and it stops working the moment you
remove it. The server never asks for your sync code: that code is your whole
account, and an assistant should not hold it.

Assistant keys are part of MacroForge Elite.

## Setup

### 1. Make an assistant key in MacroForge

In the app: **Settings → Elite → AI assistants → Connect an AI assistant.**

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

3. Tap **Make the key**. You get a key that starts `AK-` and has seven groups
   of four characters. **It is shown once.** Copy it now. MacroForge keeps
   only a one-way hash of it, so nobody can show it to you again. If you lose
   it, remove that assistant and connect a new one.

You can connect up to 3 assistants.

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

These reads are always listed. A read whose permission you did not tick
returns "not shared" and no data.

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

A write tool is listed **only if you ticked its permission**:

| Tool | Needs |
|---|---|
| `macroforge_log_workout` | Log workouts |
| `macroforge_add_to_shopping_list` | Add to your shopping list |
| `macroforge_set_targets` | Set targets and goals, and leave notes |
| `macroforge_add_goal_or_note` | Set targets and goals, and leave notes |

No tool logs food, deletes anything, or changes permissions. Those stay in the
app, where you can see what happened.

The numbers come from the app's own code (`src/lib/engine.ts`, and the server's
`src/lib/elite.js`). There is no second copy of the maths, so a tool result
cannot drift from your screen. Where the app cannot compute something yet, the
tool says so and returns no number. The adaptive TDEE, for example, needs 14
logged days and a 14-day weigh-in span. Below that it returns
`available: false` with your actual counts.

## Your data and your key

- **Remove an assistant at any time:** Settings → Elite → AI assistants →
  Remove. Its next request is refused. Nothing it logged is deleted. Those
  records stay labelled with its name. Targets it set stop applying, and yours
  are back in force.
- **Pausing Elite pauses every assistant.** They are refused with a message
  that says so, and nothing is deleted.
- **Deleting your synced copy** (Settings → Device sync) also removes every
  assistant.
- **Limits per assistant:** 500 reads a day. Its changes count toward the same
  60-a-day cap a trainer has. A change is also refused once your synced copy
  is 60% full, so your own sync always has room.
- **The key travels in the body of an HTTPS POST,** never in a URL. The server
  refuses a plaintext `http://` base URL for anything but loopback, because
  this is health data. It does not follow redirects either: a redirect would
  carry your key to a destination nobody checked.
- **The key is never logged.** Not to stderr and not into an error message.
  Anything that could carry it, such as a failed request or an exception from
  the network stack, is scrubbed on the way out.
- **Nothing is written to disk.** The server holds the last answer in memory
  for `MACROFORGE_CACHE_TTL_MS` and drops it after any change it makes.
- **No runtime dependencies.** Only Node's standard library runs in the process
  that touches your data. The MCP SDK is a devDependency, used by the tests.

### Environment variables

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
your assistant  --MCP/stdio-->  mcp/server.js  --HTTPS POST-->  /api/elite (agent.*)  -->  Upstash
                                      |
                                      +-- src/lib/engine.ts, src/lib/reminders.ts, src/lib/elite.js
```

`agent.summary` returns the same scoped summary a trainer gets, plus the meal
plan and shopping views if you ticked them. The writes go through the trainer
write path: the same compare-and-set on your synced copy, the same size budget
and the same daily cap, labelled "<name> (AI assistant)".

## Running the tests

```
cd mcp
npm install
npm test
```

`test/e2e.test.js` is the round trip. It runs the real `/api/elite` code over
an in-memory store on a real HTTP port, spawns this server as a child process,
and drives it with the official MCP SDK client. A key is made, used to read
and to log a workout, and then removed, and the same running server is
refused. The test also checks that every request was a `POST /api/elite` with
the key in the body, and that neither the key nor the sync code appears in a
tool result or in the server's stderr.

The app's own test suite (`npm test` in the repo root) does not include these,
so it keeps working without installing anything here.

## Not included

- **Not published to npm.** Run it from a checkout, where `mcp/` sits next to
  `src/` and picks up the app's code directly.
- **stdio only.** There is no hosted MCP endpoint. A local server keeps the key
  on your machine.
- **Dates default to the clock of the machine running this server.** If you log
  food in a different timezone, pass an explicit `date`.

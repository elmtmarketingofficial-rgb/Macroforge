# MacroForge MCP server

Connects MacroForge to whatever AI assistant you already use. It speaks the
[Model Context Protocol](https://modelcontextprotocol.io) over stdio, so any
MCP client can read your targets, your intake, your weight trend, your training
log and your plan — and answer questions about them with your real numbers
instead of a guess.

**Read-only.** It can look at your data. It cannot log a meal, change a target
or delete anything. That stays in the app, where you can see what happened.

## What it can answer

| Tool | What it returns |
|---|---|
| `macroforge_status` | Whether the connection works, what data exists, what the log covers |
| `macroforge_targets` | Daily protein/carb/fat targets and the calories they imply, plus fibre, sugar and water |
| `macroforge_daily_intake` | One day's food, totalled and by meal, against target — with that day's adherence score |
| `macroforge_weight_and_tdee` | Weigh-ins with MacroForge's smoothed trend line, and the adaptive TDEE |
| `macroforge_training_log` | Workouts, every set, per-exercise volume, and Epley e1RM — including all-time bests |
| `macroforge_adherence` | Per-day adherence across a range, with both averages |
| `macroforge_meal_plan` | The planned meals for a range, by day and meal slot |
| `macroforge_grocery_list` | The shopping list and pantry, plus what the plan needs |

Every number comes from `src/lib/engine.ts` and `src/lib/grocery.ts` — the same
functions the app itself renders from. There is no second copy of the maths, so
a tool result and your screen cannot drift apart.

Where the app cannot compute something yet, the tool says so and shows what it
is short of. The adaptive TDEE, for instance, needs 14 logged days and a 14-day
weigh-in span; below that it returns `available: false` with your actual counts
and **no TDEE number at all**, so an assistant has nothing to accidentally
present as fact.

## Setup

### 1. Turn on sync in MacroForge

Nothing is on a server until you ask for it. In the app: **Settings → Device
sync → create a sync code**. You get a 16-character code like
`ABCD-EFGH-JKMN-PQRS`. That code is the whole credential — treat it like a
password.

If you have never created one, MacroForge is entirely on your device and this
server has nothing to read. That is a working state, not a broken one: the
server will start and tell you so.

### 2. Point your assistant at the server

Every MCP client needs the same three things. Give it:

- **command** — the path to your `node` (Node 22.18 or newer)
- **args** — the path to `server.js` in this directory
- **env** — `MACROFORGE_SYNC_CODE`, set to your code

Most clients configure this with the same JSON:

```json
{
  "mcpServers": {
    "macroforge": {
      "command": "node",
      "args": ["/absolute/path/to/macroforge-v2/mcp/server.js"],
      "env": {
        "MACROFORGE_SYNC_CODE": "ABCD-EFGH-JKMN-PQRS"
      }
    }
  }
}
```

On Windows the path looks like
`C:\\Users\\you\\macroforge-v2\\mcp\\server.js` (escape the backslashes, or use
forward slashes).

Restart the client. It should list eight `macroforge_*` tools. Ask it
"what are my macro targets?" and check the answer against the app.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `MACROFORGE_SYNC_CODE` | — | Your sync code. Required. |
| `MACROFORGE_BASE_URL` | `https://macroforge.club` | Point at another deployment. Must be `https`, unless it is loopback for local development. |
| `MACROFORGE_TIMEOUT_MS` | `10000` | How long to wait for the sync endpoint. |
| `MACROFORGE_CACHE_TTL_MS` | `30000` | How long a snapshot is reused before revalidating. |

## Your data

- **Nothing new is stored anywhere.** The server reads the snapshot your app
  already syncs, holds it in memory for `MACROFORGE_CACHE_TTL_MS`, and writes
  nothing to disk. There is no cache file to find or delete.
- **Zero runtime dependencies.** Nothing but Node's own standard library runs
  in the process that touches your data. The MCP SDK is a devDependency, used
  by the tests to check compatibility, and is never loaded at runtime.
- **In transit it is TLS.** The server refuses a plaintext `http://` base URL
  for anything but loopback, because this is health data. It also does not
  follow redirects — a redirect would carry your sync code to a destination
  that was never checked.
- **Your sync code is never logged**, not to stderr and not into an error
  message. Anything that could carry it — a failed request URL, an exception
  from the network stack — is scrubbed on the way out.
- **Payloads are never logged.** The server's stderr carries the tool name and
  nothing from the response.
- **To disconnect:** remove the entry from your client's config. Your data is
  untouched.
- **To delete the synced copy:** in the app, **Settings → Device sync → delete
  the synced copy**. That wipes it from the server; your devices keep their own
  data. Deliberately not a tool — an assistant should not be able to destroy
  your history.

## Running the tests

```
cd mcp
npm install
npm test
```

106 tests. The interesting one is `test/e2e.test.js`: it stands up a stub of
`/api/sync`, spawns this server as a real child process, and drives it with the
official MCP SDK's own client. Compatibility is measured against the reference
implementation rather than asserted — and the same test checks that every
request it made was a `GET`, and that the sync code appears in neither a tool
result nor the server's stderr.

The app's own test suite (`npm test` in the repo root) does not include these,
so it keeps working without installing anything here.

## How it fits together

```
your assistant  --MCP/stdio-->  mcp/server.js  --GET-->  /api/sync  -->  Upstash
                                      |
                                      +-- src/lib/engine.ts, src/lib/grocery.ts
```

`api/sync.js` is the account-less device sync the app already uses. This server
is another reader of it — there is no second sync path, no account, and no new
storage.

## Not in v1

- **No write path.** No logging a meal, no editing targets, no deletion. The
  obvious next step, and deliberately a separate decision.
- **Not published to npm.** Run it from a checkout, where `mcp/` sits next to
  `src/` and picks up the engines directly. Publishing would need a build step
  and is a distribution decision, not an engineering one.
- **stdio transport only.** No hosted/remote MCP endpoint. A local server keeps
  the credential on the user's machine and adds nothing new to defend.
- **Dates default to the clock of the machine running this server.** If you log
  food in a different timezone, pass an explicit `date`.

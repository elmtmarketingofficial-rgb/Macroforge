#!/usr/bin/env node
/* MacroForge MCP server — read-only, stdio, no assistant hard-coded.
 *
 * Reads one sync code's snapshot through the endpoint the app already uses
 * (GET /api/sync) and exposes it as MCP tools, so whichever assistant the user
 * runs can answer questions about their own targets, intake, weight trend,
 * training and plan.
 *
 * Opt-in by construction: a MacroForge user who has never created a sync code
 * has nothing on the server, so this program has nothing to read and says so.
 * Turning sync off in the app turns this off with it.
 */
import process from 'node:process';
import { loadConfig } from './lib/config.js';
import { createSyncClient } from './lib/client.js';
import { TOOLS, callTool, todayISO } from './lib/tools.js';
import { createSession, serveStdio } from './lib/protocol.js';
import { redact, redactError } from './lib/redact.js';

const NAME = 'macroforge';
const VERSION = '0.1.0';
const MIN_NODE = [22, 18, 0];

/* Every byte of diagnostic output leaves through here, and it is scrubbed at
   this boundary rather than at each call site — a guarantee that depends on
   every caller remembering it is not a guarantee. Newlines are flattened so a
   client-supplied string cannot forge a log line. */
const logLine = (msg) => process.stderr.write(`[macroforge-mcp] ${redact(msg).replace(/[\r\n]+/g, ' ')}\n`);

/* stdout is the protocol channel: a stray console.log anywhere in the process,
   including inside a dependency, would corrupt the stream and the client would
   see a parse error. Console output is re-pointed at stderr before anything
   else runs, which also puts it through the scrubber above. */
console.log = (...a) => logLine(a.map(String).join(' '));
console.info = console.log;
console.debug = console.log;
console.warn = (...a) => logLine(a.map(String).join(' '));

function checkNode() {
  const [maj, min] = process.versions.node.split('.').map(Number);
  const [rmaj, rmin] = MIN_NODE;
  if (maj > rmaj || (maj === rmaj && min >= rmin)) return;
  logLine(
    `Node ${process.versions.node} is too old. This server runs the app's TypeScript engines directly, which ` +
    `needs Node ${MIN_NODE.join('.')} or newer (native type stripping and module.registerHooks).`,
  );
  process.exit(1);
}

const INSTRUCTIONS = [
  'MacroForge is a macro, meal-planning and training app. These tools read one user\'s synced data, read-only.',
  '',
  'Start with macroforge_status if anything comes back empty — it reports whether sync is on and what data exists.',
  'macroforge_targets gives the user\'s daily macro targets; macroforge_daily_intake measures a day against them.',
  'macroforge_weight_and_tdee, macroforge_training_log, macroforge_adherence, macroforge_meal_plan and',
  'macroforge_grocery_list cover the rest.',
  '',
  'Two things to respect when reporting these numbers:',
  '- The tools return "available: false" with the inputs that fell short instead of estimating. Say the app cannot',
  '  compute it yet; do not fill the gap with a number of your own.',
  '- Dates default to this machine\'s local date. If the user logs food in another timezone, pass an explicit date.',
  '',
  'There is no write path. To log food, change targets or delete the synced copy, the user does it in the app.',
].join('\n');

async function main() {
  checkNode();

  const config = loadConfig();
  if (!config.ok) logLine(`not configured: ${config.reason}`);
  else logLine(`reading ${config.baseUrl}/api/sync (sync code configured; not logged)`);

  const client = config.ok
    ? createSyncClient({ baseUrl: config.baseUrl, code: config.code, timeoutMs: config.timeoutMs, cacheTtlMs: config.cacheTtlMs })
    : null;

  const session = createSession({
    serverInfo: { name: NAME, version: VERSION },
    instructions: INSTRUCTIONS,
    tools: TOOLS,
    log: logLine,
    async callTool(name, args) {
      if (!config.ok) return { inputError: config.message };
      const snapshot = await client.read();
      return callTool(name, args, { snapshot, config, today: todayISO() });
    },
  });

  /* SIGINT/SIGTERM: drop the in-memory snapshot and go. Nothing was written to
     disk, so there is nothing else to clean up. */
  const shutdown = () => { if (client) client.forget(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await serveStdio({ session, input: process.stdin, output: process.stdout, log: logLine });
}

main().catch((err) => {
  logLine(`fatal: ${redactError(err)}`);
  process.exit(1);
});

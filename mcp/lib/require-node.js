/* Runs before anything else, and imports nothing.
 *
 * The rest of this package reaches the app's TypeScript engines through
 * native type stripping (Node 22.18) and module.registerHooks (Node 22.15).
 * On an older Node those are not a runtime check that can fail politely —
 * lib/app.js dies while the module graph is still linking, with
 * `registerHooks is not a function` or ERR_UNKNOWN_FILE_EXTENSION, before any
 * function body has run. ESM evaluates imports in order, so this file has to
 * be the first import in server.js and must pull in nothing itself. */
const MIN = [22, 18, 0];
const [major, minor] = String(process.versions.node).split('.').map(Number);

if (!(major > MIN[0] || (major === MIN[0] && minor >= MIN[1]))) {
  process.stderr.write(
    `[macroforge-mcp] Node ${process.versions.node} is too old. This server runs MacroForge's own TypeScript ` +
    `engines directly, which needs Node ${MIN.join('.')} or newer (native type stripping and ` +
    `module.registerHooks). Point your MCP client's "command" at a newer node.\n`,
  );
  process.exit(1);
}

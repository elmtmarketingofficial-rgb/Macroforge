// Checks chatgpt-plugin/ against OpenAI's submission limits (read 13 Dec 2026,
// developers.openai.com/plugins/deploy/submission) and packs it into
// chatgpt-plugin/dist/macroforge-<version>.zip with the files at the ZIP root.
//   node scripts/pack-chatgpt-plugin.mjs [--check]   (--check: validate only)
import { readFileSync, existsSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(root, 'chatgpt-plugin');
const plugin = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'));
const mcp = JSON.parse(readFileSync(join(dir, 'mcp.json'), 'utf8'));
const problems = [];
const need = (cond, msg) => { if (!cond) problems.push(msg); };

// the icons are the app's own (public/), copied in so the two never drift
mkdirSync(join(dir, 'assets'), { recursive: true });
copyFileSync(join(root, 'public/pwa-512.png'), join(dir, 'assets/logo.png'));
copyFileSync(join(root, 'public/pwa-192.png'), join(dir, 'assets/icon.png'));

need(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(plugin.name) && plugin.name.length <= 64, 'name: lowercase, hyphens, at most 64');
need(/^\d+\.\d+\.\d+$/.test(plugin.version || ''), 'version: semantic version');
need((plugin.keywords || []).length <= 25, 'keywords: at most 25');
const oa = (plugin.extensions || {})['com.openai'] || {};
const ui = oa.interface || {};
need(ui.displayName && ui.displayName.length <= 30, 'displayName: at most 30');
need(ui.shortDescription && ui.shortDescription.length <= 30, `shortDescription: at most 30 (${(ui.shortDescription || '').length})`);
need(ui.longDescription && ui.longDescription.length <= 4000, 'longDescription: at most 4000');
need(ui.developerName && ui.developerName.length <= 80, 'developerName: at most 80');
need(!!ui.category, 'category required');
need((ui.capabilities || []).length <= 20 && (ui.capabilities || []).every((c) => c.length <= 120), 'capabilities: at most 20 of 120');
for (const k of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) need(/^https:\/\/[^@\s]+$/.test(ui[k] || '') && ui[k].length <= 1024, `${k}: https, at most 1024`);
const prompts = [].concat(ui.defaultPrompt || []);
need(prompts.length <= 3 && prompts.every((p) => p.length <= 128 && !p.includes('@')) && new Set(prompts).size === prompts.length, 'defaultPrompt: up to 3 unique, 128 each, no @');
for (const k of ['composerIcon', 'logo']) need(ui[k] && ui[k].startsWith('./') && existsSync(join(dir, ui[k])), `${k}: ./ path to an included file`);
for (const k of ['logo', 'composerIcon']) {
  const b = readFileSync(join(dir, ui[k]));
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  need(w === h && w >= 48 && w <= 4096 && b.length <= 5 * 1024 * 1024, `${k}: square PNG 48..4096, at most 5 MiB (${w}x${h})`);
}
const tc = (oa.review || {}).test_cases || {};
need((tc.positive || []).length === 5, 'exactly 5 positive test cases');
need((tc.negative || []).length === 3, 'exactly 3 negative test cases');
for (const c of tc.positive || []) need(c.description && c.prompt && c.tools_triggered && c.expected_behavior, `positive case incomplete: ${c.description}`);
for (const c of tc.negative || []) need(c.description && c.prompt, `negative case incomplete: ${c.description}`);
const raw = JSON.stringify(plugin);
need(!/test_credentials|reviewer_instructions/.test(raw), 'no credentials or reviewer instructions in the package');
need(!/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/.test(raw.replace('ABCD-EFGH-JKLM-NPQR', '')), 'no real-looking sync code in the package');
const servers = Object.values(mcp.mcpServers || {});
need(servers.length === 1, 'exactly one MCP server');
const auth = (((servers[0] || {}).extensions || {})['com.openai'] || {}).auth || {};
need(auth.type === 'oauth' && /^https:/.test(auth.authorizationUrl || '') && /^https:/.test(auth.tokenUrl || '') && /^https:/.test(auth.registrationUrl || '') && auth.client && auth.client.mode === 'dcr', 'oauth with DCR and https endpoints');
need(!servers[0] || !servers[0].headers, 'no server headers');

if (problems.length) { console.log('NOT READY:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`ok: ${plugin.name} ${plugin.version}, 5 positive and 3 negative cases, ${ui.capabilities.length} capabilities`);
if (process.argv.includes('--check')) process.exit(0);

const out = join(dir, 'dist', `${plugin.name}-${plugin.version}.zip`);
mkdirSync(join(dir, 'dist'), { recursive: true });
rmSync(out, { force: true });
// entry names with forward slashes (Compress-Archive in Windows PowerShell 5.1 writes backslashes)
const entries = ['plugin.json', 'mcp.json', 'assets/logo.png', 'assets/icon.png'];
const ps = [
  'Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem',
  `$zip = [System.IO.Compression.ZipFile]::Open('${out}', 'Create')`,
  ...entries.map((e) => `[void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, '${join(dir, e)}', '${e}')`),
  '$zip.Dispose()',
].join('; ');
execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'inherit' });
console.log('packed', out);

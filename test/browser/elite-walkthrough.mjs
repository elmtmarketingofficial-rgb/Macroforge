// Browser walk-through of Elite against the Vite dev server. A manual check,
// not part of `vitest run` (see ELITE-VERIFY.md for how to run it).
//
//   PLAYWRIGHT_DIR=<folder whose node_modules has playwright> \
//     node test/browser/elite-walkthrough.mjs http://127.0.0.1:5199/ [screenshot dir]
//
// /api/elite and /api/sync are answered by the REAL server code (api/_elite-core.js,
// api/sync.js createSyncHandler) over the in-memory Redis from test/redis-mock.ts.
// The only fake is the model call (no Anthropic request is made).
// Browser contexts are devices: the member's phone, the trainer's phone, and
// later the member's second device. All names and data are made up.
//
// Round 2 adds: a trainer's edit and removals reaching the member's second
// device (read from that device's own IndexedDB), the "New from …" card, an
// AI-assistant key made in the app and used through the REAL mcp/server.js
// binary (spawned over stdio, talking HTTP to the same in-process server),
// removed in the app and refused afterwards, and the Elite admin screen.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import http from 'node:http';

const BASE = process.argv[2] || 'http://127.0.0.1:5199/';
const SHOTS = process.argv[3] || fileURLToPath(new URL('../../elite-screens/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });
const req = createRequire(process.env.PLAYWRIGHT_DIR ? join(process.env.PLAYWRIGHT_DIR, 'package.json') : import.meta.url);
const { chromium } = req('playwright'); // not a MacroForge dependency: set PLAYWRIGHT_DIR
const imp = (p) => import(new URL(`../../${p}`, import.meta.url).href);
const { createRedisMock, call } = await imp('test/redis-mock.ts');
const { createElite } = await imp('api/_elite-core.js');
const { createSyncHandler } = await imp('api/sync.js');

const mock = createRedisMock();
const modelCalls = [];
const ADMIN = 'made-up-admin-token';
const elite = createElite({
  redis: mock.redis,
  env: { ADMIN_TOKEN: ADMIN, ANTHROPIC_API_KEY: 'not-a-real-key' },
  callModel: async (p) => { modelCalls.push(p); return { text: 'Lead dinner with protein: chicken thighs and rice gets you most of the 40 g you still need.' }; },
  log: { error() {} },
});
const sync = createSyncHandler({ redis: mock.redis, configured: true, onDelete: (h) => elite.endMember(h) });

/* The same server instance on a real loopback port, for the MCP server binary
   (it refuses plaintext http anywhere but loopback). Every request is recorded. */
const mcpRequests = [];
const httpApi = http.createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  let out = { status: 404, body: { error: 'not found' } };
  let action = '';
  try {
    const body = JSON.parse(raw || '{}');
    action = String(body.action || '');
    if (req.method === 'POST' && req.url === '/api/elite') out = await elite.handle(body, { ip: '127.0.0.1' });
  } catch { out = { status: 400, body: { error: 'bad json' } }; }
  mcpRequests.push({ method: req.method, url: req.url, action, hasKey: /"key"\s*:/.test(raw) });
  res.writeHead(out.status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out.body ?? null));
});
await new Promise((r) => httpApi.listen(0, '127.0.0.1', r));
const API_URL = `http://127.0.0.1:${httpApi.address().port}`;

/* The real mcp/server.js, spawned as an MCP client would, driven with
   newline-delimited JSON-RPC over its stdin and stdout. */
function mcpServer(key) {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../../mcp/server.js', import.meta.url))], {
    env: { ...process.env, MACROFORGE_AGENT_KEY: key, MACROFORGE_BASE_URL: API_URL, MACROFORGE_CACHE_TTL_MS: '1', MACROFORGE_SYNC_CODE: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = ''; let stderr = ''; let n = 0;
  const waiting = new Map();
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id != null && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    }
  });
  p.stderr.on('data', (d) => { stderr += d; });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++n;
    const t = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), 15000);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const notify = (method, params = {}) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  const tool = async (name, args = {}) => {
    const m = await rpc('tools/call', { name, arguments: args });
    const r = m.result || {};
    const txt = r.content && r.content[0] ? r.content[0].text : '';
    let json = null; try { json = JSON.parse(txt); } catch {}
    return { isError: !!r.isError, text: txt, json };
  };
  return { rpc, notify, tool, stderr: () => stderr, close: () => p.kill() };
}

const apiLog = [];
const received = { member: [], trainer: [] }; // every response body each device got
let memberSyncCode = '';

const serveFor = (label) => async (route) => {
  const r = route.request();
  const u = new URL(r.url());
  let out = { status: 200, body: { ok: true } };
  try {
    const body = r.postData() ? JSON.parse(r.postData()) : undefined;
    if (u.pathname === '/api/elite') {
      if (body && body.action === 'member.redeem') memberSyncCode = body.code;
      out = await elite.handle(body || {}, { ip: '127.0.0.1' });
    } else if (u.pathname === '/api/sync') {
      out = await call(sync, { method: r.method(), query: Object.fromEntries(u.searchParams), headers: r.headers(), body });
    }
  } catch (e) { out = { status: 500, body: { error: String(e) } }; }
  apiLog.push(`${label}: ${r.method()} ${u.pathname}${body_action(r)} -> ${out.status}`);
  const json = JSON.stringify(out.body ?? null);
  (received[label] ||= []).push(json);
  await route.fulfill({ status: out.status, contentType: 'application/json', body: json });
};
function body_action(r) { try { const b = JSON.parse(r.postData() || '{}'); return b.action ? ` [${b.action}]` : ''; } catch { return ''; } }

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const errors = [];

const browser = await chromium.launch();
async function device(label) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.route('**/api/**', serveFor(label));
  // fonts come from Google; keep the run offline-safe
  await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label} console: ${m.text().slice(0, 200)}`); });
  return page;
}
const shot = async (page, name) => { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const closeModal = (page) => page.mouse.click(4, 4);
// textContent, not innerText: labels are uppercased by CSS, and innerText returns them
// uppercased, which made "Ask your coach" invisible to a check (found on the first run)
const text = (page) => page.evaluate(() => document.getElementById('root').textContent);
const openSettings = async (page) => { await page.getByTitle('Settings').click(); await page.waitForTimeout(200); };
const tab = (page, name) => page.getByRole('button', { name, exact: true }).first().click();
/* What a device actually holds: its own IndexedDB (src/storage.ts), not the screen. */
const held = (page, key) => page.evaluate((k) => new Promise((resolve) => {
  const open = indexedDB.open('macroforge', 1);
  open.onsuccess = () => {
    const get = open.result.transaction('kv', 'readonly').objectStore('kv').get(k);
    get.onsuccess = () => { try { resolve(JSON.parse(get.result || 'null')); } catch { resolve(null); } };
    get.onerror = () => resolve(null);
  };
  open.onerror = () => resolve(null);
}), key);
const titles = (list) => (list || []).map((w) => w && w.title);
const names = (list) => (list || []).map((g) => g && g.name);
const serverCopy = () => JSON.parse(mock.kv.get(mock.keys('mf:sync:').find((k) => k.endsWith(':data'))));

async function skipOnboarding(page, { targets } = {}) {
  await page.getByRole('button', { name: /Set it up/ }).click();
  if (targets) {
    await page.getByRole('button', { name: /I know my numbers/ }).click();
    const nums = page.locator('input[type=number]');
    await nums.nth(0).fill(String(targets[0])); await nums.nth(1).fill(String(targets[1])); await nums.nth(2).fill(String(targets[2]));
    await page.getByRole('button', { name: /Save targets/ }).click();
    await page.getByRole('button', { name: /Skip for now/ }).click(); // the "Your first week" step
    await page.getByRole('button', { name: /Stock my kitchen/ }).click();
    await page.getByRole('button', { name: /^Next$/ }).click();
  } else {
    await page.getByRole('button', { name: /Skip — I'll set them later/ }).click();
    await page.getByRole('button', { name: /Skip for now/ }).click(); // the "Your first week" step
    await page.getByRole('button', { name: /Start empty instead/ }).click();
  }
  await page.getByRole('button', { name: /Skip — set it up later/ }).click();
  await page.waitForTimeout(300);
}

try {
  /* ---------- trainer's phone: create a trainer account ---------- */
  const tp = await device('trainer');
  await tp.goto(BASE);
  await skipOnboarding(tp);
  await openSettings(tp);
  const st = await text(tp);
  check('Settings shows the Elite row and the trainer row', st.includes('Elite') && st.includes("I'm a personal trainer"));
  await shot(tp, '01-settings-rows');
  await tp.getByText("I'm a personal trainer").click();
  await tp.getByPlaceholder('e.g. Coach Dana').fill('Coach Dana');
  await tp.getByRole('button', { name: 'Create' }).click();
  await tp.getByText('Save your recovery key now').waitFor();
  const trainerCode = (await tp.locator('span', { hasText: /^TR-[A-Z0-9]{4}-[A-Z0-9]{4}$/ }).first().innerText()).trim();
  check('Trainer account created with a TR- code', /^TR-/.test(trainerCode), trainerCode);
  const storedKeys = mock.keys('mf:trainerkey:');
  check('Server stores only a hash of the trainer key', storedKeys.length === 1 && !JSON.stringify([...mock.kv.values()]).includes('TK-'));
  await shot(tp, '02-trainer-created');
  await closeModal(tp);

  /* ---------- member's phone: onboarding, a food and a weigh-in, NOT Elite ---------- */
  const mp = await device('member');
  await mp.goto(BASE);
  await skipOnboarding(mp, { targets: [150, 200, 60] });
  await mp.getByRole('button', { name: /Add food/ }).first().click();
  await mp.locator('button', { hasText: /Chicken/ }).first().click();
  await closeModal(mp);
  await tab(mp, 'Coach');
  await mp.locator('input[type=number]').first().fill('182');
  await mp.getByRole('button', { name: 'log', exact: true }).click();
  await mp.waitForTimeout(300);
  let ct = await text(mp);
  check('Control: a non-Elite Coach has no chat and no trainer card', !ct.includes('Ask your coach') && !ct.includes('From Coach'));
  await shot(mp, '03-member-coach-not-elite');

  /* ---------- admin mints a code; member redeems it in Settings → Elite ---------- */
  const minted = await elite.handle({ action: 'admin.mintCodes', token: ADMIN, count: 1 });
  const eliteCode = minted.body.codes[0];
  check('Admin mint returns a code', minted.status === 200 && /^EL-/.test(eliteCode));
  await openSettings(mp);
  await mp.getByText('Have an Elite code? Enter it here').click();
  await mp.getByPlaceholder('EL-ABCD-EFGH-JKMN').fill('EL-AAAA-BBBB-CCCC');
  await mp.getByRole('button', { name: 'Use code' }).click();
  await mp.waitForTimeout(400);
  ct = await text(mp);
  check('A wrong Elite code is refused', ct.includes('isn’t valid or has already been used'));
  check('A wrong Elite code does not switch sync on', mock.keys('mf:sync:').length === 0);
  await shot(mp, '04-elite-wrong-code');
  await mp.getByPlaceholder('EL-ABCD-EFGH-JKMN').fill(eliteCode.toLowerCase());
  await mp.getByRole('button', { name: 'Use code' }).click();
  await mp.getByText(/Elite is on/).waitFor();
  check('The real code turns Elite on', true);
  await mp.waitForTimeout(1500); // the first sync push
  check('Redeeming created device sync and pushed the data', mock.keys('mf:sync:').length === 2);
  await shot(mp, '05-elite-on');

  /* ---------- link the trainer ---------- */
  await mp.getByPlaceholder('TR-7K4P-9QX2').fill(trainerCode);
  await mp.getByRole('button', { name: /Find/ }).click();
  await mp.getByText('Link Coach Dana?').waitFor();
  await mp.getByPlaceholder('e.g. Sam R.').fill('Sam R.');
  ct = await text(mp);
  check('Before approving, the member sees the name and exactly what is shared', ct.includes('Link Coach Dana?') && ct.includes('Change: ') && ct.includes('See: ') && ct.includes('Not the foods you log'));
  await shot(mp, '06-link-approve');
  await mp.getByRole('button', { name: 'Approve' }).click();
  await mp.getByText('linked', { exact: false }).first().waitFor();
  await mp.waitForTimeout(300);
  ct = await text(mp);
  check('Linked: trainer listed with a Remove button', ct.includes('Coach Dana') && ct.includes('Remove'));
  await shot(mp, '07-linked');
  await closeModal(mp);

  /* ---------- trainer: client list, summary, writes ---------- */
  await openSettings(tp);
  await tp.getByText("I'm a personal trainer").click();
  await tp.getByText('Sam R.').waitFor();
  await shot(tp, '08-trainer-clients');
  await tp.getByText('Sam R.').click();
  await tp.getByText('Last 14 days').first().waitFor();
  const sumText = await text(tp);
  check('Trainer summary shows today vs targets and weight trend', sumText.includes('Today') && sumText.includes('kcal') && sumText.includes('182'));
  check('Trainer summary never names a logged food', !/chicken/i.test(sumText));
  await shot(tp, '09-trainer-client-summary');

  await tp.getByRole('button', { name: 'Log workout' }).first().click();
  await tp.getByPlaceholder('Session').fill('Leg day');
  await tp.getByPlaceholder('Exercise').fill('Back squat');
  const setNums = tp.locator('input[type=number]');
  for (let i = 0; i < 3; i++) { await setNums.nth(i * 2).fill('185'); await setNums.nth(i * 2 + 1).fill('5'); }
  await shot(tp, '10-trainer-log-workout-form');
  await tp.getByRole('button', { name: /Log workout$/ }).last().click();
  await tp.getByText(/Workout logged to Sam R./).waitFor();
  check('Trainer logged a workout', true);

  await tp.getByRole('button', { name: 'Targets & goals' }).click();
  const tn = tp.locator('input[type=number]');
  await tn.nth(0).fill('180'); await tn.nth(1).fill('220'); await tn.nth(2).fill('70');
  await tp.getByPlaceholder('Why, in a line (optional)').fill('Building phase');
  await tp.getByRole('button', { name: /Set targets/ }).click();
  await tp.getByText(/Targets set\./).waitFor();
  await tp.getByPlaceholder('e.g. Squat 225 for 5').fill('Squat 225 for 5');
  await tp.getByRole('button', { name: /Add goal/ }).click();
  await tp.getByText('Goal added.').waitFor();
  await tp.getByPlaceholder('Shown on their Coach tab').fill('Protein first at dinner.');
  await tp.getByRole('button', { name: /Add note/ }).click();
  await tp.getByText('Note added.').waitFor();
  await shot(tp, '11-trainer-targets-goal-note');

  await tp.getByRole('button', { name: 'Shopping' }).click();
  await tp.getByPlaceholder('e.g. Chicken thighs').fill('Greek yogurt');
  await tp.getByRole('button', { name: /Add to their list/ }).click();
  await tp.getByText(/Added to Sam R.’s shopping list/).waitFor();
  check('Trainer added a shopping item', true);
  await tp.getByRole('button', { name: 'Summary' }).click();
  await tp.waitForTimeout(500);
  await shot(tp, '12-trainer-summary-after-writes');
  await closeModal(tp);

  const { syncKeyOf } = await imp('api/_sync-core.js');
  const tAll = received.trainer.join('\n');
  check('Control: the scan sees trainer responses (his own code is in them) and the member code is a real sync code', tAll.includes(trainerCode) && /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(memberSyncCode), memberSyncCode.replace(/[A-Z0-9]/g, 'x'));
  check('No response to the trainer device carries the sync code or its storage hash', memberSyncCode && !tAll.includes(memberSyncCode) && !tAll.includes(syncKeyOf(memberSyncCode)), `${received.trainer.length} trainer responses scanned`);
  const stored = JSON.parse(mock.kv.get(mock.keys('mf:sync:').find((k) => k.endsWith(':data'))));
  check('Server copy: workout labelled loggedBy Coach Dana', stored.workouts.some((w) => w.loggedBy && w.loggedBy.name === 'Coach Dana'));
  check('Server copy: grocery labelled, source trainer', stored.groceries.some((g) => g.name === 'Greek yogurt' && g.source === 'trainer' && g.loggedBy));
  check('Server copy: 3 assignments, settings untouched by the trainer', stored.assignments.length === 3 && stored.settings.goals.protein === '150');

  /* ---------- member: reload pulls the trainer's work ---------- */
  await mp.reload();
  await mp.waitForTimeout(2500);
  await tab(mp, 'Coach');
  await mp.getByText(/Targets set by Coach Dana/).waitFor();
  ct = await text(mp);
  check('Coach uses the trainer targets, labelled with name and date', ct.includes('Targets set by Coach Dana') && ct.includes('180g protein'));
  check('Trainer goal and note show on the Coach', ct.includes('Squat 225 for 5') && ct.includes('Protein first at dinner.'));
  check('Elite member sees the chat', ct.includes('Ask your coach'));
  const NEWS = 'New from Coach Dana: a workout, a shopping item, new targets, a goal and a note';
  // the card's one line runs straight into its hint: nothing else (no title, no note text) is in it
  check('Round 2: Coach shows "New from Coach Dana" with what arrived, by kind only', ct.includes(NEWS + 'Workouts are on the Train tab'));
  await shot(mp, '13-member-coach-trainer-targets');

  await tab(mp, 'Today');
  await mp.waitForTimeout(300);
  ct = await text(mp);
  check('Today runs on the trainer targets (180 protein)', ct.includes('180'));
  check('Round 2: Today shows the same "New from" card', ct.includes(NEWS));
  await shot(mp, '13c-member-today-new-from');
  await mp.getByRole('button', { name: 'Got it' }).click();
  await mp.waitForTimeout(300);
  ct = await text(mp);
  const seenStamp = await mp.evaluate(() => localStorage.getItem('mf2_trainerSeen'));
  check('Round 2: one tap dismisses it, and the last-seen stamp is kept on the device', !ct.includes('New from') && !!seenStamp && !Number.isNaN(Date.parse(seenStamp)));
  await tab(mp, 'Coach');
  await mp.waitForTimeout(300);
  check('Round 2: dismissed on Today means gone from Coach too', !(await text(mp)).includes('New from'));
  await tab(mp, 'Today');
  await tab(mp, 'Train');
  await mp.waitForTimeout(300);
  ct = await text(mp);
  check('Train shows "Logged by Coach Dana"', ct.includes('Logged by Coach Dana'));
  await shot(mp, '14-member-train-logged-by');
  await tab(mp, 'Plan');
  await mp.waitForTimeout(300);
  const yog = mp.getByText('Greek yogurt').first();
  if (await yog.count()) await yog.scrollIntoViewIfNeeded();
  ct = await text(mp);
  check('Plan shopping list shows the trainer item with his name', ct.includes('Greek yogurt') && ct.includes('COACH DANA')); // the badge is uppercased in code, like the app's other list badges
  await shot(mp, '15-member-plan-shopping');

  /* ---------- the member's second device never opens Elite (review finding 2) ---------- */
  const mp2 = await device('member2');
  await mp2.goto(BASE);
  await skipOnboarding(mp2);
  let c2 = await text(mp2);
  check('Control: before joining, the second device shows no trainer', !c2.includes('Coach Dana'));
  await openSettings(mp2);
  await mp2.getByText('Device sync').first().click();
  await mp2.getByPlaceholder('ABCD-EFGH-JKMN-PQRS').fill(memberSyncCode);
  await mp2.getByRole('button', { name: 'link', exact: true }).click();
  await mp2.waitForTimeout(2500);
  await closeModal(mp2);
  await tab(mp2, 'Coach');
  await mp2.getByText(/Targets set by Coach Dana/).waitFor({ timeout: 8000 }).catch(() => {});
  c2 = await text(mp2);
  check('Second device: trainer targets and the chat appear without opening Elite', c2.includes('Targets set by Coach Dana') && c2.includes('Ask your coach'));
  await shot(mp2, '13b-second-device-coach');
  await openSettings(mp2);
  c2 = await text(mp2);
  check('Second device: privacy line says what the trainer sees', c2.includes('Coach Dana can see') && c2.includes('On — linked to Coach Dana'));
  await closeModal(mp2);

  /* ---------- round 2: the trainer corrects and removes what he added; every device follows ---------- */
  await openSettings(tp);
  await tp.getByText("I'm a personal trainer").click();
  await tp.getByText('Sam R.').click();
  await tp.getByText('Last 14 days').first().waitFor();
  // a second session and a second item, so there is something to remove
  await tp.getByRole('button', { name: 'Log workout' }).first().click();
  await tp.getByPlaceholder('Session').fill('Mobility');
  await tp.getByPlaceholder('Exercise').fill('Hip airplanes');
  await tp.locator('input[type=number]').nth(1).fill('8');
  await tp.getByRole('button', { name: /Log workout$/ }).last().click();
  await tp.getByText(/Workout logged to Sam R./).waitFor();
  await tp.getByRole('button', { name: 'Shopping' }).click();
  await tp.getByPlaceholder('e.g. Chicken thighs').fill('Cottage cheese');
  await tp.getByRole('button', { name: /Add to their list/ }).click();
  await tp.getByText(/Added to Sam R.’s shopping list/).waitFor();
  // control: the second device has both before anything is removed
  await mp2.reload();
  await mp2.waitForTimeout(2500);
  let w2 = await held(mp2, 'mf2_workouts'); let g2 = await held(mp2, 'mf2_groceries');
  check('Round 2 control: the second device holds the new session and item first', titles(w2).includes('Mobility') && names(g2).includes('Cottage cheese') && titles(w2).includes('Leg day'));

  await tp.getByRole('button', { name: 'Summary' }).click();
  await tp.locator('[data-your-workout]').first().waitFor();
  const st2 = await text(tp);
  check('Round 2: his summary lists the sessions he logged and his unticked items', st2.includes('Sessions you logged') && st2.includes('Your items still on their list') && (await tp.locator('[data-your-workout]').count()) === 2 && (await tp.locator('[data-your-item]').count()) === 2);
  await shot(tp, '12b-trainer-your-sessions-items');
  const legBefore = serverCopy().workouts.find((w) => w.title === 'Leg day');
  await tp.locator('[data-your-workout]', { hasText: 'Leg day' }).getByRole('button', { name: 'Edit' }).click();
  check('Round 2: Edit opens the form with what is on record', (await tp.getByPlaceholder('Session').inputValue()) === 'Leg day' && (await tp.getByPlaceholder('Exercise').first().inputValue()) === 'Back squat');
  await tp.getByPlaceholder('Session').fill('Leg day (corrected)');
  await shot(tp, '12c-trainer-edit-form');
  await tp.getByRole('button', { name: /Save changes/ }).click();
  await tp.getByText(/Workout updated on Sam R.’s Train tab/).waitFor();
  const legAfter = serverCopy().workouts.find((w) => w.id === legBefore.id);
  check('Round 2: the edit is on the server copy, re-stamped, original logging kept', legAfter.title === 'Leg day (corrected)' && !!legAfter.loggedBy.editedAt && legAfter.loggedBy.at === legBefore.loggedBy.at && legAfter.loggedBy.name === 'Coach Dana');
  const mob = tp.locator('[data-your-workout]', { hasText: 'Mobility' });
  await mob.locator('button').last().click();
  await mob.getByRole('button', { name: 'Tap again' }).click();
  await tp.getByText(/Workout removed from Sam R.’s Train tab/).waitFor();
  const cot = tp.locator('[data-your-item]', { hasText: 'Cottage cheese' });
  await cot.locator('button').click();
  await cot.getByRole('button', { name: 'Tap again' }).click();
  await tp.getByText(/Removed from Sam R.’s shopping list/).waitFor();
  await tp.waitForTimeout(500);
  await shot(tp, '12d-trainer-after-edit-remove');
  let sc = serverCopy();
  check('Round 2: server copy has the removals; the member’s other items stay', !titles(sc.workouts).includes('Mobility') && !names(sc.groceries).includes('Cottage cheese') && names(sc.groceries).includes('Greek yogurt'));
  await closeModal(tp);

  // the second device, then the first: both follow, and neither brings anything back
  await mp2.reload();
  await mp2.waitForTimeout(2500);
  w2 = await held(mp2, 'mf2_workouts'); g2 = await held(mp2, 'mf2_groceries');
  check('Round 2: the second device holds the corrected session and neither removed record', titles(w2).includes('Leg day (corrected)') && !titles(w2).includes('Leg day') && !titles(w2).includes('Mobility') && !names(g2).includes('Cottage cheese') && names(g2).includes('Greek yogurt'));
  await tab(mp2, 'Train');
  await mp2.waitForTimeout(300);
  check('Round 2: the second device’s Train tab shows the corrected title', (await text(mp2)).includes('Leg day (corrected)'));
  await shot(mp2, '14b-second-device-train-after-edit');
  await mp.reload();
  await mp.waitForTimeout(2500);
  const w1 = await held(mp, 'mf2_workouts'); const g1 = await held(mp, 'mf2_groceries');
  check('Round 2: the first device follows too', titles(w1).includes('Leg day (corrected)') && !titles(w1).includes('Mobility') && !names(g1).includes('Cottage cheese'));
  ct = await text(mp);
  check('Round 2: after "Got it", only what changed since shows: "an updated workout"', ct.includes('New from Coach Dana: an updated workout' + 'Workouts are on the Train tab'));
  await shot(mp, '13d-member-new-from-edit');
  await mp.getByRole('button', { name: 'Got it' }).click();
  // both devices sync again on a visit; the removals must still be gone afterwards
  await mp2.reload(); await mp2.waitForTimeout(2000);
  await mp.reload(); await mp.waitForTimeout(2000);
  sc = serverCopy();
  check('Round 2: removed stays removed after both devices have synced again', !titles(sc.workouts).includes('Mobility') && !names(sc.groceries).includes('Cottage cheese') && titles(sc.workouts).includes('Leg day (corrected)'));
  await mp2.context().close();

  /* ---------- chat ---------- */
  await tab(mp, 'Coach');
  await mp.getByPlaceholder('Ask anything about your food or training').fill('What should I eat tonight?');
  await mp.getByRole('button', { name: 'Send' }).click();
  await mp.getByText(/Lead dinner with protein/).waitFor();
  ct = await text(mp);
  check('Chat answers and counts down', ct.includes('39 of 40 messages left today.'));
  const sys = modelCalls[0]?.system || [];
  check('Model call: cached stable prompt first, member context second', sys.length === 2 && sys[0].cache_control?.type === 'ephemeral' && !sys[1].cache_control && sys[1].text.includes('Coach Dana'));
  await shot(mp, '16-member-chat');
  const qk = mock.keys('mf:chatq:')[0];
  mock.kv.set(qk, '40');
  await mp.getByPlaceholder('Ask anything about your food or training').fill('And tomorrow?');
  await mp.getByRole('button', { name: 'Send' }).click();
  await mp.getByText(/today’s 40 messages with the coach/).waitFor();
  ct = await text(mp);
  check('At the cap: plain message, question kept in the box, nothing sent', ct.includes('It resets tomorrow') && (await mp.getByPlaceholder('Ask anything about your food or training').inputValue()) === 'And tomorrow?' && modelCalls.length === 1);
  await shot(mp, '17-member-chat-cap');
  mock.kv.set(qk, '1');

  /* ---------- member overrides; newest wins ---------- */
  await mp.locator('text=Set by Coach Dana').first().scrollIntoViewIfNeeded().catch(() => {});
  const proteinTarget = mp.locator('input[type=number]').nth(1);
  await proteinTarget.fill('165');
  await mp.waitForTimeout(500);
  ct = await text(mp);
  check('Member override: own targets now in force, trainer\'s offered back', ct.includes('Coach Dana’s targets') && ct.includes('Use Coach Dana’s'));
  await mp.evaluate(() => window.scrollTo(0, 0));
  await shot(mp, '18-member-override');
  await mp.getByRole('button', { name: /Use Coach Dana’s/ }).click();
  await mp.waitForTimeout(300);
  ct = await text(mp);
  check('"Use Coach Dana’s" puts the trainer targets back', ct.includes('Targets set by Coach Dana'));

  /* ---------- round 2: an AI assistant the member connects, used through the real mcp/ server ---------- */
  // assistants live in Settings → AI assistants; a key is under "Other assistants (advanced)"
  await openSettings(mp);
  await mp.getByText('AI assistants', { exact: true }).click();
  await mp.waitForTimeout(400);
  await mp.locator('[data-advanced]').click();
  await mp.getByRole('button', { name: /Make a key/ }).click();
  await mp.getByPlaceholder('e.g. Claude Desktop').fill('Claude Desktop');
  ct = await text(mp);
  check('Round 2: the key form offers 9 permissions, the plan, the list and "Plan your week" among them, none ticked', (await mp.locator('[data-agent-scope]').count()) === 9 && ct.includes('Your meal plan') && ct.includes('Your shopping list and pantry') && ct.includes('Plan your week') && (await mp.locator('[data-agent-scope][aria-checked="true"]').count()) === 0 && !ct.includes('Claude Desktop (AI assistant) can'));
  for (const s of ['see_food', 'see_training', 'log_workouts']) await mp.locator(`[data-agent-scope="${s}"]`).click();
  ct = await text(mp);
  check('Round 2: before making the key, the member reads exactly what it will get', ct.includes('Claude Desktop (AI assistant) can see your daily food totals and targets and your workouts'));
  await shot(mp, '24-member-connect-assistant');
  await mp.getByRole('button', { name: /Make the key/ }).click();
  await mp.locator('[data-agent-key]').waitFor();
  const agentKey = (await mp.locator('[data-agent-key]').innerText()).trim();
  check('Round 2: the key is shown once, in the AK- format', /^AK(-[A-Z0-9]{4}){7}$/.test(agentKey), agentKey.replace(/[A-Z0-9]/g, 'x'));
  const kvAll = JSON.stringify([...mock.kv.entries()]) + JSON.stringify([...mock.sets.entries()].map(([k, v]) => [k, [...v]]));
  check('Round 2: the server keeps only a hash of the key', mock.keys('mf:agentkey:').length === 1 && !kvAll.includes(agentKey) && !kvAll.includes(agentKey.slice(3)));
  await shot(mp, '25-member-assistant-key-once');

  const mcp = mcpServer(agentKey);
  const init = await mcp.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'walkthrough', version: '1' } });
  mcp.notify('notifications/initialized');
  check('Round 2 MCP: the real server binary completes the handshake', init.result && init.result.serverInfo && init.result.serverInfo.name === 'macroforge');
  const listed = ((await mcp.rpc('tools/list')).result.tools || []).map((t) => t.name);
  check('Round 2 MCP: the reads, plus only the write the member ticked', listed.includes('macroforge_targets') && listed.includes('macroforge_log_workout') && !listed.includes('macroforge_set_targets') && !listed.includes('macroforge_add_to_shopping_list'));
  const tg = await mcp.tool('macroforge_targets');
  check('Round 2 MCP: targets are the ones the member’s Coach uses (Coach Dana’s 180 g protein)', !tg.isError && tg.json && tg.json.dailyTargets.protein === 180);
  const plan = await mcp.tool('macroforge_meal_plan');
  check('Round 2 MCP: a view the member did not tick says "not shared"', plan.json && plan.json.shared === false && plan.json.missingPermission === 'see_plan');
  const logged = await mcp.tool('macroforge_log_workout', { title: 'Rowing intervals', exercises: [{ name: 'Row erg', sets: [{ weight: 0, reps: 10 }] }] });
  check('Round 2 MCP: the assistant logs a workout it was allowed to', !logged.isError && logged.json && logged.json.logged === true);
  const rowRec = serverCopy().workouts.find((w) => w.title === 'Rowing intervals');
  check('Round 2: on the server copy, labelled as the assistant', !!rowRec && rowRec.loggedBy.name === 'Claude Desktop (AI assistant)' && rowRec.loggedBy.agent === true);
  check('Round 2 MCP: every request was POST /api/elite with the key in the body, never in the URL', mcpRequests.length >= 4 && mcpRequests.every((r) => r.method === 'POST' && r.url === '/api/elite' && r.hasKey && r.action.startsWith('agent.')), `${mcpRequests.length} requests`);
  check('Round 2 MCP: the key and the sync code are not in its log', mcp.stderr().includes('not logged') && !mcp.stderr().includes(agentKey) && !mcp.stderr().includes(memberSyncCode));
  await closeModal(mp);
  await mp.reload();
  await mp.waitForTimeout(2500);
  ct = await text(mp);
  check('Round 2: the member’s card names the assistant', ct.includes('New from Claude Desktop (AI assistant): a workout'));
  await shot(mp, '26-member-new-from-assistant');
  await mp.getByRole('button', { name: 'Got it' }).click();
  await tab(mp, 'Train');
  await mp.waitForTimeout(300);
  check('Round 2: Train shows it as logged by the assistant', (await text(mp)).includes('Logged by Claude Desktop (AI assistant)'));
  await openSettings(mp);
  ct = await text(mp);
  check('Round 2: the privacy line covers the assistant', ct.includes('Claude Desktop (AI assistant) can see'));

  // the member removes it in the app; the same running MCP server is refused
  await mp.getByText('AI assistants', { exact: true }).click();
  await mp.waitForTimeout(400);
  const agentRow = mp.locator('[data-agent-row]');
  await agentRow.getByRole('button', { name: /Remove/ }).click();
  await agentRow.getByRole('button', { name: /Tap again/ }).click();
  await mp.getByText('None yet.', { exact: true }).waitFor();
  check('Round 2: removed in the app, and gone from the server', mock.keys('mf:agentkey:').length === 0);
  await shot(mp, '27-member-assistant-removed');
  await closeModal(mp);
  await new Promise((r) => setTimeout(r, 20));
  const refused = await mcp.tool('macroforge_targets');
  check('Round 2 MCP: after removal the same server is refused, and says why', refused.isError && /removed this assistant/.test(refused.text));
  const relisted = ((await mcp.rpc('tools/list')).result.tools || []).map((t) => t.name);
  check('Round 2 MCP: and its write tool is no longer offered', !relisted.includes('macroforge_log_workout'));
  mcp.close();

  /* ---------- round 2: the Elite admin screen (developer mode only) ---------- */
  const spare = await elite.handle({ action: 'trainer.create', name: 'Coach Spare' }, { ip: '127.0.0.9' });
  const ap = await device('admin');
  await ap.goto(BASE);
  await skipOnboarding(ap);
  await openSettings(ap);
  check('Control: without the developer token there is no Elite admin row', !(await text(ap)).includes('Elite admin'));
  await closeModal(ap);
  await ap.goto(BASE + '#admin=' + ADMIN);
  await ap.reload();
  await ap.waitForTimeout(800);
  await openSettings(ap);
  await ap.getByText('Elite admin').click();
  await ap.locator('[data-code-row]').first().waitFor();
  let at = await text(ap);
  check('Round 2 admin: the codes minted are listed, the member’s as Active', (await ap.locator('[data-code-row]').count()) === 1 && at.includes('Active'));
  const nf = ap.locator('input[type=number]');
  await nf.nth(0).fill('2'); await nf.nth(1).fill('30');
  await ap.getByRole('button', { name: /Make codes/ }).click();
  await ap.locator('[data-minted-code]').nth(1).waitFor();
  const newCodes = await ap.locator('[data-minted-code]').allInnerTexts();
  await ap.waitForTimeout(500);
  const rowsText = (await ap.locator('[data-code-row]').allInnerTexts()).join('\n');
  check('Round 2 admin: mint shows 2 codes once; the list has 3 rows and never a plaintext code', newCodes.length === 2 && newCodes.every((c) => /^EL-/.test(c)) && (await ap.locator('[data-code-row]').count()) === 3 && !/EL-/.test(rowsText) && (rowsText.match(/Not used yet/g) || []).length === 2);
  await shot(ap, '28-admin-codes');
  const activeRow = ap.locator('[data-code-row]', { hasText: 'Active' });
  await activeRow.getByRole('button', { name: /Pause/ }).click();
  await ap.locator('[data-code-row]', { hasText: 'Paused' }).waitFor();
  const paused1 = await elite.handle({ action: 'member.status', code: memberSyncCode });
  check('Round 2 admin: Pause pauses the member’s Elite', paused1.body.elite.active === false && paused1.body.elite.paused === true);
  await ap.locator('[data-code-row]', { hasText: 'Paused' }).getByRole('button', { name: /Resume/ }).click();
  await ap.locator('[data-code-row]', { hasText: 'Active' }).waitFor();
  const resumed1 = await elite.handle({ action: 'member.status', code: memberSyncCode });
  check('Round 2 admin: Resume brings it back, still open-ended', resumed1.body.elite.active === true && resumed1.body.elite.until === null);
  at = await text(ap);
  check('Round 2 admin: trainers listed with client counts', at.includes('Coach Dana') && at.includes('1 client ·') && at.includes('Coach Spare') && at.includes('0 clients'));
  const spareRow = ap.locator(`[data-trainer-row="${spare.body.trainer.code}"]`);
  await spareRow.getByRole('button', { name: /Remove/ }).click();
  await spareRow.getByRole('button', { name: /Tap again/ }).click();
  await spareRow.waitFor({ state: 'detached' });
  check('Round 2 admin: Remove deletes that trainer, and only him', mock.keys('mf:trainer:').length === 1 && (await ap.locator('[data-trainer-row]').count()) === 1);
  await shot(ap, '29-admin-trainers');
  await ap.context().close();

  /* ---------- privacy copy with a trainer linked ---------- */
  await openSettings(mp);
  ct = await text(mp);
  check('Settings says what the trainer sees', ct.includes('Coach Dana can see'));
  await mp.locator('text=Coach Dana can see').last().scrollIntoViewIfNeeded();
  await shot(mp, '19-member-settings-access-line');
  await closeModal(mp);

  /* ---------- Elite lapses: trainer paused, nothing deleted ---------- */
  const lapse = await elite.handle({ action: 'admin.setElite', token: ADMIN, eliteCode, active: false });
  check('Admin can pause Elite', lapse.status === 200 && lapse.body.elite.active === false);
  await openSettings(tp);
  await tp.getByText("I'm a personal trainer").click();
  await tp.getByText('Elite paused — access paused').waitFor();
  await tp.getByText('Sam R.').click();
  await tp.waitForTimeout(600);
  ct = await text(tp);
  check('Trainer sees the pause, not the data', ct.includes('membership is paused') && !ct.includes('Last 14 days') && !ct.includes('Targets & goals'));
  await shot(tp, '20-trainer-paused');
  await tp.getByRole('button', { name: /All clients/ }).click();
  await closeModal(tp);
  await mp.reload();
  await mp.waitForTimeout(2500);
  await tab(mp, 'Coach');
  await mp.waitForTimeout(300);
  ct = await text(mp);
  check('Paused member: no chat, no trainer card, own targets back', !ct.includes('Ask your coach') && !ct.includes('Targets set by Coach Dana'));
  const after = JSON.parse(mock.kv.get(mock.keys('mf:sync:').find((k) => k.endsWith(':data'))));
  check('Nothing deleted on lapse', after.assignments.length === 3 && after.workouts.some((w) => w.loggedBy));
  await shot(mp, '21-member-paused-coach');
  await elite.handle({ action: 'admin.setElite', token: ADMIN, eliteCode, active: true });

  /* ---------- member removes the trainer; trainer deletes his account ---------- */
  await mp.reload();
  await mp.waitForTimeout(2000);
  await openSettings(mp);
  await mp.getByText(/On — linked to Coach Dana/).click();
  await mp.getByRole('button', { name: /Remove/ }).first().click();
  await mp.getByRole('button', { name: /Tap again/ }).click();
  await mp.getByText('No trainer linked yet.').waitFor();
  check('Member unlinked the trainer', mock.keys('mf:link:').length === 0);
  await shot(mp, '22-member-unlinked');
  await closeModal(mp);
  await openSettings(tp);
  await tp.getByText("I'm a personal trainer").click();
  await tp.getByText('No clients yet.').waitFor();
  check('Trainer list is empty after the member unlinked', true);
  await tp.getByRole('button', { name: 'Delete trainer account' }).click();
  await tp.getByRole('button', { name: /Tap again — deletes account/ }).click();
  await tp.getByPlaceholder('e.g. Coach Dana').waitFor();
  check('Trainer account deleted on the server', mock.keys('mf:trainer').length === 0);
  const kept = JSON.parse(mock.kv.get(mock.keys('mf:sync:').find((k) => k.endsWith(':data'))));
  check('Member keeps everything the trainer added', kept.assignments.length === 3 && kept.groceries.some((g) => g.name === 'Greek yogurt'));
  await shot(tp, '23-trainer-deleted');

  /* ---------- an Elite answer that lands after "Clear this device" writes nothing back (privacy leftover, 13 Dec 2026) ---------- */
  const raceCode = (await elite.handle({ action: 'admin.mintCodes', token: ADMIN, count: 1 })).body.codes[0];
  const rp = await device('racer');
  await rp.goto(BASE);
  await skipOnboarding(rp);
  let releaseRedeem; const redeemRelease = new Promise((r) => { releaseRedeem = r; });
  let redeemHeld; const redeemArrived = new Promise((r) => { redeemHeld = r; });
  await rp.route('**/api/elite', async (route) => {
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* not ours */ }
    if (body.action !== 'member.redeem') return route.fallback();
    const out = await elite.handle(body, { ip: '127.0.0.1' });
    apiLog.push(`racer: POST /api/elite [member.redeem] -> ${out.status} (held)`);
    redeemHeld(out);
    await redeemRelease;
    await route.fulfill({ status: out.status, contentType: 'application/json', body: JSON.stringify(out.body ?? null) });
  });
  const syncKeysBeforeRace = mock.keys('mf:sync:').length;
  await openSettings(rp);
  await rp.getByText('Have an Elite code? Enter it here').click();
  await rp.getByPlaceholder('EL-ABCD-EFGH-JKMN').fill(raceCode);
  await rp.getByRole('button', { name: 'Use code' }).click();
  const raceAnswer = await redeemArrived;
  check('Race: the server redeemed the code, and its answer is held on the way back', raceAnswer.status === 200 && raceAnswer.body.elite && raceAnswer.body.elite.active === true);
  await closeModal(rp);
  await rp.waitForTimeout(300);
  if (!(await rp.getByRole('button', { name: /Clear this device/ }).isVisible())) await openSettings(rp);
  await rp.getByRole('button', { name: /Clear this device/ }).click();
  await rp.getByRole('button', { name: 'Clear this device', exact: true }).click();
  await rp.waitForTimeout(800);
  const racerCallsBefore = apiLog.filter((l) => l.startsWith('racer:')).length;
  releaseRedeem();
  await rp.waitForTimeout(6000); // past the first upload's 2.5 s wait and the push debounce
  const racerAfter = apiLog.filter((l) => l.startsWith('racer:')).slice(racerCallsBefore).filter((l) => /\/api\/(sync|elite)/.test(l) && !l.endsWith('(held)'));
  const raceSync = await rp.evaluate(() => new Promise((resolve) => {
    const o = indexedDB.open('macroforge', 1);
    o.onsuccess = () => { const g = o.result.transaction('kv', 'readonly').objectStore('kv').get('mf2_sync'); g.onsuccess = () => { try { resolve(JSON.parse(g.result || 'null')); } catch { resolve(null); } }; g.onerror = () => resolve(null); };
    o.onerror = () => resolve(null);
  }));
  const racePending = await rp.evaluate(() => localStorage.getItem('mf2_elitePending'));
  check('Race: the late answer switched nothing back on: no sync link, no pending code, no sync upload, no status check', raceSync === null && racePending === null && mock.keys('mf:sync:').length === syncKeysBeforeRace && racerAfter.length === 0, JSON.stringify({ sync: raceSync && 'linked', pending: !!racePending, calls: racerAfter }));
  await shot(rp, '28-elite-answer-after-clear');
} catch (e) {
  check('walk-through completed without a stuck step', false, String(e && e.message || e).split('\n')[0]);
}
await browser.close();
httpApi.close();
console.log('\nAPI calls:'); console.log(apiLog.join('\n'));
console.log('\nPage errors:', errors.length ? '\n' + errors.join('\n') : 'none');
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

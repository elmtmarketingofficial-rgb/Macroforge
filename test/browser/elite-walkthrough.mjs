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
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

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
      out = await call(sync, { method: r.method(), query: Object.fromEntries(u.searchParams), body });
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

async function skipOnboarding(page, { targets } = {}) {
  await page.getByRole('button', { name: /Set it up/ }).click();
  if (targets) {
    await page.getByRole('button', { name: /I know my numbers/ }).click();
    const nums = page.locator('input[type=number]');
    await nums.nth(0).fill(String(targets[0])); await nums.nth(1).fill(String(targets[1])); await nums.nth(2).fill(String(targets[2]));
    await page.getByRole('button', { name: /Save targets/ }).click();
    await page.getByRole('button', { name: /Stock my kitchen/ }).click();
    await page.getByRole('button', { name: /^Next$/ }).click();
  } else {
    await page.getByRole('button', { name: /Skip — I'll set them later/ }).click();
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
  await shot(mp, '13-member-coach-trainer-targets');

  await tab(mp, 'Today');
  await mp.waitForTimeout(300);
  ct = await text(mp);
  check('Today runs on the trainer targets (180 protein)', ct.includes('180'));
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
} catch (e) {
  check('walk-through completed without a stuck step', false, String(e && e.message || e).split('\n')[0]);
}
await browser.close();
console.log('\nAPI calls:'); console.log(apiLog.join('\n'));
console.log('\nPage errors:', errors.length ? '\n' + errors.join('\n') : 'none');
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

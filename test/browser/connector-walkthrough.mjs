// Browser walk-through of the hosted connector against the Vite dev server: the
// approval page (connect.html) and Settings → AI assistants. A manual check,
// not part of `vitest run` (CONNECTOR-VERIFY.md says how to run it).
//
//   PLAYWRIGHT_DIR=<folder whose node_modules has playwright> \
//     node test/browser/connector-walkthrough.mjs http://127.0.0.1:5197/ [screenshot dir]
//
// Start Vite FROM THIS FOLDER first (npx vite --port 5197 --strictPort --host 127.0.0.1),
// or Tailwind is not loaded and the screenshots are unstyled.
//
// /api/*, /oauth/*, /mcp and /.well-known/* are answered by the REAL handler
// (api/elite.js → api/_connector.js + api/_elite-core.js, api/sync.js) over the
// in-memory Redis, behind vercel.json's own rewrites (test/vercel-emulator.js).
// The assistants' return addresses (claude.ai, chatgpt.com, and a look-alike)
// are answered by a stub inside the browser context: nothing leaves this
// machine, and every request the browser makes is recorded and checked.
// All names, codes and data are made up.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:5197/';
const ORIGIN = new URL(BASE).origin;
const SHOTS = process.argv[3] || fileURLToPath(new URL('../../connector-screens/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });
const req = createRequire(process.env.PLAYWRIGHT_DIR ? join(process.env.PLAYWRIGHT_DIR, 'package.json') : import.meta.url);
const { chromium } = req('playwright'); // not a MacroForge dependency: set PLAYWRIGHT_DIR
const imp = (p) => import(new URL(`../../${p}`, import.meta.url).href);
const { createRedisMock } = await imp('test/redis-mock.ts');
const { createElite } = await imp('api/_elite-core.js');
const { createEliteHandler } = await imp('api/elite.js');
const { createSyncHandler } = await imp('api/sync.js');
const { createVercel } = await imp('test/vercel-emulator.js');

const ADMIN = 'made-up-admin-token';
const logs = [];
const log = { error: (...a) => logs.push(a.map(String).join(' ')) };
function server(extraEnv = {}) {
  const mock = createRedisMock();
  const env = { ADMIN_TOKEN: ADMIN, CONNECTOR_ORIGIN: ORIGIN, ...extraEnv };
  const elite = createElite({ redis: mock.redis, env, log });
  const handler = createEliteHandler({ redis: mock.redis, configured: true, env, log, elite });
  const sync = createSyncHandler({ redis: mock.redis, configured: true, onDelete: (h) => elite.endMember(h) });
  return { mock, elite, dispatch: createVercel({ '/api/elite': handler, '/api/sync': sync }) };
}
const open = server(); // the default: every member
const eliteOnly = server({ ASSISTANTS_NEED_ELITE: 'true' });

const CLAUDE_CB = 'https://claude.ai/api/mcp/auth_callback';
const CHATGPT_CB = 'https://chatgpt.com/connector_platform_oauth_redirect';
const pkce = () => { const verifier = randomBytes(48).toString('base64url'); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }; };

/* An assistant's server: registers, then builds the authorize link. The
   browser's first hop (/oauth/authorize → 302 /connect#t=…) is followed here
   through the same handler, because Vite serves the page as /connect.html
   (vercel.json rewrites /connect to it in production; a unit test checks that). */
async function startConnection(srv, { name, redirect }) {
  const reg = await srv.dispatch({ method: 'POST', url: '/oauth/register', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: 'none' }) });
  const client = JSON.parse(reg.body);
  const p = pkce();
  const state = `st-${randomBytes(4).toString('hex')}`;
  const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: p.challenge, code_challenge_method: 'S256', state, resource: `${ORIGIN}/mcp` });
  const a = await srv.dispatch({ method: 'GET', url: `/oauth/authorize?${q}` });
  const loc = new URL(a.headers.location);
  if (loc.pathname !== '/connect') throw new Error(`authorize went to ${loc}`);
  return { client, p, state, redirect, pageUrl: `${BASE}connect.html${loc.hash}` };
}
async function exchange(srv, conn, code) {
  const r = await srv.dispatch({ method: 'POST', url: '/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: conn.redirect, code_verifier: conn.p.verifier, client_id: conn.client.client_id, resource: `${ORIGIN}/mcp` }).toString() });
  return { status: r.status, body: JSON.parse(r.body) };
}
async function mcp(srv, bearer, method, params = {}) {
  const r = await srv.dispatch({ method: 'POST', url: '/mcp', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: r.status, body: r.body ? JSON.parse(r.body) : null };
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const errors = [];
const outside = []; // every request to anything but the dev server, by host
const landed = []; // where the browser was sent back to
const bad = []; // responses of 400 and up, by path
const failedReq = []; // requests the route blocked

const browser = await chromium.launch();
async function device(label, srv, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.route('**/*', async (route) => {
    const r = route.request();
    const u = new URL(r.url());
    // the app's usage counter is its own function, not under test here
    if (u.origin === ORIGIN && u.pathname === '/api/track') return route.fulfill({ status: 204, body: '' });
    if (u.origin === ORIGIN && /^\/(api|oauth|mcp|\.well-known)(\/|$)/.test(u.pathname)) {
      const out = await srv.dispatch({ method: r.method(), url: u.pathname + u.search, headers: await r.allHeaders(), body: r.postData() || '' });
      return route.fulfill({ status: out.status, headers: out.headers, body: out.body });
    }
    if (u.origin === ORIGIN) return route.continue();
    outside.push(`${label}: ${u.host}`);
    if (u.host === 'fonts.googleapis.com' || u.host === 'fonts.gstatic.com') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (r.isNavigationRequest()) {
      landed.push({ label, url: u.toString() });
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stub</title><body style="background:#fff;font:16px system-ui">Stub for the assistant’s own page (not requested from the internet).</body>' });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label} console: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`${label}: ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  page.on('requestfailed', (r) => failedReq.push(`${label}: ${new URL(r.url()).host}${new URL(r.url()).pathname}`));
  return page;
}
const shot = async (page, name, full = false) => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); };
const text = (page) => page.evaluate(() => document.body.textContent);
const held = (page, key) => page.evaluate((k) => new Promise((resolve) => {
  const o = indexedDB.open('macroforge', 1);
  o.onsuccess = () => {
    const get = o.result.transaction('kv', 'readonly').objectStore('kv').get(k);
    get.onsuccess = () => { try { resolve(JSON.parse(get.result || 'null')); } catch { resolve(null); } };
    get.onerror = () => resolve(null);
  };
  o.onerror = () => resolve(null);
}), key);
const lastLanding = (label) => [...landed].reverse().find((x) => x.label === label);
const noJargon = (s) => !/\bMCP\b|OAuth/i.test(s);

async function skipOnboarding(page) {
  await page.getByRole('button', { name: /Set it up/ }).click();
  await page.getByRole('button', { name: /I know my numbers/ }).click();
  const nums = page.locator('input[type=number]');
  await nums.nth(0).fill('160'); await nums.nth(1).fill('220'); await nums.nth(2).fill('60');
  await page.getByRole('button', { name: /Save targets/ }).click();
  await page.getByRole('button', { name: /Skip for now/ }).click();
  await page.getByRole('button', { name: /Stock my kitchen/ }).click();
  await page.getByRole('button', { name: /^Next$/ }).click();
  await page.getByRole('button', { name: /Skip — set it up later/ }).click();
  await page.waitForTimeout(300);
}
const openAssistants = async (page) => {
  await page.getByTitle('Settings').click();
  await page.waitForTimeout(200);
  await page.getByText('AI assistants', { exact: true }).click();
  await page.waitForTimeout(400);
};
const closeModal = (page) => page.mouse.click(4, 4);

try {
  /* ---------- the member's phone: no Elite, AI assistants in Settings ---------- */
  const phone = await device('phone', open);
  await phone.goto(BASE);
  await skipOnboarding(phone);
  await phone.getByTitle('Settings').click();
  await phone.waitForTimeout(200);
  const settingsText = await text(phone);
  check('Settings shows "AI assistants" to a member without Elite', settingsText.includes('AI assistants') && settingsText.includes('Connect Claude or ChatGPT'));
  await shot(phone, '01-settings-ai-assistants-row');
  await phone.getByText('AI assistants', { exact: true }).click();
  await phone.waitForTimeout(300);
  // the dialog fades in; a fixed wait alone failed this once on a slow run (13 Dec)
  await phone.getByText('Turn on device sync').first().waitFor({ timeout: 3000 }).catch(() => {});
  check('Without sync, the screen says sync comes first', (await text(phone)).includes('Turn on device sync'));
  await shot(phone, '02-assistants-needs-sync');
  await phone.getByRole('button', { name: 'Turn on device sync' }).click();
  await phone.getByText('Connect Claude or ChatGPT', { exact: true }).waitFor({ timeout: 10000 });
  await phone.waitForTimeout(2800); // the first upload, then the status refresh
  const a1 = await text(phone);
  check('The screen leads with the link and its Copy button', a1.includes('https://macroforge.club/mcp') && (await phone.getByRole('button', { name: 'Copy' }).count()) === 1);
  check('Three steps each for Claude and ChatGPT', (await phone.locator('[data-connect-card] ol').count()) === 2 && (await phone.locator('[data-connect-card] ol >> li').count()) === 6);
  check('No "MCP" or "OAuth" in what the member reads', noJargon(a1));
  await shot(phone, '03-assistants-connect-card', true);
  await phone.locator('[data-advanced]').click();
  await phone.waitForTimeout(200);
  const a2 = await text(phone);
  check('The key route sits under "Other assistants (advanced)"', a2.includes('Other assistants (advanced)') && a2.includes('Make a key'));
  check('Still no "MCP" or "OAuth" with the advanced part open', noJargon(a2));
  await shot(phone, '04-assistants-advanced-open', true);
  const meta = await held(phone, 'mf2_sync');
  const SYNC = meta && meta.code;
  check('The phone holds a sync code (device sync on)', /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/.test(SYNC || ''));
  await closeModal(phone);

  /* ---------- Claude, approved in the browser that holds the account ---------- */
  const claude = await startConnection(open, { name: 'Claude', redirect: CLAUDE_CB });
  await phone.goto(claude.pageUrl);
  await phone.getByText('Let Claude see and do:').waitFor();
  check('The page token is taken out of the address bar', !phone.url().includes('#t='), phone.url());
  const c1 = await text(phone);
  check('Claude is named with its maker and the address it returns to', c1.includes('Claude is made by Anthropic') && c1.includes('claude.ai'));
  check('Nothing is ticked to start, and Approve is off', (await phone.locator('[role=checkbox][aria-checked=true]').count()) === 0 && (await phone.locator('[data-approve]').isDisabled()));
  check('Nine permissions, including "Plan your week" in its own words, unticked', (await phone.locator('[data-scope]').count()) === 9 && c1.includes('Plan your week — uses your planner answers (foods you never eat, budget, priorities, kitchen) and your meals a day to plan with you, sees how many meals are already planned on those days, and can replace them and add the shopping list.') && (await phone.locator('[data-scope=plan_week]').getAttribute('aria-checked')) === 'false');
  check('No upsell on the page: no price, plan name, upgrade or checkout', !/\$|upgrade|subscribe|checkout|pricing|elite/i.test(c1));
  await shot(phone, '05-connect-claude-nothing-ticked', true);
  for (const id of ['see_food', 'see_weight', 'log_workouts']) await phone.locator(`[data-scope=${id}]`).click();
  const disclosure = await phone.locator('[data-disclosure]').textContent();
  check('Before Approve, it says which health data goes to which company', disclosure.includes('Anthropic') && disclosure.includes('your daily food totals and targets') && disclosure.includes('your weigh-ins'));
  check('…and that access can be removed any time in Settings', disclosure.includes('remove access any time') && disclosure.includes('Settings → AI assistants'));
  await shot(phone, '06-connect-claude-ticked-disclosure', true);
  await phone.locator('[data-approve]').click();
  await phone.waitForURL(/claude\.ai/, { timeout: 10000 });
  const back1 = new URL(lastLanding('phone').url);
  check('Approve sends the browser back to Claude with a code, the state and the issuer', back1.origin + back1.pathname === CLAUDE_CB && !!back1.searchParams.get('code') && back1.searchParams.get('state') === claude.state && back1.searchParams.get('iss') === ORIGIN);
  const tok1 = await exchange(open, claude, back1.searchParams.get('code'));
  check('Claude’s server exchanges the code for tokens', tok1.status === 200 && !!tok1.body.access_token);
  const list1 = await mcp(open, tok1.body.access_token, 'tools/list');
  const names1 = list1.body.result.tools.map((x) => x.name);
  check('Claude sees the write it was allowed, not the others', names1.includes('macroforge_log_workout') && !names1.includes('macroforge_set_targets'));

  /* ---------- a laptop with no MacroForge: sign in with the sync code ---------- */
  const laptop = await device('laptop', open, { width: 1280, height: 860 });
  const typed = await startConnection(open, { name: 'Claude', redirect: CLAUDE_CB });
  await laptop.goto(typed.pageUrl);
  await laptop.getByText('Sign in with your sync code').waitFor();
  await shot(laptop, '07-connect-laptop-choose');
  await laptop.locator('[data-choose=type]').click();
  await laptop.locator('#sync-code').fill(SYNC.toLowerCase());
  await shot(laptop, '08-connect-laptop-typed-code');
  await laptop.getByRole('button', { name: 'Continue' }).click();
  await laptop.locator('[data-approve]').waitFor();
  check('A typed sync code signs in on the page itself', (await text(laptop)).includes('For the MacroForge you signed in with'));
  check('The typed code is in no URL the browser has loaded', !laptop.url().includes(SYNC));
  await shot(laptop, '09-connect-laptop-signed-in');
  await laptop.locator('[data-cancel]').click();
  await laptop.waitForURL(/claude\.ai/, { timeout: 10000 });
  const back2 = new URL(lastLanding('laptop').url);
  check('Cancel goes back with access_denied and nothing approved', back2.searchParams.get('error') === 'access_denied' && !back2.searchParams.get('code'));

  /* ---------- ChatGPT on the laptop, approved on the phone with a short code ---------- */
  const gpt = await startConnection(open, { name: 'ChatGPT', redirect: CHATGPT_CB });
  // what Vercel adds in production: roughly where the page's network address is (here, made up)
  await laptop.setExtraHTTPHeaders({ 'x-vercel-ip-city': 'Fort%20Worth', 'x-vercel-ip-country': 'US' });
  await laptop.goto(gpt.pageUrl);
  await laptop.locator('[data-choose=phone]').click();
  await laptop.locator('[data-pair-code]').waitFor();
  const pairCode = (await laptop.locator('[data-pair-code]').textContent()).trim();
  check('The laptop shows an eight-character code to approve on the phone', /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(pairCode), pairCode);
  await shot(laptop, '10-connect-laptop-pairing-code');
  await phone.goto(BASE);
  await phone.waitForTimeout(600);
  await openAssistants(phone);
  check('Before a code is entered, the phone warns against codes sent by someone else', (await text(phone)).includes('Only enter a code from a page you opened yourself'));
  await phone.locator('[data-pair-approve] input').fill(pairCode);
  await phone.getByRole('button', { name: /Check/ }).click();
  await phone.getByText('Let the assistant on that page see and do:').waitFor();
  const pairText = await text(phone);
  check('A code vouches for no one: the phone leads with the warning, quotes the name it gave, and offers no return address as reassurance', pairText.includes('Approve only if you opened this connect page yourself, on your own computer, in the last few minutes. MacroForge never asks for this code by message, call or email.') && pairText.includes('MacroForge can’t check who has that page open: whoever does gets what you tick. It calls itself “ChatGPT”.') && !pairText.includes('returns to chatgpt.com') && !pairText.includes('made by OpenAI'));
  check('The phone says where the connect page was opened, and to turn it down if that isn’t where they are', pairText.includes('This connect page was opened in Fort Worth, United States. If that isn’t where you are, turn it down.'));
  await laptop.setExtraHTTPHeaders({});
  check('After lookup it says when the request started, and to turn it down if that was not them', /Started \d+ min ago\. If you didn’t just start this yourself, turn it down\./.test(pairText));
  await phone.locator('[data-pair-approve] [data-agent-scope=see_food]').click();
  await phone.locator('[data-pair-approve] [data-agent-scope=add_shopping]').click();
  const d2 = await phone.locator('[data-pair-approve] [data-disclosure]').textContent();
  check('Before Approve, the phone says what will be shared and that it goes to whoever has that page open', d2.includes('whoever has the connect page showing your code open') && !d2.includes('returns to') && d2.includes('your daily food totals and targets') && !d2.includes('OpenAI'));
  await phone.locator('[data-pair-approve]').scrollIntoViewIfNeeded();
  await shot(phone, '11-phone-approve-a-connection', true);
  const linksBefore = open.mock.keys('mf:link:').length;
  await phone.locator('[data-pair-approve]').getByRole('button', { name: 'Approve' }).click();
  await phone.locator('[data-confirm-number]').waitFor();
  const confirmNo = (await phone.locator('[data-confirm-number]').textContent()).trim();
  const confirmText = await text(phone);
  check('After Approve the phone shows a six-digit number, says nothing is connected yet, and never to read it out', /^\d{6}$/.test(confirmNo) && confirmText.includes('Almost done: nothing is connected yet.') && confirmText.includes('Type this on the connect page you opened. Never read it out or send it to anyone.'));
  check('…and names the only address to type it on', confirmText.includes(`Type it only on a page whose address bar shows ${new URL(BASE).host}/connect`));
  await shot(phone, '11b-phone-confirm-number', true);
  await laptop.locator('[data-confirming]').waitFor({ timeout: 15000 });
  check('The laptop page does not move on by itself: it asks for the number, and nothing is connected yet', !laptop.url().includes('chatgpt.com') && open.mock.keys('mf:link:').length === linksBefore);
  await shot(laptop, '11c-connect-laptop-asks-number');
  const wrongNo = String((Number(confirmNo) + 1) % 1000000).padStart(6, '0');
  const badBeforeWrong = bad.length;
  await laptop.locator('#confirm-number').fill(wrongNo);
  await laptop.locator('[data-confirm]').click();
  await laptop.getByText(/That isn’t the number your phone shows\. 4 tries left\./).waitFor({ timeout: 10000 });
  const wrongRefused = bad.splice(badBeforeWrong);
  check('A wrong number is refused, with the tries left, and the page stays', JSON.stringify(wrongRefused) === JSON.stringify(['laptop: 400 POST /api/elite']) && !laptop.url().includes('chatgpt.com'), JSON.stringify(wrongRefused));
  await laptop.locator('#confirm-number').fill(confirmNo);
  await laptop.locator('[data-confirm]').click();
  await laptop.waitForURL(/chatgpt\.com/, { timeout: 15000 });
  const back3 = new URL(lastLanding('laptop').url);
  check('With the right number the laptop page moves on to ChatGPT with a code, and one assistant was made', open.mock.keys('mf:link:').length === linksBefore + 1 && back3.origin + back3.pathname === CHATGPT_CB && !!back3.searchParams.get('code') && back3.searchParams.get('state') === gpt.state);
  check('The place was not kept once approved, and never logged', ![...open.mock.kv.values()].some((v) => String(v).includes('Fort Worth')) && !logs.join('\n').includes('Fort Worth'));
  const tok3 = await exchange(open, gpt, back3.searchParams.get('code'));
  check('ChatGPT’s server exchanges that code for tokens', tok3.status === 200);

  /* ---------- the connected list, and removing one ---------- */
  await closeModal(phone);
  await openAssistants(phone);
  const listText = await text(phone);
  check('Both show in the connected list, with where they connect through and how each was approved', listText.includes('Claude (AI assistant)') && listText.includes('through claude.ai · ') && listText.includes('chatgpt.com (AI assistant)') && listText.includes('through chatgpt.com, approved with a code'));
  await phone.locator('[data-agent-row]').first().scrollIntoViewIfNeeded();
  await shot(phone, '12-phone-connected-list', true);
  const claudeRow = phone.locator('[data-agent-row]').filter({ hasText: 'Claude (AI assistant)' });
  await claudeRow.getByRole('button', { name: /Remove/ }).click();
  await claudeRow.getByRole('button', { name: /Tap again/ }).click();
  await phone.waitForTimeout(600);
  check('Removed in the app: Claude’s next call is refused', (await mcp(open, tok1.body.access_token, 'tools/list')).status === 401);
  check('…and ChatGPT still works', (await mcp(open, tok3.body.access_token, 'tools/list')).status === 200);

  /* ---------- a look-alike: calls itself Claude, returns elsewhere ---------- */
  const fake = await startConnection(open, { name: 'Claude', redirect: 'https://claude-connect.example/cb' });
  await laptop.goto(fake.pageUrl);
  await laptop.getByText(/Careful:/).waitFor();
  const f1 = await text(laptop);
  check('A look-alike is shown with its real address and a warning', f1.includes('claude-connect.example') && f1.includes('Careful:') && !f1.includes('made by Anthropic'));
  check('…and its heading names the address, not the name it gave', f1.includes('Let claude-connect.example see and do:') && !f1.includes('Let Claude see and do:'));
  await shot(laptop, '13-connect-lookalike-warning');

  /* ---------- Cancel on the page after the phone approved: nothing was connected, and the number is dead ---------- */
  const late = await startConnection(open, { name: 'Helper', redirect: CHATGPT_CB });
  await laptop.goto('about:blank'); // a new hash on the same page would not reload it, and the page would keep the look-alike's request
  await laptop.goto(late.pageUrl);
  await laptop.locator('[data-choose=phone]').waitFor();
  check('The late-cancel page is the new request, not the look-alike’s', !(await text(laptop)).includes('claude-connect.example'));
  await laptop.locator('[data-choose=phone]').click();
  await laptop.locator('[data-pair-code]').waitFor();
  const lateCode = (await laptop.locator('[data-pair-code]').textContent()).trim();
  await phone.goto(BASE);
  await phone.waitForTimeout(600);
  await openAssistants(phone);
  await phone.locator('[data-pair-approve] input').fill(lateCode);
  await phone.getByRole('button', { name: /Check/ }).click();
  await phone.getByText('Let the assistant on that page see and do:').waitFor();
  check('…without Vercel’s place headers, the phone says it couldn’t tell where the page was opened', (await text(phone)).includes('MacroForge couldn’t tell where this connect page was opened.'));
  await phone.locator('[data-pair-approve] [data-agent-scope=see_food]').click();
  const lateLinks = open.mock.keys('mf:link:').length;
  await phone.locator('[data-pair-approve]').getByRole('button', { name: 'Approve' }).click();
  await phone.locator('[data-confirm-number]').waitFor();
  const lateNo = (await phone.locator('[data-confirm-number]').textContent()).trim();
  await laptop.locator('[data-confirming]').waitFor({ timeout: 15000 });
  const landedBefore = landed.filter((x) => x.label === 'laptop').length;
  await laptop.getByRole('button', { name: 'Cancel' }).click();
  await laptop.waitForURL(/chatgpt\.com/, { timeout: 10000 });
  const back4 = new URL(lastLanding('laptop').url);
  check('Cancel after the phone approved: back to the assistant with access_denied, and nothing was connected', back4.searchParams.get('error') === 'access_denied' && !back4.searchParams.get('code') && landed.filter((x) => x.label === 'laptop').length === landedBefore + 1 && open.mock.keys('mf:link:').length === lateLinks);
  const lateT = new URLSearchParams(new URL(late.pageUrl).hash.slice(1)).get('t');
  const dead = await open.dispatch({ method: 'POST', url: '/api/elite', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ action: 'connect.confirm', t: lateT, number: lateNo }) });
  check('…and the number the phone showed does nothing afterwards', dead.status === 410 && open.mock.keys('mf:link:').length === lateLinks, String(dead.status));
  await shot(phone, '14-phone-number-after-cancel', true);

  /* ---------- the Elite-only setting (ASSISTANTS_NEED_ELITE=true) ---------- */
  const other = await device('elite-only', eliteOnly);
  await other.goto(BASE);
  await skipOnboarding(other);
  await openAssistants(other);
  await other.getByRole('button', { name: 'Turn on device sync' }).click();
  await other.locator('[data-not-on-plan]').waitFor({ timeout: 10000 });
  check('With the switch on, the app says plainly assistants are part of Elite', (await text(other)).includes('part of Elite'));
  await shot(other, '14-elite-only-app');
  let otherMeta = null;
  for (let i = 0; i < 40 && !(otherMeta && otherMeta.code); i++) { otherMeta = await held(other, 'mf2_sync'); if (!(otherMeta && otherMeta.code)) await other.waitForTimeout(250); }
  const otherCode = otherMeta && otherMeta.code;
  check('That device holds its sync code', !!otherCode);
  const gated = await startConnection(eliteOnly, { name: 'ChatGPT', redirect: CHATGPT_CB });
  await other.goto(gated.pageUrl);
  await other.locator('[data-not-on-plan]').waitFor();
  const g1 = await text(other);
  check('…and the connect page says it isn’t on their plan, with no Approve and no upsell', g1.includes('isn’t part of your MacroForge plan') && (await other.locator('[data-approve]').count()) === 0 && !/\$|upgrade|subscribe|checkout|pricing|elite/i.test(g1));
  await shot(other, '15-elite-only-connect-page');
  check('Nothing was approved for that member', ((await eliteOnly.elite.handle({ action: 'member.status', code: otherCode }, {})).body.agents || []).length === 0);

  /* ---------- what left the machine, and what was logged ---------- */
  const hosts = [...new Set(outside.map((x) => x.split(': ')[1]))].sort();
  // every request outside the dev server went through the route above: a stub page, empty fonts, or blocked
  check('Every outside request was stubbed or blocked in the browser; only the expected hosts were asked for', hosts.every((h) => ['claude.ai', 'chatgpt.com', 'claude-connect.example', 'fonts.googleapis.com', 'fonts.gstatic.com', 'va.vercel-scripts.com'].includes(h)), hosts.join(', '));
  check('macroforge.club was never contacted', !hosts.some((h) => h.endsWith('macroforge.club')));
  check('Nothing secret was logged by the server', !logs.join('\n').includes(SYNC) && !logs.join('\n').includes(tok1.body.access_token), `${logs.length} log lines`);
  console.log('responses >= 400:', JSON.stringify(bad));
  console.log('blocked requests:', JSON.stringify([...new Set(failedReq)]));
  const jsErrors = errors.filter((e) => !/Failed to load resource/.test(e));
  check('No script errors on any page', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));
  check('The only failed loads are the blocked analytics script', failedReq.every((x) => x.includes('va.vercel-scripts.com')) && bad.length === 0, JSON.stringify(bad));
} catch (e) {
  check('walk-through ran to the end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e));
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exitCode = failed.length ? 1 : 0;
}

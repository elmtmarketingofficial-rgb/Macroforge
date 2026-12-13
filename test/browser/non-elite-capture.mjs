// Capture what a NON-Elite user sees, view by view, so the app before Elite and
// after it can be diffed (non-elite-diff.mjs). A manual check; see ELITE-VERIFY.md.
//
//   PLAYWRIGHT_DIR=<folder whose node_modules has playwright> \
//     node test/browser/non-elite-capture.mjs <baseUrl> <out.json>
//
// /api/sync is answered by the real sync handler over the in-memory Redis; every
// other /api call is recorded and answered {ok:true}.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [BASE, OUT] = process.argv.slice(2);
const req = createRequire(process.env.PLAYWRIGHT_DIR ? join(process.env.PLAYWRIGHT_DIR, 'package.json') : import.meta.url);
const { chromium } = req('playwright'); // not a MacroForge dependency: set PLAYWRIGHT_DIR
const imp = (p) => import(new URL(`../../${p}`, import.meta.url).href);
const { createRedisMock, call } = await imp('test/redis-mock.ts');
// main's sync handler is the same file minus Elite; for a non-Elite user the
// branch's handler is used on both sides so only the front end differs
const { createSyncHandler } = await imp('api/sync.js');
const mock = createRedisMock();
const sync = createSyncHandler({ redis: mock.redis, configured: true, onDelete: async () => {} });
const calls = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
await ctx.route('**/api/**', async (route) => {
  const r = route.request(); const u = new URL(r.url());
  let action = ''; try { action = JSON.parse(r.postData() || '{}').action || ''; } catch {}
  calls.push(`${r.method()} ${u.pathname}${action ? ' ' + action : ''}`);
  let out = { status: 200, body: { ok: true } };
  if (u.pathname === '/api/sync') out = await call(sync, { method: r.method(), query: Object.fromEntries(u.searchParams), headers: r.headers(), body: r.postData() ? JSON.parse(r.postData()) : undefined });
  await route.fulfill({ status: out.status, contentType: 'application/json', body: JSON.stringify(out.body ?? null) });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const views = {};
const mask = (s) => s.replace(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/g, '<SYNC-CODE>').replace(/\b\d+[smh] ago\b/g, '<ago>');
const grab = async (name) => { await page.waitForTimeout(400); views[name] = mask(await page.evaluate(() => document.getElementById('root').innerText)); };
const tab = (name) => page.getByRole('button', { name, exact: true }).first().click();

await page.goto(BASE);
await page.getByRole('button', { name: /Set it up/ }).waitFor();
await grab('onboarding-0');
await page.getByRole('button', { name: /Set it up/ }).click();
await page.getByRole('button', { name: /I know my numbers/ }).click();
const nums = page.locator('input[type=number]');
await nums.nth(0).fill('150'); await nums.nth(1).fill('200'); await nums.nth(2).fill('60');
await page.getByRole('button', { name: /Save targets/ }).click();
await page.getByRole('button', { name: /Skip for now/ }).click(); // the "Your first week" step
await page.getByRole('button', { name: /Stock my kitchen/ }).click();
await page.getByRole('button', { name: /^Next$/ }).click();
await grab('onboarding-3');
await page.getByRole('button', { name: /Skip — set it up later/ }).click();
await page.getByRole('button', { name: /Add food/ }).first().click();
await page.locator('button', { hasText: /Chicken/ }).first().click();
await page.mouse.click(4, 4);
await page.waitForTimeout(4500); // let the "Added 63 foods" notice expire
await grab('today');
await tab('Plan'); await grab('plan');
await tab('Train'); await grab('train');
await tab('Coach');
await page.locator('input[type=number]').first().fill('182');
await page.getByRole('button', { name: 'log', exact: true }).click();
await grab('coach');
await page.locator('input[type=number]').nth(1).fill('160'); // edit a target the old way
await grab('coach-after-target-edit');
await page.getByTitle('Settings').click(); await grab('settings');
await page.getByText('Device sync').first().click(); await grab('sync-off');
await page.getByRole('button', { name: /Create/ }).first().click();
await page.waitForTimeout(1500);
await grab('sync-on');
await page.mouse.click(4, 4);
await tab('Today'); await page.waitForTimeout(4500); await grab('today-synced');
const stored = mock.kv.get(mock.keys('mf:sync:').find((k) => k.endsWith(':data')) || '') || null;
const synced = stored ? JSON.parse(stored) : null;
await browser.close();
writeFileSync(OUT, JSON.stringify({ views, calls, errors, syncedKeys: synced ? Object.keys(synced).sort() : null, settingsKeys: synced ? Object.keys(synced.settings).sort() : null }, null, 1));
console.log(`captured ${Object.keys(views).length} views, ${calls.length} api calls, ${errors.length} page errors -> ${OUT}`);

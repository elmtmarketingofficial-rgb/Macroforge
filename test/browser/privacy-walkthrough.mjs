// Browser walk-through of the privacy fixes (PRIVACY-FIXES.md) against the
// Vite dev server. A manual check, not part of `vitest run`.
//
//   npx vite --port 5231 --strictPort --host 127.0.0.1      # in the repo folder
//   PLAYWRIGHT_DIR=<folder whose node_modules has playwright> \
//     node test/browser/privacy-walkthrough.mjs http://127.0.0.1:5231/ [screenshot dir]
//
// /api/sync is answered by the REAL handler (api/sync.js) over the in-memory
// Redis from test/redis-mock.ts; every other /api/ call is answered locally
// and recorded. Any request off this machine is refused and recorded, so the
// run cannot reach macroforge.club, Google or anyone else. All data is made up.
//
// Two devices share a sync code: the phone is cleared, and the server copy
// and the laptop must come through untouched. Also: the welcome and email
// wording, the age refusal, the photo notice (and that nothing is sent before
// Analyze), what Vercel Analytics would be handed, and the font requests.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:5231/';
const SHOTS = process.argv[3] || fileURLToPath(new URL('../../privacy-screens/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });
const req = createRequire(process.env.PLAYWRIGHT_DIR ? join(process.env.PLAYWRIGHT_DIR, 'package.json') : import.meta.url);
const { chromium } = req('playwright'); // not a MacroForge dependency: set PLAYWRIGHT_DIR
const imp = (p) => import(new URL(`../../${p}`, import.meta.url).href);
const { createRedisMock, call } = await imp('test/redis-mock.ts');
const { createSyncHandler } = await imp('api/sync.js');
const { keysFor } = await imp('api/_sync-core.js');

const mock = createRedisMock();
const sync = createSyncHandler({ redis: mock.redis, configured: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const errors = [];
const apiLog = [];     // every /api/ call: device, time, method, path + query, whether the code header was sent
const refused = [];    // every request off this machine
const allRequests = []; // every request any page made
const local = (u) => ['127.0.0.1', 'localhost'].includes(new URL(u).hostname);

const browser = await chromium.launch();
const pageLabels = new WeakMap(); // two windows can share one device (context)
function watch(page, label) {
  pageLabels.set(page, label);
  page.on('request', (r) => allRequests.push({ label, url: r.url(), type: r.resourceType() }));
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|va\.vercel-scripts/.test(m.text())) errors.push(`${label} console: ${m.text().slice(0, 200)}`); });
  return page;
}
async function device(label) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.route((url) => !local(url.href), (r) => { refused.push({ label, url: r.request().url() }); return r.abort(); });
  await ctx.route('**/api/**', async (route) => {
    const r = route.request();
    const u = new URL(r.url());
    let out = { status: 200, body: { ok: true } };
    try {
      const body = r.postData() ? JSON.parse(r.postData()) : undefined;
      if (u.pathname === '/api/sync') out = await call(sync, { method: r.method(), query: Object.fromEntries(u.searchParams), headers: r.headers(), body });
      else if (u.pathname === '/api/photo') out = { status: 503, body: { error: 'not configured', configured: false } }; // no model call, ever
    } catch (e) { out = { status: 500, body: { error: String(e) } }; }
    let who = label;
    try { who = pageLabels.get(r.frame().page()) || label; } catch {}
    apiLog.push({ label: who, at: Date.now(), method: r.method(), path: u.pathname + u.search, codeHeader: !!r.headers()['x-sync-code'], adminHeader: r.headers()['x-admin-token'] || '', status: out.status });
    await route.fulfill({ status: out.status, contentType: 'application/json', body: JSON.stringify(out.body ?? null) });
  });
  const page = watch(await ctx.newPage(), label);
  return { page, ctx };
}
const shot = async (page, name) => { await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const text = (page) => page.evaluate(() => document.getElementById('root').textContent);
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
const serverCopy = () => { const raw = mock.kv.get(keysFor(CODE_HOLDER.code).data); return raw ? JSON.parse(raw) : null; };
const serverRev = () => mock.kv.get(keysFor(CODE_HOLDER.code).rev) || '0';
const CODE_HOLDER = { code: '' };
/* Writes a value into a device's storage the way src/storage.ts does. */
const putHeld = (page, key, value) => page.evaluate(([k, v]) => new Promise((resolve) => {
  const open = indexedDB.open('macroforge', 1);
  open.onsuccess = () => {
    const tx = open.result.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(JSON.stringify(v), k);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  };
  open.onerror = () => resolve(false);
}), [key, value]);
const WEIGH_IN = { id: 'third-device-weigh-in', date: '2026-12-11', weight: 181 }; // made up
const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };

try {
  /* ================= the phone: first run ================= */
  const { page: a, ctx: phone } = await device('phone');
  await a.goto(BASE);
  await a.getByRole('button', { name: /Set it up/ }).waitFor();
  const welcome = await text(a);
  check('Welcome says "For ages 13 and over" once', (welcome.match(/For ages 13 and over/g) || []).length === 1);
  check('Welcome no longer says "Everything lives on this device"', !welcome.includes('Everything lives on this device'));
  check('Welcome says what is kept on the device and what leaves it', welcome.includes('What you log is kept on this device. Food search, scans, reminders and sync send data off it only when you use them, and the app counts visits without what you log.'));
  await shot(a, '01-welcome');

  await a.getByRole('button', { name: /Set it up/ }).click();
  const nums = a.locator('input[type=number]');
  await nums.nth(0).fill('12'); await nums.nth(1).fill('175'); await nums.nth(2).fill('180');
  await a.waitForTimeout(200);
  const refusedAge = await text(a);
  check('Age 12 is refused with a plain message and no targets are offered', refusedAge.includes('MacroForge is for ages 13 and over.') && !refusedAge.includes('Suggested'));
  await shot(a, '02-age-12-refused');
  await a.getByRole('button', { name: /Use these targets/ }).click();
  await a.waitForTimeout(900);
  const stillTargets = (await text(a)).includes('MacroForge is for ages 13 and over.');
  const savedProfile = (await held(a, 'mf2_settings'))?.profile ?? null;
  check('Tapping "Use these targets" with age 12 saves nothing and stays put', stillTargets && savedProfile === null, `profile on device: ${JSON.stringify(savedProfile)}`);
  await nums.nth(0).fill('13');
  await a.waitForTimeout(200);
  check('Age 13 is accepted', (await text(a)).includes('Suggested') && !(await text(a)).includes('MacroForge is for ages 13 and over.'));
  await nums.nth(0).fill('30');
  await a.getByRole('button', { name: /Use these targets/ }).click();
  await a.getByRole('button', { name: /Skip for now/ }).click();
  await a.getByRole('button', { name: /Stock my kitchen/ }).click();
  await a.getByRole('button', { name: /^Next$/ }).click();
  const step4 = await text(a);
  check('The sync step says the shared history is kept on MacroForge\'s server', step4.includes("kept on MacroForge's server"));
  await a.getByRole('button', { name: /Create my sync code/ }).click();
  await a.waitForTimeout(300);
  CODE_HOLDER.code = ((await text(a)).match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/) || [''])[0];
  check('A sync code was made', !!CODE_HOLDER.code);
  await shot(a, '03-sync-code');
  await a.getByRole('button', { name: /Start using MacroForge/ }).click();
  const pushed = await waitFor(() => (serverCopy()?.foods || []).length > 0);
  const s0 = serverCopy();
  check('The phone pushed its library and targets to the (local) sync server', pushed && s0.foods.length > 0 && s0.settings.goals.protein !== '', `${s0?.foods?.length} foods, ${s0?.recipes?.length} recipes, protein ${s0?.settings?.goals?.protein}`);

  /* ================= the laptop joins ================= */
  const { page: b } = await device('laptop');
  await b.goto(BASE);
  await b.getByRole('button', { name: /Set it up/ }).waitFor();
  await b.mouse.click(5, 5); // close first run
  await b.getByTitle('Settings').click();
  await b.getByRole('button', { name: /Device sync/ }).click();
  await b.getByPlaceholder('ABCD-EFGH-JKMN-PQRS').fill(CODE_HOLDER.code);
  await b.getByRole('button', { name: 'link', exact: true }).click();
  await b.getByText('Devices linked').waitFor();
  await waitFor(async () => ((await held(b, 'mf2_foods')) || []).length === s0.foods.length);
  await b.waitForTimeout(6000); // its push of the merged union settles
  const bFoods0 = ((await held(b, 'mf2_foods')) || []).length;
  const bRecipes0 = ((await held(b, 'mf2_recipes')) || []).length;
  check('The laptop holds the account after linking', bFoods0 === s0.foods.length && bFoods0 > 0, `${bFoods0} foods, ${bRecipes0} recipes`);

  /* a third device adds a weigh-in, through the real handler; the phone and laptop pull it */
  const third = await call(sync, { method: 'POST', headers: {}, body: { code: CODE_HOLDER.code, baseRev: Number(serverRev()), data: { ...serverCopy(), weights: [WEIGH_IN] } } });
  check('A third device added a weigh-in to the account', third.status === 200 && serverCopy().weights.length === 1, `status ${third.status}`);
  for (const p of [a, b]) await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // the app syncs on coming back
  const phoneHasIt = await waitFor(async () => ((await held(a, 'mf2_sync'))?.base?.weights || []).length === 1);
  await waitFor(async () => ((await held(b, 'mf2_weights')) || []).length === 1);
  check('The phone and the laptop both pulled it', phoneHasIt && ((await held(b, 'mf2_weights')) || []).length === 1);
  const oldLink = await held(a, 'mf2_sync'); // the phone's link as a stale window would hold it

  /* ================= a second window of the app on the phone ================= */
  const a2 = watch(await phone.newPage(), 'phone-window-2');
  await a2.goto(BASE);
  const a2Linked = await waitFor(async () => (await held(a2, 'mf2_sync'))?.code === CODE_HOLDER.code);
  await a2.waitForTimeout(1500); // its first sync round
  check('A second window on the phone opens linked, with the account', a2Linked && ((await held(a2, 'mf2_weights')) || []).length === 1);

  /* ================= clear the phone ================= */
  const before = JSON.stringify(serverCopy());
  const revBefore = serverRev();
  await a.getByTitle('Settings').click();
  await a.getByRole('button', { name: /Clear this device/ }).click();
  await a.getByRole('button', { name: 'Clear this device', exact: true }).waitFor();
  const confirmText = await a.locator('.fixed').last().innerText();
  check('The confirm says only this device is cleared and the synced copy is kept', confirmText.includes('leaves sync first, so only this device is cleared') && confirmText.includes('Your synced copy and your other devices keep everything'));
  check('Deleting the synced copy is offered as its own step, to do first', confirmText.includes('To delete the synced copy too, do that first') && confirmText.includes('Delete the synced copy first?'));
  await shot(a, '04-clear-confirm');
  const clearedAt = Date.now();
  await a.getByRole('button', { name: 'Clear this device', exact: true }).click();
  const a2Saw = await waitFor(async () => (await text(a2)).includes('cleared in another window'), 3500);
  await shot(a2, '05b-second-window-cleared');
  await a.waitForTimeout(7000); // past the 4 s push debounce and the 450 ms save
  await shot(a, '05-after-clear');
  const aSync = await held(a, 'mf2_sync');
  const aFoods = ((await held(a, 'mf2_foods')) || []).length;
  check('The phone has left sync and is empty', aSync === null && aFoods === 0, `mf2_sync=${JSON.stringify(aSync)}, foods=${aFoods}`);
  const phonePushesAfter = apiLog.filter((x) => x.label === 'phone' && x.at >= clearedAt && x.path.startsWith('/api/sync'));
  check('The phone sent nothing to /api/sync after the clear', phonePushesAfter.length === 0, phonePushesAfter.map((x) => `${x.method} ${x.path}`).join(', '));
  check('The server copy is byte-for-byte what it was, same rev', JSON.stringify(serverCopy()) === before && serverRev() === revBefore, `rev ${revBefore} -> ${serverRev()}`);
  check('The second window cleared itself too, and said why', a2Saw && ((await held(a2, 'mf2_weights')) || []).length === 0);
  await a2.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await a2.waitForTimeout(1500);
  const a2Calls = apiLog.filter((x) => x.label === 'phone-window-2' && x.at >= clearedAt && x.path.startsWith('/api/sync'));
  check('The second window made no sync request after the clear, and the link stayed off', a2Calls.length === 0 && (await held(a, 'mf2_sync')) === null, a2Calls.map((x) => `${x.method} ${x.path}`).join(', '));
  await a2.close();

  // the laptop syncs and keeps everything
  await b.getByRole('button', { name: /sync now/ }).click().catch(async () => {
    await b.getByTitle('Settings').click(); await b.getByRole('button', { name: /Device sync/ }).click(); await b.getByRole('button', { name: /sync now/ }).click();
  });
  await b.waitForTimeout(2500);
  const bFoods1 = ((await held(b, 'mf2_foods')) || []).length;
  const bSync1 = await held(b, 'mf2_sync');
  check('After syncing, the laptop still has everything and is still linked', bFoods1 === bFoods0 && bSync1?.code === CODE_HOLDER.code, `${bFoods1} foods`);
  check('And the server copy is still unchanged after the laptop synced', JSON.stringify(serverCopy()) === before);
  await shot(b, '06-laptop-after-phone-cleared');

  /* ================= email prompt and photo screen (the cleared phone) ================= */
  await a.keyboard.press('Escape').catch(() => {});
  await a.getByTitle('Settings').click();
  await a.getByRole('button', { name: /Updates & photo scans/ }).click();
  const emailText = await a.locator('.fixed').last().innerText();
  check('The email prompt no longer says food data stays on this device', !emailText.includes('stays on this device'));
  check('The email prompt says every email has an unsubscribe link', emailText.includes('every email has an unsubscribe link'));
  await shot(a, '07-email-prompt');
  await a.mouse.click(5, 5);

  const photoCallsBefore = apiLog.filter((x) => x.path.startsWith('/api/photo')).length;
  await a.getByTitle('Snap your plate').click();
  await a.getByText('Tapping Analyze sends this photo to Anthropic').waitFor();
  await shot(a, '08-photo-pick');
  // a made-up 2x2 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
  await a.locator('input[type=file]').setInputFiles({ name: 'plate.png', mimeType: 'image/png', buffer: png });
  await a.getByRole('button', { name: /Analyze photo/ }).waitFor();
  const ready = await a.locator('.fixed').last().innerText();
  check('The notice is on screen next to Analyze, before anything is sent', ready.includes('Tapping Analyze sends this photo to Anthropic, the AI company, to be read. MacroForge doesn’t keep the photo.'));
  check('No photo request was made before Analyze was tapped', apiLog.filter((x) => x.path.startsWith('/api/photo')).length === photoCallsBefore);
  await shot(a, '09-photo-ready');
  await a.getByRole('button', { name: /Analyze photo/ }).click();
  await a.waitForTimeout(800);
  check('Tapping Analyze sends exactly one photo request (answered locally, no model call)', apiLog.filter((x) => x.path.startsWith('/api/photo')).length === photoCallsBefore + 1);

  /* ================= a stale link written back over the cleared phone ================= */
  // the person starts again on the phone and stocks the starter pack...
  await a.reload();
  await a.getByRole('button', { name: /Set it up/ }).click();
  const n2 = a.locator('input[type=number]');
  await n2.nth(0).fill('30'); await n2.nth(1).fill('175'); await n2.nth(2).fill('180');
  await a.getByRole('button', { name: /Use these targets/ }).click();
  await a.getByRole('button', { name: /Skip for now/ }).click();
  await a.getByRole('button', { name: /Stock my kitchen/ }).click();
  const restocked = await waitFor(async () => ((await held(a, 'mf2_foods')) || []).length > 0);
  await a.waitForTimeout(900);
  // ...and a window that missed the clear has saved its old link back
  await putHeld(a, 'mf2_sync', oldLink);
  const staleAt = Date.now();
  const serverBeforeStale = JSON.stringify(serverCopy());
  await a.reload();
  const sawStale = await waitFor(async () => (await text(a)).includes('This device was cleared, so it has left sync'), 8000);
  await shot(a, '11-stale-link-relaunch');
  await a.waitForTimeout(1500);
  const staleCalls = apiLog.filter((x) => x.label === 'phone' && x.at >= staleAt && x.path.startsWith('/api/sync'));
  check('Restocked after the clear, with the old link written back, the phone leaves sync instead of syncing', restocked && sawStale && (await held(a, 'mf2_sync')) === null);
  check('It made no sync request, and the synced copy still has the weigh-in', staleCalls.length === 0 && JSON.stringify(serverCopy()) === serverBeforeStale && serverCopy().weights.length === 1, staleCalls.map((x) => `${x.method} ${x.path}`).join(', '));

  /* ================= what Vercel Analytics is handed ================= */
  const { page: c } = await device('analytics');
  await c.goto(`${BASE}?k=MadeUpKey123&utm_source=reddit#admin=made-up-token`);
  await c.waitForTimeout(1500);
  const va = await c.evaluate(() => {
    const q = (window.vaq || []).find((e) => e[0] === 'beforeSend');
    if (!q) return { found: false };
    return { found: true, url: q[1]({ type: 'pageview', url: 'https://macroforge.club/?k=MadeUpKey123&utm_source=reddit#admin=made-up-token' }).url };
  });
  check('The app hands Vercel Analytics a beforeSend that strips the invite key and fragment', va.found && va.url === 'https://macroforge.club/?utm_source=reddit', JSON.stringify(va));

  /* the Developer screen (this device took a made-up admin token from #admin=) */
  await c.mouse.click(5, 5); // close first run
  await c.getByTitle('Settings').click();
  const devAt = Date.now();
  await c.getByRole('button', { name: /Unknown-food reports/ }).click();
  await waitFor(() => apiLog.filter((x) => x.label === 'analytics' && x.at >= devAt).length >= 4, 6000);
  const dev = apiLog.filter((x) => x.label === 'analytics' && x.at >= devAt && /^\/api\/(track|report|signup|feedback)/.test(x.path));
  check('The Developer screen sends the admin token in a header to all four endpoints, never in a URL',
    dev.length === 4 && dev.every((x) => x.adminHeader === 'made-up-token' && !/token=/.test(x.path)),
    dev.map((x) => `${x.method} ${x.path} [header ${x.adminHeader ? 'yes' : 'no'}]`).join(', '));
  await shot(c, '12-developer-screen');

  /* ================= fonts ================= */
  const googleFonts = allRequests.filter((r) => /fonts\.(googleapis|gstatic)\.com/.test(r.url));
  check('No request to fonts.googleapis.com or fonts.gstatic.com from either page', googleFonts.length === 0, googleFonts.map((r) => r.url).join(', '));
  const localFonts = [...new Set(allRequests.filter((r) => local(r.url) && /\.woff2(\?|$)/.test(r.url)).map((r) => new URL(r.url).pathname.split('/').pop()))];
  check('Font files are loaded from this machine instead', localFonts.length >= 3, localFonts.join(', '));
  const loaded = await a.evaluate(async () => { await document.fonts.ready; return [...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')))]; });
  check('Archivo, Anton and JetBrains Mono are all in use', ['Archivo', 'Anton', 'JetBrains Mono'].every((f) => loaded.includes(f)), loaded.join(', '));

  // /join is a vercel.json rewrite to landing.html, which the dev server does not apply: open the page itself
  const { page: j } = await device('join');
  await j.goto(`${BASE}landing.html`);
  await j.locator('.fine').waitFor();
  check('This really is the /join page (its signup form), not the app', (await j.locator('form#f').count()) === 1 && (await j.locator('#root').count()) === 0);
  const joinLoaded = await j.evaluate(async () => { await document.fonts.ready; return [...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')))]; });
  const joinGoogle = allRequests.filter((r) => r.label === 'join' && /fonts\.(googleapis|gstatic)\.com/.test(r.url));
  check('/join loads its fonts locally and asks Google for nothing', joinGoogle.length === 0 && joinLoaded.includes('Archivo'), joinLoaded.join(', '));
  const fine = await j.evaluate(() => document.querySelector('.fine')?.textContent || '');
  check('/join fine print matches the Afterload box and the unsubscribe link', fine.includes('Afterload only if you tick that box') && fine.includes('every email has an unsubscribe link'), fine);
  const card = await j.evaluate(() => [...document.querySelectorAll('h3')].find((h) => /Private by design/.test(h.textContent))?.parentElement?.textContent || '');
  check('/join\'s "Private by design" card says the log stays on the device unless sync is on, and where the copy is kept', card.includes('What you log stays on your device unless you turn on sync') && card.includes("MacroForge's server") && !card.includes('Your data lives on your device'), card.replace(/\s+/g, ' ').trim());
  await shot(j, '10-join');

  /* control: this recorder does see a Google Fonts request when a page makes one */
  const { page: ctl } = await device('control');
  await ctl.goto(BASE);
  await ctl.evaluate(() => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Anton'; document.head.appendChild(l); });
  await ctl.waitForTimeout(800);
  check('CONTROL: a page that asks Google for a font is caught by this recorder', allRequests.some((r) => r.label === 'control' && /fonts\.googleapis\.com/.test(r.url)) && refused.some((r) => r.label === 'control' && /fonts\.googleapis\.com/.test(r.url)));

  /* CONTROL, last because it changes the synced copy: the same relaunch with
     the clear mark gone (what the app had before this fix) syncs the stale
     link, and the merge deletes the weigh-in from the synced copy */
  await a.evaluate(() => localStorage.removeItem('mf2_cleared'));
  await putHeld(a, 'mf2_sync', oldLink);
  await a.reload();
  const lost = await waitFor(() => (serverCopy()?.weights || []).length === 0, 12000);
  check('CONTROL: without the clear mark the same relaunch deletes the weigh-in from the synced copy', lost, `weights on server: ${(serverCopy()?.weights || []).length}`);

  /* the sync code never went in a URL */
  const syncCalls = apiLog.filter((x) => x.path.startsWith('/api/sync'));
  check('Every /api/sync call kept the code out of the URL; every pull sent it in the header', syncCalls.length > 0 && syncCalls.every((x) => !/code=/i.test(x.path)) && syncCalls.filter((x) => x.method === 'GET').every((x) => x.codeHeader), `${syncCalls.length} calls, e.g. ${syncCalls.slice(0, 2).map((x) => `${x.method} ${x.path}`).join(' | ')}`);
} catch (e) {
  check('walk-through ran to the end', false, String(e && e.stack || e).slice(0, 600));
} finally {
  await browser.close();
}

const offMachine = [...new Set(refused.map((r) => new URL(r.url).host))];
console.log(`\nRefused (off this machine): ${offMachine.join(', ') || 'none'}`);
console.log(`Page errors: ${errors.length ? errors.join(' | ') : 'none'}`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed. Screenshots: ${SHOTS}`);
process.exit(failed.length ? 1 : 0);

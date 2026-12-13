// Browser walk-through of "Plan my week for me" against the Vite dev server.
// A manual check, not part of `vitest run` (see WEEK-VERIFY.md for how to run it).
//
//   PLAYWRIGHT_DIR=<folder whose node_modules has playwright> \
//     node test/browser/week-walkthrough.mjs http://127.0.0.1:5199/ [screenshot dir]
//
// Two devices, each a fresh browser context:
//   1. a new phone: first run -> targets -> "Build my first week" -> recipe
//      card -> swaps (the total moves) -> save -> the list on the Plan tab by
//      aisle -> check an item off and move it to the pantry -> next week,
//      which avoids last week's recipes;
//   2. a phone with data from before this feature: its plan, list (including
//      a trainer's row) and pantry survive untouched, and "Plan from what I
//      have" still writes a plan.
// Every /api/ call is answered locally with {ok:true} and recorded; any other
// request off this machine is refused and recorded, so the run cannot reach
// macroforge.club or anything else. All data is made up.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const BASE = process.argv[2] || 'http://127.0.0.1:5199/';
const SHOTS = process.argv[3] || join(tmpdir(), 'macroforge-week-screens');
mkdirSync(SHOTS, { recursive: true });
const req = createRequire(process.env.PLAYWRIGHT_DIR ? join(process.env.PLAYWRIGHT_DIR, 'package.json') : import.meta.url);
const { chromium } = req('playwright'); // not a MacroForge dependency: set PLAYWRIGHT_DIR

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const errors = [];
const apiLog = [];
const refused = [];
const local = (u) => ['127.0.0.1', 'localhost'].includes(new URL(u).hostname);

const browser = await chromium.launch();
async function device(label) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  // anything not on this machine is refused (fonts included) and written down
  await ctx.route((url) => !local(url.href), (r) => { refused.push(`${label}: ${new URL(r.request().url()).host}`); return r.abort(); });
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url());
    let ev = '';
    try { ev = JSON.parse(r.request().postData() || '{}').event || ''; } catch {}
    apiLog.push(`${label}: ${r.request().method()} ${u.pathname}${ev ? ` [${ev}]` : ''}`);
    await r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label} console: ${m.text().slice(0, 200)}`); });
  return page;
}
const shot = async (page, name) => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const text = (page) => page.evaluate(() => document.getElementById('root').textContent);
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
// usePersistentState writes 450 ms after the last change: wait past that before reading IndexedDB
const settle = (page) => page.waitForTimeout(900);
const fired = (page) => page.evaluate(() => { try { return localStorage.getItem('mf2_ev') || ''; } catch { return ''; } });
const AISLE_ORDER = ['produce', 'meat', 'dairy', 'bakery', 'pantry', 'frozen', 'other'];
const inOrder = (ids) => ids.every((a, i) => i === 0 || AISLE_ORDER.indexOf(ids[i - 1]) < AISLE_ORDER.indexOf(a));
const plusDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const waitWeek = async (page) => {
  await page.locator('[data-testid=week-result]').waitFor();
  await page.locator('[data-testid=week-building]').waitFor({ state: 'detached', timeout: 30000 }).catch(() => {});
  await page.locator('[data-testid=week-meal]').first().waitFor({ timeout: 30000 });
};
const mealIds = (page) => page.locator('[data-testid=week-meal]').evaluateAll((els) => els.map((e) => e.getAttribute('data-recipe')));
const totalText = (page) => page.locator('[data-testid=week-total]').innerText();

try {
  /* ================= device 1: a new phone ================= */
  const p = await device('new');
  await p.goto(BASE);
  await p.getByRole('button', { name: /Set it up/ }).click();
  await p.getByRole('button', { name: /I know my numbers/ }).click();
  const nums = p.locator('input[type=number]');
  await nums.nth(0).fill('150'); await nums.nth(1).fill('200'); await nums.nth(2).fill('65');
  await p.getByRole('button', { name: /Save targets/ }).click();
  await p.getByRole('button', { name: /Build my first week/ }).waitFor();
  const ob = await text(p);
  check('First run offers "Build my first week" right after the targets, and it can be skipped', ob.includes('Your first week') && ob.includes('Skip for now'));
  await shot(p, '01-first-week-offer');
  await p.getByRole('button', { name: /Build my first week/ }).click();

  await p.locator('[data-testid=week-questions]').waitFor();
  const qs = await text(p);
  check('Four questions: budget, what matters, never include, kitchen', ['Weekly grocery budget', 'What matters most', 'Never include', 'Your kitchen'].every((s) => qs.includes(s)));
  await shot(p, '02-questions');
  await p.getByRole('button', { name: '$100', exact: true }).click();
  await p.getByRole('button', { name: 'High protein', exact: true }).click();
  await p.getByRole('button', { name: 'Pork', exact: true }).click();
  const t0 = Date.now();
  await p.getByRole('button', { name: /Build my week/ }).click();
  await waitWeek(p);
  const buildMs = Date.now() - t0;
  const meals1 = await mealIds(p);
  check('A full week appears: 7 days, 28 meals, every meal filled', (await p.locator('[data-testid=week-day]').count()) === 7 && meals1.length === 28 && meals1.every(Boolean), `${meals1.length} meals in ${buildMs} ms`);
  check('No meal uses pork (never include)', !meals1.includes('pork-chop-potatoes'));
  const line1 = await p.locator('[data-testid=week-budget-line]').innerText();
  check('The budget line says "about" and names the $100 budget', /^About \$\d+(, \$\d+ over your \$100| of your \$100)$/.test(line1.trim()), line1.trim());
  const res = await text(p);
  check('Prices name their basis and mark estimates', res.includes('US average prices') && res.includes('Bureau of Labor Statistics') && res.includes('est.'));
  await shot(p, '03-week');

  // a recipe card
  await p.locator('[data-testid=week-meal]').first().locator('button').first().click();
  await p.locator('[data-testid=recipe-card]').waitFor();
  const card = await p.locator('[data-testid=recipe-card]').textContent();
  check('A recipe card opens with time, macros and cost per plate, ingredients and steps', /min prep/.test(card) && /kcal/.test(card) && /a plate/.test(card) && card.includes('Ingredients') && card.includes('Steps'));
  await shot(p, '04-recipe-card');
  await p.locator('[data-testid=week-meal]').first().locator('button').first().click();

  // swaps: each changes the dish; the total follows the list
  const aisles1 = await p.locator('[data-testid=week-aisle]').evaluateAll((els) => els.map((e) => e.getAttribute('data-aisle')));
  check('The week\'s list is grouped by aisle in store order', aisles1.length >= 3 && inOrder(aisles1), aisles1.join(' > '));
  let before = await totalText(p);
  let totalMoved = false; let swapsChanged = true; const swapLog = [];
  for (const i of [2, 6, 10, 1, 13, 5]) {
    const was = (await mealIds(p))[i];
    await p.locator('[data-testid=week-meal]').nth(i).getByRole('button', { name: /Swap/ }).click();
    await p.waitForTimeout(150);
    const now = (await mealIds(p))[i];
    const after = await totalText(p);
    swapLog.push(`${was} -> ${now} (${before} -> ${after})`);
    if (now === was) swapsChanged = false;
    if (after !== before) totalMoved = true;
    before = after;
    if (totalMoved && swapLog.length >= 2) break;
  }
  check('Swap replaces the dish every time', swapsChanged, swapLog.join('; '));
  check('A swap changed the shopping total', totalMoved);
  await shot(p, '05-after-swap');
  const meals1Saved = await mealIds(p);

  // save
  await p.getByRole('button', { name: /Save this week/ }).click();
  await p.getByText('Start with a stocked kitchen').waitFor().catch(() => {});
  check('Saving returns to first run at the kitchen step', (await text(p)).includes('Start with a stocked kitchen'));
  await p.getByRole('button', { name: /Start empty instead/ }).click();
  await p.getByRole('button', { name: /Skip — set it up later/ }).click();
  await settle(p);

  const plan = await held(p, 'mf2_plan');
  const groceries = await held(p, 'mf2_groceries');
  const recipes = await held(p, 'mf2_recipes');
  const settings = await held(p, 'mf2_settings');
  const weekEntries = (plan || []).filter((e) => e.source === 'week');
  const start1 = weekEntries.map((e) => e.date).sort()[0];
  check('The plan store holds the 28 meals as recipe entries', weekEntries.length === 28 && weekEntries.every((e) => e.refType === 'recipe' && recipes.some((r) => r.id === e.refId)), `${weekEntries.length} entries from ${start1}`);
  check('The saved meals are the ones on screen after the swaps', JSON.stringify(weekEntries.map((e) => e.lib)) === JSON.stringify(meals1Saved));
  const wrows = (groceries || []).filter((g) => g.source === 'week');
  const CATS = ['Produce', 'Protein', 'Dairy & Eggs', 'Grains', 'Pantry', 'Frozen', 'Snacks', 'Beverages', 'Other'];
  check('The list store holds priced rows with valid categories', wrows.length > 10 && wrows.every((g) => CATS.includes(g.category) && g.price > 0 && g.qty > 0 && g.checked === false), `${wrows.length} rows`);
  check('The answers are remembered in settings', settings && settings.week && settings.week.asked === true && settings.week.budget === 100 && settings.week.never.includes('pork'));
  check('first_plan fired', (await fired(p)).includes('first_plan'), apiLog.filter((l) => l.includes('first_plan')).join(', ') || 'no /api/track call seen');

  // the Plan tab
  const tabText = await text(p);
  check('After saving, the Plan tab is showing', tabText.includes('Plan my week for me') && tabText.includes('Plan from what I have'));
  const planAisles = await p.locator('[data-aisle]').evaluateAll((els) => els.map((e) => e.getAttribute('data-aisle')));
  check('The Plan tab list is grouped by aisle in store order', planAisles.length >= 3 && inOrder(planAisles), planAisles.join(' > '));
  check('The Plan tab shows the priced total', /About \$\d+ for the \d+ priced items still to buy/.test(tabText));
  await shot(p, '06-plan-tab-list');

  // a planned meal opens its recipe card
  await p.getByTitle('Open the recipe').first().click();
  await p.locator('[data-testid=recipe-card]').waitFor().catch(() => {});
  check('A planned meal on the Plan tab opens its recipe card', (await p.locator('[data-testid=recipe-card]').count()) === 1 && /Steps/.test(await p.locator('[data-testid=recipe-card]').textContent()));
  await shot(p, '07-plan-recipe-card');
  await p.mouse.click(4, 4);

  // check one off, move it to the pantry
  const firstGroup = p.locator('[data-aisle]').first();
  await firstGroup.locator('button').first().click();
  await settle(p);
  const afterCheck = await held(p, 'mf2_groceries');
  const ticked = afterCheck.filter((g) => g.checked);
  check('Ticking an item marks it bought', ticked.length === 1, ticked.map((g) => g.name).join(', '));
  // rebuilding the same week counts the ticked item as already bought, so it is not asked for again
  await p.getByRole('button', { name: /Plan my week for me/ }).click();
  await waitWeek(p);
  await p.getByRole('button', { name: 'Week before' }).click();
  await waitWeek(p);
  const again = await text(p);
  const tickedName = ticked[0] ? ticked[0].name.replace(/ \(cooked\)$/i, '') : '?';
  const haveLine = (again.match(/Already have \(pantry or ticked off\):[^.]*\./) || [''])[0];
  const onList = (await p.locator('[data-testid=week-list]').textContent()).includes(tickedName);
  // fails only if the ticked food is back on the list with nothing counted as already had
  check('Rebuilding the same week counts a ticked item as already bought', haveLine.includes(tickedName) || !onList, `${tickedName}: ${haveLine.includes(tickedName) ? 'counted as had' : 'not counted'}, ${onList ? 'still on list (remainder)' : 'not on list'}`);
  await p.mouse.click(4, 4);
  await p.waitForTimeout(300);
  await p.getByRole('button', { name: /move 1 bought to pantry/ }).click();
  await settle(p);
  const pantry = await held(p, 'mf2_pantry');
  const g2 = await held(p, 'mf2_groceries');
  const moved = ticked[0];
  check('Move to pantry: off the list, into the pantry with its amount', moved && !g2.some((g) => g.id === moved.id) && pantry.some((x) => x.name === moved.name && Math.abs(x.qty - moved.qty) < 0.01), moved ? `${moved.name} ${moved.qty}${moved.unitLabel || ''}` : '');
  await shot(p, '08-moved-to-pantry');

  // next week
  await p.getByRole('button', { name: /Plan my week for me/ }).click();
  await waitWeek(p);
  const week2 = await mealIds(p);
  const head2 = await text(p);
  const lastWeekSet = new Set(meals1Saved);
  const repeats = week2.filter((id) => lastWeekSet.has(id));
  const dinners2 = week2.filter((_, i) => i % 4 === 2);
  check('The next build skips the questions (answers remembered)', (await p.locator('[data-testid=week-questions]').count()) === 0);
  check('Next week avoids last week\'s recipes', repeats.length === 0 || /repeats? last week/.test(head2), repeats.length ? `${repeats.length} repeats, and the week says so` : 'no repeats');
  check('No dinner twice in the new week', new Set(dinners2).size === dinners2.length);
  await shot(p, '09-next-week');
  await p.getByRole('button', { name: /Save this week/ }).click();
  await settle(p);
  const plan2 = await held(p, 'mf2_plan');
  const w2 = plan2.filter((e) => e.source === 'week');
  const starts = [...new Set(w2.map((e) => e.date))].sort();
  check('The second week starts the day after the first and both are kept', w2.length === 56 && starts[0] === start1 && starts[7] === plusDays(start1, 7) && starts.length === 14, `${starts[0]} .. ${starts[starts.length - 1]}`);

  /* ================= device 2: data from before this feature ================= */
  const o = await device('old');
  const today = new Date(); const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const D0 = iso(today); const D1 = iso(new Date(today.getTime() + 86400000));
  const OLD = {
    mf2_settings: { unit: 'lb', days: 7, goals: { protein: '140', carbs: '180', fat: '60' }, goalMode: 'manual', coach: { goalType: 'cut', rate: 1 }, profile: null,
      meals: [{ id: 'breakfast', label: 'Breakfast', time: '08:00', kind: 'breakfast', emoji: '☀️' }, { id: 'lunch', label: 'Lunch', time: '12:30', kind: 'lunch', emoji: '🌤️' }, { id: 'dinner', label: 'Dinner', time: '18:30', kind: 'dinner', emoji: '🌙' }, { id: 'snack', label: 'Snacks', time: '', kind: 'snack', emoji: '🍎' }],
      remind: { enabled: false, nudge: true }, waterMl: 2000, fiberG: 30, sugarMaxG: 50 },
    mf2_onboarded: true,
    mf2_seed: 'dismissed',
    mf2_foods: [
      { id: 'f1', name: 'Chicken breast', category: 'Protein', protein: 31, carbs: 0, fat: 3.6, unit: 'g100' },
      { id: 'f2', name: 'White rice (cooked)', category: 'Grains', protein: 2.7, carbs: 28, fat: 0.3, unit: 'g100' },
      { id: 'f3', name: 'Broccoli', category: 'Produce', protein: 2.8, carbs: 7, fat: 0.4, unit: 'g100' },
    ],
    mf2_recipes: [{ id: 'r1', name: 'Chicken & Rice', emoji: '🍗', portions: 1, meals: ['lunch', 'dinner'], items: [{ foodId: 'f1', servings: 150 }, { foodId: 'f2', servings: 200 }] }],
    mf2_plan: [
      { id: 'e1', date: D0, meal: 'lunch', refType: 'recipe', refId: 'r1', name: 'Chicken & Rice', servings: 1, unitLabel: null, protein: 51.9, carbs: 56, fat: 6 },
      { id: 'e2', date: D1, meal: 'dinner', refType: 'food', refId: 'f3', name: 'Broccoli', servings: 150, unitLabel: 'g', protein: 0.028, carbs: 0.07, fat: 0.004 },
    ],
    mf2_groceries: [
      { id: 'g1', name: 'Spinach', category: 'Produce', qty: 200, unitLabel: 'g', protein: 0.029, carbs: 0.036, fat: 0.004, checked: false, source: 'manual' },
      { id: 'g2', name: 'Salmon', category: 'Protein', qty: 300, unitLabel: 'g', protein: 0.22, carbs: 0, fat: 0.12, checked: false, source: 'trainer', loggedBy: { name: 'Coach Dana', at: '2026-12-01T10:00:00.000Z' } },
      { id: 'g3', name: 'Greek yogurt', category: 'Dairy & Eggs', qty: 2, unitLabel: null, protein: 17, carbs: 6, fat: 0, checked: false, source: 'manual' },
    ],
    mf2_pantry: [
      { id: 'p1', name: 'Chicken breast', category: 'Protein', protein: 0.31, carbs: 0, fat: 0.036, unitLabel: 'g', qty: 600 },
      { id: 'p2', name: 'White rice (cooked)', category: 'Grains', protein: 0.027, carbs: 0.28, fat: 0.003, unitLabel: 'g', qty: 800 },
    ],
  };
  // seed IndexedDB from a same-origin page that does not run the app, then open the app
  await o.goto(new URL('landing.html', BASE).href);
  await o.evaluate((data) => new Promise((resolve, reject) => {
    const open = indexedDB.open('macroforge', 1);
    open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('kv')) open.result.createObjectStore('kv'); };
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      for (const [k, v] of Object.entries(data)) tx.objectStore('kv').put(JSON.stringify(v), k);
      tx.oncomplete = () => { open.result.close(); resolve(true); };
      tx.onerror = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  }), OLD);
  await o.goto(BASE);
  await o.getByRole('button', { name: 'Plan', exact: true }).first().waitFor();
  await o.waitForTimeout(800);
  const obOld = await text(o);
  check('An existing user is not sent through first run again', !obOld.includes('Set it up'));
  for (const k of ['mf2_plan', 'mf2_groceries', 'mf2_pantry', 'mf2_recipes', 'mf2_foods']) {
    const now = await held(o, k);
    check(`Old ${k.slice(4)} is untouched after loading this version`, JSON.stringify(now) === JSON.stringify(OLD[k]));
  }
  const sOld = await held(o, 'mf2_settings');
  check('Old settings keep their targets and gain no week answers until asked', sOld.goals.protein === '140' && !('week' in sOld));
  await tab(o, 'Plan');
  await o.waitForTimeout(400);
  const ot = await text(o);
  const oldAisles = await o.locator('[data-aisle]').evaluateAll((els) => els.map((e) => e.getAttribute('data-aisle')));
  check('Old list rows show, grouped by aisle from their category', ot.includes('Spinach') && ot.includes('Salmon') && ot.includes('Greek yogurt') && JSON.stringify(oldAisles) === JSON.stringify(['produce', 'meat', 'dairy']), oldAisles.join(' > '));
  check('The trainer\'s row keeps its badge', ot.includes('COACH DANA'));
  check('The pantry and today\'s planned meal show', ot.includes('Pantry · 2 items') && ot.includes('Chicken & Rice'));
  check('No priced total for rows that carry no price', !ot.includes('priced item'));
  await shot(o, '10-old-device-plan');

  // the other planner still works
  await o.getByRole('button', { name: /Plan from what I have/ }).click();
  await o.getByText('Builds your meal plan from what\'s on the grocery list and in the pantry').waitFor();
  check('"Plan from what I have" opens the existing generator', (await text(o)).includes('Write it to the plan'));
  await shot(o, '11-plan-from-what-i-have');
  await o.getByRole('button', { name: /Write it to the plan/ }).click();
  await settle(o);
  const genPlan = await held(o, 'mf2_plan');
  check('It still writes a plan from the list and pantry', genPlan.length > 0 && JSON.stringify(genPlan) !== JSON.stringify(OLD.mf2_plan) && genPlan.every((e) => e.source !== 'week'), `${genPlan.length} entries`);
  check('first_plan fired on the old device too', (await fired(o)).includes('first_plan'));
  const gAfter = await held(o, 'mf2_groceries'); const pAfter = await held(o, 'mf2_pantry');
  check('The generator left the list and pantry as they were', JSON.stringify(gAfter) === JSON.stringify(OLD.mf2_groceries) && JSON.stringify(pAfter) === JSON.stringify(OLD.mf2_pantry));

  // and the week planner uses the old pantry
  await o.getByRole('button', { name: /Plan my week for me/ }).click();
  await o.locator('[data-testid=week-questions]').waitFor();
  await o.getByRole('button', { name: /Build my week/ }).click();
  await waitWeek(o);
  const wt = await text(o);
  const usesChicken = (await mealIds(o)).some((id) => /chicken/.test(id || ''));
  check('The week planner takes pantry stock off the list', !usesChicken || wt.includes('Already have (pantry or ticked off): Chicken breast'), usesChicken ? 'week uses chicken' : 'week uses no chicken breast');
  await shot(o, '12-old-device-week');
} catch (e) {
  check('walk-through completed without a stuck step', false, String(e && e.message || e).split('\n')[0]);
}
await browser.close();
console.log('\nAPI calls (answered locally):'); console.log(apiLog.join('\n') || 'none');
const offMachine = [...new Set(refused)];
console.log('\nRequests off this machine (refused):', offMachine.length ? '\n' + offMachine.join('\n') : 'none');
check('Nothing reached macroforge.club', !refused.some((r) => /macroforge\.club/.test(r)) && !apiLog.some((r) => /macroforge\.club/.test(r)));
console.log('\nPage errors:', errors.length ? '\n' + errors.join('\n') : 'none');
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
console.log(`Screenshots: ${SHOTS}`);
process.exit(failed ? 1 : 0);

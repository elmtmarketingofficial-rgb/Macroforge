# "Plan my week for me": what was built and how it was checked

Branch `feat/plan-my-week`, from `main` at `6ba34ab`. Written 12 Dec 2026.
Nothing here is deployed, pushed or merged. The decision this builds is in
`ROADMAP.md`, "Plan my week for me" (decided 12 Dec 2026).

## What was built

| Piece | File | What it is |
|---|---|---|
| Foods | `src/lib/week-foods.ts` | 64 whole foods. Starter-pack foods take their macros from `starter.ts` at load; the 13 added foods carry USDA FoodData Central (SR Legacy) values with the FDC id. Each food says how a purchase turns into recipe weight (`yield`, with its source) and the pack it is sold in. |
| Prices | `src/lib/week-prices.ts` | One price per food, each with `basis`, `source` and `period`: **16 BLS** average prices (U.S. city average, November 2026), **22 USDA ERS** Fruit and Vegetable Prices (2023), **26 estimates**. |
| Recipes | `src/lib/week-recipes.ts` | 43 one-plate recipes written for this app: 9 breakfast, 21 lunch, 26 dinner, 9 snack (some suit more than one meal). Steps carry USDA safe temperatures. Macros, cost and the labels high protein / quick / budget / plant-forward are computed; "comfort" is the only hand-set label. |
| Builder | `src/lib/week.ts` | Builds 7 days for the person's meal slots near their daily targets (portions scaled 0.5×–2.5×), honouring never-include, kitchen, last week's recipes and no dinner twice. One shopping list: what the meals use, minus the pantry, rounded up to whole packs, priced, grouped by aisle, with a total. With a budget it trades to cheaper meals while keeping each day near target; if it still cannot fit it says by how much. Swap one meal. Helpers to save into the plan, recipes, foods and list stores. |
| Aisles | `src/lib/aisles.ts` | Store order and the category → aisle map used by the Plan tab list. |
| Screen | `src/core/WeekPlanner.jsx` | Loaded on demand (its own 81.63 kB chunk). Four questions once (budget, what matters, never include, kitchen, plus "I already have the basics"), remembered in `settings.week` and editable from the week screen. The week day by day, a recipe card per meal, Swap per meal, the list by aisle, the budget line, Save. |
| Plan tab | `src/core/App.jsx` | "Plan my week for me" is the main action; the existing generator stays as "Plan from what I have". The list is grouped by aisle. Rows from a week show the shop amount ("2 onions", "1.5 lb") and price; a planned week meal opens its recipe card. |
| First run | `src/core/App.jsx` | A "Your first week" step after the targets, skippable. "Build my first week" opens the planner; first run picks up at the kitchen step when it closes. |

Saving writes: plan entries `{id, date, meal, refType:'recipe', refId, name, servings, unitLabel:null, protein, carbs, fat}` plus `source:'week'` and `lib`, replacing every planned entry in the 7 days (as the other generator does, and the screen says so); grocery rows `{id, name, category, qty, unitLabel, protein, carbs, fat, checked, source:'week'}` plus `aisle, weekOf, buy, price, priceBasis` and `staple` on staples; any missing foods and library recipes (matched by name; a library recipe is reused through its `lib` id); `settings.week`; `trackOnce('first_plan')`. Every added field is optional. Categories stay within the nine the trainer side and the assistants read.

Not built (roadmap "not in v1"): your own store's prices, sending the list to a store, recipe import, cooking for a household. No billing, paywall or price anywhere.

## Checks, with results

All run on the final commit's code, one at a time, on this laptop.

| Check | Result |
|---|---|
| `npx vitest run` | **15 files, 316 tests passed** (main: 13 files, 278). New: `src/lib/week.test.ts` (37) and `test/week-words.test.ts` (1). |
| `npx tsc --noEmit` | **11 errors, line-for-line identical to main's 11** (engine.test, off.test, planner.test, reminders.ts, starter.test, main.tsx). None added. |
| `npm run build` | Passes. `WeekPlanner` chunk 81.63 kB (24.18 kB gzip); main bundle 369.84 kB. Precache 18 entries. |
| Functions in `api/` | **12** (broadcast, elite, feedback, invite, og, photo, push/subscribe, push/tick, report, signup, sync, track). `api/` is untouched on this branch. |
| `test/browser/week-walkthrough.mjs` | **44 passed, 0 failed.** |
| `test/browser/elite-walkthrough.mjs` (existing) | **82 passed, 0 failed** after adding one click for the new first-run step. Its page errors are the 404/429/403 answers its own refusal checks provoke. |
| No production traffic | Every `/api/` call in the walk-through was answered locally (`app_new`, `join_view`, `first_plan` events only). Requests off the machine were refused and listed: `fonts.googleapis.com`, `va.vercel-scripts.com`. Nothing reached macroforge.club. |

What the unit tests cover: every day within 10% of target calories with protein 85–115% of target for four different targets, and the week within 5%; seven days × every slot; same answers give the same week; no dinner twice and no dish twice in a day; never-include by group and by food name; a week with no meat or fish still fills; microwave-only and no-appliance kitchens; last week's recipes avoided; priorities lean the week; pack rounding against a hand recomputation; pantry subtraction (including a wrong-unit pantry row being ignored); aisle grouping order; every row's price recomputed from the price table and the total; the cupboard-basics answer; a generous budget fits, a budget makes the week cheaper while 6+ days stay near target, a $40 budget says how far over; the budget line wording; swap changes only that meal, re-prices, keeps the dinner rule, cycles through every option then returns null, respects never-include and kitchen, keeps its cost weight; save helpers (recipes added once and reused, a same-named food in another unit kept, plan-entry and grocery-row shapes); last week's recipe ids from the saved plan. Data checks: every recipe food exists, every food is used and priced with a basis and source, BLS sources carry a series id, estimates say so, starter macros unchanged, added foods have FDC ids, no food from the narrow tip of the pyramid, macros computed, safe temperatures and rests in the steps. `test/week-words.test.ts` fails if the inspiring app is named anywhere in `src`, `api`, `test`, `mcp`, `public` or the root files other than `ROADMAP.md` (its control: it does find the name in `ROADMAP.md`).

What the walk-through does (headless Chromium, 390×844, service workers blocked):
- **New phone:** first run → targets 150/200/65 → "Build my first week" → four questions ($100, high protein, never pork) → a full week in about 1 second (982–1,292 ms across runs) → the budget line read "About $128, $28 over your $100" → a recipe card → swaps change the dish each time and the total moved ($128 → $132 → $134) → Save → first run resumes at the kitchen step → the stores hold 28 recipe entries (the swapped week exactly), 43 priced rows with valid categories, `settings.week`, `first_plan` → Plan tab list in aisle order → a planned meal opens its recipe card → tick Apple → rebuilding that week counts it as already had → move to pantry (Apple 364 g, gone from the list) → next week builds without the questions, repeats none of last week's recipes and no dinner → saved, 56 entries over 14 days.
- **Phone with older data** (plan, a recipe, a trainer's list row, pantry, seeded before the app loads): not sent through first run; plan, list, pantry, recipes and foods unchanged after loading (compared as JSON); settings keep their targets; list grouped produce > meat > dairy; trainer badge shown; no priced total for unpriced rows; "Plan from what I have" writes a 14-entry plan, fires `first_plan`, leaves list and pantry alone; the week planner takes the pantry's chicken off the list.

Run it yourself (from the repo folder, so Tailwind loads):

```
npx vite --port 5199 --strictPort --host 127.0.0.1
PLAYWRIGHT_DIR=<folder whose node_modules has playwright> node test/browser/week-walkthrough.mjs http://127.0.0.1:5199/ [screenshot dir]
```

## An existing bug fixed on the way

Every view's entrance animation (`.fadein`) filled `both`, so after it ended the view still counted as transformed, and that makes it the containing block for `position: fixed` children. A modal opened from a long Plan tab, including the existing generator, was centred inside the whole view. Measured on a 40-row list: the panel's top was 1,760 px down a 844 px screen. With `backwards` fill (same entrance), the panel's top was 156 px. One line in `App.jsx`.

## Independent review

One adversarial review (a separate agent, read-only) checked the code and the data. It ran the BLS API for all 15 BLS rows and the ERS files for all 22 ERS rows (all matched), and the FDC API for 7 of the 13 FDC ids (all matched) before a rate limit. No criticals. Fixed from it: butter has a BLS average (`APU0000FS1101`, $3.727; I confirmed the value and the item name "Butter, stick, per lb." on BLS myself); items ticked as bought now count as had when a week is rebuilt; a swap keeps the budget weight its week was built with; first run offers the week to people who skip targets; the beef stir-fry rests 3 minutes; staples from a week's list are left out of "Plan from what I have" (its 50 g steps could plan olive oil or spices as food; the reviewer read this in `planner.ts`, it was not run); moving bought rows to the pantry merges only rows in the same unit; the cooked-grams field is labelled; two walk-through checks that could only pass are now real checks, and a check that a ticked item is not asked for again was added. Not changed: `ROADMAP.md` line 309 names the inspiring app outside the quote ("…'s public page, read 12 Dec"); that text came from main unchanged and is left for whoever owns the roadmap.

## Decisions made here that the roadmap does not settle

1. **Targets before money.** To save money the builder will not push a near day outside 10% of calories or below 85% of protein. It may pick a cheaper week that has at most one more day outside that band than the best-fitting week, and then says so on screen. Otherwise it shows the overage. Measured on the final code (150/200/65 g a day, never pork): no budget, about $194; $100 budget, about $132 ($32 over; $28 over with "High protein" picked, as in the walk-through); $100 with the cupboard basics ticked, about $100 and $98 (fits); $150 budget, about $147.
2. **The first list includes cupboard basics** (olive oil, butter, honey, peanut butter, four spices: about $25–36 of the week in the runs above) unless the person ticks "I already have…". The list says how much of the total they are.
3. **A week starts today** by default (or the day after the last saved week), not next Monday. Arrows move it a week.
4. **Every list is grouped by aisle now**, including rows that never came from the planner (their category maps to an aisle; the category itself is unchanged).
5. **"Plant-forward" means no meat or fish**; eggs and dairy can appear.
6. **Budget presets** $75, $100, $125, $150 for one person, plus any amount.
7. **Moving bought items to the pantry** merges only same-unit rows (before, any same-named row).

## What I could not verify

- **Real phones.** Only headless Chromium. Not iOS Safari, not a slow Android. The week took about 1 second here; on a phone it runs on the main thread and is unmeasured.
- **The recipes in a kitchen.** Written fresh and read against USDA safe temperatures; nobody has cooked them, and no dietitian has read them.
- **Six of the 13 FDC values against the API** (corn tortilla 175036, canned tomatoes 170051, cumin 170923, cinnamon 171320, chili powder 171319, paprika 171329). They come from the SR Legacy bulk download (`FoodData_Central_sr_legacy_food_csv_2018-04.zip`); the API rate limit stopped a second look.
- **Estimates are estimates.** 26 prices, the pack sizes (typical US sizes), and four yields (canned tuna, garlic, ginger, lemon) have no public source. They are marked `estimate` in code and "est." on screen. ERS yields for vegetables usually eaten cooked include cooking, so those lines err toward buying a little more.
- **ERS prices are 2023 figures**, not adjusted to 2026.
- **An older app version syncing with these records.** The new fields are optional and the app's record edits spread whole records, so they should ride along; that was read in the code, not run.
- **`test/browser/non-elite-capture.mjs` / `non-elite-diff.mjs`** were not run; the capture script got the same one-click first-run update.

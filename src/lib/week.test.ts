import { describe, it, expect } from 'vitest';
import { calsFrom } from './engine';
import { STARTER_FOODS } from './starter';
import { WEEK_FOODS, FOOD_BY_NAME, foodNamed, MEAT_GROUPS } from './week-foods';
import { PRICES, PRICE_BY_FOOD, priceOf } from './week-prices';
import { WEEK_RECIPES, type LibRecipe } from './week-recipes';
import {
  buildWeek, swapMeal, budgetLine, buyFor, libraryFacts, plateFacts, allowedRecipes,
  lastWeekIds, materialize, toPlanEntries, toGroceryRows, AISLES, NEAR, type WeekInputs, type WeekPlan,
} from './week';

const SLOTS = [
  { id: 'breakfast', kind: 'breakfast' }, { id: 'lunch', kind: 'lunch' },
  { id: 'dinner', kind: 'dinner' }, { id: 'snack', kind: 'snack' },
];
const GOALS = { protein: 150, carbs: 200, fat: 65 };
const base = (over: Partial<WeekInputs> = {}): WeekInputs => ({ goals: GOALS, slots: SLOTS, startDate: '2026-12-14', ...over });
const kcalOf = (g: { protein: number; carbs: number; fat: number }) => calsFrom(g.protein, g.carbs, g.fat);
const recipeOf = (id: string | null) => WEEK_RECIPES.find((r) => r.id === id) as LibRecipe;
const foodsIn = (id: string | null) => recipeOf(id).items.map(([n]) => foodNamed(n)!);
const GROCERY_CATEGORIES = ['Produce', 'Protein', 'Dairy & Eggs', 'Grains', 'Pantry', 'Frozen', 'Snacks', 'Beverages', 'Other'];

/* ---------------- the data ---------------- */

describe('week data', () => {
  it('has about 40 recipes covering every meal of the day', () => {
    expect(WEEK_RECIPES.length).toBeGreaterThanOrEqual(40);
    for (const kind of ['breakfast', 'lunch', 'dinner', 'snack'] as const) {
      expect(WEEK_RECIPES.filter((r) => r.meals.includes(kind)).length, kind).toBeGreaterThanOrEqual(7);
    }
    expect(new Set(WEEK_RECIPES.map((r) => r.id)).size).toBe(WEEK_RECIPES.length);
    expect(new Set(WEEK_RECIPES.map((r) => r.name)).size).toBe(WEEK_RECIPES.length);
  });

  it('every recipe is complete: foods that exist, numbered steps, times, kitchen', () => {
    for (const r of WEEK_RECIPES) {
      expect(r.portions, r.id).toBe(1);
      expect(r.emoji, r.id).toBeTruthy();
      expect(r.steps.length, r.id).toBeGreaterThanOrEqual(1);
      r.steps.forEach((s) => expect(s.trim().length, r.id).toBeGreaterThan(10));
      expect(r.prep, r.id).toBeGreaterThan(0);
      expect(r.cook, r.id).toBeGreaterThanOrEqual(0);
      r.needs.forEach((a) => expect(['stovetop', 'oven', 'microwave', 'airfryer'], r.id).toContain(a));
      for (const [name, amount] of r.items) {
        expect(foodNamed(name), `${r.id}: ${name}`).toBeTruthy();
        expect(amount, `${r.id}: ${name}`).toBeGreaterThan(0);
      }
      // a dish that cooks says so: no "cook 0" recipe needs the stovetop or oven
      if (r.cook === 0) expect(r.needs.filter((a) => a !== 'microwave'), r.id).toEqual([]);
    }
  });

  it('every food is a whole food from the wide end of the pyramid, used by a recipe, with a price', () => {
    const used = new Set(WEEK_RECIPES.flatMap((r) => r.items.map(([n]) => n.toLowerCase())));
    for (const f of WEEK_FOODS) {
      expect(GROCERY_CATEGORIES, f.name).toContain(f.category);
      expect(['Snacks', 'Beverages'], f.name).not.toContain(f.category);
      expect(used.has(f.name.toLowerCase()), `${f.name} is in no recipe`).toBe(true);
      const p = priceOf(f.name);
      expect(p, f.name).toBeTruthy();
      expect(['bls', 'ers', 'estimate'], f.name).toContain(p!.basis);
      expect(p!.source.length, f.name).toBeGreaterThan(10);
      expect(p!.period, f.name).toBeTruthy();
      expect(p!.usd, f.name).toBeGreaterThan(0);
      expect(f.buy.yield, f.name).toBeGreaterThan(0);
      expect(f.buy.pack, f.name).toBeGreaterThan(0);
    }
    expect(PRICES.length).toBe(WEEK_FOODS.length);
    expect(PRICE_BY_FOOD.size).toBe(WEEK_FOODS.length);
  });

  it('official prices name their series; estimates say they are estimates', () => {
    for (const p of PRICES) {
      if (p.basis === 'bls') expect(p.source, p.food).toMatch(/^BLS APU0000[0-9A-Z]{6}\b/);
      if (p.basis === 'ers') expect(p.source, p.food).toMatch(/USDA ERS/);
      if (p.basis === 'estimate') expect(p.source, p.food).toMatch(/^Estimate/);
    }
  });

  it('starter-pack foods keep the starter numbers; added foods cite USDA FDC', () => {
    const starter = new Map(STARTER_FOODS.map((f: any) => [f.name.toLowerCase(), f]));
    for (const f of WEEK_FOODS) {
      const s: any = starter.get(f.name.toLowerCase());
      if (s) {
        expect([f.protein, f.carbs, f.fat], f.name).toEqual([s.protein, s.carbs, s.fat]);
        expect(f.unit, f.name).toBe(s.unit === 'g100' ? 'g100' : 'serving');
      } else {
        expect(f.fdc, `${f.name} needs an FDC id`).toBeGreaterThan(100000);
      }
    }
  });

  it('recipe macros are computed from the foods', () => {
    const r = recipeOf('lemon-garlic-chicken-rice');
    const want = { protein: 0, carbs: 0, fat: 0 };
    for (const [n, amt] of r.items) {
      const f = FOOD_BY_NAME.get(n.toLowerCase())!;
      const per = f.unit === 'g100' ? amt / 100 : amt;
      want.protein += f.protein * per; want.carbs += f.carbs * per; want.fat += f.fat * per;
    }
    const got = plateFacts(r.id)!;
    expect(got.macros.protein).toBeCloseTo(want.protein, 6);
    expect(got.macros.carbs).toBeCloseTo(want.carbs, 6);
    expect(got.macros.fat).toBeCloseTo(want.fat, 6);
    expect(got.kcal).toBeCloseTo(kcalOf(want), 6);
  });

  it('labels are computed: quick, high protein and plant-forward follow their definitions', () => {
    for (const f of libraryFacts().values()) {
      expect(f.tags.includes('quick'), f.recipe.id).toBe(f.recipe.prep + f.recipe.cook <= 30);
      expect(f.tags.includes('protein'), f.recipe.id).toBe((f.macros.protein * 4) / f.kcal >= 0.3);
      const meat = f.items.some(({ food }) => (food.groups || []).some((g) => MEAT_GROUPS.includes(g)));
      expect(f.tags.includes('plant'), f.recipe.id).toBe(!meat);
      expect(f.tags.includes('comfort'), f.recipe.id).toBe(!!f.recipe.comfort);
    }
  });

  it('steps carry the safe temperatures for meat, fish and eggs', () => {
    const has = (r: LibRecipe, g: string) => r.items.some(([n]) => (foodNamed(n)!.groups || []).includes(g as any));
    const text = (r: LibRecipe) => r.steps.join(' ');
    for (const r of WEEK_RECIPES) {
      if (has(r, 'poultry')) expect(text(r), r.id).toMatch(/165°F/);
      if (r.items.some(([n]) => n === 'Ground beef 90/10')) expect(text(r), r.id).toMatch(/160°F/);
      if (r.items.some(([n]) => n === 'Sirloin steak' || n === 'Pork chop')) {
        expect(text(r), r.id).toMatch(/145°F/);
        expect(text(r), r.id).toMatch(/rest it 3 minutes|rest 3 minutes|let it rest 3 minutes/i);
      }
      if (r.items.some(([n]) => n === 'Salmon' || n === 'Tilapia')) expect(text(r), r.id).toMatch(/145°F/);
      if (r.items.some(([n]) => n === 'Shrimp')) expect(text(r), r.id).toMatch(/opaque/);
      if (r.items.some(([n]) => n === 'Egg')) expect(text(r), r.id).toMatch(/runny|firm|160°F|wet batter|12 minutes/);
    }
  });

});

/* ---------------- the week ---------------- */

describe('buildWeek', () => {
  it('lands every day near the macro targets, for different targets', () => {
    const targets = [GOALS, { protein: 120, carbs: 250, fat: 70 }, { protein: 180, carbs: 160, fat: 80 }, { protein: 100, carbs: 200, fat: 55 }];
    for (const goals of targets) {
      const w = buildWeek(base({ goals }));
      const tk = kcalOf(goals);
      expect(w.meals.every((m) => m.recipeId), JSON.stringify(goals)).toBe(true);
      for (const d of w.daily) {
        expect(Math.abs(d.kcal - tk) / tk, `${JSON.stringify(goals)} ${d.date} kcal`).toBeLessThanOrEqual(NEAR.kcal);
        expect(d.macros.protein / goals.protein, `${JSON.stringify(goals)} ${d.date} protein`).toBeGreaterThanOrEqual(NEAR.protein);
        expect(d.macros.protein / goals.protein, `${JSON.stringify(goals)} ${d.date} protein`).toBeLessThanOrEqual(1.15);
      }
      // the week as a whole within 5% on calories and protein
      const sum = w.daily.reduce((a, d) => ({ protein: a.protein + d.macros.protein, carbs: a.carbs + d.macros.carbs, fat: a.fat + d.macros.fat }), { protein: 0, carbs: 0, fat: 0 });
      expect(Math.abs(kcalOf(sum) / 7 - tk) / tk).toBeLessThanOrEqual(0.05);
      expect(Math.abs(sum.protein / 7 - goals.protein) / goals.protein).toBeLessThanOrEqual(0.05);
      expect(w.notes).toEqual([]);
    }
  });

  it('plans seven days of every meal slot, from the start date', () => {
    const w = buildWeek(base());
    expect(w.dates).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(w.meals.length).toBe(28);
    for (const m of w.meals) expect(recipeOf(m.recipeId).meals, m.recipeId!).toContain(m.kind);
  });

  it('is the same week for the same answers', () => {
    const a = buildWeek(base({ budget: 120 })); const b = buildWeek(base({ budget: 120 }));
    expect(a.meals.map((m) => [m.recipeId, m.scale])).toEqual(b.meals.map((m) => [m.recipeId, m.scale]));
    expect(a.list.total).toBe(b.list.total);
  });

  it('never cooks the same dinner twice in a week, nor the same dish twice in a day', () => {
    const w = buildWeek(base());
    const dinners = w.meals.filter((m) => m.kind === 'dinner').map((m) => m.recipeId);
    expect(new Set(dinners).size).toBe(dinners.length);
    for (const date of w.dates) {
      const day = w.meals.filter((m) => m.date === date).map((m) => m.recipeId);
      expect(new Set(day).size, date).toBe(day.length);
    }
  });

  it('leaves out everything on the never list, by group or by name', () => {
    const w = buildWeek(base({ never: ['poultry', 'beef', 'Egg'] }));
    for (const m of w.meals) {
      for (const f of foodsIn(m.recipeId)) {
        expect(f.groups || [], `${m.recipeId}: ${f.name}`).not.toContain('poultry');
        expect(f.groups || [], `${m.recipeId}: ${f.name}`).not.toContain('beef');
        expect(f.name, m.recipeId!).not.toBe('Egg');
      }
    }
    expect(w.list.rows.map((r) => r.name)).not.toContain('Egg');
    expect(w.list.rows.map((r) => r.name)).not.toContain('Chicken breast');
  });

  it('a plant-forward week with no meat or fish at all still fills every meal', () => {
    const w = buildWeek(base({ never: [...MEAT_GROUPS], goals: { protein: 110, carbs: 230, fat: 65 } }));
    expect(w.meals.every((m) => m.recipeId)).toBe(true);
    for (const m of w.meals) for (const f of foodsIn(m.recipeId)) for (const g of MEAT_GROUPS) expect(f.groups || []).not.toContain(g);
  });

  it('only uses the kitchen the person has', () => {
    const micro = buildWeek(base({ kitchen: ['microwave'] }));
    expect(micro.meals.filter((m) => m.recipeId).length).toBe(28);
    for (const m of micro.meals) recipeOf(m.recipeId).needs.forEach((a) => expect(a, m.recipeId!).toBe('microwave'));
    // three microwave or no-cook dinners can't fill seven nights without repeats, and the week says so
    expect(micro.notes.join(' ')).toMatch(/dinners? repeats?/);
    const none = allowedRecipes(libraryFacts(), { kitchen: [] });
    expect(none.length).toBeGreaterThan(5);
    none.forEach((f) => expect(f.recipe.needs).toEqual([]));
    const noAir = buildWeek(base());
    expect(noAir.meals.map((m) => m.recipeId)).not.toContain('air-fryer-paprika-chicken');
  });

  it('says so when the kitchen leaves a meal with nothing to cook', () => {
    const w = buildWeek(base({ kitchen: [], never: ['dairy', 'fish', 'peanut', 'treenut'] }));
    const empty = w.meals.filter((m) => !m.recipeId);
    if (empty.length) expect(w.notes.join(' ')).toMatch(/left empty/);
    expect(w.meals.length).toBe(28);
  });

  it('does not repeat last week’s recipes when the library has others', () => {
    const a = buildWeek(base());
    const used = [...new Set(a.meals.map((m) => m.recipeId as string))];
    const b = buildWeek(base({ startDate: '2026-12-21', lastWeek: used }));
    const dinnersB = b.meals.filter((m) => m.kind === 'dinner').map((m) => m.recipeId);
    for (const id of dinnersB) expect(used, `dinner ${id} repeats`).not.toContain(id);
    const overlap = b.meals.filter((m) => used.includes(m.recipeId as string));
    // only where a slot had run out of others, and then the week says so
    if (overlap.length) expect(b.notes.join(' ')).toMatch(/repeat last week/);
    expect(overlap.length).toBeLessThanOrEqual(7);
  });

  it('prefers what the person asked for', () => {
    const plain = buildWeek(base());
    const plant = buildWeek(base({ priorities: ['plant'], goals: { protein: 110, carbs: 230, fat: 65 } }));
    const plainPlant = buildWeek(base({ goals: { protein: 110, carbs: 230, fat: 65 } }));
    const count = (w: WeekPlan, tag: string) => w.meals.filter((m) => plateFacts(m.recipeId!)!.tags.includes(tag as any)).length;
    expect(count(plant, 'plant')).toBeGreaterThan(count(plainPlant, 'plant'));
    const quick = buildWeek(base({ priorities: ['quick'] }));
    expect(count(quick, 'quick')).toBeGreaterThan(count(plain, 'quick'));
  });
});

/* ---------------- the list and its money ---------------- */

/** The list, recomputed from the meals by hand. */
function needsByHand(w: WeekPlan): Map<string, number> {
  const need = new Map<string, number>();
  for (const m of w.meals) {
    if (!m.recipeId) continue;
    for (const [n, amt] of recipeOf(m.recipeId).items) need.set(n, (need.get(n) || 0) + amt * m.scale);
  }
  return need;
}

describe('the shopping list', () => {
  it('buys what the meals use, in whole packs, and no more than one pack over', () => {
    const w = buildWeek(base());
    const need = needsByHand(w);
    expect(w.list.rows.length).toBe(need.size);
    for (const r of w.list.rows) {
      const f = foodNamed(r.name)!;
      const n = need.get(r.name)!;
      expect(r.need).toBeCloseTo(n, 0);
      const perPack = f.buy.pack * f.buy.yield;            // recipe units one pack gives
      expect(r.packs * perPack + 1e-6, r.name).toBeGreaterThanOrEqual(n);
      expect((r.packs - 1) * perPack, r.name).toBeLessThan(n);
      expect(r.qty).toBeCloseTo(r.packs * perPack, 0);
    }
  });

  it('subtracts the pantry and leaves fully stocked foods off the list', () => {
    const first = buildWeek(base());
    const need = needsByHand(first);
    // stock all of one food, half of another
    const rows = first.list.rows.filter((r) => r.unitLabel === 'g');
    const full = rows[0]; const half = rows[1];
    const pantry = [
      { name: full.name, qty: need.get(full.name)! + 50, unitLabel: 'g' },
      { name: half.name, qty: Math.floor(need.get(half.name)! / 2), unitLabel: 'g' },
      { name: 'Egg', qty: 3, unitLabel: 'g' },                       // wrong unit: eggs are counted, so ignored
    ];
    const w = buildWeek(base({ pantry }));
    const needW = needsByHand(w);
    const have = new Map(pantry.filter((p) => p.name !== 'Egg').map((p) => [p.name, p.qty]));
    for (const r of w.list.rows) {
      const f = foodNamed(r.name)!;
      const left = (needW.get(r.name) || 0) - (have.get(r.name) || 0);
      expect(left, r.name).toBeGreaterThan(0);
      const perPack = f.buy.pack * f.buy.yield;
      expect(r.packs * perPack + 1e-6, r.name).toBeGreaterThanOrEqual(left);
      expect((r.packs - 1) * perPack, r.name).toBeLessThan(left);
    }
    for (const [name, q] of have) {
      if ((needW.get(name) || 0) <= q) expect(w.list.rows.map((r) => r.name), name).not.toContain(name);
      if (needW.get(name)) expect(w.list.fromPantry.map((p) => p.name)).toContain(name);
    }
  });

  it('buyFor rounds up to whole packs after the pantry', () => {
    const rice = foodNamed('White rice (cooked)')!;
    const perPack = rice.buy.pack * rice.buy.yield;
    expect(buyFor(rice, 100, 100).packs).toBe(0);
    expect(buyFor(rice, 100, 0).packs).toBe(1);
    expect(buyFor(rice, perPack + 1, 0).packs).toBe(2);
    expect(buyFor(rice, perPack + 1, 2).packs).toBe(1);
  });

  it('groups rows by aisle in store order, each row once', () => {
    const w = buildWeek(base());
    const order = AISLES.map((a) => a.id);
    const seen = w.list.byAisle.map(([a]) => a);
    expect(seen).toEqual(order.filter((a) => seen.includes(a)));
    const flat = w.list.byAisle.flatMap(([a, rows]) => rows.map((r) => { expect(r.aisle).toBe(a); expect(foodNamed(r.name)!.aisle).toBe(a); return r.name; }));
    expect(flat.sort()).toEqual(w.list.rows.map((r) => r.name).sort());
    w.list.byAisle.forEach(([, rows]) => expect(rows.length).toBeGreaterThan(0));
  });

  it('prices every row from the table and adds them up', () => {
    const w = buildWeek(base());
    let sum = 0;
    for (const r of w.list.rows) {
      const f = foodNamed(r.name)!; const p = priceOf(r.name)!;
      const asSold = r.packs * f.buy.pack;
      const want = p.perUnit != null ? p.perUnit * asSold : (p.per100g! * asSold) / 100;
      expect(r.usd, r.name).toBeCloseTo(want, 6);
      expect(r.basis).toBe(p.basis);
      sum += r.usd;
    }
    expect(w.list.total).toBe(Math.round(sum * 100) / 100);
    expect(w.list.estimates).toBe(w.list.rows.filter((r) => r.basis === 'estimate').length);
    expect(w.budget.total).toBe(w.list.total);
  });

  it('the cupboard-basics answer takes the staples off the list and out of the total', () => {
    const w = buildWeek(base({ basics: true }));
    expect(w.list.rows.some((r) => r.staple)).toBe(false);
    expect(w.list.assumed.length).toBeGreaterThan(0);
    w.list.assumed.forEach((n) => expect(foodNamed(n)!.buy.staple).toBe(true));
  });
});

describe('the budget', () => {
  it('fits a generous budget and says how much of it the list uses', () => {
    const w = buildWeek(base({ budget: 400 }));
    expect(w.budget.fits).toBe(true);
    expect(w.budget.over).toBe(0);
    expect(budgetLine(w.budget)).toBe(`About $${Math.round(w.list.total)} of your $400`);
  });

  it('a budget makes the week cheaper than no budget, still near the targets', () => {
    const free = buildWeek(base());
    const tight = buildWeek(base({ budget: 100 }));
    expect(tight.list.total).toBeLessThan(free.list.total);
    const tk = kcalOf(GOALS);
    const near = tight.daily.filter((d) => Math.abs(d.kcal - tk) / tk <= NEAR.kcal && d.macros.protein >= NEAR.protein * GOALS.protein).length;
    expect(near).toBeGreaterThanOrEqual(6);
  });

  it('when it cannot fit, it says by how much', () => {
    const w = buildWeek(base({ budget: 40 }));
    expect(w.budget.fits).toBe(false);
    expect(w.budget.over).toBe(Math.round(w.list.total) - 40);
    expect(w.budget.over).toBeGreaterThan(0);
    expect(budgetLine(w.budget)).toBe(`About $${Math.round(w.list.total)}, $${w.budget.over} over your $40`);
  });

  it('the budget line without a budget is just the total, and always "about"', () => {
    expect(budgetLine({ limit: null, total: 83.6, over: 0, fits: null })).toBe('About $84 for the week');
    expect(budgetLine({ limit: 100, total: 83.6, over: 0, fits: true })).toBe('About $84 of your $100');
    expect(budgetLine({ limit: 100, total: 112.2, over: 12, fits: false })).toBe('About $112, $12 over your $100');
  });
});

/* ---------------- swapping a meal ---------------- */

describe('swapMeal', () => {
  it('changes only that meal and re-prices the list', () => {
    const w = buildWeek(base());
    const i = 2;                                           // Monday dinner
    const s = swapMeal(w, i)!;
    expect(s).toBeTruthy();
    expect(s.meals[i].recipeId).not.toBe(w.meals[i].recipeId);
    s.meals.forEach((m, j) => { if (j !== i) expect([m.recipeId, m.scale]).toEqual([w.meals[j].recipeId, w.meals[j].scale]); });
    // the list follows the new week exactly
    const need = needsByHand(s);
    expect(s.list.rows.length).toBe(need.size);
    for (const [n] of recipeOf(s.meals[i].recipeId).items) expect(s.list.rows.map((r) => r.name)).toContain(n);
    expect(s.list.total).toBe(Math.round(s.list.rows.reduce((a, r) => a + r.usd, 0) * 100) / 100);
    // a swapped dinner keeps the no-repeat rule
    const dinners = s.meals.filter((m) => m.kind === 'dinner').map((m) => m.recipeId);
    expect(new Set(dinners).size).toBe(dinners.length);
  });

  it('keeps offering new dishes when swapped again, then runs out honestly', () => {
    const w = buildWeek(base());
    const i = 3;                                           // Monday snack
    const seen = [w.meals[i].recipeId as string];
    let cur: WeekPlan | null = w;
    for (let k = 0; k < 20 && cur; k++) {
      cur = swapMeal(cur, i, seen);
      if (cur) { expect(seen).not.toContain(cur.meals[i].recipeId); seen.push(cur.meals[i].recipeId as string); }
    }
    expect(cur).toBeNull();
    expect(seen.length).toBeGreaterThan(4);
  });

  it('a swap keeps the money weight the week was built with', () => {
    const w = buildWeek(base({ budget: 60 }));
    const s = swapMeal(w, 1)!;
    expect(s.costWeight).toBe(w.costWeight);
    expect(w.costWeight).toBeGreaterThanOrEqual(1);
  });

  it('respects the never list and kitchen when swapping', () => {
    const w = buildWeek(base({ never: ['fish', 'shellfish'], kitchen: ['stovetop'] }));
    for (let i = 0; i < 8; i++) {
      const s = swapMeal(w, i);
      if (!s) continue;
      const r = recipeOf(s.meals[i].recipeId);
      r.needs.forEach((a) => expect(a).toBe('stovetop'));
      for (const f of foodsIn(r.id)) { expect(f.groups || []).not.toContain('fish'); expect(f.groups || []).not.toContain('shellfish'); }
    }
  });
});

/* ---------------- into the app's stores ---------------- */

describe('saving the week', () => {
  let n = 0; const idFn = () => `id${++n}`;

  it('adds each recipe once, with its foods, and reuses them next time', () => {
    const w = buildWeek(base());
    const userFoods = [{ id: 'mine', name: 'Chicken breast', category: 'Protein', protein: 31, carbs: 0, fat: 3.6, unit: 'g100' }];
    const one = materialize(w, { foods: userFoods, recipes: [], idFn });
    const ids = new Set(w.meals.map((m) => m.recipeId));
    expect(one.recipes.length).toBe(ids.size);
    expect(one.foods.filter((f) => f.name === 'Chicken breast').length).toBe(1);   // matched by name, not duplicated
    for (const rec of one.recipes) {
      const lib = recipeOf(rec.lib);
      expect(rec.items.length).toBe(lib.items.length);
      rec.items.forEach((it: any, k: number) => {
        const food = one.foods.find((f) => f.id === it.foodId);
        expect(food.name.toLowerCase().startsWith(lib.items[k][0].toLowerCase())).toBe(true);
        expect(it.servings).toBe(lib.items[k][1]);
      });
    }
    const two = materialize(w, { foods: one.foods, recipes: one.recipes, idFn });
    expect(two.addedRecipes).toBe(0);
    expect(two.addedFoods).toBe(0);
  });

  it('keeps a same-named food logged in the other unit, and adds one that fits', () => {
    const w = buildWeek(base());
    const eggs = w.meals.some((m) => recipeOf(m.recipeId).items.some(([nm]) => nm === 'Egg'));
    expect(eggs).toBe(true);
    const out = materialize(w, { foods: [{ id: 'g', name: 'Egg', protein: 12.6, carbs: 0.7, fat: 9.5, unit: 'g100' }], recipes: [], idFn });
    const egg = out.foods.filter((f) => f.name.startsWith('Egg'));
    expect(egg.length).toBe(2);
    expect(egg.find((f) => f.id === 'g')!.unit).toBe('g100');
    expect(egg.find((f) => f.id !== 'g')!.unit).toBe('serving');
  });

  it('writes plan entries in the shape the plan, trainers and assistants read', () => {
    const w = buildWeek(base());
    const m = materialize(w, { foods: [], recipes: [], idFn });
    const entries = toPlanEntries(w, m.recipeIdFor);
    expect(entries.length).toBe(28);
    for (const e of entries) {
      expect(Object.keys(e).sort()).toEqual(['carbs', 'date', 'fat', 'lib', 'meal', 'name', 'protein', 'refId', 'refType', 'servings', 'source', 'unitLabel'].sort());
      expect(e.refType).toBe('recipe');
      expect(m.recipes.find((r) => r.id === e.refId)).toBeTruthy();
      expect(SLOTS.map((s) => s.id)).toContain(e.meal);
      expect(e.unitLabel).toBeNull();
    }
    // per-plate macros times servings is what the planner shows for that meal
    const e0 = entries[0]; const m0 = w.meals[0];
    expect(e0.protein * e0.servings).toBeCloseTo(m0.macros.protein, 1);
  });

  it('writes grocery rows with valid categories and per-unit macros', () => {
    const w = buildWeek(base());
    const rows = toGroceryRows(w, idFn);
    expect(rows.length).toBe(w.list.rows.length);
    for (const r of rows) {
      expect(GROCERY_CATEGORIES).toContain(r.category);
      expect(r.checked).toBe(false);
      expect(r.source).toBe('week');
      expect(r.weekOf).toBe('2026-12-14');
      expect(r.qty).toBeGreaterThan(0);
      const f = foodNamed(r.name)!;
      expect(r.unitLabel).toBe(f.unit === 'g100' ? 'g' : null);
      expect(r.protein).toBeCloseTo(f.unit === 'g100' ? f.protein / 100 : f.protein, 6);
      expect(!!(r as any).staple).toBe(!!f.buy.staple);
    }
  });

  it('finds last week’s library recipes from the saved plan', () => {
    const recipes = [{ id: 'r1', lib: 'berry-yogurt-bowl' }, { id: 'r2', lib: 'turkey-bean-chili' }, { id: 'r3' }];
    const plan = [
      { date: '2026-12-08', refType: 'recipe', refId: 'r1' },
      { date: '2026-12-13', refType: 'recipe', refId: 'r2' },
      { date: '2026-12-13', refType: 'recipe', refId: 'r3' },
      { date: '2026-12-14', refType: 'recipe', refId: 'r1' },      // the new week itself: not "last week"
      { date: '2026-12-06', refType: 'recipe', refId: 'r2' },      // two weeks back
      { date: '2026-12-10', refType: 'food', refId: 'x', lib: 'shrimp-stir-fry' },
    ];
    expect(lastWeekIds(plan, recipes, '2026-12-14').sort()).toEqual(['berry-yogurt-bowl', 'shrimp-stir-fry', 'turkey-bean-chili']);
  });
});

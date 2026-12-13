/* "Plan my week for me": a week of recipes aimed at the user's macro targets,
   then ONE shopping list by aisle with a priced total.

   The other planner (planner.ts) works from what is already on the list and
   in the pantry. This one starts from the recipe library and tells you what
   to buy; food already in the pantry is preferred and left off the list.

   Everything here is pure and deterministic: same answers, same week. */
import { num, round, calsFrom, addDays, type Macros } from './engine';
import { WEEK_FOODS, foodNamed, MEAT_GROUPS, type WeekFood, type Aisle, type Group } from './week-foods';
import { priceOf, type PriceBasis } from './week-prices';
import { AISLES } from './aisles';
import { WEEK_RECIPES, type LibRecipe, type Appliance, type MealKind } from './week-recipes';

export type Priority = 'protein' | 'quick' | 'budget' | 'plant' | 'comfort';
export const PRIORITIES: { id: Priority; label: string; detail: string }[] = [
  { id: 'protein', label: 'High protein', detail: 'at least 30% of a plate’s calories from protein' },
  { id: 'quick', label: 'Quick', detail: '30 minutes or less, start to finish' },
  { id: 'budget', label: 'Budget', detail: 'the cheapest third of the library, per calorie' },
  { id: 'plant', label: 'Plant-forward', detail: 'meals without meat or fish' },
  { id: 'comfort', label: 'Comfort food', detail: 'warm, filling dishes' },
];
export const APPLIANCES: { id: Appliance; label: string }[] = [
  { id: 'stovetop', label: 'Stovetop' }, { id: 'oven', label: 'Oven' },
  { id: 'microwave', label: 'Microwave' }, { id: 'airfryer', label: 'Air fryer' },
];
export const DEFAULT_KITCHEN: Appliance[] = ['stovetop', 'oven', 'microwave'];
/** When no targets are set yet (or an assistant isn't shown them): a plain
 *  2,000 kcal day, said out loud wherever it is used. */
export const FALLBACK_GOALS = { protein: 125, carbs: 225, fat: 67 };
/** How a food reads on a shopping list: "(cooked)" is how a recipe weighs it, not how it is sold. */
export const shopName = (name: any): string => String(name).replace(/ \((cooked)\)$/i, '');
export const NEVER_GROUPS: { id: Group; label: string }[] = [
  { id: 'beef', label: 'Beef' }, { id: 'pork', label: 'Pork' }, { id: 'poultry', label: 'Chicken & turkey' },
  { id: 'fish', label: 'Fish' }, { id: 'shellfish', label: 'Shellfish' }, { id: 'egg', label: 'Eggs' },
  { id: 'dairy', label: 'Dairy' }, { id: 'peanut', label: 'Peanuts' }, { id: 'treenut', label: 'Tree nuts' },
  { id: 'gluten', label: 'Gluten (wheat, oats)' }, { id: 'soy', label: 'Soy' },
];
export { AISLES };

/** The answers a person gives once (kept in settings.week, all optional). */
export type WeekAnswers = {
  budget?: number | null;          // dollars for the week's shopping
  priorities?: Priority[];
  never?: string[];                // Group ids and/or food names
  kitchen?: Appliance[];
  basics?: boolean;                // already has the cupboard basics (oil, butter, honey, peanut butter, spices)
};
export type PantryRow = { name: string; qty: any; unitLabel?: any };
export type WeekInputs = WeekAnswers & {
  goals: { protein: any; carbs: any; fat: any };   // daily
  slots: { id: string; kind: string }[];
  startDate: string;
  days?: number;
  pantry?: PantryRow[];
  lastWeek?: string[];             // library recipe ids planned in the 7 days before startDate
  library?: LibRecipe[];           // tests only
};

const key = (n: any) => String(n || '').trim().toLowerCase();
const MK: (keyof Macros)[] = ['protein', 'carbs', 'fat'];
export const SCALES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
const KIND_SHARE: Record<MealKind, number> = { breakfast: 0.25, lunch: 0.3, dinner: 0.33, snack: 0.12 };
const KIND_REPEAT: Record<MealKind, number> = { breakfast: 0.012, snack: 0.01, lunch: 0.02, dinner: 0.05 };
const asKind = (k: any): MealKind => (k === 'breakfast' || k === 'lunch' || k === 'dinner' ? k : 'snack');

/* ================= per-plate facts (computed, never typed) ================= */

/** Dollars for `amount` of a food in recipe units, bought at its listed price
 *  (no rounding to a pack: this is the cost of what the plate uses). */
export function ingredientCost(food: WeekFood, amount: number): { usd: number; basis: PriceBasis | null } {
  const p = priceOf(food.name);
  if (!p) return { usd: 0, basis: null };
  const asSold = amount / food.buy.yield;
  const usd = p.perUnit != null ? p.perUnit * asSold : ((p.per100g as number) * asSold) / 100;
  return { usd, basis: p.basis };
}

export type PlateFacts = {
  recipe: LibRecipe;
  items: { food: WeekFood; amount: number }[];
  macros: Macros;
  kcal: number;
  usd: number;                     // cost of one plate at listed prices
  estimate: boolean;               // any ingredient priced by estimate
  minutes: number;
  groups: Set<Group>;
  tags: Priority[];
};

function factsOf(r: LibRecipe): Omit<PlateFacts, 'tags'> & { costPer100: number } {
  const items = r.items.map(([name, amount]) => {
    const food = foodNamed(name);
    if (!food) throw new Error(`week: ${r.id} uses unknown food ${name}`);
    return { food, amount };
  });
  const macros = { protein: 0, carbs: 0, fat: 0 };
  let usd = 0; let estimate = false;
  const groups = new Set<Group>();
  for (const { food, amount } of items) {
    const per = food.unit === 'g100' ? amount / 100 : amount;
    MK.forEach((k) => { macros[k] += food[k] * per; });
    const c = ingredientCost(food, amount);
    usd += c.usd; if (c.basis === 'estimate') estimate = true;
    (food.groups || []).forEach((g) => groups.add(g));
  }
  const kcal = calsFrom(macros.protein, macros.carbs, macros.fat);
  return { recipe: r, items, macros, kcal, usd, estimate, minutes: r.prep + r.cook, groups, costPer100: kcal > 0 ? (usd / kcal) * 100 : Infinity };
}

/** Facts for a whole library, with the computed labels. "Budget" is relative
 *  to the library it is in: the cheapest third per calorie. */
export function libraryFacts(library: LibRecipe[] = WEEK_RECIPES): Map<string, PlateFacts> {
  const raw = library.map(factsOf);
  const sorted = [...raw].map((f) => f.costPer100).sort((a, b) => a - b);
  const cut = sorted[Math.max(0, Math.floor(sorted.length / 3) - 1)];
  const out = new Map<string, PlateFacts>();
  for (const f of raw) {
    const tags: Priority[] = [];
    if (f.kcal > 0 && (f.macros.protein * 4) / f.kcal >= 0.3) tags.push('protein');
    if (f.minutes <= 30) tags.push('quick');
    if (f.costPer100 <= cut) tags.push('budget');
    if (!MEAT_GROUPS.some((g) => f.groups.has(g))) tags.push('plant');
    if (f.recipe.comfort) tags.push('comfort');
    const { costPer100: _c, ...rest } = f;
    out.set(f.recipe.id, { ...rest, tags });
  }
  return out;
}
const DEFAULT_FACTS = libraryFacts();
export const plateFacts = (id: string): PlateFacts | undefined => DEFAULT_FACTS.get(id);

/* ================= what a person's answers allow ================= */

export function allowedRecipes(facts: Map<string, PlateFacts>, answers: WeekAnswers): PlateFacts[] {
  const kitchen = new Set(answers.kitchen || DEFAULT_KITCHEN);
  const never = new Set((answers.never || []).map(key));
  return [...facts.values()].filter((f) =>
    f.recipe.needs.every((a) => kitchen.has(a))
    && !f.items.some(({ food }) => never.has(key(food.name)) || (food.groups || []).some((g) => never.has(g))));
}

/* ================= the week ================= */

export type WeekMeal = { date: string; slot: string; kind: MealKind; recipeId: string | null; scale: number };
type Ctx = {
  facts: Map<string, PlateFacts>;
  pool: PlateFacts[];
  daily: Macros;
  shares: number[];                // per slot, sums to 1
  kinds: MealKind[];
  slotIds: string[];
  dates: string[];
  priorities: Set<Priority>;
  lastWeek: Set<string>;
  pantryHave: Map<string, number>;
  assumed: Set<string>;            // staples the person says they have: never bought, never counted
  pantryShare: Map<string, number>;
  budget: number | null;
  refCost: number;                 // median plate cost in the pool, for scaling cost terms
  costWeight: number;              // how hard money pulls against fit (raised when a budget is hard to meet)
};

function relErr(a: number, b: number, floor: number) { return (a - b) / Math.max(b, floor); }
const wPof = (ctx: Ctx) => (ctx.priorities.has('protein') ? 2 : 1);
function dayError(t: Macros, target: Macros, wP: number): number {
  const kc = calsFrom(t.protein, t.carbs, t.fat); const tk = calsFrom(target.protein, target.carbs, target.fat);
  return wP * relErr(t.protein, target.protein, 20) ** 2
    + 0.6 * relErr(t.carbs, target.carbs, 30) ** 2
    + 0.6 * relErr(t.fat, target.fat, 10) ** 2
    + 1.5 * relErr(kc, tk, 300) ** 2;
}

/** Which days count as near the target: calories within 10%, protein at
 *  least 85%. Saving money never pushes a near day out of that band. */
export const NEAR = { kcal: 0.1, protein: 0.85 };
function isNear(ctx: Ctx, t: Macros): boolean {
  const tk = calsFrom(ctx.daily.protein, ctx.daily.carbs, ctx.daily.fat);
  const kc = calsFrom(t.protein, t.carbs, t.fat);
  return Math.abs(kc - tk) <= NEAR.kcal * tk + 1e-9 && t.protein >= NEAR.protein * ctx.daily.protein - 1e-9;
}

/** The cost of a choice that is not about macros: portion size, the
 *  person's priorities, the pantry. Lower is better. */
function mealPenalty(ctx: Ctx, f: PlateFacts, scale: number): number {
  let p = 0.006 * Math.abs(Math.log2(scale));
  for (const t of f.tags) if (t !== 'budget' && ctx.priorities.has(t)) p -= 0.012;
  if (ctx.priorities.has('budget')) p += 0.02 * ((f.usd * scale) / ctx.refCost);
  p -= 0.015 * (ctx.pantryShare.get(f.recipe.id) || 0);
  return p;
}

/** With a budget, money is judged on the real shopping-list total (packs
 *  rounded up), so meals that use what is already being bought win over
 *  ones that open a new pack. */
function moneyTerm(ctx: Ctx, listT: number): number {
  if (ctx.budget == null) return 0;
  const B = ctx.budget;
  return ctx.costWeight * (0.05 * (listT / B) + 0.5 * (Math.max(0, listT - B) / B));
}

type Violations = { sameDay: number; dinnerRepeat: number; lastWeek: number };
function violations(ctx: Ctx, meals: WeekMeal[]): Violations {
  const v: Violations = { sameDay: 0, dinnerRepeat: 0, lastWeek: 0 };
  const perDay = new Map<string, Set<string>>();
  const dinners = new Map<string, number>();
  for (const m of meals) {
    if (!m.recipeId) continue;
    const s = perDay.get(m.date) || new Set(); if (s.has(m.recipeId)) v.sameDay++; s.add(m.recipeId); perDay.set(m.date, s);
    if (m.kind === 'dinner') { const n = dinners.get(m.recipeId) || 0; if (n) v.dinnerRepeat++; dinners.set(m.recipeId, n + 1); }
    if (ctx.lastWeek.has(m.recipeId)) v.lastWeek++;
  }
  return v;
}
const worse = (a: Violations, b: Violations) => a.sameDay > b.sameDay || a.dinnerRepeat > b.dinnerRepeat || a.lastWeek > b.lastWeek;

/** Candidates for one slot, honouring the hard rules where the library allows:
 *  never twice in a day, no dinner twice in a week, nothing from last week.
 *  When following a rule would leave nothing, that rule gives way, in that
 *  order of least harm (last week first, then dinner repeats). `strict` says
 *  every rule held, so no candidate can add a broken rule. */
function candidatesFor(ctx: Ctx, meals: WeekMeal[], i: number): { list: PlateFacts[]; strict: boolean } {
  const m = meals[i];
  const suits = ctx.pool.filter((f) => f.recipe.meals.includes(m.kind));
  const today = new Set(meals.filter((x, j) => j !== i && x.date === m.date && x.recipeId).map((x) => x.recipeId));
  const dinnersElsewhere = new Set(meals.filter((x, j) => j !== i && x.kind === 'dinner' && x.recipeId).map((x) => x.recipeId));
  const base = suits.filter((f) => !today.has(f.recipe.id));
  const noRepeat = m.kind === 'dinner' ? base.filter((f) => !dinnersElsewhere.has(f.recipe.id)) : base;
  const fresh = noRepeat.filter((f) => !ctx.lastWeek.has(f.recipe.id));
  if (fresh.length) return { list: fresh, strict: true };
  if (noRepeat.length) return { list: noRepeat, strict: false };
  return { list: base, strict: false };
}

/* ---- running totals, so trying a meal costs a few sums, not a rebuild ---- */

type State = {
  ctx: Ctx;
  meals: WeekMeal[];
  dayT: Macros[]; dayErr: number[];
  pen: number[];
  counts: Map<string, number>;     // "recipe|kind" -> uses
  rep: number;                     // repeat penalty so far
  need: Map<string, number>;       // food -> recipe units the week uses
  cost: Map<string, number>;       // food -> dollars on the list
  listT: number;
  score: number;
};
const ckey = (id: string, kind: MealKind) => `${id}|${kind}`;

function initState(ctx: Ctx, meals: WeekMeal[]): State {
  const S = ctx.slotIds.length;
  const st: State = {
    ctx, meals: meals.slice(), dayT: ctx.dates.map(() => ({ protein: 0, carbs: 0, fat: 0 })), dayErr: [],
    pen: meals.map(() => 0), counts: new Map(), rep: 0, need: new Map(), cost: new Map(), listT: 0, score: 0,
  };
  meals.forEach((m, i) => {
    if (!m.recipeId) return;
    const f = ctx.facts.get(m.recipeId) as PlateFacts;
    const d = Math.floor(i / S);
    MK.forEach((k) => { st.dayT[d][k] += f.macros[k] * m.scale; });
    st.pen[i] = mealPenalty(ctx, f, m.scale);
    const ck = ckey(m.recipeId, m.kind); const n = st.counts.get(ck) || 0;
    st.rep += KIND_REPEAT[m.kind] * n; st.counts.set(ck, n + 1);
    for (const { food, amount } of f.items) st.need.set(key(food.name), (st.need.get(key(food.name)) || 0) + amount * m.scale);
  });
  st.dayErr = st.dayT.map((t) => dayError(t, ctx.daily, wPof(ctx)));
  for (const [k, n] of st.need) { const c = buyFor(foodNamed(k) as WeekFood, n, haveOf(ctx, k)).usd; st.cost.set(k, c); st.listT += c; }
  st.score = st.dayErr.reduce((a, b) => a + b, 0) + st.pen.reduce((a, b) => a + b, 0) + st.rep + moneyTerm(ctx, st.listT);
  return st;
}

type Trial = { score: number; fit: number; listT: number; d: number; dayT: Macros; dRep: number; touched: Map<string, number> };
/** What the week would score with meal i replaced by `f` at `scale`. */
function trial(st: State, i: number, f: PlateFacts, scale: number): Trial {
  const { ctx } = st; const m = st.meals[i];
  const d = Math.floor(i / ctx.slotIds.length);
  const old = m.recipeId ? (ctx.facts.get(m.recipeId) as PlateFacts) : null;
  const dayT = { ...st.dayT[d] };
  MK.forEach((k) => { dayT[k] += f.macros[k] * scale - (old ? old.macros[k] * m.scale : 0); });
  const dErr = dayError(dayT, ctx.daily, wPof(ctx)) - st.dayErr[d];
  const dPen = mealPenalty(ctx, f, scale) - st.pen[i];
  let dRep = 0;
  if (!old || old.recipe.id !== f.recipe.id) {
    if (old) dRep -= KIND_REPEAT[m.kind] * ((st.counts.get(ckey(old.recipe.id, m.kind)) || 1) - 1);
    dRep += KIND_REPEAT[m.kind] * (st.counts.get(ckey(f.recipe.id, m.kind)) || 0);
  }
  const touched = new Map<string, number>();
  if (old) for (const { food, amount } of old.items) touched.set(key(food.name), (touched.get(key(food.name)) || 0) - amount * m.scale);
  for (const { food, amount } of f.items) touched.set(key(food.name), (touched.get(key(food.name)) || 0) + amount * scale);
  let listT = st.listT;
  for (const [k, delta] of touched) {
    if (Math.abs(delta) < 1e-9) continue;
    const n = Math.max(0, (st.need.get(k) || 0) + delta);
    listT += buyFor(foodNamed(k) as WeekFood, n, haveOf(ctx, k)).usd - (st.cost.get(k) || 0);
  }
  const fit = dErr + dPen + dRep;
  return { score: st.score + fit + moneyTerm(ctx, listT) - moneyTerm(ctx, st.listT), fit, listT, d, dayT, dRep, touched };
}

function apply(st: State, i: number, f: PlateFacts, scale: number) {
  const { ctx } = st; const m = st.meals[i];
  const t = trial(st, i, f, scale);
  if (m.recipeId && m.recipeId !== f.recipe.id) {
    const ok = ckey(m.recipeId, m.kind); st.counts.set(ok, Math.max(0, (st.counts.get(ok) || 1) - 1));
  }
  if (m.recipeId !== f.recipe.id) { const nk = ckey(f.recipe.id, m.kind); st.counts.set(nk, (st.counts.get(nk) || 0) + 1); }
  st.rep += t.dRep;
  for (const [k, delta] of t.touched) {
    if (Math.abs(delta) < 1e-9) continue;
    const n = Math.max(0, (st.need.get(k) || 0) + delta);
    if (n < 1e-9) { st.need.delete(k); st.cost.delete(k); continue; }
    st.need.set(k, n);
    st.cost.set(k, buyFor(foodNamed(k) as WeekFood, n, haveOf(ctx, k)).usd);
  }
  st.listT = [...st.cost.values()].reduce((a, b) => a + b, 0);
  st.dayT[t.d] = t.dayT;
  st.dayErr[t.d] = dayError(t.dayT, ctx.daily, wPof(ctx));
  st.pen[i] = mealPenalty(ctx, f, scale);
  st.meals[i] = { ...m, recipeId: f.recipe.id, scale };
  st.score = st.dayErr.reduce((a, b) => a + b, 0) + st.pen.reduce((a, b) => a + b, 0) + st.rep + moneyTerm(ctx, st.listT);
}

/** The candidates for slot i that do not add a broken rule. */
function allowedAt(st: State, i: number): PlateFacts[] {
  const { list, strict } = candidatesFor(st.ctx, st.meals, i);
  if (strict) return list;
  const v0 = violations(st.ctx, st.meals);
  return list.filter((f) => {
    const tr = st.meals.slice(); tr[i] = { ...st.meals[i], recipeId: f.recipe.id };
    return !worse(violations(st.ctx, tr), v0);
  });
}

function makeCtx(inputs: WeekInputs): Ctx {
  const facts = inputs.library ? libraryFacts(inputs.library) : DEFAULT_FACTS;
  const pool = allowedRecipes(facts, inputs);
  const kinds = inputs.slots.map((s) => asKind(s.kind));
  const shareRaw = kinds.map((k) => KIND_SHARE[k]);
  const sum = shareRaw.reduce((a, b) => a + b, 0) || 1;
  const days = Math.max(1, Math.min(14, Math.round(num(inputs.days) || 7)));
  const pantryHave = pantryMap(inputs.pantry || []);
  const pantryShare = new Map<string, number>();
  for (const f of pool) {
    const covered = f.items.reduce((a, { food, amount }) => a + ((pantryHave.get(key(food.name)) || 0) > 0 ? ingredientCost(food, amount).usd : 0), 0);
    pantryShare.set(f.recipe.id, f.usd > 0 ? covered / f.usd : 0);
  }
  const costs = pool.map((f) => f.usd).sort((a, b) => a - b);
  const budget = inputs.budget != null && num(inputs.budget) > 0 ? num(inputs.budget) : null;
  return {
    facts, pool, kinds,
    daily: { protein: num(inputs.goals.protein), carbs: num(inputs.goals.carbs), fat: num(inputs.goals.fat) },
    shares: shareRaw.map((x) => x / sum),
    slotIds: inputs.slots.map((s) => s.id),
    dates: Array.from({ length: days }, (_, d) => addDays(inputs.startDate, d)),
    priorities: new Set(inputs.priorities || []),
    lastWeek: new Set(inputs.lastWeek || []),
    pantryHave, pantryShare, budget,
    assumed: new Set(inputs.basics ? WEEK_FOODS.filter((f) => f.buy.staple).map((f) => key(f.name)) : []),
    refCost: costs.length ? costs[Math.floor(costs.length / 2)] || 1 : 1,
    costWeight: 1,
  };
}

/** Pantry amounts by food name, in recipe units — only rows whose unit
 *  matches the food (grams for per-100 g foods, a count for per-item ones). */
function pantryMap(rows: PantryRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows || []) {
    const food = foodNamed(String(r && r.name || ''));
    const q = num(r && r.qty);
    if (!food || !(q > 0)) continue;
    const grams = r.unitLabel === 'g';
    if ((food.unit === 'g100') !== grams) continue;
    out.set(key(food.name), (out.get(key(food.name)) || 0) + q);
  }
  return out;
}

/** First pass: day by day, each slot aims at the share of the day so far. */
function greedy(ctx: Ctx): WeekMeal[] {
  const S = ctx.slotIds.length;
  const meals: WeekMeal[] = [];
  ctx.dates.forEach((date) => ctx.slotIds.forEach((slot, s) => meals.push({ date, slot, kind: ctx.kinds[s], recipeId: null, scale: 1 })));
  const wP = wPof(ctx);
  const perMealBudget = ctx.budget != null ? ctx.budget / Math.max(1, meals.length) : 0;
  const uses = new Map<string, number>();
  for (let d = 0; d < ctx.dates.length; d++) {
    const so = { protein: 0, carbs: 0, fat: 0 };
    let shareSoFar = 0;
    for (let s = 0; s < S; s++) {
      const i = d * S + s;
      shareSoFar += ctx.shares[s];
      const target = { protein: ctx.daily.protein * shareSoFar, carbs: ctx.daily.carbs * shareSoFar, fat: ctx.daily.fat * shareSoFar };
      let best: { f: PlateFacts; scale: number; score: number } | null = null;
      for (const f of candidatesFor(ctx, meals, i).list) {
        for (const scale of SCALES) {
          const t = { protein: so.protein + f.macros.protein * scale, carbs: so.carbs + f.macros.carbs * scale, fat: so.fat + f.macros.fat * scale };
          let sc = dayError(t, target, wP) + mealPenalty(ctx, f, scale) + (uses.get(ckey(f.recipe.id, meals[i].kind)) || 0) * KIND_REPEAT[meals[i].kind];
          if (perMealBudget > 0) sc += ctx.costWeight * 0.01 * ((f.usd * scale) / perMealBudget);
          if (!best || sc < best.score - 1e-12) best = { f, scale, score: sc };
        }
      }
      if (best) {
        meals[i] = { ...meals[i], recipeId: best.f.recipe.id, scale: best.scale };
        MK.forEach((k) => { so[k] += best!.f.macros[k] * best!.scale; });
        const ck = ckey(best.f.recipe.id, meals[i].kind); uses.set(ck, (uses.get(ck) || 0) + 1);
      }
    }
  }
  return meals;
}

/** Second pass: revisit every meal and take the best change, twice over. */
function improve(st: State, rounds: number) {
  for (let r = 0; r < rounds; r++) {
    let changed = false;
    for (let i = 0; i < st.meals.length; i++) {
      if (!st.meals[i].recipeId) continue;
      let best: { f: PlateFacts; scale: number; score: number } | null = null;
      for (const f of allowedAt(st, i)) {
        for (const scale of SCALES) {
          const t = trial(st, i, f, scale);
          if (!best || t.score < best.score - 1e-12) best = { f, scale, score: t.score };
        }
      }
      if (best && best.score < st.score - 1e-9) { apply(st, i, best.f, best.scale); changed = true; }
    }
    if (!changed) break;
  }
}

/** Over budget: take the change that saves the most money for the least loss
 *  of fit, keeping near days near, until the list fits or nothing saves. */
function fitBudget(st: State) {
  const { ctx } = st;
  const budget = ctx.budget as number;
  for (let iter = 0; iter < 150; iter++) {
    if (st.listT <= budget + 1e-9) return;
    const nearBefore = st.dayT.map((t) => isNear(ctx, t));
    let best: { i: number; f: PlateFacts; scale: number; score: number } | null = null;
    for (let i = 0; i < st.meals.length; i++) {
      const m = st.meals[i];
      if (!m.recipeId) continue;
      const curKcal = (ctx.facts.get(m.recipeId) as PlateFacts).kcal * m.scale;
      for (const f of allowedAt(st, i)) {
        // the portion that keeps the meal's calories closest, and one step either side
        const idx = SCALES.reduce((bi, s, si) => (Math.abs(f.kcal * s - curKcal) < Math.abs(f.kcal * SCALES[bi] - curKcal) ? si : bi), 0);
        for (const si of [idx - 1, idx, idx + 1]) {
          const scale = SCALES[si];
          if (scale == null || (f.recipe.id === m.recipeId && scale === m.scale)) continue;
          const t = trial(st, i, f, scale);
          const saved = st.listT - t.listT;
          if (saved < 0.01) continue;
          if (nearBefore[t.d] && !isNear(ctx, t.dayT)) continue;
          const score = t.fit <= 0 ? saved * 1e6 : saved / (t.fit + 0.002);
          if (!best || score > best.score) best = { i, f, scale, score };
        }
      }
    }
    if (!best) return;
    apply(st, best.i, best.f, best.scale);
  }
}

/** Build the week. With a budget that the first try cannot meet, try again
 *  with money weighted harder, and keep the first week that fits without
 *  losing more than one near day (else the cheapest of those). */
export function buildWeek(inputs: WeekInputs): WeekPlan {
  const base = makeCtx(inputs);
  const weights = base.budget != null ? [1, 4, 12] : [1];
  const tries: { ctx: Ctx; st: State; near: number }[] = [];
  for (const w of weights) {
    const ctx = { ...base, costWeight: w };
    const st = initState(ctx, greedy(ctx));
    improve(st, 2);
    if (ctx.budget != null) fitBudget(st);
    const near = st.dayT.filter((t) => isNear(ctx, t)).length;
    tries.push({ ctx, st, near });
    if (ctx.budget == null) break;
    if (st.listT <= ctx.budget + 1e-9 && near >= tries[0].near - 1) break;
  }
  const ok = tries.filter((t) => t.near >= tries[0].near - 1);
  const fits = ok.find((t) => t.ctx.budget != null && t.st.listT <= t.ctx.budget + 1e-9);
  const pick = fits || ok.reduce((a, b) => (b.st.listT < a.st.listT - 0.5 ? b : a), ok[0]);
  return assemble(pick.ctx, pick.st.meals, inputs);
}

/* ---- the shopping list ---- */

function needsOf(ctx: Ctx, meals: WeekMeal[]): Map<string, number> {
  const need = new Map<string, number>();
  for (const m of meals) {
    if (!m.recipeId) continue;
    const f = ctx.facts.get(m.recipeId) as PlateFacts;
    for (const { food, amount } of f.items) need.set(key(food.name), (need.get(key(food.name)) || 0) + amount * m.scale);
  }
  return need;
}

/** What buying `need` recipe units of a food comes to, after the pantry. */
export function buyFor(food: WeekFood, need: number, have: number) {
  const remaining = Math.max(0, need - have);
  if (remaining <= 1e-9) return { packs: 0, asSold: 0, qty: 0, usd: 0 };
  const asSoldNeeded = remaining / food.buy.yield;
  const packs = Math.max(1, Math.ceil(asSoldNeeded / food.buy.pack - 1e-9));
  const asSold = packs * food.buy.pack;
  const p = priceOf(food.name);
  const usd = !p ? 0 : p.perUnit != null ? p.perUnit * asSold : ((p.per100g as number) * asSold) / 100;
  return { packs, asSold, qty: asSold * food.buy.yield, usd };
}

const haveOf = (ctx: Ctx, k: string) => (ctx.assumed.has(k) ? Infinity : ctx.pantryHave.get(k) || 0);

/* ---- results ---- */

export type ShopRow = {
  name: string; aisle: Aisle; category: string;
  need: number; have: number;            // recipe units the week uses / the pantry covers
  packs: number; buyLabel: string;       // "2 onions", "1.5 lb", "1 dozen"
  qty: number; unitLabel: 'g' | null;    // recipe units the purchase gives (what lands on the list)
  per: Macros;                           // macros per recipe unit (per gram, or per item)
  usd: number; basis: PriceBasis; source: string; period: string;
  staple: boolean;
};
export type PlanMeal = WeekMeal & { name: string; emoji: string; macros: Macros; kcal: number; usd: number; estimate: boolean };
export type WeekPlan = {
  start: string; dates: string[];
  meals: PlanMeal[];
  daily: { date: string; macros: Macros; kcal: number }[];
  target: Macros;                        // per day
  list: { rows: ShopRow[]; byAisle: [Aisle, ShopRow[]][]; total: number; staples: number; estimates: number; fromPantry: { name: string; qty: number; unitLabel: 'g' | null }[]; assumed: string[] };
  budget: { limit: number | null; total: number; over: number; fits: boolean | null };
  notes: string[];
  inputs: WeekInputs;
  costWeight: number;                    // how hard money pulled when this week was built (a swap keeps it)
};

const LB = 453.6;
function buyLabel(food: WeekFood, packs: number): string {
  const [one, many] = food.buy.packName;
  if (one === 'lb') { const lb = (packs * food.buy.pack) / LB; return `${lb % 1 === 0 ? lb : lb.toFixed(1)} lb`; }
  const name = packs === 1 ? one : many;
  return /^\d/.test(name) ? `${packs} × ${name}` : `${packs} ${name}`;
}

function assemble(ctx: Ctx, meals: WeekMeal[], inputs: WeekInputs): WeekPlan {
  const planMeals: PlanMeal[] = meals.map((m) => {
    const f = m.recipeId ? ctx.facts.get(m.recipeId) : undefined;
    if (!f) return { ...m, recipeId: null, name: '', emoji: '', macros: { protein: 0, carbs: 0, fat: 0 }, kcal: 0, usd: 0, estimate: false };
    const macros = { protein: f.macros.protein * m.scale, carbs: f.macros.carbs * m.scale, fat: f.macros.fat * m.scale };
    return { ...m, name: f.recipe.name, emoji: f.recipe.emoji, macros, kcal: calsFrom(macros.protein, macros.carbs, macros.fat), usd: f.usd * m.scale, estimate: f.estimate };
  });
  const daily = ctx.dates.map((date) => {
    const t = { protein: 0, carbs: 0, fat: 0 };
    planMeals.filter((m) => m.date === date).forEach((m) => MK.forEach((k) => { t[k] += m.macros[k]; }));
    return { date, macros: t, kcal: calsFrom(t.protein, t.carbs, t.fat) };
  });

  const need = needsOf(ctx, meals);
  const rows: ShopRow[] = [];
  const fromPantry: WeekPlan['list']['fromPantry'] = [];
  const assumed: string[] = [];
  for (const [k, n] of need) {
    const food = foodNamed(k) as WeekFood;
    if (ctx.assumed.has(k)) { assumed.push(food.name); continue; }
    const have = ctx.pantryHave.get(k) || 0;
    const unitLabel = food.unit === 'g100' ? 'g' : null;
    if (have > 0) fromPantry.push({ name: food.name, qty: round(Math.min(have, n)), unitLabel });
    const b = buyFor(food, n, have);
    if (b.packs === 0) continue;
    const p = priceOf(food.name);
    const div = food.unit === 'g100' ? 100 : 1;
    rows.push({
      name: food.name, aisle: food.aisle, category: food.category,
      need: round(n), have: round(Math.min(have, n)),
      packs: b.packs, buyLabel: buyLabel(food, b.packs),
      qty: round(b.qty), unitLabel,
      per: { protein: food.protein / div, carbs: food.carbs / div, fat: food.fat / div },
      usd: b.usd, basis: p ? p.basis : 'estimate', source: p ? p.source : 'no price', period: p ? p.period : '',
      staple: !!food.buy.staple,
    });
  }
  const order = new Map(AISLES.map((a, i) => [a.id, i]));
  rows.sort((a, b) => (order.get(a.aisle) as number) - (order.get(b.aisle) as number) || a.name.localeCompare(b.name));
  const byAisle = AISLES.map((a) => [a.id, rows.filter((r) => r.aisle === a.id)] as [Aisle, ShopRow[]]).filter(([, rs]) => rs.length);
  const total = Math.round(rows.reduce((a, r) => a + r.usd, 0) * 100) / 100;
  const staples = Math.round(rows.filter((r) => r.staple).reduce((a, r) => a + r.usd, 0) * 100) / 100;

  const notes: string[] = [];
  const empty = planMeals.filter((m) => !m.recipeId);
  if (empty.length) {
    const kinds = [...new Set(empty.map((m) => m.kind))];
    notes.push(`No recipe in the library fits your ${kinds.join(' or ')} with these answers, so ${empty.length} meal${empty.length === 1 ? ' is' : 's are'} left empty.`);
  }
  const v = violations(ctx, meals);
  if (v.dinnerRepeat) notes.push(`Not enough different dinners fit your answers, so ${v.dinnerRepeat} dinner${v.dinnerRepeat === 1 ? ' repeats' : 's repeat'} this week.`);
  const far = daily.filter((d) => !isNear(ctx, d.macros)).length;
  if (far && ctx.daily.protein + ctx.daily.carbs + ctx.daily.fat > 0) notes.push(`${far} day${far === 1 ? '' : 's'} could not get within 10% of your calories with at least 85% of your protein from the recipes your answers allow.`);
  if (v.lastWeek) notes.push(`${v.lastWeek} meal${v.lastWeek === 1 ? ' repeats' : 's repeat'} last week's: the library ran out of others that fit.`);

  const limit = ctx.budget;
  const whole = Math.round(total);
  const over = limit != null ? Math.max(0, whole - Math.round(limit)) : 0;
  return {
    start: ctx.dates[0], dates: ctx.dates, meals: planMeals, daily, target: ctx.daily,
    list: { rows, byAisle, total, staples, estimates: rows.filter((r) => r.basis === 'estimate').length, fromPantry, assumed: assumed.sort() },
    budget: { limit, total, over, fits: limit == null ? null : whole <= Math.round(limit) },
    notes,
    inputs,
    costWeight: ctx.costWeight,
  };
}

/** Swap one meal for the best other recipe that fits that slot (skipping the
 *  current one and any in `exclude`), then re-price the list. Returns null
 *  when nothing else fits. */
export function swapMeal(plan: WeekPlan, index: number, exclude: string[] = []): WeekPlan | null {
  const ctx = { ...makeCtx(plan.inputs), costWeight: plan.costWeight || 1 };
  const meals: WeekMeal[] = plan.meals.map(({ date, slot, kind, recipeId, scale }) => ({ date, slot, kind, recipeId, scale }));
  const cur = meals[index];
  if (!cur) return null;
  const skip = new Set([cur.recipeId, ...exclude]);
  const st = initState(ctx, meals);
  let cands = allowedAt(st, index).filter((f) => !skip.has(f.recipe.id));
  if (!cands.length) {
    // the rules may have narrowed it to the current dish: anything else that suits the slot and is not already that day
    const today = new Set(meals.filter((x, j) => j !== index && x.date === cur.date).map((x) => x.recipeId));
    cands = ctx.pool.filter((f) => f.recipe.meals.includes(cur.kind) && !skip.has(f.recipe.id) && !today.has(f.recipe.id));
  }
  if (!cands.length) return null;
  let best: { f: PlateFacts; scale: number; score: number } | null = null;
  for (const f of cands) {
    for (const scale of SCALES) {
      const t = trial(st, index, f, scale);
      if (!best || t.score < best.score - 1e-12) best = { f, scale, score: t.score };
    }
  }
  if (!best) return null;
  apply(st, index, best.f, best.scale);
  return assemble(ctx, st.meals, plan.inputs);
}

/* ================= words ================= */

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
/** The budget line, rounded to whole dollars and always "about". */
export function budgetLine(b: WeekPlan['budget']): string {
  if (b.limit == null) return `About ${dollars(b.total)} for the week`;
  if (b.fits) return `About ${dollars(b.total)} of your ${dollars(b.limit)}`;
  return `About ${dollars(b.total)}, ${dollars(b.over)} over your ${dollars(b.limit)}`;
}

/* ================= into the app's stores ================= */

/** The library recipe ids planned in the 7 days before `start`. */
export function lastWeekIds(plan: any[], recipes: any[], start: string): string[] {
  const from = addDays(start, -7); const to = addDays(start, -1);
  const libOf = new Map((recipes || []).filter((r) => r && r.lib).map((r) => [r.id, r.lib]));
  const out = new Set<string>();
  for (const e of plan || []) {
    if (!e || e.date < from || e.date > to) continue;
    const lib = e.lib || (e.refType === 'recipe' ? libOf.get(e.refId) : null);
    if (lib) out.add(lib);
  }
  return [...out];
}

/** Make sure every recipe the week uses, and every food in it, exists in the
 *  person's own library (matched by name; a library recipe once added is
 *  reused through its `lib` id and never rewritten). Returns the new arrays
 *  and the record id for each library recipe. */
export function materialize(plan: WeekPlan, { foods, recipes, idFn }: { foods: any[]; recipes: any[]; idFn: () => string }) {
  const outFoods = [...(foods || [])];
  const outRecipes = [...(recipes || [])];
  const recipeIdFor = new Map<string, string>();
  let addedFoods = 0; let addedRecipes = 0;
  const foodIdFor = (wf: WeekFood): string => {
    const unit = wf.unit;
    const same = (f: any) => key(f.name) === key(wf.name) && ((f.unit === 'g100') === (unit === 'g100'));
    let f = outFoods.find(same);
    if (!f) {
      // a same-named food logged in the other unit can't carry these amounts: keep it, add one that can
      const clash = outFoods.some((x) => key(x.name) === key(wf.name));
      const name = clash ? `${wf.name} (${unit === 'g100' ? 'per 100 g' : 'each'})` : wf.name;
      f = outFoods.find((x) => key(x.name) === key(name) && ((x.unit === 'g100') === (unit === 'g100')));
      if (!f) {
        f = { id: idFn(), name, category: wf.category, protein: wf.protein, carbs: wf.carbs, fat: wf.fat, fiber: wf.fiber, sugar: wf.sugar, unit, favorite: false };
        outFoods.unshift(f); addedFoods++;
      }
    }
    return f.id;
  };
  const facts = plan.inputs && plan.inputs.library ? libraryFacts(plan.inputs.library) : DEFAULT_FACTS;
  for (const m of plan.meals) {
    if (!m.recipeId || recipeIdFor.has(m.recipeId)) continue;
    const have = outRecipes.find((r) => r && r.lib === m.recipeId);
    if (have) { recipeIdFor.set(m.recipeId, have.id); continue; }
    const f = facts.get(m.recipeId) as PlateFacts;
    const rec = {
      id: idFn(), name: f.recipe.name, emoji: f.recipe.emoji, portions: 1, meals: [...f.recipe.meals],
      items: f.items.map(({ food, amount }) => ({ foodId: foodIdFor(food), servings: amount })),
      lib: f.recipe.id,
    };
    outRecipes.unshift(rec); addedRecipes++;
    recipeIdFor.set(m.recipeId, rec.id);
  }
  return { foods: outFoods, recipes: outRecipes, recipeIdFor, addedFoods, addedRecipes };
}

/** Plan-store entries for the week (the app adds ids). Macros are per plate;
 *  servings is the portion scale, as the plan's steppers expect. */
export function toPlanEntries(plan: WeekPlan, recipeIdFor: Map<string, string>) {
  const facts = plan.inputs && plan.inputs.library ? libraryFacts(plan.inputs.library) : DEFAULT_FACTS;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return plan.meals.filter((m) => m.recipeId).map((m) => {
    const f = facts.get(m.recipeId as string) as PlateFacts;
    return {
      date: m.date, meal: m.slot, refType: 'recipe', refId: recipeIdFor.get(m.recipeId as string) || null,
      name: m.name, servings: m.scale, unitLabel: null,
      protein: r2(f.macros.protein), carbs: r2(f.macros.carbs), fat: r2(f.macros.fat),
      source: 'week', lib: m.recipeId,
    };
  });
}

/** Grocery-store rows for the list (the app adds ids). `qty` is in the food's
 *  own basis, so moving a bought row to the pantry keeps its macros right. */
export function toGroceryRows(plan: WeekPlan, idFn: () => string) {
  return plan.list.rows.map((r) => ({
    id: idFn(), name: r.name, category: r.category, aisle: r.aisle,
    qty: r.qty, unitLabel: r.unitLabel,
    protein: r.per.protein, carbs: r.per.carbs, fat: r.per.fat,
    checked: false, source: 'week', weekOf: plan.start,
    buy: r.buyLabel, price: Math.round(r.usd * 100) / 100, priceBasis: r.basis,
    ...(r.staple ? { staple: true } : {}),      // oil, spices, honey...: "Plan from what I have" does not plan these as food
  }));
}

export { WEEK_FOODS, WEEK_RECIPES };

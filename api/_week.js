/* "Plan my week" for an AI assistant the member connected: the same planner
   the app's Plan tab runs (src/lib/compiled/, compiled from src/lib/week*.ts by
   scripts/compile-week.mjs, because a Vercel function cannot load TypeScript),
   fed only what this assistant's permissions allow:

   - the member's targets, as the app resolves them, with "Your daily food
     totals and targets"; otherwise the app's own fallback day, said plainly;
   - the pantry, and list items ticked as bought, with "Your shopping list and
     pantry", so food already there is used first and left off the list;
   - last week's planned recipes, for variety, with "Your meal plan" (only
     from the days that permission shows);
   - the member's own planner answers (budget, priorities, kitchen) with "Plan
     your week", as the app's planner opens with them; and the foods the member
     never wants, ALWAYS, whatever is ticked: an assistant can add to that list
     but never plan around it;
   - the member's own meal slots, always: a saved week has to land in the
     meals the member's day has. Without "Your meal plan" a slot is named only
     by its kind (breakfast, lunch, dinner, snack), never by its own name.

   The `week` token an assistant passes back carries only the answers it gave,
   the start, the dish it chose at each swap, and a digest of the week it was
   shown; never meals, rows or prices. Every call rebuilds the week from the
   member's own data with the same planner, and each swap is replayed by asking
   the planner to place that dish in that meal (swapMeal with every other dish
   left out). So whatever a token says, each meal holds a library dish of that
   meal's kind, at the planner's own portion, never one the member's never-list
   or kitchen rules out and never twice in a day; the shopping list and prices
   are the planner's. A token may name any such dish for a meal, as the swap
   tool's own "prefer" search can when no other dish matches: that can repeat a
   dish across days, nothing worse. The digest is not a signature: it lets a
   save refuse when the member's data changed after the week was shown, so the
   week saved is the week the member saw.

   Nothing here touches storage; api/_elite-core.js reads and writes. */
import { createHash } from 'node:crypto';
import {
  buildWeek, swapMeal, budgetLine, lastWeekIds, materialize, toPlanEntries, toGroceryRows,
  PRIORITIES, APPLIANCES, NEVER_GROUPS, DEFAULT_KITCHEN, AISLES, FALLBACK_GOALS, shopName, WEEK_RECIPES,
} from '../src/lib/compiled/week.js';
import { WEEK_FOODS, MEAT_GROUPS } from '../src/lib/compiled/week-foods.js';
import { slotsOf } from '../src/lib/meals.js';
import { num, calsFrom, addDays } from '../src/lib/basics.js';
import { resolveTargets, cleanText, PLAN_DAYS } from '../src/lib/elite.js';

export const WEEK_LIMITS = {
  startBack: 7, // a week may start up to a week ago (the app's "week before" button)…
  startAhead: 56, // …or up to eight weeks ahead
  never: 20, // foods or food groups an assistant names in one plan
  swaps: 60, // swaps carried in one token
  tokenChars: 6000, // the largest token the limits above allow is under 5,000 (pinned by a test)
  budgetMax: 2000, // dollars for a week's shopping
};

const PRIORITY_IDS = PRIORITIES.map((p) => p.id);
const APPLIANCE_IDS = APPLIANCES.map((a) => a.id);
const GROUP_IDS = NEVER_GROUPS.map((g) => g.id);
const RECIPE_BY_ID = new Map(WEEK_RECIPES.map((r) => [r.id, r]));
const ALL_RECIPE_IDS = WEEK_RECIPES.map((r) => r.id);
const AISLE_LABEL = new Map(AISLES.map((a) => [a.id, a.label]));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN_PREFIX = 'wk1.';
const GIVEN_KEYS = ['budget', 'priorities', 'never', 'kitchen', 'basics'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const cents = (n) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const kindName = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', snack: 'snack' };
const OUTSIDE = 'That week is outside the dates MacroForge plans. Plan a new week.';

/* ---------------- "never": what the member or an assistant means ---------------- */

/* The planner leaves out a recipe if any ingredient's exact name, or one of its
   food groups, is in the list. An assistant types words ("peanuts", "eggs",
   "chicken"), so each is read here into the values the app's own chips store:
   a food group's id, or a food's exact name. A word that matches nothing is
   refused rather than ignored: for an allergy, a silently skipped word is the
   worst outcome. */
const singular = (w) => {
  if (w.length > 3 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && /(sh|ch|x|ss|o)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
};
const wordsOf = (s) => String(s).toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z0-9]+/).filter((w) => w && w !== 'and').map(singular);
const phrase = (s) => wordsOf(s).join(' ');
const FOOD_WORDS = WEEK_FOODS.map((f) => [f.name, wordsOf(f.name)]);
/* The values the app's chips store: a group's id, or a food's exact name. Kept
   apart, because a group and a food can share a word ("egg" and "Egg"). */
const GROUP_SET = new Set(GROUP_IDS);
const FOOD_SET = new Set(WEEK_FOODS.map((f) => f.name));
const isChip = (v) => typeof v === 'string' && (GROUP_SET.has(v) || FOOD_SET.has(v));
const GROUP_BY_PHRASE = new Map(NEVER_GROUPS.flatMap((g) => [[phrase(g.id), g.id], [phrase(g.label), g.id]]));
const foodsNamed = (names) => names.filter((n) => FOOD_SET.has(n));
/* Everyday words for more than one group, read the cautious way (more left out, not less). */
const NEVER_WORDS = new Map([
  ['nut', ['peanut', 'treenut']],
  ['seafood', ['fish', 'shellfish']],
  ['meat', [...MEAT_GROUPS]],
  ['red meat', ['beef', 'pork']],
  ['milk', ['dairy']],
  ['lactose', ['dairy']],
  ['wheat', ['gluten']],
  ['cheese', foodsNamed(['Cottage cheese', 'Cheddar cheese', 'Mozzarella'])],
  ['prawn', foodsNamed(['Shrimp'])],
  ['soya', ['soy']],
]);
const containsRun = (ws, pw) => {
  const last = pw.length - 1;
  const same = (word, w, j) => word === w || (j === last && w.length >= 3 && word.endsWith(w));
  for (let i = 0; i + pw.length <= ws.length; i++) if (pw.every((w, j) => same(ws[i + j], w, j))) return true;
  return false;
};
const groupLabel = new Map(NEVER_GROUPS.map((g) => [g.id, g.label]));
const describeNever = (v) => (groupLabel.has(v) ? `${groupLabel.get(v)} (food group)` : shopName(v));

/** One word or phrase → the planner's values for it, or null when nothing
 *  matches. A food matches when its name holds the words in order; the last
 *  one may end a longer word, so "berries" also means Blueberries and
 *  Strawberries, the cautious reading. */
export function readNever(term) {
  const p = phrase(term);
  if (!p) return null;
  if (GROUP_BY_PHRASE.has(p)) return [GROUP_BY_PHRASE.get(p)];
  if (NEVER_WORDS.has(p) && NEVER_WORDS.get(p).length) return [...NEVER_WORDS.get(p)];
  const pw = p.split(' ');
  const hits = FOOD_WORDS.filter(([, ws]) => containsRun(ws, pw)).map(([name]) => name);
  return hits.length ? hits : null;
}

/* ---------------- the answers ---------------- */

/** The answers an assistant gave, checked against what the app's own screen
 *  allows: only the ones it gave. Returns { given, understood } or { error }.
 *  `budget` 0 or null means "no budget"; left out, the member's own is used. */
export function cleanGiven(input) {
  const a = isObj(input) ? input : {};
  const given = {};
  if (a.budget !== undefined) {
    if (a.budget === null || a.budget === 0) given.budget = null;
    else {
      const b = typeof a.budget === 'number' ? a.budget : Number.NaN;
      if (!Number.isFinite(b) || b < 1 || b > WEEK_LIMITS.budgetMax) return { error: `budget is dollars for the week's shopping, from 1 to ${WEEK_LIMITS.budgetMax}, or 0 for no budget; leave it out to use the member's own.` };
      given.budget = Math.round(b * 100) / 100;
    }
  }
  if (a.priorities !== undefined && a.priorities !== null) {
    if (!Array.isArray(a.priorities) || a.priorities.some((p) => !PRIORITY_IDS.includes(p))) return { error: `priorities can only be: ${PRIORITY_IDS.join(', ')}.` };
    given.priorities = PRIORITY_IDS.filter((id) => a.priorities.includes(id)); // the app's order, once each
  }
  if (a.kitchen !== undefined && a.kitchen !== null) {
    if (!Array.isArray(a.kitchen) || a.kitchen.some((k) => !APPLIANCE_IDS.includes(k))) return { error: `kitchen can only list: ${APPLIANCE_IDS.join(', ')}.` };
    given.kitchen = APPLIANCE_IDS.filter((id) => a.kitchen.includes(id));
  }
  if (a.basics !== undefined && a.basics !== null) {
    if (typeof a.basics !== 'boolean') return { error: 'basics must be true or false.' };
    given.basics = a.basics;
  }
  const understood = [];
  if (a.never !== undefined && a.never !== null) {
    if (!Array.isArray(a.never) || a.never.length > WEEK_LIMITS.never || a.never.some((n) => typeof n !== 'string' || !cleanText(n, 40))) {
      return { error: `never takes up to ${WEEK_LIMITS.never} food groups (${GROUP_IDS.join(', ')}) or food names.` };
    }
    const values = [];
    const unknown = [];
    for (const raw of a.never) {
      const term = cleanText(raw, 40);
      const read = readNever(term);
      if (!read) { unknown.push(`"${term}"`); continue; }
      for (const v of read) if (!values.includes(v)) values.push(v);
      understood.push(`"${term}" means ${read.map(describeNever).join(', ')}`);
    }
    if (unknown.length) {
      return { error: `never: MacroForge's recipes have no food or food group called ${unknown.join(', ')}, so ${unknown.length === 1 ? 'it' : 'they'} can't be left out by that name. Use a food group (${GROUP_IDS.join(', ')}) or a food as the recipes name it: ${WEEK_FOODS.map((f) => shopName(f.name)).join(', ')}.` };
    }
    given.never = values;
  }
  return { given, understood };
}

/** The same, from a token: only the exact form cleanGiven produces is accepted. */
function checkGiven(raw) {
  if (!isObj(raw) || Object.keys(raw).some((k) => !GIVEN_KEYS.includes(k))) return null;
  const g = {};
  if ('budget' in raw) {
    const b = raw.budget;
    if (b !== null && !(typeof b === 'number' && Number.isFinite(b) && b >= 1 && b <= WEEK_LIMITS.budgetMax)) return null;
    g.budget = b === null ? null : Math.round(b * 100) / 100;
  }
  if ('priorities' in raw) {
    if (!Array.isArray(raw.priorities) || raw.priorities.some((p) => !PRIORITY_IDS.includes(p))) return null;
    g.priorities = PRIORITY_IDS.filter((id) => raw.priorities.includes(id));
  }
  if ('kitchen' in raw) {
    if (!Array.isArray(raw.kitchen) || raw.kitchen.some((k) => !APPLIANCE_IDS.includes(k))) return null;
    g.kitchen = APPLIANCE_IDS.filter((id) => raw.kitchen.includes(id));
  }
  if ('basics' in raw) {
    if (typeof raw.basics !== 'boolean') return null;
    g.basics = raw.basics;
  }
  if ('never' in raw) {
    if (!Array.isArray(raw.never) || raw.never.length > GROUP_SET.size + FOOD_SET.size || raw.never.some((n) => !isChip(n))) return null;
    g.never = [...new Set(raw.never)];
  }
  return g;
}

/** The answers the member saved in the app's planner (settings.week), as the
 *  app reads them back when the planner opens. */
function rememberedOf(settings) {
  const w = isObj(settings.week) ? settings.week : {};
  const b = Number(w.budget);
  return {
    budget: w.budget !== null && w.budget !== undefined && w.budget !== '' && Number.isFinite(b) && b > 0 ? b : null,
    priorities: arr(w.priorities).filter((p) => PRIORITY_IDS.includes(p)),
    // every entry kept, once: an allergy must never fall off the end of a long list
    never: [...new Set(arr(w.never).filter((n) => typeof n === 'string' && n.trim()))],
    kitchen: Array.isArray(w.kitchen) ? w.kitchen.filter((k) => APPLIANCE_IDS.includes(k)) : [...DEFAULT_KITCHEN],
    basics: !!w.basics, // as the app reads it
  };
}

/** The answers a week is planned with: what the assistant gave, over the
 *  member's own (with "Plan your week") or the app's defaults; the member's
 *  never-list always, with the assistant's added to it. */
function effectiveAnswers(given, remembered, useRemembered) {
  const base = useRemembered ? remembered : { budget: null, priorities: [], kitchen: [...DEFAULT_KITCHEN], basics: false };
  const never = [...remembered.never];
  for (const n of arr(given.never)) if (!never.includes(n)) never.push(n);
  return {
    budget: 'budget' in given ? given.budget : base.budget,
    priorities: given.priorities || base.priorities,
    never,
    kitchen: given.kitchen || base.kitchen,
    basics: 'basics' in given ? given.basics : base.basics,
  };
}

/** The first day of the week: the member's today unless given, within the
 *  window the app's own week buttons reach. */
export function cleanStart(value, today) {
  const s = value === undefined || value === null || value === '' ? today : String(value);
  if (!DATE_RE.test(s) || addDays(s, 0) !== s) return { error: `start must be a date in YYYY-MM-DD form; got "${cleanText(s, 20)}".` };
  if (s < addDays(today, -WEEK_LIMITS.startBack) || s > addDays(today, WEEK_LIMITS.startAhead)) {
    return { error: `start must be between ${addDays(today, -WEEK_LIMITS.startBack)} and ${addDays(today, WEEK_LIMITS.startAhead)}.` };
  }
  return { start: s };
}

/* ---------------- the token ---------------- */

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url').toString('utf8');

export const encodeToken = ({ start, given, swaps, digest }) => `${TOKEN_PREFIX}${b64(JSON.stringify({ s: start, a: given, w: swaps, h: digest }))}`;

/** A token back from an assistant: only its shape is trusted here; what it
 *  describes is rebuilt from the member's data by deriveWeek. */
export function decodeToken(token) {
  const bad = { error: 'That week token isn’t valid. Plan the week again with macroforge_plan_week and use the token it returns.' };
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length > WEEK_LIMITS.tokenChars || !/^[A-Za-z0-9_-]+$/.test(token.slice(TOKEN_PREFIX.length))) return bad;
  let raw;
  try { raw = JSON.parse(unb64(token.slice(TOKEN_PREFIX.length))); } catch { return bad; }
  if (!isObj(raw) || Object.keys(raw).some((k) => !['s', 'a', 'w', 'h'].includes(k))) return bad;
  if (typeof raw.s !== 'string' || !DATE_RE.test(raw.s) || addDays(raw.s, 0) !== raw.s) return bad;
  const given = checkGiven(raw.a);
  if (!given) return bad;
  if (!Array.isArray(raw.w) || raw.w.length > WEEK_LIMITS.swaps) return bad;
  const swaps = [];
  for (const sw of raw.w) {
    if (!Array.isArray(sw) || sw.length !== 2 || !Number.isInteger(sw[0]) || sw[0] < 0 || sw[0] >= 200 || typeof sw[1] !== 'string' || !RECIPE_BY_ID.has(sw[1])) return bad;
    swaps.push([sw[0], sw[1]]);
  }
  // every token MacroForge hands out carries the digest of the week it showed; one without it is not one of ours
  if (typeof raw.h !== 'string' || !/^[0-9a-f]{16}$/.test(raw.h)) return bad;
  return { state: { start: raw.s, given, swaps, digest: raw.h } };
}

/** What a week is, in a form that changes whenever any meal, portion or
 *  shopping row would: saved only if it still matches what was shown. */
export const digestOf = (plan) => sha(JSON.stringify([
  plan.start,
  plan.meals.map((m) => [m.date, m.slot, m.recipeId, m.scale]),
  plan.list.rows.map((r) => [r.name, r.packs]),
])).slice(0, 16);

/* ---------------- building ---------------- */

/** What the planner is fed, by permission. `ctx`: { scopes, linkedTrainerIds, today }. */
function inputsFor(data, ctx, given, start) {
  const allowed = new Set(arr(ctx.scopes));
  const settings = isObj(data.settings) ? data.settings : {};
  const useRemembered = allowed.has('plan_week');
  const answers = effectiveAnswers(given, rememberedOf(settings), useRemembered);
  let goals = FALLBACK_GOALS;
  let targets = allowed.has('see_food') ? 'unset' : 'not-shared';
  if (allowed.has('see_food')) {
    // whose targets are in force, as the app and macroforge_targets resolve them (ctx.linkedTrainerIds: only those in force)
    const t = resolveTargets({ settings, assignments: data.assignments, eliteActive: true, linkedTrainerIds: arr(ctx.linkedTrainerIds) });
    if (calsFrom(t.goals.protein, t.goals.carbs, t.goals.fat) > 0) {
      goals = { protein: num(t.goals.protein), carbs: num(t.goals.carbs), fat: num(t.goals.fat) };
      targets = t.source === 'trainer' ? 'assigned' : 'member';
    }
  }
  // what the member already has: the pantry, plus list items ticked as bought (the app's own rule)
  const pantry = allowed.has('see_groceries') ? [...arr(data.pantry), ...arr(data.groceries).filter((g) => isObj(g) && g.checked)].filter(isObj) : [];
  // last week's dishes, for variety: only from the days "Your meal plan" shows
  const today = ctx.today;
  const shown = arr(data.plan).filter((e) => isObj(e) && typeof e.date === 'string' && e.date >= addDays(today, -PLAN_DAYS.back) && e.date <= addDays(today, PLAN_DAYS.ahead));
  const lastWeek = allowed.has('see_plan') ? lastWeekIds(shown, arr(data.recipes).filter(isObj), start) : [];
  const meals = arr(settings.meals).filter((m) => isObj(m) && typeof m.id === 'string');
  const slots = slotsOf(meals);
  /* with "Plan your week": what a save of these seven days would replace, and
     where a week the member saved ends inside them; only these days, the ones
     that permission lets a save replace */
  let saving = null;
  if (useRemembered) {
    const end = addDays(start, 6);
    const inWeek = arr(data.plan).filter((e) => isObj(e) && typeof e.date === 'string' && e.date >= start && e.date <= end);
    const ours = inWeek.filter((e) => e.source === 'week').map((e) => e.date).sort();
    saving = { replaces: inWeek.length, savedThrough: ours.length ? ours[ours.length - 1] : null };
  }
  return {
    inputs: { goals, slots, startDate: start, days: 7, ...answers, pantry, lastWeek },
    info: {
      goals, targets, answers, useRemembered, saving,
      shownAnswers: useRemembered ? answers : { ...answers, never: arr(given.never) },
      pantry: allowed.has('see_groceries'),
      names: allowed.has('see_plan') ? new Map(meals.map((m) => [m.id, cleanText(m.label, 40)])) : null,
    },
  };
}

/** That dish in that meal, as the planner places it (its own portion), or null
 *  if the planner would not put it there. */
const placeAt = (plan, index, recipeId) => {
  const next = swapMeal(plan, index, ALL_RECIPE_IDS.filter((id) => id !== recipeId));
  return next && next.meals[index] && next.meals[index].recipeId === recipeId ? next : null;
};

/** The week a token describes, rebuilt from the member's data: the planner's
 *  week for those answers, then each swap's dish placed in order. `seen` is
 *  what each meal has had, for the next swap there, kept as the app keeps it. */
export function deriveWeek(data, ctx, state) {
  const { inputs, info } = inputsFor(data, ctx, state.given, state.start);
  let plan = buildWeek(inputs);
  const seen = new Map();
  for (const [i, recipeId] of state.swaps) {
    if (i >= plan.meals.length) return { error: 'That week token doesn’t match this member’s meals. Plan the week again.' };
    const before = plan.meals[i].recipeId;
    const next = recipeId === before ? null : placeAt(plan, i, recipeId);
    if (!next) return { error: 'That week token doesn’t match what the planner can build now. Plan the week again.' };
    const had = seen.get(i) || [];
    // a dish it had before means the swaps went all the way round: the app starts that meal's list over
    seen.set(i, (had.includes(recipeId) ? [before] : [...had, before]).filter(Boolean));
    plan = next;
  }
  return { plan, info, seen };
}

/** The slot names an assistant sees and uses to swap: the kind, numbered when
 *  a day has two of one kind ("snack", "snack 2"). */
function slotKeys(plan) {
  const keys = new Map();
  const count = new Map();
  const firstDay = plan.dates[0];
  for (const m of plan.meals.filter((x) => x.date === firstDay)) {
    const k = kindName[m.kind] || 'snack';
    const n = (count.get(k) || 0) + 1;
    count.set(k, n);
    keys.set(m.slot, n === 1 ? k : `${k} ${n}`);
  }
  return keys;
}

/* ---------------- what the assistant is shown ---------------- */

function viewOf(plan, info, state, extraNotes = []) {
  const keys = slotKeys(plan);
  const round0 = (n) => Math.round(n);
  const macros = (m) => ({ protein: round0(m.protein), carbs: round0(m.carbs), fat: round0(m.fat) });
  const target = { ...macros(plan.target), kcal: round0(calsFrom(plan.target.protein, plan.target.carbs, plan.target.fat)) };
  const rows = plan.list.rows;
  const estimated = rows.filter((r) => r.basis === 'estimate').length;
  const fromBls = rows.filter((r) => r.basis === 'bls').length;
  const fromErs = rows.filter((r) => r.basis === 'ers').length;
  const end = plan.dates[plan.dates.length - 1];
  const notes = [];
  if (info.targets === 'not-shared') {
    notes.push(`The member's targets are not shared with this assistant, so this week aims at MacroForge's default day: ${FALLBACK_GOALS.protein} g protein, ${FALLBACK_GOALS.carbs} g carbs and ${FALLBACK_GOALS.fat} g fat (about 2,000 kcal). Tell the member; with "Your daily food totals and targets" shared it plans to their own.`);
  } else if (info.targets === 'unset') {
    notes.push(`The member has no daily targets set yet, so this week aims at MacroForge's default day, as the app does: ${FALLBACK_GOALS.protein} g protein, ${FALLBACK_GOALS.carbs} g carbs and ${FALLBACK_GOALS.fat} g fat (about 2,000 kcal).`);
  }
  if (!info.pantry) notes.push('The shopping list and pantry are not shared, so food the member already has is not left off the list.');
  if (!info.names) notes.push('Meals are named by kind (breakfast, lunch, dinner, snack) because the meal plan is not shared.');
  notes.push(info.useRemembered
    ? 'Answers not given here come from the member\'s own planner answers in MacroForge, and foods they never want are always left out.'
    : 'Foods the member has told MacroForge never to include are always left out too, without being listed here. Their other planner answers (budget, priorities, kitchen) are used only when "Plan your week" is allowed.');
  if (info.saving) {
    const n = info.saving.replaces;
    notes.push(n
      ? `Saving this week replaces the ${n} meal${n === 1 ? '' : 's'} already planned from ${plan.start} to ${end}. Tell the member before saving.`
      : `Nothing is planned yet from ${plan.start} to ${end}.`);
    if (info.saving.savedThrough) {
      notes.push(`A week the member saved runs through ${info.saving.savedThrough}${info.saving.savedThrough < end ? `; the days after it start ${addDays(info.saving.savedThrough, 1)}` : ''}.`);
    }
  }
  notes.push(...plan.notes, ...extraNotes);
  const token = encodeToken({ start: state.start, given: state.given, swaps: state.swaps, digest: digestOf(plan) });
  return {
    week: token,
    start: plan.start,
    end,
    answers: info.shownAnswers,
    targetsPerDay: { ...target, source: info.targets === 'member' ? 'the member\'s own' : info.targets === 'assigned' ? 'set by the member\'s trainer or an assistant' : 'MacroForge\'s default day' },
    days: plan.dates.map((date) => {
      const day = plan.daily.find((d) => d.date === date);
      return {
        date,
        meals: plan.meals.filter((m) => m.date === date).map((m) => {
          const r = m.recipeId ? RECIPE_BY_ID.get(m.recipeId) : null;
          return {
            meal: keys.get(m.slot) || kindName[m.kind] || 'snack',
            ...(info.names && info.names.get(m.slot) ? { mealName: info.names.get(m.slot) } : {}),
            dish: r ? m.name : null,
            ...(r ? {
              portion: m.scale, minutes: num(r.prep) + num(r.cook), ...macros(m.macros), kcal: round0(m.kcal),
              about: cents(m.usd), ...(m.estimate ? { partlyEstimated: true } : {}),
            } : { note: 'Nothing in the recipe library fits this meal with these answers.' }),
          };
        }),
        total: { ...macros(day.macros), kcal: round0(day.kcal) },
        target,
      };
    }),
    shoppingList: {
      total: budgetLine(plan.budget),
      totalDollars: Math.round(plan.list.total),
      items: rows.length,
      prices: `${rows.length} item${rows.length === 1 ? '' : 's'} · US average prices${estimated ? `, ${estimated} estimated` : ''}`,
      priceBasis: `Prices are estimates for the week, not a quote: ${fromBls} from Bureau of Labor Statistics US city averages (November 2026), ${fromErs} from USDA ERS averages (2023), ${estimated} MacroForge's own estimates where no public average exists. A store's prices will differ. Salt and pepper are assumed.`,
      byAisle: plan.list.byAisle.map(([aisle, list]) => ({
        aisle: AISLE_LABEL.get(aisle) || aisle,
        items: list.map((r) => ({ name: shopName(r.name), buy: r.buyLabel, about: cents(r.usd), ...(r.basis === 'estimate' ? { estimated: true } : {}), ...(r.staple ? { cupboardBasic: true } : {}) })),
      })),
      ...(plan.list.staples > 0 ? { cupboardBasics: `About $${Math.round(plan.list.staples)} of this is cupboard basics that last well past a week.` } : {}),
      ...(plan.list.fromPantry.length ? { alreadyHave: plan.list.fromPantry.map((p) => `${shopName(p.name)} ${p.unitLabel === 'g' ? `${Math.round(p.qty)} g` : `×${Math.round(p.qty * 10) / 10}`}`) } : {}),
      ...(plan.list.assumed.length ? { leftOffAsTheyHaveThem: plan.list.assumed.map((n) => shopName(n).toLowerCase()) } : {}),
    },
    budget: plan.budget.limit == null
      ? { limit: null, line: budgetLine(plan.budget) }
      : { limit: plan.budget.limit, fits: plan.budget.fits, ...(plan.budget.fits ? {} : { overBy: plan.budget.over }), line: budgetLine(plan.budget) },
    notes,
  };
}

/* ---------------- the three calls ---------------- */

/** Plan a week: nothing is saved. */
export function planWeek(data, ctx, { answers, start, today }) {
  const a = cleanGiven(answers);
  if (a.error) return a;
  const s = cleanStart(start, today);
  if (s.error) return s;
  const state = { start: s.start, given: a.given, swaps: [] };
  const d = deriveWeek(data, { ...ctx, today }, state);
  if (d.error) return d;
  const read = a.understood.length ? [`Never, as read: ${a.understood.join('; ')}.`] : [];
  return { view: viewOf(d.plan, d.info, state, read) };
}

const preferWords = (text) => String(text || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !['and', 'with', 'the', 'for', 'something', 'meal', 'dish', 'food', 'more', 'less', 'instead', 'please'].includes(w));

/** Swap one meal: nothing is saved. `day` is a date in the week, `meal` the
 *  slot name the plan gave ("lunch", "snack 2"); `prefer` optional words to look
 *  for in the dish or its ingredients ("salmon", "eggs"), "quick" for 30
 *  minutes or less. */
export function swapWeekMeal(data, ctx, { token, day, meal, prefer, today }) {
  const t = decodeToken(token);
  if (t.error) return t;
  if (cleanStart(t.state.start, today).error) return { error: OUTSIDE };
  const d = deriveWeek(data, { ...ctx, today }, t.state);
  if (d.error) return d;
  const { plan } = d;
  if (typeof day !== 'string' || !plan.dates.includes(day)) return { error: `day must be one of this week's dates, ${plan.dates[0]} to ${plan.dates[plan.dates.length - 1]}.` };
  const keys = slotKeys(plan);
  const want = String(meal || '').trim().toLowerCase();
  const index = plan.meals.findIndex((m) => m.date === day && (keys.get(m.slot) === want || (d.info.names && (d.info.names.get(m.slot) || '').toLowerCase() === want)));
  if (index < 0) return { error: `meal must be one of: ${[...new Set(keys.values())].join(', ')}.` };
  if (t.state.swaps.length >= WEEK_LIMITS.swaps) return { error: `That's ${WEEK_LIMITS.swaps} swaps on one week. Save it, or plan a fresh one.` };

  const words = preferWords(prefer);
  const quick = words.includes('quick') || words.includes('quicker') || words.includes('faster');
  const terms = words.filter((w) => !['quick', 'quicker', 'faster'].includes(w));
  const fits = (m) => {
    const r = m.recipeId ? RECIPE_BY_ID.get(m.recipeId) : null;
    if (!r) return false;
    if (quick && num(r.prep) + num(r.cook) > 30) return false;
    if (!terms.length) return true;
    const hay = [r.name, ...arr(r.items).map((it) => it[0])].join(' ').toLowerCase();
    return terms.some((w) => hay.includes(w));
  };
  const wanted = quick || terms.length > 0;
  /* the app's swap: the next best dish for this meal that it has not had yet;
     with a preference, the next best that matches it */
  const tryFrom = (start) => {
    let exclude = [...start];
    for (let k = 0; k <= WEEK_RECIPES.length; k++) {
      const next = swapMeal(plan, index, exclude);
      if (!next) return null;
      if (!wanted || fits(next.meals[index])) return next.meals[index].recipeId;
      exclude = [...exclude, next.meals[index].recipeId];
    }
    return null;
  };
  const seenHere = d.seen.get(index) || [];
  const notes = [];
  let chosen = tryFrom(seenHere);
  if (!chosen && seenHere.length) { chosen = tryFrom([]); if (chosen) notes.push('That was every dish that fits this meal; starting over.'); }
  if (!chosen && wanted) {
    const plain = swapMeal(plan, index, seenHere) || swapMeal(plan, index, []);
    if (plain) { chosen = plain.meals[index].recipeId; notes.push(`Nothing matching "${cleanText(prefer, 60)}" fits this meal with these answers, so this is the next best.`); }
  }
  // the week shown is the one a save rebuilds: that dish placed by the same step the token replays
  const next = chosen ? placeAt(plan, index, chosen) : null;
  if (!next) return { error: 'Nothing else fits this meal with these answers.' };
  const state = { ...t.state, swaps: [...t.state.swaps, [index, chosen]] };
  return { view: viewOf(next, d.info, state, notes) };
}

/** Save the week into the member's synced copy, exactly as the app's Save
 *  does: the week's recipes and foods added to their library if missing, the
 *  planned meals for those seven days replaced, and the week's shopping rows
 *  for the same start added (unticked ones from an earlier save of it
 *  replaced), the answers remembered. Every planned meal and shopping row is
 *  marked with `by`, as made by this assistant. Returns { data, result, cost }
 *  or { error, status }; `cost.items` is how many rows the shopping list grows by. */
export function saveWeekInto(data, ctx, state, { by, idFn }) {
  if (!arr(ctx.scopes).includes('plan_week')) return { error: 'Saving a week needs "Plan your week".', status: 403 };
  const d = deriveWeek(data, ctx, state);
  if (d.error) return { error: d.error, status: 409 };
  const week = d.plan;
  if (digestOf(week) !== state.digest) {
    return { error: 'This member\'s targets, pantry, plan or planner answers changed since that week was planned, so it would come out differently. Plan it again, show them the new week, then save that one.', status: 409 };
  }
  // the app's save (src/core/WeekPlanner.jsx), on the synced copy; anything this server cannot read is left exactly where it was
  const foods = arr(data.foods);
  const recipes = arr(data.recipes);
  const m = materialize(week, { foods: foods.filter(isObj), recipes: recipes.filter(isObj), idFn });
  const newFoods = m.foods.filter((f) => !foods.some((x) => isObj(x) && x.id === f.id));
  const newRecipes = m.recipes.filter((r) => !recipes.some((x) => isObj(x) && x.id === r.id));
  const end = week.dates[week.dates.length - 1];
  const entries = toPlanEntries(week, m.recipeIdFor).map((e) => ({ id: idFn(), ...e, loggedBy: by }));
  const rows = toGroceryRows(week, idFn).map((r) => ({ ...r, loggedBy: by }));
  const inWeek = (e) => isObj(e) && e.date >= week.start && e.date <= end;
  const replacedRow = (g) => isObj(g) && g.source === 'week' && g.weekOf === week.start && !g.checked;
  const groceries = arr(data.groceries);
  const settings = isObj(data.settings) ? data.settings : {};
  const next = {
    ...data,
    foods: [...newFoods, ...foods],
    recipes: [...newRecipes, ...recipes],
    plan: [...arr(data.plan).filter((e) => !inWeek(e)), ...entries],
    groceries: [...groceries.filter((g) => !replacedRow(g)), ...rows],
    settings: { ...settings, week: { ...d.info.answers, asked: true } },
  };
  return {
    data: next,
    result: {
      start: week.start, end,
      plannedMeals: entries.length, replacedMeals: arr(data.plan).filter(inWeek).length,
      shoppingItems: rows.length,
      total: budgetLine(week.budget),
    },
    cost: { items: Math.max(0, rows.length - groceries.filter(replacedRow).length) },
  };
}

/* The eight read-only tools. Every number in here comes out of src/lib/engine.ts
   or src/lib/grocery.ts — the same functions the app renders from — so a tool
   result and the screen the user is looking at cannot disagree.

   Two rules held throughout:
     - Nothing is invented. Where the engine says it has too little data
       (computeTDEE, dayScore), the tool reports that state and its inputs
       rather than a plausible number. An assistant quoting a fabricated TDEE
       is worse than one saying it does not know yet.
     - Nothing is written. v1 is read-only, including deletion: wiping a user's
       synced health data is not a capability an assistant should hold. The
       delete path already exists where it belongs, in the app under
       Settings → Device sync → Delete synced copy (api/sync.js DELETE). */
import { engine, grocery, reminders } from './app.js';

const { num, round, calsFrom, e1rm, addDays, todayISO, daysBetween, entryMacros, entryExtras, weightTrend, computeTDEE, suggestMacros, dayScore } = engine;
const { aggregatePlan } = grocery;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;

/* ---------- shared readers over the synced payload ---------- */

const arr = (v) => (Array.isArray(v) ? v : []);
/* The snapshot is whatever a device pushed, so nothing about its shape is
   guaranteed. Dropping non-objects here means every reader below can assume a
   record is a record — one null in a food log otherwise takes a whole tool
   down with a TypeError. */
const objects = (v) => arr(v).filter((r) => r && typeof r === 'object' && !Array.isArray(r));
const store = (data, name) => objects(data && data[name]);
const settingsOf = (data) => (data && typeof data.settings === 'object' && data.settings) || {};
const unitOf = (s) => (s.unit === 'kg' ? 'kg' : 'lb');
/* The app's own migration (reminders.ts:106), which App.jsx:2641 runs over
   settings.meals on load — so this reports the labels and ids the user is
   actually looking at, including for a payload written by an older build. It
   returns DEFAULT_MEALS for an empty list, which is App.jsx:67's rule too. */
const mealsOf = (s) => reminders.migrateMeals(objects(s.meals));

/* Keys that are not safe to use as a bare object property. src/lib/grocery.ts
   aggregates into a `{}` keyed by lower-cased food name, so a food called
   `__proto__` writes through to Object.prototype and a food called
   `constructor` produces a junk row. That is the app's code and not this
   package's to change, but this process is long-lived where a browser tab is
   not, so the records are filtered before they reach it and the count of what
   was dropped is reported rather than swallowed. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const safeName = (r) => !UNSAFE_KEYS.has(String((r && r.name) || '').trim().toLowerCase());

function targetsOf(s) {
  const g = s.goals || {};
  const protein = num(g.protein), carbs = num(g.carbs), fat = num(g.fat);
  const kcal = calsFrom(protein, carbs, fat);
  return { protein, carbs, fat, kcal: Math.round(kcal), set: kcal > 0 };
}

const macros = (m) => ({ protein: round(m.protein), carbs: round(m.carbs), fat: round(m.fat), kcal: Math.round(calsFrom(m.protein, m.carbs, m.fat)) });

/** One log or plan entry as it actually contributes: macros are stored per unit
 *  and multiplied by `servings`, which counts grams for per-100g foods. */
function entryView(e) {
  const q = num(e.servings) || 0;
  return {
    name: e.name || '(unnamed)',
    servings: round(q),
    unit: e.unitLabel || 'serving',
    ...macros({ protein: num(e.protein) * q, carbs: num(e.carbs) * q, fat: num(e.fat) * q }),
    ...(e.category ? { category: e.category } : {}),
    ...(e.source ? { source: e.source } : {}),
  };
}

/** Group a day's entries under the user's own meal slots, unknown slots last. */
function byMeal(entries, meals) {
  const order = new Map(meals.map((m, i) => [m.id, i]));
  const buckets = new Map();
  for (const e of entries) {
    const id = e.meal || 'unassigned';
    if (!buckets.has(id)) buckets.set(id, []);
    buckets.get(id).push(e);
  }
  return [...buckets.entries()]
    .sort((a, b) => (order.has(a[0]) ? order.get(a[0]) : 99) - (order.has(b[0]) ? order.get(b[0]) : 99))
    .map(([id, list]) => {
      const meal = meals.find((m) => m.id === id);
      return {
        meal: id,
        label: (meal && meal.label) || id,
        ...(meal && meal.time ? { time: meal.time } : {}),
        totals: macros(entryMacros(list)),
        entries: list.map(entryView),
      };
    });
}

/* ---------- argument handling ---------- */

class ToolInputError extends Error {}

function date(value, fallback, label) {
  if (value == null || value === '') return fallback;
  const s = String(value);
  if (!DATE_RE.test(s)) throw new ToolInputError(`${label} must be a date in YYYY-MM-DD form; got "${s}".`);
  return s;
}

function range(args, defFrom, defTo) {
  const from = date(args.from, defFrom, 'from');
  const to = date(args.to, defTo, 'to');
  if (from > to) throw new ToolInputError(`"from" (${from}) is after "to" (${to}).`);
  const span = daysBetween(from, to) + 1;
  if (span > MAX_RANGE_DAYS) throw new ToolInputError(`Range is ${span} days; the maximum is ${MAX_RANGE_DAYS}.`);
  return { from, to, days: span };
}

function count(value, fallback, max, label) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) throw new ToolInputError(`${label} must be a positive number.`);
  return Math.min(Math.floor(n), max);
}

const NO_DATA = {
  hasData: false,
  note:
    'This sync code has no data on the server yet. That is the normal state for a code that was just created, ' +
    'or for a device that has not pushed since it was linked. Open MacroForge on the device that has the ' +
    'history and let it sync (Settings → Device sync), then ask again.',
};

/* ---------- the tools ---------- */

export const TOOLS = [
  {
    name: 'macroforge_status',
    description:
      'Whether the MacroForge connection is working and what data is available: sync revision, how many records ' +
      'of each kind exist, the date range the food log covers, and whether macro targets are set. Call this first ' +
      'if a later tool comes back empty.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler(args, { snapshot, config, today }) {
      const base = { connected: true, source: `${config.baseUrl}/api/sync`, syncRev: snapshot.rev, today, fetchedAt: new Date(snapshot.fetchedAt).toISOString() };
      if (snapshot.empty) return { ...base, ...NO_DATA };
      const d = snapshot.data;
      const s = settingsOf(d);
      const log = store(d, 'log');
      const dates = [...new Set(log.map((e) => e.date).filter(Boolean))].sort();
      const weights = store(d, 'weights').map((w) => w.date).filter(Boolean).sort();
      const workouts = store(d, 'workouts').map((w) => w.date).filter(Boolean).sort();
      return {
        ...base,
        hasData: true,
        units: unitOf(s),
        targetsSet: targetsOf(s).set,
        goalMode: s.goalMode || 'manual',
        records: {
          log: log.length, foods: store(d, 'foods').length, recipes: store(d, 'recipes').length,
          plan: store(d, 'plan').length, groceries: store(d, 'groceries').length, pantry: store(d, 'pantry').length,
          workouts: store(d, 'workouts').length, routines: store(d, 'routines').length,
          weights: store(d, 'weights').length, water: store(d, 'water').length,
        },
        coverage: {
          foodLog: dates.length ? { first: dates[0], last: dates[dates.length - 1], daysLogged: dates.length } : null,
          weighIns: weights.length ? { first: weights[0], last: weights[weights.length - 1] } : null,
          workouts: workouts.length ? { first: workouts[0], last: workouts[workouts.length - 1] } : null,
        },
      };
    },
  },

  {
    name: 'macroforge_targets',
    description:
      'The user\'s current daily macro targets (protein, carbs, fat and the calories those imply), whether they ' +
      'were set by hand or by the adaptive coach, and the secondary targets for fibre, added sugar and water.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler(args, { snapshot }) {
      if (snapshot.empty) return NO_DATA;
      const s = settingsOf(snapshot.data);
      const t = targetsOf(s);
      const meals = mealsOf(s);
      const out = {
        hasData: true,
        units: unitOf(s),
        goalMode: s.goalMode === 'coached' ? 'coached' : 'manual',
        targetsSet: t.set,
        dailyTargets: t.set
          ? { protein: t.protein, carbs: t.carbs, fat: t.fat, kcal: t.kcal }
          : null,
        secondaryTargets: { fibreG: num(s.fiberG) || null, addedSugarMaxG: num(s.sugarMaxG) || null, waterMl: num(s.waterMl) || null },
        coach: { goalType: (s.coach && s.coach.goalType) || null, rate: (s.coach && num(s.coach.rate)) || null, rateUnit: `${unitOf(s)}/week` },
        meals: meals.map((m) => ({ id: m.id, label: m.label, time: m.time })),
        mealsPerDay: meals.length,
      };
      if (!t.set) out.note = 'No macro targets are set in the app yet, so there is nothing to measure intake against. Settings → Goals, or let the coach suggest them.';
      return out;
    },
  },

  {
    name: 'macroforge_daily_intake',
    description:
      'What the user ate on one day, totalled and broken down by meal, measured against their targets. Includes ' +
      'fibre, added sugar, water and the adherence score for that day.',
    inputSchema: {
      type: 'object',
      properties: { date: { type: 'string', description: 'Day to report, YYYY-MM-DD. Defaults to today.' } },
      additionalProperties: false,
    },
    handler(args, { snapshot, today }) {
      const day = date(args.date, today, 'date');
      if (snapshot.empty) return { date: day, ...NO_DATA };
      const d = snapshot.data;
      const s = settingsOf(d);
      const t = targetsOf(s);
      const entries = store(d, 'log').filter((e) => e.date === day);
      const totals = entryMacros(entries);
      const extras = entryExtras(entries);
      const waterMl = store(d, 'water').filter((w) => w.date === day).reduce((sum, w) => sum + num(w.ml), 0);
      /* An unlogged day has no score, not a score of zero. dayScore returns 0
         for empty totals (engine.ts:107), which reads as "hit none of your
         targets" rather than "nothing was logged" — and macroforge_adherence
         already makes that distinction, so the two must not disagree. */
      const score = entries.length ? dayScore(totals, s.goals || {}) : null;
      return {
        hasData: true,
        date: day,
        entryCount: entries.length,
        totals: macros(totals),
        targets: t.set ? { protein: t.protein, carbs: t.carbs, fat: t.fat, kcal: t.kcal } : null,
        remaining: t.set
          ? { protein: round(t.protein - totals.protein), carbs: round(t.carbs - totals.carbs), fat: round(t.fat - totals.fat), kcal: Math.round(t.kcal - calsFrom(totals.protein, totals.carbs, totals.fat)) }
          : null,
        extras: { fibreG: round(extras.fiber), addedSugarG: round(extras.sugar), fibreTargetG: num(s.fiberG) || null, addedSugarMaxG: num(s.sugarMaxG) || null },
        water: { ml: Math.round(waterMl), targetMl: num(s.waterMl) || null },
        /* dayScore is null when no targets exist — a missing score, not a zero. */
        adherenceScore: score,
        adherenceNote: score != null
          ? 'Fraction of the four targets hit (protein, carbs, fat, calories).'
          : entries.length
            ? 'No macro targets are set, so this day cannot be scored.'
            : 'Nothing is logged for this day, so there is nothing to score.',
        byMeal: byMeal(entries, mealsOf(s)),
      };
    },
  },

  {
    name: 'macroforge_weight_and_tdee',
    description:
      'Weigh-in history with MacroForge\'s exponentially-smoothed trend line, and the adaptive TDEE the app ' +
      'derives from intake against that trend. Reports insufficient-data honestly rather than guessing a TDEE.',
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'number', description: 'How many days of weigh-in history to return. Default 90, max 366.' } },
      additionalProperties: false,
    },
    handler(args, { snapshot, today }) {
      if (snapshot.empty) return NO_DATA;
      const d = snapshot.data;
      const s = settingsOf(d);
      const unit = unitOf(s);
      const windowDays = count(args.days, 90, MAX_RANGE_DAYS, 'days');
      const from = addDays(today, -(windowDays - 1));

      const full = weightTrend(store(d, 'weights'));
      const series = full.filter((w) => w.date >= from && w.date <= today);
      const latest = full.length ? full[full.length - 1] : null;

      const tdee = computeTDEE({ log: store(d, 'log'), weights: store(d, 'weights'), unit, today });
      const trendWeight = latest ? latest.trend : 0;
      const coach = s.coach || {};

      return {
        hasData: true,
        units: unit,
        window: { from, to: today, days: windowDays },
        weighIns: series.length,
        latest,
        change: series.length >= 2
          ? { fromDate: series[0].date, toDate: series[series.length - 1].date, rawDelta: round(series[series.length - 1].weight - series[0].weight), trendDelta: round(series[series.length - 1].trend - series[0].trend) }
          : null,
        series,
        adaptiveTdee: tdee.ok
          ? { available: true, tdee: tdee.tdee, avgIntakeKcal: tdee.avgIntake, trendDelta: tdee.delta, spanDays: tdee.span, loggedDays: tdee.loggedDays, weighIns: tdee.weighIns, windowDays: 28 }
          : {
              available: false,
              reason: 'The adaptive TDEE needs at least 14 logged food days and weigh-ins spanning at least 14 days inside the last 28.',
              loggedDays: tdee.loggedDays,
              weighIns: tdee.weighIns,
            },
        /* What the coach WOULD propose. Not the user's current targets — those
           are macroforge_targets, and they may well be set to something else.
           A missing coach goal is left missing rather than defaulted: guessing
           "maintain at 0" against an app that defaults to "cut at 1" is a
           ~500 kcal/day difference presented as the app's own suggestion. */
        coachSuggestion: tdee.ok && trendWeight > 0 && coach.goalType
          ? { ...suggestMacros({ tdee: tdee.tdee, goalType: coach.goalType, rate: coach.rate, trendWeight, unit }), basis: `adaptive TDEE ${tdee.tdee} kcal, goal "${coach.goalType}" at ${num(coach.rate)} ${unit}/week`, note: 'What the app\'s coach would suggest from this data. It is not necessarily what the user\'s targets are set to.' }
          : null,
        coachSuggestionUnavailable: tdee.ok && trendWeight > 0 && !coach.goalType
          ? 'No coach goal (cut / maintain / gain) is set in the synced settings, and this does not guess one. Settings -> Coach in the app.'
          : null,
      };
    },
  },

  {
    name: 'macroforge_training_log',
    description:
      'Logged workouts with every set, per-exercise volume, and Epley estimated one-rep max per set. Also returns ' +
      'the all-time best e1RM for each lift, across the whole history rather than just the requested range.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date, YYYY-MM-DD. Defaults to 30 days ago.' },
        to: { type: 'string', description: 'End date, YYYY-MM-DD. Defaults to today.' },
        exercise: { type: 'string', description: 'Only return this lift, matched case-insensitively by name.' },
        limit: { type: 'number', description: 'Maximum workouts to return, newest first, after any exercise filter. Default 20, max 200.' },
      },
      additionalProperties: false,
    },
    handler(args, { snapshot, today }) {
      if (snapshot.empty) return NO_DATA;
      const d = snapshot.data;
      const s = settingsOf(d);
      const unit = unitOf(s);
      const r = range(args, addDays(today, -29), today);
      const limit = count(args.limit, 20, 200, 'limit');
      const wanted = args.exercise ? String(args.exercise).trim().toLowerCase() : null;

      const all = store(d, 'workouts');
      const inRange = all
        .filter((w) => w.date >= r.from && w.date <= r.to)
        .sort((a, b) => (a.date < b.date ? 1 : -1));

      const shapeExercise = (ex) => {
        const sets = objects(ex.sets).map((st) => ({ weight: num(st.weight), reps: num(st.reps), done: !!st.done, e1rm: round(e1rm(st.weight, st.reps)) }));
        return {
          name: ex.name || '(unnamed)',
          sets,
          setCount: sets.length,
          volume: Math.round(sets.reduce((sum, st) => sum + st.weight * st.reps, 0)),
          bestE1rm: round(sets.reduce((m, st) => Math.max(m, st.e1rm), 0)),
        };
      };

      const shapeWorkout = (w) => {
        const exercises = objects(w.exercises).filter((ex) => !wanted || String(ex.name || '').trim().toLowerCase() === wanted).map(shapeExercise);
        return {
          date: w.date,
          title: w.title || null,
          exercises,
          setCount: exercises.reduce((sum, ex) => sum + ex.setCount, 0),
          volume: exercises.reduce((sum, ex) => sum + ex.volume, 0),
        };
      };

      /* Shape and filter the whole range first, then cut to `limit`. Limiting
         before filtering answers "the last 20 workouts, of which some were
         bench" when the caller asked for the last 20 bench sessions. */
      const matching = inRange.map(shapeWorkout).filter((w) => !wanted || w.exercises.length);
      const workouts = matching.slice(0, limit);

      /* All-time bests, deliberately not clipped to the range: "is my bench
         going up" is not a question about the last 30 days. */
      const best = new Map();
      for (const w of all) {
        for (const ex of objects(w.exercises)) {
          const name = String(ex.name || '').trim();
          if (!name || (wanted && name.toLowerCase() !== wanted)) continue;
          for (const st of objects(ex.sets)) {
            const v = e1rm(st.weight, st.reps);
            const key = name.toLowerCase();
            const prev = best.get(key);
            /* Compared raw and rounded only on the way out: comparing against
               an already-rounded stored best lets 234.32 displace 234.34. */
            if (v > 0 && (!prev || v > prev.raw)) best.set(key, { exercise: name, raw: v, weight: num(st.weight), reps: num(st.reps), date: w.date });
          }
        }
      }

      return {
        hasData: true,
        units: unit,
        range: { from: r.from, to: r.to },
        ...(wanted ? { exerciseFilter: args.exercise } : {}),
        workoutsInRange: inRange.length,
        workoutsMatching: matching.length,
        workoutsReturned: workouts.length,
        /* Every matching workout in the range, not just the ones `limit` let
           through — the field name is a claim about the range, and a silently
           truncated total sitting next to workoutsInRange contradicts it. */
        totalVolumeInRange: matching.reduce((sum, w) => sum + w.volume, 0),
        workouts,
        allTimeBestE1rm: [...best.values()]
          .map(({ raw, ...b }) => ({ ...b, e1rm: round(raw) }))
          .sort((a, b) => b.e1rm - a.e1rm),
        e1rmMethod: 'Epley: weight x (1 + reps / 30)',
      };
    },
  },

  {
    name: 'macroforge_adherence',
    description:
      'Adherence scoring across a date range: the per-day score MacroForge computes (fraction of the four targets ' +
      'hit) plus that day\'s totals, and summary averages over both logged days and all days in the range.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date, YYYY-MM-DD. Defaults to 14 days ago.' },
        to: { type: 'string', description: 'End date, YYYY-MM-DD. Defaults to today.' },
      },
      additionalProperties: false,
    },
    handler(args, { snapshot, today }) {
      if (snapshot.empty) return NO_DATA;
      const d = snapshot.data;
      const s = settingsOf(d);
      const t = targetsOf(s);
      const r = range(args, addDays(today, -13), today);

      const byDate = new Map();
      for (const e of store(d, 'log')) {
        if (!e.date || e.date < r.from || e.date > r.to) continue;
        if (!byDate.has(e.date)) byDate.set(e.date, []);
        byDate.get(e.date).push(e);
      }

      const days = [];
      for (let i = 0; i < r.days; i++) {
        const day = addDays(r.from, i);
        const entries = byDate.get(day) || [];
        const totals = entryMacros(entries);
        days.push({ date: day, logged: entries.length > 0, entryCount: entries.length, ...macros(totals), score: entries.length ? dayScore(totals, s.goals || {}) : null });
      }

      if (!t.set) {
        return {
          hasData: true, range: { from: r.from, to: r.to }, targetsSet: false, days,
          note: 'No macro targets are set in the app, so no day can be scored. The daily totals above are still real.',
        };
      }

      const scored = days.filter((x) => x.logged && x.score != null);
      const avg = (list) => (list.length ? Math.round((list.reduce((sum, x) => sum + x.score, 0) / list.length) * 100) / 100 : null);
      return {
        hasData: true,
        range: { from: r.from, to: r.to },
        targetsSet: true,
        targets: { protein: t.protein, carbs: t.carbs, fat: t.fat, kcal: t.kcal },
        summary: {
          daysInRange: r.days,
          daysLogged: scored.length,
          /* Both, because "average adherence" means different things to a
             person who logged 4 days of 14 and it should not be chosen for them. */
          averageScoreOverLoggedDays: avg(scored),
          averageScoreOverAllDays: r.days ? Math.round((scored.reduce((sum, x) => sum + x.score, 0) / r.days) * 100) / 100 : null,
          daysAllFourTargetsHit: scored.filter((x) => x.score === 1).length,
        },
        scoring: 'One point each for protein at or above 90% of target, carbs within 20%, fat within 20%, calories within 10%. Score is points / 4.',
        days,
      };
    },
  },

  {
    name: 'macroforge_meal_plan',
    description:
      'The planned meals for a date range, grouped by day and meal slot, with each day\'s planned macros against ' +
      'the user\'s targets. This is the plan, not what was actually eaten — use macroforge_daily_intake for that.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date, YYYY-MM-DD. Defaults to today.' },
        to: { type: 'string', description: 'End date, YYYY-MM-DD. Defaults to 6 days after "from".' },
      },
      additionalProperties: false,
    },
    handler(args, { snapshot, today }) {
      if (snapshot.empty) return NO_DATA;
      const d = snapshot.data;
      const s = settingsOf(d);
      const t = targetsOf(s);
      const from = date(args.from, today, 'from');
      const r = range({ from, to: args.to }, from, addDays(from, 6));
      const meals = mealsOf(s);

      const entries = store(d, 'plan').filter((e) => e.date >= r.from && e.date <= r.to);
      const dates = [...new Set(entries.map((e) => e.date))].sort();
      const days = dates.map((day) => {
        const list = entries.filter((e) => e.date === day);
        const totals = entryMacros(list);
        return {
          date: day,
          totals: macros(totals),
          vsTargets: t.set ? { protein: round(t.protein - totals.protein), carbs: round(t.carbs - totals.carbs), fat: round(t.fat - totals.fat), kcal: Math.round(t.kcal - calsFrom(totals.protein, totals.carbs, totals.fat)) } : null,
          byMeal: byMeal(list, meals),
        };
      });

      return {
        hasData: true,
        range: { from: r.from, to: r.to },
        daysPlanned: days.length,
        entryCount: entries.length,
        targets: t.set ? { protein: t.protein, carbs: t.carbs, fat: t.fat, kcal: t.kcal } : null,
        plannedTotals: macros(entryMacros(entries)),
        days,
        ...(entries.length ? {} : { note: 'Nothing is planned in this range. MacroForge generates plans from what is on the shopping list and in the pantry — see macroforge_grocery_list.' }),
      };
    },
  },

  {
    name: 'macroforge_grocery_list',
    description:
      'The current shopping list and pantry, grouped by category, plus what the meal plan for a date range would ' +
      'require. Note MacroForge plans meals FROM the shopping list, so the list is the input, not an output.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start of the plan window to cost out, YYYY-MM-DD. Defaults to today.' },
        to: { type: 'string', description: 'End of the plan window, YYYY-MM-DD. Defaults to 6 days after "from".' },
      },
      additionalProperties: false,
    },
    handler(args, { snapshot, today }) {
      if (snapshot.empty) return NO_DATA;
      const d = snapshot.data;
      const from = date(args.from, today, 'from');
      const r = range({ from, to: args.to }, from, addDays(from, 6));

      const item = (g) => {
        const qty = num(g.qty);
        return {
          name: g.name || '(unnamed)',
          category: g.category || 'Other',
          qty: round(qty),
          unit: g.unitLabel === 'g' ? 'g' : 'serving',
          checked: !!g.checked,
          ...macros({ protein: num(g.protein) * qty, carbs: num(g.carbs) * qty, fat: num(g.fat) * qty }),
        };
      };
      const grouped = (list) => {
        const map = new Map();
        for (const it of list) {
          if (!map.has(it.category)) map.set(it.category, []);
          map.get(it.category).push(it);
        }
        return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([category, items]) => ({ category, items }));
      };

      const groceries = store(d, 'groceries').map(item);
      const pantry = store(d, 'pantry').map(item);

      /* aggregatePlan is src/lib/grocery.ts — tested, but not what builds the
         in-app list (the app's planner runs the other way, groceries -> plan).
         Reported as a cross-check and labelled as one.

         It keys a bare object by food name, so anything named __proto__ or
         constructor is withheld here rather than allowed to write through to
         Object.prototype in a process that stays up for a whole session. */
      const planIn = store(d, 'plan');
      const foodsIn = store(d, 'foods');
      const recipesIn = store(d, 'recipes');
      const safePlan = planIn.filter(safeName);
      const safeFoods = foodsIn.filter(safeName);
      const withheld = (planIn.length - safePlan.length) + (foodsIn.length - safeFoods.length);
      const required = aggregatePlan({ plan: safePlan, recipes: recipesIn, foods: safeFoods, from: r.from, to: r.to })
        .filter(safeName)
        .map((g) => ({ name: g.name, category: g.category, qty: round(g.qty), unit: g.unitLabel === 'g' ? 'g' : 'serving' }))
        .sort((a, b) => (a.category === b.category ? (a.name < b.name ? -1 : 1) : a.category < b.category ? -1 : 1));

      return {
        hasData: true,
        shoppingList: {
          itemCount: groceries.length,
          stillToBuy: groceries.filter((g) => !g.checked).length,
          byCategory: grouped(groceries),
        },
        pantry: { itemCount: pantry.length, byCategory: grouped(pantry) },
        planRequires: {
          range: { from: r.from, to: r.to },
          itemCount: required.length,
          items: required,
          note: 'Ingredients the planned meals in this range add up to, aggregated from the plan. MacroForge builds plans FROM the shopping list rather than the reverse, so treat this as a cross-check against what is already on the list, not as the list the app produced.',
          ...(withheld ? { withheld, withheldReason: 'Records whose name is a reserved JavaScript object key (__proto__, constructor, prototype) are excluded from this aggregation. Reported rather than dropped silently.' } : {}),
        },
      };
    },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** Run a tool. Input problems come back as a message for the model, not a crash. */
export async function callTool(name, args, ctx) {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) return { unknown: true };
  try {
    return { result: await tool.handler(args && typeof args === 'object' ? args : {}, ctx) };
  } catch (err) {
    if (err instanceof ToolInputError) return { inputError: err.message };
    throw err;
  }
}

export { ToolInputError, todayISO };

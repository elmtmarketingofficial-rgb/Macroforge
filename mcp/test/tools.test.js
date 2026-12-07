/* Numbers first. The point of these tools is that an assistant repeats what the
   app would show, so the assertions are the arithmetic, not the shape. */
import { describe, it, expect } from 'vitest';
import { callTool } from '../lib/tools.js';
import { engine } from '../lib/app.js';
import { makePayload } from './fixture.js';

const { addDays } = engine;
const TODAY = '2026-09-08';
const day = (n) => addDays(TODAY, -n);

const ctx = (data, today = TODAY) => ({
  snapshot: { rev: 7, data, empty: data == null, fetchedAt: Date.UTC(2026, 8, 8), cached: false },
  config: { baseUrl: 'https://macroforge.club' },
  today,
});

const run = async (name, args, data = makePayload(TODAY)) => {
  const out = await callTool(name, args, ctx(data));
  if (out.inputError) throw new Error(`input error: ${out.inputError}`);
  expect(out.unknown).toBeUndefined();
  return out.result;
};

describe('macroforge_status', () => {
  it('counts every store and reports the log\'s real span', async () => {
    const r = await run('macroforge_status', {});
    expect(r.hasData).toBe(true);
    expect(r.syncRev).toBe(7);
    expect(r.units).toBe('lb');
    expect(r.targetsSet).toBe(true);
    expect(r.records).toEqual({ log: 22, foods: 2, recipes: 1, plan: 2, groceries: 2, pantry: 1, workouts: 2, routines: 1, weights: 20, water: 2 });
    expect(r.coverage.foodLog).toEqual({ first: day(19), last: TODAY, daysLogged: 20 });
  });

  it('says so plainly when the code has nothing on the server', async () => {
    const r = await run('macroforge_status', {}, null);
    expect(r.hasData).toBe(false);
    expect(r.connected).toBe(true);
    expect(r.note).toContain('no data on the server yet');
  });
});

describe('macroforge_targets', () => {
  it('derives target calories from the macros, as the app does', async () => {
    const r = await run('macroforge_targets', {});
    expect(r.dailyTargets).toEqual({ protein: 180, carbs: 250, fat: 70, kcal: 2350 }); // 180*4 + 250*4 + 70*9
    expect(r.goalMode).toBe('coached');
    expect(r.mealsPerDay).toBe(3);
    expect(r.secondaryTargets).toEqual({ fibreG: 30, addedSugarMaxG: 50, waterMl: 2000 });
  });

  it('returns no targets rather than zeroes when none are set', async () => {
    const data = makePayload(TODAY);
    data.settings.goals = { protein: '', carbs: '', fat: '' };
    const r = await run('macroforge_targets', {}, data);
    expect(r.targetsSet).toBe(false);
    expect(r.dailyTargets).toBeNull();
    expect(r.note).toContain('No macro targets are set');
  });
});

describe('macroforge_daily_intake', () => {
  it('multiplies per-unit macros by servings, including grams for per-100g foods', async () => {
    const r = await run('macroforge_daily_intake', {});
    // 150/200/55 daily total + oats 100 g (0.13/0.67/0.07 per gram) + 2 x chicken (31/0/3)
    expect(r.totals).toEqual({ protein: 225, carbs: 267, fat: 68, kcal: 2580 });
    expect(r.remaining).toEqual({ protein: -45, carbs: -17, fat: 2, kcal: -230 });
    expect(r.extras).toMatchObject({ fibreG: 35, addedSugarG: 41 });
    expect(r.water).toEqual({ ml: 1250, targetMl: 2000 });
    expect(r.entryCount).toBe(3);
  });

  it('scores the day with the app\'s own dayScore', async () => {
    // protein 225 >= 162, carbs |267-250| <= 50, fat |68-70| <= 14, kcal |2580-2350| <= 235
    expect((await run('macroforge_daily_intake', {})).adherenceScore).toBe(1);
    expect((await run('macroforge_daily_intake', { date: day(1) })).adherenceScore).toBe(0.25);
  });

  it('groups by the user\'s own meal slots, in their order, omitting empty ones', async () => {
    const r = await run('macroforge_daily_intake', {});
    expect(r.byMeal.map((m) => m.meal)).toEqual(['breakfast', 'lunch']);
    expect(r.byMeal[0].entries[0]).toMatchObject({ name: 'Oats', servings: 100, unit: 'g', protein: 13, carbs: 67, fat: 7 });
    expect(r.byMeal[1].totals).toEqual({ protein: 212, carbs: 200, fat: 61, kcal: 2197 });
  });

  it('returns a scoreless day rather than a fake zero when targets are unset', async () => {
    const data = makePayload(TODAY);
    data.settings.goals = { protein: '', carbs: '', fat: '' };
    const r = await run('macroforge_daily_intake', {}, data);
    expect(r.adherenceScore).toBeNull();
    expect(r.targets).toBeNull();
    expect(r.totals.protein).toBe(225); // the intake is still real
  });

  it('rejects a date that is not a date', async () => {
    const out = await callTool('macroforge_daily_intake', { date: 'yesterday' }, ctx(makePayload(TODAY)));
    expect(out.inputError).toContain('YYYY-MM-DD');
  });
});

describe('macroforge_weight_and_tdee', () => {
  it('returns the smoothed trend, not just the raw weigh-ins', async () => {
    const r = await run('macroforge_weight_and_tdee', {});
    expect(r.weighIns).toBe(20);
    expect(r.series[0]).toEqual({ date: day(19), weight: 201.9, trend: 201.9 }); // trend seeds on the first reading
    expect(r.series[19].date).toBe(TODAY);
    expect(r.change).toMatchObject({ fromDate: day(19), toDate: TODAY, rawDelta: -1.9 });
  });

  it('computes an adaptive TDEE once the engine has enough to work with', async () => {
    const r = await run('macroforge_weight_and_tdee', {});
    expect(r.adaptiveTdee.available).toBe(true);
    expect(r.adaptiveTdee).toMatchObject({ loggedDays: 20, weighIns: 20, spanDays: 19, windowDays: 28 });
    expect(Number.isFinite(r.adaptiveTdee.tdee)).toBe(true);
    expect(r.coachSuggestion).not.toBeNull();
    expect(r.coachSuggestion.note).toContain('not necessarily what the user\'s targets are set to');
  });

  it('emits NO tdee number at all when the engine says there is not enough data', async () => {
    const data = makePayload(TODAY);
    data.log = data.log.filter((e) => e.date >= day(3));
    data.weights = data.weights.filter((w) => w.date >= day(3));
    const r = await run('macroforge_weight_and_tdee', {}, data);
    expect(r.adaptiveTdee.available).toBe(false);
    expect(r.adaptiveTdee).not.toHaveProperty('tdee');
    expect(r.adaptiveTdee.loggedDays).toBe(4);
    expect(r.coachSuggestion).toBeNull();
  });
});

describe('macroforge_training_log', () => {
  it('reports Epley e1RM per set and volume per exercise', async () => {
    const r = await run('macroforge_training_log', {});
    expect(r.workoutsReturned).toBe(1);
    const bench = r.workouts[0].exercises[0];
    expect(bench.name).toBe('Bench Press');
    expect(bench.sets.map((s) => s.e1rm)).toEqual([234.3, 222]); // 185*(1+8/30), 185*(1+6/30)
    expect(bench.volume).toBe(2590); // 185*8 + 185*6
    expect(r.e1rmMethod).toContain('Epley');
  });

  it('keeps all-time bests outside the requested range', async () => {
    const r = await run('macroforge_training_log', {}); // default window is 30 days
    expect(r.workoutsInRange).toBe(1);
    expect(r.allTimeBestE1rm).toEqual([{ exercise: 'Bench Press', e1rm: 239.2, weight: 205, reps: 5, date: day(45) }]);
  });

  it('filters to one lift without dropping its history', async () => {
    const r = await run('macroforge_training_log', { exercise: 'bench press', from: day(60) });
    expect(r.workoutsReturned).toBe(2);
    expect(r.allTimeBestE1rm).toHaveLength(1);
  });

  it('refuses a backwards range instead of silently returning nothing', async () => {
    const out = await callTool('macroforge_training_log', { from: TODAY, to: day(5) }, ctx(makePayload(TODAY)));
    expect(out.inputError).toContain('is after');
  });
});

describe('macroforge_adherence', () => {
  it('scores every day in the range and reports both averages', async () => {
    const r = await run('macroforge_adherence', {});
    expect(r.summary.daysInRange).toBe(14);
    expect(r.summary.daysLogged).toBe(14);
    expect(r.summary.daysAllFourTargetsHit).toBe(1); // only today hits all four
    // 13 days at 0.25 plus one at 1.0, over 14 days
    expect(r.summary.averageScoreOverLoggedDays).toBe(0.3);
    expect(r.summary.averageScoreOverAllDays).toBe(0.3);
    expect(r.days).toHaveLength(14);
  });

  it('distinguishes an unlogged day from a badly-scoring one', async () => {
    const data = makePayload(TODAY);
    data.log = data.log.filter((e) => e.date !== day(5));
    const r = await run('macroforge_adherence', {}, data);
    const gap = r.days.find((d) => d.date === day(5));
    expect(gap).toMatchObject({ logged: false, entryCount: 0, score: null });
    expect(r.summary.daysLogged).toBe(13);
    expect(r.summary.averageScoreOverAllDays).toBeLessThan(r.summary.averageScoreOverLoggedDays);
  });

  it('reports the totals but no scores when there are no targets', async () => {
    const data = makePayload(TODAY);
    data.settings.goals = { protein: '', carbs: '', fat: '' };
    const r = await run('macroforge_adherence', {}, data);
    expect(r.targetsSet).toBe(false);
    expect(r.summary).toBeUndefined();
    expect(r.days.every((d) => d.score === null)).toBe(true);
    expect(r.days.at(-1).protein).toBe(225);
  });

  it('caps the range rather than assembling a 30-year answer', async () => {
    const out = await callTool('macroforge_adherence', { from: '1996-01-01', to: TODAY }, ctx(makePayload(TODAY)));
    expect(out.inputError).toContain('maximum is 366');
  });
});

describe('macroforge_meal_plan', () => {
  it('totals the plan per day and against targets', async () => {
    const r = await run('macroforge_meal_plan', {});
    expect(r.daysPlanned).toBe(2);
    expect(r.entryCount).toBe(2);
    expect(r.plannedTotals).toEqual({ protein: 168, carbs: 67, fat: 22, kcal: 1138 });
    const today = r.days.find((d) => d.date === TODAY);
    expect(today.totals).toEqual({ protein: 93, carbs: 0, fat: 9, kcal: 453 }); // 3 x chicken
    expect(today.vsTargets).toEqual({ protein: 87, carbs: 250, fat: 61, kcal: 1897 });
  });

  it('points at the grocery list when nothing is planned, because that is the input', async () => {
    const r = await run('macroforge_meal_plan', { from: addDays(TODAY, 30) });
    expect(r.daysPlanned).toBe(0);
    expect(r.note).toContain('macroforge_grocery_list');
  });
});

describe('macroforge_grocery_list', () => {
  it('returns the real list with its checked state and the pantry beside it', async () => {
    const r = await run('macroforge_grocery_list', {});
    expect(r.shoppingList).toMatchObject({ itemCount: 2, stillToBuy: 1 });
    expect(r.shoppingList.byCategory.map((c) => c.category)).toEqual(['Carbs', 'Protein']);
    expect(r.shoppingList.byCategory[1].items[0]).toMatchObject({ name: 'Chicken breast', qty: 900, unit: 'g', checked: false, protein: 279 });
    expect(r.pantry.itemCount).toBe(1);
  });

  it('explodes recipes when aggregating what the plan needs', async () => {
    const r = await run('macroforge_grocery_list', {});
    // 3 servings planned direct + 2 more inside the recipe portion planned for tomorrow
    expect(r.planRequires.items).toEqual([
      { name: 'Oats', category: 'Carbs', qty: 100, unit: 'g' },
      { name: 'Chicken breast', category: 'Protein', qty: 5, unit: 'serving' },
    ]);
    expect(r.planRequires.note).toContain('cross-check');
  });
});

describe('the two tools that score days must agree', () => {
  it('both call an unlogged day unscored, not a day that hit none of its targets', async () => {
    const gap = day(4);
    const data = makePayload(TODAY);
    data.log = data.log.filter((e) => e.date !== gap);

    const intake = await run('macroforge_daily_intake', { date: gap }, data);
    expect(intake.entryCount).toBe(0);
    expect(intake.adherenceScore).toBeNull(); // engine.ts:107 returns 0 here; 0 would read as "hit none of four"
    expect(intake.adherenceNote).toContain('Nothing is logged');

    const adherence = await run('macroforge_adherence', {}, data);
    expect(adherence.days.find((x) => x.date === gap).score).toBeNull();
  });
});

describe('numbers that make a claim about a range', () => {
  it('totals volume over every matching workout, not just the ones limit returned', async () => {
    const data = makePayload(TODAY);
    data.workouts = [0, 1, 2, 3, 4].map((i) => ({
      id: `v${i}`, date: day(i), title: `S${i}`,
      exercises: [{ id: `e${i}`, name: 'Squat', sets: [{ id: `s${i}`, weight: 100, reps: 10 }] }],
    }));
    const all = await run('macroforge_training_log', {}, data);
    expect(all).toMatchObject({ workoutsInRange: 5, workoutsReturned: 5, totalVolumeInRange: 5000 });

    const capped = await run('macroforge_training_log', { limit: 2 }, data);
    expect(capped.workoutsReturned).toBe(2);
    expect(capped.totalVolumeInRange).toBe(5000); // the range total is unchanged by a display limit
  });

  it('applies the exercise filter before the limit, so a lift filter returns that lift', async () => {
    const data = makePayload(TODAY);
    data.workouts = [0, 1, 2, 3].map((i) => ({
      id: `w${i}`, date: day(i), title: `S${i}`,
      exercises: [{ id: `e${i}`, name: i === 3 ? 'Bench Press' : 'Squat', sets: [{ id: `s${i}`, weight: 100, reps: 5 }] }],
    }));
    const r = await run('macroforge_training_log', { exercise: 'Bench Press', limit: 2 }, data);
    expect(r.workoutsReturned).toBe(1); // the bench session is 4th-newest; limiting first would have missed it
    expect(r.workouts[0].exercises[0].name).toBe('Bench Press');
  });
});

describe('settings the app would have defaulted', () => {
  it('will not invent a coach goal to produce a suggestion', async () => {
    /* The app's DEFAULT_SETTINGS coach is cut at 1 lb/week; guessing
       "maintain at 0" instead is ~500 kcal/day, presented as the app's own
       suggestion. Absent is the honest answer. */
    const data = makePayload(TODAY);
    delete data.settings.coach;
    const r = await run('macroforge_weight_and_tdee', {}, data);
    expect(r.adaptiveTdee.available).toBe(true);
    expect(r.coachSuggestion).toBeNull();
    expect(r.coachSuggestionUnavailable).toContain('does not guess one');
  });

  it('migrates legacy meal ids the way the app does on load', async () => {
    const data = makePayload(TODAY);
    data.settings.meals = [
      { id: 'm1', label: 'Breakfast', time: '08:00' },
      { id: 'm2', label: 'Lunch', time: '13:00' },
      { id: 'm3', label: 'Dinner', time: '19:00' },
    ];
    const r = await run('macroforge_targets', {}, data);
    expect(r.meals.map((m) => m.id)).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);
  });
});

describe('hostile or half-broken synced data', () => {
  it('does not let a food named __proto__ pollute Object.prototype', async () => {
    /* src/lib/grocery.ts aggregates into a bare {} keyed by food name. In a
       browser tab that resets on reload; this server stays up for a session. */
    const data = makePayload(TODAY);
    data.foods.push({ id: 'f-evil', name: '__proto__', category: 'Other', protein: 1, carbs: 1, fat: 1 });
    data.plan.push({ id: 'p-evil', date: TODAY, meal: 'dinner', refType: 'food', refId: 'f-evil', name: '__proto__', servings: 3, protein: 1, carbs: 1, fat: 1 });

    const r = await run('macroforge_grocery_list', {}, data);
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'qty')).toBe(false);
    expect({}.qty).toBeUndefined();
    expect(r.planRequires.items.some((i) => i.name === '__proto__')).toBe(false);
    expect(r.planRequires.withheld).toBe(2); // reported, not silently dropped
  });

  it('does not emit a junk row for a food named constructor', async () => {
    const data = makePayload(TODAY);
    data.foods.push({ id: 'f-c', name: 'constructor', category: 'Other', protein: 1, carbs: 1, fat: 1 });
    data.plan.push({ id: 'p-c', date: TODAY, meal: 'dinner', refType: 'food', refId: 'f-c', name: 'constructor', servings: 1, protein: 1, carbs: 1, fat: 1 });
    const r = await run('macroforge_grocery_list', {}, data);
    expect(r.planRequires.items.every((i) => i.name && i.qty != null)).toBe(true);
  });


  /* The snapshot is whatever some device pushed. None of this should take a
     tool down — a crash here is a tool the assistant simply cannot use. */
  it('survives nulls and non-objects scattered through every store', async () => {
    const data = makePayload(TODAY);
    for (const key of ['log', 'weights', 'workouts', 'plan', 'groceries', 'pantry', 'foods', 'recipes', 'water', 'routines']) {
      data[key] = [null, 'a string', 42, ...data[key], undefined];
    }
    data.workouts[3].exercises = [null, ...data.workouts[3].exercises];
    data.workouts[3].exercises[1].sets = [null, ...data.workouts[3].exercises[1].sets];
    for (const name of ['macroforge_status', 'macroforge_targets', 'macroforge_daily_intake', 'macroforge_weight_and_tdee', 'macroforge_training_log', 'macroforge_adherence', 'macroforge_meal_plan', 'macroforge_grocery_list']) {
      const r = await run(name, {}, data);
      expect(r.hasData).toBe(true);
    }
    // and the real records are still counted correctly alongside the junk
    expect((await run('macroforge_status', {}, data)).records.log).toBe(22);
    expect((await run('macroforge_daily_intake', {}, data)).totals.protein).toBe(225);
  });

  it('survives settings being missing, null, or the wrong type', async () => {
    for (const settings of [undefined, null, 'nope', [], {}]) {
      const data = { ...makePayload(TODAY), settings };
      const r = await run('macroforge_targets', {}, data);
      expect(r.targetsSet).toBe(false);
      expect(r.dailyTargets).toBeNull();
      expect(r.mealsPerDay).toBe(4); // falls back to the app's DEFAULT_MEALS
    }
  });

  it('survives stores that are not arrays at all', async () => {
    const data = { settings: makePayload(TODAY).settings, log: 'oops', weights: { a: 1 }, workouts: null };
    expect((await run('macroforge_status', {}, data)).records.log).toBe(0);
    expect((await run('macroforge_daily_intake', {}, data)).totals).toEqual({ protein: 0, carbs: 0, fat: 0, kcal: 0 });
    expect((await run('macroforge_weight_and_tdee', {}, data)).adaptiveTdee.available).toBe(false);
  });
});

describe('dispatch', () => {
  it('reports an unknown tool as unknown rather than throwing', async () => {
    expect(await callTool('macroforge_log_meal', {}, ctx(makePayload(TODAY)))).toEqual({ unknown: true });
  });

  it('every tool answers safely against an empty sync code', async () => {
    for (const name of ['macroforge_targets', 'macroforge_daily_intake', 'macroforge_weight_and_tdee', 'macroforge_training_log', 'macroforge_adherence', 'macroforge_meal_plan', 'macroforge_grocery_list']) {
      const r = await run(name, {}, null);
      expect(r.hasData).toBe(false);
      expect(r.note).toContain('Settings → Device sync');
    }
  });
});

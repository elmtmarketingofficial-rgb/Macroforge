/* A synced payload with the same shape the app pushes (App.jsx:2857 —
   settings plus the ten SYNC_STORES). Dates are generated relative to a given
   `today` because the engines that matter here — computeTDEE's 28-day window,
   the range defaults — are all relative to today, and a fixture with hard-coded
   dates would quietly stop exercising them. */
import { engine } from '../lib/app.js';

const { addDays } = engine;

export const CODE = 'ABCD-EFGH-JKMN-PQRS';

export function makePayload(today) {
  const day = (n) => addDays(today, -n);

  /* 20 consecutive days of food and weigh-ins: past computeTDEE's floor of 14
     logged days and a 14-day weigh-in span, so the "available" branch is real. */
  const history = Array.from({ length: 20 }, (_, i) => i);
  const log = history.map((i) => ({
    id: `h${i}`, date: day(i), meal: 'lunch', refType: 'custom', refId: null,
    name: 'Daily total', category: 'Other', servings: 1, unitLabel: 'portion',
    protein: 150, carbs: 200, fat: 55, fiber: 25, sugar: 40,
  }));
  const weights = history.map((i) => ({ id: `w${i}`, date: day(i), weight: 200 + i * 0.1 }));

  /* Today gets two more entries so the by-meal grouping and per-100g maths are
     exercised: oats logged in grams (macros per gram), chicken per serving. */
  log.unshift(
    { id: 'oats', date: today, meal: 'breakfast', refType: 'food', refId: 'f-oats', name: 'Oats', category: 'Carbs', servings: 100, unitLabel: 'g', protein: 0.13, carbs: 0.67, fat: 0.07, fiber: 0.1, sugar: 0.01 },
    { id: 'chk', date: today, meal: 'lunch', refType: 'food', refId: 'f-chicken', name: 'Chicken breast', category: 'Protein', servings: 2, unitLabel: null, protein: 31, carbs: 0, fat: 3 },
  );

  return {
    settings: {
      unit: 'lb', days: 7,
      goals: { protein: '180', carbs: '250', fat: '70' },
      goalMode: 'coached',
      coach: { goalType: 'cut', rate: 1 },
      profile: null,
      meals: [
        { id: 'breakfast', label: 'Breakfast', time: '08:00', kind: 'breakfast' },
        { id: 'lunch', label: 'Lunch', time: '13:00', kind: 'lunch' },
        { id: 'dinner', label: 'Dinner', time: '19:00', kind: 'dinner' },
      ],
      remind: { enabled: false, nudge: true },
      waterMl: 2000, fiberG: 30, sugarMaxG: 50,
    },
    foods: [
      { id: 'f-oats', name: 'Oats', category: 'Carbs', unit: 'g100', protein: 13, carbs: 67, fat: 7 },
      { id: 'f-chicken', name: 'Chicken breast', category: 'Protein', protein: 31, carbs: 0, fat: 3 },
    ],
    recipes: [{ id: 'r1', name: 'Chicken and oats', portions: 1, items: [{ foodId: 'f-chicken', servings: 2 }, { foodId: 'f-oats', servings: 100 }] }],
    log,
    plan: [
      { id: 'p1', date: today, meal: 'dinner', refType: 'food', refId: 'f-chicken', name: 'Chicken breast', servings: 3, unitLabel: null, protein: 31, carbs: 0, fat: 3 },
      { id: 'p2', date: addDays(today, 1), meal: 'lunch', refType: 'recipe', refId: 'r1', name: 'Chicken and oats', servings: 1, protein: 75, carbs: 67, fat: 13 },
    ],
    groceries: [
      { id: 'g1', name: 'Chicken breast', category: 'Protein', qty: 900, unitLabel: 'g', protein: 0.31, carbs: 0, fat: 0.03, checked: false, source: 'manual' },
      { id: 'g2', name: 'Oats', category: 'Carbs', qty: 500, unitLabel: 'g', protein: 0.13, carbs: 0.67, fat: 0.07, checked: true, source: 'manual' },
    ],
    pantry: [{ id: 'pa1', name: 'Olive oil', category: 'Fats', qty: 250, unitLabel: 'g', protein: 0, carbs: 0, fat: 1, checked: false, source: 'manual' }],
    water: [{ id: 'wa1', date: today, ml: 500 }, { id: 'wa2', date: today, ml: 750 }],
    workouts: [
      {
        id: 'wo1', date: today, title: 'Push A', routineId: null,
        exercises: [{
          id: 'e1', name: 'Bench Press', rest: 90,
          sets: [
            { id: 's1', weight: '185', reps: '8', done: true },
            { id: 's2', weight: '185', reps: '6', done: true },
          ],
        }],
      },
      {
        id: 'wo2', date: day(45), title: 'Old push', routineId: null,
        exercises: [{ id: 'e2', name: 'Bench Press', rest: 90, sets: [{ id: 's3', weight: '205', reps: '5', done: true }] }],
      },
    ],
    routines: [{ id: 'ro1', name: 'Push A', exercises: [{ name: 'Bench Press', sets: 3, rest: 90 }] }],
    weights,
  };
}

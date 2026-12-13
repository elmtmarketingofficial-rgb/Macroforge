/* Meal-schedule reminder math — pure and clock-injected so it's testable.
   The UI layer decides how to display; the push backend mirrors the same window logic. */
import { localDate } from './engine';
/* The default slots, kindForTime, minutesOf and migrateMeals live in
   meals.js, plain JavaScript, so the hosted assistant connector on Vercel
   runs the very same functions; this file re-exports them unchanged. */
import { DEFAULT_MEALS, EMOJI_BY_KIND, minutesOf, kindForTime, migrateMeals, slotsOf as slotsOfJs } from './meals.js';
export { DEFAULT_MEALS, EMOJI_BY_KIND, minutesOf, kindForTime, migrateMeals };

/* A meal is a slot in the user's day: where food gets filed AND when to remind.
   `id` is stable so renaming or reordering never orphans logged entries.
   `kind` drives recipe matching. A blank `time` means "slot, but no reminder". */
export type MealTime = { id: string; label: string; time: string; kind?: string; emoji?: string };

/** Append a meal without disturbing the ones already there. */
export function addMeal(meals: MealTime[], idFn: () => string): MealTime[] {
  if (meals.length >= 8) return meals;
  const times = meals.map((m) => minutesOf(m.time)).filter((t) => t >= 0);
  const latest = times.length ? Math.max(...times) : 12 * 60;
  const t = Math.min(22 * 60, latest + 150);
  const time = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  const kind = kindForTime(time);
  return [...meals, { id: idFn(), label: `Meal ${meals.length + 1}`, time, kind, emoji: EMOJI_BY_KIND[kind] || '🍽️' }];
}

export const fireKey = (mealId: string, kind: 'meal' | 'nudge' | 'shop', now: Date): string =>
  `${localDate(now)}|${mealId}|${kind}`;

/* Weekly shopping run: a day-of-week + time instead of a daily time.
   The web can't geofence, so this is the "you planned to shop today" nudge. */
export type ShoppingPlan = { enabled?: boolean; day: number; time: string }; // day: 0=Sun … 6=Sat (JS getDay)

export const DEFAULT_SHOPPING: ShoppingPlan = { enabled: false, day: 6, time: '10:00' };

/** True when the weekly shopping reminder should fire right now. */
export function dueShoppingReminder({ shopping, now, fired, windowMin = 15 }: {
  shopping: ShoppingPlan | null | undefined; now: Date; fired: Set<string>; windowMin?: number;
}): boolean {
  if (!shopping || !shopping.enabled) return false;
  if (now.getDay() !== Number(shopping.day)) return false;
  const t = minutesOf(shopping.time);
  if (t < 0) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  if (cur < t || cur >= t + windowMin) return false;
  return !fired.has(fireKey('shopping', 'shop', now));
}

/** Meal reminders due right now: within [time, time+windowMin) and not already fired today. */
export function dueMealReminders({ meals, now, fired, windowMin = 10 }: {
  meals: MealTime[]; now: Date; fired: Set<string>; windowMin?: number;
}): MealTime[] {
  const cur = now.getHours() * 60 + now.getMinutes();
  return meals.filter((m) => {
    const t = minutesOf(m.time);
    if (t < 0) return false;
    if (cur < t || cur >= t + windowMin) return false;
    return !fired.has(fireKey(m.id, 'meal', now));
  });
}

/** Nudges: `nudgeAfterMin` past a meal time with nothing logged for that slot yet. */
export function dueNudges({ meals, now, fired, hasLogged, nudgeAfterMin = 90, windowMin = 15 }: {
  meals: MealTime[]; now: Date; fired: Set<string>;
  hasLogged: (meal: MealTime) => boolean; nudgeAfterMin?: number; windowMin?: number;
}): MealTime[] {
  const cur = now.getHours() * 60 + now.getMinutes();
  return meals.filter((m) => {
    const t = minutesOf(m.time);
    if (t < 0) return false;
    const start = t + nudgeAfterMin;
    if (cur < start || cur >= start + windowMin) return false;
    if (fired.has(fireKey(m.id, 'nudge', now))) return false;
    return !hasLogged(m);
  });
}

/** Planner slots derived from the user's own meals (meals.js; the same function). */
export const slotsOf: (meals: MealTime[]) => { id: string; kind: string }[] = slotsOfJs;

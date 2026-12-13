/* The member's meal slots: the defaults, which kind of meal an hour is, and
   bringing a stored schedule up to the current shape.

   Plain JavaScript on purpose, and the ONLY copy: reminders.ts re-exports all
   of it, so the app, the stdio assistant server (mcp/) and the hosted
   assistant connector (api/_connector.js) order and name a member's meals the
   same way. A serverless function on Vercel cannot import a .ts file at
   runtime, which is why this lives here rather than in reminders.ts. */

/** @typedef {{ id: string, label: string, time: string, kind?: string, emoji?: string }} MealSlot */

/** @type {MealSlot[]} */
export const DEFAULT_MEALS = [
  { id: 'breakfast', label: 'Breakfast', time: '08:00', kind: 'breakfast', emoji: '☀️' },
  { id: 'lunch', label: 'Lunch', time: '12:30', kind: 'lunch', emoji: '🌤️' },
  { id: 'dinner', label: 'Dinner', time: '18:30', kind: 'dinner', emoji: '🌙' },
  { id: 'snack', label: 'Snacks', time: '', kind: 'snack', emoji: '🍎' },
];

/** @type {Record<string, string>} */
export const EMOJI_BY_KIND = {
  breakfast: '☀️', lunch: '🌤️', dinner: '🌙', snack: '🍎',
};

/** Minutes after midnight for "HH:MM", or -1. @param {string} hhmm @returns {number} */
export const minutesOf = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return -1;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return -1;
  return h * 60 + mi;
};

/** Which sort of food belongs at this hour — used when a custom meal is added
 *  so recipe tags still mean something. @param {string} time @returns {string} */
export function kindForTime(time) {
  const m = minutesOf(time);
  if (m < 0) return 'snack';
  if (m < 10 * 60 + 30) return 'breakfast';
  if (m < 15 * 60) return 'lunch';
  if (m < 21 * 60) return 'dinner';
  return 'snack';
}

/** Bring a stored schedule up to the current shape. Early builds keyed meals
 *  m1/m2/m3 while the log filed entries under breakfast/lunch/dinner/snack —
 *  remap onto the canonical ids so nobody's history goes unfiled, keeping the
 *  labels and times they chose. @param {any} meals @returns {MealSlot[]} */
export function migrateMeals(meals) {
  if (!Array.isArray(meals) || !meals.length) return DEFAULT_MEALS.map((m) => ({ ...m }));
  // icon follows what the meal IS, not where it sits in the list
  /** @param {any} m */
  const withKind = (m) => {
    const kind = m.kind || kindForTime(m.time);
    return { ...m, kind, emoji: m.emoji || EMOJI_BY_KIND[kind] || '🍽️' };
  };
  const isLegacy = meals.every((m) => /^m\d+$/.test(String(m && m.id)));
  if (!isLegacy) return meals.map(withKind);
  const canonical = ['breakfast', 'lunch', 'dinner'];
  const out = meals.map((m, i) => ({ ...withKind(m), id: canonical[i] || `meal${i + 1}` }));
  if (!out.some((m) => m.id === 'snack')) out.push({ ...DEFAULT_MEALS[3] });
  return out;
}

/** Planner slots from the member's own meals: each slot's id and the kind of
 *  meal it is (the defaults when none are set).
 *  @param {MealSlot[]} meals @returns {{ id: string, kind: string }[]} */
export const slotsOf = (meals) =>
  (meals && meals.length ? meals : DEFAULT_MEALS).map((m) => ({ id: m.id, kind: m.kind || kindForTime(m.time) }));

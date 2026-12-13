/* The smallest pieces of MacroForge's maths: number parsing, rounding, the
   Epley one-rep max and timezone-safe local dates.

   Plain JavaScript on purpose, and the ONLY copy: engine.ts re-exports every
   one of these, so the app, the stdio assistant server (mcp/) and the hosted
   assistant connector (api/_connector.js) all run the same functions. A
   serverless function on Vercel cannot import a .ts file at runtime, which is
   why these live here rather than in engine.ts. */

/** @param {any} v @returns {number} */
export const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
/** @param {number} n @returns {number} */
export const round = (n) => Math.round(n * 10) / 10;
/** Epley estimated one-rep max. @param {any} w @param {any} r @returns {number} */
export const e1rm = (w, r) => { const W = num(w), R = num(r); return W > 0 && R >= 1 ? W * (1 + R / 30) : 0; };

/* ---- timezone-safe local dates (never UTC parsing) ---- */
/** @param {Date} dt @returns {string} */
export const localDate = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
/** @returns {string} */
export const todayISO = () => localDate(new Date());
/** @param {string} iso @returns {Date} */
export const parseISO = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
/** @param {string} iso @param {number} n @returns {string} */
export const addDays = (iso, n) => { const dt = parseISO(iso); dt.setDate(dt.getDate() + n); return localDate(dt); };
/** @param {string} a @param {string} b @returns {number} */
export const daysBetween = (a, b) => Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 864e5);

/** Calories from grams of protein, carbs and fat (4, 4, 9 kcal a gram). */
export const calsFrom = (p, c, f) => num(p) * 4 + num(c) * 4 + num(f) * 9;

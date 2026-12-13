/* The week planner the server runs for AI assistants is src/lib/compiled/,
   compiled from src/lib/week*.ts by scripts/compile-week.mjs (a Vercel function
   cannot load TypeScript). These tests keep it the same planner: the files must
   be exactly what the script writes now, and the two must build identical
   weeks, swaps, lists and saved rows across a spread of answers. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-ignore — plain JS module
import { compile, drift, isCurrent, SOURCES, outPath, sourcePath } from '../scripts/compile-week.mjs';
import * as tsWeek from '../src/lib/week';
// @ts-ignore — the compiled copy
import * as jsWeek from '../src/lib/compiled/week.js';

const SLOTS = [{ id: 'breakfast', kind: 'breakfast' }, { id: 'lunch', kind: 'lunch' }, { id: 'dinner', kind: 'dinner' }, { id: 'snack', kind: 'snack' }];
const same = (a: any, b: any) => expect(JSON.parse(JSON.stringify(a))).toEqual(JSON.parse(JSON.stringify(b)));

const CASES: any[] = [
  { goals: { protein: 150, carbs: 200, fat: 60 } },
  { goals: { protein: 125, carbs: 225, fat: 67 }, budget: 75 },
  { goals: { protein: 190, carbs: 260, fat: 80 }, budget: 150, priorities: ['protein', 'quick'] },
  { goals: { protein: 110, carbs: 180, fat: 55 }, priorities: ['plant'], never: ['dairy', 'egg'] },
  { goals: { protein: 160, carbs: 150, fat: 70 }, priorities: ['budget', 'comfort'], kitchen: ['stovetop', 'microwave'], basics: true },
  { goals: { protein: 140, carbs: 210, fat: 65 }, never: ['beef', 'Salmon'], pantry: [{ name: 'Oats (dry)', qty: 400 }, { name: 'Eggs', qty: 6 }], lastWeek: ['berry-yogurt-bowl'] },
  { goals: { protein: 0, carbs: 0, fat: 0 } },
];

describe('the compiled week planner', () => {
  it('is exactly what scripts/compile-week.mjs writes from the TypeScript now', () => {
    expect(drift()).toEqual([]);
    for (const name of SOURCES) expect(isCurrent(name, readFileSync(outPath(name), 'utf8'))).toBe(true);
  });

  it('a Windows checkout’s line endings are not a difference; a real edit is', () => {
    const text = compile('aisles');
    expect(isCurrent('aisles', text.split('\n').join('\r\n'))).toBe(true);
    expect(isCurrent('aisles', `${text}// edited\n`)).toBe(false);
  });

  it('control: a change to the TypeScript shows up as a difference', () => {
    const src = readFileSync(sourcePath('aisles'), 'utf8');
    const onDisk = readFileSync(outPath('aisles'), 'utf8').replace(/\r\n/g, '\n');
    expect(compile('aisles', src)).toBe(onDisk);
    expect(compile('aisles', `${src}\nexport const CONTROL = 1;\n`)).not.toBe(onDisk);
  });

  it('refuses an import it has no mapping for, rather than leaving it out', () => {
    expect(() => compile('aisles', "import { x } from './somewhere-new';\nexport const y = x;\n")).toThrow(/no mapping/);
  });

  it('exports the same names with the same data', () => {
    expect(Object.keys(jsWeek).sort()).toEqual(Object.keys(tsWeek).sort());
    for (const k of ['PRIORITIES', 'APPLIANCES', 'NEVER_GROUPS', 'DEFAULT_KITCHEN', 'AISLES', 'SCALES', 'NEAR', 'FALLBACK_GOALS', 'WEEK_FOODS', 'WEEK_RECIPES']) same((jsWeek as any)[k], (tsWeek as any)[k]);
  });

  it('builds the same weeks, swaps, lists and saved rows', () => {
    for (const c of CASES) {
      const inputs = { slots: SLOTS, startDate: '2026-12-14', days: 7, ...c };
      const a = tsWeek.buildWeek(inputs as any);
      const b = jsWeek.buildWeek(inputs);
      same(b, a);
      expect(jsWeek.budgetLine(b.budget)).toBe(tsWeek.budgetLine(a.budget));
      for (const i of [0, 5, 13, 27]) same(jsWeek.swapMeal(b, i, []), tsWeek.swapMeal(a, i, []));
      let n = 0; const id = () => `id${n++}`;
      const ma = tsWeek.materialize(a, { foods: [], recipes: [], idFn: id }); n = 0;
      const mb = jsWeek.materialize(b, { foods: [], recipes: [], idFn: id }); n = 0;
      same({ ...mb, recipeIdFor: [...mb.recipeIdFor] }, { ...ma, recipeIdFor: [...ma.recipeIdFor] });
      same(jsWeek.toPlanEntries(b, mb.recipeIdFor), tsWeek.toPlanEntries(a, ma.recipeIdFor));
      same(jsWeek.toGroceryRows(b, () => 'g'), tsWeek.toGroceryRows(a, () => 'g'));
    }
  });

  it('control: different answers give a different week, so "the same" above can fail', () => {
    const base = { slots: SLOTS, startDate: '2026-12-14', days: 7 };
    const a = jsWeek.buildWeek({ ...base, ...CASES[0] });
    const b = jsWeek.buildWeek({ ...base, ...CASES[3] });
    expect(JSON.stringify(a.meals)).not.toBe(JSON.stringify(b.meals));
  });
});

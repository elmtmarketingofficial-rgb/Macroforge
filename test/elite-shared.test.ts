/* The rules shared by the app and the server (src/lib/elite.js), and the
   nutrition maths it repeats from engine.ts pinned to engine.ts's own output. */
import { describe, it, expect } from 'vitest';
import * as E from '../src/lib/engine';
import { CATEGORY_WEIGHT } from '../src/lib/pyramid';
// @ts-ignore — plain JS module
import * as L from '../src/lib/elite.js';

const log = [
  { date: '2026-12-01', servings: 1, protein: 31, carbs: 0, fat: 3.6 },
  { date: '2026-12-01', servings: '2', protein: 6, carbs: 0.6, fat: 5 },
  { date: '2026-12-02', servings: 150, protein: 0.027, carbs: 0.28, fat: 0.003 },
  { date: '2026-12-02', servings: 'x', protein: 10, carbs: 10, fat: 10 },
];
const weights = [
  { date: '2026-11-03', weight: 191.4 }, { date: '2026-11-01', weight: '192' }, { date: '2026-11-10', weight: 0 },
  { date: '2026-11-17', weight: 189.9 }, { date: '2026-12-01', weight: 188.2 },
];

describe('maths pinned to engine.ts', () => {
  it('num, calsFrom, entryMacros', () => {
    for (const v of [0, '12.5', 'abc', null, undefined, '7g', -3]) expect(L.num(v)).toBe(E.num(v));
    expect(L.calsFrom(30, '40', 10)).toBe(E.calsFrom(30, '40', 10));
    expect(L.entryMacros(log)).toEqual(E.entryMacros(log as any));
  });
  it('weightTrend', () => {
    expect(L.weightTrend(weights)).toEqual(E.weightTrend(weights as any));
  });
  it('dayScore', () => {
    const goals = { protein: '150', carbs: '200', fat: '60' };
    for (const t of [{ protein: 0, carbs: 0, fat: 0 }, { protein: 150, carbs: 200, fat: 60 }, { protein: 100, carbs: 260, fat: 70 }, { protein: 140, carbs: 190, fat: 50 }]) {
      expect(L.dayScore(t, goals)).toBe(E.dayScore(t, goals));
    }
    expect(L.dayScore({ protein: 1, carbs: 1, fat: 1 }, { protein: '', carbs: '', fat: '' })).toBe(E.dayScore({ protein: 1, carbs: 1, fat: 1 }, { protein: '', carbs: '', fat: '' }));
  });
  it('the grocery categories are exactly the pyramid’s categories', () => {
    expect([...L.GROCERY_CATEGORIES].sort()).toEqual(Object.keys(CATEGORY_WEIGHT).sort());
  });

  /* An assistant's adaptive TDEE is computed on the server (agent.summary),
     so it must be the number the member's own Weight screen shows. */
  describe('computeTdee', () => {
    const TODAY = '2026-12-07';
    const day = (n: number) => E.addDays(TODAY, -n);
    const tdeeLog = (days: number[], extra: any[] = []) => [
      ...days.flatMap((n) => [
        { date: day(n), servings: 2, protein: 26, carbs: 0, fat: 10 },
        { date: day(n), servings: '1.5', protein: 4, carbs: 45, fat: 0.5 },
      ]),
      ...extra,
    ];
    const tdeeWeights = (spanDays: number[], unit = 'lb') => spanDays.map((n, i) => ({ date: day(n), weight: (unit === 'kg' ? 86 : 190) - i * 0.4 }));
    const twentyDays = Array.from({ length: 28 }, (_, i) => i).filter((i) => i % 7 !== 3 && i % 7 !== 5);
    const both = (args: any) => [L.computeTdee({ ...args, today: TODAY }), E.computeTDEE({ ...args, today: TODAY })];

    it('ok: the same tdee, intake, delta and span as engine.ts', () => {
      const [mine, app] = both({ log: tdeeLog(twentyDays), weights: tdeeWeights([0, 5, 10, 15, 20, 26]), unit: 'lb' });
      expect(app.ok).toBe(true); // control: this case reaches the arithmetic, not the early return
      expect(mine).toEqual(app);
    });
    it('kg, entries outside the window, malformed servings and a zero weigh-in', () => {
      const extra = [{ date: day(40), servings: 3, protein: 50, carbs: 50, fat: 50 }, { date: day(1), servings: 'x', protein: 9, carbs: 9, fat: 9 }, { date: E.addDays(TODAY, 2), servings: 1, protein: 99, carbs: 0, fat: 0 }];
      const weights = [...tdeeWeights([0, 7, 14, 21, 27], 'kg'), { date: day(3), weight: 0 }, { date: day(45), weight: '88' }];
      const [mine, app] = both({ log: tdeeLog(twentyDays, extra), weights, unit: 'kg' });
      expect(app.ok).toBe(true);
      expect(mine).toEqual(app);
    });
    it('not ok: under 14 logged days, and a weigh-in span under 14 days', () => {
      const short = both({ log: tdeeLog([0, 1, 2, 4, 6, 7, 8, 9, 10, 11, 13, 14, 15]), weights: tdeeWeights([0, 20]), unit: 'lb' });
      expect(short[1].ok).toBe(false);
      expect(short[0]).toEqual(short[1]);
      const narrow = both({ log: tdeeLog(twentyDays), weights: tdeeWeights([0, 6, 13]), unit: 'lb' });
      expect(narrow[1]).toMatchObject({ ok: false, weighIns: 3 });
      expect(narrow[0]).toEqual(narrow[1]);
    });
    it('control: the comparison is sensitive — the unit alone moves the number', () => {
      const args = { log: tdeeLog(twentyDays), weights: tdeeWeights([0, 5, 10, 15, 20, 26]) };
      const lb = L.computeTdee({ ...args, unit: 'lb', today: TODAY });
      const kg = L.computeTdee({ ...args, unit: 'kg', today: TODAY });
      expect(lb.ok && kg.ok).toBe(true);
      expect(lb.tdee).not.toBe(kg.tdee);
    });
    it('summarizeMember carries it for an assistant only, and only when food and weight are both shared', () => {
      const blob = { settings: { unit: 'lb' }, log: tdeeLog(twentyDays), weights: tdeeWeights([0, 5, 10, 15, 20, 26]) };
      const want = E.computeTDEE({ log: blob.log as any, weights: blob.weights as any, unit: 'lb', today: TODAY });
      const s = L.summarizeMember(blob, { scopes: ['see_food', 'see_weight'], trainerId: 'ag_x', today: TODAY, days: 30, tdee: true });
      expect(s.weight.tdee).toEqual(want);
      expect(L.summarizeMember(blob, { scopes: ['see_weight'], trainerId: 'ag_x', today: TODAY, days: 30, tdee: true }).weight.tdee).toBeUndefined();
      // a trainer's summary (trainer.client) is what it was in round 1
      expect(L.summarizeMember(blob, { scopes: ['see_food', 'see_weight'], trainerId: 't1', today: TODAY }).weight.tdee).toBeUndefined();
    });
  });
});

describe('codes', () => {
  it('normalise by hand-typing mistakes and refuse anything else', () => {
    expect(L.normTrainerCode('tr 7k4p 9qx2')).toBe('TR-7K4P-9QX2');
    expect(L.normTrainerCode('7K4P9QX2')).toBe('TR-7K4P-9QX2');
    expect(L.normTrainerCode('TR-7K4P-9QX')).toBeNull();
    expect(L.normEliteCode('el-abcd-efgh-jkmn')).toBe('EL-ABCD-EFGH-JKMN');
    expect(L.normEliteCode('EL-ABCO-EFGH-JKMN')).toBe('EL-ABC0-EFGH-JKMN');
    expect(L.normTrainerKey('TK-AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG')).toBe('TK-AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG');
    expect(L.normTrainerKey('TK-AAAA')).toBeNull();
  });
  it('a code typed without its prefix may itself start with the prefix letters', () => {
    expect(L.normTrainerCode('TRAB9QX2')).toBe('TR-TRAB-9QX2'); // 8 characters: no prefix to strip
    expect(L.normTrainerCode('TR-TRAB-9QX2')).toBe('TR-TRAB-9QX2');
    expect(L.normTrainerCode('TR7K4P9QX2')).toBe('TR-7K4P-9QX2'); // control: 10 characters, the prefix is there
    expect(L.normTrainerKey('TKAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG')).toBe('TK-TKAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG');
  });
  it('formatCode uses the unambiguous alphabet', () => {
    const c = L.formatCode(Uint8Array.from({ length: 28 }, (_, i) => i * 9), 'TK', [4, 4, 4, 4, 4, 4, 4]);
    expect(c).toMatch(/^TK(-[A-Z0-9]{4}){7}$/);
    expect(c.slice(3)).not.toMatch(/[ILOU]/);
  });
});

describe('what a trainer may send', () => {
  it('workouts: needs a date and a named exercise; numbers are clamped', () => {
    expect(L.sanitizeWorkout({ date: 'yesterday', exercises: [{ name: 'Row' }] })).toBeNull();
    expect(L.sanitizeWorkout({ date: '2026-12-07', exercises: [{ name: '  ' }] })).toBeNull();
    const w = L.sanitizeWorkout({ date: '2026-12-07', title: `Push${String.fromCharCode(0x202e)}`, exercises: [{ name: 'Bench', sets: [{ weight: 99999, reps: '8' }, { weight: 'x', reps: 'y' }, { weight: 135, reps: 5.6 }] }] });
    expect(w.title).toBe('Push');
    expect(w.exercises[0].sets).toEqual([{ weight: '2000', reps: '8' }, { weight: '135', reps: '6' }]);
  });
  it('shopping: unknown category becomes Other, macros clamped', () => {
    expect(L.sanitizeGroceryItem({ name: 'Oats', category: 'Cereal', protein: -5, carbs: 5000 })).toEqual({ name: 'Oats', category: 'Other', qty: 1, protein: 0, carbs: 1000, fat: 0 });
    expect(L.sanitizeGroceryItem({ name: '' })).toBeNull();
  });
  it('assignments by kind', () => {
    expect(L.sanitizeAssignment('targets', { protein: 0, carbs: 0, fat: 0 })).toBeNull();
    expect(L.sanitizeAssignment('targets', { protein: '180.4', carbs: 210, fat: 70, note: 'cut phase' })).toEqual({ protein: 180, carbs: 210, fat: 70, note: 'cut phase' });
    expect(L.sanitizeAssignment('goal', { text: 'Squat 225', due: '2027-02-30x' })).toEqual({ text: 'Squat 225' });
    expect(L.sanitizeAssignment('note', { text: '' })).toBeNull();
    expect(L.sanitizeAssignment('other', { text: 'x' })).toBeNull();
  });
  it('text: every invisible character goes, every visible one stays', () => {
    const tags = String.fromCodePoint(0xe0001, 0xe0049, 0xe0067, 0xe007f); // the tag block can spell hidden words
    const invisible = String.fromCharCode(0x200b, 0x200d, 0x2060, 0x2064, 0x00ad, 0xfe0f, 0x202e, 0x2066, 0xfeff, 0x061c, 0x180e, 0x0007, 0x0085);
    expect(L.cleanText(`Dana${tags}${invisible} R.`, 40)).toBe('Dana R.');
    // control: accents, other scripts and emoji are kept
    expect(L.cleanText('Zoë Müller 李 💪', 40)).toBe('Zoë Müller 李 💪');
  });
  it('dates must exist on the calendar', () => {
    expect(L.isIsoDate('2026-02-31')).toBe(false);
    expect(L.isIsoDate('2026-13-01')).toBe(false);
    expect(L.isIsoDate('2028-02-29')).toBe(true); // leap year
    expect(L.isIsoDate('2026-12-07')).toBe(true);
  });
  it('scopes: known ids only, canonical order', () => {
    expect(L.cleanScopes(['set_targets', 'see_food', 'see_food', 'admin'])).toEqual(['see_food', 'set_targets']);
    expect(L.cleanScopes('see_food')).toEqual([]);
  });
});

describe('resolveTargets: whose targets the Coach uses', () => {
  const settings = { goals: { protein: '150', carbs: '200', fat: '60' }, goalsAt: '2026-12-01T00:00:00.000Z' };
  const t1 = { id: 'a1', kind: 'targets', data: { protein: 180, carbs: 220, fat: 70 }, by: { trainerId: 't1', name: 'Dana' }, at: '2026-12-05T00:00:00.000Z' };
  const t0 = { id: 'a0', kind: 'targets', data: { protein: 170, carbs: 200, fat: 65 }, by: { trainerId: 't1', name: 'Dana' }, at: '2026-11-20T00:00:00.000Z' };
  it('non-Elite: always the member’s own, even with trainer targets present', () => {
    const r = L.resolveTargets({ settings, assignments: [t1], eliteActive: false, linkedTrainerIds: ['t1'] });
    expect(r.source).toBe('member');
    expect(r.goals).toBe(settings.goals);
  });
  it('Elite with a linked trainer: the trainer’s newer targets win, labelled', () => {
    const r = L.resolveTargets({ settings, assignments: [t0, t1], eliteActive: true, linkedTrainerIds: ['t1'] });
    expect(r.source).toBe('trainer');
    expect(r.goals).toEqual({ protein: '180', carbs: '220', fat: '70' });
    expect(r.trainer.by.name).toBe('Dana');
  });
  it('the member’s own later edit wins over older trainer targets (newest wins)', () => {
    const r = L.resolveTargets({ settings: { ...settings, goalsAt: '2026-12-06T00:00:00.000Z' }, assignments: [t1], eliteActive: true, linkedTrainerIds: ['t1'] });
    expect(r.source).toBe('member');
    expect(r.trainer.id).toBe('a1');
  });
  it('a member who never edited (no goalsAt) follows the trainer', () => {
    expect(L.resolveTargets({ settings: { goals: settings.goals }, assignments: [t1], eliteActive: true, linkedTrainerIds: ['t1'] }).source).toBe('trainer');
  });
  it('targets from a trainer who is no longer linked are ignored', () => {
    expect(L.resolveTargets({ settings, assignments: [t1], eliteActive: true, linkedTrainerIds: ['t2'] }).source).toBe('member');
    expect(L.resolveTargets({ settings, assignments: [t1], eliteActive: true, linkedTrainerIds: [] }).source).toBe('member');
  });
  it('targets the trainer removed are ignored; the ones before them apply', () => {
    const gone = { ...t1, removed: { trainerId: 't1', name: 'Dana', at: '2026-12-06T00:00:00.000Z' } };
    const r = L.resolveTargets({ settings: { goals: settings.goals }, assignments: [t0, gone], eliteActive: true, linkedTrainerIds: ['t1'] });
    expect(r.goals).toEqual({ protein: '170', carbs: '200', fat: '65' });
  });
  it('memberStamp: a member edit is stamped after the newest trainer targets, even on a slow clock', () => {
    const future = { ...t1, at: '2026-12-07T15:10:00.000Z' }; // the server is 10 minutes ahead of this phone
    const phoneNow = Date.parse('2026-12-07T15:00:00.000Z');
    const stamp = L.memberStamp([future], phoneNow);
    expect(Date.parse(stamp)).toBeGreaterThan(Date.parse(future.at));
    expect(L.resolveTargets({ settings: { ...settings, goalsAt: stamp }, assignments: [future], eliteActive: true, linkedTrainerIds: ['t1'] }).source).toBe('member');
    // control: with nothing newer, the stamp is just now
    expect(L.memberStamp([t0], phoneNow)).toBe(new Date(phoneNow).toISOString());
  });
});

describe('describeAccess: the privacy sentence', () => {
  it('names the trainer and says exactly what is shared', () => {
    const s = L.describeAccess([{ trainer: { name: 'Dana' }, scopes: ['see_food', 'see_training', 'set_targets'] }]);
    expect(s).toBe('Dana can see your daily food totals and targets and your workouts, and can set targets, goals and notes. Not the foods you log.');
  });
  it('a change-only link says nothing is visible', () => {
    expect(L.describeAccess([{ trainer: { name: 'Dana' }, scopes: ['add_shopping'] }])).toBe('Dana can’t see any of your data, and can add to your shopping list. Not the foods you log.');
  });
  it('no links, no sentence', () => {
    expect(L.describeAccess([])).toBe('');
  });
  it('two trainers: each is described with his own permissions only', () => {
    const s = L.describeAccess([
      { trainer: { name: 'Coach Alpha' }, scopes: ['see_food', 'set_targets'] },
      { trainer: { name: 'Coach Bravo' }, scopes: ['log_workouts'] },
    ]);
    expect(s).toBe('Coach Alpha can see your daily food totals and targets, and can set targets, goals and notes. Coach Bravo can’t see any of your data, and can log workouts. Neither sees the foods you log.');
  });
});

describe('summarizeMember', () => {
  it('only the trainer’s own assignments come back', () => {
    const blob = { settings: {}, assignments: [
      { id: 'a', kind: 'note', data: { text: 'mine' }, by: { trainerId: 't1', name: 'Dana' }, at: '2026-12-02T00:00:00Z' },
      { id: 'b', kind: 'note', data: { text: 'theirs' }, by: { trainerId: 't2', name: 'Lee' }, at: '2026-12-03T00:00:00Z' },
    ] };
    const s = L.summarizeMember(blob, { scopes: [], trainerId: 't1', today: '2026-12-07' });
    expect(s.assignments.map((a: any) => a.id)).toEqual(['a']);
    expect(s.food).toBeUndefined();
  });
  it('targets another trainer set are reported without his name', () => {
    const blob = { settings: { goals: { protein: '150', carbs: '200', fat: '60' } }, assignments: [
      { id: 'x', kind: 'targets', data: { protein: 210, carbs: 150, fat: 70 }, by: { trainerId: 't2', name: 'Lee' }, at: '2026-12-03T00:00:00Z' },
    ] };
    const other = L.summarizeMember(blob, { scopes: ['see_food'], trainerId: 't1', linkedTrainerIds: ['t1', 't2'], eliteActive: true, today: '2026-12-07' });
    expect(other.food.targets).toMatchObject({ protein: 210, source: 'trainer', byYou: false, setBy: null });
    expect(JSON.stringify(other)).not.toContain('Lee');
    const own = L.summarizeMember(blob, { scopes: ['see_food'], trainerId: 't2', linkedTrainerIds: ['t1', 't2'], eliteActive: true, today: '2026-12-07' });
    expect(own.food.targets).toMatchObject({ byYou: true, setBy: { name: 'Lee' } }); // control
  });
  it('malformed workouts in the member’s own copy are skipped, not fatal', () => {
    const blob = { workouts: [{ date: '2026-12-06', exercises: [null, 'x', { name: 'Row', sets: [null, 7, { weight: 100, reps: 5 }] }] }, null, { date: '2026-12-05', exercises: 'nope' }] };
    const s = L.summarizeMember(blob, { scopes: ['see_training'], trainerId: 't1', today: '2026-12-07' });
    expect(s.training.workouts.map((w: any) => w.volume)).toEqual([500, 0]);
  });
  it('an empty or missing copy summarises to zeros, not an error', () => {
    const s = L.summarizeMember(null, { scopes: ['see_food', 'see_weight', 'see_training'], trainerId: 't1', today: '2026-12-07' });
    expect(s.food.loggedDays).toBe(0);
    expect(s.weight.weighIns).toEqual([]);
    expect(s.training.workouts).toEqual([]);
  });
});

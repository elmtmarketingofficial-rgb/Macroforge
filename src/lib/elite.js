/* Elite and the trainer side: the pure rules both ends share.

   Plain JavaScript on purpose. The browser imports it through Vite and the
   serverless function in api/ imports it through Node, so the scopes a member
   approves on screen and the scopes the server enforces are the same list,
   and the targets the Coach shows are resolved by the same function the
   trainer's summary uses. Nothing in here touches storage or the network.

   The small amount of nutrition maths repeated from engine.ts (num, calsFrom,
   entryMacros, weightTrend, dayScore) is here because Node cannot import a
   .ts file at runtime on Vercel; test/elite-shared.test.ts pins every copy to
   engine.ts's output so the two cannot drift apart silently. */

/* ---- what a trainer can be given ---- */
export const SCOPES = [
  { id: 'see_food', kind: 'see', label: 'Your daily food totals and targets', detail: 'protein, carbs, fat and calories per day, and how often you hit your targets. Not the foods themselves.' },
  { id: 'see_weight', kind: 'see', label: 'Your weigh-ins', detail: 'the last 30 days and the smoothed trend.' },
  { id: 'see_training', kind: 'see', label: 'Your workouts', detail: 'the last 14 days: exercises, sets, weights and reps.' },
  { id: 'log_workouts', kind: 'change', label: 'Log workouts', detail: 'sessions they train you in, added to your Train tab.' },
  { id: 'add_shopping', kind: 'change', label: 'Add to your shopping list', detail: 'foods they want you to buy.' },
  { id: 'set_targets', kind: 'change', label: 'Set targets and goals, and leave notes', detail: 'shown on your Coach tab. You can always change your own targets back.' },
];
export const SCOPE_IDS = SCOPES.map((s) => s.id);

/** Keep only known scope ids, once each, in the canonical order. */
export function cleanScopes(input) {
  const want = new Set(Array.isArray(input) ? input.map(String) : []);
  return SCOPE_IDS.filter((id) => want.has(id));
}

/* Must match the app's grocery categories exactly: a row with any other
   category is not drawn by the shopping list at all. */
export const GROCERY_CATEGORIES = ['Produce', 'Protein', 'Dairy & Eggs', 'Grains', 'Pantry', 'Frozen', 'Snacks', 'Beverages', 'Other'];

export const LIMITS = {
  linksPerMember: 3,
  clientsPerTrainer: 200,
  assignments: 300,
  removedAssignmentsKept: 50, // a trainer's removals stay as records of who removed what, newest 50
  shoppingPerCall: 30,
  exercises: 20,
  setsPerExercise: 20,
  chatPerDay: 40,
  trainerWritesPerDay: 60, // per client link
  trainerShareOfSync: 0.6, // trainer writes stop once the member's synced copy is 60% full, so the member's own sync is never the one refused
};
/* The lowest daily calories MacroForge's own coach ever suggests (engine.ts
   suggestMacros); a trainer's targets are held to the same floor. */
export const TARGET_KCAL_MIN = 1200;

/* ---- codes ---- */
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789'; // the sync code's alphabet: no I/L/O/U

function normGroups(input, prefix, groups) {
  const want = groups.reduce((a, b) => a + b, 0);
  let raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // strip the prefix only when the length says it is there: a code typed
  // without its prefix can itself start with the prefix's letters
  if (raw.length === want + prefix.length && raw.startsWith(prefix)) raw = raw.slice(prefix.length);
  raw = raw.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  if (raw.length !== want || [...raw].some((c) => !ALPHABET.includes(c))) return null;
  const parts = []; let i = 0;
  for (const g of groups) { parts.push(raw.slice(i, i + g)); i += g; }
  return `${prefix}-${parts.join('-')}`;
}
/** Public trainer code, e.g. TR-7K4P-9QX2. Grants nothing on its own. */
export const normTrainerCode = (s) => normGroups(s, 'TR', [4, 4]);
/** One-time Elite code, e.g. EL-ABCD-EFGH-JKMN. */
export const normEliteCode = (s) => normGroups(s, 'EL', [4, 4, 4]);
/** Private trainer key, 28 characters of base32 = 140 bits. */
export const normTrainerKey = (s) => normGroups(s, 'TK', [4, 4, 4, 4, 4, 4, 4]);
/** Format random bytes as a code with the given prefix and grouping. */
export function formatCode(bytes, prefix, groups) {
  const chars = Array.from(bytes, (b) => ALPHABET[b % 32]).join('');
  const parts = []; let i = 0;
  for (const g of groups) { parts.push(chars.slice(i, i + g)); i += g; }
  return `${prefix}-${parts.join('-')}`;
}

/* ---- text and numbers from the other side are never trusted ---- */
/* Characters a reader cannot see. Trainer text is shown to members and is
   quoted to the coach model, so nothing in it may be invisible: control
   characters, every Unicode format character (zero-width, bidi overrides,
   word joiners, soft hyphen, the tag block that can spell hidden text),
   line/paragraph separators, variation selectors and the blank fillers. */
const FORMAT_CHAR = /\p{Cf}/u;
const isHiddenChar = (ch) => {
  const n = ch.codePointAt(0);
  return n <= 0x1f || (n >= 0x7f && n <= 0x9f) || FORMAT_CHAR.test(ch)
    || n === 0x2028 || n === 0x2029 || n === 0x034f || n === 0x115f || n === 0x1160 || n === 0x17b4 || n === 0x17b5
    || (n >= 0x180b && n <= 0x180f) || n === 0x3164 || (n >= 0xfe00 && n <= 0xfe0f) || n === 0xffa0
    || (n >= 0xe0000 && n <= 0xe0fff);
};
export function cleanText(v, max) {
  return Array.from(String(v == null ? '' : v), (ch) => (isHiddenChar(ch) ? ' ' : ch)).join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
const clampNum = (v, lo, hi) => {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(hi, Math.max(lo, n));
};
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/* a real calendar date: 2026-02-31 parses in some engines, so round-trip it */
export const isIsoDate = (s) => {
  if (typeof s !== 'string' || !ISO_DATE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0, 10) === s;
};

/** A workout as a trainer may send it. Returns null when nothing usable is left. */
export function sanitizeWorkout(input) {
  if (!input || typeof input !== 'object') return null;
  const date = isIsoDate(input.date) ? input.date : null;
  if (!date) return null;
  const exercises = (Array.isArray(input.exercises) ? input.exercises : []).slice(0, LIMITS.exercises).map((ex) => {
    const name = cleanText(ex && ex.name, 60);
    const sets = (Array.isArray(ex && ex.sets) ? ex.sets : []).slice(0, LIMITS.setsPerExercise).map((st) => {
      const w = clampNum(st && st.weight, 0, 2000);
      const r = clampNum(st && st.reps, 0, 100);
      if (w == null && r == null) return null;
      return { weight: w == null ? '' : String(Math.round(w * 10) / 10), reps: r == null ? '' : String(Math.round(r)) };
    }).filter(Boolean);
    const rest = clampNum(ex && ex.rest, 0, 600);
    return name ? { name, rest: rest == null ? 90 : Math.round(rest), sets } : null;
  }).filter(Boolean);
  if (!exercises.length) return null;
  return { date, title: cleanText(input.title, 60), exercises };
}

/** One shopping-list row as a trainer may send it. Macros are per serving. */
export function sanitizeGroceryItem(input) {
  if (!input || typeof input !== 'object') return null;
  const name = cleanText(input.name, 80);
  if (!name) return null;
  const category = GROCERY_CATEGORIES.includes(input.category) ? input.category : 'Other';
  const qty = clampNum(input.qty, 0.1, 10000);
  const mac = (k) => { const n = clampNum(input[k], 0, 1000); return n == null ? 0 : Math.round(n * 10) / 10; };
  return { name, category, qty: qty == null ? 1 : Math.round(qty * 10) / 10, protein: mac('protein'), carbs: mac('carbs'), fat: mac('fat') };
}

/** What goes in an assignment's `data`, by kind. Null when invalid. */
export function sanitizeAssignment(kind, data) {
  const d = data && typeof data === 'object' ? data : {};
  if (kind === 'targets') {
    const g = (k) => { const n = clampNum(d[k], 0, 1000); return n == null ? 0 : Math.round(n); };
    const out = { protein: g('protein'), carbs: g('carbs'), fat: g('fat') };
    if (!(out.protein > 0 || out.carbs > 0 || out.fat > 0)) return null;
    const note = cleanText(d.note, 200);
    return note ? { ...out, note } : out;
  }
  if (kind === 'goal') {
    const text = cleanText(d.text, 200);
    if (!text) return null;
    return isIsoDate(d.due) ? { text, due: d.due } : { text };
  }
  if (kind === 'note') {
    const text = cleanText(d.text, 500);
    return text ? { text } : null;
  }
  return null;
}

/* ---- the Coach: whose targets are in force ---- */
const atOf = (x) => { const t = Date.parse(x || ''); return Number.isFinite(t) ? t : 0; };

/** Assignments from trainers the member is currently linked to, newest first.
 *  A record the trainer removed stays (it says who removed it and when) but is
 *  never active. */
export function activeAssignments(assignments, linkedTrainerIds) {
  const ids = new Set(linkedTrainerIds || []);
  return (Array.isArray(assignments) ? assignments : [])
    .filter((a) => a && a.by && !a.removed && ids.has(a.by.trainerId))
    .sort((a, b) => atOf(b.at) - atOf(a.at));
}

/** The time to stamp on the member's own target edit: now, or just after the
 *  newest trainer targets the device knows of if the phone's clock is behind
 *  the server's, so the member's edit always wins as the newest. */
export function memberStamp(assignments, now = Date.now()) {
  const newest = (Array.isArray(assignments) ? assignments : [])
    .filter((a) => a && a.kind === 'targets' && !a.removed)
    .reduce((m, a) => Math.max(m, atOf(a.at)), 0);
  return new Date(Math.max(now, newest + 1000)).toISOString();
}

/** Which daily targets apply. Only an Elite member with a linked trainer can
 *  ever get anything but their own; for everyone else this returns the
 *  member's own goals untouched. Between a trainer's newest targets and the
 *  member's own last edit (settings.goalsAt), the newer one wins. */
export function resolveTargets({ settings, assignments, eliteActive, linkedTrainerIds }) {
  const own = (settings && settings.goals) || { protein: '', carbs: '', fat: '' };
  if (!eliteActive || !linkedTrainerIds || !linkedTrainerIds.length) return { goals: own, source: 'member', trainer: null };
  const t = activeAssignments(assignments, linkedTrainerIds).find((a) => a.kind === 'targets' && a.data);
  if (!t) return { goals: own, source: 'member', trainer: null };
  if (atOf(settings && settings.goalsAt) > atOf(t.at)) return { goals: own, source: 'member', trainer: t };
  const goals = { protein: String(t.data.protein || 0), carbs: String(t.data.carbs || 0), fat: String(t.data.fat || 0) };
  return { goals, source: 'trainer', trainer: t };
}

/** Plain sentences saying what each linked trainer can see and change: one
 *  per trainer, so a trainer is never described with another's permissions. */
export function describeAccess(links) {
  const list = (Array.isArray(links) ? links : []).filter((l) => l && l.trainer);
  if (!list.length) return '';
  const join = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const clause = (l) => {
    const who = l.trainer.name || 'Your trainer';
    const scopes = new Set(l.scopes || []);
    const see = [];
    if (scopes.has('see_food')) see.push('your daily food totals and targets');
    if (scopes.has('see_weight')) see.push('your weigh-ins');
    if (scopes.has('see_training')) see.push('your workouts');
    const change = [];
    if (scopes.has('log_workouts')) change.push('log workouts');
    if (scopes.has('add_shopping')) change.push('add to your shopping list');
    if (scopes.has('set_targets')) change.push('set targets, goals and notes');
    const parts = [see.length ? `${who} can see ${join(see)}` : `${who} can’t see any of your data`];
    if (change.length) parts.push(`can ${join(change)}`);
    return `${parts.join(', and ')}.`;
  };
  const tail = list.length === 1 ? 'Not the foods you log.' : list.length === 2 ? 'Neither sees the foods you log.' : 'None of them sees the foods you log.';
  return `${list.map(clause).join(' ')} ${tail}`;
}

/* ---- maths shared with engine.ts (pinned by test) ---- */
export const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
export const calsFrom = (p, c, f) => num(p) * 4 + num(c) * 4 + num(f) * 9;
export const entryMacros = (list) => list.reduce((a, e) => {
  const q = num(e.servings) || 0;
  a.protein += num(e.protein) * q; a.carbs += num(e.carbs) * q; a.fat += num(e.fat) * q; return a;
}, { protein: 0, carbs: 0, fat: 0 });
export function weightTrend(weights) {
  const sorted = [...weights].sort((a, b) => (a.date < b.date ? -1 : 1));
  let t = null; const out = [];
  for (const w of sorted) {
    const v = num(w.weight); if (!(v > 0)) continue;
    t = t == null ? v : t + 0.25 * (v - t);
    out.push({ date: w.date, weight: v, trend: r1(t * 10) / 10 }); // engine.ts: round(t * 10) / 10
  }
  return out;
}
export function dayScore(totals, goals) {
  const gc = calsFrom(goals.protein, goals.carbs, goals.fat);
  if (!(gc > 0)) return null;
  const cals = calsFrom(totals.protein, totals.carbs, totals.fat);
  if (cals === 0) return 0;
  let hit = 0;
  if (totals.protein >= num(goals.protein) * 0.9) hit++;
  if (Math.abs(totals.carbs - num(goals.carbs)) <= num(goals.carbs) * 0.2) hit++;
  if (Math.abs(totals.fat - num(goals.fat)) <= num(goals.fat) * 0.2) hit++;
  if (Math.abs(cals - gc) <= gc * 0.1) hit++;
  return hit / 4;
}
export const addDaysIso = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
};
const r1 = (n) => Math.round(n * 10) / 10;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
/** A workout's exercises and an exercise's sets, skipping anything malformed. */
export const exercisesOf = (w) => (isObj(w) && Array.isArray(w.exercises) ? w.exercises.filter(isObj) : []);
export const setsOf = (ex) => (isObj(ex) && Array.isArray(ex.sets) ? ex.sets.filter(isObj) : []);

/** What a trainer gets to see of one client, computed from the member's own
 *  synced data and cut down to the scopes the member approved. */
export function summarizeMember(blob, { scopes, trainerId, linkedTrainerIds, eliteActive, today, days = 14 }) {
  const data = blob && typeof blob === 'object' ? blob : {};
  const settings = data.settings || {};
  const allowed = new Set(cleanScopes(scopes));
  const out = { unit: settings.unit === 'kg' ? 'kg' : 'lb', today, scopes: [...allowed] };
  const from = addDaysIso(today, -(days - 1));

  if (allowed.has('see_food')) {
    const t = resolveTargets({ settings, assignments: data.assignments, eliteActive, linkedTrainerIds: linkedTrainerIds || [trainerId] });
    const goals = t.goals;
    const log = (Array.isArray(data.log) ? data.log : []).filter((e) => e && typeof e.date === 'string' && e.date >= from && e.date <= today);
    const dayList = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = addDaysIso(today, -i);
      const m = entryMacros(log.filter((e) => e.date === date));
      const kcal = calsFrom(m.protein, m.carbs, m.fat);
      dayList.push({ date, protein: r1(m.protein), carbs: r1(m.carbs), fat: r1(m.fat), kcal: Math.round(kcal), logged: kcal > 0, score: dayScore(m, goals) });
    }
    const logged = dayList.filter((d) => d.logged);
    // whose targets: "you" or "another trainer", never the other trainer's name
    const byYou = t.source === 'trainer' && !!t.trainer && t.trainer.by.trainerId === trainerId;
    out.food = {
      targets: {
        protein: num(goals.protein), carbs: num(goals.carbs), fat: num(goals.fat),
        kcal: Math.round(calsFrom(goals.protein, goals.carbs, goals.fat)),
        source: t.source,
        byYou,
        setBy: byYou ? { name: t.trainer.by.name, at: t.trainer.at } : null,
      },
      today: dayList[dayList.length - 1],
      days: dayList,
      loggedDays: logged.length,
      proteinHitDays: num(goals.protein) > 0 ? logged.filter((d) => d.protein >= num(goals.protein)).length : null,
      avgKcal: logged.length ? Math.round(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : 0,
    };
  }

  if (allowed.has('see_weight')) {
    const from30 = addDaysIso(today, -29);
    const trend = weightTrend((Array.isArray(data.weights) ? data.weights : []).filter((w) => w && typeof w.date === 'string' && w.date <= today))
      .filter((w) => w.date >= from30);
    out.weight = {
      weighIns: trend.map((w) => ({ date: w.date, weight: w.weight, trend: w.trend })),
      change: trend.length >= 2 ? r1(trend[trend.length - 1].trend - trend[0].trend) : null,
    };
  }

  if (allowed.has('see_training')) {
    const ws = (Array.isArray(data.workouts) ? data.workouts : [])
      .filter((w) => w && typeof w.date === 'string' && w.date >= from && w.date <= today)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 20);
    out.training = {
      workouts: ws.map((w) => {
        // the member's own records are not sanitised on the way in: guard every level
        const exs = exercisesOf(w);
        return {
          date: w.date,
          title: cleanText(w.title, 60),
          loggedBy: w.loggedBy && typeof w.loggedBy === 'object' ? { name: cleanText(w.loggedBy.name, 40), at: w.loggedBy.at } : null,
          exercises: exs.slice(0, LIMITS.exercises).map((ex) => ({
            name: cleanText(ex.name, 60),
            sets: setsOf(ex).slice(0, LIMITS.setsPerExercise).map((st) => ({ weight: num(st.weight), reps: num(st.reps) })),
          })),
          volume: Math.round(exs.reduce((s, ex) => s + setsOf(ex).reduce((ss, st) => ss + num(st.weight) * num(st.reps), 0), 0)),
        };
      }),
    };
  }

  // a trainer always sees what he set himself; never what another trainer set
  out.assignments = (Array.isArray(data.assignments) ? data.assignments : [])
    .filter((a) => a && a.by && !a.removed && a.by.trainerId === trainerId)
    .sort((a, b) => atOf(b.at) - atOf(a.at))
    .map((a) => ({ id: a.id, kind: a.kind, data: a.data, at: a.at }));
  return out;
}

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
  { id: 'add_shopping', kind: 'change', label: 'Add to your shopping list', detail: 'foods they want you to buy. They can see which of their own items are still on your list.' },
  { id: 'set_targets', kind: 'change', label: 'Set targets and goals, and leave notes', detail: 'shown on your Coach tab. You can always change your own targets back.' },
];
export const SCOPE_IDS = SCOPES.map((s) => s.id);

/* What an AI assistant the member connects can be given. The same rules as a
   trainer's, plus two views a trainer never gets (the plan and the shopping
   list name foods). Every one is unticked until the member ticks it. */
export const AGENT_SCOPES = [
  { id: 'see_food', kind: 'see', label: 'Your daily food totals and targets', detail: 'protein, carbs, fat and calories per day, and how often you hit your targets. Not the foods you log.' },
  { id: 'see_weight', kind: 'see', label: 'Your weigh-ins', detail: 'the last 30 days and the smoothed trend.' },
  { id: 'see_training', kind: 'see', label: 'Your workouts', detail: 'exercises, sets, weights and reps.' },
  { id: 'see_plan', kind: 'see', label: 'Your meal plan', detail: 'the meals planned from a week ago to two weeks ahead, with the foods in them.' },
  { id: 'see_groceries', kind: 'see', label: 'Your shopping list and pantry', detail: 'every item on them, by name.' },
  { id: 'log_workouts', kind: 'change', label: 'Log workouts', detail: 'added to your Train tab, marked as logged by the assistant.' },
  { id: 'add_shopping', kind: 'change', label: 'Add to your shopping list', detail: 'marked with the assistant’s name.' },
  { id: 'set_targets', kind: 'change', label: 'Set targets and goals, and leave notes', detail: 'shown on your Coach tab. You can always change your own targets back.' },
  /* planning reads as well as changes: the planner answers, the meals a day,
     and how many meals are planned on the days it plans (security review,
     13 Dec 2026, L3) — so planning needs this too, and says so */
  { id: 'plan_week', kind: 'change', label: 'Plan your week', detail: 'uses your planner answers (foods you never eat, budget, priorities, kitchen) and your meals a day to plan with you, sees how many meals are already planned on those days, and can replace them and add the shopping list.' },
];
export const AGENT_SCOPE_IDS = AGENT_SCOPES.map((s) => s.id);

/** Keep only known scope ids, once each, in the canonical order. Trainers get
 *  the trainer list; pass AGENT_SCOPE_IDS for an assistant. */
export function cleanScopes(input, known = SCOPE_IDS) {
  const want = new Set(Array.isArray(input) ? input.map(String) : []);
  return known.filter((id) => want.has(id));
}

/* Must match the app's grocery categories exactly: a row with any other
   category is not drawn by the shopping list at all. */
export const GROCERY_CATEGORIES = ['Produce', 'Protein', 'Dairy & Eggs', 'Grains', 'Pantry', 'Frozen', 'Snacks', 'Beverages', 'Other'];

/** The days "Your meal plan" shows an assistant: a week back to two weeks ahead. */
export const PLAN_DAYS = { back: 7, ahead: 13 };

export const LIMITS = {
  linksPerMember: 3,
  clientsPerTrainer: 200,
  assignments: 300,
  removedAssignmentsKept: 50, // a trainer's removals stay as records of who removed what, newest 50
  shoppingPerCall: 30,
  shoppingItemsPerDay: 60, // per link, counted per item, so many small calls can't bloat the synced copy either
  weekSavesPerDay: 4, // new weeks an assistant may save a day ("Plan your week"); saving the same week again isn't counted
  exercises: 20,
  setsPerExercise: 20,
  chatPerDay: 40,
  trainerWritesPerDay: 60, // per client link (an assistant's link counts the same)
  trainerShareOfSync: 0.6, // trainer writes stop once the member's synced copy is 60% full, so the member's own sync is never the one refused
  readsPerDay: 500, // summaries per link per day, for a trainer or an assistant
  agentsPerMember: 3,
  agentKeysPerDay: 10, // assistants a member can connect per day
  trainerAccountsPerDayPerIp: 5,
  trainerAccountsPerDay: 100, // across everyone
  pushEverySeconds: 600, // at most one "your trainer added something" push per member per 10 minutes
  planEntries: 300, // what an assistant's plan and shopping views carry at most
  groceryItems: 300,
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
/** Key an AI assistant uses, made by the member: 140 bits, stored as a hash only. */
export const normAgentKey = (s) => normGroups(s, 'AK', [4, 4, 4, 4, 4, 4, 4]);
/** The label on everything an assistant writes. */
export const agentLabel = (name) => `${cleanText(name, 40) || 'Assistant'} (AI assistant)`;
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

/** An IANA time zone name the device reported (e.g. "America/Chicago"), or
 *  null. Kept on an assistant link so "today" in its answers is the member's
 *  day rather than the server's. */
export function cleanTimeZone(tz) {
  const s = typeof tz === 'string' ? tz.trim() : '';
  if (!s || s.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(s)) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: s }); return s; } catch { return null; }
}
/** Today's date (YYYY-MM-DD) in that time zone; the UTC date when there is none. */
export function todayIn(tz, now = Date.now()) {
  const zone = cleanTimeZone(tz);
  if (!zone) return new Date(now).toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now));
  const part = (type) => (parts.find((p) => p.type === type) || { value: '' }).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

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

/** The trainers and assistants whose changes count for this member (their
 *  targets, the privacy line), from the app's copy of member.status: a trainer
 *  only while the member's Elite is active (trainer links are Elite); an AI
 *  assistant whenever it may act at all, which is for every member unless the
 *  Elite switch (assistantsNeedElite) is on. The server answers the same way
 *  (api/_elite-core.js, inForceIdsOf). */
export function actorsInForce(elite) {
  if (!elite || typeof elite !== 'object') return { links: [], agents: [] };
  return {
    links: elite.active && Array.isArray(elite.links) ? elite.links : [],
    agents: (elite.active || !elite.assistantsNeedElite) && Array.isArray(elite.agents) ? elite.agents : [],
  };
}

/** Which daily targets apply. Only a member with a linked trainer or assistant
 *  in force (see actorsInForce) can ever get anything but their own; for
 *  everyone else this returns the member's own goals untouched. Between the
 *  newest targets one of them set and the member's own last edit
 *  (settings.goalsAt), the newer one wins. */
export function resolveTargets({ settings, assignments, eliteActive, linkedTrainerIds }) {
  const own = (settings && settings.goals) || { protein: '', carbs: '', fat: '' };
  if (!eliteActive || !linkedTrainerIds || !linkedTrainerIds.length) return { goals: own, source: 'member', trainer: null };
  const t = activeAssignments(assignments, linkedTrainerIds).find((a) => a.kind === 'targets' && a.data);
  if (!t) return { goals: own, source: 'member', trainer: null };
  if (atOf(settings && settings.goalsAt) > atOf(t.at)) return { goals: own, source: 'member', trainer: t };
  const goals = { protein: String(t.data.protein || 0), carbs: String(t.data.carbs || 0), fat: String(t.data.fat || 0) };
  return { goals, source: 'trainer', trainer: t };
}

/** What approving an assistant hands over, said before the member approves:
 *  the kinds of data the ticked permissions send, and to whom. `client` is
 *  the connect page's view of the app (brand, company, host, local). The same
 *  words appear on the connect page and in the app. */
export function shareSummary(scopes, client = {}) {
  const have = new Set(Array.isArray(scopes) ? scopes : []);
  const kinds = [];
  if (have.has('see_food')) kinds.push('your daily food totals and targets');
  if (have.has('see_weight')) kinds.push('your weigh-ins');
  if (have.has('see_training')) kinds.push('your workouts');
  if (have.has('see_plan')) kinds.push('your meal plan, with the foods in it');
  if (have.has('see_groceries')) kinds.push('your shopping list and pantry');
  // "Plan your week" reads too: what the planner uses, whatever else is ticked
  if (have.has('plan_week')) kinds.push('your planner answers (foods you never eat, budget, priorities and kitchen), your meals a day and how many meals are already planned on the days it plans');
  const changes = [];
  if (have.has('log_workouts')) changes.push('log workouts');
  if (have.has('add_shopping')) changes.push('add to your shopping list');
  if (have.has('set_targets')) changes.push('set your targets and goals, and leave notes');
  if (have.has('plan_week')) changes.push('plan your week, replacing the planned meals for those days and adding the shopping list');
  const join = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  /* approved with a code on the phone, nothing proves who holds the page
     showing it: say so, rather than name a company or offer its return
     address as reassurance */
  const to = client.viaCode ? 'whoever has the connect page showing your code open'
    : client.company ? client.company : client.local ? 'a program on this computer' : `the service at ${client.host || 'an unknown address'}`;
  // a name is used only when the return address proves it; otherwise what it is
  const who = client.viaCode ? 'It' : client.brand || (client.local ? 'This program' : 'This app');
  const sees = kinds.length
    ? `${who} will be able to read ${join(kinds)}. Each time it does, that information is sent to ${to}${client.company ? ', which handles it under its own privacy terms' : ''}.`
    : `${who} won’t be able to read any of your data.`;
  const does = changes.length ? ` It will be able to ${join(changes)}; each change is marked in the app as made by it.` : '';
  return { kinds, changes, to, health: kinds.length > 0, text: `${sees}${does} Your sync code is never shared. You can remove access any time in MacroForge: Settings → AI assistants. It stops at once.` };
}

/** Plain sentences saying what each linked trainer, and each AI assistant the
 *  member connected, can see and change: one per link, so nobody is ever
 *  described with another's permissions. */
export function describeAccess(links, agents) {
  const list = [
    ...(Array.isArray(links) ? links : []).filter((l) => l && l.trainer).map((l) => ({ who: l.trainer.name || 'Your trainer', scopes: l.scopes })),
    ...(Array.isArray(agents) ? agents : []).filter((a) => a && a.agent).map((a) => ({ who: agentLabel(a.agent.name), scopes: a.scopes })),
  ];
  if (!list.length) return '';
  const join = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const clause = ({ who, scopes: raw }) => {
    const scopes = new Set(raw || []);
    const see = [];
    if (scopes.has('see_food')) see.push('your daily food totals and targets');
    if (scopes.has('see_weight')) see.push('your weigh-ins');
    if (scopes.has('see_training')) see.push('your workouts');
    if (scopes.has('see_plan')) see.push('your meal plan (with the foods in it)');
    if (scopes.has('see_groceries')) see.push('your shopping list and pantry');
    if (scopes.has('plan_week')) see.push('your planner answers');
    const change = [];
    if (scopes.has('log_workouts')) change.push('log workouts');
    if (scopes.has('add_shopping')) change.push('add to your shopping list');
    if (scopes.has('set_targets')) change.push('set targets, goals and notes');
    if (scopes.has('plan_week')) change.push('plan your week');
    const parts = [see.length ? `${who} can see ${join(see)}` : `${who} can’t see any of your data`];
    if (change.length) parts.push(`can ${join(change)}`);
    return `${parts.join(', and ')}.`;
  };
  const tail = list.length === 1 ? 'Not the foods you log.' : list.length === 2 ? 'Neither sees the foods you log.' : 'None of them sees the foods you log.';
  return `${list.map(clause).join(' ')} ${tail}`;
}

/** What trainers and assistants added or changed on this device's records
 *  since the member last looked, grouped by who did it. Worked out from the
 *  records alone: `since` is a time kept on the device. */
export function newFromTrainers({ workouts, groceries, assignments, since }) {
  const after = atOf(since);
  const byWho = new Map();
  const bump = (name, what) => {
    const key = cleanText(name, 60) || 'Your trainer';
    if (!byWho.has(key)) byWho.set(key, { name: key, workouts: 0, edited: 0, shopping: 0, targets: 0, goals: 0, notes: 0, latest: 0 });
    const row = byWho.get(key);
    row[what]++;
    return row;
  };
  for (const w of Array.isArray(workouts) ? workouts : []) {
    const by = w && w.loggedBy;
    if (!isObj(by)) continue;
    const added = atOf(by.at); const edited = atOf(by.editedAt);
    if (added > after) { const r = bump(by.name, 'workouts'); r.latest = Math.max(r.latest, added); }
    else if (edited > after) { const r = bump(by.name, 'edited'); r.latest = Math.max(r.latest, edited); }
  }
  for (const g of Array.isArray(groceries) ? groceries : []) {
    const by = g && g.source === 'trainer' ? g.loggedBy : null;
    if (isObj(by) && atOf(by.at) > after) { const r = bump(by.name, 'shopping'); r.latest = Math.max(r.latest, atOf(by.at)); }
  }
  for (const a of Array.isArray(assignments) ? assignments : []) {
    if (!a || a.removed || !isObj(a.by) || !(atOf(a.at) > after)) continue;
    const what = a.kind === 'targets' ? 'targets' : a.kind === 'goal' ? 'goals' : a.kind === 'note' ? 'notes' : null;
    if (what) { const r = bump(a.by.name, what); r.latest = Math.max(r.latest, atOf(a.at)); }
  }
  return [...byWho.values()].sort((x, y) => y.latest - x.latest);
}

/** One line per person for the "New from …" card, never quoting a note or a food. */
export function newsLine(row) {
  const n = (k, one, many) => (row[k] ? (row[k] === 1 ? one : `${row[k]} ${many}`) : null);
  const parts = [
    n('workouts', 'a workout', 'workouts'),
    n('edited', 'an updated workout', 'updated workouts'),
    n('shopping', 'a shopping item', 'shopping items'),
    row.targets ? 'new targets' : null,
    n('goals', 'a goal', 'goals'),
    n('notes', 'a note', 'notes'),
  ].filter(Boolean);
  const join = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  return join(parts);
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
/** engine.ts computeTDEE, line for line: average intake against the smoothed
 *  weight trend over the last 28 days. ok:false until there are 14 logged
 *  days and weigh-ins spanning 14 days. Pinned to engine.ts by test. */
export function computeTdee({ log, weights, unit, windowDays = 28, today }) {
  const end = today; const start = addDaysIso(end, -(windowDays - 1));
  const trend = weightTrend(weights).filter((w) => w.date >= start && w.date <= end);
  const byDay = {};
  log.forEach((e) => { if (e.date >= start && e.date <= end) { const q = num(e.servings) || 0; byDay[e.date] = (byDay[e.date] || 0) + calsFrom(e.protein, e.carbs, e.fat) * q; } });
  const loggedDays = Object.keys(byDay).length;
  if (loggedDays < 14 || trend.length < 2) return { ok: false, loggedDays, weighIns: trend.length };
  const span = Math.max(1, Math.round((Date.parse(`${trend[trend.length - 1].date}T00:00:00Z`) - Date.parse(`${trend[0].date}T00:00:00Z`)) / 864e5));
  if (span < 14) return { ok: false, loggedDays, weighIns: trend.length };
  const avgIntake = Object.values(byDay).reduce((a, b) => a + b, 0) / loggedDays;
  const delta = trend[trend.length - 1].trend - trend[0].trend;
  const tdee = avgIntake - (delta * (unit === 'kg' ? 7700 : 3500)) / span;
  return { ok: true, tdee: Math.round(tdee), avgIntake: Math.round(avgIntake), delta: r1(delta), span, loggedDays, weighIns: trend.length };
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
export function summarizeMember(blob, { scopes, trainerId, linkedTrainerIds, eliteActive, today, days = 14, tdee = false }) {
  const data = blob && typeof blob === 'object' ? blob : {};
  const settings = data.settings || {};
  // the link's scopes were cleaned for its kind when it was made
  const allowed = new Set(cleanScopes(scopes, AGENT_SCOPE_IDS));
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
    /* the app's adaptive TDEE, for an assistant only (agent.summary asks for it),
       and only where both the food and the weight are shared. It averages 28
       days of intake, longer than a trainer's 14-day view, so a trainer's
       summary does not carry it. */
    if (tdee && allowed.has('see_food')) {
      const log = (Array.isArray(data.log) ? data.log : []).filter((e) => isObj(e) && typeof e.date === 'string');
      const weights = (Array.isArray(data.weights) ? data.weights : []).filter((w) => isObj(w) && typeof w.date === 'string' && w.date <= today);
      out.weight.tdee = computeTdee({ log, weights, unit: out.unit, today });
    }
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
        const byYou = isObj(w.loggedBy) && w.loggedBy.trainerId === trainerId;
        return {
          ...(byYou ? { id: String(w.id), byYou: true } : {}),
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

  // what he logged himself, so he can correct or remove it: his own records only
  if (allowed.has('log_workouts')) {
    const from30 = addDaysIso(today, -29);
    out.yourWorkouts = (Array.isArray(data.workouts) ? data.workouts : [])
      .filter((w) => isObj(w) && isObj(w.loggedBy) && w.loggedBy.trainerId === trainerId && typeof w.date === 'string' && w.date >= from30)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 30)
      .map((w) => ({
        id: String(w.id), date: w.date, title: cleanText(w.title, 60), at: w.loggedBy.at, editedAt: w.loggedBy.editedAt || null,
        exercises: exercisesOf(w).slice(0, LIMITS.exercises).map((ex) => ({
          name: cleanText(ex.name, 60), rest: num(ex.rest) || 90,
          sets: setsOf(ex).slice(0, LIMITS.setsPerExercise).map((st) => ({ weight: num(st.weight), reps: num(st.reps) })),
        })),
      }));
  }
  if (allowed.has('add_shopping')) {
    out.yourShopping = (Array.isArray(data.groceries) ? data.groceries : [])
      .filter((g) => isObj(g) && g.source === 'trainer' && isObj(g.loggedBy) && g.loggedBy.trainerId === trainerId && !g.checked)
      .slice(0, 60)
      .map((g) => ({ id: String(g.id), name: cleanText(g.name, 80), category: g.category, qty: num(g.qty), at: g.loggedBy.at }));
  }

  // assistants only: the plan and the shopping list name foods, so a member grants them separately
  if (allowed.has('see_plan')) {
    const pFrom = addDaysIso(today, -PLAN_DAYS.back); const pTo = addDaysIso(today, PLAN_DAYS.ahead);
    const entries = (Array.isArray(data.plan) ? data.plan : [])
      .filter((e) => isObj(e) && typeof e.date === 'string' && e.date >= pFrom && e.date <= pTo)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .slice(0, LIMITS.planEntries);
    out.plan = {
      from: pFrom, to: pTo,
      meals: (Array.isArray(settings.meals) ? settings.meals : []).filter(isObj).slice(0, 8)
        .map((m) => ({ id: cleanText(m.id, 24), label: cleanText(m.label, 40), time: cleanText(m.time, 5), kind: cleanText(m.kind, 20) })),
      entries: entries.map((e) => {
        const q = num(e.servings);
        return {
          date: e.date, meal: cleanText(e.meal, 24) || null, name: cleanText(e.name, 80), servings: r1(q), unit: e.unitLabel === 'g' ? 'g' : 'serving',
          protein: r1(num(e.protein) * q), carbs: r1(num(e.carbs) * q), fat: r1(num(e.fat) * q),
          ...(GROCERY_CATEGORIES.includes(e.category) ? { category: e.category } : {}),
          // a week an assistant saved is marked as its own, as the app shows it
          ...(isObj(e.loggedBy) && e.loggedBy.agent ? { plannedBy: cleanText(e.loggedBy.name, 60) } : {}),
        };
      }),
    };
  }
  if (allowed.has('see_groceries')) {
    const item = (g) => {
      const q = num(g.qty);
      return {
        name: cleanText(g.name, 80), category: GROCERY_CATEGORIES.includes(g.category) ? g.category : 'Other', qty: r1(q), unit: g.unitLabel === 'g' ? 'g' : 'serving',
        checked: !!g.checked, protein: r1(num(g.protein) * q), carbs: r1(num(g.carbs) * q), fat: r1(num(g.fat) * q),
        ...(isObj(g.loggedBy) && (g.source === 'trainer' || g.loggedBy.agent) ? { addedBy: cleanText(g.loggedBy.name, 60) } : {}),
      };
    };
    out.groceries = {
      shopping: (Array.isArray(data.groceries) ? data.groceries : []).filter(isObj).slice(0, LIMITS.groceryItems).map(item),
      pantry: (Array.isArray(data.pantry) ? data.pantry : []).filter(isObj).slice(0, LIMITS.groceryItems).map(item),
    };
  }

  // a trainer always sees what he set himself; never what another trainer set
  out.assignments = (Array.isArray(data.assignments) ? data.assignments : [])
    .filter((a) => a && a.by && !a.removed && a.by.trainerId === trainerId)
    .sort((a, b) => atOf(b.at) - atOf(a.at))
    .map((a) => ({ id: a.id, kind: a.kind, data: a.data, at: a.at }));
  return out;
}

/** Settings → Elite → "Use code", as the app runs it (Elite.jsx EliteModal).
 *  Elite lives on a sync code. A device without one gets one, but only once
 *  the Elite code has worked: a mistyped code must not switch sync on. The
 *  code it tries is kept (`pending`) until then, so if the answer is lost
 *  after the server spent the Elite code, the retry finds Elite on that same
 *  code.
 *
 *  `stillHere()` is false once this device has left sync or been cleared
 *  since the redeem began (App.jsx syncGuard). An answer arriving after that
 *  is dropped: nothing is written back — no sync link, no Elite state — so
 *  "Clear this device" stays cleared (privacy branch leftover, 13 Dec 2026).
 *
 *  Returns {dropped}, {error} or {ok, code, created}; `created` means the
 *  caller should link this device to `code` (it had no sync code). */
export async function redeemElite({ api, eliteCode, syncCode, pending, makeCode, stillHere = () => true }) {
  let code = syncCode;
  if (!code) {
    code = pending.get() || '';
    if (!code) { code = makeCode(); pending.set(code); }
  }
  // newSync: this device has no sync yet and made this code itself; sync goes on only if the code works
  let r = await api('member.redeem', { code, eliteCode, ...(syncCode ? {} : { newSync: true }) });
  if (!stillHere()) return { dropped: true };
  if (!r.ok && !syncCode && r.status === 404) {
    const s = await api('member.status', { code });
    if (!stillHere()) return { dropped: true };
    if (s.ok && s.elite && s.elite.active) r = s;
  }
  if (!r.ok) return { error: r.error };
  return { ok: true, code, created: !syncCode };
}

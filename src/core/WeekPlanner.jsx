/* "Plan my week for me", on screen. Loaded on demand, so someone who never
   opens it never downloads the recipe library.

   WeekPlanner      Plan tab (and first run): a few questions once, then a
                    week of meals, recipe cards, swaps, and one shopping list
                    by aisle with an estimated total; Save writes the meals
                    into the plan and the list into the shopping list.
   LibRecipeModal   Plan tab: the recipe card for a meal the week planned.

   The rules live in src/lib/week.ts; this file only shows them. Prices are
   US averages or marked estimates, and every total says "about". */
import React, { useState, useEffect, useMemo } from 'react';
import { CalendarRange, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Check, Clock, ShoppingCart, Settings2 } from 'lucide-react';
import { T, MACROS, MK, display, mono } from './tokens';
import { Label, Modal, PrimaryBtn, Chip, NumField, CheckToggle } from './App.jsx';
import { num, round, calsFrom, todayISO, addDays, fmtDate } from '../lib/engine';
import { slotsOf } from '../lib/reminders';
import { trackOnce } from '../lib/track';
import {
  buildWeek, swapMeal, budgetLine, plateFacts, lastWeekIds, materialize, toPlanEntries, toGroceryRows,
  PRIORITIES, APPLIANCES, NEVER_GROUPS, DEFAULT_KITCHEN, AISLES, WEEK_FOODS,
} from '../lib/week';
import { RECIPE_BY_ID } from '../lib/week-recipes';
import { foodNamed } from '../lib/week-foods';

const BUDGETS = [75, 100, 125, 150];
/** When no targets are set yet: a plain 2,000 kcal day, said out loud. */
const FALLBACK_GOALS = { protein: 125, carbs: 225, fat: 67 };
const TAG_LABEL = { protein: 'High protein', quick: 'Quick', budget: 'Budget', plant: 'Plant-forward', comfort: 'Comfort' };

const money = (n) => `$${(Math.round(n * 10) / 10).toFixed(2)}`;
const halves = (n) => { const r = Math.round(n * 2) / 2; const w = Math.floor(r); return r % 1 ? `${w ? w : ''}½` : String(w); };
const shopName = (name) => String(name).replace(/ \((cooked)\)$/i, '');
const toggle = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
const goalsOk = (g) => calsFrom(g?.protein, g?.carbs, g?.fat) > 0;

/* ---------------- one ingredient line ---------------- */
function ingredientLine(name, amount) {
  const f = foodNamed(name);
  if (!f) return { what: name, note: '' };
  if (f.unit === 'serving') {
    const n = Math.max(1, Math.round(amount));
    return { what: `${Math.abs(amount - n) > 0.05 ? 'about ' : ''}${n} ${n === 1 ? f.name.toLowerCase() : `${f.name.toLowerCase()}s`}`, note: '' };
  }
  const g = amount >= 10 ? Math.round(amount / 5) * 5 : Math.max(1, Math.round(amount));
  if (f.each) return { what: `${halves(amount / f.each)} ${f.name.toLowerCase()}${amount / f.each > 1 ? 's' : ''}`, note: `${Math.round(amount)} g` };
  const label = shopName(f.name).toLowerCase();
  if (f.basis === 'cooked' && Math.abs(f.buy.yield - 1) > 0.02) {
    const raw = Math.round(amount / f.buy.yield / 5) * 5;
    const grain = f.category === 'Grains' || /lentil/i.test(f.name);
    return { what: `${g} g ${label}`, note: `cooked weight, about ${raw} g ${grain ? 'dry' : 'raw'}` };
  }
  if (f.basis === 'drained') return { what: `${g} g ${label.replace(/ \(cooked\)$/, '')}`, note: 'drained' };
  return { what: `${g} g ${label}`, note: '' };
}

/* ---------------- the recipe card ---------------- */
function RecipeCard({ recipeId, scale = 1 }) {
  const r = RECIPE_BY_ID.get(recipeId);
  const f = plateFacts(recipeId);
  if (!r || !f) return <div className="text-xs" style={{ color: T.faint }}>This recipe is no longer in the library.</div>;
  const s = num(scale) || 1;
  const m = { protein: f.macros.protein * s, carbs: f.macros.carbs * s, fat: f.macros.fat * s };
  return (
    <div data-testid="recipe-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2 text-xs" style={{ color: T.muted }}>
        <span className="flex items-center gap-1"><Clock size={12} /> {r.prep} min prep{r.cook ? ` · ${r.cook} min cook` : ''}{r.wait ? ` · ${r.wait}` : ''}</span>
        <span>{r.needs.length ? r.needs.map((a) => APPLIANCES.find((x) => x.id === a)?.label).join(' + ') : 'No cooking'}</span>
      </div>
      <div className="rounded-lg px-2.5 py-2 mb-2" style={{ background: T.panel2 }}>
        <div className="flex items-center justify-between" style={{ ...mono, fontSize: 12 }}>
          {MK.map((k) => <span key={k} style={{ color: MACROS[k].color }}>{Math.round(m[k])}g {k}</span>)}
          <span style={{ color: T.text, fontWeight: 700 }}>{Math.round(calsFrom(m.protein, m.carbs, m.fat))} kcal</span>
        </div>
        <div className="text-xs mt-1" style={{ color: T.faint }}>
          Per plate{s !== 1 ? ` (${s}× the recipe)` : ''} · about {money(f.usd * s)} a plate{f.estimate ? ', partly estimated' : ''}
        </div>
      </div>
      {f.tags.length > 0 && <div className="flex flex-wrap gap-1 mb-2">{f.tags.map((t) => <span key={t} style={{ fontSize: 10, color: T.lime, background: T.limeDim, borderRadius: 6, padding: '2px 6px', fontWeight: 700 }}>{TAG_LABEL[t]}</span>)}</div>}
      <Label style={{ marginBottom: 4 }}>Ingredients</Label>
      <ul className="mb-2" style={{ fontSize: 13, lineHeight: 1.55, color: T.text }}>
        {r.items.map(([name, amt]) => {
          const l = ingredientLine(name, amt * s);
          return <li key={name}>· {l.what}{l.note && <span style={{ color: T.faint }}> ({l.note})</span>}</li>;
        })}
        <li style={{ color: T.faint }}>· salt and pepper</li>
      </ul>
      <Label style={{ marginBottom: 4 }}>Steps</Label>
      <ol style={{ fontSize: 13, lineHeight: 1.55, color: T.muted, paddingLeft: 18, listStyle: 'decimal' }}>
        {r.steps.map((st, i) => <li key={i} style={{ marginBottom: 4 }}>{st}</li>)}
      </ol>
      {s !== 1 && <div className="text-xs mt-1" style={{ color: T.faint }}>Amounts above are already scaled to this plate.</div>}
    </div>
  );
}

export function LibRecipeModal({ open, onClose, recipeId, scale }) {
  const r = RECIPE_BY_ID.get(recipeId);
  return (
    <Modal open={open} onClose={onClose} title={r ? r.name : 'Recipe'} icon={<span style={{ fontSize: 16 }}>{r ? r.emoji : '🍽️'}</span>} maxW={480}>
      <RecipeCard recipeId={recipeId} scale={scale} />
    </Modal>
  );
}

/* ---------------- the questions, once ---------------- */
function Questions({ answers, setAnswers, onBuild, firstTime }) {
  const [custom, setCustom] = useState(answers.budget != null && !BUDGETS.includes(answers.budget) ? String(answers.budget) : '');
  const [showFoods, setShowFoods] = useState((answers.never || []).some((n) => !NEVER_GROUPS.some((g) => g.id === n)));
  const set = (patch) => setAnswers((a) => ({ ...a, ...patch }));
  const foods = useMemo(() => [...WEEK_FOODS].sort((a, b) => a.name.localeCompare(b.name)), []);
  return (
    <div data-testid="week-questions">
      <div className="text-xs mb-3" style={{ color: T.muted, lineHeight: 1.55 }}>
        {firstTime ? 'Four quick questions, asked once. ' : ''}Then you get a week of meals for your targets and one shopping list with an estimated total. You can change these answers any time.
      </div>
      <Label>Weekly grocery budget</Label>
      <div className="flex flex-wrap gap-1.5 mt-1.5 mb-1.5">
        <Chip active={answers.budget == null} onClick={() => { set({ budget: null }); setCustom(''); }}>No budget</Chip>
        {BUDGETS.map((b) => <Chip key={b} active={answers.budget === b} onClick={() => { set({ budget: b }); setCustom(''); }}>${b}</Chip>)}
      </div>
      <div className="flex items-center gap-2 mb-4">
        <span className="text-xs" style={{ color: T.faint }}>Other amount $</span>
        <div style={{ width: 90 }}><NumField value={custom} onChange={(v) => { setCustom(v); set({ budget: num(v) > 0 ? Math.round(num(v)) : null }); }} placeholder="e.g. 90" align="center" /></div>
      </div>

      <Label>What matters most</Label>
      <div className="flex flex-wrap gap-1.5 mt-1.5 mb-1">
        {PRIORITIES.map((p) => <Chip key={p.id} active={(answers.priorities || []).includes(p.id)} onClick={() => set({ priorities: toggle(answers.priorities || [], p.id) })}>{p.label}</Chip>)}
      </div>
      <div className="text-xs mb-4" style={{ color: T.faint }}>Pick any. The week leans toward them; your targets still come first.</div>

      <Label>Never include</Label>
      <div className="flex flex-wrap gap-1.5 mt-1.5 mb-1.5">
        {NEVER_GROUPS.map((g) => <Chip key={g.id} active={(answers.never || []).includes(g.id)} onClick={() => set({ never: toggle(answers.never || [], g.id) })}>{g.label}</Chip>)}
      </div>
      <button onClick={() => setShowFoods((v) => !v)} className="text-xs mb-2 flex items-center gap-1" style={{ color: T.muted, fontWeight: 600 }}>
        <ChevronDown size={13} style={{ transform: showFoods ? 'rotate(180deg)' : 'none' }} /> Specific foods
      </button>
      {showFoods && (
        <div className="flex flex-wrap gap-1.5 mb-2 p-2 rounded-xl" style={{ background: T.bg, border: `1px solid ${T.border}`, maxHeight: 180, overflow: 'auto' }}>
          {foods.map((f) => <Chip key={f.name} active={(answers.never || []).includes(f.name)} onClick={() => set({ never: toggle(answers.never || [], f.name) })}>{shopName(f.name)}</Chip>)}
        </div>
      )}
      <div className="mb-4" />

      <Label>Your kitchen</Label>
      <div className="flex flex-wrap gap-1.5 mt-1.5 mb-2">
        {APPLIANCES.map((a) => <Chip key={a.id} active={(answers.kitchen || []).includes(a.id)} onClick={() => set({ kitchen: toggle(answers.kitchen || [], a.id) })}>{a.label}</Chip>)}
      </div>
      <div className="mb-4"><CheckToggle checked={!!answers.basics} onToggle={() => set({ basics: !answers.basics })} label="I already have olive oil, butter, honey, peanut butter and basic spices" /></div>

      <PrimaryBtn onClick={onBuild} full><CalendarRange size={15} /> Build my week</PrimaryBtn>
    </div>
  );
}

/* ---------------- the week ---------------- */
export function WeekPlanner({ open, onClose, settings, setSettings, goals, meals, plan, setPlan, recipes, setRecipes, foods, setFoods, pantry, groceries, setGroceries, idFn, onSaved, firstRun }) {
  const remembered = settings.week || null;
  const [answers, setAnswers] = useState(() => ({
    budget: remembered?.budget ?? null,
    priorities: remembered?.priorities || [],
    never: remembered?.never || [],
    kitchen: remembered?.kitchen || DEFAULT_KITCHEN,
    basics: !!remembered?.basics,
  }));
  const [step, setStep] = useState(remembered?.asked ? 'week' : 'ask');
  const defaultStart = useMemo(() => {
    const today = todayISO();
    const ours = (plan || []).filter((e) => e && e.source === 'week' && e.date >= today).map((e) => e.date).sort();
    return ours.length ? addDays(ours[ours.length - 1], 1) : today;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [start, setStart] = useState(defaultStart);
  const [week, setWeek] = useState(null);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState('');
  const [openCard, setOpenCard] = useState(null);
  const [seen, setSeen] = useState({});
  const [swapNote, setSwapNote] = useState({});
  const [listOpen, setListOpen] = useState(true);
  const usingFallback = !goalsOk(goals);
  const targets = usingFallback ? FALLBACK_GOALS : { protein: num(goals.protein), carbs: num(goals.carbs), fat: num(goals.fat) };
  const slotLabel = (id) => { const m = (meals || []).find((x) => x.id === id); return m ? `${m.emoji || ''} ${m.label}`.trim() : id; };

  const build = (a = answers, s = start) => {
    setBuilding(true); setError(''); setOpenCard(null); setSeen({}); setSwapNote({});
    setTimeout(() => {
      try {
        const w = buildWeek({
          goals: targets, slots: slotsOf(meals), startDate: s, days: 7,
          budget: a.budget, priorities: a.priorities, never: a.never, kitchen: a.kitchen, basics: a.basics,
          // what you already have: the pantry, plus list items ticked as bought but not yet moved there
          pantry: [...(pantry || []), ...(groceries || []).filter((g) => g && g.checked)], lastWeek: lastWeekIds(plan, recipes, s),
        });
        setWeek(w);
      } catch (e) {
        setWeek(null);
        setError(`The week could not be built: ${e && e.message ? e.message : 'unknown error'}.`);
      }
      setBuilding(false);
    }, 30);
  };
  useEffect(() => { if (open && step === 'week' && !week && !building) build(); }, [open, step]); // eslint-disable-line react-hooks/exhaustive-deps

  const onBuild = () => {
    setSettings((st) => ({ ...st, week: { ...answers, asked: true } }));
    setStep('week');
    build(answers, start);
  };
  const shift = (d) => { const s = addDays(start, d); setStart(s); build(answers, s); };
  const swap = (i) => {
    if (!week) return;
    const ex = seen[i] || [];
    let next = swapMeal(week, i, ex);
    let note = '';
    if (!next && ex.length) { next = swapMeal(week, i, []); note = 'That was every dish that fits this meal; starting over.'; }
    if (!next) { setSwapNote((n) => ({ ...n, [i]: 'Nothing else fits this meal with your answers.' })); return; }
    setSeen((sn) => ({ ...sn, [i]: [...(note ? [] : ex), week.meals[i].recipeId] }));
    setSwapNote((n) => ({ ...n, [i]: note }));
    setWeek(next);
  };
  const toggleBasics = () => { const a = { ...answers, basics: !answers.basics }; setAnswers(a); setSettings((st) => ({ ...st, week: { ...a, asked: true } })); build(a, start); };

  const save = () => {
    if (!week) return;
    const m = materialize(week, { foods, recipes, idFn });
    const newFoods = m.foods.filter((f) => !foods.some((x) => x.id === f.id));
    const newRecipes = m.recipes.filter((r) => !recipes.some((x) => x.id === r.id));
    if (newFoods.length) setFoods((fs) => [...newFoods, ...fs]);
    if (newRecipes.length) setRecipes((rs) => [...newRecipes, ...rs]);
    const end = week.dates[week.dates.length - 1];
    const entries = toPlanEntries(week, m.recipeIdFor).map((e) => ({ id: idFn(), ...e }));
    setPlan((p) => [...p.filter((e) => e.date < week.start || e.date > end), ...entries]);
    const rows = toGroceryRows(week, idFn);
    setGroceries((gs) => [...gs.filter((g) => !(g.source === 'week' && g.weekOf === week.start && !g.checked)), ...rows]);
    setSettings((st) => ({ ...st, week: { ...answers, asked: true } }));
    trackOnce('first_plan');
    onSaved && onSaved(week.start);
  };

  const basisCounts = useMemo(() => {
    const c = { bls: 0, ers: 0, estimate: 0 };
    (week?.list.rows || []).forEach((r) => { c[r.basis] += 1; });
    return c;
  }, [week]);
  const avg = useMemo(() => {
    if (!week) return null;
    const n = week.daily.length || 1;
    const t = week.daily.reduce((a, d) => ({ kcal: a.kcal + d.kcal, protein: a.protein + d.macros.protein }), { kcal: 0, protein: 0 });
    return { kcal: t.kcal / n, protein: t.protein / n };
  }, [week]);
  const end = week ? week.dates[week.dates.length - 1] : addDays(start, 6);

  return (
    <Modal open={open} onClose={onClose} title="Plan my week" icon={<CalendarRange size={16} style={{ color: T.lime }} />} maxW={480}>
      {step === 'ask' ? (
        <Questions answers={answers} setAnswers={setAnswers} onBuild={onBuild} firstTime={!remembered?.asked} />
      ) : (
        <div data-testid="week-result">
          {/* which week */}
          <div className="flex items-center justify-between mb-2">
            <button onClick={() => shift(-7)} className="rounded-lg p-1.5" style={{ color: T.muted, border: `1px solid ${T.border}` }} aria-label="Week before"><ChevronLeft size={15} /></button>
            <div className="text-sm" style={{ fontWeight: 700 }}>{fmtDate(start, { weekday: 'short', month: 'short', day: 'numeric' })} – {fmtDate(end, { weekday: 'short', month: 'short', day: 'numeric' })}</div>
            <button onClick={() => shift(7)} className="rounded-lg p-1.5" style={{ color: T.muted, border: `1px solid ${T.border}` }} aria-label="Week after"><ChevronRight size={15} /></button>
          </div>
          <button onClick={() => setStep('ask')} className="flex items-center gap-1 text-xs mb-3" style={{ color: T.muted, fontWeight: 600 }}><Settings2 size={12} /> Change my answers</button>

          {usingFallback && (
            <div className="rounded-xl p-3 mb-3 text-xs" style={{ background: 'rgba(255,122,69,0.1)', border: '1px solid rgba(255,122,69,0.4)', color: T.muted, lineHeight: 1.55 }}>
              No daily targets yet, so this week aims at a plain 2,000 kcal day with 125 g protein. Set your targets in <b style={{ color: T.text }}>Coach</b> for a week built for you.
            </div>
          )}
          {building && <div className="text-sm py-8 text-center" style={{ color: T.muted }} data-testid="week-building">Building your week…</div>}
          {error && <div className="text-xs mb-3" style={{ color: T.orange }}>{error}</div>}

          {!building && week && (
            <>
              {/* the money and the fit, up top */}
              <div className="rounded-xl p-3 mb-3" style={{ background: T.bg, border: `1px solid ${T.borderHi}` }}>
                <div data-testid="week-budget-line" style={{ ...display, fontSize: 22, lineHeight: 1.1, color: week.budget.fits === false ? T.orange : T.lime }}>{budgetLine(week.budget)}</div>
                <div className="text-xs mt-1" style={{ color: T.faint }}>
                  for {week.list.rows.length} item{week.list.rows.length === 1 ? '' : 's'} · US average prices{basisCounts.estimate ? `, ${basisCounts.estimate} estimated` : ''}
                </div>
                {avg && (
                  <div className="text-xs mt-2" style={{ ...mono, color: T.muted }}>
                    ~{Math.round(avg.kcal)} kcal and {Math.round(avg.protein)} g protein a day · target {Math.round(calsFrom(targets.protein, targets.carbs, targets.fat))} / {Math.round(targets.protein)} g
                  </div>
                )}
              </div>
              {week.notes.map((n) => <div key={n} className="text-xs mb-2" style={{ color: T.orange, lineHeight: 1.5 }}>{n}</div>)}

              {/* day by day */}
              <div className="flex flex-col gap-2 mb-4">
                {week.dates.map((d, di) => {
                  const day = week.daily[di];
                  return (
                    <div key={d} className="rounded-xl p-2.5" style={{ background: T.bg, border: `1px solid ${T.border}` }} data-testid="week-day">
                      <div className="flex items-center justify-between mb-1">
                        <Label style={{ color: T.muted }}>{fmtDate(d, { weekday: 'long', month: 'short', day: 'numeric' })}</Label>
                        <span style={{ ...mono, fontSize: 11, color: T.faint }}>{Math.round(day.kcal)} kcal · {Math.round(day.macros.protein)}g P</span>
                      </div>
                      {week.meals.map((m, i) => (m.date !== d ? null : (
                        <div key={i} className="mt-1.5" data-testid="week-meal" data-recipe={m.recipeId || ''}>
                          <div className="flex items-center gap-2">
                            <button onClick={() => setOpenCard(openCard === i ? null : i)} className="flex-1 min-w-0 text-left" disabled={!m.recipeId}>
                              <div className="text-xs" style={{ color: T.faint }}>{slotLabel(m.slot)}</div>
                              <div className="text-sm line-clamp-2" style={{ fontWeight: 600, color: m.recipeId ? T.text : T.faint, lineHeight: 1.3 }}>
                                {m.recipeId ? <>{m.emoji} {m.name}</> : 'Nothing fits this meal'}
                                {m.recipeId && m.scale !== 1 && <span style={{ ...mono, fontSize: 11, color: T.faint, fontWeight: 500 }}> ×{m.scale}</span>}
                              </div>
                            </button>
                            {m.recipeId && <span style={{ ...mono, fontSize: 11, color: T.faint, width: 44, textAlign: 'right' }}>{Math.round(m.kcal)}</span>}
                            {m.recipeId && (
                              <button onClick={() => swap(i)} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs shrink-0" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 700 }}>
                                <RefreshCw size={11} /> Swap
                              </button>
                            )}
                          </div>
                          {swapNote[i] && <div className="text-xs mt-1" style={{ color: T.faint }}>{swapNote[i]}</div>}
                          {openCard === i && m.recipeId && (
                            <div className="rounded-lg p-2.5 mt-1.5" style={{ background: T.panel, border: `1px solid ${T.borderHi}` }}>
                              <RecipeCard recipeId={m.recipeId} scale={m.scale} />
                            </div>
                          )}
                        </div>
                      )))}
                    </div>
                  );
                })}
              </div>

              {/* one shopping list, by aisle */}
              <button onClick={() => setListOpen((v) => !v)} className="w-full flex items-center justify-between mb-2">
                <span className="flex items-center gap-2"><ShoppingCart size={15} style={{ color: T.lime }} /><Label>Shopping list · {week.list.rows.length} items</Label></span>
                <ChevronDown size={16} style={{ color: T.faint, transform: listOpen ? 'rotate(180deg)' : 'none' }} />
              </button>
              {listOpen && (
                <div data-testid="week-list" className="mb-3">
                  {week.list.byAisle.map(([aisle, rows]) => (
                    <div key={aisle} className="mb-2" data-testid="week-aisle" data-aisle={aisle}>
                      <div className="px-1 mb-1"><Label>{AISLES.find((a) => a.id === aisle)?.label}</Label></div>
                      {rows.map((r) => (
                        <div key={r.name} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg mb-1" style={{ background: T.bg, border: `1px solid ${T.border}` }}>
                          <div className="min-w-0">
                            <div className="text-sm truncate" style={{ fontWeight: 600 }}>{shopName(r.name)}</div>
                            <div className="text-xs" style={{ color: T.faint }}>{r.buyLabel}</div>
                          </div>
                          <div className="text-right shrink-0" style={{ ...mono, fontSize: 12, color: T.muted }}>
                            ~{money(r.usd)}{r.basis === 'estimate' && <span style={{ fontSize: 9, color: T.orange, marginLeft: 4 }}>est.</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                  <div className="flex items-center justify-between px-1 pt-2 mt-1" style={{ borderTop: `1px solid ${T.border}` }}>
                    <Label>Total</Label>
                    <span data-testid="week-total" style={{ ...mono, fontSize: 14, fontWeight: 700, color: T.text }}>about ${Math.round(week.list.total)}</span>
                  </div>
                  {week.list.fromPantry.length > 0 && (
                    <div className="text-xs mt-2" style={{ color: T.muted, lineHeight: 1.5 }}>
                      Already have (pantry or ticked off): {week.list.fromPantry.map((p) => `${shopName(p.name)} ${p.unitLabel === 'g' ? `${Math.round(p.qty)} g` : `×${round(p.qty)}`}`).join(', ')}.
                    </div>
                  )}
                  {week.list.assumed.length > 0 && (
                    <div className="text-xs mt-2" style={{ color: T.muted, lineHeight: 1.5 }}>Not on the list, as you have them: {week.list.assumed.map((n) => shopName(n).toLowerCase()).join(', ')}.</div>
                  )}
                  {week.list.staples > 0 && (
                    <div className="text-xs mt-2" style={{ color: T.muted, lineHeight: 1.5 }}>
                      About ${Math.round(week.list.staples)} of this is cupboard basics that last well past a week.{' '}
                      <button onClick={toggleBasics} style={{ color: T.lime, fontWeight: 700 }}>I already have them</button>
                    </div>
                  )}
                  <div className="text-xs mt-2" style={{ color: T.faint, lineHeight: 1.5 }}>
                    Prices are US averages from the Bureau of Labor Statistics (November 2026) and USDA (2023); items marked est. are our estimates where no public average exists. Your store's prices will differ. Salt and pepper are assumed.
                  </div>
                </div>
              )}

              <PrimaryBtn onClick={save} full><Check size={15} /> Save this week</PrimaryBtn>
              <div className="text-xs mt-2" style={{ color: T.faint, lineHeight: 1.5 }}>
                Puts these meals in your plan for {fmtDate(week.start, { month: 'short', day: 'numeric' })}–{fmtDate(end, { month: 'short', day: 'numeric' })}, replacing anything already planned for those days, and adds the {week.list.rows.length} items to your shopping list.
              </div>
              {firstRun && <button onClick={onClose} className="w-full text-xs mt-2 py-1.5" style={{ color: T.faint }}>Not now</button>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

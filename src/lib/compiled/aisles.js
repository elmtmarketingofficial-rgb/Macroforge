/* GENERATED from src/lib/aisles.ts by scripts/compile-week.mjs. Do not edit:
   change the TypeScript and run `npm run compile:week`. test/week-compiled.test.ts
   fails if this file and the TypeScript ever differ. */
/* Store aisles, for walking the shopping list in the order a supermarket is
   laid out. Rows from "Plan my week for me" carry their own aisle; every
   other row (typed, scanned, from a trainer, from the other planner) only has
   the app's grocery category, which maps onto an aisle here. The category is
   never changed: trainers and assistants read it. */
export const AISLES = [
    { id: 'produce', label: 'Produce' },
    { id: 'meat', label: 'Meat & seafood' },
    { id: 'dairy', label: 'Dairy & eggs' },
    { id: 'bakery', label: 'Bakery' },
    { id: 'pantry', label: 'Pantry' },
    { id: 'frozen', label: 'Frozen' },
    { id: 'other', label: 'Other' },
];
const IDS = new Set(AISLES.map((a) => a.id));
const BY_CATEGORY = {
    Produce: 'produce', Protein: 'meat', 'Dairy & Eggs': 'dairy', Grains: 'pantry',
    Pantry: 'pantry', Frozen: 'frozen', Snacks: 'pantry', Beverages: 'other', Other: 'other',
};
export const aisleForCategory = (category) => BY_CATEGORY[String(category)] || 'other';
/** The aisle a list row belongs in: its own, if it has a valid one, else its category's. */
export const aisleOf = (row) => row && IDS.has(String(row.aisle)) ? row.aisle : aisleForCategory(row && row.category);
/** Rows grouped by aisle in store order, unchecked first within each aisle. */
export function groupByAisle(rows) {
    const map = new Map();
    [...rows].sort((a, b) => (!!a.checked === !!b.checked ? 0 : a.checked ? 1 : -1))
        .forEach((r) => { const a = aisleOf(r); map.set(a, [...(map.get(a) || []), r]); });
    return AISLES.filter((a) => map.has(a.id)).map((a) => [a.id, a.label, map.get(a.id)]);
}

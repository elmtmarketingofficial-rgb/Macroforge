/* Store aisles, for walking the shopping list in the order a supermarket is
   laid out. Rows from "Plan my week for me" carry their own aisle; every
   other row (typed, scanned, from a trainer, from the other planner) only has
   the app's grocery category, which maps onto an aisle here. The category is
   never changed: trainers and assistants read it. */

export type Aisle = 'produce' | 'meat' | 'dairy' | 'bakery' | 'pantry' | 'frozen' | 'other';

export const AISLES: { id: Aisle; label: string }[] = [
  { id: 'produce', label: 'Produce' },
  { id: 'meat', label: 'Meat & seafood' },
  { id: 'dairy', label: 'Dairy & eggs' },
  { id: 'bakery', label: 'Bakery' },
  { id: 'pantry', label: 'Pantry' },
  { id: 'frozen', label: 'Frozen' },
  { id: 'other', label: 'Other' },
];
const IDS = new Set<string>(AISLES.map((a) => a.id));

const BY_CATEGORY: Record<string, Aisle> = {
  Produce: 'produce', Protein: 'meat', 'Dairy & Eggs': 'dairy', Grains: 'pantry',
  Pantry: 'pantry', Frozen: 'frozen', Snacks: 'pantry', Beverages: 'other', Other: 'other',
};
export const aisleForCategory = (category: any): Aisle => BY_CATEGORY[String(category)] || 'other';

/** The aisle a list row belongs in: its own, if it has a valid one, else its category's. */
export const aisleOf = (row: { aisle?: any; category?: any } | null | undefined): Aisle =>
  row && IDS.has(String(row.aisle)) ? (row.aisle as Aisle) : aisleForCategory(row && row.category);

/** Rows grouped by aisle in store order, unchecked first within each aisle. */
export function groupByAisle<R extends { aisle?: any; category?: any; checked?: any }>(rows: R[]): [Aisle, string, R[]][] {
  const map = new Map<Aisle, R[]>();
  [...rows].sort((a, b) => (!!a.checked === !!b.checked ? 0 : a.checked ? 1 : -1))
    .forEach((r) => { const a = aisleOf(r); map.set(a, [...(map.get(a) || []), r]); });
  return AISLES.filter((a) => map.has(a.id)).map((a) => [a.id, a.label, map.get(a.id) as R[]]);
}

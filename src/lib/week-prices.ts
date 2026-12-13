/* What each food costs, for the week's shopping total and the cost of a plate.

   Every row keeps the figure as its source published it (price, and the
   amount that price buys), so it can be checked against the source; the
   per-100 g or per-item price is computed from that, never typed in.

   Sources, in order of preference:
   - 'bls': US Bureau of Labor Statistics, Average Price Data, U.S. city
     average, November 2026 (read 12 Dec 2026 from api.bls.gov; item names as
     printed in BLS's average retail food price table).
   - 'ers': USDA Economic Research Service, Fruit and Vegetable Prices, 2023
     data (average retail price per pound, Circana scanner data; file updated
     9 Dec 2025). Older than BLS and not adjusted for inflation since.
   - 'estimate': no public US average exists for the item (BLS does not track
     it, or the series ended). A typical US supermarket shelf price, written
     here as an estimate in December 2026 and shown in the app as one. */

export type PriceBasis = 'bls' | 'ers' | 'estimate';

export type PriceRow = {
  food: string;                 // WeekFood name
  usd: number;                  // price as published (or estimated)
  grams?: number;               // what that price buys, in grams as sold...
  count?: number;               // ...or in items (eggs)
  unit: string;                 // the published unit, for display
  basis: PriceBasis;
  source: string;
  period: string;
};

const LB = 453.6;
const GAL_MILK_G = 3785.4 * 1.031; // a US gallon of whole milk (1.031 g/ml, SR Legacy 1 cup = 244 g)

const bls = (food: string, usd: number, id: string, item: string, grams?: number, count?: number): PriceRow =>
  ({ food, usd, grams, count, unit: item.replace(/^.*?, (per .*)$/, '$1'), basis: 'bls', source: `BLS ${id} ${item}, U.S. city average`, period: 'Nov 2026' });
const ers = (food: string, usdPerLb: number, item: string): PriceRow =>
  ({ food, usd: usdPerLb, grams: LB, unit: 'per lb', basis: 'ers', source: `USDA ERS Fruit and Vegetable Prices, ${item}`, period: '2023' });
const est = (food: string, usd: number, grams: number, unit: string): PriceRow =>
  ({ food, usd, grams, unit, basis: 'estimate', source: 'Estimate: typical US supermarket price, no public average found', period: 'Dec 2026' });

export const PRICE_ROWS: PriceRow[] = [
  /* BLS Average Price Data, November 2026 */
  bls('White rice (cooked)', 1.115, 'APU0000701312', 'Rice, white, long grain, uncooked, per lb. (453.6 gm)', LB),
  bls('Pasta (cooked)', 1.398, 'APU0000701322', 'Spaghetti and macaroni, per lb. (453.6 gm)', LB),
  bls('Ground beef 90/10', 8.320, 'APU0000703113', 'Ground beef, lean and extra lean, per lb. (453.6 gm)', LB),
  bls('Sirloin steak', 13.934, 'APU0000703613', 'Steak, sirloin, USDA Choice, boneless, per lb. (453.6 gm)', LB),
  bls('Pork chop', 4.630, 'APU0000704212', 'Chops, boneless, per lb. (453.6 gm)', LB),
  bls('Chicken breast', 4.021, 'APU0000FF1101', 'Chicken breast, boneless, per lb. (453.6 gm)', LB),
  bls('Egg', 2.301, 'APU0000708111', 'Eggs, grade A, large, per doz.', undefined, 12),
  bls('Whole milk', 4.187, 'APU0000709112', 'Milk, fresh, whole, fortified, per gal. (3.8 lit)', GAL_MILK_G),
  bls('Cheddar cheese', 5.783, 'APU0000710212', 'Cheddar cheese, natural, per lb. (453.6 gm)', LB),
  bls('White potato', 0.957, 'APU0000712112', 'Potatoes, white, per lb. (453.6 gm)', LB),
  bls('Romaine lettuce', 3.750, 'APU0000FL2101', 'Lettuce, romaine, per lb. (453.6 gm)', LB),
  bls('Tomato', 2.532, 'APU0000712311', 'Tomatoes, field grown, per lb. (453.6 gm)', LB),
  bls('Banana', 0.645, 'APU0000711211', 'Bananas, per lb. (453.6 gm)', LB),
  bls('Lemon', 2.138, 'APU0000711412', 'Lemons, per lb. (453.6 gm)', LB),
  bls('Strawberries', 3.526, 'APU0000711415', 'Strawberries, dry pint, per 12 oz. (340.2 gm)', 340.2),
  bls('Butter', 3.727, 'APU0000FS1101', 'Butter, stick, per lb. (453.6 gm)', LB),

  /* USDA ERS, 2023 average retail price per pound */
  ers('Broccoli', 3.023555459, 'Broccoli heads, fresh'),
  ers('Spinach', 4.500420718, 'Spinach eaten raw, fresh'),
  ers('Asparagus', 3.212453364, 'Asparagus, fresh'),
  ers('Green beans', 2.659189993, 'Green beans, fresh'),
  ers('Bell pepper', 1.503334589, 'Green peppers, fresh'),
  ers('Onion', 1.062206305, 'Onions, fresh'),
  ers('Carrots', 1.00554135, 'Carrots, raw whole, fresh'),
  ers('Sweet potato', 1.164626523, 'Sweet potatoes, fresh'),
  ers('Avocado', 2.262402684, 'Avocados, fresh'),
  ers('Apple', 1.86093095, 'Apples, fresh'),
  ers('Blueberries', 5.132473096, 'Blueberries, fresh'),
  ers('Cucumber', 1.092848382, 'Cucumbers with peel, fresh'),
  ers('Mushrooms', 4.154521771, 'Mushrooms, whole, fresh'),
  ers('Zucchini', 1.639076186, 'Zucchini, fresh'),
  ers('Cauliflower', 2.124437278, 'Cauliflower heads, fresh'),
  ers('Pineapple', 0.668427034, 'Pineapple, fresh'),
  ers('Green cabbage', 0.826627116, 'Cabbage, green, fresh'),
  ers('Lentils (cooked)', 1.957697337, 'Lentils, dried'),
  ers('Black beans (cooked)', 1.306312699, 'Black beans, canned'),
  ers('Canned tomatoes', 1.208159726, 'Tomatoes, canned'),
  ers('Frozen berries', 4.448419152, 'Berries, mixed, frozen'),
  ers('Frozen peas', 2.191018173, 'Green peas, frozen'),

  /* Estimates: no matching BLS or ERS average found for these (peanut butter
     APU0000716141 and canned tuna APU0000707111 exist but publish no 2026 data) */
  est('Chicken thigh', 3.49, LB, 'per lb, boneless skinless'),
  est('Ground turkey', 5.49, LB, 'per lb, 93% lean'),
  est('Salmon', 10.99, LB, 'per lb, farmed fillet'),
  est('Tilapia', 5.99, LB, 'per lb, frozen fillets'),
  est('Shrimp', 9.49, LB, 'per lb, frozen raw peeled'),
  est('Canned tuna', 1.29, 142, 'per 5 oz can'),
  est('Firm tofu', 2.49, 397, 'per 14 oz block'),
  est('Greek yogurt (nonfat)', 5.79, 907, 'per 32 oz tub'),
  est('Cottage cheese', 3.49, LB, 'per 16 oz tub'),
  est('Mozzarella', 3.49, LB / 2, 'per 8 oz block'),
  est('Garlic', 0.6, 35, 'per head'),
  est('Ginger', 4.99, LB, 'per lb'),
  est('Lime', 0.45, 67, 'each'),
  est('Corn tortilla', 1.99, 24 * 12, 'per 12-pack'),
  est('Brown rice (cooked)', 2.89, LB * 2, 'per 2 lb bag, uncooked'),
  est('Quinoa (cooked)', 5.49, LB, 'per lb, uncooked'),
  est('Oats (dry)', 3.69, 510, 'per 18 oz canister'),
  est('Chickpeas (cooked)', 1.29, 448, 'per 15 oz can'),
  est('Olive oil', 9.49, 460, 'per 500 ml bottle'),
  est('Peanut butter', 3.49, LB, 'per 16 oz jar'),
  est('Almonds', 4.99, LB / 2, 'per 8 oz bag'),
  est('Honey', 5.49, 340, 'per 12 oz bottle'),
  est('Ground cumin', 3.79, 57, 'per 2 oz jar'),
  est('Ground cinnamon', 2.99, 57, 'per 2 oz jar'),
  est('Chili powder', 3.29, 57, 'per 2 oz jar'),
  est('Paprika', 3.29, 57, 'per 2 oz jar'),
];

export type Price = PriceRow & {
  per100g?: number;             // dollars per 100 g as sold
  perUnit?: number;             // dollars per item as sold
};

/** Price per 100 g (or per item) as sold, computed from the published figure. */
export const PRICES: Price[] = PRICE_ROWS.map((r) => ({
  ...r,
  ...(r.count ? { perUnit: r.usd / r.count } : { per100g: (r.usd / (r.grams as number)) * 100 }),
}));

const key = (n: string) => n.trim().toLowerCase();
export const PRICE_BY_FOOD = new Map(PRICES.map((p) => [key(p.food), p]));
export const priceOf = (food: string): Price | undefined => PRICE_BY_FOOD.get(key(food));

/** Plain words for where a price comes from, for the screen. */
export const basisLabel = (b: PriceBasis): string =>
  b === 'bls' ? 'US average price (BLS, Nov 2026)' : b === 'ers' ? 'US average price (USDA, 2023)' : 'estimate';

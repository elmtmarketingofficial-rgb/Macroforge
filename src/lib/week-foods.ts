/* The foods "Plan my week for me" cooks with, and how each one is bought.

   Macros: foods already in the starter pack take their numbers from
   STARTER_FOODS (starter.ts) at load time, so the two can never disagree.
   Foods added here carry USDA FoodData Central values (SR Legacy, per 100 g)
   with the FDC id beside them.

   Recipe amounts are in the food's own basis, the same one the app logs in:
   grams for per-100 g foods, a count for per-item foods (an egg). Meats,
   grains and beans are COOKED weights, because that is what the starter pack's
   numbers describe (Chicken breast 31 g protein per 100 g = USDA 171477,
   roasted). The shop buys them raw or dry, so every food says how many recipe
   grams one purchased gram becomes (`yield`) and where that figure comes from:

   - meat and fish: raw protein / cooked protein of the paired SR Legacy records
     (protein is not lost in cooking, so the ratio is the weight change);
   - grains: dry kcal / cooked kcal of the paired SR Legacy records;
   - fruit, vegetables, canned and dried beans: the USDA ERS "preparation yield
     factor" for that item (Fruit and Vegetable Prices, 2023 data), the same
     factor ERS uses to turn a purchased pound into an edible cup. For produce
     usually eaten cooked, ERS's factor includes cooking, so the list errs
     toward a little more than the recipe weighs;
   - anything else: marked `yieldSource: 'estimate'`, or 1 when the food is
     used exactly as sold (milk, cheese, oil, spices). */
import { STARTER_FOODS } from './starter';
import type { Aisle } from './aisles';

export type { Aisle };
/** What a "never include" answer can rule out in one tap. */
export type Group = 'beef' | 'pork' | 'poultry' | 'fish' | 'shellfish' | 'egg' | 'dairy' | 'peanut' | 'treenut' | 'gluten' | 'soy';
/** Groups that make a dish not plant-forward. */
export const MEAT_GROUPS: Group[] = ['beef', 'pork', 'poultry', 'fish', 'shellfish'];

export type WeekFood = {
  name: string;                  // also the key recipes use, and what pantry rows are matched on
  category: string;              // the app's grocery category (CATEGORIES in App.jsx)
  aisle: Aisle;
  unit: 'g100' | 'serving';      // per 100 g, or per item
  protein: number; carbs: number; fat: number; fiber: number; sugar: number;
  fdc?: number;                  // USDA FDC id, for foods added here
  basis: 'cooked' | 'raw' | 'dry' | 'drained' | 'as sold' | 'each';
  each?: number;                 // grams in one item, to show "2 tortillas" beside 48 g
  groups?: Group[];
  buy: {
    yield: number;               // recipe grams (or items) per purchased gram (or item)
    yieldSource: string;
    pack: number;                // purchase step: grams as bought, or a count for per-item foods
    packName: [string, string];  // singular, plural — "lb" means show the weight in pounds
    staple?: boolean;            // bought once, lasts well past a week
  };
};

const LB = 453.6;

type Meta = Omit<WeekFood, 'protein' | 'carbs' | 'fat' | 'fiber' | 'sugar' | 'unit'> & {
  unit?: 'g100' | 'serving';
  macros?: { protein: number; carbs: number; fat: number; fiber?: number; sugar?: number };
};

const meat = (yieldv: number, src: string): WeekFood['buy'] =>
  ({ yield: yieldv, yieldSource: src, pack: LB / 2, packName: ['lb', 'lb'] });

const META: Meta[] = [
  /* ---- meat and seafood (cooked weights; bought raw) ---- */
  { name: 'Chicken breast', category: 'Protein', aisle: 'meat', basis: 'cooked', groups: ['poultry'],
    buy: meat(22.5 / 31.02, 'SR Legacy protein, raw 171077 / roasted 171477') },
  { name: 'Chicken thigh', category: 'Protein', aisle: 'meat', basis: 'cooked', groups: ['poultry'],
    buy: meat(19.66 / 24.76, 'SR Legacy protein, raw 173627 / roasted 172388') },
  { name: 'Ground turkey', category: 'Protein', aisle: 'meat', basis: 'cooked', groups: ['poultry'],
    buy: { ...meat(18.73 / 27.1, 'SR Legacy protein, 93% lean raw 172850 / pan-broiled 172851'), pack: LB, packName: ['1 lb pack', '1 lb packs'] } },
  { name: 'Ground beef 90/10', category: 'Protein', aisle: 'meat', basis: 'cooked', groups: ['beef'],
    buy: { ...meat(20 / 28.45, 'SR Legacy protein, raw 174030 / pan-browned 171794'), pack: LB, packName: ['1 lb pack', '1 lb packs'] } },
  { name: 'Sirloin steak', category: 'Protein', aisle: 'meat', basis: 'cooked', groups: ['beef'],
    buy: meat(21.91 / 29.51, 'SR Legacy protein, choice raw 174763 / broiled 173118') },
  { name: 'Pork chop', category: 'Protein', aisle: 'meat', basis: 'cooked', groups: ['pork'],
    buy: meat(23.75 / 30.02, 'SR Legacy protein, boneless loin chop raw 168263 / pan-broiled 168285') },
  { name: 'Salmon', category: 'Protein', aisle: 'meat', basis: 'cooked', groups: ['fish'],
    buy: meat(20.42 / 22.1, 'SR Legacy protein, Atlantic farmed raw 175167 / cooked 175168') },
  { name: 'Tilapia', category: 'Protein', aisle: 'frozen', basis: 'cooked', groups: ['fish'],
    buy: meat(20.08 / 26.15, 'SR Legacy protein, raw 175176 / cooked 175177') },
  { name: 'Shrimp', category: 'Protein', aisle: 'frozen', basis: 'cooked', groups: ['shellfish'],
    buy: { ...meat(20.1 / 23.98, 'SR Legacy protein, raw 175179 / cooked 175180 (bought peeled)'), pack: LB, packName: ['1 lb bag', '1 lb bags'] } },
  { name: 'Canned tuna', category: 'Protein', aisle: 'pantry', basis: 'drained', groups: ['fish'],
    // a 5 oz can drains to about 4 oz: label weights, not a USDA figure
    buy: { yield: 113 / 142, yieldSource: 'estimate', pack: 142, packName: ['5 oz can', '5 oz cans'] } },
  { name: 'Firm tofu', category: 'Protein', aisle: 'produce', basis: 'as sold', groups: ['soy'], fdc: 172448,
    macros: { protein: 9.04, carbs: 2.85, fat: 4.17, fiber: 0.9, sugar: 0.6 },
    buy: { yield: 1, yieldSource: 'used as sold', pack: 397, packName: ['14 oz block', '14 oz blocks'] } },

  /* ---- dairy and eggs ---- */
  { name: 'Egg', category: 'Dairy & Eggs', aisle: 'dairy', unit: 'serving', basis: 'each', groups: ['egg'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: 12, packName: ['dozen', 'dozen'] } },
  { name: 'Greek yogurt (nonfat)', category: 'Dairy & Eggs', aisle: 'dairy', basis: 'as sold', groups: ['dairy'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: 907, packName: ['32 oz tub', '32 oz tubs'] } },
  { name: 'Cottage cheese', category: 'Dairy & Eggs', aisle: 'dairy', basis: 'as sold', groups: ['dairy'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: LB, packName: ['16 oz tub', '16 oz tubs'] } },
  { name: 'Cheddar cheese', category: 'Dairy & Eggs', aisle: 'dairy', basis: 'as sold', groups: ['dairy'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: LB / 2, packName: ['8 oz block', '8 oz blocks'] } },
  { name: 'Mozzarella', category: 'Dairy & Eggs', aisle: 'dairy', basis: 'as sold', groups: ['dairy'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: LB / 2, packName: ['8 oz block', '8 oz blocks'] } },
  { name: 'Whole milk', category: 'Dairy & Eggs', aisle: 'dairy', basis: 'as sold', groups: ['dairy'],
    // half a US gallon (1,892.7 ml) at 1.031 g/ml (SR Legacy whole milk, 1 cup = 244 g)
    buy: { yield: 1, yieldSource: 'used as sold', pack: 1892.7 * 1.031, packName: ['half gallon', 'half gallons'] } },
  { name: 'Butter', category: 'Dairy & Eggs', aisle: 'dairy', basis: 'as sold', groups: ['dairy'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: LB, packName: ['1 lb box', '1 lb boxes'], staple: true } },

  /* ---- produce (raw weights; yields from ERS 2023 unless marked) ---- */
  { name: 'Broccoli', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one bunch: 608 g raw (SR Legacy 170379 portion "1 bunch"), bought with its stalk
    buy: { yield: 0.78, yieldSource: 'ERS 2023, broccoli heads', pack: 608 / 0.78, packName: ['bunch', 'bunches'] } },
  { name: 'Spinach', category: 'Produce', aisle: 'produce', basis: 'raw',
    buy: { yield: 1, yieldSource: 'ERS 2023, spinach eaten raw', pack: 142, packName: ['5 oz bag', '5 oz bags'] } },
  { name: 'Asparagus', category: 'Produce', aisle: 'produce', basis: 'raw',
    buy: { yield: 0.4938, yieldSource: 'ERS 2023, asparagus', pack: LB, packName: ['1 lb bunch', '1 lb bunches'] } },
  { name: 'Green beans', category: 'Produce', aisle: 'produce', basis: 'raw',
    buy: { yield: 0.8466, yieldSource: 'ERS 2023, green beans', pack: LB / 2, packName: ['lb', 'lb'] } },
  { name: 'Bell pepper', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium pepper: 119 g edible (SR Legacy 170427)
    buy: { yield: 0.82, yieldSource: 'ERS 2023, green peppers', pack: 119 / 0.82, packName: ['pepper', 'peppers'] } },
  { name: 'Onion', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium onion: 110 g edible (SR Legacy 170000)
    buy: { yield: 0.9, yieldSource: 'ERS 2023, onions', pack: 110 / 0.9, packName: ['onion', 'onions'] } },
  { name: 'Carrots', category: 'Produce', aisle: 'produce', basis: 'raw',
    buy: { yield: 0.89, yieldSource: 'ERS 2023, carrots raw whole', pack: LB, packName: ['1 lb bag', '1 lb bags'] } },
  { name: 'Sweet potato', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one 5-inch sweet potato: 130 g edible (SR Legacy 168482)
    buy: { yield: 0.8818, yieldSource: 'ERS 2023, sweet potatoes', pack: 130 / 0.8818, packName: ['sweet potato', 'sweet potatoes'] } },
  { name: 'White potato', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium potato: 213 g (SR Legacy 170026)
    buy: { yield: 0.8113, yieldSource: 'ERS 2023, potatoes', pack: 213 / 0.8113, packName: ['potato', 'potatoes'] } },
  { name: 'Avocado', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one avocado: 136 g without skin and seed (SR Legacy 171706)
    buy: { yield: 0.7408, yieldSource: 'ERS 2023, avocados', pack: 136 / 0.7408, packName: ['avocado', 'avocados'] } },
  { name: 'Banana', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium banana: 118 g peeled (SR Legacy 173944)
    buy: { yield: 0.64, yieldSource: 'ERS 2023, bananas', pack: 118 / 0.64, packName: ['banana', 'bananas'] } },
  { name: 'Apple', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium apple: 182 g (SR Legacy 171688)
    buy: { yield: 0.9, yieldSource: 'ERS 2023, apples', pack: 182 / 0.9, packName: ['apple', 'apples'] } },
  { name: 'Blueberries', category: 'Produce', aisle: 'produce', basis: 'raw',
    buy: { yield: 0.95, yieldSource: 'ERS 2023, blueberries', pack: 170, packName: ['6 oz box', '6 oz boxes'] } },
  { name: 'Strawberries', category: 'Produce', aisle: 'produce', basis: 'raw',
    buy: { yield: 0.94, yieldSource: 'ERS 2023, strawberries', pack: 340.2, packName: ['12 oz box', '12 oz boxes'] } },
  { name: 'Tomato', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium tomato: 123 g (SR Legacy 170457)
    buy: { yield: 0.91, yieldSource: 'ERS 2023, tomatoes large round', pack: 123 / 0.91, packName: ['tomato', 'tomatoes'] } },
  { name: 'Cucumber', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one 8-inch cucumber: 301 g (SR Legacy 168409)
    buy: { yield: 0.97, yieldSource: 'ERS 2023, cucumbers with peel', pack: 301 / 0.97, packName: ['cucumber', 'cucumbers'] } },
  { name: 'Romaine lettuce', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one head: 626 g (SR Legacy 169247)
    buy: { yield: 0.94, yieldSource: 'ERS 2023, romaine heads', pack: 626 / 0.94, packName: ['head', 'heads'] } },
  { name: 'Mushrooms', category: 'Produce', aisle: 'produce', basis: 'raw',
    buy: { yield: 0.97, yieldSource: 'ERS 2023, mushrooms whole', pack: LB / 2, packName: ['8 oz box', '8 oz boxes'] } },
  { name: 'Zucchini', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium zucchini: 196 g (SR Legacy 169291)
    buy: { yield: 0.7695, yieldSource: 'ERS 2023, zucchini', pack: 196 / 0.7695, packName: ['zucchini', 'zucchini'] } },
  { name: 'Cauliflower', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one medium head: 588 g (SR Legacy 169986)
    buy: { yield: 0.8926, yieldSource: 'ERS 2023, cauliflower heads', pack: 588 / 0.8926, packName: ['head', 'heads'] } },
  { name: 'Pineapple', category: 'Produce', aisle: 'produce', basis: 'raw',
    // one fruit: 905 g edible (SR Legacy 169124)
    buy: { yield: 0.51, yieldSource: 'ERS 2023, pineapple', pack: 905 / 0.51, packName: ['pineapple', 'pineapples'] } },
  { name: 'Green cabbage', category: 'Produce', aisle: 'produce', basis: 'raw', fdc: 169975,
    macros: { protein: 1.28, carbs: 5.8, fat: 0.1, fiber: 2.5, sugar: 3.2 },
    // one medium head: 908 g (SR Legacy 169975)
    buy: { yield: 0.7788, yieldSource: 'ERS 2023, green cabbage', pack: 908 / 0.7788, packName: ['head', 'heads'] } },
  { name: 'Garlic', category: 'Produce', aisle: 'produce', basis: 'raw', fdc: 169230,
    macros: { protein: 6.36, carbs: 33.06, fat: 0.5, fiber: 2.1, sugar: 1 },
    // a head is about ten 3 g cloves (clove weight: SR Legacy 169230); head weight and peel loss are estimates
    buy: { yield: 0.85, yieldSource: 'estimate', pack: 35, packName: ['head', 'heads'] } },
  { name: 'Ginger', category: 'Produce', aisle: 'produce', basis: 'raw', fdc: 169231,
    macros: { protein: 1.82, carbs: 17.77, fat: 0.75, fiber: 2, sugar: 1.7 },
    buy: { yield: 0.85, yieldSource: 'estimate', pack: 57, packName: ['2 oz piece', '2 oz pieces'] } },
  { name: 'Lemon', category: 'Produce', aisle: 'produce', basis: 'raw', fdc: 167746,
    macros: { protein: 1.1, carbs: 9.32, fat: 0.3, fiber: 2.8, sugar: 2.5 },
    // 58 g of flesh in one lemon (SR Legacy 167746); the peeled share of a whole lemon is an estimate
    buy: { yield: 0.68, yieldSource: 'estimate', pack: 58 / 0.68, packName: ['lemon', 'lemons'] } },
  { name: 'Lime', category: 'Produce', aisle: 'produce', basis: 'raw', fdc: 168155,
    macros: { protein: 0.7, carbs: 10.54, fat: 0.2, fiber: 2.8, sugar: 1.69 },
    // one lime: 67 g edible portion (SR Legacy 168155, "1 fruit (2\" dia)"); recipes use that weight, the peel is not counted
    buy: { yield: 1, yieldSource: 'SR Legacy 168155 portion, edible part of 1 fruit', pack: 67, packName: ['lime', 'limes'] } },

  /* ---- bakery ---- */
  { name: 'Corn tortilla', category: 'Grains', aisle: 'bakery', basis: 'as sold', fdc: 175036, each: 24,
    macros: { protein: 5.7, carbs: 44.64, fat: 2.85, fiber: 6.3, sugar: 0.88 },
    // 24 g per tortilla (SR Legacy 175036); a 12-count pack
    buy: { yield: 1, yieldSource: 'used as sold', pack: 24 * 12, packName: ['12-pack', '12-packs'] } },

  /* ---- pantry ---- */
  { name: 'White rice (cooked)', category: 'Grains', aisle: 'pantry', basis: 'cooked',
    buy: { yield: 365 / 130, yieldSource: 'SR Legacy kcal, raw 168877 / cooked 168878', pack: LB * 2, packName: ['2 lb bag', '2 lb bags'] } },
  { name: 'Brown rice (cooked)', category: 'Grains', aisle: 'pantry', basis: 'cooked',
    buy: { yield: 367 / 123, yieldSource: 'SR Legacy kcal, raw 169703 / cooked 169704', pack: LB * 2, packName: ['2 lb bag', '2 lb bags'] } },
  { name: 'Quinoa (cooked)', category: 'Grains', aisle: 'pantry', basis: 'cooked',
    buy: { yield: 368 / 120, yieldSource: 'SR Legacy kcal, uncooked 168874 / cooked 168917', pack: LB, packName: ['1 lb bag', '1 lb bags'] } },
  { name: 'Pasta (cooked)', category: 'Grains', aisle: 'pantry', basis: 'cooked', groups: ['gluten'],
    buy: { yield: 371 / 158, yieldSource: 'SR Legacy kcal, dry 169736 / cooked 169737', pack: LB, packName: ['1 lb box', '1 lb boxes'] } },
  { name: 'Oats (dry)', category: 'Grains', aisle: 'pantry', basis: 'dry', groups: ['gluten'], // unless sold as certified gluten-free
    buy: { yield: 1, yieldSource: 'used as sold', pack: 510, packName: ['18 oz canister', '18 oz canisters'] } },
  { name: 'Lentils (cooked)', category: 'Pantry', aisle: 'pantry', basis: 'cooked',
    buy: { yield: 2.4692, yieldSource: 'ERS 2023, lentils dried', pack: LB, packName: ['1 lb bag', '1 lb bags'] } },
  { name: 'Black beans (cooked)', category: 'Pantry', aisle: 'pantry', basis: 'drained',
    // a 15.25 oz can (432 g of contents)
    buy: { yield: 0.65, yieldSource: 'ERS 2023, black beans canned', pack: 432, packName: ['15 oz can', '15 oz cans'] } },
  { name: 'Chickpeas (cooked)', category: 'Pantry', aisle: 'pantry', basis: 'drained',
    // SR Legacy: one can drained = 253 g of 448 g contents (173800, 175206)
    buy: { yield: 253 / 448, yieldSource: 'SR Legacy can portions 173800 / 175206', pack: 448, packName: ['15 oz can', '15 oz cans'] } },
  { name: 'Canned tomatoes', category: 'Pantry', aisle: 'pantry', basis: 'as sold', fdc: 170051,
    macros: { protein: 0.79, carbs: 3.47, fat: 0.25, fiber: 1.9, sugar: 2.55 },
    buy: { yield: 1, yieldSource: 'ERS 2023, tomatoes canned', pack: 411, packName: ['14.5 oz can', '14.5 oz cans'] } },
  { name: 'Olive oil', category: 'Pantry', aisle: 'pantry', basis: 'as sold',
    // 500 ml at about 0.92 g/ml
    buy: { yield: 1, yieldSource: 'used as sold', pack: 460, packName: ['500 ml bottle', '500 ml bottles'], staple: true } },
  { name: 'Peanut butter', category: 'Pantry', aisle: 'pantry', basis: 'as sold', groups: ['peanut'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: LB, packName: ['16 oz jar', '16 oz jars'], staple: true } },
  { name: 'Almonds', category: 'Pantry', aisle: 'pantry', basis: 'as sold', groups: ['treenut'],
    buy: { yield: 1, yieldSource: 'used as sold', pack: LB / 2, packName: ['8 oz bag', '8 oz bags'] } },
  { name: 'Honey', category: 'Pantry', aisle: 'pantry', basis: 'as sold',
    buy: { yield: 1, yieldSource: 'used as sold', pack: 340, packName: ['12 oz bottle', '12 oz bottles'], staple: true } },
  { name: 'Ground cumin', category: 'Pantry', aisle: 'pantry', basis: 'as sold', fdc: 170923,
    macros: { protein: 17.81, carbs: 44.24, fat: 22.27, fiber: 10.5, sugar: 2.25 },
    buy: { yield: 1, yieldSource: 'used as sold', pack: 57, packName: ['2 oz jar', '2 oz jars'], staple: true } },
  { name: 'Ground cinnamon', category: 'Pantry', aisle: 'pantry', basis: 'as sold', fdc: 171320,
    macros: { protein: 3.99, carbs: 80.59, fat: 1.24, fiber: 53.1, sugar: 2.17 },
    buy: { yield: 1, yieldSource: 'used as sold', pack: 57, packName: ['2 oz jar', '2 oz jars'], staple: true } },
  { name: 'Chili powder', category: 'Pantry', aisle: 'pantry', basis: 'as sold', fdc: 171319,
    macros: { protein: 13.46, carbs: 49.7, fat: 14.28, fiber: 34.8, sugar: 7.19 },
    buy: { yield: 1, yieldSource: 'used as sold', pack: 57, packName: ['2 oz jar', '2 oz jars'], staple: true } },
  { name: 'Paprika', category: 'Pantry', aisle: 'pantry', basis: 'as sold', fdc: 171329,
    macros: { protein: 14.14, carbs: 53.99, fat: 12.89, fiber: 34.9, sugar: 10.34 },
    buy: { yield: 1, yieldSource: 'used as sold', pack: 57, packName: ['2 oz jar', '2 oz jars'], staple: true } },

  /* ---- frozen ---- */
  { name: 'Frozen berries', category: 'Frozen', aisle: 'frozen', basis: 'as sold',
    buy: { yield: 1, yieldSource: 'ERS 2023, berries mixed frozen', pack: LB, packName: ['1 lb bag', '1 lb bags'] } },
  { name: 'Frozen peas', category: 'Frozen', aisle: 'frozen', basis: 'as sold', fdc: 170016,
    macros: { protein: 5.22, carbs: 13.62, fat: 0.4, fiber: 4.5, sugar: 5 },
    buy: { yield: 0.8924, yieldSource: 'ERS 2023, green peas frozen', pack: LB, packName: ['1 lb bag', '1 lb bags'] } },
];

const key = (n: string) => n.trim().toLowerCase();
const starterByName = new Map(STARTER_FOODS.map((f) => [key(f.name), f]));

/** The week planner's foods, macros resolved. Throws at load if a food is in
 *  neither the starter pack nor carries its own USDA numbers. */
export const WEEK_FOODS: WeekFood[] = META.map((m) => {
  const s = starterByName.get(key(m.name));
  const mac = m.macros || s;
  if (!mac) throw new Error(`week-foods: no macros for ${m.name}`);
  const unit = m.unit || (s?.unit === 'serving' ? 'serving' : 'g100');
  const { macros: _drop, ...rest } = m;
  return {
    ...rest, unit,
    protein: mac.protein, carbs: mac.carbs, fat: mac.fat,
    fiber: mac.fiber ?? 0, sugar: mac.sugar ?? 0,
  };
});

export const FOOD_BY_NAME = new Map(WEEK_FOODS.map((f) => [key(f.name), f]));
export const foodNamed = (name: string): WeekFood | undefined => FOOD_BY_NAME.get(key(name));

/* GENERATED from src/lib/week-recipes.ts by scripts/compile-week.mjs. Do not edit:
   change the TypeScript and run `npm run compile:week`. test/week-compiled.test.ts
   fails if this file and the TypeScript ever differ. */
/* The recipe library behind "Plan my week for me": whole foods only (the
   inverse food pyramid), one plate per recipe, written for this app.

   Amounts are in each food's own basis (week-foods.ts): cooked grams for
   meat, grains and beans, raw grams for produce, a count for eggs. Macros,
   cost and the "high protein", "quick", "budget" and "plant-forward" labels
   are all computed from the foods (week.ts), never written here. "Comfort"
   is the one label that is a judgement, so it is the one set by hand.

   Food safety in the steps follows USDA's safe minimum internal temperatures:
   poultry and ground poultry 165°F (74°C); ground beef 160°F (71°C); steaks
   and chops 145°F (63°C) with a 3-minute rest; fish 145°F or until it flakes;
   shrimp until opaque; eggs until white and yolk are firm. Salt and pepper
   are assumed to be in the cupboard and are not on the shopping list. */
const RICE = 'Cook the rice: simmer it, covered, in about twice its volume of water with a pinch of salt until the water is absorbed, 15 to 18 minutes. Rest it 5 minutes off the heat.';
const BROWN_RICE = 'Cook the brown rice: simmer it, covered, in about twice its volume of water with a pinch of salt until tender, 40 to 45 minutes. Cool any extra quickly and refrigerate it within 2 hours.';
const QUINOA = 'Rinse the quinoa, then simmer it, covered, in twice its volume of water with a pinch of salt for 15 minutes. Rest 5 minutes and fluff with a fork.';
const TORTILLAS = 'Warm the tortillas in a dry frying pan over medium heat, about 30 seconds a side, and keep them wrapped in a clean towel.';
export const WEEK_RECIPES = [
    /* ---------------- breakfast ---------------- */
    {
        id: 'berry-yogurt-bowl', name: 'Berry Yogurt Bowl', emoji: '🫐', portions: 1, meals: ['breakfast'],
        items: [['Greek yogurt (nonfat)', 250], ['Frozen berries', 100], ['Oats (dry)', 30], ['Almonds', 15], ['Honey', 10]],
        steps: [
            'Tip the frozen berries into a bowl and leave them 10 minutes to soften (or overnight in the fridge).',
            'Spoon the yogurt over the berries.',
            'Roughly chop the almonds and scatter them over with the oats.',
            'Drizzle with the honey.',
        ],
        prep: 5, cook: 0, needs: [],
    },
    {
        id: 'spinach-cheddar-scramble', name: 'Spinach & Cheddar Scramble', emoji: '🍳', portions: 1, meals: ['breakfast'],
        items: [['Egg', 3], ['Spinach', 60], ['Cheddar cheese', 20], ['Butter', 5], ['Tomato', 100]],
        steps: [
            'Crack the eggs into a bowl, add a pinch of salt and beat with a fork. Grate the cheddar.',
            'Melt the butter in a nonstick pan over medium-low heat. Add the spinach and stir until it wilts, about 1 minute.',
            'Pour in the eggs and stir slowly, scraping the bottom, until no runny egg is left, 2 to 3 minutes.',
            'Take the pan off the heat, scatter the cheddar over and let it melt.',
            'Serve with the tomato, sliced.',
        ],
        prep: 5, cook: 5, needs: ['stovetop'],
    },
    {
        id: 'pb-banana-oatmeal', name: 'Peanut Butter Banana Oatmeal', emoji: '🥣', portions: 1, meals: ['breakfast'],
        items: [['Oats (dry)', 60], ['Whole milk', 240], ['Banana', 100], ['Peanut butter', 16], ['Ground cinnamon', 1]],
        steps: [
            'Stir the oats, milk and cinnamon together in a large microwave-safe bowl (it rises as it cooks).',
            'Microwave on high for 2 minutes, stir, then 30 to 60 seconds more until thick.',
            'Let it stand 1 minute; it is very hot.',
            'Slice the banana on top and swirl in the peanut butter.',
        ],
        prep: 3, cook: 3, needs: ['microwave'], comfort: true,
    },
    {
        id: 'apple-overnight-oats', name: 'Apple Cinnamon Overnight Oats', emoji: '🍎', portions: 1, meals: ['breakfast'],
        items: [['Oats (dry)', 50], ['Greek yogurt (nonfat)', 150], ['Whole milk', 120], ['Apple', 120], ['Ground cinnamon', 1], ['Almonds', 10]],
        steps: [
            'Stir the oats, yogurt, milk and cinnamon together in a jar or lidded container.',
            'Grate or finely chop half the apple and stir it in. Cover and refrigerate overnight, at least 6 hours.',
            'In the morning, chop the rest of the apple and the almonds and put them on top.',
        ],
        prep: 5, cook: 0, wait: 'overnight in the fridge', needs: [],
    },
    {
        id: 'sweet-potato-hash', name: 'Sweet Potato & Egg Hash', emoji: '🍠', portions: 1, meals: ['breakfast', 'lunch'],
        items: [['Sweet potato', 200], ['Egg', 2], ['Onion', 50], ['Bell pepper', 60], ['Olive oil', 8], ['Paprika', 1]],
        steps: [
            'Cut the sweet potato into small cubes, about 1 cm. Dice the onion and pepper.',
            'Heat the oil in a frying pan over medium heat. Add the sweet potato and a pinch of salt, cover and cook 8 minutes, stirring now and then.',
            'Uncover, add the onion, pepper and paprika and cook 5 to 7 minutes more, until the potato is tender and browned at the edges.',
            'Make two hollows, crack an egg into each, cover and cook until the whites are set and the yolks are firm, 4 to 5 minutes.',
        ],
        prep: 10, cook: 20, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'tofu-scramble', name: 'Tofu Veggie Scramble', emoji: '🌱', portions: 1, meals: ['breakfast', 'lunch'],
        items: [['Firm tofu', 200], ['Spinach', 50], ['Bell pepper', 60], ['Onion', 40], ['Olive oil', 8], ['Ground cumin', 1]],
        steps: [
            'Drain the tofu and pat it dry. Dice the onion and pepper.',
            'Heat the oil in a frying pan over medium heat and cook the onion and pepper for 4 minutes.',
            'Crumble the tofu into the pan, add the cumin and a pinch of salt, and cook 5 minutes, stirring, until hot and lightly golden.',
            'Stir in the spinach until it wilts, about 1 minute.',
        ],
        prep: 5, cook: 10, needs: ['stovetop'],
    },
    {
        id: 'bean-egg-tacos', name: 'Egg & Black Bean Breakfast Tacos', emoji: '🌮', portions: 1, meals: ['breakfast', 'lunch'],
        items: [['Corn tortilla', 48], ['Egg', 2], ['Black beans (cooked)', 60], ['Tomato', 60], ['Avocado', 40], ['Cheddar cheese', 15]],
        steps: [
            'Rinse and drain the beans. Dice the tomato and avocado and grate the cheddar.',
            TORTILLAS,
            'Beat the eggs with a pinch of salt. In the same pan, warm the beans for 1 minute, add the eggs and stir until no runny egg is left.',
            'Fill the tortillas with the eggs and beans, then top with the tomato, avocado and cheddar.',
        ],
        prep: 5, cook: 6, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'banana-oat-pancakes', name: 'Banana Oat Pancakes', emoji: '🥞', portions: 1, meals: ['breakfast'],
        items: [['Oats (dry)', 40], ['Egg', 2], ['Banana', 100], ['Butter', 5], ['Greek yogurt (nonfat)', 100], ['Blueberries', 60]],
        steps: [
            'Mash the banana well in a bowl with a fork. Beat in the eggs, then stir in the oats and a pinch of salt. Let it sit 5 minutes to thicken.',
            'Melt a little of the butter in a nonstick pan over medium-low heat and drop in 2 tablespoons of batter per pancake.',
            'Cook until bubbles show and the edges look set, about 2 minutes, then flip and cook 1 to 2 minutes more, until there is no wet batter in the middle.',
            'Repeat with the rest of the batter and butter, then serve with the yogurt and blueberries.',
        ],
        prep: 8, cook: 10, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'baked-egg-cups', name: 'Baked Egg Cups', emoji: '🧁', portions: 1, meals: ['breakfast', 'snack'],
        items: [['Egg', 3], ['Spinach', 40], ['Mushrooms', 40], ['Bell pepper', 50], ['Cheddar cheese', 15], ['Olive oil', 3]],
        steps: [
            'Heat the oven to 350°F (175°C). Brush 3 cups of a muffin tin with the oil.',
            'Finely chop the spinach, mushrooms and pepper and divide them between the cups.',
            'Beat the eggs with a pinch of salt, pour them over the vegetables and top with the grated cheddar.',
            'Bake 20 to 25 minutes, until the eggs are set all the way through and reach 160°F (71°C) in the center.',
            'Cool 2 minutes, then loosen the edges with a knife.',
        ],
        prep: 10, cook: 22, needs: ['oven'],
    },
    /* ---------------- lunch and dinner ---------------- */
    {
        id: 'lemon-garlic-chicken-rice', name: 'Lemon Garlic Chicken with Rice & Broccoli', emoji: '🍋', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Chicken breast', 150], ['White rice (cooked)', 180], ['Broccoli', 150], ['Olive oil', 10], ['Garlic', 6], ['Lemon', 30]],
        steps: [
            RICE,
            'Cut the chicken into strips and season with salt and pepper. Mince the garlic. Cut the broccoli into florets.',
            'Heat half the oil in a frying pan over medium-high heat and cook the chicken 6 to 8 minutes, turning, until browned and 165°F (74°C) inside. Move it to a plate.',
            'Add the rest of the oil, the broccoli and 2 tablespoons of water; cover and steam 3 minutes. Uncover, add the garlic and cook 1 minute.',
            'Return the chicken, squeeze over the lemon, toss and serve with the rice.',
        ],
        prep: 10, cook: 25, needs: ['stovetop'],
    },
    {
        id: 'chicken-burrito-bowl', name: 'Chicken Burrito Bowl', emoji: '🌯', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Chicken thigh', 140], ['Brown rice (cooked)', 150], ['Black beans (cooked)', 80], ['Tomato', 80], ['Romaine lettuce', 50], ['Avocado', 50], ['Lime', 15], ['Ground cumin', 1], ['Chili powder', 2], ['Olive oil', 6]],
        steps: [
            BROWN_RICE,
            'Season the chicken with the cumin, chili powder and a pinch of salt. Cook it in the oil in a frying pan over medium-high heat, 5 to 6 minutes a side, until 165°F (74°C) inside. Rest 3 minutes, then slice.',
            'Rinse and drain the beans and warm them in the same pan for 2 minutes.',
            'Chop the tomato, romaine and avocado.',
            'Build the bowl: rice, beans, chicken, then the vegetables. Squeeze the lime over.',
        ],
        prep: 10, cook: 45, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'sheet-pan-salmon', name: 'Sheet-Pan Salmon, Sweet Potato & Green Beans', emoji: '🐟', portions: 1, meals: ['dinner'],
        items: [['Salmon', 140], ['Sweet potato', 200], ['Green beans', 120], ['Olive oil', 10], ['Lemon', 20], ['Garlic', 4]],
        steps: [
            'Heat the oven to 425°F (220°C). Cut the sweet potato into 2 cm cubes, toss with half the oil and a pinch of salt, and spread on a lined baking sheet. Roast 15 minutes.',
            'Trim the green beans and toss them with the rest of the oil and the minced garlic.',
            'Push the potatoes to one side, add the beans and the salmon, skin side down, and season the salmon with salt and pepper.',
            'Roast 12 to 15 minutes more, until the salmon flakes easily and reaches 145°F (63°C) in the thickest part and the potatoes are tender.',
            'Squeeze the lemon over and serve.',
        ],
        prep: 10, cook: 30, needs: ['oven'],
    },
    {
        id: 'beef-broccoli-bowl', name: 'Beef & Broccoli Rice Bowl', emoji: '🥦', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Sirloin steak', 130], ['Broccoli', 150], ['White rice (cooked)', 180], ['Garlic', 5], ['Ginger', 5], ['Honey', 5], ['Olive oil', 8], ['Lime', 10]],
        steps: [
            RICE,
            'Slice the steak thinly across the grain. Mince the garlic and grate the ginger. Cut the broccoli into small florets.',
            'Heat half the oil in a large frying pan over high heat. Sear the beef in one layer, 1 to 2 minutes a side, until browned and 145°F (63°C). Move it to a plate and let it rest 3 minutes while the broccoli cooks.',
            'Add the rest of the oil, the broccoli and 3 tablespoons of water. Cover and steam 3 minutes, then add the garlic and ginger for 1 minute.',
            'Stir in the honey, lime juice and a pinch of salt, return the beef and toss. Serve over the rice.',
        ],
        prep: 10, cook: 20, needs: ['stovetop'],
    },
    {
        id: 'turkey-bean-chili', name: 'Turkey & Bean Chili', emoji: '🌶️', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Ground turkey', 130], ['Black beans (cooked)', 120], ['Canned tomatoes', 200], ['Onion', 60], ['Bell pepper', 60], ['Chili powder', 3], ['Ground cumin', 2], ['Olive oil', 5], ['Cheddar cheese', 15]],
        steps: [
            'Dice the onion and pepper. Heat the oil in a pot over medium heat and cook them 5 minutes until soft.',
            'Add the turkey and cook, breaking it up, until no pink remains and it reaches 165°F (74°C), about 6 minutes.',
            'Stir in the chili powder and cumin for 30 seconds, then add the tomatoes and the rinsed, drained beans.',
            'Simmer 15 minutes, stirring now and then and adding a splash of water if it gets thick. Season with salt.',
            'Serve topped with the grated cheddar.',
        ],
        prep: 10, cook: 27, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'shrimp-stir-fry', name: 'Shrimp & Vegetable Stir-Fry', emoji: '🍤', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Shrimp', 150], ['Bell pepper', 80], ['Zucchini', 100], ['Mushrooms', 60], ['Garlic', 5], ['Ginger', 5], ['Olive oil', 10], ['White rice (cooked)', 160], ['Lime', 15]],
        steps: [
            RICE,
            'Thaw the shrimp in cold water if frozen and pat dry. Slice the pepper, zucchini and mushrooms. Mince the garlic and ginger.',
            'Heat half the oil in a large frying pan over high heat. Cook the shrimp 1 to 2 minutes a side until pink and opaque all the way through. Move to a plate.',
            'Add the rest of the oil and the vegetables and stir-fry 4 to 5 minutes until just tender. Add the garlic and ginger for 1 minute.',
            'Return the shrimp, squeeze over the lime, season with salt and serve over the rice.',
        ],
        prep: 10, cook: 20, needs: ['stovetop'],
    },
    {
        id: 'tuna-chickpea-salad', name: 'Tuna & Chickpea Salad', emoji: '🥗', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Canned tuna', 120], ['Chickpeas (cooked)', 100], ['Cucumber', 80], ['Tomato', 80], ['Romaine lettuce', 60], ['Lemon', 20], ['Olive oil', 10]],
        steps: [
            'Drain the tuna. Rinse and drain the chickpeas.',
            'Chop the cucumber, tomato and romaine.',
            'Whisk the lemon juice and oil with a pinch of salt and pepper.',
            'Toss everything together. It keeps covered in the fridge until lunch.',
        ],
        prep: 10, cook: 0, needs: [],
    },
    {
        id: 'lentil-sweet-potato-stew', name: 'Lentil & Sweet Potato Stew', emoji: '🍲', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Lentils (cooked)', 200], ['Sweet potato', 150], ['Carrots', 60], ['Onion', 60], ['Canned tomatoes', 100], ['Spinach', 40], ['Ground cumin', 2], ['Olive oil', 8], ['Garlic', 4]],
        steps: [
            'Rinse the dry lentils and pick out any small stones.',
            'Dice the onion, carrot and sweet potato and mince the garlic. Soften the onion and carrot in the oil in a pot over medium heat, 5 minutes; add the garlic and cumin for 30 seconds.',
            'Add the lentils, sweet potato, tomatoes and about three times the lentils’ volume of water. Bring to a boil, then simmer, partly covered, 25 to 30 minutes until the lentils and potato are soft.',
            'Stir in the spinach until it wilts and season with salt.',
        ],
        prep: 10, cook: 35, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'pork-chop-potatoes', name: 'Pork Chop with Roast Potatoes & Green Beans', emoji: '🥔', portions: 1, meals: ['dinner'],
        items: [['Pork chop', 140], ['White potato', 220], ['Green beans', 120], ['Olive oil', 10], ['Garlic', 4]],
        steps: [
            'Heat the oven to 425°F (220°C). Cut the potatoes into wedges, toss with half the oil and a pinch of salt, and roast on a baking sheet 30 to 35 minutes, turning once, until golden and tender.',
            'While they roast, trim the green beans and season the chop with salt and pepper.',
            'Heat the rest of the oil in a frying pan over medium-high heat. Cook the chop 4 to 5 minutes a side until it reaches 145°F (63°C) in the center, then rest it 3 minutes.',
            'In the same pan, cook the beans with the minced garlic and 2 tablespoons of water, covered, 4 to 5 minutes until tender.',
        ],
        prep: 10, cook: 35, needs: ['oven', 'stovetop'],
    },
    {
        id: 'chickpea-spinach-skillet', name: 'Chickpea & Spinach Tomato Skillet', emoji: '🍅', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Chickpeas (cooked)', 150], ['Spinach', 80], ['Canned tomatoes', 150], ['Onion', 50], ['Garlic', 5], ['Ginger', 5], ['Ground cumin', 2], ['Olive oil', 8], ['Brown rice (cooked)', 150], ['Greek yogurt (nonfat)', 50]],
        steps: [
            BROWN_RICE,
            'Dice the onion and mince the garlic and ginger. Soften the onion in the oil in a frying pan over medium heat, 5 minutes, then add the garlic, ginger and cumin for 1 minute.',
            'Add the tomatoes and the rinsed, drained chickpeas and simmer 10 minutes until thick.',
            'Stir in the spinach until it wilts and season with salt. Serve over the rice with the yogurt on top.',
        ],
        prep: 10, cook: 45, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'sirloin-potatoes-asparagus', name: 'Seared Sirloin with Garlic Potatoes & Asparagus', emoji: '🥩', portions: 1, meals: ['dinner'],
        items: [['Sirloin steak', 150], ['White potato', 220], ['Asparagus', 120], ['Butter', 8], ['Garlic', 4], ['Olive oil', 5]],
        steps: [
            'Cut the potatoes into 2 cm chunks and boil them in salted water 12 to 15 minutes until tender. Drain.',
            'Snap the woody ends off the asparagus. Pat the steak dry and season with salt and pepper.',
            'Heat the oil in a heavy frying pan over high heat. Sear the steak 3 to 4 minutes a side until it reaches at least 145°F (63°C) in the center, then rest it 3 minutes.',
            'Lower the heat to medium, add the butter, the minced garlic, the potatoes and the asparagus and cook 5 minutes, turning, until the asparagus is tender and the potatoes are golden.',
            'Slice the steak and serve.',
        ],
        prep: 10, cook: 30, needs: ['stovetop'],
    },
    {
        id: 'chicken-pepper-tacos', name: 'Chicken & Pepper Tacos', emoji: '🫑', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Chicken thigh', 130], ['Corn tortilla', 72], ['Bell pepper', 80], ['Onion', 50], ['Lime', 15], ['Avocado', 40], ['Chili powder', 2], ['Ground cumin', 1], ['Olive oil', 8]],
        steps: [
            'Slice the chicken, pepper and onion into strips. Toss the chicken with the chili powder, cumin and a pinch of salt.',
            'Heat the oil in a frying pan over medium-high heat. Cook the chicken 6 to 7 minutes, stirring, until 165°F (74°C) inside. Move to a plate.',
            'Cook the pepper and onion in the same pan for 5 minutes until soft and charred in places. Return the chicken and squeeze over half the lime.',
            TORTILLAS,
            'Fill the tortillas with the chicken and peppers and top with sliced avocado and the rest of the lime.',
        ],
        prep: 10, cook: 15, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'lemon-tilapia-quinoa', name: 'Baked Lemon Tilapia with Quinoa & Zucchini', emoji: '🐠', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Tilapia', 150], ['Quinoa (cooked)', 170], ['Zucchini', 150], ['Lemon', 20], ['Garlic', 4], ['Olive oil', 10], ['Paprika', 1]],
        steps: [
            'Heat the oven to 400°F (200°C). ' + QUINOA,
            'Slice the zucchini into half-moons and toss with half the oil and a pinch of salt on a baking sheet.',
            'Thaw the tilapia if frozen, pat it dry and lay it beside the zucchini. Brush with the rest of the oil and season with the paprika, minced garlic, salt and pepper.',
            'Bake 12 to 15 minutes, until the fish flakes easily with a fork and reaches 145°F (63°C).',
            'Squeeze the lemon over and serve with the quinoa.',
        ],
        prep: 10, cook: 20, needs: ['oven', 'stovetop'],
    },
    {
        id: 'air-fryer-paprika-chicken', name: 'Air-Fryer Paprika Chicken with Sweet Potato & Broccoli', emoji: '🍗', portions: 1, meals: ['dinner'],
        items: [['Chicken thigh', 140], ['Sweet potato', 200], ['Broccoli', 120], ['Olive oil', 8], ['Paprika', 2], ['Garlic', 3]],
        steps: [
            'Cut the sweet potato into 2 cm cubes and toss with half the oil and a pinch of salt. Air-fry at 400°F (200°C) for 10 minutes, shaking once.',
            'Rub the chicken with the rest of the oil, the paprika, the minced garlic and a pinch of salt.',
            'Add the chicken to the basket and air-fry 12 to 15 minutes, turning once, until it reaches 165°F (74°C) inside.',
            'Toss the broccoli florets with a pinch of salt and add them for the last 6 minutes.',
        ],
        prep: 10, cook: 25, needs: ['airfryer'],
    },
    {
        id: 'beef-stuffed-peppers', name: 'Beef & Rice Stuffed Peppers', emoji: '🫑', portions: 1, meals: ['dinner'],
        items: [['Ground beef 90/10', 110], ['Bell pepper', 240], ['White rice (cooked)', 100], ['Canned tomatoes', 100], ['Onion', 40], ['Cheddar cheese', 20], ['Ground cumin', 1]],
        steps: [
            'Heat the oven to 375°F (190°C). ' + RICE,
            'Cut the tops off the peppers and pull out the seeds. Dice the onion.',
            'Brown the beef with the onion in a frying pan over medium heat, breaking it up, until no pink remains and it reaches 160°F (71°C), about 7 minutes. Stir in the cumin, tomatoes, rice and a pinch of salt.',
            'Pack the filling into the peppers, stand them in a small baking dish, cover with foil and bake 25 minutes.',
            'Uncover, top with the grated cheddar and bake 5 to 10 minutes more, until the peppers are tender.',
        ],
        prep: 15, cook: 45, needs: ['oven', 'stovetop'], comfort: true,
    },
    {
        id: 'salmon-rice-bowl', name: 'Salmon Rice Bowl with Cucumber & Avocado', emoji: '🍚', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Salmon', 130], ['White rice (cooked)', 160], ['Cucumber', 80], ['Avocado', 50], ['Carrots', 50], ['Lime', 10], ['Honey', 5]],
        steps: [
            RICE,
            'Season the salmon with salt. Cook it skin side down in a nonstick pan over medium heat for 5 to 6 minutes, then flip and cook 2 to 4 minutes more, until it flakes easily and reaches 145°F (63°C).',
            'Thinly slice the cucumber and avocado and grate the carrot.',
            'Stir the lime juice and honey together with a pinch of salt.',
            'Put the rice in a bowl, flake the salmon over it, add the vegetables and spoon the dressing over.',
        ],
        prep: 10, cook: 20, needs: ['stovetop'],
    },
    {
        id: 'turkey-meatball-pasta', name: 'Turkey Meatballs with Tomato Pasta', emoji: '🍝', portions: 1, meals: ['dinner'],
        items: [['Ground turkey', 140], ['Oats (dry)', 10], ['Garlic', 4], ['Pasta (cooked)', 160], ['Canned tomatoes', 150], ['Olive oil', 5], ['Mozzarella', 20]],
        steps: [
            'Heat the oven to 400°F (200°C). Mix the turkey, oats, half the minced garlic and a pinch of salt and pepper, roll into 6 balls and set them on a lined baking sheet. Wash your hands.',
            'Bake 15 to 18 minutes, until they reach 165°F (74°C) in the center.',
            'Meanwhile cook the pasta in boiling salted water as the packet says, then drain.',
            'Warm the oil and the rest of the garlic in a pan over medium heat for 1 minute, add the tomatoes and simmer 10 minutes, crushing them with a spoon.',
            'Toss the pasta and meatballs in the sauce and top with the torn mozzarella.',
        ],
        prep: 15, cook: 20, needs: ['oven', 'stovetop'], comfort: true,
    },
    {
        id: 'loaded-sweet-potato', name: 'Loaded Microwave Sweet Potato', emoji: '🍠', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Sweet potato', 250], ['Black beans (cooked)', 120], ['Greek yogurt (nonfat)', 80], ['Tomato', 60], ['Cheddar cheese', 15], ['Ground cumin', 1], ['Lime', 10]],
        steps: [
            'Scrub the sweet potato and prick it all over with a fork. Microwave on high 5 minutes, turn it over and microwave 3 to 5 minutes more, until soft all the way through. Let it stand 2 minutes.',
            'Rinse and drain the beans, stir in the cumin and a pinch of salt, and microwave them 1 minute until hot.',
            'Split the potato, fill it with the beans and grated cheddar, then top with diced tomato, the yogurt and a squeeze of lime.',
        ],
        prep: 5, cook: 12, needs: ['microwave'], comfort: true,
    },
    {
        id: 'microwave-salmon-sweet-potato', name: 'Microwave Salmon with Sweet Potato & Green Beans', emoji: '🐟', portions: 1, meals: ['dinner'],
        items: [['Salmon', 130], ['Sweet potato', 200], ['Green beans', 120], ['Lemon', 15], ['Olive oil', 5], ['Garlic', 3]],
        steps: [
            'Scrub the sweet potato and prick it all over with a fork. Microwave on high 5 minutes, turn it over and microwave 3 to 5 minutes more, until soft all the way through. Wrap it in a clean towel to stay warm.',
            'Put the green beans in a microwave-safe dish with 2 tablespoons of water, cover and microwave on high 3 to 4 minutes until tender. Drain and toss with the oil, the minced garlic and a pinch of salt.',
            'Put the salmon in a microwave-safe dish, season it with salt and pepper and lay thin lemon slices on top. Cover with a vented lid or a plate.',
            'Microwave at 70% power for 3 to 4 minutes, until it flakes easily and reaches 145°F (63°C) in the thickest part. Let it stand, covered, 2 minutes.',
            'Split the sweet potato and serve it with the salmon and beans.',
        ],
        prep: 5, cook: 16, needs: ['microwave'],
    },
    {
        id: 'tofu-stir-fry', name: 'Tofu & Vegetable Stir-Fry', emoji: '🥢', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Firm tofu', 180], ['Broccoli', 120], ['Bell pepper', 70], ['Carrots', 50], ['Garlic', 5], ['Ginger', 5], ['Honey', 5], ['Olive oil', 10], ['Brown rice (cooked)', 150], ['Lime', 10]],
        steps: [
            BROWN_RICE,
            'Drain the tofu, press it between paper towels for 10 minutes, then cut it into cubes.',
            'Heat the oil in a large nonstick pan over medium-high heat and fry the tofu 8 minutes, turning, until golden. Move to a plate.',
            'Stir-fry the broccoli, sliced pepper and carrot 4 to 5 minutes until just tender, adding a splash of water if they stick. Add the minced garlic and ginger for 1 minute.',
            'Return the tofu, add the honey, lime juice and a pinch of salt, toss and serve over the rice.',
        ],
        prep: 15, cook: 45, needs: ['stovetop'],
    },
    {
        id: 'egg-fried-rice', name: 'Egg Fried Rice with Peas', emoji: '🍳', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Egg', 2], ['White rice (cooked)', 200], ['Frozen peas', 80], ['Carrots', 40], ['Onion', 30], ['Garlic', 4], ['Olive oil', 10]],
        steps: [
            'Fried rice works best with rice cooked earlier and chilled. To cook it now: ' + RICE.replace('Cook the rice: s', 's') + ' Spread it on a plate to cool for 10 minutes.',
            'Dice the onion and carrot and mince the garlic. Beat the eggs with a pinch of salt.',
            'Heat half the oil in a large frying pan over medium-high heat. Scramble the eggs until no runny egg is left, then move them to a plate.',
            'Add the rest of the oil, the onion and the carrot and cook 3 minutes. Add the garlic and peas for 2 minutes.',
            'Add the rice and fry 4 to 5 minutes, stirring, until steaming hot. Stir the eggs back in and season with salt.',
        ],
        prep: 10, cook: 30, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'cauliflower-chickpea-traybake', name: 'Cauliflower & Chickpea Tray Bake', emoji: '🥦', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Cauliflower', 200], ['Chickpeas (cooked)', 120], ['Onion', 50], ['Olive oil', 12], ['Ground cumin', 2], ['Paprika', 1], ['Quinoa (cooked)', 150], ['Greek yogurt (nonfat)', 60], ['Lemon', 15]],
        steps: [
            'Heat the oven to 425°F (220°C). Cut the cauliflower into florets and the onion into wedges. Rinse, drain and pat dry the chickpeas.',
            'Toss them with the oil, cumin, paprika and a pinch of salt and spread on a baking sheet. Roast 25 to 30 minutes, stirring once, until browned.',
            'Meanwhile: ' + QUINOA,
            'Stir the lemon juice and a pinch of salt into the yogurt.',
            'Serve the roasted vegetables over the quinoa with the lemon yogurt.',
        ],
        prep: 10, cook: 30, needs: ['oven', 'stovetop'],
    },
    {
        id: 'shrimp-tacos-slaw', name: 'Shrimp Tacos with Lime Slaw', emoji: '🌮', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Shrimp', 140], ['Corn tortilla', 72], ['Green cabbage', 80], ['Lime', 15], ['Greek yogurt (nonfat)', 40], ['Avocado', 30], ['Chili powder', 1], ['Olive oil', 6]],
        steps: [
            'Finely shred the cabbage and toss it with half the lime juice and a pinch of salt.',
            'Thaw the shrimp if frozen, pat dry and toss with the chili powder and a pinch of salt.',
            'Heat the oil in a frying pan over medium-high heat and cook the shrimp 1 to 2 minutes a side until pink and opaque all the way through.',
            TORTILLAS,
            'Fill the tortillas with the slaw and shrimp, then top with sliced avocado and the yogurt stirred with the rest of the lime.',
        ],
        prep: 10, cook: 8, needs: ['stovetop'],
    },
    {
        id: 'chicken-vegetable-soup', name: 'Chicken & Vegetable Soup', emoji: '🥣', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Chicken breast', 120], ['Carrots', 70], ['Onion', 60], ['Zucchini', 80], ['White potato', 120], ['Garlic', 4], ['Olive oil', 6], ['Spinach', 30], ['Lemon', 10]],
        steps: [
            'Dice the onion, carrot, potato and zucchini and mince the garlic.',
            'Soften the onion and carrot in the oil in a pot over medium heat, 5 minutes. Add the garlic for 30 seconds.',
            'Add the potato, the whole chicken breast, about 2 cups of water and a good pinch of salt. Bring to a boil, then simmer, covered, 15 to 20 minutes until the chicken reaches 165°F (74°C).',
            'Lift out the chicken and shred it with two forks. Add the zucchini to the pot and simmer 5 minutes.',
            'Return the chicken, stir in the spinach and the lemon juice, and season to taste.',
        ],
        prep: 10, cook: 30, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'beef-lentil-bolognese', name: 'Beef & Lentil Bolognese', emoji: '🍝', portions: 1, meals: ['dinner'],
        items: [['Ground beef 90/10', 90], ['Lentils (cooked)', 80], ['Canned tomatoes', 150], ['Onion', 40], ['Carrots', 40], ['Garlic', 4], ['Pasta (cooked)', 160], ['Olive oil', 5]],
        steps: [
            'Rinse the dry lentils. Finely dice the onion and carrot and mince the garlic.',
            'Brown the beef in the oil in a pot over medium heat, breaking it up, until no pink remains and it reaches 160°F (71°C). Add the onion and carrot and cook 5 minutes, then the garlic for 30 seconds.',
            'Add the tomatoes, the lentils and about twice the lentils’ volume of water. Simmer, partly covered, 25 to 30 minutes until the lentils are soft and the sauce is thick, adding water if it dries out. Season with salt.',
            'Cook the pasta in boiling salted water as the packet says, drain, and toss it with the sauce.',
        ],
        prep: 10, cook: 35, needs: ['stovetop'], comfort: true,
    },
    {
        id: 'black-bean-mushroom-chili', name: 'Black Bean & Mushroom Chili', emoji: '🫘', portions: 1, meals: ['lunch', 'dinner'],
        items: [['Black beans (cooked)', 180], ['Mushrooms', 120], ['Canned tomatoes', 200], ['Onion', 60], ['Bell pepper', 60], ['Chili powder', 3], ['Ground cumin', 2], ['Olive oil', 8], ['Greek yogurt (nonfat)', 50]],
        steps: [
            'Dice the onion, pepper and mushrooms.',
            'Heat the oil in a pot over medium heat and cook the onion and pepper 5 minutes. Add the mushrooms and cook 5 minutes more, until they give up their liquid.',
            'Stir in the chili powder and cumin for 30 seconds, then add the tomatoes and the rinsed, drained beans.',
            'Simmer 15 minutes, stirring now and then. Season with salt and serve with the yogurt on top.',
        ],
        prep: 10, cook: 27, needs: ['stovetop'], comfort: true,
    },
    /* ---------------- snacks ---------------- */
    {
        id: 'apple-peanut-butter', name: 'Apple & Peanut Butter', emoji: '🍏', portions: 1, meals: ['snack'],
        items: [['Apple', 180], ['Peanut butter', 20]],
        steps: ['Wash and slice the apple.', 'Dip the slices in the peanut butter.'],
        prep: 3, cook: 0, needs: [],
    },
    {
        id: 'cottage-cheese-pineapple', name: 'Cottage Cheese & Pineapple', emoji: '🍍', portions: 1, meals: ['snack'],
        items: [['Cottage cheese', 150], ['Pineapple', 100]],
        steps: ['Cut the pineapple into chunks; keep the rest covered in the fridge.', 'Spoon the pineapple over the cottage cheese.'],
        prep: 5, cook: 0, needs: [],
    },
    {
        id: 'yogurt-strawberries', name: 'Yogurt & Strawberries', emoji: '🍓', portions: 1, meals: ['snack'],
        items: [['Greek yogurt (nonfat)', 170], ['Strawberries', 100], ['Honey', 5]],
        steps: ['Rinse and slice the strawberries.', 'Spoon them over the yogurt and drizzle with the honey.'],
        prep: 3, cook: 0, needs: [],
    },
    {
        id: 'boiled-eggs-veggie-sticks', name: 'Boiled Eggs & Veggie Sticks', emoji: '🥚', portions: 1, meals: ['snack'],
        items: [['Egg', 2], ['Carrots', 80], ['Cucumber', 80]],
        steps: [
            'Put the eggs in a small pan, cover with cold water and bring to a boil. Turn off the heat, cover and leave 12 minutes.',
            'Cool the eggs in cold water, then peel. Boiled eggs keep in the fridge for up to a week.',
            'Cut the carrot and cucumber into sticks. A pinch of salt on the eggs.',
        ],
        prep: 5, cook: 15, needs: ['stovetop'],
    },
    {
        id: 'roasted-chickpeas', name: 'Crunchy Roasted Chickpeas', emoji: '🫘', portions: 1, meals: ['snack'],
        items: [['Chickpeas (cooked)', 120], ['Olive oil', 5], ['Paprika', 1], ['Ground cumin', 1]],
        steps: [
            'Heat the oven to 400°F (200°C). Rinse and drain the chickpeas and pat them very dry with a towel.',
            'Toss with the oil, paprika, cumin and a pinch of salt and spread on a baking sheet.',
            'Roast 25 to 30 minutes, shaking the pan halfway, until crisp. They crisp more as they cool.',
        ],
        prep: 5, cook: 30, needs: ['oven'],
    },
    {
        id: 'banana-almonds', name: 'Banana & Almonds', emoji: '🍌', portions: 1, meals: ['snack'],
        items: [['Banana', 120], ['Almonds', 20]],
        steps: ['Peel the banana and eat it with the almonds.'],
        prep: 1, cook: 0, needs: [],
    },
    {
        id: 'tuna-cucumber-bites', name: 'Tuna Cucumber Bites', emoji: '🥒', portions: 1, meals: ['snack'],
        items: [['Canned tuna', 80], ['Cucumber', 120], ['Greek yogurt (nonfat)', 30], ['Lemon', 5]],
        steps: [
            'Drain the tuna and mix it with the yogurt, the lemon juice and a pinch of pepper.',
            'Slice the cucumber into thick rounds and spoon the tuna on top.',
        ],
        prep: 5, cook: 0, needs: [],
    },
    {
        id: 'cinnamon-microwave-apple', name: 'Warm Cinnamon Apple with Yogurt', emoji: '🍎', portions: 1, meals: ['snack'],
        items: [['Apple', 180], ['Greek yogurt (nonfat)', 100], ['Ground cinnamon', 1], ['Almonds', 10]],
        steps: [
            'Core the apple and cut it into thin slices. Put them in a microwave-safe bowl with the cinnamon and 1 tablespoon of water.',
            'Cover and microwave on high 2 to 3 minutes, until soft. Let it stand 1 minute; it is hot.',
            'Top with the yogurt and the chopped almonds.',
        ],
        prep: 4, cook: 3, needs: ['microwave'], comfort: true,
    },
];
export const RECIPE_BY_ID = new Map(WEEK_RECIPES.map((r) => [r.id, r]));

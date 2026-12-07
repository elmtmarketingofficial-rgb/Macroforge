/* Single point of contact with the app's source. Everything the tools compute
   comes from these modules — the ones src/core/App.jsx imports and
   src/lib/engine.test.ts covers — so there is exactly one definition of a
   smoothed trend, an Epley e1RM or an adherence score in the product. */
import './loader-hook.js';

const LIB = new URL('../../src/lib/', import.meta.url);

const load = async (file) => {
  try {
    return await import(new URL(file, LIB).href);
  } catch (err) {
    throw new Error(
      `Could not load the MacroForge engine from src/lib/${file}. Run this server from a MacroForge checkout ` +
      `(the mcp/ directory sits next to src/), on Node 22.18 or newer. Underlying error: ${err && err.message}`,
      { cause: err },
    );
  }
};

export const engine = await load('engine.ts');
export const grocery = await load('grocery.ts');
export const syncLib = await load('sync.ts');
export const reminders = await load('reminders.ts');

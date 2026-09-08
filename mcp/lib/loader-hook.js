/* The MCP server runs the app's own calculation engines rather than a second
   copy of the same maths — a copy would drift from the numbers the product
   actually shows, and drift here means an assistant confidently reporting a
   TDEE the app never computed.

   Two things stand between Node and src/lib/*.ts:
     1. the TypeScript syntax — Node strips types natively from 22.18.0;
     2. bundler-style specifiers — grocery.ts imports './engine' with no
        extension, which Vite resolves and plain Node ESM does not.
   This hook covers (2). Import it before anything reaches for the app libs;
   lib/app.js is the only place that should need to. */
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      const extensionless = specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier);
      if (extensionless && err && err.code === 'ERR_MODULE_NOT_FOUND') return next(`${specifier}.ts`, context);
      throw err;
    }
  },
});

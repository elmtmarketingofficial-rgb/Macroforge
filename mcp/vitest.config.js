import { defineConfig } from 'vitest/config';

/* Kept out of the root vitest run (which only includes the app's own
   src test files) so the app's test gate does not depend on this package's
   node_modules being installed. Run it with `npm test` from inside mcp/. */
export default defineConfig({ test: { environment: 'node', include: ['test/**/*.test.js'], testTimeout: 20000 } });

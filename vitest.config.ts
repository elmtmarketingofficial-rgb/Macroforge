import { defineConfig } from 'vitest/config';
/* test/ holds the server tests. They cannot live in api/: every file there
   except _-prefixed ones becomes a Vercel function. */
export default defineConfig({ test: { environment: 'node', include: ['src/**/*.test.ts', 'test/**/*.test.ts'] } });

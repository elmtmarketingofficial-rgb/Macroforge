/* "Plan my week for me" was inspired by another app. The roadmap quotes
   the decision that names it; nothing else in the repo may, and nothing of theirs is
   copied. This test reads every source file and fails if the name appears.
   (It lives in test/, outside the tsc project, because it reads files.) */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const banned = new RegExp(['wh', 'ipp'].join(''), 'i');   // built in pieces so this file does not match itself

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === 'node_modules' || n.startsWith('.')) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('week planner words', () => {
  it('never names the app that inspired it, outside the roadmap', () => {
    const files = ['src', 'api', 'test', 'mcp', 'public']
      .flatMap((d) => { try { return walk(join(root, d)); } catch { return []; } })
      .concat(readdirSync(root).filter((n) => /\.(md|json|html|ts|js|mjs)$/.test(n) && n !== 'ROADMAP.md').map((n) => join(root, n)))
      .filter((p) => /\.(ts|tsx|js|jsx|mjs|cjs|json|html|css|md|webmanifest|txt)$/.test(p));
    expect(files.length).toBeGreaterThan(20);
    // the control: the one file allowed to name it does, so this check can say "found"
    expect(banned.test(readFileSync(join(root, 'ROADMAP.md'), 'utf8'))).toBe(true);
    const hits = files.filter((p) => banned.test(readFileSync(p, 'utf8')));
    expect(hits).toEqual([]);
  });
});

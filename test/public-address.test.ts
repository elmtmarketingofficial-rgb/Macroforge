/* The public sees one address: info@macroforge.club (Ethan, 21 Dec 2026,
   "info@ only"; ROADMAP constraint 7). ethan@ is the real mailbox behind it
   and stays off every page, listing and manifest a visitor can read. The
   push contact (VAPID_SUBJECT) is not here: only push services see it. */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const inDir = (dir: string, ext: RegExp) =>
  readdirSync(join(root, dir)).filter((n) => ext.test(n)).map((n) => `${dir}/${n}`);

const publicFiles = [
  'index.html', 'landing.html', 'connect.html',
  ...inDir('public', /\.(html|json|webmanifest|txt)$/),
  ...inDir('scripts/pages', /\.html$/),
  ...inDir('chatgpt-plugin', /\.json$/),
].filter((p) => existsSync(join(root, p)));

describe('public contact address', () => {
  it('finds the files it checks', () => {
    expect(publicFiles).toContain('public/support.html');
    expect(publicFiles).toContain('chatgpt-plugin/plugin.json');
  });
  it.each(publicFiles)('%s shows no ethan@ address', (p) => {
    expect(read(p)).not.toMatch(/ethan@macroforge\.club/i);
  });
  it.each(['public/support.html', 'public/privacy.html', 'public/terms.html'])(
    '%s gives info@ as the contact', (p) => {
      expect(read(p)).toContain('mailto:info@macroforge.club');
    });
});

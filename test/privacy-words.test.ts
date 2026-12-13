/* What the shipped files say and load, read straight from disk
   (PRIVACY-FIXES.md, items 4, 6, 7). It lives in test/, outside the tsc
   project, because it reads files. */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === 'node_modules' || n.startsWith('.')) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const shipped = () => [
  ...walk(join(root, 'src')).filter((f) => /\.(jsx?|tsx?|css)$/.test(f) && !/\.test\./.test(f)),
  ...walk(join(root, 'api')).filter((f) => /\.(jsx?|tsx?)$/.test(f)),
  join(root, 'index.html'), join(root, 'landing.html'),
];

describe('no font request goes to Google (item 7)', () => {
  it('nothing the app or /join ships names a Google font host', () => {
    const hits = shipped().filter((f) => /fonts\.(googleapis|gstatic)\.com/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
  it('every font file the stylesheet names is in the repo, and both pages load the stylesheet', () => {
    const css = read('src/fonts.css');
    const files = [...css.matchAll(/url\('\.\/(fonts\/[^']+)'\)/g)].map((m) => m[1]);
    // the subsets Google's request served: latin, latin-ext and vietnamese for
    // each weight, plus cyrillic, cyrillic-ext and greek for JetBrains Mono
    expect(files).toHaveLength(1 * 3 + 5 * 3 + 4 * 6);
    for (const sub of ['latin', 'latin-ext', 'vietnamese']) for (const f of ['anton', 'archivo', 'jetbrains-mono'])
      expect(files).toContain(`fonts/${f}-${sub}-400-normal.woff2`);
    for (const sub of ['cyrillic', 'cyrillic-ext', 'greek']) expect(files).toContain(`fonts/jetbrains-mono-${sub}-700-normal.woff2`);
    for (const f of files) expect(existsSync(join(root, 'src', f))).toBe(true);
    for (const fam of ["'Anton'", "'Archivo'", "'JetBrains Mono'"]) expect(css).toContain(`font-family: ${fam}`);
    expect(read('src/main.tsx')).toMatch(/import '\.\/fonts\.css';/);
    expect(read('landing.html')).toMatch(/<link rel="stylesheet" href="\/src\/fonts\.css" \/>/);
  });
});

describe('MacroForge mail stays MacroForge\'s (item 4)', () => {
  it('the web-push contact defaults to MacroForge\'s own mailbox', () => {
    expect(read('api/_push.js')).toContain("VAPID_SUBJECT_DEFAULT = 'mailto:ethan@macroforge.club'");
  });
  it('no shipped file names the marketing business\'s mailbox', () => {
    const banned = new RegExp(['elmtmarketing', 'official'].join(''), 'i'); // in pieces so this file does not match itself
    expect(shipped().filter((f) => banned.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});

describe('the app says what is true about where data goes (item 6)', () => {
  const app = read('src/core/App.jsx');
  it('the two untrue lines are gone', () => {
    expect(app).not.toContain('Everything lives on this device');
    expect(app).not.toContain('your food data stays on this device');
  });
  it('the welcome step says who it is for and what leaves the device', () => {
    expect(app).toContain('For ages {MIN_AGE} and over.');
    expect(app).toContain('What you log is kept on this device. Food search, scans, reminders and sync send data off it only when you use them, and the app counts visits without what you log.');
  });
  it('the photo screen says where the photo goes before it is sent', () => {
    const snap = read('src/core/PhotoSnap.jsx');
    expect(snap).toContain('Tapping Analyze sends this photo to Anthropic, the AI company, to be read. MacroForge doesn’t keep the photo.');
    // shown on the screens before the photo is sent: picking and ready
    expect(snap).toMatch(/\(phase === 'pick' \|\| phase === 'ready'\) && \(\s*<div[^>]*data-photo-notice/);
  });
  it('api/photo.js keeps no photo: nothing from the request body is written to the store', () => {
    const photo = read('api/photo.js');
    const writes = [...photo.matchAll(/redis\('([A-Z]+)'/g)].map((m) => m[1]);
    expect([...new Set(writes)].sort()).toEqual(['EXPIRE', 'HGET', 'INCR']);
    expect(photo).not.toMatch(/console\.(log|error)\([^)]*\b(image|data)\b/);
  });
  it('/join no longer says the email is used for "nothing else" next to the Afterload box', () => {
    const landing = read('landing.html');
    expect(landing).not.toContain('nothing else');
    expect(landing).toContain('every email has an unsubscribe link');
  });
  it('/join\'s "Private by design" card says what sync keeps, and where', () => {
    const landing = read('landing.html');
    expect(landing).not.toContain('Your data lives on your device');
    expect(landing).toContain("What you log stays on your device unless you turn on sync, which keeps a copy on MacroForge's server");
  });
});

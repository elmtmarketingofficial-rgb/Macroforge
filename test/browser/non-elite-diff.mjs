// Line diff of two captures from non-elite-capture.mjs.
// Usage: node test/browser/non-elite-diff.mjs before.json after.json
import { readFileSync } from 'node:fs';
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')));
let same = 0;
for (const v of Object.keys(a.views)) {
  const x = a.views[v].split('\n'); const y = (b.views[v] || '').split('\n');
  if (a.views[v] === b.views[v]) { same++; console.log(`SAME  ${v} (${x.length} lines)`); continue; }
  const xs = new Set(x); const ys = new Set(y);
  console.log(`DIFF  ${v}`);
  x.filter((l) => !ys.has(l)).forEach((l) => console.log(`   - main:  ${l}`));
  y.filter((l) => !xs.has(l)).forEach((l) => console.log(`   + elite: ${l}`));
  if (x.filter((l) => !ys.has(l)).length === 0 && y.filter((l) => !xs.has(l)).length === 0) console.log('   (same lines, different order or count)');
}
console.log(`\n${same}/${Object.keys(a.views).length} views identical`);
console.log('api calls main :', JSON.stringify(a.calls));
console.log('api calls elite:', JSON.stringify(b.calls));
console.log('synced keys main :', JSON.stringify(a.syncedKeys));
console.log('synced keys elite:', JSON.stringify(b.syncedKeys));
console.log('settings keys main :', JSON.stringify(a.settingsKeys));
console.log('settings keys elite:', JSON.stringify(b.settingsKeys));
console.log('page errors:', a.errors.length, b.errors.length);

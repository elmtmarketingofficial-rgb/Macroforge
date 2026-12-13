// Moves the reviewer demo account's made-up history forward so its last logged
// day is today (food log, weigh-ins, workouts, meal plan). Run it the day the
// ChatGPT submission goes in, and again before any re-review. Reads the demo
// sync code from .secrets.local (DEMO_SYNC_CODE); prints counts only.
//   node scripts/refresh-demo-dates.mjs [--write]   (without --write: dry run)
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const write = process.argv.includes('--write');
const root = fileURLToPath(new URL('../', import.meta.url));
// the repo's own, or the main checkout's when run from a worktree under .claude/worktrees/
const where = [root + '.secrets.local', root + '../../../.secrets.local'].find((p) => existsSync(p));
if (!where) { console.log('No .secrets.local found.'); process.exit(1); }
const secrets = readFileSync(where, 'utf8');
const code = (secrets.match(/^DEMO_SYNC_CODE=(\S+)/m) || [])[1];
if (!code) { console.log('No DEMO_SYNC_CODE in .secrets.local.'); process.exit(1); }
const B = 'https://macroforge.club';

const cur = await (await fetch(`${B}/api/sync`, { headers: { 'x-sync-code': code } })).json();
if (!cur.data) { console.log('The demo account has no synced copy.'); process.exit(1); }
const d = cur.data;
const DAY = 86400000;
const parse = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const fmt = (t) => new Date(t).toISOString().slice(0, 10);
const now = new Date();
const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()); // this computer's day
const last = Math.max(...(d.log || []).map((e) => parse(e.date)));
const shift = Math.round((today - last) / DAY);
console.log(`last logged day ${fmt(last)}, today ${fmt(today)}: move ${shift} day(s)`);
if (shift <= 0) { console.log('Nothing to move.'); process.exit(0); }
const move = (list) => (list || []).map((e) => (e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? { ...e, date: fmt(parse(e.date) + shift * DAY) } : e));
const next = { ...d, log: move(d.log), weights: move(d.weights), workouts: move(d.workouts), plan: move(d.plan) };
console.log(`log ${next.log.length}, weigh-ins ${next.weights.length}, workouts ${next.workouts.length}, planned meals ${next.plan.length}`);
if (!write) { console.log('Dry run: nothing changed. Add --write to save.'); process.exit(0); }
const r = await fetch(`${B}/api/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, baseRev: cur.rev, data: next }) });
const j = await r.json().catch(() => ({}));
console.log(r.ok ? `saved: rev ${cur.rev} -> ${j.rev}` : `not saved: ${r.status} ${j.error || ''}`);

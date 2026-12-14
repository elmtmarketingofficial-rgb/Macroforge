/* In-memory stand-in for the Upstash REST helper in api/_store.js: the same
   call shape — redis('CMD', ...args) — and the same result shapes Upstash
   returns (strings for GET, integers for counters, 'OK' or null for SET).

   EVAL is not a Lua interpreter: it recognises exactly the two scripts the
   server uses (CAS_LUA from api/_sync-core.js, LINK_UPDATE_LUA from
   api/_elite-core.js) by their text and runs a line-for-line JS copy of each.
   Any other script throws, so a new script cannot be added to the server
   without a test noticing. That the real Lua behaves like these copies is
   checked only against production Redis, not here. */
// @ts-ignore — plain JS module
import { CAS_LUA } from '../api/_sync-core.js';
// @ts-ignore — plain JS module
import { LINK_UPDATE_LUA } from '../api/_elite-core.js';

export type RedisFn = (...cmd: any[]) => Promise<any>;

export function createRedisMock() {
  const kv = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const hashes = new Map<string, Map<string, string>>();
  const lists = new Map<string, string[]>();
  const calls: any[][] = [];
  let beforeEval: null | (() => void | Promise<void>) = null;

  const redis: RedisFn = async (...cmd: any[]) => {
    calls.push(cmd);
    const [op, ...a] = cmd.map((x, i) => (i === 0 ? String(x).toUpperCase() : x));
    switch (op) {
      case 'GET': return kv.has(a[0]) ? kv.get(a[0]) : null;
      case 'MGET': return a.map((k: string) => (kv.has(k) ? kv.get(k) : null));
      case 'SET': {
        const nx = a.slice(2).map((x: any) => String(x).toUpperCase()).includes('NX');
        if (nx && kv.has(a[0])) return null;
        kv.set(a[0], String(a[1]));
        return 'OK';
      }
      case 'DEL': {
        let n = 0;
        for (const k of a) { if (kv.delete(k)) n++; if (sets.delete(k)) n++; if (hashes.delete(k)) n++; }
        return n;
      }
      case 'INCR': case 'DECR': case 'INCRBY': case 'DECRBY': {
        const by = op === 'INCR' || op === 'DECR' ? 1 : Number(a[1]);
        if (!Number.isInteger(by)) throw new Error(`redis-mock: ${op} needs an integer`);
        const v = Number(kv.get(a[0]) || 0) + (op.startsWith('INCR') ? by : -by);
        kv.set(a[0], String(v));
        return v;
      }
      case 'EXPIRE': return kv.has(a[0]) || sets.has(a[0]) ? 1 : 0;
      case 'SADD': {
        const s = sets.get(a[0]) || new Set<string>(); sets.set(a[0], s);
        let n = 0; for (const m of a.slice(1)) if (!s.has(String(m))) { s.add(String(m)); n++; }
        return n;
      }
      case 'SREM': {
        const s = sets.get(a[0]); if (!s) return 0;
        let n = 0; for (const m of a.slice(1)) if (s.delete(String(m))) n++;
        if (!s.size) sets.delete(a[0]);
        return n;
      }
      case 'SMEMBERS': return [...(sets.get(a[0]) || [])];
      case 'SCARD': return (sets.get(a[0]) || new Set()).size;
      case 'SISMEMBER': return (sets.get(a[0]) || new Set()).has(String(a[1])) ? 1 : 0;
      /* hashes (the push subscriptions in mf:subs) */
      case 'HSET': {
        const h = hashes.get(a[0]) || new Map<string, string>(); hashes.set(a[0], h);
        let n = 0; for (let i = 1; i + 1 < a.length; i += 2) { if (!h.has(String(a[i]))) n++; h.set(String(a[i]), String(a[i + 1])); }
        return n;
      }
      case 'HGET': { const h = hashes.get(a[0]); return h && h.has(String(a[1])) ? h.get(String(a[1])) : null; }
      case 'HMGET': { const h = hashes.get(a[0]); return a.slice(1).map((f: any) => (h && h.has(String(f)) ? h.get(String(f)) : null)); }
      case 'HDEL': {
        const h = hashes.get(a[0]); if (!h) return 0;
        let n = 0; for (const f of a.slice(1)) if (h.delete(String(f))) n++;
        if (!h.size) hashes.delete(a[0]);
        return n;
      }
      case 'HVALS': { const h = hashes.get(a[0]); return h ? [...h.values()] : []; }
      case 'HLEN': { const h = hashes.get(a[0]); return h ? h.size : 0; }
      case 'HEXISTS': { const h = hashes.get(a[0]); return h && h.has(String(a[1])) ? 1 : 0; }
      case 'HINCRBY': {
        const h = hashes.get(a[0]) || new Map<string, string>(); hashes.set(a[0], h);
        const v = Number(h.get(String(a[1])) || 0) + Number(a[2]); h.set(String(a[1]), String(v)); return v;
      }
      case 'PFADD': { const s2 = sets.get(a[0]) || new Set<string>(); sets.set(a[0], s2); const had = s2.has(String(a[1])); s2.add(String(a[1])); return had ? 0 : 1; }
      case 'LPUSH': { const l = lists.get(a[0]) || []; lists.set(a[0], l); for (const v of a.slice(1)) l.unshift(String(v)); return l.length; }
      case 'LTRIM': { const l = lists.get(a[0]); if (l) lists.set(a[0], l.slice(Number(a[1]), Number(a[2]) + 1)); return 'OK'; }
      case 'LRANGE': { const l = lists.get(a[0]) || []; return l.slice(Number(a[1]), Number(a[2]) + 1); }
      case 'HGETALL': { const h = hashes.get(a[0]); return h ? [...h.entries()].flat() : []; }
      case 'EVAL': {
        if (a[0] !== CAS_LUA && (!LINK_UPDATE_LUA || a[0] !== LINK_UPDATE_LUA)) throw new Error('redis-mock: unknown Lua script');
        if (beforeEval) { const f = beforeEval; beforeEval = null; await f(); }
        if (a[0] === LINK_UPDATE_LUA) {
          // KEYS: pair, link record, member's link set; ARGV: link id, new record
          const [pairKey, linkKey, setKey, id, rec] = [a[2], a[3], a[4], String(a[5]), String(a[6])];
          if (kv.get(pairKey) !== id) return 0;
          if (!(sets.get(setKey) || new Set()).has(id)) return 0;
          kv.set(linkKey, rec);
          return 1;
        }
        const [revKey, dataKey] = [a[2], a[3]];
        const cur = Number(kv.get(revKey) || '0');
        if (cur === Number(a[4])) { kv.set(revKey, String(cur + 1)); kv.set(dataKey, String(a[5])); return cur + 1; }
        return -cur;
      }
      default: throw new Error(`redis-mock: unsupported command ${op}`);
    }
  };

  /** What api/_store.js pipeline() does, one command after another. */
  const pipeline = async (cmds: any[][]) => { const out: any[] = []; for (const c of cmds) out.push(await redis(...c)); return out; };

  return {
    redis,
    pipeline,
    lists,
    kv,
    sets,
    hashes,
    calls,
    /** Run something (e.g. another device's push) just before the next EVAL — a race on demand. */
    raceBeforeNextEval(f: () => void | Promise<void>) { beforeEval = f; },
    keys: (prefix: string) => [...kv.keys(), ...sets.keys(), ...hashes.keys()].filter((k) => k.startsWith(prefix)),
  };
}

/** Minimal Vercel-style req/res pair for driving a handler. */
export function call(handler: (req: any, res: any) => Promise<any>, req: { method: string; query?: any; body?: any; headers?: any }) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    let status = 200;
    const res: any = {
      status(s: number) { status = s; return res; },
      json(b: any) { resolve({ status, body: b }); return res; },
      end() { resolve({ status, body: null }); return res; },
      send(b: any) { resolve({ status, body: b }); return res; },
      setHeader() { return res; },
    };
    Promise.resolve(handler({ headers: {}, ...req }, res)).catch(reject);
  });
}

/* Runs MacroForge's api/ handlers the way Vercel calls them, for tests and the
   browser walk-through: vercel.json's rewrites (read from the real file, so a
   wrong rewrite fails a test), the incoming query merged with the rewrite's
   own, the body parsed by content type, and the res.status().json() helpers.

   Not a Vercel clone — only what these handlers rely on. Two behaviours are
   assumptions about Vercel that only a deployment can confirm, and are
   written down in CONNECTOR-VERIFY.md: (1) a rewrite keeps the incoming query
   string and adds its own parameters, the rewrite's winning on a clash;
   (2) application/x-www-form-urlencoded bodies arrive parsed. */
import { readFileSync } from 'node:fs';
import http from 'node:http';

export function loadVercelConfig() {
  return JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
}

/** A literal-source rewrite (all of MacroForge's are literal), or null. */
export function rewriteOf(pathname, config = loadVercelConfig()) {
  const r = (config.rewrites || []).find((x) => x.source === pathname);
  return r ? r.destination : null;
}

function parseBody(raw, contentType) {
  if (!raw) return { body: undefined };
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (ct === 'application/json') {
    try { return { body: JSON.parse(raw) }; } catch { return { error: true }; }
  }
  if (ct === 'application/x-www-form-urlencoded') {
    const out = {};
    for (const [k, v] of new URLSearchParams(raw)) out[k] = k in out ? [].concat(out[k], v) : v;
    return { body: out };
  }
  if (ct.startsWith('text/')) return { body: raw };
  return { body: Buffer.from(raw) };
}

/**
 * @param {Record<string, Function>} functions  path → handler, e.g. {'/api/elite': handler}
 * @returns {(r: {method: string, url: string, headers?: object, body?: string, ip?: string}) => Promise<{status: number, headers: Record<string,string>, body: string, path: string}>}
 */
export function createVercel(functions) {
  const config = loadVercelConfig();
  return async function dispatch({ method, url, headers = {}, body: raw = '', ip = '127.0.0.1' }) {
    const u = new URL(url, 'http://vercel.local');
    const dest = rewriteOf(u.pathname, config);
    const target = dest ? new URL(dest, 'http://vercel.local') : u;
    const query = {};
    for (const [k, v] of u.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
    if (dest) for (const [k, v] of target.searchParams) query[k] = v; // the rewrite's parameter wins
    const fn = functions[target.pathname];
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (!fn) return { status: 404, headers: {}, body: '', path: target.pathname };
    const parsed = parseBody(raw, lower['content-type']);
    if (parsed.error) return { status: 400, headers: { 'content-type': 'text/plain' }, body: 'Invalid JSON', path: target.pathname };

    const out = { status: 200, headers: {}, chunks: [] };
    let ended;
    const done = new Promise((r) => { ended = r; });
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader(k, v) { out.headers[k.toLowerCase()] = String(v); },
      getHeader(k) { return out.headers[k.toLowerCase()]; },
      status(code) { this.statusCode = code; return this; },
      json(obj) { this.setHeader('Content-Type', 'application/json'); return this.end(JSON.stringify(obj)); },
      send(x) { return this.end(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)); },
      end(x) { if (x !== undefined) out.chunks.push(String(x)); this.headersSent = true; out.status = this.statusCode; ended(); return this; },
    };
    const req = { method, url: target.pathname + target.search, headers: lower, query, body: parsed.body, socket: { remoteAddress: ip } };
    await fn(req, res);
    await done;
    return { status: out.status, headers: out.headers, body: out.chunks.join(''), path: target.pathname };
  };
}

/** A dispatcher on a real loopback port. `make(url)` builds it once the port is
 *  known (the connector needs its own address). Every request is recorded. */
export async function listenVercel(make) {
  const requests = [];
  let dispatch = null;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const r = await dispatch({ method: req.method, url: req.url, headers: req.headers, body: raw, ip: '127.0.0.1' });
    requests.push({ method: req.method, url: req.url, path: r.path, status: r.status, headers: req.headers, body: raw });
    res.writeHead(r.status, r.headers);
    res.end(r.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  dispatch = await make(url);
  return { url, server, requests, close: () => new Promise((r) => server.close(r)) };
}

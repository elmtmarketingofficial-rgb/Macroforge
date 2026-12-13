/* Elite, trainer accounts, the Elite coach chat and the hosted assistant
   connector — one function for all of it (the Hobby plan's cap is 12 functions
   and MacroForge uses all 12).

   POST /api/elite {action, ...}: the Elite actions and every rule they enforce
   are in _elite-core.js; the connect page's actions are in _connector.js.
   vercel.json rewrites /mcp, /oauth/* and the /.well-known documents here with
   ?route=<name>, and those go to the connector's routes. */
import { configured as storeConfigured, redis as storeRedis } from './_store.js';
import { createElite } from './_elite-core.js';
import { createConnector, ipOf, placeOf } from './_connector.js';

/** The function, over any store: production's Upstash, or the tests' in-memory one. */
export function createEliteHandler({ redis, configured, env = process.env, now, log = console, elite: given } = {}) {
  const elite = given || createElite({ redis, env, ...(now ? { now } : {}), log });
  const connector = createConnector({ redis, elite, env, ...(now ? { now } : {}), log });

  return async function handler(req, res) {
    const route = req.query ? req.query.route : undefined;
    if (route !== undefined) {
      if (!configured) return res.status(503).json({ error: 'storage not configured' });
      return connector.route(typeof route === 'string' ? route : '', req, res);
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).end();
    }
    if (!configured) return res.status(503).json({ error: 'storage not configured' });
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    /* ctx carries only what the request itself proves (its address and its
       Origin header); nothing in it comes from the body. The connector's
       actions also get roughly where it came from (Vercel's city and country
       headers), for the phone to show beside a pairing code; nothing else
       sees it, and it is never logged. */
    const ctx = { ip: ipOf(req), origin: req.headers ? req.headers.origin : undefined };
    const { status, body: out } = connector.owns(body.action) ? await connector.action(body, { ...ctx, place: placeOf(req) }) : await elite.handle(body, ctx);
    return res.status(status).json(out);
  };
}

export default createEliteHandler({ redis: storeRedis, configured: storeConfigured });

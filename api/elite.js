/* Elite, trainer accounts and the Elite coach chat — one function for all of
   it (the plan's function count is capped). POST {action, ...}; the actions
   and every rule they enforce are in _elite-core.js. */
import { configured, redis } from './_store.js';
import { createElite } from './_elite-core.js';

const elite = createElite({ redis });

const ipOf = (req) =>
  String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  if (!configured) return res.status(503).json({ error: 'storage not configured' });
  res.setHeader('Cache-Control', 'no-store');
  const { status, body } = await elite.handle(req.body || {}, { ip: ipOf(req) });
  return res.status(status).json(body);
}

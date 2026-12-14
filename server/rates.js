/* Exchange rates for showing prices in other currencies (display only: shops charge in baht). The European Central
   Bank's daily reference rates (free, no key, published around 16:00 CET on working days) are EUR-based; here they
   become "1 baht = x". Kept in memory for 6 hours; if the ECB can't be reached the last good rates stay, and before
   the first success GET /api/rates answers 503 (the site then shows baht only). RATES_URL=off turns fetching off. */
import { Hono } from 'hono';
import { CURRENCIES } from '../src/currency-list.js';

const ECB = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const TTL = 6 * 3600_000;

export function parseEcb(xml) {
  const date = xml.match(/time=['"](\d{4}-\d{2}-\d{2})['"]/)?.[1];
  const eur = Object.fromEntries([...xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)].map(([, c, r]) => [c, Number(r)]));
  eur.EUR = 1;
  if (!date || !eur.THB) return null;
  const rates = Object.fromEntries(CURRENCIES.map(([c]) => c).filter((c) => eur[c]).map((c) => [c, eur[c] / eur.THB]));
  return { base: 'THB', date, source: 'ECB', rates };
}

export function ratesRoutes({ url = process.env.RATES_URL || ECB, fetcher = fetch, log = console } = {}) {
  const r = new Hono();
  let cached = null, at = 0, pending = null;
  const refresh = async () => {
    const res = await fetcher(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`ecb ${res.status}`);
    const parsed = parseEcb(await res.text());
    if (!parsed) throw new Error('ecb: no THB rate');
    cached = parsed; at = Date.now();
  };
  r.get('/rates', async (c) => {
    if (url !== 'off' && Date.now() - at > TTL) {
      pending ||= refresh().catch((e) => log.warn?.(`rates: ${e.message}`)).finally(() => { pending = null; });
      if (!cached) await pending;   // the first time waits; later ones answer with what is there and refresh behind
    }
    if (!cached) return c.json({ error: 'rates_unavailable' }, 503);
    c.header('cache-control', 'public, max-age=3600');
    return c.json(cached);
  });
  return r;
}

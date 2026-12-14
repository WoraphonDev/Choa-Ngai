/* Request helpers: checking input with Zod, who is asking, and the shared shapes of inputs. */
import { z } from 'zod';
import { fail } from './errors.js';
import { addDays, diffDays, rentalDays } from './pricing.js';

/** Parse input or answer 422 { error: 'invalid', issues: [{ path, message }] }. */
export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) fail(422, 'invalid', { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return r.data;
}
export const body = async (c) => { try { return await c.req.json(); } catch { return fail(400, 'bad_json'); } };

export const userId = (c) => c.get('userId') || fail(401, 'unauthenticated');

export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
export const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'uuid');
export const slug = z.string().regex(/^[a-z0-9-]{1,80}$/, 'slug');
export const ref = z.string().regex(/^\d{4}\.\d{3}\.\d{3}$/, 'booking number');

/** Today in Thailand, where every shop is. */
export const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

/** A rental period: from today on, at most 90 days. */
export const period = z.object({ from: day, to: day, pick: time.default('10:00'), drop: time.default('10:00') });
export function checkPeriod(p) {
  if (p.from < todayTh()) fail(422, 'past_date');
  if (diffDays(p.from, p.to) < 0 || (p.from === p.to && p.drop <= p.pick)) fail(422, 'bad_period');
  if (rentalDays(p.from, p.to, p.pick, p.drop) > 90 || p.from > addDays(todayTh(), 365)) fail(422, 'period_too_long');
  return p;
}

/* Request helpers: checking input with Zod, who is asking, and the shared shapes of inputs. */
import { z } from 'zod';
import { fail } from './errors.js';
import { addDays, diffDays, rentalDays } from './pricing.js';
import { BOOK_AHEAD_DAYS, MAX_RENTAL_DAYS } from '../../src/data/rental-limits.js';

/** Parse input or answer 422 { error: 'invalid', issues: [{ path, message }] }. */
export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) fail(422, 'invalid', { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return r.data;
}
export const body = async (c) => {
  let data;
  try { data = await c.req.json(); } catch { return fail(400, 'bad_json'); }
  /* a NUL character: PostgreSQL text cannot hold it, so it is refused here, not as a 500 (QA L22) */
  if (JSON.stringify(data).includes('\\u0000')) fail(422, 'invalid_text');
  return data;
};

export const userId = (c) => c.get('userId') || fail(401, 'unauthenticated');

/* a real calendar day: 2026-02-30 or 2026-13-01 is refused here (422), not by the database (500, QA L1) */
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
  .refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'YYYY-MM-DD');
/* a phone number someone can call: digits with + ( ) - . and spaces only, 6 to 15 digits (E.164 has at most 15) (QA M1) */
/* a person's name as others may see it (reviews, the shop's inbox): no invisible or right-to-left control characters,
   no markup, and not passing for the platform's own team (QA L26) */
const UNSEEN = /[\u0000-\u001f\u007f­​-‏‪-‮⁠-⁩﻿]/g;
const OURS = /เช่าง่าย|ทีมงาน|แอดมิน|easy\s*rent|chou\s*ngang|k[\s._-]*i[\s._-]*c[\s._-]*k[\s._-]*r[\s._-]*e[\s._-]*n[\s._-]*t|คิก[\s._-]*เร[้็]?น[ทต]|\badmin\b|\bsupport\b|\bofficial\b|\bmoderator\b/i;
export const personName = (max = 100) => z.string().transform((x) => x.replace(UNSEEN, '').replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(max).refine((x) => !/[<>]/.test(x), 'name_not_allowed'));
/** a name or address a shop types that every visitor then reads (its Thai name, its area, its address): cleaned as a
    person's name is, no < > (FIX-03: an area's name went into the destination guides as markup) */
export const plainName = (min, max) => personName(max).pipe(z.string().min(min));
/** free text a traveller writes for the shop (a special request, the address to bring the bike to, a note to a trip's
    organiser): line breaks and tabs stay, other control characters and invisible direction marks go (FIX-30). It is
    shown escaped everywhere; this keeps junk and text-flipping marks out of the shop's list and the emails */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const note = (max) => z.string().transform((x) => x.replace(CONTROL, '').trim()).pipe(z.string().max(max));
/** the name on a booking (the booker, the rider, a trip guest): cleaned as a profile name is, and never empty. It
    reaches the shop's list and the emails, where markup is only clutter (QA-07) */
export const guestName = personName().pipe(z.string().min(1));
/** a name that reads as the platform's own team: refused when a traveller picks it (a name kept from before stays) */
export const posesAsTeam = (x) => typeof x === 'string' && OURS.test(x);

export const phone = z.string().trim().max(30).regex(/^\+?[\d\s().-]+$/, 'phone')
  .refine((v) => { const n = v.replace(/\D/g, '').length; return n >= 6 && n <= 15; }, 'phone');
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
export const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'uuid');
export const slug = z.string().regex(/^[a-z0-9-]{1,80}$/, 'slug');
export const ref = z.string().regex(/^\d{4}\.\d{3}\.\d{3}$/, 'booking number');

/** Today in Thailand, where every shop is. */
export const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

/** The time now in Thailand, "HH:MM". */
export const nowTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(11, 16);

/** A rental period: from today on, at most 90 days. book: a booking or a move to new dates, so a pick-up today must
    still be ahead (a search for today may show what is free all the same). Pentest round 2, B1 */
export const period = z.object({ from: day, to: day, pick: time.default('10:00'), drop: time.default('10:00') });
/** how far ahead a pick-up may be, the longest rental, and so the days of calendar every bike needs (lib/calendar.js) */
export { BOOK_AHEAD_DAYS, MAX_RENTAL_DAYS };
export const CALENDAR_DAYS = BOOK_AHEAD_DAYS + MAX_RENTAL_DAYS + 1;
export function checkPeriod(p, { book = false } = {}) {
  if (p.from < todayTh()) fail(422, 'past_date');
  if (book && p.from === todayTh() && p.pick <= nowTh()) fail(422, 'past_time');
  if (diffDays(p.from, p.to) < 0 || (p.from === p.to && p.drop <= p.pick)) fail(422, 'bad_period');
  if (rentalDays(p.from, p.to, p.pick, p.drop) > MAX_RENTAL_DAYS || p.from > addDays(todayTh(), BOOK_AHEAD_DAYS)) fail(422, 'period_too_long');
  return p;
}

/* The calendar for a rental's days, everywhere one is chosen: the kit's dateRange with this site's limits. A pick-up can be
   up to 365 days ahead and its return up to 90 days later (data/rental-limits.js), so the days past the last pick-up
   open only while a return is being chosen. */
import * as C from '@gecko-ui-kit/components';
import { today } from './data/catalog.js';
import { MAX_RENTAL_DAYS, inReach, lastPickUp, lastReturn } from './data/rental-limits.js';
import { LOCALE } from './i18n.js';

/** rentalCalendar(el, { closed: (day) => true for a day the shop is closed, onChange, ...the kit's options }) */
export function rentalCalendar(el, { closed = () => false, onChange, ...more } = {}) {
  const now = today(), last = lastPickUp(now);
  let from = null;   // the pick-up, while its return is still to be chosen
  /* the kit reads which days are off when it draws a month; the month on the screen follows here */
  const show = () => el.querySelectorAll('.gk-rp__d').forEach((b) => {
    const day = new Date(b.dataset.n * 864e5).toISOString().slice(0, 10);
    if (day <= last || closed(day)) return;
    const off = !inReach(day, now, from), says = b.getAttribute('aria-label');
    if (off === b.classList.contains('gk-is-off')) return;
    b.classList.toggle('gk-is-off', off);
    if (off) { b.setAttribute('aria-disabled', 'true'); b.setAttribute('aria-label', says + (b.dataset.off || '')); return; }
    b.dataset.off = says.slice(says.lastIndexOf(','));   // ", not available" in the kit's own words
    b.removeAttribute('aria-disabled'); b.setAttribute('aria-label', says.slice(0, says.lastIndexOf(',')));
  });
  const cal = C.dateRange(el, {
    min: now, max: lastReturn(now), maxDays: MAX_RENTAL_DAYS, count: 'nights', locale: LOCALE,
    disabled: (day) => closed(day) || !inReach(day, now, from),
    ...more,
    onChange: (r, dp) => { from = r?.start && !r.end ? r.start : null; show(); onChange?.(r, dp); },
  });
  if (!cal) return cal;
  const set = cal.set;   // set from code to a pick-up alone: its return is still to be chosen, as after a press
  cal.set = (v, how) => { from = v?.start && !v.end ? v.start : null; const out = set(v, how); show(); return out; };
  return cal;
}

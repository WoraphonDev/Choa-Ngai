/* A command whose answer never came (the connection dropped, or a server on the way gave up): the server may have done it.
   So the page asks what the booking is now and shows that, rather than "did not go" over a booking that was cancelled. */
import { forgetOnce } from './remote.js';
import { store } from './store.js';
import { toast } from '@gecko-ui-kit/overlays';
import { T } from './i18n.js';

export { noAnswer as lost } from './shop-live.js';

const nap = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
/** the booking as the server has it now, asked for up to about 4 seconds, or until happened(booking) → { now, done }. now: null when it cannot be reached.
    read: how it is asked for (a shop reads its own side) */
export async function askAgain(id, happened, read = store.refreshBooking) {
  let now = null;
  for (const wait of [0, 1500, 2500]) {
    if (wait) await nap(wait);
    try { now = await read(id); } catch { continue; }
    if (happened(now)) { forgetOnce(`/bookings/${id}/`); return { now, done: true }; }
  }
  return { now, done: false };
}

/** cannot be reached yet: says so, and keeps asking (at once when the connection is back) until it answers, then draws the page again if it is still open:
    redraw(now), the booking as the server has it, undefined when it never answered */
export function keepAsking(id, redraw, read = store.refreshBooking) {
  const hush = toast(T('ยังไม่ได้รับคำตอบ รายการอาจสำเร็จแล้ว ระบบกำลังตรวจให้ ยังไม่ต้องกดซ้ำ'), { warn: true, duration: 6 * 60_000 });   // stays until it is known, and not a moment longer
  let timer = 0, tries = 0, over = false;
  const stop = () => { over = true; hush?.(); clearTimeout(timer); removeEventListener('online', ask); };
  async function ask() {
    clearTimeout(timer);
    if (over) return;
    let now = null; try { now = await read(id); } catch { if (!over) { if (++tries < 60) timer = setTimeout(ask, 5000); else { stop(); if (location.hash.includes(id)) redraw(); } } return; }
    if (over) return;
    stop();
    if (location.hash.includes(id)) redraw(now);
  }
  addEventListener('online', ask);
  timer = setTimeout(ask, 3000);
}

/** a booking left open on the screen: read again when the tab is looked at, and every 10 seconds while it is, until it is over; drawn again only when
    something in it is different, and not while busy() (the next look does it): redraw(now), the booking as the server has it. rest(): something else on
    the page is asking already, so only a return to the tab reads it → stop() */
export function lookAgain(b, redraw, { over = false, busy = () => false, rest = () => false, read = store.refreshBooking, every = 10_000 } = {}) {
  let looking = false, here = true;
  const same = (x) => JSON.stringify(x, (k, v) => (k === 'endsAt' ? undefined : v)), was = same(b);
  const look = async () => {
    if (document.visibilityState !== 'visible' || looking) return;
    looking = true;
    try { const now = await read(b.id); if (here && same(now) !== was && !busy()) redraw(now); } catch { /* the next look tries again */ } finally { looking = false; }
  };
  document.addEventListener('visibilitychange', look);
  const timer = over ? 0 : setInterval(() => { if (!rest()) look(); }, every);
  return () => { here = false; clearInterval(timer); document.removeEventListener('visibilitychange', look); };
}

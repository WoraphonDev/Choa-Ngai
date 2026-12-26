/* A command whose answer never came (the connection dropped, or a server on the way gave up): the server may have done it.
   So the page asks what the booking is now and shows that, rather than "did not go" over a booking that was cancelled. */
import { forgetOnce } from './remote.js';
import { store } from './store.js';
import { toast } from '@gecko-ui-kit/overlays';
import { T } from './i18n.js';

/** no answer at all, or none from our server's own rules (those have a code and a status under 500) */
export const lost = (e) => (e?.status ? e.status >= 500 : !e?.code || e.code === 'network');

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

/** cannot be reached yet: says so, and keeps asking (at once when the connection is back) until it answers, then draws the page again if it is still open */
export function keepAsking(id, redraw, read = store.refreshBooking) {
  toast(T('ยังไม่ได้รับคำตอบ รายการอาจสำเร็จแล้ว ระบบกำลังตรวจให้ ยังไม่ต้องกดซ้ำ'), { warn: true });
  let timer = 0, tries = 0, over = false;
  const stop = () => { over = true; clearTimeout(timer); removeEventListener('online', ask); };
  async function ask() {
    clearTimeout(timer);
    if (over) return;
    try { await read(id); } catch { if (!over) { if (++tries < 60) timer = setTimeout(ask, 5000); else { stop(); if (location.hash.includes(id)) redraw(); } } return; }
    if (over) return;
    stop();
    if (location.hash.includes(id)) redraw();
  }
  addEventListener('online', ask);
  timer = setTimeout(ask, 3000);
}

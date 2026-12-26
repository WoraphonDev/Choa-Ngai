/* They pressed "pay", and the server says that this does not wait to be paid (any more): it was paid in another tab, its time ran out, it was dropped, or money
   came in that a person looks at. The refusal itself says none of it, and frightens whoever has just paid. So the page reads first, and then says what is so. */
import { toast } from '@gecko-ui-kit/overlays';
import { LANG, T } from '../../i18n.js';
import { keepAsking } from '../../lost.js';
import { store } from '../../store.js';
import { factsOf } from './pay-state.js';

const SETTLED = ['payment_not_needed', 'payment_expired', 'change_expired', 'payment_checking'];
/** is this refusal about what became of it, and so to be read again, rather than told? */
export const settled = (err) => err?.status === 409 && SETTLED.includes(err.code);

/** what became of the difference for new dates, in a line: money that is not used first. now: the booking · facts: of that change's payment (pay-state.js) ·
    change: what was waited for · code: the refusal → { text, icon }, or null: it still waits */
export function datesSaid(now, facts, change, code) {
  const m = now.feeMoney, on = now.dateChange;
  const used = !!facts.used || (!on && ['from', 'pick', 'to', 'drop'].every((k) => now[k] === change[k]));
  const money = facts.review ? T('มีเงินเข้ามาแล้วและทีมงานกำลังตรวจสอบ ยังไม่ต้องจ่ายอีก') : m?.held ? T('ได้รับเงินแล้ว กำลังตรวจสอบการคืนเงิน') : m?.returning ? T('ได้รับเงินแล้ว กำลังคืนให้คุณ') : '';
  if (used) return { text: [money, T('จ่ายส่วนต่างแล้ว วันใหม่มีผลแล้ว')].filter(Boolean).join(' · '), icon: 'calendar' };
  if (money) return { text: money, icon: 'wallet' };
  if (on) return null;
  if (m?.checking) return { text: T('กำลังตรวจว่ามีเงินเข้าหรือไม่ ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ'), icon: 'refresh' };
  if (m?.returned) return { text: T('ส่งเงินคืนเข้าช่องทางเดิมแล้ว'), icon: 'wallet' };
  const paid = facts.linked ? `${LANG === 'en' ? '.' : ''} ${T('ถ้าคุณจ่ายส่วนต่างไปแล้ว ไม่ต้องจ่ายซ้ำ เราจะคืนเงินเต็มจำนวน')}` : '';   // they had a way to pay, and the money may be behind
  return { text: (now.status === 'cancelled' ? T('การจองนี้ถูกยกเลิกแล้ว') : code === 'change_expired' ? T('หมดเวลาจ่ายส่วนต่างแล้ว การจองเดิมยังอยู่ครบ') : T('ไม่ได้รอจ่ายส่วนต่างแล้ว การจองเดิมยังอยู่ครบ')) + paid, icon: 'info' };
}

/** reads the booking and the payment, then says it, then draws the page: in that order. No answer: "being checked", as everywhere (lost.js), and asked until there is.
    redraw(): the page as it is now · here(): is its page still the one on the screen? */
export async function tellDates({ id, change, code, redraw, here = () => location.hash.includes(id), read = store.feePaid, money = factsOf, tell = toast, later = keepAsking }, again = false) {
  const [now, facts] = await Promise.all([read(id).catch(() => null), change.simulate ? {} : money(id, { change: change.id, ask: true })]);
  if (!here()) return;
  if (!now || (!facts && !again)) { later(id, (known) => (known ? tellDates({ id, change, code, redraw, here, read, money, tell, later }, true) : redraw())); return; }
  const said = datesSaid(now, facts ?? {}, change, code);   // the payment cannot be read twice in a row: the booking alone says the most of it
  if (said) tell(said.text, { icon: said.icon });
  redraw();
}

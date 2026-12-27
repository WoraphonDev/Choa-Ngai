/* เช่าต่อ: more days while the traveller has the bikes (0099, server/routes/extensions.js). On the booking's page: the button, the
   request the shop has not answered, or how the last one ended; and the dialog that asks. What it would cost and how far it
   can go are the server's answers, never worked out here. b.ext: remote.js extOf. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { MODELS, addDays, iso } from '../../data/catalog.js';
import { SETTINGS } from '../../config.js';
import { errorText } from '../../error-words.js';
import { T } from '../../i18n.js';
import { store } from '../../store.js';
import { askAgain, keepAsking, lost } from '../../lost.js';
import { TIMES, bahtSum, bahtExact, closedText, dShort, daysText, esc, icon } from '../../ui.js';

const over = (b) => new Date(`${b.to}T${b.drop}:00+07:00`) <= new Date();
const ENDED = { declined: () => T('ร้านไม่รับคำขอเช่าต่อ วันคืนรถเหมือนเดิม'), sold_out: () => T('รถไม่ว่างในวันที่ขอเช่าต่อ วันคืนรถเหมือนเดิม ลองขอจำนวนวันน้อยลงได้'), expired: () => T('ร้านไม่ได้ตอบคำขอเช่าต่อก่อนเวลาคืนรถ วันคืนรถเหมือนเดิม') };

/** what stops it besides the bikes, said before anything is pressed (0110) */
const closesLine = (last) => (last ? `<p class="cn-warnline" data-closes>${icon('info')}<span>${esc(errorText({ code: 'shop_closes', body: { last } }))}</span></p>` : '');
const stopLine = (code) => `<p class="cn-warnline" data-stop>${icon('info')}<span>${esc(errorText({ code }))}</span></p>`;

/** for the card "จัดการการจอง" while the bikes are out */
export const extendBox = (b) => {
  if (!store.remote || b.status !== 'riding' || !b.ext) return '';
  const { waiting: w, last, freeLeft, usedDays } = b.ext, stop = b.extendStop;
  if (w) return `<section class="cn-datewait" data-extwait><b>${T('รอร้านยืนยันเช่าต่อ')}</b>
    <dl><div><dt>${T('ขอคืนรถ')}</dt><dd>${dShort(w.to)} ${w.drop} (+${daysText(w.days)})</dd></div><div><dt>${T('จ่ายที่ร้านเพิ่ม')}</dt><dd>${bahtExact(w.amount)}</dd></div><div><dt>${T('ค่าจองเพิ่ม')}</dt><dd>${bahtSum(0)}</dd></div>${w.over ? `<div><dt>${T('แล้วจองต่ออีก')}</dt><dd>${daysText(w.over.days)} (${dShort(w.over.to)} ${w.over.drop})</dd></div>` : ''}</dl>
    ${w.over ? `<p class="cn-small">${icon('info')} ${T('เมื่อร้านยืนยันวันต่อฟรี คุณจึงจ่ายค่าจองและจองวันที่เกินได้')}</p>` : ''}
    <p class="cn-small">${icon('clock')} ${T('ตอนนี้ยังต้องคืนรถ {day} {time} น. เหมือนเดิม ถ้าร้านไม่ตอบก่อนเวลานี้ คำขอหมดอายุ ระหว่างรอรถยังไม่ถูกกันไว้ให้', { day: dShort(b.to), time: b.drop })}</p>
    ${C.btn(T('ถอนคำขอ'), { variant: 'ghost', block: true, attrs: 'data-act="dropextend"' })}</section>`;
  if (b.partWaiting?.review) return `<section class="cn-datewait" data-partreview><b>${T('ได้รับเงินของวันที่ต่อแล้ว กำลังตรวจสอบ')}</b>
    <p class="cn-small">${icon('info')} ${T('ยังไม่ต้องจ่ายอีก ระหว่างนี้ต้องคืนรถ {day} {time} น. เหมือนเดิม', { day: dShort(b.to), time: b.drop })}</p>
    <a class="gk-btn gk-btn--block" href="#/booking-payment/${esc(b.partWaiting.id)}"><span>${T('ดูสถานะการจ่าย')}</span></a></section>`;
  if (b.partWaiting) return `<section class="cn-datewait" data-partwait><b>${T('รอจ่ายค่าจองของวันที่ต่อ')}</b>
    <dl><div><dt>${T('คืนรถถ้าจ่ายแล้ว')}</dt><dd>${dShort(b.partWaiting.to)} ${b.partWaiting.drop} (+${daysText(b.partWaiting.days)})</dd></div></dl>
    <p class="cn-small">${icon('clock')} ${T('กันรถไว้ให้ระหว่างจ่าย ถ้าไม่จ่ายทันเวลา ต้องคืนรถ {day} {time} น. เหมือนเดิม', { day: dShort(b.to), time: b.drop })}</p>
    <a class="gk-btn gk-btn--primary gk-btn--block" href="#/booking-payment/${esc(b.partWaiting.id)}"><span>${T('ไปจ่ายค่าจอง')}</span></a></section>`;
  if (b.partOffer && !over(b)) return `<section class="cn-datewait" data-partoffer><b>${T('อีก {days} ที่ขอไว้ ยังไม่ได้จอง', { days: daysText(b.partOffer.days) })}</b>
    <p class="cn-small">${icon('info')} ${T('ร้านยืนยันวันต่อฟรีแล้ว ส่วนที่เกินถึง {day} {time} น. ยังไม่ได้กันรถให้จนกว่าจะกดจ่ายค่าจอง คนอื่นจองไปก่อนได้', { day: dShort(b.partOffer.to), time: b.partOffer.drop })}</p>
    ${stop.part ? stopLine(stop.part) : `${closesLine(b.partOffer.to > (stop.last ?? '9999') && stop.last)}${C.btn(T('ดูราคาและจองวันที่เหลือ'), { icon: 'calendar', variant: 'primary', block: true, attrs: 'data-act="extend" data-offer aria-haspopup="dialog"' })}`}</section>`;
  const none = freeLeft < 1, say = usedDays ? T('ใช้วันต่อฟรีครบ {n} วันแล้ว ต่ออีกได้โดยจ่ายค่าจองของวันที่เพิ่ม', { n: Number(usedDays) }) : T('ต่อได้โดยจ่ายค่าจองของวันที่เพิ่ม');
  return `${last && ENDED[last.status] ? `<p class="cn-warnline" data-extlast>${icon('info')}<span>${ENDED[last.status]()}</span></p>` : ''}
    ${b.extendOpen && !over(b) ? none && stop.part ? stopLine(stop.part) : `${closesLine(stop.last)}${C.btn(T('ขอเช่าต่อ'), { icon: 'calendar', variant: 'primary', block: true, attrs: `data-act="extend" aria-haspopup="dialog" ${none ? 'aria-describedby="cn-noextend"' : ''}` })}
    ${none ? `<p class="cn-muted cn-small cn-manage__why" id="cn-noextend">${say}</p>` : ''}` : ''}`;
};

/** what the dialog says once the days chosen go past the free ones: the two apart, each with what is paid where and when */
const overHTML = (v, next, b) => `<p><b>${T('คืนรถ {day} {time} น.', { day: dShort(next.to), time: next.drop })}</b> · ${T('ต่ออีก {days}', { days: daysText(v.days) })}</p>
  <dl class="cn-sums">${v.free ? `<div><dt>${T('วันต่อฟรี {days} จ่ายที่ร้าน', { days: daysText(v.free.days) })}</dt><dd>${bahtExact(v.free.amount)}</dd></div>` : ''}
    <div><dt>${T('วันที่เกิน {days} จ่ายที่ร้าน', { days: daysText(v.over.days) })}</dt><dd>${bahtExact(v.over.amount)}</dd></div>
    ${v.over.lines.length > 1 ? v.over.lines.map((l) => `<div class="is-sub"><dt>${l.kind === 'bike' ? `${Number(l.qty)} × ${esc(l.name)}` : esc(T(l.name))}</dt><dd>${bahtExact(l.amount)}</dd></div>`).join('') : ''}
    <div class="is-total"><dt>${T('ค่าจองของวันที่เกิน จ่ายในเว็บ')}</dt><dd>${bahtExact(v.over.fee)}</dd></div></dl>
  <p class="cn-small">${v.free ? T('ร้านยืนยันวันต่อฟรีก่อน แล้วคุณจึงจ่ายค่าจองของวันที่เกิน ระหว่างนี้ยังไม่ได้กันรถให้ และราคาอาจเปลี่ยน') : T('กดแล้วกันรถให้ {n} นาทีเพื่อจ่ายค่าจอง ถ้าไม่จ่าย ต้องคืนรถ {day} {time} น. เหมือนเดิม', { n: Number(SETTINGS['booking.hold_minutes']), day: dShort(b.to), time: b.drop })}</p>
  <p class="cn-warnline">${icon('alert')}<span>${T('วันที่เกินยกเลิกหรือเปลี่ยนวันไม่ได้ และไม่คืนค่าจอง แม้คืนรถก่อน')}</span></p>`;

/** the dialog: a day and a time, and what it would be, before it is sent */
export async function askExtend(b, shop, anchor, done, app) {
  let far;
  anchor.disabled = true;
  try { far = await store.extendLook(b.id); } catch (e) { toast(errorText(e) || T('โหลดไม่ได้ ลองใหม่อีกครั้ง'), { warn: true }); await store.refreshBooking(b.id).catch(() => {}); done(); return; } finally { anchor.disabled = false; }
  if (far.partStop && !far.freeLeft) { toast(errorText({ code: far.partStop }), { warn: true }); await store.refreshBooking(b.id).catch(() => {}); done(); return; }   // changed since the page was drawn
  const dayOf = (n) => iso(addDays(b.to, n)), max = Number(far.maxAll);
  /* how many days on it may go, whatever bikes are free: the free ones alone, or to the day the shop closes */
  let stopAt = far.partStop ? Number(far.freeLeft) : far.freeLeft + 90;
  while (far.lastDay && stopAt > 0 && dayOf(stopAt) > far.lastDay) stopAt--;
  const last = Math.min(max + 1, stopAt), offer = anchor.hasAttribute('data-offer') && b.partOffer, next = offer ? { to: offer.to, drop: offer.drop } : { to: dayOf(Math.min(1, max, stopAt)), drop: b.drop };
  if (next.to > dayOf(stopAt)) next.to = dayOf(stopAt);
  if (next.to === b.to && next.drop <= b.drop) next.drop = TIMES.find((x) => x > b.drop) ?? b.drop;   // the same day: only later in it
  const clocks = [...new Set([...TIMES, b.drop, next.drop])].sort();
  const later = (n) => n > 0 || clocks.some((x) => x > b.drop);
  modal({
    title: T('ขอเช่าต่อ'), sub: `${shop.name} · ${b.lines.map((l) => `${l.qty} × ${MODELS[l.model]?.name ?? l.modelName}`).join(', ')}`, anchor,
    body: C.raw(`<div class="cn-redate cn-extend">
      <p>${far.freeLeft ? `<b>${T('วันต่อฟรีเหลือ {n} วัน', { n: Number(far.freeLeft) })}</b> <span class="cn-muted">${T('ไม่เสียค่าจองเพิ่ม จ่ายค่าเช่าส่วนต่อที่ร้าน')}</span>` : `<b>${T('วันต่อฟรีหมดแล้ว')}</b> <span class="cn-muted">${T('ต่ออีกได้โดยจ่ายค่าจองของวันที่เพิ่ม ไม่ต้องรอร้านยืนยัน')}</span>`}</p>
      ${closesLine(far.lastDay)}${far.partStop ? stopLine(far.partStop) : ''}
      ${max < 30 && (!max || max < stopAt) ? `<p class="cn-warnline">${icon('info')}<span>${max ? T('ต่อได้สูงสุด {n} วัน หลังจากนั้นรถไม่ว่าง', { n: Number(max) }) : T('รถไม่ว่างแล้วตั้งแต่วันคืนรถ จึงต่อไม่ได้')}</span></p>` : ''}
      ${far.bikes > 1 ? `<p class="cn-muted cn-small">${T('ต่อได้พร้อมกันทั้ง {n} คันในการจองนี้ ถ้าอยากต่อแค่บางคัน ให้จองใหม่', { n: Number(far.bikes) })}</p>` : ''}
      <div class="cn-times"><label class="gk-field cn-times__col"><span>${T('วันคืนรถใหม่')}</span><select class="gk-input" data-to>${Array.from({ length: last + 1 }, (_, n) => (later(n) ? `<option value="${dayOf(n)}"${n > max || !max ? ' disabled' : ''}${dayOf(n) === next.to ? ' selected' : ''}>${dShort(dayOf(n))}${n > max || !max ? ` · ${T('ไม่ว่าง')}` : ''}</option>` : '')).join('')}</select></label>
        <label class="gk-field cn-times__col"><span>${T('เวลาคืนรถ')}</span><select class="gk-input" data-drop>${clocks.map((x) => `<option${x === next.drop ? ' selected' : ''}>${x}</option>`).join('')}</select></label></div>
      <div class="cn-redate__sum" aria-live="polite"></div></div>`),
    foot: C.raw(`${C.btn(T('ยกเลิก'), { attrs: 'data-close' })}${C.btn(T('ส่งคำขอให้ร้าน'), { variant: 'primary', attrs: 'data-ok disabled' })}`),
    onMount: (box, close) => {
      const sum = box.querySelector('.cn-redate__sum'), ok = box.querySelector('[data-ok]');
      let seq = 0, seen = null;
      const warn = (text) => `<p class="cn-warnline">${icon('alert')}<span>${text}</span></p>`;
      const paint = async () => {
        const mine = ++seq; ok.disabled = true;
        if (!max) { sum.innerHTML = ''; return; }
        let v;
        try { v = await store.extendLook(b.id, next); } catch (e) { if (mine === seq) sum.innerHTML = warn(errorText(e) || T('ตรวจวันใหม่ไม่ได้ ลองอีกครั้ง')); return; }
        if (mine !== seq) return;   // another day was chosen while asking
        seen = v;
        const bad = !v.later ? T('เลือกเวลาหลัง {day} {time} น. ซึ่งเป็นกำหนดคืนตอนนี้', { day: dShort(b.to), time: b.drop })
          : v.stopped ? esc(errorText({ code: v.stopped.code, body: v.stopped }))
          : v.short || (v.overFree && !v.over) ? (max ? T('ต่อได้สูงสุด {n} วัน หลังจากนั้นรถไม่ว่าง', { n: max }) : T('รถไม่ว่างแล้วตั้งแต่วันคืนรถ จึงต่อไม่ได้')) : v.closed ? esc(closedText({ ...v.closed, at: 'drop' })) : '';
        if (bad) { sum.innerHTML = warn(bad); return; }
        ok.disabled = !v.open && !offer;
        (ok.querySelector('span') || ok).textContent = v.over && !v.free ? T('จองและไปจ่าย {amount}', { amount: bahtExact(v.over.fee) }) : T('ส่งคำขอให้ร้าน');
        if (v.over) { sum.innerHTML = overHTML(v, next, b); return; }
        sum.innerHTML = `<p><b>${T('คืนรถ {day} {time} น.', { day: dShort(next.to), time: next.drop })}</b> · ${T('ต่ออีก {days}', { days: daysText(v.days) })}</p>
          <dl class="cn-sums">${v.lines.length > 1 ? v.lines.map((l) => `<div class="is-sub"><dt>${l.kind === 'bike' ? `${Number(l.qty)} × ${esc(l.name)}` : esc(T(l.name))}</dt><dd>${bahtExact(l.amount)}</dd></div>`).join('') : ''}
            <div><dt>${T('ค่าเช่าเพิ่ม จ่ายที่ร้าน')}</dt><dd><b>${bahtExact(v.amount)}</b></dd></div><div><dt>${T('ค่าจองเพิ่ม')}</dt><dd>${bahtSum(0)}</dd></div></dl>
          <p class="cn-muted cn-small">${T('เศษของวันนับเป็น 1 วัน · ร้านต้องยืนยันก่อน วันคืนรถจึงเปลี่ยน ระหว่างรอรถยังไม่ถูกกันไว้ให้')}</p>`;
      };
      box.querySelector('[data-to]').addEventListener('change', (e) => { next.to = e.target.value; paint(); });
      box.querySelector('[data-drop]').addEventListener('change', (e) => { next.drop = e.target.value; paint(); });
      paint();
      ok.addEventListener('click', async () => {
        ok.disabled = true; ok.classList.add('gk-is-busy');
        const direct = seen.over && !seen.free;
        try {
          if (direct) { const p = await store.bookPart(b.id, next, seen.partTerms); close(); app.go(`booking-payment/${p.id}`); return; }
          await store.askExtend(b.id, next, seen.terms); close(); toast(T('ส่งคำขอให้ร้านแล้ว ร้านตอบเมื่อไรจะแจ้งทันที'), { icon: 'calendar' }); done(); } catch (e) {
          if (lost(e)) {
            const same = (x) => x && x.to === next.to && x.drop === next.drop, { now, done: went } = await askAgain(b.id, (x) => same(direct ? x.partWaiting : x.ext?.waiting));
            if (went) { close(); if (direct) { app.go(`booking-payment/${now.partWaiting.id}`); return; } toast(T('ส่งคำขอให้ร้านแล้ว ร้านตอบเมื่อไรจะแจ้งทันที'), { icon: 'calendar' }); done(); return; }
            if (!now) { close(); keepAsking(b.id, done); return; }
          }
          ok.classList.remove('gk-is-busy'); M.shake(box.querySelector('.cn-extend')); toast(errorText(e) || T('ส่งคำขอไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
          if (['extension_waiting', 'extension_not_riding', 'extension_off', 'extension_too_late', 'part_waiting', 'part_free_first', 'part_shop_off', 'customer_blocked'].includes(e.code)) { close(); await store.refreshBooking(b.id).catch(() => {}); done(); return; }
          paint();
        }
      });
    },
  });
}

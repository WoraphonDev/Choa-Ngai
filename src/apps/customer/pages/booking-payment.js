/* Paying the booking fee (#/booking-payment/<ref>): the bikes are held while the time on this page runs. The time left comes
   from the server and is counted here on the browser's own stopwatch, so a phone whose clock is wrong shows the same. When
   it runs out the server is asked again, and it alone says what the booking is.
   On a test machine a button pretends the payment (server/routes/fee-payment.js); there is nothing real to pay with yet.
   A booking from the older pay-online trial (Stripe) still opens its own status here (oldPayment). */
import * as C from '@gecko-ui-kit/components';
import { confirm, toast } from '@gecko-ui-kit/overlays';
import { api } from '../../../remote.js';
import { store } from '../../../store.js';
import { errorText } from '../../../error-words.js';
import { bahtExact, daysText, dShort, esc, icon } from '../../../ui.js';
import { loginGate, needsLogin } from '../../../login.js';
import { LANG, T } from '../../../i18n.js';
import { feeRows } from '../price-words.js';
import { thaiClock } from '../../../thai-time.js';
import { askAgain, lost } from '../../../lost.js';

const money = new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' });
const atTh = (iso) => `${dShort(iso)} ${thaiClock(iso)}`;
const left = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function heldHTML(d) {
  const shop = (LANG === 'en' && d.shop.nameEn) || d.shop.nameTh, f = d.feePayment, bikes = d.items.map((i) => `${i.quantity} × ${esc(i.modelName)}`).join(', ');
  const facts = `<dl class="cn-kv">
      <div><dt>${T('หมายเลขการจอง')}</dt><dd class="cn-mono">${esc(d.refNo)}</dd></div>
      <div><dt>${T('ร้าน')}</dt><dd>${esc(shop)}</dd></div>
      <div><dt>${T('รถ')}</dt><dd>${bikes} · ${daysText(d.rentalDays)}</dd></div>
      ${d.partOf ? `<div><dt>${T('ต่อจากการจอง')}</dt><dd class="cn-mono">${esc(d.partOf.ref)}</dd></div><div><dt>${T('เริ่มวันที่ต่อ')}</dt><dd>${atTh(d.pickAt)} ${T('น.')}</dd></div><div><dt>${T('คืนรถถ้าจ่ายแล้ว')}</dt><dd><b>${atTh(d.returnAt)} ${T('น.')}</b></dd></div>` : `<div><dt>${T('รับรถ')}</dt><dd>${atTh(d.pickAt)} ${T('น.')}</dd></div><div><dt>${T('คืนรถ')}</dt><dd>${atTh(d.returnAt)} ${T('น.')}</dd></div>`}
      ${d.trips.map((t) => `<div><dt>${T('ทริป')}</dt><dd>${esc((LANG === 'en' && t.titleEn) || t.titleTh)} · ${dShort(t.day)}</dd></div>`).join('')}</dl>
    <div class="cn-money"><dl class="cn-money__when">${f.status === 'awaiting' || f.status === 'paid' ? feeRows({ total: d.payAtShopAmount / 100, fee: f.amount / 100, feeSaved: d.bookingFee.saved / 100, part: !!d.partOf }, { paid: f.status === 'paid', money: bahtExact })
    : `<div><dt>${T('ค่าเช่า')}</dt><dd>${bahtExact(d.payAtShopAmount / 100)}</dd></div><div><dt>${T('ค่าจอง')}</dt><dd>${bahtExact(f.amount / 100)}</dd></div>`}
      </dl><div class="cn-money__total"><span><b>${T('รวม')}</b></span><b>${bahtExact(d.payTotal / 100)}</b></div></div>`;
  const root = d.partOf && `<a class="gk-btn gk-btn--primary" href="#/trips/${esc(d.partOf.ref)}">${T('กลับไปการเช่านี้')}</a>`, still = d.partOf && T('ต้องคืนรถ {when} น. เหมือนเดิม', { when: esc(atTh(d.partOf.returnAt)) });
  const again = root || `<a class="gk-btn gk-btn--primary" href="#/search/${esc(d.shop.slug)}">${T('จองร้านนี้อีกครั้ง')}</a>`;
  if (d.status === 'awaiting_payment') {
    return `<h2 class="cn-h3">${d.partOf ? T('จ่ายค่าจองของวันที่ต่อ') : T('จ่ายค่าจองเพื่อยืนยันการจอง')}</h2>
      <div class="cn-warnbox">${icon('clock')}<span><b>${T('เหลือเวลา')} <span class="cn-mono" data-left role="timer">${left(Math.ceil(f.leftSeconds))}</span></b>
        ${T('กันรถไว้ให้ถึง {time} น. ถ้าไม่จ่ายภายในเวลานี้ รถจะกลับไปให้คนอื่นจอง', { time: esc(thaiClock(f.expiresAt)) })}${d.partOf ? ` ${still}` : ''}</span></div>
      ${facts}
      ${d.partOf ? `<p class="cn-warnline">${icon('alert')}<span>${T('จ่ายแล้ววันที่ต่อยกเลิกหรือเปลี่ยนวันไม่ได้ และไม่คืนค่าจอง แม้คืนรถก่อน')}</span></p><p class="cn-muted">${T('จ่ายแล้วใช้รถคันเดิมต่อได้เลย ไม่ต้องคืนรถก่อน ไม่มี PIN ใหม่')}</p>` : `<p class="cn-muted">${T('ยังไม่ยืนยันจนกว่าจะได้รับค่าจอง จ่ายแล้วจะได้ PIN และอีเมลยืนยัน')}</p>`}
      <p class="cn-warnline cn-nofee" data-norefund ${d.noRefund ? '' : 'hidden'}>${icon('alert')}<span>${T('<b>พ้นเวลายกเลิกฟรีแล้ว</b> ถ้าจ่ายแล้วยกเลิก หรือไม่มารับรถ จะไม่ได้ค่าจองคืน')}</span></p>
      <div class="cn-book__next">${d.simulate ? C.btn(T('จำลองว่าจ่ายแล้ว {amount}', { amount: bahtExact(f.amount / 100) }), { variant: 'primary', icon: 'check', attrs: 'data-simulate' })
        : `<p class="cn-muted">${T('ตอนนี้รับชำระค่าจองไม่ได้ชั่วคราว ลองใหม่ภายหลัง')}</p>`}
        ${C.btn(d.partOf ? T('ไม่ต่อแล้ว') : T('ยกเลิกการจองนี้'), { variant: 'ghost', attrs: 'data-cancel-booking' })}</div>
      ${d.simulate ? `<p class="cn-demo">${icon('info')}${T('เครื่องทดลอง: ไม่มีการตัดเงินจริง')}</p>` : ''}
      <p data-payment-message role="alert"></p>`;
  }
  if (d.status === 'payment_expired') {
    return `<div class="cn-warnbox is-bad">${icon('clock')}<span><b>${T('หมดเวลาจ่ายแล้ว')}</b> ${T('ปล่อยรถที่กันไว้แล้ว ยังไม่มีการเก็บเงิน ถ้ายังว่างอยู่ คุณจองใหม่ได้')}${d.partOf ? ` ${still}` : ''}</span></div>${facts}<div class="cn-book__next">${again}</div>`;
  }
  if (d.status === 'cancelled' && f.status === 'unpaid') {
    return `<div class="cn-warnbox is-bad">${icon('close')}<span><b>${T('การจองนี้ถูกยกเลิกแล้ว')}</b> ${T('ยังไม่ได้จ่ายค่าจอง จึงไม่มียอดที่ต้องคืน')}${d.partOf ? ` ${still}` : ''}</span></div>${facts}<div class="cn-book__next">${again}</div>`;
  }
  return `<h2 class="cn-h3">${T('จ่ายค่าจองแล้ว {amount}', { amount: bahtExact(f.paidAmount / 100) })}</h2>${facts}<div class="cn-book__next"><a class="gk-btn gk-btn--primary" href="#/trips/${esc(d.partOf?.ref ?? d.refNo)}">${T('ดูการจอง')}</a></div>`;
}

const oldPaymentHTML = (data, ref) => {
  const amount = money.format(data.amount / 100), pending = data.status === 'awaiting_payment';
  return `<h2>${esc(data.refNo)}</h2><p>${T(pending ? 'รอยืนยันการชำระเงิน' :
    data.status === 'cancelled' ? 'การจองถูกยกเลิก' : 'ชำระเงินแล้ว')} · ${amount}</p>
    ${data.refundAmount ? `<p>${T({ succeeded: 'คืนเงินแล้ว', failed: 'คืนเงินไม่สำเร็จ', pending: 'กำลังคืนเงิน' }[data.refundStatus] || 'รอดำเนินการคืนเงิน')} · ${money.format(data.refundAmount / 100)}</p>` : ''}
    ${pending ? `<button type="button" class="gk-btn gk-btn--primary" data-pay-booking>${T('ไปหน้าชำระเงิน')}</button>
      <button type="button" class="gk-btn" data-refresh-payment>${T('ตรวจสถานะอีกครั้ง')}</button>
      <button type="button" class="gk-btn gk-btn--ghost" data-cancel-booking>${T('ยกเลิกการจองนี้')}</button>`
      : `<a class="gk-btn" href="#/trips/${ref}">${T('ดูการจอง')}</a>`}
    <p data-payment-message role="status"></p>`;
};

export default {
  head: () => ({ title: T('จ่ายค่าจอง') }),
  body: () => (needsLogin() ? loginGate(T('การจองนี้')) : `<section class="gk-card cn-setup__card" data-booking-payment><p class="cn-loading">${T('กำลังโหลด…')}</p></section>`),
  mount(el, sub, app, route) {
    const id = route.params.id, ref = encodeURIComponent(id), out = el.querySelector('[data-booking-payment]');
    if (!out) return;
    let open = true, tick = null, resync = null, busy = false, seen = null, unsure = '';   // unsure: 'pay' or 'cancel' was pressed and no answer came: the buttons stay off until the server says what it is
    const stop = () => { clearInterval(tick); clearTimeout(resync); tick = resync = null; };
    const say = (text) => { const m = out.querySelector('[data-payment-message]'); if (m) m.textContent = text; };
    const load = async () => {
      let d;
      try { d = await api(`/bookings/${ref}/payment`); }
      catch (err) {
        if (!open) return;
        /* no answer: what is shown stays, the time keeps running, and it asks again */
        if (seen) { resync = setTimeout(load, 5000); return; }
        stop();
        out.innerHTML = err.status === 404 ? C.empty('search', T('ไม่พบการจองนี้'), '', `<a class="gk-btn gk-btn--primary" href="#/trips">${T('การจองของฉัน')}</a>`)
          : `<p>${T('โหลดสถานะการชำระเงินไม่สำเร็จ')}</p>${C.btn(T('ลองอีกครั้ง'), { attrs: 'data-refresh-payment' })}`;
        return;
      }
      if (!open) return;
      stop();
      if (!d.feePayment) { out.innerHTML = oldPaymentHTML(d, ref); return; }
      const was = seen, asked = unsure; seen = d.status; unsure = '';
      if (asked === 'pay' && d.feePayment.status === 'paid' && d.status === 'confirmed') { const b = await store.refreshBooking(id).catch(() => null); if (open) paidFor(b); return; }   // it went through
      if (was !== d.status || asked) { out.innerHTML = heldHTML(d); if (was) store.refreshBooking(id).catch(() => {}); }   // the lists of this tab keep up
      if (d.status !== 'awaiting_payment') return;
      if (asked === 'pay') say(T('ยังไม่ได้จ่าย กดจ่ายได้อีกครั้ง'));
      out.querySelector('[data-norefund]').hidden = !d.noRefund;   // the free time can end while this page is open
      const end = performance.now() + d.feePayment.leftSeconds * 1000, box = out.querySelector('[data-left]');
      const paint = () => {
        const s = Math.max(0, Math.ceil((end - performance.now()) / 1000));
        box.textContent = left(s);
        if (s > 0) return;
        clearInterval(tick);
        out.querySelectorAll('[data-simulate], [data-cancel-booking]').forEach((b) => { b.disabled = true; });
        resync = setTimeout(load, 300);   // the server's word on it
      };
      paint();
      if (d.feePayment.leftSeconds > 0) tick = setInterval(paint, 500);
      resync ??= setTimeout(load, 30_000);   // a computer that slept stops its stopwatch: asked again now and then
    };
    const back = () => { if (document.visibilityState === 'visible' && seen === 'awaiting_payment' && !busy) { clearTimeout(resync); load(); } };
    document.addEventListener('visibilitychange', back); addEventListener('online', back);
    const paidFor = (b) => { if (open && b?.partOf) { app.go(`trips/${b.partOf.id}`); toast(T('จ่ายแล้ว คืนรถใหม่ {when} น.', { when: `${dShort(b.to)} ${b.drop}` }), { icon: 'check' }); } else if (open) app.go(`trips/${id}?new=1`); };
    /* no answer yet: the server is asked again at once when the connection is back, else every few seconds */
    const wait = (what) => { unsure = what; say(T('ยังไม่ได้รับคำตอบ รายการอาจสำเร็จแล้ว ระบบกำลังตรวจให้ ยังไม่ต้องกดซ้ำ')); clearTimeout(resync); resync = setTimeout(load, 3000); };
    out.addEventListener('click', async (event) => {
      if (event.target.closest('[data-refresh-payment]')) { load(); return; }
      const pay = event.target.closest('[data-simulate]');
      if (pay) {
        busy = pay.disabled = true;
        try { paidFor(await store.simulatePayment(id)); } catch (err) {
          if (!open) return;
          if (lost(err)) {
            const { now, done } = await askAgain(id, (b) => b.status !== 'awaiting_payment');
            if (!open) return;
            if (done && now.status === 'confirmed') { paidFor(now); return; }
            if (done) { load(); return; }
            if (!now) { wait('pay'); return; }
          }
          if (err.status === 409) { seen = 'gone'; await load(); toast(errorText(err) || T('จ่ายไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
          else { pay.disabled = false; say(errorText(err) || T('จ่ายไม่สำเร็จ ลองอีกครั้ง')); }
        } finally { busy = false; }
        return;
      }
      const cancel = event.target.closest('[data-cancel-booking]');
      if (cancel) {
        const ok = await confirm({ title: T('ยกเลิกการจองนี้?'), anchor: cancel, danger: true, ok: T('ยกเลิกการจอง'), cancel: T('เก็บการจองไว้'),
          body: T('ยังไม่มีการตัดเงิน รถจะกลับไปให้คนอื่นจองได้') });
        if (!ok || !open) return;
        const words = cancel.innerHTML; cancel.disabled = true; cancel.setAttribute('aria-busy', 'true'); cancel.textContent = T('กำลังยกเลิก…');   // at once: an answer that is lost takes seconds to find
        try {
          await store.cancelBooking(id);
          if (open) load();
        } catch (err) {
          if (!open) return;
          if (err.code === 'not_cancellable') { load(); return; }   // over by itself in the meantime
          if (lost(err)) {
            const { now, done } = await askAgain(id, (b) => b.status !== 'awaiting_payment');
            if (!open) return;
            if (done) { load(); return; }
            if (!now) { wait('cancel'); return; }
          }
          say(err.code === 'payment_in_progress' ? T('การชำระเงินกำลังดำเนินการอยู่ ยกเลิกตอนนี้ไม่ได้ กรุณาตรวจสถานะอีกครั้ง') : T('ยกเลิกไม่สำเร็จ ลองอีกครั้ง'));
          cancel.disabled = false; cancel.removeAttribute('aria-busy'); cancel.innerHTML = words;
        }
        return;
      }
      const button = event.target.closest('[data-pay-booking]');
      if (!button) return;
      button.disabled = true;
      try {
        const { url } = await api(`/bookings/${ref}/checkout`, { method: 'POST' });
        location.assign(url);
      } catch {
        say(T('เปิดหน้าชำระเงินไม่สำเร็จ กรุณาตรวจสถานะอีกครั้ง'));
        button.disabled = false;
      }
    });
    load();
    return () => { open = false; stop(); document.removeEventListener('visibilitychange', back); removeEventListener('online', back); };
  },
};

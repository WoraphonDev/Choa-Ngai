/* Paying the booking fee (#/booking-payment/<ref>): the bikes are held while the time on this page runs. The time left comes
   from the server and is counted here on the browser's own stopwatch, so a phone whose clock is wrong shows the same. When
   it runs out the server is asked again, and it alone says what the booking is.
   It is paid on the payment provider's own page, and what is said once they are back is the server's word (../pay-state.js). On a test
   machine without one a button pretends the payment (server/routes/fee-payment.js).
   A booking from the older pay-online trial (Stripe) still opens its own status here (oldPayment). */
import * as C from '@gecko-ui-kit/components';
import { retitle } from '@gecko-ui-kit/motion';
import { confirm, toast } from '@gecko-ui-kit/overlays';
import { api } from '../../../remote.js';
import { store } from '../../../store.js';
import { errorText } from '../../../error-words.js';
import { MODELS, modelPhoto } from '../../../data/catalog.js';
import { bahtExact, daysText, dShort, esc, icon } from '../../../ui.js';
import { loginGate, needsLogin } from '../../../login.js';
import { LANG, T } from '../../../i18n.js';
import { RENT_AT_SHOP, feeLabel, savedWords } from '../price-words.js';
import { thaiClock } from '../../../thai-time.js';
import { askAgain, lost } from '../../../lost.js';
import { settled } from '../pay-settled.js';
import { SAYS, backNote, factsOf, goPay, howLine, moneyBox, nextLook, notOpened, offLine, phaseOf, refundWords, slowWords, waiting } from '../pay-state.js';

const SLOW_END = 60_000;   // how long a booking that just ran out is still asked about from this page
const KNOWN = 45_000;   // how old what the server said may be, for "they never had a way to pay": it is asked every 30 seconds
const money = new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' });
const atTh = (iso) => `${dShort(iso)} ${thaiClock(iso)}`;
const left = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** what is to be paid on this page is what stands out: the booking fee. The rent, paid at the shop, and the two together are the small rows under it */
const toPayHTML = (d) => { const saved = d.bookingFee.saved / 100; return `<div class="cn-money cn-pay__money"><div class="cn-money__total" data-paynow><span><b>${T('จ่ายตอนนี้')}</b><small>${T('ค่าจอง')}</small>${saved ? `<small class="cn-saved">${savedWords(saved, !!d.partOf)}</small>` : ''}</span><b>${bahtExact(d.feePayment.amount / 100)}</b></div>
      <dl class="cn-pay__rows"><div><dt>${d.partOf ? RENT_AT_SHOP() : T('จ่ายที่ร้านตอนรับรถ')}</dt><dd>${bahtExact(d.payAtShopAmount / 100)}</dd></div>
      <div><dt>${T('รวมทั้งหมด·pay')}</dt><dd>${bahtExact(d.payTotal / 100)}</dd></div></dl></div>`; };
/** nothing to press: what the booking costs. Once confirmed, what is still to be paid at the shop is what stands out; of any other (out of time,
    cancelled, looked at, the bikes picked up or never) it is small rows alone: a large amount there reads as one to be paid */
const costHTML = (d) => {
  const f = d.feePayment, paid = f.status === 'paid', next = paid && d.status === 'confirmed', row = (word, amount) => `<div><dt>${word}</dt><dd>${bahtExact(amount / 100)}</dd></div>`;
  const saved = (f.status === 'awaiting' || paid) && d.bookingFee.saved ? `<small class="cn-saved">${savedWords(d.bookingFee.saved / 100, !!d.partOf)}</small>` : '';
  return `<div class="cn-money cn-pay__money">${next ? `<div class="cn-money__total" data-payshop><span><b>${d.partOf ? RENT_AT_SHOP() : T('จ่ายที่ร้านตอนรับรถ')}</b></span><b>${bahtExact(d.payAtShopAmount / 100)}</b></div>` : ''}
      <dl class="cn-pay__rows">${next ? '' : row(paid ? RENT_AT_SHOP() : T('ค่าเช่า'), d.payAtShopAmount)}${row(`${paid ? feeLabel(true) : T('ค่าจอง')}${saved}`, f.amount)}${row(T('รวมทั้งหมด·pay'), d.payTotal)}</dl></div>`;
};

/** the bikes, the shop, the days and the number */
const whatHTML = (d) => {
  const shop = (LANG === 'en' && d.shop.nameEn) || d.shop.nameTh, m = MODELS[d.items[0]?.model], part = d.partOf;
  const at = (word, iso) => `<div><dt>${word}</dt><dd><b>${dShort(iso)}</b> <span>${thaiClock(iso)} ${T('น.')}</span></dd></div>`;
  return `<section class="cn-pay__card cn-pay__what" aria-label="${T('รายละเอียดการจอง')}">
      <div class="cn-pay__who">${m ? `<img src="${esc(modelPhoto(m, store.shop(d.shop.slug)))}" alt="">` : ''}<div>${d.items.map((i) => `<b>${i.quantity} × ${esc(i.modelName)}</b>`).join('')}<span>${esc(shop)} · ${daysText(d.rentalDays)}</span></div></div>
      <dl class="cn-pay__dates">${at(part ? T('เริ่มวันที่ต่อ') : T('รับรถ'), d.pickAt)}${icon('chevR')}${at(part && d.feePayment.status !== 'paid' ? T('คืนรถถ้าจ่ายแล้ว') : T('คืนรถ'), d.returnAt)}</dl>
      <dl class="cn-pay__refs">${d.trips.map((t) => `<div><dt>${T('ทริป')}</dt><dd>${esc((LANG === 'en' && t.titleEn) || t.titleTh)} <span>· ${dShort(t.day)}</span></dd></div>`).join('')}
        <div><dt>${T('หมายเลขการจอง')}</dt><dd class="cn-mono">${esc(d.refNo)}</dd></div>${part ? `<div><dt>${T('ต่อจากการจอง')}</dt><dd class="cn-mono">${esc(part.ref)}</dd></div>` : ''}</dl>
    </section>`;
};
/** one frame for whatever the booking is: what is said of it, then what it is and what is paid. On a phone the notes and the way out are under
    the second card, on a computer in the two boxes (styles.css .cn-pay) */
const frameHTML = (d, { says = '', pay = '', notes = [], out = '' }) => `${says ? `<div class="cn-pay__says">${says}</div>` : ''}
    <div class="cn-pay__cols"><div class="cn-pay__box">${whatHTML(d)}${notes.length ? `<ul class="cn-pay__notes">${notes.map(([ic, html, attrs = '']) => `<li ${attrs}>${icon(ic)}<span>${html}</span></li>`).join('')}</ul>` : ''}</div>
      <div class="cn-pay__box"><section class="cn-pay__card cn-pay__pay" aria-label="${T('ค่าจอง')}">${pay}</section>${out ? `<div class="cn-pay__out">${out}</div>` : ''}</div></div>`;
const timeHTML = (s) => `<span class="cn-pay__time" role="timer">${icon('clock')}<span>${T('เหลือเวลา')} <b class="cn-mono" data-left>${left(s)}</b></span></span>`;
/** the page's title, for what the booking is: nobody is told to pay for one that is paid or over */
export const titleOf = (d, review = false) => (d.status === 'awaiting_payment' && !review ? T('จ่ายค่าจอง') : T('ค่าจอง'));

/** in the place of "book again" while money may be on its way: they would pay twice */
const MY_LINK = () => `<a class="gk-btn gk-btn--primary" href="#/trips">${T('ดูการจองของฉัน')}</a>`;

/** facts, phase: pay-state.js, of a booking that was given a way to pay at the provider */
export function heldHTML(d, { facts: known = null, phase = null } = {}) {
  const f = d.feePayment;
  const canPay = d.status === 'awaiting_payment' && phase !== 'review' && !!(d.simulate || d.payHere);   // there is a button to pay with: only then does the page say "pay now"
  const root = d.partOf && `<a class="gk-btn gk-btn--primary" href="#/trips/${esc(d.partOf.ref)}">${T('กลับไปการเช่านี้')}</a>`, still = d.partOf && T('ต้องคืนรถ {when} น. เหมือนเดิม', { when: esc(atTh(d.partOf.returnAt)) });
  const looking = !!d.feeMoney?.checking || !!known?.review;   // the server does not know yet that no money came in, or a person looks at it: nothing here asks them to book, and pay, again
  const again = root || (looking ? MY_LINK() : `<a class="gk-btn gk-btn--primary" href="#/search/${esc(d.shop.slug)}">${T('จองร้านนี้อีกครั้ง')}</a>`);
  const linked = !!f.linked, money = d.feeMoney && { checking: d.feeMoney.checking, returning: d.feeMoney.returning / 100, returned: d.feeMoney.returned / 100, held: (d.feeMoney.held || 0) / 100, hand: (d.feeMoney.hand || 0) / 100, handed: (d.feeMoney.handed || 0) / 100 };
  const back = d.status !== 'awaiting_payment' && known?.review ? SAYS.review() : moneyBox(money, { asked: false });   // what became of money that came in, before anything else
  if (d.status === 'awaiting_payment') {
    const provider = !d.simulate, asking = provider && phase === 'checking', review = phase === 'review', until = esc(thaiClock(f.expiresAt));
    return frameHTML(d, {
      says: `${back}${provider && phase && (phase !== 'unpaid' || d.payHere) ? SAYS[phase](until) : ''}${canPay || review ? '' : offLine(linked)}`,
      pay: `${review ? '' : timeHTML(Math.ceil(f.leftSeconds))}${canPay ? toPayHTML(d) : costHTML(d)}
        ${d.partOf ? `<p class="cn-warnline cn-nofee">${icon('alert')}<span>${T('จ่ายแล้ววันที่ต่อยกเลิกหรือเปลี่ยนวันไม่ได้ และไม่คืนค่าจอง แม้คืนรถก่อน')}</span></p>` : ''}
        <p class="cn-warnline cn-nofee" data-norefund ${d.noRefund ? '' : 'hidden'}>${icon('alert')}<span>${T('<b>พ้นเวลายกเลิกฟรีแล้ว</b> ถ้าจ่ายแล้วยกเลิก หรือไม่มารับรถ จะไม่ได้ค่าจองคืน')}</span></p>
        ${canPay && d.trial ? `<p class="cn-warnline" data-trial>${icon('alert')}<span>${T('<b>ระบบทดลอง ไม่มีการตัดเงินจริง</b> ใช้บัตรทดลองเท่านั้น')}</span></p>` : ''}
        ${!canPay ? '' : d.simulate ? C.btn(T('จำลองว่าจ่ายแล้ว {amount}', { amount: bahtExact(f.amount / 100) }), { variant: 'primary', icon: 'check', attrs: 'data-simulate' })
          : C.btn(T('จ่ายค่าจอง {amount}', { amount: bahtExact(f.amount / 100) }), { variant: 'primary', icon: 'card', attrs: `data-pay ${asking ? 'disabled' : ''}` })}
        <p data-payment-message role="alert"></p>
        ${!canPay ? '' : d.simulate ? `<p class="cn-demo">${icon('info')}${T('เครื่องทดลอง: ไม่มีการตัดเงินจริง')}</p>` : howLine()}`,
      notes: [
        ...(review ? [] : d.partOf ? [['check', T('จ่ายแล้วใช้รถคันเดิมต่อได้เลย ไม่ต้องคืนรถก่อน ไม่มี PIN ใหม่')]] : [['mail', T('จ่ายแล้วจะได้ PIN และอีเมลยืนยัน')]]),
        ...(review ? [] : !canPay ? [['clock', `${T('กันรถไว้ให้ถึง {time} น. กลับมาจ่ายได้ก่อนเวลานั้น', { time: until })}${d.partOf ? ` ${still}` : ''}`]] : [['clock', `${d.partOf ? T('ถ้าไม่จ่ายก่อน {time} น. จะไม่ได้ต่อวัน', { time: until }) : T('ถ้าไม่จ่ายก่อน {time} น. รถจะกลับไปให้คนอื่นจอง', { time: until })}${d.partOf ? ` ${still}` : ''}`]]),
        ...(provider && canPay && !d.partOf ? [['wallet', refundWords(), `data-refundtime ${d.noRefund ? 'hidden' : ''}`]] : [])],
      out: C.btn(d.partOf ? T('ไม่ต่อแล้ว') : T('ยกเลิกการจองนี้'), { variant: 'ghost', attrs: 'data-cancel-booking' }),
    });
  }
  if (d.status === 'payment_expired') {
    if (looking) return frameHTML(d, { says: known?.review ? back : `${back}${SAYS.over()}${still ? `<p class="cn-muted">${still}</p>` : ''}`, pay: `${costHTML(d)}${again}` });
    const may = d.partOf ? T('ถ้าคุณจ่ายไปแล้ว ไม่ต้องจ่ายซ้ำ เราจะตรวจสอบ แล้วต่อวันให้หรือคืนเงินเต็มจำนวน และส่งอีเมลบอก ปิดหน้านี้ได้') : T('ถ้าคุณจ่ายไปแล้ว ไม่ต้องจ่ายซ้ำหรือจองใหม่ เราจะตรวจสอบ แล้วยืนยันการจองหรือคืนเงินเต็มจำนวน และส่งอีเมลบอก ปิดหน้านี้ได้');
    return frameHTML(d, { says: `${back}<div class="cn-warnbox is-bad">${icon('clock')}<span><b>${T('หมดเวลาจ่ายแล้ว')}</b> ${!linked ? T('ปล่อยรถที่กันไว้แล้ว ยังไม่มีการเก็บเงิน ถ้ายังว่างอยู่ คุณจองใหม่ได้') : back ? T('ปล่อยรถที่กันไว้แล้ว') : `${T('ปล่อยรถที่กันไว้แล้ว')} ${may}`}${d.partOf ? ` ${still}` : ''}</span></div>`, pay: `${costHTML(d)}${again}` });
  }
  if (d.status === 'cancelled' && f.status === 'unpaid') {
    return frameHTML(d, { says: `${back}<div class="cn-warnbox is-bad">${icon('close')}<span><b>${T('การจองนี้ถูกยกเลิกแล้ว')}</b> ${!linked ? T('ยังไม่ได้จ่ายค่าจอง จึงไม่มียอดที่ต้องคืน') : back ? '' : T('ถ้าคุณจ่ายไปแล้ว เราจะคืนเงินเต็มจำนวน และส่งอีเมลบอก')}${d.partOf ? ` ${still}` : ''}</span></div>`, pay: `${costHTML(d)}${again}` });
  }
  const off = d.status === 'cancelled' ? `<div class="cn-warnbox is-bad">${icon('close')}<span><b>${T('การจองนี้ถูกยกเลิกแล้ว')}</b></span></div>` : '';
  const good = linked && d.status === 'confirmed' ? SAYS[d.partOf ? 'added' : known?.late ? 'late' : 'confirmed']() : '';   // until the bikes are picked up: after that, a PIN on its way is no news
  return frameHTML(d, { says: `${back}${good}${off}`, pay: `<h2 class="cn-h3">${T('จ่ายค่าจองแล้ว {amount}', { amount: bahtExact(f.paidAmount / 100) })}</h2>${costHTML(d)}<a class="gk-btn gk-btn--primary" href="#/trips/${esc(d.partOf?.ref ?? d.refNo)}">${T('ดูการจอง')}</a>` });
}

/** no booking to show: one card in the middle, what it is and what to do */
const oneCard = (html) => `<section class="cn-pay__card cn-pay__one">${html}</section>`;

const oldPaymentHTML = (data, ref) => {
  const amount = money.format(data.amount / 100), pending = data.status === 'awaiting_payment';
  return oneCard(`<h2>${esc(data.refNo)}</h2><p>${T(pending ? 'รอยืนยันการชำระเงิน' :
    data.status === 'cancelled' ? 'การจองถูกยกเลิก' : 'ชำระเงินแล้ว')} · ${amount}</p>
    ${data.refundAmount ? `<p>${T({ succeeded: 'คืนเงินแล้ว', failed: 'คืนเงินไม่สำเร็จ', pending: 'กำลังคืนเงิน' }[data.refundStatus] || 'รอดำเนินการคืนเงิน')} · ${money.format(data.refundAmount / 100)}</p>` : ''}
    ${pending ? `<button type="button" class="gk-btn gk-btn--primary" data-pay-booking>${T('ไปหน้าชำระเงิน')}</button>
      <button type="button" class="gk-btn" data-refresh-payment>${T('ตรวจสถานะอีกครั้ง')}</button>
      <button type="button" class="gk-btn gk-btn--ghost" data-cancel-booking>${T('ยกเลิกการจองนี้')}</button>`
      : `<a class="gk-btn" href="#/trips/${ref}">${T('ดูการจอง')}</a>`}
    <p data-payment-message role="status"></p>`);
};

export default {
  head: () => ({ title: T('จ่ายค่าจอง'), eyebrow: `<a class="cn-back" href="#/trips/upcoming">${icon('chevL')}${T('การจองของฉัน')}</a>`, actions: '<div data-paytime></div>' }),
  body: (sub, app, route) => `<div class="cn-pay" ${needsLogin() ? `>${backNote(route)}${oneCard(loginGate(T('การจองนี้')))}` : `data-booking-payment>${oneCard(`<p class="cn-loading">${T('กำลังโหลด…')}</p>`)}`}</div>`,
  mount(el, sub, app, route) {
    const id = route.params.id, ref = encodeURIComponent(id), out = el.querySelector('[data-booking-payment]');
    if (!out) return;
    const head = el.parentElement.querySelector('.gk-phead');   // the page's title, and beside it the time where the page is one column (the box has it on a computer)
    let open = true, tick = null, resync = null, busy = false, seen = null, unsure = '', heard = false, heardAt = -Infinity;   // heardAt: when the server last said what the booking is · heard: the last load() had an answer · unsure: 'pay' or 'cancel' was pressed and no answer came, or 'look', it does not wait to be paid and is to be read: the buttons stay off until the server says what it is
    let drawn = '', last = null, began = performance.now(), facts = null, given = false, stayed = false, first = false;   // given: they were given a way to pay, as far as this page knows · first: they had none before the press that is on its way · stayed: that press was the first, and they never left the page since: nothing can be paid
    const stop = () => { clearInterval(tick); clearTimeout(resync); tick = resync = null; };
    const say = (text) => { const m = out.querySelector('[data-payment-message]'); if (m) m.textContent = text; };
    const draw = () => {
      const d = last, linked = !!d.feePayment.linked && !d.simulate, phase = d.status !== 'awaiting_payment' || !linked ? null : stayed ? (facts?.review ? 'review' : null) : phaseOf(facts, performance.now() - began);
      const key = JSON.stringify([d.status, phase, d.payHere, linked, d.feeMoney ?? null, !!facts?.review, !!facts?.late]);
      if (drawn === key) return;
      drawn = key; out.innerHTML = heldHTML(d, { facts, phase });
      const h1 = head?.querySelector('h1'), title = titleOf(d, phase === 'review'), time = head?.querySelector('[data-paytime]');
      if (h1 && h1.dataset.text !== title) retitle(h1, title);
      if (time) time.innerHTML = out.querySelector('.cn-pay__time')?.outerHTML ?? '';
    };
    const load = async () => {
      let d; heard = false;
      try { d = await api(`/bookings/${ref}/payment`); heard = true; heardAt = performance.now(); }
      catch (err) {
        if (!open) return;
        /* no answer: what is shown stays, the time keeps running, and it asks again */
        if (seen) { if (last && !unsure && !busy) draw(); resync = setTimeout(load, 5000); return; }
        stop();
        out.innerHTML = oneCard(err.status === 404 ? C.empty('search', T('ไม่พบการจองนี้'), route.query.get('back') ? T('อาจเข้าสู่ระบบด้วยบัญชีอื่น ลองบัญชีที่ใช้จอง ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ') : '', `<a class="gk-btn gk-btn--primary" href="#/trips">${T('การจองของฉัน')}</a>`)
          : `<p>${T('โหลดสถานะการชำระเงินไม่สำเร็จ')}${route.query.get('back') ? ` · ${T('ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ')}` : ''}</p>${C.btn(T('ลองอีกครั้ง'), { attrs: 'data-refresh-payment' })}`);
        return;
      }
      if (!open) return;
      stop();
      if (!d.feePayment) { out.innerHTML = oldPaymentHTML(d, ref); return; }
      const f = d.feePayment, was = seen, asked = unsure, waits = d.status === 'awaiting_payment', linked = !!f.linked && !d.simulate; given ||= linked;
      if (asked === 'pay') stayed = first;
      /* given a way to pay: the money may be in. Asked about while the outcome is open, and only looked up once it is not */
      if (linked) { const ms = performance.now() - began, x = await factsOf(id, { ask: waits || !!d.feeMoney?.checking || (d.status === 'payment_expired' && ms < SLOW_END) }); if (!open || busy) return; facts = x ?? facts; }
      if (was === 'awaiting_payment' && d.status === 'payment_expired') began = performance.now();   // it ran out while they had it open, and the money may be a moment behind: looked for as if they had just come back
      seen = d.status; unsure = ''; last = d;
      if (asked === 'pay' && d.simulate && f.status === 'paid' && d.status === 'confirmed') { const b = await store.refreshBooking(id).catch(() => null); if (open) paidFor(b); return; }   // it went through
      if (asked) drawn = '';
      draw();
      /* what this tab keeps (its lists, and the conversations, which show the shop's phone from now on) is as the server has it */
      const kept = was || store.booking(id)?.apiStatus;
      if ((kept && kept !== d.status) || (!was && linked && f.status === 'paid' && route.query.get('back'))) (linked && f.status === 'paid' ? store.feePaid : store.refreshBooking)(d.partOf?.ref ?? id).catch(() => {});
      const ms = performance.now() - began, again = linked && (waits || d.feeMoney?.checking || d.status === 'payment_expired') ? nextLook(ms) : null;
      if (!waits) { if (again) resync = setTimeout(load, again); return; }
      if (asked === 'pay' && (stayed || d.simulate) && !facts?.review) say(T('ยังไม่ได้จ่าย กดจ่ายได้อีกครั้ง'));
      out.querySelector('[data-norefund]').hidden = !d.noRefund;   // the free time can end while this page is open
      out.querySelector('[data-refundtime]')?.toggleAttribute('hidden', !!d.noRefund);
      const end = performance.now() + d.feePayment.leftSeconds * 1000;
      const paint = () => {
        const s = Math.max(0, Math.ceil((end - performance.now()) / 1000));
        (head?.parentElement ?? out).querySelectorAll('[data-left]').forEach((x) => { x.textContent = left(s); });   // looked for each time: the page may have been drawn again with no answer from the server
        if (s > 0) return;
        clearInterval(tick);
        out.querySelectorAll('[data-simulate], [data-pay], [data-cancel-booking]').forEach((b) => { b.disabled = true; });
        resync = setTimeout(load, 300);   // the server's word on it
      };
      paint();
      if (d.feePayment.leftSeconds > 0) tick = setInterval(paint, 500);
      resync ??= setTimeout(load, again ?? 30_000);   // a computer that slept stops its stopwatch: asked again now and then
    };
    const look = () => { began = performance.now(); stayed = false; clearTimeout(resync); load(); };   // looked at again: as if just opened
    const back = () => { if (document.visibilityState === 'visible' && (seen === 'awaiting_payment' || given || !last) && !busy) { if (unsure) { clearTimeout(resync); load(); } else look(); } };
    /* back by the browser's own button: some keep this page as it was left, on its way to the provider's */
    const shown = (e) => { if (e.persisted) { busy = false; drawn = ''; look(); } };
    document.addEventListener('visibilitychange', back); addEventListener('online', back); addEventListener('pageshow', shown);
    const paidFor = (b) => { if (open && b?.partOf) { app.go(`trips/${b.partOf.id}`); toast(T('จ่ายแล้ว คืนรถใหม่ {when} น.', { when: `${dShort(b.to)} ${b.drop}` }), { icon: 'check' }); } else if (open) app.go(`trips/${id}?new=1`); };
    /* no answer yet: the server is asked again at once when the connection is back, else every few seconds */
    const wait = (what) => { unsure = what; say(T('ยังไม่ได้รับคำตอบ รายการอาจสำเร็จแล้ว ระบบกำลังตรวจให้ ยังไม่ต้องกดซ้ำ')); clearTimeout(resync); resync = setTimeout(load, 3000); };
    /* pressed, and refused because it does not wait to be paid: read again, and the page says what is so. Never the refusal */
    const readIt = async (what) => { unsure = what; await load(); if (open && !heard) wait(what); };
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
          if (settled(err)) await readIt('pay');
          else { pay.disabled = false; say(errorText(err) || T('จ่ายไม่สำเร็จ ลองอีกครั้ง')); }
        } finally { busy = false; }
        return;
      }
      const go = event.target.closest('[data-pay]');
      if (go) {
        if (busy) return;
        /* what this page read a while ago does not count: they may have paid in another tab since */
        first = performance.now() - heardAt < KNOWN && (stayed || !given); const had = given;
        busy = given = true; clearTimeout(resync); const ready = waiting(go), stopped = () => { busy = false; ready(); }; say('');
        try {
          const how = await goPay({ id, still: () => open });
          if (how === 'lost') { busy = false; ready(false); out.querySelector('[data-cancel-booking]').disabled = true; wait('pay'); }   // the button stays off until the server answers
          else if (how === 'slow') { stopped(); stayed = first; say(slowWords()); resync = setTimeout(load, 5000); }
          else if (how === 'gone') setTimeout(() => { if (open && busy) stopped(); }, 15_000);   // the provider's page never opened
        } catch (err) {
          if (!open) return;
          if (settled(err)) { busy = false; ready(false); out.querySelector('[data-cancel-booking]').disabled = true; await readIt('look'); return; }   // the buttons stay off until it is known
          stopped(); drawn = ''; await load(); say(notOpened(errorText(err), had));
        }
        return;
      }
      const cancel = event.target.closest('[data-cancel-booking]');
      if (cancel) {
        const ok = await confirm({ title: T('ยกเลิกการจองนี้?'), anchor: cancel, danger: true, ok: T('ยกเลิกการจอง'), cancel: T('เก็บการจองไว้'),
          body: given ? T('รถจะกลับไปให้คนอื่นจองได้ ถ้าคุณจ่ายไปแล้ว เราจะคืนเงินเต็มจำนวน') : T('ยังไม่มีการตัดเงิน รถจะกลับไปให้คนอื่นจองได้') });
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
    return () => { open = false; stop(); document.removeEventListener('visibilitychange', back); removeEventListener('online', back); removeEventListener('pageshow', shown); };
  },
};

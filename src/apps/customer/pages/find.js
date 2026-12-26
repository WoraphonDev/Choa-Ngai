/* หาการจองของฉัน (#/find) — like Booking.com's "Manage booking" for someone not signed in: the booking number and PIN
   from the confirmation email open a read-only summary, and say which account it belongs to (partly hidden) so they
   can sign in there to change dates, cancel or write to the shop. The server caps wrong tries (server/routes/public.js).
   เข้าสู่ระบบ (#/signin) — the phone's tab bar page for signing in: what an account gives, and the sign-in dialog. */
import * as C from '@gecko-ui-kit/components';
import { store } from '../../../store.js';
import { STATUS } from '../../../booking-status.js';
import { reachRows } from '../../../shop-reach.js';
import { baht, icon, esc, dShort, daysText } from '../../../ui.js';
import { T } from '../../../i18n.js';

/* "ศ. 19 ธ.ค. 10:00": the date and the time at the shop (the API sends Thai time, +07:00) */
const when = (iso) => `${dShort(String(iso).slice(0, 10))} ${String(iso).slice(11, 16)}`;
const ERR = { not_found: () => T('ไม่พบการจอง ตรวจหมายเลขการจองและ PIN ในอีเมลยืนยันอีกครั้ง'), too_many_tries: () => T('พักการลอง PIN ของการจองนี้ไว้ 15 นาที เพื่อกันการเดารหัส') };

const resultHTML = (b) => {
  const [label, tone] = STATUS[b.status] || [b.status, 'plain'];
  return `<article class="gk-card cn-found" aria-live="polite">
    <header class="cn-found__head"><div><small>${T('หมายเลขการจอง')} ${esc(b.ref)}</small><h2>${esc(b.shop.name)}</h2>
      <p class="cn-muted">${esc(b.shop.area)}${b.shop.open ? ` · ${T('เปิด {open}–{close} น.', { open: b.shop.open, close: b.shop.close })}` : ''}</p></div>
      ${C.tag(label, tone)}</header>
    <dl class="cn-kv">
      <div><dt>${T('รับรถ')}</dt><dd>${when(b.from)}</dd></div>
      <div><dt>${T('คืนรถ')}</dt><dd>${when(b.to)}${b.days ? ` · ${daysText(b.days)}` : ''}</dd></div>
      <div><dt>${T('รถ')}</dt><dd>${b.bikes.map((x) => `${x.qty} × ${esc(x.model)}`).join(', ')}</dd></div>
      <div><dt>${T('ยอดรวม')}</dt><dd><b>${baht(b.payTotal + (b.extended?.amount || 0))}</b>${b.extended ? ` · ${T('เช่าต่อ {days} (จ่ายที่ร้าน)', { days: daysText(b.extended.days) })} ${baht(b.extended.amount)}` : ''}${b.payAtShop ? ` · ${T('ชำระที่ร้าน {amount}', { amount: baht(b.payAtShop) })}` : ''}${b.fee ? ` · ${T('จ่ายค่าจองแล้ว {amount}', { amount: baht(b.fee) })}` : ''}</dd></div>
      ${b.deposit ? `<div><dt>${T('มัดจำที่ร้าน')}</dt><dd>${baht(b.deposit)}</dd></div>` : ''}
      ${b.freeUntil && b.status === 'confirmed' ? `<div><dt>${T('ยกเลิกฟรีถึง')}</dt><dd>${when(b.freeUntil)}</dd></div>` : ''}
      ${reachRows(b.shop).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}
    </dl>
    <div class="cn-found__acct">${icon('lock')}<span>${b.account
      ? T('การจองนี้อยู่ในบัญชี <b>{account}</b> เข้าสู่ระบบด้วย{kind}นี้เพื่อเปลี่ยนวัน ยกเลิก หรือส่งข้อความถึงร้าน', { account: esc(b.account), kind: (b.accountKind === 'phone' ? T('เบอร์โทรศัพท์') : T('ที่อยู่อีเมล')).toLowerCase() }   /* mid-sentence: "this phone number" */)
      : T('เข้าสู่ระบบด้วยบัญชีที่ใช้จองเพื่อเปลี่ยนวัน ยกเลิก หรือส่งข้อความถึงร้าน')}</span>
      ${C.btn(T('เข้าสู่ระบบ'), { variant: 'primary', size: 'sm', icon: 'check', attrs: 'data-login' })}</div>
    <a class="cn-found__shop" href="#/search/${esc(b.shop.slug)}">${T('ดูหน้าร้าน')} ${icon('arrowR')}</a>
  </article>`;
};

export default {
  head: () => ({ eyebrow: T('ไม่ต้องเข้าสู่ระบบ'), title: T('หาการจองของฉัน'), sub: T('ใส่หมายเลขการจองและ PIN จากอีเมลยืนยันการจอง เพื่อดูรายละเอียดการจอง') }),
  body: () => `<div class="cn-find">
    <form class="gk-card cn-find__form" novalidate>
      ${C.field(T('หมายเลขการจอง'), C.input({ placeholder: '1234.567.890', a: 'name="ref" inputmode="numeric" autocomplete="off" required maxlength="14"' }), T('ตัวเลข 10 หลักในอีเมลยืนยัน'))}
      ${C.field(T('PIN'), C.input({ placeholder: '••••', a: 'name="pin" inputmode="numeric" autocomplete="off" required maxlength="4" pattern="\\d{4}"' }), T('รหัส 4 หลักในอีเมลยืนยัน (ใช้ตอนรับรถด้วย)'))}
      <p class="cn-warnline" data-err hidden></p>
      ${C.btn(T('หาการจอง'), { variant: 'primary', icon: 'search', type: 'submit', block: true })}
      ${store.remote && store.me() ? `<p class="cn-muted cn-find__mine">${T('คุณเข้าสู่ระบบอยู่แล้ว')} · <a href="#/trips/upcoming">${T('ดูการจองของฉัน')}</a></p>` : ''}
    </form>
    <div data-out></div>
  </div>`,
  mount(el) {
    const form = el.querySelector('form'), err = el.querySelector('[data-err]'), out = el.querySelector('[data-out]');
    const say = (text) => { err.hidden = !text; err.innerHTML = text ? `${icon('alert')}${text}` : ''; };
    form.ref.addEventListener('input', () => {   // 1234567890 → 1234.567.890 as it is typed
      const d = form.ref.value.replace(/\D/g, '').slice(0, 10);
      form.ref.value = [d.slice(0, 4), d.slice(4, 7), d.slice(7)].filter(Boolean).join('.');
    });
    form.pin.addEventListener('input', () => { form.pin.value = form.pin.value.replace(/\D/g, '').slice(0, 4); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ref = form.ref.value.trim(), pin = form.pin.value.trim();
      if (!/^\d{4}\.\d{3}\.\d{3}$/.test(ref)) { say(T('หมายเลขการจองมี 10 หลัก เช่น 1234.567.890')); form.ref.focus(); return; }
      if (!/^\d{4}$/.test(pin)) { say(T('PIN มี 4 หลัก')); form.pin.focus(); return; }
      say(''); const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try {
        out.innerHTML = resultHTML(await store.findBooking(ref, pin));
        out.querySelector('.cn-found')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch (x) {
        say((ERR[x.code] || (() => T('หาการจองไม่ได้ในตอนนี้ ลองอีกครั้ง')))());
        /* the PIN tries of a booking number are capped for everyone, the real guest too (a 4-digit PIN, QA-08): the way
           in that never locks is the account it was booked with, opened here in place */
        out.innerHTML = x.code === 'too_many_tries' && !store.me()
          ? `<div class="cn-found__acct">${icon('lock')}<span>${T('ถ้าเป็นการจองของคุณ เข้าสู่ระบบด้วยอีเมลหรือเบอร์โทรที่ใช้จอง แล้วดูการจองได้ทันทีโดยไม่ต้องใช้ PIN')}</span>
              ${C.btn(T('เข้าสู่ระบบ'), { variant: 'primary', size: 'sm', icon: 'check', attrs: 'data-login' })}</div>` : '';
      } finally { btn.disabled = false; }
    });
  },
};

/* the sign-in page of the phone's tab bar: opens the dialog straight away, and stays as a way back to it */

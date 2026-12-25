/* สมัครสมาชิก (#/signup?next=#/…) — creating an account. There is no password, so it is the sign-in form underneath
   (a code by email, or Google, LINE): the first code to an address makes the account. Two steps:
   1. the way in (signin's form, without the passkey a new account cannot have)
   2. the name shown to shops and on reviews (#/signup?step=name), then on to next.
   Someone who already has an account and comes here is simply signed in, and can keep or change their name. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api } from '../../../remote.js';
import { mountSignIn, needsLogin } from '../../../login.js';
import { icon, BRAND } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { linkTo } from '../../shell.js';

/* only a route inside the app, never #/signup itself */
const nextOf = (route) => { const n = route?.query?.get('next') || ''; return /^#\/[\w/?=&%.-]*$/.test(n) && !/^#\/sign(in|up)/.test(n) ? n : ''; };

const nameHTML = (me) => `<form class="gk-card cn-signpage__form" data-name novalidate>
    <h2 class="cn-h3">${T('สร้างบัญชีแล้ว')}</h2>
    <p class="cn-muted">${T('ตั้งชื่อที่ร้านเช่าจะเห็นตอนคุณจองหรือส่งข้อความ และใช้แสดงในรีวิวของคุณ เปลี่ยนได้ภายหลังที่บัญชีของฉัน')}</p>
    ${C.field(T('ชื่อที่ใช้แสดง'), C.input({ value: me?.displayName || '', a: 'name="displayName" required minlength="1" maxlength="100" autocomplete="nickname"' }))}
    ${C.btn(T('บันทึกและไปต่อ'), { variant: 'primary', block: true, type: 'submit', icon: 'check' })}
    <button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-skip>${T('ข้ามไปก่อน')}</button>
  </form>`;

const whyHTML = () => `<aside class="cn-signpage__why">
    <h3 class="cn-h4">${T('มีบัญชีแล้วทำอะไรได้บ้าง')}</h3>
    <ul class="cn-signinpage__why">
      <li>${icon('calendar')}<span>${T('ดู เปลี่ยนวัน และยกเลิกการจองได้ในที่เดียว')}</span></li>
      <li>${icon('chat')}<span>${T('ส่งข้อความถึงร้านเช่า')}</span></li>
      <li>${icon('heart')}<span>${T('บันทึกร้านที่ชอบไว้ดูภายหลัง')}</span></li>
      <li>${icon('bell')}<span>${T('แจ้งเตือนก่อนวันรับรถและคืนรถ')}</span></li>
      <li>${icon('star')}<span>${T('รีวิวร้านหลังคืนรถ และถามร้านก่อนจอง')}</span></li>
    </ul>
    <p class="cn-signpage__find">${icon('store')}<span>${T('มีร้านเช่ารถ?')} <a href="${linkTo('partner', 'join')}">${T('ลงทะเบียนร้านเช่ากับ {brand}', { brand: BRAND })}</a></span></p>
  </aside>`;

export default {
  head: () => ({ title: T('สมัครสมาชิก') }),
  meta: () => ({ robots: 'noindex' }),
  body: (sub, app, route) => {
    const next = nextOf(route), me = store.me()?.user;
    if (!needsLogin()) {
      if (store.remote && route?.query?.get('step') === 'name') return `<div class="cn-signpage">${nameHTML(me)}${whyHTML()}</div>`;
      return C.empty('check', T('คุณเข้าสู่ระบบแล้ว'), me ? T('ในชื่อ {name}', { name: C.esc(me.displayName || me.email || me.phone || '') }) : '',
        `<a class="gk-btn gk-btn--primary" href="${next || '#/trips'}">${next ? T('ไปต่อ') : T('ดูการจองของฉัน')}</a>`);
    }
    return `<div class="cn-signpage">
      <section class="gk-card cn-signpage__form">
        <h2 class="cn-h3">${T('สร้างบัญชี {brand}', { brand: BRAND })}</h2>
        <p class="cn-muted">${T('เราจะส่งรหัส 6 หลักไปยืนยัน ไม่ต้องตั้งรหัสผ่าน')}</p>
        <div data-form><p class="cn-loading">${T('กำลังโหลด…')}</p></div>
        <p class="cn-signpage__terms">${T('เมื่อสร้างบัญชี คุณยอมรับ<a href="#/legal/terms">ข้อกำหนดการใช้งาน</a>และ<a href="#/legal/privacy">นโยบายความเป็นส่วนตัว</a>ของ {brand}', { brand: BRAND })}</p>
        <p class="cn-signpage__switch">${T('มีบัญชีอยู่แล้ว?')} <a href="#/signin${next ? `?next=${encodeURIComponent(next)}` : ''}">${T('เข้าสู่ระบบ')}</a></p>
      </section>
      ${whyHTML()}
    </div>`;
  },
  mount(el, sub, app, route) {
    const next = nextOf(route);
    const box = el.querySelector('.cn-signpage [data-form]');
    if (box) { mountSignIn(box, { next: `#/signup?step=name${next ? `&next=${encodeURIComponent(next)}` : ''}`, signup: true }); return; }
    const form = el.querySelector('[data-name]');
    if (!form) return;
    const go = () => { location.hash = next || '#/home'; location.reload(); };   // the account corner shows the new name after a reload
    form.querySelector('[data-skip]').addEventListener('click', go);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const b = form.querySelector('[type="submit"]'); b.disabled = true;
      try { await api('/me/profile', { method: 'PATCH', body: { displayName: form.elements.displayName.value.trim() } }); go(); }
      catch { b.disabled = false; toast(T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
    });
  },
};

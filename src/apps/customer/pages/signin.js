/* เข้าสู่ระบบ (#/signin?next=#/…) — the sign-in page, like the big booking sites' own: "sign in or create an account"
   in one form (no password: a code by phone or email, or Google, LINE, a passkey), the terms it means agreeing to, and
   what an account is for. Afterwards the visitor goes back to the page they came from (next). Signing in from inside a
   page (saving a shop, asking a question) still uses the dialog (login.js askLogin), so nobody loses their place. */
import * as C from '@gecko-ui-kit/components';
import { store } from '../../../store.js';
import { mountSignIn, needsLogin, signInMethods } from '../../../login.js';
import { wayIn } from '../../../page-words.js';
import { icon, BRAND } from '../../../ui.js';
import { T } from '../../../i18n.js';

/* only a route inside the app (as signup.js): the link below is HTML */
const nextOf = (route) => { const n = route?.query?.get('next') || ''; return /^#\/[\w/?=&%.-]*$/.test(n) && !/^#\/sign(in|up)/.test(n) ? n : ''; };

export default {
  head: () => ({ title: T('เข้าสู่ระบบ') }),
  meta: () => ({ robots: 'noindex' }),
  body: (sub, app, route) => {
    if (!needsLogin()) {
      const me = store.me()?.user;
      return C.empty('check', T('คุณเข้าสู่ระบบแล้ว'), me ? T('ในชื่อ {name}', { name: C.esc(me.displayName || me.email || me.phone || '') }) : '',
        `<a class="gk-btn gk-btn--primary" href="${nextOf(route) || '#/trips'}">${nextOf(route) ? T('ไปต่อ') : T('ดูการจองของฉัน')}</a>`);
    }
    return `<div class="cn-signpage">
      <section class="gk-card cn-signpage__form">
        <h2 class="cn-h3">${T('เข้าสู่ระบบหรือสร้างบัญชี')}</h2>
        <p class="cn-muted" data-way>${wayIn({})}</p>
        <div data-form><p class="cn-loading">${T('กำลังโหลด…')}</p></div>
        <p class="cn-signpage__terms">${T('เมื่อเข้าสู่ระบบหรือสร้างบัญชี คุณยอมรับ<a href="#/legal/terms">ข้อกำหนดการใช้งาน</a>และ<a href="#/legal/privacy">นโยบายความเป็นส่วนตัว</a>ของ {brand}', { brand: BRAND })}</p>
        <p class="cn-signpage__switch">${T('ยังไม่มีบัญชี?')} <a href="#/signup${nextOf(route) ? `?next=${encodeURIComponent(nextOf(route))}` : ''}">${T('สมัครสมาชิก')}</a></p>
      </section>
      <aside class="cn-signpage__why">
        <h3 class="cn-h4">${T('มีบัญชีแล้วทำอะไรได้บ้าง')}</h3>
        <ul class="cn-signinpage__why">
          <li>${icon('calendar')}<span>${T('ดู เปลี่ยนวัน และยกเลิกการจองได้ในที่เดียว')}</span></li>
          <li>${icon('chat')}<span>${T('ส่งข้อความถึงร้านเช่า')}</span></li>
          <li>${icon('heart')}<span>${T('บันทึกร้านที่ชอบไว้ดูภายหลัง')}</span></li>
          <li>${icon('bell')}<span>${T('แจ้งเตือนก่อนวันรับรถและคืนรถ')}</span></li>
          <li>${icon('star')}<span>${T('รีวิวร้านหลังคืนรถ และถามร้านก่อนจอง')}</span></li>
        </ul>
        <p class="cn-signpage__find">${icon('search')}<span>${T('จองแล้วแต่ไม่ได้เข้าสู่ระบบ?')} <a href="#/find">${T('หาการจองด้วยหมายเลขการจองและ PIN')}</a></span></p>
      </aside>
    </div>`;
  },
  mount(el, sub, app, route) {
    const box = el.querySelector('.cn-signpage [data-form]');
    if (!box) return;
    mountSignIn(box, { next: nextOf(route) });
    signInMethods().then((m) => { const p = el.querySelector('[data-way]'); if (p) p.textContent = wayIn(m); });
  },
};

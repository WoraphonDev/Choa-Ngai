/* บัญชีของฉัน (#/account/<section>) — laid out like Booking.com's account settings: your details, security (how you sign in,
   your passkeys, the devices signed in), email preferences, and privacy (a copy of your data, closing the account).
   Booking emails cannot be turned off: they are the booking itself. */
import * as C from '@gecko-ui-kit/components';
import { confirmIdentity } from '../../../reauth.js';
import * as M from '@gecko-ui-kit/motion';
import { confirm, modal, toast } from '@gecko-ui-kit/overlays';
import { api } from '../../../remote.js';
import { store } from '../../../store.js';
import { loginGate, needsLogin, addPasskey, wayRefused, turnOnTwoFactor, turnOffTwoFactor, newBackupCodes } from '../../../login.js';
import { icon, esc, dTime } from '../../../ui.js';
import { COUNTRIES, LICENCES } from './book.js';
import { T } from '../../../i18n.js';
import { LANG, setLang } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

/* what the account pages have loaded: null until asked, then kept until something changes */
const A = { profile: null, sessions: null, current: null, twoFactor: false, passkeys: null, accounts: null, security: false, trouble: {}, busy: false, failed: false };
const LANGS = [['th', T('ไทย')], ['en', 'English']];
const SAY = { refund_waiting: T('มีเงินคืนที่ทีมงานรอโอนให้คุณ ใส่บัญชีรับเงินในหน้าการจองก่อน แล้วค่อยปิดบัญชี'), active_bookings: T('ยังมีการจองที่ยังไม่จบ ยกเลิกหรือรอให้คืนรถก่อน แล้วค่อยปิดบัญชี'), staff_member: T('บัญชีนี้เป็นทีมงานหลังบ้าน ให้ admin เอาออกจากทีมก่อน แล้วค่อยปิดบัญชี'), shop_member: T('บัญชีนี้เป็นพนักงานร้าน ให้เจ้าของร้านเอาคุณออกจากร้านก่อน (หรือโอนร้านให้คนอื่น ถ้าคุณเป็นเจ้าของ)') };

async function load(part) {
  if (part === 'profile' || !A.profile) A.profile = (await api('/me/profile')).profile;
  if (part === 'security') {
    /* four answers, each on its own: one that is refused leaves its own card saying so, not the whole page (QA R1) */
    const ask = { sessions: '/auth/list-sessions', now: '/auth/get-session', passkeys: '/auth/passkey/list-user-passkeys', accounts: '/auth/list-accounts' };
    const got = {}, trouble = {};
    await Promise.all(Object.entries(ask).map(([k, path]) => api(path).then((r) => { got[k] = r; }, (e) => { trouble[k] = e; })));
    Object.assign(A, { security: true, trouble, sessions: got.sessions || null, current: got.now?.session?.token, twoFactor: !!got.now?.user?.twoFactorEnabled, passkeys: got.passkeys || null, accounts: got.accounts || null });
  }
}

/** "Chrome บน macOS" from a user agent, roughly */
function device(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : T('เบราว์เซอร์');
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? T('{browser} บน {os}', { browser: b, os }) : b;
}

const row = (title, sub, right = '') => `<div class="cn-acc__row"><span class="cn-acc__copy"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${right}</div>`;

/* a part of the security page that did not load: why, and the way on. Refused for an old sign-in (403): confirm it is you, then load again */
const notLoaded = (part) => { const old = A.trouble[part]?.status === 403;
  return `<div class="cn-acc__row"><span class="cn-acc__copy"><b>${T('โหลดส่วนนี้ไม่ได้')}</b><small>${old ? T('ต้องยืนยันว่าเป็นคุณก่อนจึงจะดูได้') : T('ลองอีกครั้งในอีกสักครู่')}</small></span>${
    C.btn(old ? T('ยืนยันตัวตน') : T('ลองอีกครั้ง'), { size: 'sm', icon: old ? 'lock' : 'refresh', attrs: `data-load-again="${old ? 'confirm' : ''}"` })}</div>`; };

const SECTIONS = {
  profile: {
    title: T('ข้อมูลส่วนตัว'), sub: T('ใช้เติมฟอร์มจองให้อัตโนมัติ และเป็นชื่อที่ร้านเห็นในการจอง'),
    body: (p) => `<form class="gk-card cn-form cn-acc" id="cn-profile" novalidate>
        <div class="cn-form__2">
          ${C.field(T('ชื่อ (ตามบัตร)'), C.input({ value: p.firstName || '', a: 'name="firstName" autocomplete="given-name" maxlength="100"' }))}
          ${C.field(T('นามสกุล (ตามบัตร)'), C.input({ value: p.lastName || '', a: 'name="lastName" autocomplete="family-name" maxlength="100"' }))}
        </div>
        <div class="cn-form__2">
          ${C.field(T('ชื่อที่แสดง'), C.input({ value: p.displayName || '', a: 'name="displayName" required maxlength="100" autocomplete="nickname"' }), T('แสดงในรีวิวและข้อความถึงร้าน'))}
          <div class="gk-field"><span>${T('อีเมล')}</span>
            <div class="gk-input cn-acc__value">${p.email && !p.email.endsWith('.invalid') ? esc(p.email) : '—'}</div>
            <small class="gk-field__hint">${T('อีเมลที่ใช้เข้าสู่ระบบ เปลี่ยนไม่ได้ในหน้านี้')}</small>
          </div>
        </div>
        <div class="cn-form__2">
          ${C.field(T('เบอร์โทรศัพท์'), C.input({ value: p.phone || '', a: 'disabled' }), T('เบอร์ที่ยืนยันด้วย SMS แล้ว'))}
          ${C.field(T('ประเทศ/ภูมิภาค'), C.select(COUNTRIES, p.countryCode || 'TH', 'name="countryCode"'))}
        </div>
        <div class="cn-form__2">
          ${C.field(T('ใบขับขี่ที่ใช้'), C.select(LICENCES, p.licenceType || 'th', 'name="licenceType"'))}
          ${C.field(T('ภาษาของเว็บและอีเมล'), C.select(LANGS, p.language || LANG, 'name="language"'))}
        </div>
        <div class="cn-acc__foot">${C.btn(T('บันทึก'), { variant: 'primary', icon: 'check', type: 'submit' })}</div>
      </form>`,
    mount(el, app) {
      const form = el.querySelector('#cn-profile');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(form));
        if (!v.displayName.trim()) { M.shake(form.elements.displayName); form.elements.displayName.focus(); return; }
        const btn = form.querySelector('[type="submit"]'); btn.disabled = true;
        try {
          A.profile = (await api('/me/profile', { method: 'PATCH', body: {
            firstName: v.firstName.trim() || null, lastName: v.lastName.trim() || null, displayName: v.displayName.trim(),
            countryCode: v.countryCode === 'OTHER' ? null : v.countryCode, licenceType: v.licenceType, language: v.language } })).profile;
          await store.signedIn();   // the account menu and the booking form pick up the new details
          if (v.language !== LANG) return setLang(v.language);   // the site follows the account's language
          toast(T('บันทึกแล้ว'), { icon: 'check' });
        } catch (e) {
          const bad = e?.code === 'name_not_allowed' || e?.body?.issues?.some((x) => x.message === 'name_not_allowed');   // QA L26
          toast(bad ? T('ใช้ชื่อนี้ไม่ได้ ชื่อต้องไม่มี < > และไม่ใช่ชื่อที่ดูเหมือนทีมงาน {brand}') : T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
        }
        btn.disabled = false;
      });
    },
  },

  security: {
    title: T('ความปลอดภัย'), sub: T('วิธีเข้าสู่ระบบ passkey และอุปกรณ์ที่เข้าสู่ระบบอยู่'),
    body: (p) => {
      const hasEmail = p.email && !p.email.endsWith('.invalid');
      const linked = (A.accounts || []).map((a) => a.providerId).filter((x) => ['google', 'line'].includes(x));
      return `<section class="gk-card cn-acc">
        <h2 class="cn-h3">${T('วิธีเข้าสู่ระบบ')}</h2>
        ${row(T('รหัสทางอีเมล'), hasEmail ? esc(p.email) : T('ยังไม่มีอีเมลในบัญชีนี้'), hasEmail ? C.tag(T('ใช้ได้'), 'good') : '')}
        ${row(T('รหัสทาง SMS'), p.phone ? esc(p.phone) : T('ยังไม่มีเบอร์โทรในบัญชีนี้'), p.phone ? C.tag(T('ใช้ได้'), 'good') : '')}
        ${linked.map((x) => row(x === 'google' ? 'Google' : 'LINE', T('เชื่อมกับบัญชีนี้แล้ว'), C.tag(T('ใช้ได้'), 'good'))).join('')}
        <p class="cn-muted">${T('เราไม่ใช้รหัสผ่าน ทุกครั้งที่เข้าสู่ระบบจะส่งรหัสใหม่ไปที่อีเมลหรือเบอร์โทร หรือใช้ passkey')}</p>
      </section>
      <section class="gk-card cn-acc">
        <div class="cn-acc__head"><h2 class="cn-h3">Passkey</h2>${C.btn(T('เพิ่ม passkey'), { size: 'sm', icon: 'key', attrs: 'data-add-key' })}</div>
        <p class="cn-muted">${T('เข้าสู่ระบบด้วยลายนิ้วมือ ใบหน้า หรือรหัสปลดล็อกเครื่อง ไม่ต้องรอรหัส')}</p>
        ${A.trouble.passkeys ? notLoaded('passkeys') : (A.passkeys || []).length ? A.passkeys.map((k) => row(esc(k.name || 'passkey'), `${T('เพิ่มเมื่อ {when}', { when: dTime(k.createdAt) })}${k.deviceType === 'multiDevice' ? T(' · ซิงก์ข้ามอุปกรณ์') : ''}`,
          C.btn(T('ลบ'), { size: 'sm', variant: 'ghost', attrs: `data-del-key="${esc(k.id)}"` }))).join('') : T('<p class="cn-acc__none">ยังไม่มี passkey</p>')}
      </section>
      <section class="gk-card cn-acc">
        <div class="cn-acc__head"><h2 class="cn-h3">${T('ยืนยัน 2 ขั้นตอน')}</h2>${A.twoFactor || A.trouble.now ? '' : C.btn(T('เปิดใช้'), { size: 'sm', icon: 'lock', attrs: 'data-2fa-on' })}</div>
        <p class="cn-muted">${T('เข้าสู่ระบบด้วยรหัสทางอีเมลหรือ SMS แล้ว ต้องใส่เลข 6 หลักจากแอป Authenticator อีกครั้ง คนที่ได้อีเมลของคุณไปก็เข้าบัญชีไม่ได้')}</p>
        ${A.trouble.now ? notLoaded('now') : row(T('แอป Authenticator'), A.twoFactor ? T('เปิดอยู่ · passkey และ Google ไม่ต้องใส่เลขจากแอป') : T('ยังไม่เปิดใช้'), A.twoFactor ? C.tag(T('เปิดอยู่'), 'good') : '')}
        ${A.twoFactor ? `<div class="cn-acc__actions">${C.btn(T('ขอรหัสสำรองชุดใหม่'), { size: 'sm', icon: 'refresh', attrs: 'data-2fa-codes' })}${C.btn(T('ปิดยืนยัน 2 ขั้นตอน'), { size: 'sm', variant: 'ghost', attrs: 'data-2fa-off' })}</div>` : ''}
      </section>
      <section class="gk-card cn-acc">
        <div class="cn-acc__head"><h2 class="cn-h3">${T('อุปกรณ์ที่เข้าสู่ระบบอยู่')}</h2>${(A.sessions || []).length > 1 ? C.btn(T('ออกจากระบบอุปกรณ์อื่นทั้งหมด'), { size: 'sm', attrs: 'data-out-others' }) : ''}</div>
        ${A.trouble.sessions ? notLoaded('sessions') : (A.sessions || []).sort((a, b) => (b.token === A.current) - (a.token === A.current) || new Date(b.updatedAt) - new Date(a.updatedAt)).map((s) => row(
          `${esc(device(s.userAgent))}${s.token === A.current ? ` ${C.tag(T('อุปกรณ์นี้'), 'accent')}` : ''}`,
          `${T('ใช้ล่าสุด {when}', { when: dTime(s.updatedAt || s.createdAt) })}${s.ipAddress ? ` · IP ${esc(s.ipAddress)}` : ''}`,
          s.token === A.current ? '' : C.btn(T('ออกจากระบบ'), { size: 'sm', variant: 'ghost', attrs: `data-out="${esc(s.token)}"` }))).join('')}
        <p class="cn-muted">${T('เห็นอุปกรณ์ที่ไม่รู้จัก ให้ออกจากระบบอุปกรณ์นั้น แล้วเพิ่ม passkey หรือเช็กอีเมลของคุณ')}</p>
      </section>`;
    },
    mount(el, app) {
      const again = async () => { await load('security'); app.refresh(); };
      el.querySelectorAll('[data-load-again]').forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true;
        if (b.dataset.loadAgain && !(await confirmIdentity({ what: T('ดูวิธีเข้าสู่ระบบและอุปกรณ์ของคุณ'), anchor: b }))) { b.disabled = false; return; }
        await again();
      }));
      el.querySelector('[data-add-key]')?.addEventListener('click', async () => { if (await addPasskey()) again(); });
      el.querySelector('[data-2fa-on]')?.addEventListener('click', async () => { if (await turnOnTwoFactor()) again(); });
      el.querySelector('[data-2fa-off]')?.addEventListener('click', async () => { if (await turnOffTwoFactor()) again(); });
      el.querySelector('[data-2fa-codes]')?.addEventListener('click', () => newBackupCodes());
      el.querySelectorAll('[data-del-key]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirm({ title: T('ลบ passkey นี้?'), body: T('อุปกรณ์นี้จะเข้าสู่ระบบด้วย passkey ไม่ได้อีก ยังใช้รหัสทางอีเมลหรือ SMS ได้ตามเดิม'), ok: T('ลบ passkey'), cancel: T('ยังก่อน'), danger: true, anchor: b }))) return;
        try { await api('/auth/passkey/delete-passkey', { method: 'POST', body: { id: b.dataset.delKey } }); toast(T('ลบ passkey แล้ว'), { icon: 'check' }); again(); }
        catch (e) { toast(wayRefused(e) || errorText(e) || T('ลบไม่สำเร็จ ลองออกแล้วเข้าสู่ระบบใหม่ก่อน'), { warn: true }); }
      }));
      el.querySelectorAll('[data-out]').forEach((b) => b.addEventListener('click', async () => {
        try { await api('/auth/revoke-session', { method: 'POST', body: { token: b.dataset.out } }); toast(T('ออกจากระบบอุปกรณ์นั้นแล้ว'), { icon: 'check' }); again(); }
        catch { toast(T('ทำไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
      }));
      el.querySelector('[data-out-others]')?.addEventListener('click', async (e) => {
        if (!(await confirm({ title: T('ออกจากระบบอุปกรณ์อื่นทั้งหมด?'), body: T('อุปกรณ์นี้ยังเข้าสู่ระบบอยู่ อุปกรณ์อื่นต้องเข้าสู่ระบบใหม่'), ok: T('ออกจากระบบอุปกรณ์อื่น'), cancel: T('ยังก่อน'), anchor: e.currentTarget }))) return;
        try { await api('/auth/revoke-other-sessions', { method: 'POST', body: {} }); toast(T('ออกจากระบบอุปกรณ์อื่นแล้ว'), { icon: 'check' }); again(); }
        catch { toast(T('ทำไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
      });
    },
  },

  emails: {
    title: T('การแจ้งเตือนทางอีเมล'), sub: T('เลือกอีเมลที่อยากได้รับ อีเมลเกี่ยวกับการจองส่งเสมอ เพราะเป็นหลักฐานการจอง'),
    body: (p) => `<section class="gk-card cn-acc">
      ${row(T('การจองของคุณ'), T('ยืนยันการจอง เปลี่ยนวัน ยกเลิก และรหัสเข้าสู่ระบบ ปิดไม่ได้'), C.sw(true, T('การจองของคุณ'), 'disabled'))}
      ${row(T('เตือนก่อนวันรับรถ วันคืนรถ และวันไปทริป'), T('วันก่อนรับรถ: เวลา ที่อยู่ร้าน และสิ่งที่ต้องเตรียม · เช้าวันคืนรถ: เวลาคืน · วันก่อนไปทริป: เวลาและจุดนัดพบ'), C.sw(p.emailReminders, T('เตือนก่อนวันรับรถและวันคืนรถ'), 'data-pref="emailReminders"'))}
      ${row(T('แนะนำทริปและบริการเสริมในอีเมลเตือนวันรับรถ'), T('บริการเสริมของร้านที่ยังเพิ่มได้ และทริปในจุดหมายที่คุณเช่ารถ อย่างละไม่เกิน 3 รายการ อยู่ท้ายอีเมลเตือนวันก่อนรับรถ'), C.sw(p.emailTripIdeas !== false, T('แนะนำทริปและบริการเสริมในอีเมลเตือนวันรับรถ'), 'data-pref="emailTripIdeas"'))}
      ${row(T('ข้อความจากร้านที่ยังไม่ได้อ่าน'), T('ส่ง 1 ฉบับเมื่อร้านส่งข้อความในแชตแล้วคุณยังไม่ได้เปิดอ่านใน 10 นาที'), C.sw(p.emailMessages, T('ข้อความจากร้านที่ยังไม่ได้อ่าน'), 'data-pref="emailMessages"'))}
      ${row(T('ชวนรีวิวหลังคืนรถ'), T('รีวิวช่วยนักเดินทางคนอื่นเลือกร้าน ส่งครั้งเดียวต่อการเช่า'), C.sw(p.emailReviewRequests, T('ชวนรีวิวหลังคืนรถ'), 'data-pref="emailReviewRequests"'))}
      ${row(T('ข่าวสารและดีล'), T('ส่วนลดและจุดหมายใหม่ ไม่เกินเดือนละ 2 ฉบับ ยกเลิกได้ทุกเมื่อ'), C.sw(p.marketingOptIn, T('ข่าวสารและดีล'), 'data-pref="marketingOptIn"'))}
    </section>`,
    mount(el) {
      C.bindSwitches(el, async (sw, on) => {
        const key = sw.dataset.pref; if (!key) return;
        try { A.profile = (await api('/me/profile', { method: 'PATCH', body: { [key]: on } })).profile; toast(on ? T('เปิดแล้ว') : T('ปิดแล้ว'), { icon: 'check' }); }
        catch { toast(T('บันทึกไม่สำเร็จ'), { warn: true }); sw.click(); }
      });
    },
  },

  privacy: {
    title: T('ความเป็นส่วนตัว'), sub: T('ขอสำเนาข้อมูลของคุณ หรือปิดบัญชี ตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล (PDPA)'),
    body: () => `<section class="gk-card cn-acc">
        <h2 class="cn-h3">${T('ดาวน์โหลดข้อมูลของฉัน')}</h2>
        <p class="cn-muted">${T('ไฟล์ JSON ที่มีทุกอย่างที่เราเก็บเกี่ยวกับคุณ: ข้อมูลบัญชี วิธีเข้าสู่ระบบ การจอง ร้านที่บันทึก และข้อความถึงร้าน')}</p>
        <a class="gk-btn" href="/api/me/export" download>${icon('download')}<span>${T('ดาวน์โหลดข้อมูล')}</span></a>
      </section>
      <section class="gk-card cn-acc cn-acc--danger">
        <h2 class="cn-h3">${T('ปิดบัญชี')}</h2>
        <ul class="cn-checks">
          <li>${icon('close')}<span>${T('ลบชื่อ เบอร์โทร ร้านที่บันทึก passkey และออกจากระบบทุกอุปกรณ์ทันที เข้าสู่ระบบด้วยบัญชีนี้ไม่ได้อีก')}</span></li>
          <li>${icon('info')}<span>${T('การจองที่ผ่านมายังอยู่กับร้าน (ชื่อและเบอร์ที่ให้ไว้ตอนจอง) เพราะร้านต้องเก็บเป็นหลักฐานตามกฎหมาย แต่ไม่ผูกกับบัญชีแล้ว')}</span></li>
          <li>${icon('alert')}<span>${T('ปิดไม่ได้ถ้ายังมีการจองที่ยังไม่จบ')}</span></li>
        </ul>
        ${C.btn(T('ปิดบัญชีของฉัน'), { variant: 'ghost', attrs: 'data-close-account' })}
      </section>`,
    mount(el) {
      el.querySelector('[data-close-account]').addEventListener('click', (e) => modal({
        title: T('ปิดบัญชีถาวร?'), anchor: e.currentTarget,
        body: C.raw(`<p>${T('ปิดแล้วกู้คืนไม่ได้ ถ้าอยากใช้ {brand} อีก ต้องสมัครใหม่')}</p>${C.field(T('พิมพ์ <b>{word}</b> เพื่อยืนยัน', { word: T('ปิดบัญชี') }), C.input({ a: 'name="sure" autocomplete="off"' }))}`),
        foot: C.raw(`${C.btn(T('ยังก่อน'), { attrs: 'data-close' })}${C.btn(T('ปิดบัญชีถาวร'), { variant: 'primary', attrs: 'data-ok' })}`),
        onMount: (box, close) => {
          const input = box.querySelector('[name="sure"]'), ok = box.querySelector('[data-ok]');
          ok.addEventListener('click', async () => {
            if (input.value.trim() !== T('ปิดบัญชี')) { M.shake(input); input.focus(); return; }
            ok.disabled = true;
            try {
              await api('/me/delete', { method: 'POST', body: { confirm: 'DELETE' } });
              close(); toast(T('ปิดบัญชีแล้ว ขอบคุณที่ใช้ {brand}'), { icon: 'check' });
              setTimeout(() => { location.hash = '#/home'; location.reload(); }, 1200);
            } catch (err) { ok.disabled = false; toast(SAY[err.code] || errorText(err) || T('ปิดบัญชีไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
          });
        },
      }));
    },
  },
};

const sectionOf = (sub) => SECTIONS[sub] ? sub : 'profile';

export default {
  head: (sub) => { const s = SECTIONS[sectionOf(sub)]; return { eyebrow: T('บัญชีของฉัน'), title: s.title, sub: s.sub }; },
  body: (sub) => {
    if (needsLogin()) return loginGate(T('บัญชีของคุณ'));
    if (!store.remote) return C.empty('user', T('หน้าบัญชีใช้ได้เมื่อเชื่อมต่อระบบ'), T('ตอนนี้เว็บใช้ข้อมูลตัวอย่างในเบราว์เซอร์ (ไม่มี API) ยังไม่มีบัญชีจริงให้ตั้งค่า'));
    const name = sectionOf(sub);
    if (!A.profile || (name === 'security' && !A.security)) return A.failed ? C.empty('alert', T('โหลดข้อมูลบัญชีไม่สำเร็จ'), T('ลองโหลดหน้าใหม่อีกครั้ง')) : `<p class="cn-busy">${icon('clock')}<span>${T('กำลังโหลด…')}</span></p>`;
    return SECTIONS[name].body(A.profile);
  },
  mount(el, sub, app) {
    if (needsLogin() || !store.remote) return;
    const name = sectionOf(sub);
    if (!A.profile || (name === 'security' && !A.security)) {
      if (!A.busy) { A.busy = true; load(name).then(() => { A.failed = false; }, () => { A.failed = true; }).finally(() => { A.busy = false; app.refresh(); }); }
      return;
    }
    SECTIONS[name].mount?.(el, app);
  },
};

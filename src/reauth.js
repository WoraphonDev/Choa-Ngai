/* "Confirm it's you" before risky shop work (server/lib/reauth.js): when the API answers 403 reauth_required, a small
   box opens by the button that was just used (a popover; on phones the kit's sheet), the person confirms with a
   passkey or a 6-digit code, and the same request is sent again. Nothing scrolls or changes page.
   A confirmation is a fresh sign-in of the same account; it holds for 10 minutes. An account with the authenticator app
   (always on the shop site's own address, unless it has only a passkey) types its number, or a backup code, after the code.
   The back office takes no code alone: reauth-ways.js says what each account is offered there. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { popover, modal, toast, config } from '@gecko-ui-kit/overlays';
import { api, onReauth } from './remote.js';
import { authClient, busySay, mountSignIn } from './login.js';
import { waysOf } from './reauth-ways.js';
import { store } from './store.js';
import { T } from './i18n.js';

/* the control the person used last: the box opens from it */
let last = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => { last = e.target.closest?.('button, select, a, [role="button"], input') || last; }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') last = document.activeElement || last; }, true);
}

/** what is being confirmed, in the shop's words */
const WHAT = [
  [/^\/partner\/team\/members\//, 'PUT', () => T('เปลี่ยนบทบาทในทีม')],
  [/^\/partner\/team\/invites$/, 'POST', () => T('เชิญผู้จัดการเข้าร้าน')],
  [/^\/partner\/team\/members\//, 'DELETE', () => T('นำผู้จัดการออกจากทีม')],
  [/^\/partner\/policy$/, 'PUT', () => T('เปลี่ยนเงื่อนไขการยกเลิกที่ลูกค้าทุกคนเห็น')],
  [/^\/partner\/business\/identity$/, 'PUT', () => T('แก้ข้อมูลผู้ประกอบการที่ใช้ในเอกสารภาษี')],
  [/^\/partner\/business\/vat$/, 'any', () => T('แก้ข้อมูลภาษีมูลค่าเพิ่ม (VAT) ของร้าน')],
  [/^\/partner\/business\/payout$/, 'PUT', () => T('แก้บัญชีที่รับเงินค่าเช่า')],
  [/^\/partner\/pms$/, 'PUT', () => T('เชื่อมต่อ PMS ที่จะได้รับข้อมูลการจองทุกรายการ')],
  [/^\/partner\/pms\/test$/, 'POST', () => T('ทดสอบการเชื่อมต่อ PMS')],
  [/^\/partner\/pms$/, 'DELETE', () => T('ตัดการเชื่อมต่อ PMS การจองจะไม่ซิงก์กับระบบหลังร้านอีก')],
  [/^\/partner\/fleet\/[^/]+$/, 'DELETE', () => T('ลบรุ่นรถนี้ออกจากร้าน')],
  [/^\/partner\/bookings\/[^/]+\/cannot-supply$/, 'POST', () => T('แจ้งลูกค้าว่าจัดรถให้การจองนี้ไม่ได้')],
  [/\/overbooking$/, 'POST', () => T('ยกเลิกการจองนี้และแจ้งลูกค้า')],
  [/^\/bookings\/[^/]+\/payout-account$/, 'POST', () => T('ใส่บัญชีรับเงินคืน')],
  [/^\/me\/delete$/, 'POST', () => T('ลบบัญชีของคุณ')],
  [/^\/auth\/passkey\/delete-passkey$/, 'POST', () => T('ลบ passkey ออกจากบัญชีนี้')],
  /* the back office (server/admin/app.js adminRisky) */
  [/^\/admin\/applications\//, 'PUT', () => 'อนุมัติใบสมัครและสร้างร้าน'],
  [/^\/admin\/shops\/[^/]+\/business\/review$/, 'PUT', () => 'อนุมัติข้อมูลธุรกิจของร้าน'],
  [/^\/admin\/shops\/[^/]+\/open$/, 'PUT', () => 'เปิดร้านให้ลูกค้าเห็น'],
  [/^\/admin\/shops\/[^/]+\/status$/, 'PUT', () => 'เปลี่ยนสถานะร้าน'],
  [/^\/admin\/shops\/[^/]+(\/close|\/reopen)?$/, 'any', () => 'ปิดหรือเปิดร้านอีกครั้ง'],
  [/^\/admin\/staff\/[^/]+\/setup-code$/, 'POST', () => 'สร้างรหัสตั้งค่าให้ทีมงาน'],
  [/^\/admin\/staff/, 'any', () => 'เปลี่ยนทีมงานหลังบ้าน'],
  [/^\/admin\/(booking-money|invoices|charge-drafts|money)/, 'any', () => 'งานเรื่องเงิน'],
  [/^\/admin\/approvals/, 'POST', () => 'อนุมัติเงินออก'],
  [/^\/admin\/settings/, 'PUT', () => 'แก้ค่ากลางที่กระทบเงินหรือเอกสาร (ค่าคอมมิชชัน ราคา มัดจำ ประกัน โฆษณา ข้อมูลบริษัท)'],
  [/^\/admin\/shops\/[^/]+\/commission/, 'any', () => 'แก้ค่าคอมมิชชันของร้าน'],
  [/^\/admin\/bookings\/[^/]+\/cancel$/, 'POST', () => 'ยกเลิกการจองและยกเว้นค่ายกเลิก'],
  [/^\/admin\/bookings\/[^/]+\/undo-no-show$/, 'POST', () => 'แก้ไม่มารับกลับเป็นยืนยันแล้ว'],
  [/^\/admin\/bookings\/[^/]+\/move$/, 'POST', () => 'ย้ายการจองไปร้านอื่นแทนลูกค้า'],
  [/^\/admin\/bookings\/[^/]+\/return$/, 'POST', () => 'กดคืนรถแทนร้าน'],
  [/^\/admin\/customers\/[^/]+\/shop-sign-in\/reset$/, 'POST', () => 'ล้างวิธีเข้าเว็บร้านของคนนี้'],
  [/^\/admin\/customers\/[^/]+\/block$/, 'POST', () => 'บล็อกลูกค้าไม่ให้จองใหม่'],
  [/^\/partner\/tour-departures\/[^/]+\/close$/, 'POST', () => T('ปิดรอบทริปและยกเลิกการจองของลูกค้าทุกคนในวันนั้น')],
  [/^\/auth\/two-factor\/disable$/, 'POST', () => T('ปิดการยืนยันด้วยแอป')],
  [/^\/auth\/shop-sign-in\//, 'POST', () => T('เปลี่ยนวิธีเข้าเว็บร้าน')],
  [/^\/auth\/staff-setup\/code$/, 'POST', () => 'ใช้รหัสตั้งค่า'],
  [/^\/auth\/two-factor\/(enable|generate-backup-codes)$/, 'POST', () => T('ตั้งค่าการยืนยันด้วยแอป')],
];
const whatOf = (path, method) => WHAT.find(([re, m]) => (m === method || m === 'any') && re.test(path))?.[2]() || T('งานนี้');
/* the back office takes a strong sign-in only (server/admin/session.js STRONG): a passkey, not an emailed code */
const backOffice = () => typeof location !== 'undefined' && location.pathname.startsWith('/admin');

const mask = (email) => email.replace(/^(.)[^@]*(@.*)$/, '$1•••$2');
const maskPhone = (p) => `${p.slice(0, 4)}•••${p.slice(-3)}`;
const busy = (btn, on) => { if (!btn) return; btn.disabled = on; btn.classList.toggle('gk-is-busy', on); };

let methods = null;
const methodsOf = async () => (methods ??= await api('/sign-in-methods').catch(() => ({})));

/** opens the box; resolves true once the same account has signed in again, false if closed · once: it is good for this alone, and the box does not say otherwise
    leave: { go, stay }: they chose to sign in anew, which loads the page again, so nothing after this call goes on: go() as they do, stay() when they close that too */
export async function confirmIdentity({ what, anchor = last, once = false, leave = null } = {}) {
  const me = store.me?.()?.user || (await api('/me').catch(() => ({}))).user;
  if (!me) return false;
  const m = await methodsOf();
  const admin = backOffice(), [keys, now] = admin ? await Promise.all(['/auth/passkey/list-user-passkeys', '/auth/get-session'].map((p) => api(p).catch(() => null))) : [];
  const ways = waysOf({ admin, canPasskey: !!(m.passkey && window.PublicKeyCredential), passkeys: Array.isArray(keys) ? keys.length : null, app: !!now?.user?.twoFactorEnabled, email: me.email, phone: me.phone });
  const passkey = ways.passkey;
  const via = ways.code === 'email' ? { kind: 'email', to: me.email, shown: mask(me.email) } : ways.code === 'phone' ? { kind: 'phone', to: me.phone, shown: maskPhone(me.phone) } : null;

  return new Promise((resolve) => {
    let settled = false, layer = null, half = false;   // half: the code was right and the app's number is next. The old session has ended by then
    const done = (ok) => { if (settled) return; settled = true; resolve(ok); layer?.close?.(); if (!ok && half) setTimeout(() => location.reload(), 300); };
    const phone = typeof innerWidth !== 'undefined' && innerWidth < (config.mobile || 760);
    const pop = !phone && anchor?.isConnected;
    const title = `${C.icon('lock')} ${T('ยืนยันว่าเป็นคุณ')}`;
    const html = `<div class="cn-reauth">
      ${pop ? `<p class="cn-reauth__title">${title}</p>` : ''}
      <p class="cn-reauth__sub">${T('{what} ต้องยืนยันตัวอีกครั้ง', { what: C.esc(what) })}</p>
      <div data-step="pick">
        ${passkey ? C.btn(T('ยืนยันด้วย passkey'), { variant: 'primary', icon: 'key', block: true, attrs: 'data-passkey' }) : ''}
        ${via ? (passkey
          ? `<p class="cn-reauth__alt">${T('ไม่มี passkey?')} ${C.btn(via.kind === 'email' ? T('รับรหัสทางอีเมล') : T('รับรหัสทาง SMS'), { variant: 'ghost', size: 'sm', attrs: 'data-send' })}</p>`
          : C.btn(T('ส่งรหัสไปที่ {to}', { to: C.esc(via.shown) }), { variant: 'primary', icon: via.kind === 'email' ? 'mail' : 'phone', block: true, attrs: 'data-send' })) : ''}
        ${via && ways.second ? '<p class="cn-reauth__alt">แล้วใส่เลขจากแอป Authenticator หรือรหัสสำรอง</p>' : ''}
        ${ways.again ? `<p class="cn-reauth__alt">${passkey ? 'ใช้ passkey บนเครื่องนี้ไม่ได้?' : 'บัญชีนี้ยังไม่มี passkey หรือแอป Authenticator ให้เข้าสู่ระบบใหม่ แล้วจะกลับมาหน้านี้'}</p>
          ${C.btn('เข้าสู่ระบบใหม่', { variant: passkey ? '' : 'primary', block: true, icon: 'lock', attrs: 'data-again' })}
          ${passkey ? '' : '<p class="cn-reauth__alt">แนะนำให้เพิ่ม passkey ที่เมนูชื่อของคุณ ครั้งต่อไปจะยืนยันได้ในกล่องนี้โดยไม่ต้องออกจากหน้า</p>'}` : ''}
      </div>
      <form data-step="code" hidden novalidate>
        <p class="cn-reauth__sub" data-sent></p>
        ${C.input({ a: 'name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" required aria-label="' + T('รหัส 6 หลัก') + '"', placeholder: '••••••' })}
        <p class="cn-reauth__dev" data-dev hidden></p>
        ${C.btn(T('ยืนยัน'), { variant: 'primary', type: 'submit', block: true })}
        <p class="cn-reauth__alt">${C.btn(T('ส่งรหัสอีกครั้ง'), { variant: 'ghost', size: 'sm', attrs: 'data-resend' })}</p>
      </form>
      <form data-step="two" hidden novalidate>
        <p class="cn-reauth__sub" data-two-say></p>
        ${C.input({ a: 'name="second" autocomplete="one-time-code" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="24" required aria-label="' + T('เลข 6 หลักจากแอป หรือรหัสสำรอง') + '"' })}
        ${C.btn(T('ยืนยัน'), { variant: 'primary', type: 'submit', block: true })}
      </form>
      <p class="cn-reauth__note" ${(passkey || via) && !once ? '' : 'hidden'}>${T('ยืนยันครั้งเดียว ทำงานเสี่ยงอื่นต่อได้อีก 10 นาที')}</p>
    </div>`;

    const mount = (el) => {
      const pick = el.querySelector('[data-step="pick"]'), form = el.querySelector('[data-step="code"]'), two = el.querySelector('[data-step="two"]');
      /* the new session must be the same person: another account's passkey on this device would act as them */
      const same = async () => {
        const now = (await api('/me').catch(() => ({}))).user;
        if (now?.id === me.id) { toast(T('ยืนยันแล้ว'), { icon: 'check' }); done(true); return; }
        toast(T('ยืนยันด้วยบัญชีอื่น หน้านี้จะโหลดใหม่ในบัญชีนั้น'), { warn: true });
        done(false); setTimeout(() => location.reload(), 1200);
      };
      el.querySelector('[data-passkey]')?.addEventListener('click', async (e) => {
        const b = e.currentTarget; busy(b, true);
        const r = await (await authClient()).signIn.passkey().catch((err) => ({ error: err }));
        busy(b, false);
        if (r?.error) { if (r.error.code !== 'ERROR_CEREMONY_ABORTED') toast(busySay(r.error) || (via ? T('ใช้ passkey ไม่สำเร็จ ลองรับรหัสแทน') : T('ใช้ passkey ไม่สำเร็จ')), { warn: true }); return; }
        await same();
      });
      /* the whole sign-in over the page, as when the back office's 12 hours are up (apps/admin/lib.js): it comes back to this very page */
      el.querySelector('[data-again]')?.addEventListener('click', () => {
        leave?.go(); done(false);
        modal({ title: 'เข้าสู่ระบบใหม่', sub: 'แล้วกลับมาทำงานต่อที่หน้านี้', body: C.raw('<div data-form><p class="cn-loading">กำลังโหลด…</p></div>'),
          onMount: (box) => mountSignIn(box.querySelector('[data-form]'), { next: location.hash || '#/overview', admin: true }), onClose: () => leave?.stay() });
      });
      const send = async (b) => {
        busy(b, true);
        try {
          try {
            if (via.kind === 'phone') await api('/auth/phone-number/send-otp', { method: 'POST', body: { phoneNumber: via.to } });
            else await api('/auth/email-otp/send-verification-otp', { method: 'POST', body: { email: via.to, type: 'sign-in' } });
          } catch (err) { if (err.code !== 'WAIT_BEFORE_RESEND') throw err; }   // a code from a minute ago still works
          pick.hidden = true; form.hidden = false;
          form.querySelector('[data-sent]').textContent = T('ใส่รหัส 6 หลักที่ส่งไปที่ {to}', { to: via.shown });
          form.elements.code.value = ''; form.elements.code.focus();
          if (m.dev) {   // a test machine sends nothing: show the code that would have gone
            const d = await api(`/dev/last-code?${via.kind === 'phone' ? `phone=${encodeURIComponent(via.to)}` : `email=${encodeURIComponent(via.to)}`}`).catch(() => null);
            const dev = form.querySelector('[data-dev]'); dev.hidden = !d?.code; if (d?.code) dev.textContent = T('เครื่องทดลอง: รหัสคือ {code}', { code: d.code });
          }
        } catch (err) { toast(busySay(err) || T('ส่งรหัสไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
        busy(b, false);
      };
      el.querySelector('[data-send]')?.addEventListener('click', (e) => send(e.currentTarget));
      el.querySelector('[data-resend]')?.addEventListener('click', (e) => send(e.currentTarget));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = form.elements.code.value.trim();
        if (!/^\d{6}$/.test(code)) { M.shake(form.elements.code); form.elements.code.focus(); return; }
        const b = form.querySelector('[type=submit]'); busy(b, true);
        try {
          let r;
          if (via.kind === 'phone') r = await api('/auth/phone-number/verify', { method: 'POST', body: { phoneNumber: via.to, code } });
          else r = await api('/auth/sign-in/email-otp', { method: 'POST', body: { email: via.to, otp: code } });
          if (r?.twoFactorRedirect) {
            half = true; form.hidden = true; two.hidden = false;
            two.querySelector('[data-two-say]').textContent = r.twoFactorMethods?.includes('totp') === false ? T('ใส่รหัสสำรองที่เก็บไว้ หรือปิดกล่องนี้แล้วเข้าใหม่ด้วย passkey') : T('ใส่เลข 6 หลักจากแอป หรือรหัสสำรอง');
            two.elements.second.focus(); return;
          }
          if (ways.second) {   // the app was turned off meanwhile: this session is by a code alone, which the back office does not take
            toast('บัญชีนี้ปิดแอป Authenticator แล้ว เข้าสู่ระบบใหม่', { warn: true }); half = true; done(false); return;
          }
          await same();
        } catch (err) { busy(b, false); M.shake(form.elements.code); toast(busySay(err) || T('รหัสไม่ถูกต้องหรือหมดอายุ'), { warn: true }); }
      });
      two.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = two.elements.second, code = input.value.trim(), app = /^\d{3}\s?\d{3}$/.test(code);
        if (!code) { M.shake(input); input.focus(); return; }
        const b = two.querySelector('[type=submit]'); busy(b, true);
        try {
          await api(app ? '/auth/two-factor/verify-totp' : '/auth/two-factor/verify-backup-code', { method: 'POST', body: { code: app ? code.replace(/\s/, '') : code } });
          await same();
        } catch (err) {
          busy(b, false); M.shake(input);
          toast(err?.code === 'APP_NUMBER_USED' ? T('เลขนี้ใช้ไปแล้ว รอเลขถัดไปในแอป (ไม่เกิน 30 วินาที) แล้วใส่ใหม่') : err?.code === 'ACCOUNT_TEMPORARILY_LOCKED' ? T('ใส่เลขผิดหลายครั้งเกินไป บัญชีถูกล็อกชั่วคราว ลองใหม่ภายหลัง') : busySay(err) || T('รหัสไม่ถูกต้องหรือหมดอายุ'), { warn: true });
          if (['TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE', 'INVALID_TWO_FACTOR_COOKIE'].includes(err?.code)) done(false);
        }
      });
    };

    if (pop) {
      layer = popover(anchor, C.raw(html), { align: 'end', className: 'cn-reauth-pop', label: T('ยืนยันว่าเป็นคุณ'), onMount: (el) => mount(el), onClose: () => done(false) });
    } else {
      layer = modal({ title: T('ยืนยันว่าเป็นคุณ'), body: C.raw(html), size: 'sm', anchor: anchor?.isConnected ? anchor : undefined, onMount: (el) => mount(el), onClose: () => done(false) });
    }
  });
}

/* every API call: a 403 reauth_required opens the box, then the same request goes again (src/remote.js) */
onReauth(({ path, method }) => confirmIdentity({ what: whatOf(path, method) }));

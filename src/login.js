/* Signing in, when the app runs on the API (src/remote.js), through Better Auth (server/better-auth.js):
   a 6-digit code by email or by SMS, Google or LINE (shown only when the server has their keys), or a passkey.
   No passwords. Someone who turned on two-step sign-in types a number from their authenticator app (or a backup code)
   after the code. The back office's form (admin: true) puts the passkey first, then an email code that
   only opens it together with the app. So does the shop site's on its own address (SHOP): a passkey made there, or an
   emailed code and the app (server/lib/shop-sign-in.js, set up on its page #/sign-in). With DEV_LOGIN on the server, the sample accounts sign in at once and the emailed code is shown here. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { confirm, modal, toast } from '@gecko-ui-kit/overlays';
import { api, config } from './remote.js';
import { PARTNER } from './app-id.js';
import { store } from './store.js';
import { T, LANG, followAccount } from './i18n.js';
import { pageAfter } from './next-page.js';
import { BRAND } from './ui.js';
import { errorText } from './error-words.js';
import { confirmIdentity } from './reauth.js';   // it uses this file's authClient, only once something is asked

const SAMPLES = [
  ['demo@example.com', T('ผู้ใช้ทดลอง'), T('มีการจองตัวอย่าง และเป็นเจ้าของร้านนิมมาน วีลส์')],
  ['reviewer1@example.com', 'Leon M.', T('นักเดินทาง ไม่ได้เป็นพนักงานร้าน')],
  ...(location.pathname.startsWith('/admin') ? [['admin@example.com', `ทีมงาน ${BRAND}`, 'ทีมงานระดับ admin ของหลังบ้าน'], ['support@example.com', 'ทีมดูแลลูกค้า', 'ทีมงานระดับ support: ดูได้ทุกอย่าง แก้ได้บางส่วน']] : []),   // the back office only
];
/** the shop site on its own address: its own sign-in, and a strong one only */
const SHOP = PARTNER && !!config.partnerUrl;
const PROVIDER = { google: ['Google', 'G'], line: ['LINE', 'L'] };
const SAY = {   // Better Auth's codes → Thai
  INVALID_OTP: T('รหัสไม่ถูกต้อง'), OTP_EXPIRED: T('รหัสหมดอายุแล้ว ขอรหัสใหม่'), TOO_MANY_ATTEMPTS: T('ลองผิดหลายครั้งเกินไป ขอรหัสใหม่'),
  INVALID_EMAIL: T('อีเมลไม่ถูกต้อง'), unknown_user: T('ไม่พบผู้ใช้อีเมลนี้'),
  INVALID_PHONE_NUMBER: T('เบอร์โทรไม่ถูกต้อง'), OTP_NOT_FOUND: T('ยังไม่ได้ขอรหัส หรือรหัสถูกใช้ไปแล้ว ขอรหัสใหม่'),
  WAIT_BEFORE_RESEND: T('เพิ่งส่งรหัสไปที่เบอร์นี้ รอ 1 นาทีแล้วค่อยขอใหม่'), TOO_MANY_CODES: T('ขอรหัสไปที่อีเมลนี้หลายครั้งเกินไป ลองใหม่ในอีก 1 ชั่วโมง'), wait_before_resend: T('เพิ่งส่งรหัสไปที่เบอร์นี้ รอ 1 นาทีแล้วค่อยขอใหม่'),
  INVALID_CODE: T('เลขไม่ถูกต้อง ดูเลขล่าสุดในแอปแล้วลองอีกครั้ง'), INVALID_BACKUP_CODE: T('รหัสสำรองไม่ถูกต้อง หรือถูกใช้ไปแล้ว'),
  INVALID_TWO_FACTOR_COOKIE: T('ขั้นตอนนี้หมดเวลาแล้ว (10 นาที) เริ่มเข้าสู่ระบบใหม่'), TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: T('ใส่เลขผิดหลายครั้งเกินไป เริ่มเข้าสู่ระบบใหม่'),
  ACCOUNT_TEMPORARILY_LOCKED: T('ใส่เลขผิดหลายครั้งเกินไป บัญชีถูกล็อกชั่วคราว ลองใหม่ภายหลัง'), TOTP_ALREADY_ENABLED: T('เปิดยืนยัน 2 ขั้นตอนไว้แล้ว'),
  BACKUP_CODE_SIGNS_IN: T('รหัสสำรองใช้ตอนเข้าสู่ระบบเท่านั้น รหัสนี้ยังไม่ถูกใช้'),
  APP_NUMBER_USED: T('เลขนี้ใช้ไปแล้ว รอเลขถัดไปในแอป (ไม่เกิน 30 วินาที) แล้วใส่ใหม่'),
  TOTP_NOT_ENABLED: T('บัญชีนี้ไม่ได้ตั้งแอปไว้ ใช้ passkey หรือรหัสสำรอง'),
};
/** "081 234 5678", "+66 81-234-5678", "66812345678" → "+66812345678" (E.164, Thai numbers without +66 are assumed) */
export const toE164 = (raw) => {
  const d = String(raw).replace(/[^\d+]/g, '');
  const n = d.startsWith('+') ? d : d.startsWith('66') ? `+${d}` : d.startsWith('0') ? `+66${d.slice(1)}` : d;
  return /^\+[1-9]\d{7,14}$/.test(n) ? n : null;
};
const showPhone = (e164) => (e164.startsWith('+66') && e164.length === 12 ? `0${e164.slice(3, 5)}-${e164.slice(5, 8)}-${e164.slice(8)}` : e164);
/** the server was too long busy: not a wrong code, and it may be tried again */
export const busySay = (e) => (e?.code === 'busy' ? errorText(e) : null);
const say = (e, fallback) => SAY[e?.code] || SAY[e?.body?.message] || busySay(e) || fallback;

let client = null;   // Better Auth's own client, only for passkeys (it carries the WebAuthn browser part)
export const authClient = async () => {
  if (!client) {
    const [{ createAuthClient }, { passkeyClient }] = await Promise.all([import('better-auth/client'), import('@better-auth/passkey/client')]);
    client = createAuthClient({ baseURL: location.origin, basePath: '/api/auth', plugins: [passkeyClient()] });
  }
  return client;
};
let methods = null;
export const signInMethods = async () => (methods ||= await api('/sign-in-methods').catch(() => ({ email: true })));

/* the form: phone or email → a 6-digit code; Google, LINE, passkey; the sample accounts on a test machine.
   signup: the same ways (a code makes the account), minus the passkey, which a new account cannot have yet */
const altHTML = (m, signup) => `${['google', 'line'].filter((p) => m[p]).map((p) => `<button type="button" class="gk-btn gk-btn--block cn-signin__social" data-social="${p}"><span class="cn-signin__logo cn-signin__logo--${p}">${PROVIDER[p][1]}</span><span>${T('ดำเนินการต่อด้วย {name}', { name: PROVIDER[p][0] })}</span></button>`).join('')}
          ${m.passkey && !signup && window.PublicKeyCredential ? C.btn(T('ใช้ passkey (ลายนิ้วมือ ใบหน้า หรือรหัสเครื่อง)'), { block: true, icon: 'key', attrs: 'data-passkey' }) : ''}`.trim();
/* the back office (mockup A): the passkey first, then the email code. Google and LINE do not open it */
const adminTop = () => `${window.PublicKeyCredential ? `${C.btn(T('ใช้ passkey'), { variant: 'primary', block: true, icon: 'key', attrs: 'data-passkey' })}
          <p class="cn-signin__hint">${T('เครื่องใหม่? กดแล้วเลือก "ใช้โทรศัพท์" เพื่อสแกน QR ด้วยมือถือที่มี passkey')}</p>` : ''}
          <div class="cn-signin__or"><span>${T('หรือ')}</span></div>`;
/* the shop site: the passkey made there first, then a code. What comes after the code is said before it is asked for */
const shopTop = (m) => `${window.PublicKeyCredential ? `${C.btn(T('เข้าด้วย passkey'), { variant: 'primary', block: true, icon: 'key', attrs: 'data-passkey' })}
          <p class="cn-signin__hint">${T('ลายนิ้วมือ ใบหน้า หรือรหัสปลดล็อกเครื่อง ที่ตั้งไว้ที่เว็บร้าน')}</p>` : ''}
          ${['google', 'line'].filter((p) => m[p]).map((p) => `<button type="button" class="gk-btn gk-btn--block cn-signin__social" data-social="${p}"><span class="cn-signin__logo cn-signin__logo--${p}">${PROVIDER[p][1]}</span><span>${T('ดำเนินการต่อด้วย {name}', { name: PROVIDER[p][0] })}</span></button>`).join('')}
          <div class="cn-signin__or"><span>${T('หรือ')}</span></div>`;
const formHTML = (m, via, { signup = false, admin = false, alt = admin || SHOP ? '' : altHTML(m, signup) } = {}) => `<div class="cn-signin">
        ${admin ? adminTop() : SHOP ? shopTop(m) : ''}
        <form class="cn-form" data-step="email" novalidate>
          ${m.phone && !admin ? C.seg('via', [['phone', T('เบอร์โทร'), 'phone'], ['email', T('อีเมล'), 'mail']], via, { size: 'sm' }) : ''}
          <div data-via="phone">${C.field(T('เบอร์โทรศัพท์มือถือ'), C.input({ type: 'tel', a: 'name="phone" autocomplete="tel" inputmode="tel" placeholder="081 234 5678"' }), T('เบอร์ไทยพิมพ์ 0 นำหน้าได้เลย ต่างประเทศใส่ + และรหัสประเทศ'))}</div>
          <div data-via="email">${C.field(T('อีเมล'), C.input({ type: 'email', a: 'name="email" autocomplete="email" inputmode="email" placeholder="you@example.com"' }))}</div>
          ${admin ? C.btn(T('ส่งรหัสทางอีเมล (ต้องมีแอป Authenticator)'), { block: true, type: 'submit', icon: 'mail' })
            : SHOP ? `${C.btn(T('รับรหัสเข้าสู่ระบบ'), { variant: window.PublicKeyCredential ? '' : 'primary', block: true, type: 'submit', icon: 'mail' })}
          <p class="cn-signin__hint cn-signin__hint--after">${T('แล้วใส่เลขจาก Google Authenticator · เข้าเว็บร้านครั้งแรก? เริ่มที่นี่ แล้วเราจะพาตั้งค่า')}</p>`
            : C.btn(signup ? T('ส่งรหัสยืนยัน') : T('ส่งรหัสเข้าสู่ระบบ'), { variant: 'primary', block: true, type: 'submit', icon: 'send' })}
        </form>
        <form class="cn-form" data-step="code" hidden>
          <p class="cn-signin__sent" data-sent></p>
          ${C.field(T('รหัส 6 หลัก'), C.input({ a: 'name="code" required autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000"' }))}
          <p class="cn-signin__dev" data-devcode hidden></p>
          ${C.btn(T('ยืนยันรหัส'), { variant: 'primary', block: true, type: 'submit', icon: 'check' })}
          <div class="cn-signin__row"><button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-back></button><button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-resend>${T('ส่งรหัสใหม่')}</button></div>
        </form>
        <form class="cn-form" data-step="two" hidden>
          <div><b class="cn-signin__title" data-two-title>${T('ใส่รหัสจากแอป Authenticator')}</b><p class="cn-signin__sent" data-two-sub>${T('เปิดแอปแล้วดูเลข 6 หลักของ {brand}')}</p></div>
          <div data-two="app">${C.field(T('เลข 6 หลักจากแอป'), C.input({ a: 'name="totp" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000"' }))}</div>
          <div data-two="backup" hidden>${C.field(T('รหัสสำรอง'), C.input({ a: 'name="backup" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="24" placeholder="abcde-12345"' }), T('ใช้ได้ชุดละครั้ง ตัวพิมพ์เล็กและใหญ่ต้องตรงกัน'))}</div>
          ${admin || SHOP ? '' : `<label class="cn-signin__check"><input type="checkbox" name="trust" checked> ${T('จำเครื่องนี้ 30 วัน ไม่ต้องใส่เลขจากแอปอีก')}</label>`}
          ${C.btn(T('ยืนยัน'), { variant: 'primary', block: true, type: 'submit', icon: 'check' })}
          <div class="cn-signin__row"><button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-restart>${T('เริ่มใหม่')}</button><button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-swap>${T('ใช้รหัสสำรอง')}</button></div>
          ${SHOP && window.PublicKeyCredential ? C.btn(T('ใช้ passkey แทน'), { block: true, icon: 'key', attrs: 'data-passkey' }) : ''}
        </form>
        ${alt ? `<div class="cn-signin__or"><span>${T('หรือ')}</span></div>
        <div class="cn-signin__alt">${alt}</div>` : ''}
        ${m.dev ? `<details class="cn-signin__devbox"><summary>${T('บัญชีตัวอย่าง (เฉพาะเครื่องทดลอง)')}</summary><div class="cn-logins">${SAMPLES.map(([email, name, sub]) => `<button type="button" class="cn-login" data-email="${email}">${C.av({ name }, '', true)}<span><b>${C.esc(name)}</b><small>${C.esc(email)} · ${C.esc(sub)}</small></span></button>`).join('')}</div></details>` : ''}
      </div>`;

/* wires the form in box; finish() runs once signed in (it reloads or closes) */
function bindForm(box, m, start, finish, { focus = true, admin = false, step } = {}) {
  let via = admin ? 'email' : start;
  const emailForm = box.querySelector('[data-step="email"]'), codeForm = box.querySelector('[data-step="code"]'), twoForm = box.querySelector('[data-step="two"]');
  const top = [...box.querySelectorAll('.cn-signin > [data-passkey], .cn-signin > .cn-signin__hint, .cn-signin > [data-social], .cn-signin > .cn-signin__or')];
  let email = '', phone = '';   // where the code went: one of the two
  const showVia = () => {
    emailForm.querySelectorAll('[data-via]').forEach((d) => { d.hidden = d.dataset.via !== via; });
    if (focus && !admin && !SHOP) emailForm.elements[via === 'phone' ? 'phone' : 'email'].focus();
  };
  C.bindSeg(emailForm, (name, v) => { via = v; localStorage.setItem('choungang:signin-via', v); showVia(); });
  const busy = (btn, on) => { if (!btn) return; btn.disabled = on; btn.classList.toggle('gk-is-busy', on); };
  const sendCode = async (btn) => {
    busy(btn, true);
    try {
      try {
        if (phone) await api('/auth/phone-number/send-otp', { method: 'POST', body: { phoneNumber: phone } });
        else await api('/auth/email-otp/send-verification-otp', { method: 'POST', body: { email, type: 'sign-in' } });
      } catch (e) {
        /* a code went to this number less than a minute ago and still works: go on to typing it */
        if (e.code !== 'WAIT_BEFORE_RESEND') throw e;
        toast(phone ? (codeForm.hidden ? T('เพิ่งส่งรหัสไปที่เบอร์นี้ ใช้รหัสเดิมได้เลย (ขอรหัสใหม่ได้หลัง 1 นาที)') : SAY.WAIT_BEFORE_RESEND)
          : codeForm.hidden ? T('เพิ่งส่งรหัสไปที่อีเมลนี้ ใช้รหัสเดิมได้เลย (ขอรหัสใหม่ได้หลัง 1 นาที)') : T('เพิ่งส่งรหัสไปที่อีเมลนี้ รอ 1 นาทีแล้วค่อยขอใหม่'), { icon: 'info' });
        if (!codeForm.hidden) { busy(btn, false); return; }
      }
      emailForm.hidden = true; codeForm.hidden = false;
      const to = document.createElement('b'); to.textContent = phone ? showPhone(phone) : email;
      codeForm.querySelector('[data-sent]').innerHTML = T(phone ? 'ส่งรหัส 6 หลักทาง SMS ไปที่ {to} แล้ว รหัสใช้ได้ {mins} นาที' : 'ส่งรหัส 6 หลักทางอีเมลไปที่ {to} แล้ว รหัสใช้ได้ {mins} นาที', { to: to.outerHTML, mins: phone ? 5 : 10 });
      codeForm.querySelector('[data-back]').textContent = phone ? T('แก้เบอร์โทร') : T('เปลี่ยนอีเมล');
      codeForm.elements.code.value = ''; codeForm.elements.code.focus();
      const el = codeForm.querySelector('[data-devcode]'); el.hidden = true;
      if (m.dev) {   // nothing is sent from a test machine: show the code that would have been
        const d = await api(`/dev/last-code?${phone ? `phone=${encodeURIComponent(phone)}` : `email=${encodeURIComponent(email)}`}`).catch(() => null);
        if (d?.code) { el.hidden = false; el.innerHTML = `${C.icon('info')}<span>${T(phone ? 'เครื่องทดลอง: ยังไม่ได้ส่ง SMS จริง รหัสคือ {code}' : 'เครื่องทดลอง: ยังไม่ได้ส่งอีเมลจริง รหัสคือ {code}', { code: `<b>${C.esc(d.code)}</b>` })}</span>`; }
      }
    } catch (e) { toast(say(e, T('ส่งรหัสไม่สำเร็จ ลองอีกครั้ง')), { warn: true }); }
    busy(btn, false);
  };
  emailForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = emailForm.elements[via === 'phone' ? 'phone' : 'email'];
    if (via === 'phone') {
      phone = toE164(input.value); email = '';
      if (!phone) { M.shake(input); toast(SAY.INVALID_PHONE_NUMBER, { warn: true }); input.focus(); return; }
    } else {
      email = input.value.trim().toLowerCase(); phone = '';
      if (!input.value || !input.checkValidity()) { M.shake(input); toast(SAY.INVALID_EMAIL, { warn: true }); input.focus(); return; }
    }
    sendCode(emailForm.querySelector('[type=submit]'));
  });
  codeForm.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!codeForm.reportValidity()) return;
    const btn = codeForm.querySelector('[type=submit]'); busy(btn, true);
    const code = codeForm.elements.code.value.trim();
    try {
      const r = phone ? await api('/auth/phone-number/verify', { method: 'POST', body: { phoneNumber: phone, code } })
        : await api('/auth/sign-in/email-otp', { method: 'POST', body: { email, otp: code } });
      if (r?.twoFactorRedirect) { busy(btn, false); showTwo(r.twoFactorMethods?.includes('totp') !== false); return; }   // two-step sign-in is on: the app's number next
      await finish();
    }
    catch (err) { busy(btn, false); M.shake(codeForm.elements.code); toast(say(err, T('เข้าสู่ระบบไม่สำเร็จ')), { warn: true }); }
  });

  /* the second step: the number from the authenticator app, or a backup code (the server keeps who it is for 10 minutes) */
  let backup = false, whoHTML = '', hasApp = true;   // hasApp: on the shop site an account may have a passkey and backup codes only
  const swapTo = (b) => {
    backup = b;
    twoForm.querySelector('[data-two="app"]').hidden = b; twoForm.querySelector('[data-two="backup"]').hidden = !b;
    twoForm.elements.totp.required = !b; twoForm.elements.backup.required = b;
    twoForm.querySelector('[data-swap]').textContent = b ? T('ใช้เลขจากแอป') : T('ใช้รหัสสำรอง');
    twoForm.querySelector('[data-swap]').hidden = !hasApp;
    twoForm.querySelector('[data-two-title]').textContent = !hasApp ? T('บัญชีนี้เข้าด้วย passkey') : b ? T('ใส่รหัสสำรอง') : T('ใส่รหัสจากแอป Authenticator');
    twoForm.querySelector('[data-two-sub]').innerHTML = !hasApp ? T('กดใช้ passkey ด้านล่าง ถ้าไม่มีเครื่องที่ตั้งไว้แล้ว ใส่รหัสสำรองแทน · {who}', { who: whoHTML }) : b && SHOP ? T('รหัสที่เก็บไว้ตอนตั้งค่าเว็บร้าน · {who}', { who: whoHTML }) : b ? T('รหัสที่เก็บไว้ตอนเปิดยืนยัน 2 ขั้นตอน · {who}', { who: whoHTML }) : T('เปิดแอปแล้วดูเลข 6 หลักของ {brand} · {who}', { who: whoHTML });
    twoForm.elements[b ? 'backup' : 'totp'].value = ''; twoForm.elements[b ? 'backup' : 'totp'].focus();
  };
  const showTwo = (app = true) => {
    hasApp = app; emailForm.hidden = true; codeForm.hidden = true; twoForm.hidden = false;
    const who = document.createElement('b'); who.textContent = phone ? showPhone(phone) : email;
    whoHTML = who.outerHTML;   // the address or number as text, never markup
    swapTo(!app);
  };
  twoForm.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!twoForm.reportValidity()) return;
    const btn = twoForm.querySelector('[type=submit]'); busy(btn, true);
    const trustDevice = !!twoForm.elements.trust?.checked;
    try {
      if (backup) await api('/auth/two-factor/verify-backup-code', { method: 'POST', body: { code: twoForm.elements.backup.value.trim(), trustDevice } });
      else await api('/auth/two-factor/verify-totp', { method: 'POST', body: { code: twoForm.elements.totp.value.trim(), trustDevice } });
      await finish();
    } catch (err) {
      busy(btn, false); M.shake(twoForm.elements[backup ? 'backup' : 'totp']);
      toast(say(err, T('ยืนยันไม่สำเร็จ')), { warn: true });
      if (['INVALID_TWO_FACTOR_COOKIE', 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE'].includes(err?.code)) restart();
    }
  });
  const restart = () => { twoForm.hidden = true; codeForm.hidden = true; emailForm.hidden = false; showVia(); };
  twoForm.querySelector('[data-restart]').addEventListener('click', restart);
  twoForm.querySelector('[data-swap]').addEventListener('click', () => swapTo(!backup));
  /* the back office: the passkey button above the email form give way to the steps after it */
  if (top.length) new MutationObserver(() => { top.forEach((el) => { el.hidden = emailForm.hidden; }); }).observe(emailForm, { attributes: true, attributeFilter: ['hidden'] });
  codeForm.querySelector('[data-back]').addEventListener('click', () => { codeForm.hidden = true; emailForm.hidden = false; showVia(); });
  codeForm.querySelector('[data-resend]').addEventListener('click', (e) => sendCode(e.currentTarget));

  /* Google / LINE: the browser goes to them and comes back signed in, to the same page */
  box.querySelectorAll('[data-social]').forEach((b) => b.addEventListener('click', async () => {
    busy(b, true);
    try {
      const r = await api('/auth/sign-in/social', { method: 'POST', body: { provider: b.dataset.social, callbackURL: location.href, errorCallbackURL: location.href } });
      if (r.url) location.href = r.url;
    } catch (e) { busy(b, false); toast(say(e, T('เข้าสู่ระบบไม่สำเร็จ')), { warn: true }); }
  }));
  box.querySelectorAll('[data-passkey]').forEach((btn) => btn.addEventListener('click', async (e) => {
    const b = e.currentTarget; busy(b, true);
    const r = await (await authClient()).signIn.passkey().catch((err) => ({ error: err }));
    if (r?.error) { busy(b, false); if (r.error.code !== 'ERROR_CEREMONY_ABORTED') toast(busySay(r.error) || (SHOP ? T('ใช้ passkey ไม่สำเร็จ ถ้ายังไม่เคยตั้งที่เว็บร้าน ให้รับรหัสทางอีเมลก่อน') : T('ใช้ passkey ไม่สำเร็จ ยังไม่ได้เพิ่ม passkey ให้บัญชีนี้หรือเปล่า')), { warn: true }); return; }
    await finish();
  }));
  box.querySelectorAll('[data-email]').forEach((b) => b.addEventListener('click', async () => {
    try { await store.login(b.dataset.email); await finish(); } catch (err) { toast(say(err, T('เข้าสู่ระบบไม่สำเร็จ')), { warn: true }); }
  }));
  showVia();
  if (step) showTwo(step === 'app');   // back from Google or LINE on the shop site: the second step is next
}

/* signed in: the account's details, its language, then a reload (or the page asked for) */
async function signedIn({ to } = {}) {
  await store.signedIn();
  if (to) history.replaceState(history.state, '', to);   // before the account's language, which may load the page again at once; and Back does not come to signing in
  toast(T('เข้าสู่ระบบเป็น {name} แล้ว', { name: store.me()?.user?.displayName || store.me()?.user?.email || store.me()?.user?.phone || '' }), { icon: 'check' });
  /* reloads in the account's language if this browser never chose one, else gives the account this browser's */
  followAccount(store.me()?.user?.language, store.remote ? (l) => api('/me/profile', { method: 'PATCH', body: { language: l } }) : null);
}
const firstVia = (m) => (m.phone ? localStorage.getItem('choungang:signin-via') || 'phone' : 'email');   // the way chosen last time

/* Signed in by the dialog without a reload (the booking keeps going on the same page): the header, menus and tab bar
   were drawn for someone signed out, so the next page is opened afresh, drawn for the account (QA H2) */
let redrawing = false;
function redrawOnNextPage() {
  if (redrawing) return;
  redrawing = true;
  addEventListener('hashchange', () => location.reload(), { once: true });
}

/** Open the sign-in dialog (signing in without leaving the page: saving a shop, asking a question…).
    Resolves true once signed in. reload: draw the app again as the new user afterwards. */
export async function askLogin({ reload = true, anchor, step } = {}) {
  const m = await signInMethods();
  return new Promise((resolve) => {
    let done = false;
    modal({
      title: SHOP ? T('เข้าเว็บร้าน') : T('เข้าสู่ระบบ'), sub: SHOP ? T('ใช้บัญชีเดิมของเว็บลูกค้าได้ ไม่ต้องสมัครใหม่ เว็บร้านเข้าสู่ระบบแยกเพื่อความปลอดภัย')
        : m.phone ? T('ไม่ต้องตั้งรหัสผ่าน: รับรหัสทางเบอร์โทรหรืออีเมล หรือใช้บัญชีที่มีอยู่แล้ว') : T('ไม่ต้องตั้งรหัสผ่าน: รับรหัสทางอีเมล หรือใช้บัญชีที่มีอยู่แล้ว'), anchor,
      body: C.raw(formHTML(m, firstVia(m))),
      onMount: (box, close) => bindForm(box, m, firstVia(m), async () => {
        await signedIn(); done = true; close(); resolve(true);
        if (reload) setTimeout(() => location.reload(), 300);
        else redrawOnNextPage();
      }, { step }),
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

/** The sign-in page (#/signin) and the sign-up page (#/signup, signup: true): the same form in the page.
    next: the page to go to afterwards (an app route, #/…). */
export async function mountSignIn(el, { next, signup = false, admin = false } = {}) {
  const m = await signInMethods();
  if (!el.isConnected) return;
  el.innerHTML = formHTML(m, firstVia(m), { signup, admin });
  const to = pageAfter(next) || (signup && next) || '#/home';   // only a page of this app; signing up goes on to its own second step (signup.js)
  bindForm(el, m, firstVia(m), async () => { await signedIn({ to }); setTimeout(() => location.reload(), 300); }, { admin });
}

/** a back office team member who has a passkey or the app changes either only when signed in a strong way (server/better-auth.js) */
export const STRONG_FIRST = () => T('บัญชีทีมงานต้องเข้าสู่ระบบด้วย passkey หรือรหัสทางอีเมลคู่กับแอปก่อน จึงเปลี่ยนวิธีเข้าสู่ระบบได้');

/* the backup codes, shown once: to copy or keep as a text file */
export const codesHTML = (codes) => `<ol class="cn-twofa__codes">${codes.map((c) => `<li>${C.esc(c)}</li>`).join('')}</ol>
      <div class="cn-twofa__row">${C.btn(T('คัดลอกทั้งหมด'), { icon: 'copy', attrs: 'data-copy-codes' })}${C.btn(T('ดาวน์โหลด .txt'), { icon: 'download', attrs: 'data-save-codes' })}</div>`;
export const bindCodes = (box, codes) => {
  const text = `${BRAND} · ${T('รหัสสำรอง (ใช้ได้ชุดละครั้ง)')}\n\n${codes.join('\n')}\n`;
  box.querySelector('[data-copy-codes]')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); toast(T('คัดลอกรหัสสำรองแล้ว'), { icon: 'check' }); } catch { toast(T('คัดลอกไม่ได้ ให้จดรหัสไว้เอง'), { warn: true }); }
  });
  box.querySelector('[data-save-codes]')?.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = `${BRAND.toLowerCase()}${SHOP ? '-shop' : ''}-backup-codes.txt`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
};
/** changing the ways in is refused: a team member not signed in a strong way or not set up yet, or the last way of someone who must keep one. null: something else */
export const wayRefused = (e) => ({ PASSKEY_SESSION_REQUIRED: STRONG_FIRST, STAFF_SETUP_CODE_REQUIRED: () => T('บัญชีทีมงานต้องตั้งวิธีเข้าที่หลังบ้านด้วยรหัสตั้งค่าจาก admin ก่อน'),
  LAST_SIGN_IN_METHOD: () => T('นี่คือวิธีเข้าสู่ระบบวิธีเดียวที่เหลือของบัญชีนี้ เพิ่ม passkey อีกอันหรือตั้งแอปยืนยันก่อน แล้วค่อยเอาวิธีนี้ออก') }[e?.code]?.() ?? null);
const twoFactorSay = (e, fallback) => wayRefused(e) || say(e, fallback);

/** Turn on two-step sign-in for the signed-in account, in a window over the page: scan the QR code (made here, the secret
    never leaves this page), type the app's first number, then keep the backup codes. Resolves true once it is on. */
export async function turnOnTwoFactor() {
  let setup;
  try { setup = await api('/auth/two-factor/enable', { method: 'POST', body: {} }); }
  catch (e) { toast(twoFactorSay(e, T('เริ่มตั้งค่าไม่สำเร็จ ลองอีกครั้ง')), { warn: true }); return false; }
  const { renderSVG } = await import('uqr');
  const secret = new URL(setup.totpURI).searchParams.get('secret') || '';
  return new Promise((resolve) => {
    let on = false;
    modal({
      title: T('เปิดยืนยัน 2 ขั้นตอน'), sub: T('ขั้นที่ 1 จาก 2 · สแกนด้วย Google Authenticator, Microsoft Authenticator หรือ 1Password'),
      body: C.raw(`<div class="cn-twofa">
        <form class="cn-twofa__step" data-scan novalidate>
          <div class="cn-twofa__scan"><div class="cn-twofa__qr">${renderSVG(setup.totpURI, { border: 1 })}</div>
            <div class="cn-twofa__key"><span>${T('สแกนไม่ได้? พิมพ์รหัสนี้ในแอป')}</span><code>${C.esc(secret.match(/.{1,4}/g)?.join(' ') || '')}</code>
              ${C.btn(T('คัดลอก'), { size: 'sm', variant: 'ghost', icon: 'copy', attrs: 'data-copy-key' })}</div></div>
          ${C.field(T('ใส่เลข 6 หลักที่แอปแสดง'), C.input({ a: 'name="totp" required autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000"' }))}
          ${C.btn(T('ยืนยันและเปิดใช้'), { variant: 'primary', block: true, type: 'submit', icon: 'check' })}
        </form>
        <div class="cn-twofa__step" data-codes hidden>
          <p class="cn-twofa__lead"><b>${T('เปิดแล้ว เก็บรหัสสำรองไว้')}</b>${T('ถ้าโทรศัพท์หาย ใช้รหัสเหล่านี้แทนเลขจากแอปได้ ชุดละครั้ง เราจะไม่แสดงรหัสนี้อีก')}</p>
          ${codesHTML(setup.backupCodes)}
          ${C.btn(T('เก็บแล้ว เสร็จสิ้น'), { variant: 'primary', block: true, attrs: 'data-done' })}
        </div></div>`),
      onMount: (box, close) => {
        const scan = box.querySelector('[data-scan]'), codes = box.querySelector('[data-codes]');
        scan.elements.totp.focus();
        box.querySelector('[data-copy-key]').addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(secret); toast(T('คัดลอกรหัสแล้ว'), { icon: 'check' }); } catch { toast(T('คัดลอกไม่ได้ ให้พิมพ์รหัสเอง'), { warn: true }); }
        });
        scan.addEventListener('submit', async (e) => {
          e.preventDefault(); if (!scan.reportValidity()) return;
          const btn = scan.querySelector('[type=submit]'); btn.disabled = true; btn.classList.add('gk-is-busy');
          try {
            await api('/auth/two-factor/verify-totp', { method: 'POST', body: { code: scan.elements.totp.value.trim() } });
            on = true; scan.hidden = true; codes.hidden = false;
            const sub = box.parentElement?.querySelector('.gk-modal__head p');   // the window's own line under the title
            if (sub) sub.textContent = T('ขั้นที่ 2 จาก 2 · รหัสสำรอง');
            codes.querySelector('[data-done]').focus();
          } catch (err) {
            btn.disabled = false; btn.classList.remove('gk-is-busy'); M.shake(scan.elements.totp);
            toast(twoFactorSay(err, T('เลขไม่ถูกต้อง ดูเลขล่าสุดในแอปแล้วลองอีกครั้ง')), { warn: true });
          }
        });
        bindCodes(codes, setup.backupCodes);
        codes.querySelector('[data-done]').addEventListener('click', () => close());
      },
      onClose: () => { if (on) toast(T('เปิดยืนยัน 2 ขั้นตอนแล้ว ครั้งหน้าเข้าด้วยรหัสทางอีเมลหรือ SMS จะต้องใส่เลขจากแอปด้วย'), { icon: 'check' }); resolve(on); },
    });
  });
}

/** New backup codes (the old ones stop working), shown once. Resolves true when made. */
export async function newBackupCodes() {
  if (!(await confirm({ title: T('ขอรหัสสำรองชุดใหม่?'), body: T('รหัสสำรองชุดเดิมทั้งหมดจะใช้ไม่ได้อีก'), ok: T('ขอชุดใหม่') }))) return false;
  let r;
  try { r = await api('/auth/two-factor/generate-backup-codes', { method: 'POST', body: {} }); }
  catch (e) { toast(twoFactorSay(e, T('ทำไม่สำเร็จ ลองอีกครั้ง')), { warn: true }); return false; }
  modal({
    title: T('รหัสสำรองชุดใหม่'), sub: T('ใช้แทนเลขจากแอปได้ชุดละครั้ง เราจะไม่แสดงรหัสนี้อีก'),
    body: C.raw(`<div class="cn-twofa">${codesHTML(r.backupCodes)}</div>`),
    onMount: (box) => bindCodes(box, r.backupCodes),
  });
  return true;
}

/** Turn two-step sign-in off, after asking. Resolves true when off. */
export async function turnOffTwoFactor() {
  if (!(await confirm({ title: T('ปิดยืนยัน 2 ขั้นตอน?'), body: T('เข้าด้วยรหัสทางอีเมลหรือ SMS จะไม่ต้องใส่เลขจากแอปอีก คนที่เข้าอีเมลของคุณได้จะเข้าบัญชีนี้ได้'), ok: T('ปิดใช้'), danger: true }))) return false;
  try { await api('/auth/two-factor/disable', { method: 'POST', body: {} }); toast(T('ปิดยืนยัน 2 ขั้นตอนแล้ว'), { icon: 'check' }); return true; }
  catch (e) { toast(twoFactorSay(e, T('ทำไม่สำเร็จ ลองอีกครั้ง')), { warn: true }); return false; }
}

/** Add a passkey to the signed-in account, so next time is one touch. */
export async function addPasskey({ again = false } = {}) {
  const r = await (await authClient()).passkey.addPasskey({ name: `${BRAND} · ${navigator.platform || T('อุปกรณ์นี้')}` }).catch((err) => ({ error: err }));
  /* a passkey is added only from a sign-in in the last 10 minutes (server/better-auth.js FRESH_ONLY, FIX-01): confirm it
     is you in place, then try once more */
  if (r?.error?.code === 'REAUTH_REQUIRED' && !again) {
    return (await confirmIdentity({ what: T('เพิ่ม passkey ให้บัญชีนี้') })) ? addPasskey({ again: true }) : false;
  }
  /* a back office team member who has a passkey adds another only when signed in with one (server/better-auth.js) */
  if (r?.error) { if (!['ERROR_CEREMONY_ABORTED', 'AUTH_CANCELLED', 'REGISTRATION_CANCELLED'].includes(r.error.code)) toast(wayRefused(r.error) || busySay(r.error) || (r.error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' ? T('อุปกรณ์นี้มี passkey ของบัญชีนี้อยู่แล้ว') : T('เพิ่ม passkey ไม่สำเร็จ')), { warn: true }); return false; }
  toast(T('เพิ่ม passkey แล้ว ครั้งหน้าเข้าสู่ระบบได้ด้วยลายนิ้วมือหรือใบหน้า'), { icon: 'key' });
  return true;
}

/** What a page shows instead of its content when it needs a signed-in user. */
export const loginGate = (what) => C.empty('lock', T('เข้าสู่ระบบเพื่อดู{what}', { what: C.esc(LANG === 'th' ? what : what.charAt(0).toLowerCase() + what.slice(1)) }), T('แต่ละบัญชีเห็นเฉพาะข้อมูลของตัวเอง'),
  C.btn(T('เข้าสู่ระบบ'), { variant: 'primary', icon: 'check', attrs: 'data-login' }));
/** true when the page needs a sign-in that is missing */
export const needsLogin = () => store.remote && !store.me();

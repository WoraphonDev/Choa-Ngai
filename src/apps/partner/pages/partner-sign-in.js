/* How someone signs in to the shop site on its own address (#/sign-in · server/lib/shop-sign-in.js): a passkey made here, or
   an emailed code with the number from Google Authenticator. Two faces:
   - the first time, signed in with an emailed code: this page is all of the shop site there is (main.js "securing"). The
     passkey first, then the app; whichever is done, the backup codes are shown once, and then the shop opens
   - afterwards: the passkeys, the app and new backup codes, each changed in place */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { confirm, toast } from '@gecko-ui-kit/overlays';
import { api, config, me } from '../../../remote.js';
import { PARTNER } from '../../../app-id.js';
import { askLogin, authClient, bindCodes, busySay, codesHTML } from '../../../login.js';
import { confirmIdentity } from '../../../reauth.js';
import { icon, esc, dTime, BRAND } from '../../../ui.js';
import { errorText } from '../../../error-words.js';
import { T } from '../../../i18n.js';

/** the shop site has a sign-in of its own to set up (not on a developer's single address) */
export const SHOP_SIGN_IN = PARTNER && !!config.partnerUrl;
/** signed in, but not in a way that opens the shop: this page before anything else */
export const mustSetUp = () => SHOP_SIGN_IN && !!me?.signIn && !me.signIn.strong && (me.signIn.hasShop || me.signIn.set);

const canPasskey = () => !!window.PublicKeyCredential;
const SAY = {
  INVALID_CODE: T('เลขไม่ถูกต้อง ดูเลขล่าสุดในแอปแล้วลองอีกครั้ง'), SETUP_EXPIRED: T('หมดเวลา 10 นาทีแล้ว สแกน QR ใหม่อีกครั้ง'),
  LAST_SHOP_METHOD: T('นี่คือวิธีเข้าเว็บร้านวิธีเดียวที่เหลือ เพิ่มอีกวิธีก่อนแล้วค่อยลบ'),
  SHOP_STRONG_SIGN_IN_REQUIRED: T('บัญชีนี้ตั้งวิธีเข้าเว็บร้านไว้แล้ว ออกจากระบบ แล้วเข้าใหม่ด้วย passkey หรือแอป'),
};
const say = (e) => SAY[e?.code] || errorText(e) || T('ทำไม่สำเร็จ ลองอีกครั้ง');
const busy = (b, on) => { if (!b) return; b.disabled = on; b.classList.toggle('gk-is-busy', on); };
const row = (title, sub, right = '') => `<div class="cn-acc__row"><span class="cn-acc__copy"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${right}</div>`;

/** makes a passkey on this device for the shop site → { backupCodes? }, or null when the person closed the device's window */
async function makePasskey(again = false) {
  const r = await (await authClient()).passkey.addPasskey({ name: `${T('{brand} สำหรับร้าน', { brand: BRAND })} · ${navigator.platform || T('อุปกรณ์นี้')}` }).catch((e) => ({ error: e }));
  if (r?.error?.code === 'REAUTH_REQUIRED' && !again) return (await confirmIdentity({ what: T('ตั้ง passkey ของเว็บร้าน') })) ? makePasskey(true) : null;
  if (r?.error) {
    if (['ERROR_CEREMONY_ABORTED', 'AUTH_CANCELLED', 'REGISTRATION_CANCELLED'].includes(r.error.code)) return null;
    toast(SAY[r.error.code] || busySay(r.error) || (r.error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' ? T('อุปกรณ์นี้มี passkey ของเว็บร้านอยู่แล้ว') : T('ตั้ง passkey ไม่สำเร็จ ลองอีกครั้ง หรือใช้ Google Authenticator แทน')), { warn: true });
    return null;
  }
  return r?.data || {};
}

/* the app, opened inside its card: scan or type the key, then the first number */
const appHTML = (setup, svg, key) => `<form class="cn-twofa cn-twofa__step cn-shopin__app" data-app-form novalidate>
    <ol class="cn-shopin__steps">
      <li><span>${T('ติดตั้งแอป <b>Google Authenticator</b> ในมือถือ (มีทั้ง iPhone และ Android ไม่เสียเงิน)')}</span></li>
      <li><span>${T('ในแอปกด + แล้วสแกน QR นี้')}</span>
        <div class="cn-twofa__scan"><div class="cn-twofa__qr">${svg}</div>
          <div class="cn-twofa__key"><span>${T('สแกนไม่ได้? ในแอปเลือก "ป้อนคีย์การตั้งค่า" แล้วพิมพ์รหัสนี้')}</span><code>${esc(key.match(/.{1,4}/g)?.join(' ') || '')}</code>
            ${C.btn(T('คัดลอก'), { size: 'sm', variant: 'ghost', icon: 'copy', attrs: 'data-copy-key' })}
            <a class="cn-shopin__here" href="${esc(setup.totpURI)}">${T('ใช้มือถือเครื่องนี้อยู่? กดเพื่อเปิดในแอป')}</a></div></div></li>
      <li>${C.field(T('ใส่เลข 6 หลักที่แอปแสดง'), C.input({ a: 'name="totp" required autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000"' }))}</li>
    </ol>
    <div class="cn-shopin__acts">${C.btn(T('ยืนยัน'), { variant: 'primary', type: 'submit', icon: 'check' })}${C.btn(T('ยกเลิก'), { variant: 'ghost', attrs: 'data-app-cancel' })}</div>
  </form>`;

/** opens the app's steps in box; done(backupCodes) once its number is right, cancel() when closed */
async function openApp(box, btn, { done, cancel }) {
  busy(btn, true);
  let setup;
  try { setup = await api('/auth/shop-sign-in/app/start', { method: 'POST', body: {} }); }
  catch (e) { busy(btn, false); if (e?.code !== 'reauth_cancelled') toast(say(e), { warn: true }); return; }
  const { renderSVG } = await import('uqr'), key = new URL(setup.totpURI).searchParams.get('secret') || '';   // drawn here: the key goes to no one else
  busy(btn, false);
  box.innerHTML = appHTML(setup, renderSVG(setup.totpURI, { border: 1 }), key); box.hidden = false;
  const form = box.querySelector('[data-app-form]');
  form.elements.totp.focus({ preventScroll: true });
  box.querySelector('[data-copy-key]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(key); toast(T('คัดลอกรหัสแล้ว'), { icon: 'check' }); } catch { toast(T('คัดลอกไม่ได้ ให้พิมพ์รหัสเอง'), { warn: true }); }
  });
  box.querySelector('[data-app-cancel]').addEventListener('click', () => { box.innerHTML = ''; box.hidden = true; cancel?.(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = form.elements.totp, code = input.value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) { M.shake(input); input.focus(); return; }
    const b = form.querySelector('[type=submit]'); busy(b, true);
    try { done((await api('/auth/shop-sign-in/app/confirm', { method: 'POST', body: { code } })).backupCodes); }
    catch (err) { busy(b, false); if (err?.code !== 'reauth_cancelled') { M.shake(input); input.select(); toast(say(err), { warn: true }); } }
  });
}

const keepHTML = (codes, { title, next }) => `<section class="gk-card cn-shopin__card cn-twofa" data-keep>
    <p class="cn-busy cn-busy--info">${icon('check')}<span><b>${title}</b></span></p>
    <p class="cn-twofa__lead"><b>${T('เก็บรหัสสำรองไว้')}</b>${T('ถ้ามือถือหาย ใช้รหัสนี้เข้าเว็บร้านคู่กับรหัสทางอีเมลได้ แต่ละรหัสใช้ได้ครั้งเดียว เราจะไม่แสดงอีก เก็บไว้ที่อื่นที่ไม่ใช่มือถือเครื่องนี้')}</p>
    ${codesHTML(codes)}
    ${C.btn(next, { variant: 'primary', block: true, icon: 'check', attrs: 'data-kept' })}
  </section>`;

/* ---------- the first time ---------- */
const firstHTML = () => `<div class="cn-shopin">
    ${canPasskey() ? `<section class="gk-card cn-shopin__card is-first">
      <div class="cn-acc__head"><h2 class="cn-h3">${icon('key')} ${T('ใช้ลายนิ้วมือ ใบหน้า หรือรหัสปลดล็อกเครื่อง')}</h2>${C.tag(T('แนะนำ'), 'accent')}</div>
      <p class="cn-muted">${T('เรียกว่า passkey เข้าได้ในแตะเดียว ไม่ต้องรอรหัส และเว็บปลอมหลอกเอาไปใช้ไม่ได้')}</p>
      ${C.btn(T('ตั้ง passkey'), { variant: 'primary', block: true, icon: 'key', attrs: 'data-passkey' })}
      <p class="cn-shopin__small">${T('เคยตั้ง passkey ที่เว็บลูกค้าไว้? ต้องตั้งที่นี่อีกครั้ง เพราะเว็บร้านใช้แยกกันเพื่อความปลอดภัย')}</p>
    </section>` : ''}
    <section class="gk-card cn-shopin__card">
      <h2 class="cn-h3">${icon('mobile')} ${T('หรือใช้แอป Google Authenticator')}</h2>
      <p class="cn-muted">${T('ทุกครั้งที่เข้า ใส่รหัสจากอีเมล แล้วตามด้วยเลข 6 หลักจากแอปในมือถือ')}</p>
      ${C.btn(T('ตั้งด้วย Google Authenticator'), { variant: canPasskey() ? '' : 'primary', block: true, attrs: 'data-app' })}
      <div data-app-box hidden></div>
    </section>
    <p class="cn-shopin__small">${icon('lock')}<span>${T('ทำครั้งเดียว คนที่เข้าอีเมลของคุณได้จะยังเปิดข้อมูลร้าน เงิน และลูกค้าของร้านไม่ได้')}</span></p>
  </div>`;

function mountFirst(box) {
  const finish = (codes, title) => {
    const open = () => { location.hash = '#/overview'; location.reload(); };
    if (!codes) { open(); return; }
    box.innerHTML = `<div class="cn-shopin">${keepHTML(codes, { title, next: T('เก็บแล้ว เข้าเว็บร้าน') })}</div>`;
    bindCodes(box, codes);
    box.querySelector('[data-kept]').addEventListener('click', open);
    window.scrollTo({ top: 0, behavior: 'instant' });   // the page is now one card in place of two: start at its top
  };
  box.innerHTML = firstHTML();
  box.querySelector('[data-passkey]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget; busy(b, true);
    const r = await makePasskey(); busy(b, false);
    if (r) finish(r.backupCodes, T('ตั้ง passkey แล้ว'));
  });
  const app = box.querySelector('[data-app]');
  app.addEventListener('click', () => openApp(box.querySelector('[data-app-box]'), app, {
    done: (codes) => finish(codes, T('ตั้ง Google Authenticator แล้ว')), cancel: () => { app.hidden = false; } }).then(() => { app.hidden = !box.querySelector('[data-app-box]')?.hidden; }));
}

/* ---------- afterwards ---------- */
const manageHTML = (s, keys) => `<div class="cn-shopin">
    <section class="gk-card cn-acc">
      <div class="cn-acc__head"><h2 class="cn-h3">Passkey</h2>${canPasskey() ? C.btn(T('เพิ่ม passkey'), { size: 'sm', icon: 'key', attrs: 'data-passkey' }) : ''}</div>
      <p class="cn-muted">${T('เข้าเว็บร้านด้วยลายนิ้วมือ ใบหน้า หรือรหัสปลดล็อกเครื่อง ใช้ได้เฉพาะเว็บร้าน')}</p>
      ${!keys ? `<p class="cn-acc__none">${T('โหลดส่วนนี้ไม่ได้')}</p>` : keys.length ? keys.map((k) => row(esc(k.name || 'passkey'), T('เพิ่มเมื่อ {when}', { when: dTime(k.createdAt) }),
        keys.length > 1 || s.app ? C.btn(T('ลบ'), { size: 'sm', variant: 'ghost', attrs: `data-del-key="${esc(k.id)}"` }) : '')).join('') : `<p class="cn-acc__none">${T('ยังไม่มี passkey ของเว็บร้าน')}</p>`}
    </section>
    <section class="gk-card cn-acc">
      <div class="cn-acc__head"><h2 class="cn-h3">Google Authenticator</h2>${s.app ? C.tag(T('เปิดอยู่'), 'good') : ''}</div>
      <p class="cn-muted">${s.app ? T('เข้าด้วยรหัสทางอีเมล แล้วใส่เลข 6 หลักจากแอป เปลี่ยนมือถือให้กด "ย้ายไปมือถือเครื่องใหม่" แอปเดิมใช้ได้จนกว่าจะยืนยันเลขจากเครื่องใหม่') : T('ใช้เป็นอีกวิธีเข้าเว็บร้าน: รหัสทางอีเมล แล้วตามด้วยเลข 6 หลักจากแอป')}</p>
      <div class="cn-acc__actions" data-app-acts>${C.btn(s.app ? T('ย้ายไปมือถือเครื่องใหม่') : T('ตั้งด้วย Google Authenticator'), { size: 'sm', icon: 'mobile', attrs: 'data-app' })}${
        s.app && s.passkeys ? C.btn(T('เลิกใช้แอป'), { size: 'sm', variant: 'ghost', attrs: 'data-app-off' }) : ''}</div>
      <div data-app-box hidden></div>
    </section>
    <section class="gk-card cn-acc">
      <h2 class="cn-h3">${T('รหัสสำรอง')}</h2>
      <p class="cn-muted">${T('ใช้ตอนมือถือหาย คู่กับรหัสทางอีเมล แต่ละรหัสใช้ได้ครั้งเดียว ขอชุดใหม่แล้วชุดเดิมใช้ไม่ได้')}</p>
      <div class="cn-acc__actions" data-codes-acts>${C.btn(T('ขอรหัสสำรองชุดใหม่'), { size: 'sm', icon: 'refresh', attrs: 'data-codes' })}</div>
      <div data-codes-box hidden></div>
    </section>
    <p class="cn-shopin__small">${icon('info')}<span>${T('มือถือหายและไม่เหลือรหัสสำรอง ติดต่อทีมงาน เราจะตรวจว่าเป็นคุณจริงก่อนล้างให้ตั้งใหม่')}</span></p>
  </div>`;

async function mountManage(box, note = null) {
  const [now, keys] = await Promise.all([api('/me'), api('/auth/passkey/list-user-passkeys').catch(() => null)]);
  if (!box.isConnected) return;
  if (!now.signIn?.strong) { location.reload(); return; }   // signed out, or cleared by the team, meanwhile
  box.innerHTML = manageHTML(now.signIn, keys);
  const showCodes = (codes, title) => {   // in the backup codes' own card
    const at = box.querySelector('[data-codes-box]');
    at.innerHTML = `<div class="cn-twofa cn-twofa__step"><p class="cn-twofa__lead"><b>${title}</b>${T('รหัสชุดเดิมใช้ไม่ได้แล้ว เก็บชุดนี้ไว้ เราจะไม่แสดงอีก')}</p>${codesHTML(codes)}${C.btn(T('เก็บแล้ว เสร็จสิ้น'), { variant: 'primary', block: true, attrs: 'data-kept' })}</div>`;
    at.hidden = false; box.querySelector('[data-codes-acts]').hidden = true;
    bindCodes(at, codes);
    at.querySelector('[data-kept]').addEventListener('click', () => { at.innerHTML = ''; at.hidden = true; box.querySelector('[data-codes-acts]').hidden = false; });
  };
  if (note) showCodes(note.codes, note.title);
  const run = async (b, path, body, said) => {
    busy(b, true);
    try { const r = await api(path, { method: 'POST', body }); if (said) toast(said, { icon: 'check' }); return r; }
    catch (e) { busy(b, false); if (e?.code !== 'reauth_cancelled') toast(say(e), { warn: true }); return null; }
  };
  box.querySelector('[data-passkey]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget; busy(b, true);
    const r = await makePasskey(); busy(b, false);
    if (r) { toast(T('เพิ่ม passkey แล้ว'), { icon: 'key' }); mountManage(box, r.backupCodes && { codes: r.backupCodes, title: T('รหัสสำรองชุดใหม่') }); }
  });
  box.querySelectorAll('[data-del-key]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirm({ title: T('ลบ passkey นี้?'), body: T('อุปกรณ์นี้จะเข้าเว็บร้านด้วย passkey ไม่ได้อีก'), ok: T('ลบ passkey'), cancel: T('ยังก่อน'), danger: true, anchor: b }))) return;
    if (await run(b, '/auth/passkey/delete-passkey', { id: b.dataset.delKey }, T('ลบ passkey แล้ว'))) mountManage(box);
  }));
  const app = box.querySelector('[data-app]'), acts = box.querySelector('[data-app-acts]');
  app.addEventListener('click', async () => {
    const at = box.querySelector('[data-app-box]');
    await openApp(at, app, { done: (codes) => { toast(T('ตั้ง Google Authenticator แล้ว'), { icon: 'check' }); mountManage(box, { codes, title: T('รหัสสำรองชุดใหม่') }); }, cancel: () => { acts.hidden = false; } });
    acts.hidden = !at.hidden;
  });
  box.querySelector('[data-app-off]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!(await confirm({ title: T('เลิกใช้แอป?'), body: T('จะเข้าเว็บร้านด้วยเลขจากแอปไม่ได้อีก ยังใช้ passkey ได้ตามเดิม'), ok: T('เลิกใช้แอป'), cancel: T('ยังก่อน'), danger: true, anchor: b }))) return;
    if (await run(b, '/auth/shop-sign-in/app/remove', {}, T('เลิกใช้แอปแล้ว'))) mountManage(box);
  });
  box.querySelector('[data-codes]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!(await confirm({ title: T('ขอรหัสสำรองชุดใหม่?'), body: T('รหัสสำรองชุดเดิมทั้งหมดจะใช้ไม่ได้อีก'), ok: T('ขอชุดใหม่'), cancel: T('ยังก่อน'), anchor: b }))) return;
    const r = await run(b, '/auth/two-factor/generate-backup-codes', {});
    if (r) { busy(b, false); showCodes(r.backupCodes, T('รหัสสำรองชุดใหม่')); }
  });
}

export default {
  head: () => (me?.signIn?.strong ? { title: T('การเข้าสู่ระบบ'), sub: T('วิธีเข้าเว็บร้านของบัญชีนี้ แยกจากเว็บลูกค้า') }
    : { eyebrow: T('อีกขั้นเดียวก่อนเข้าเว็บร้าน'), title: T('เลือกวิธีเข้าเว็บร้าน'), sub: T('ใช้เวลาราว 1 นาที ตั้งแล้วจึงเห็นข้อมูลร้าน') }),
  body: () => {
    if (!me) return C.empty('lock', T('เข้าสู่ระบบก่อน'), '', C.btn(T('เข้าสู่ระบบ'), { variant: 'primary', attrs: 'data-login' }));
    if (!SHOP_SIGN_IN) return C.empty('info', T('หน้านี้ใช้เมื่อเว็บร้านมีที่อยู่ของตัวเอง'), T('เครื่องนี้ใช้การเข้าสู่ระบบเดียวกับเว็บลูกค้า'));
    if (!me.signIn.strong && me.signIn.set) return C.empty('lock', T('เข้าใหม่ด้วย passkey หรือแอป'), T('บัญชีนี้ตั้งวิธีเข้าเว็บร้านไว้แล้ว รหัสทางอีเมลอย่างเดียวเข้าไม่ได้'), C.btn(T('เข้าสู่ระบบ'), { variant: 'primary', attrs: 'data-strong-login' }));
    return `<div data-shopin><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`;
  },
  mount(el) {
    el.querySelector('[data-strong-login]')?.addEventListener('click', () => askLogin());
    const box = el.querySelector('[data-shopin]');
    if (!box) return;
    if (me.signIn.strong) mountManage(box).catch(() => { box.innerHTML = C.empty('alert', T('โหลดส่วนนี้ไม่ได้'), T('ลองอีกครั้งในอีกสักครู่')); });
    else mountFirst(box);
  },
};

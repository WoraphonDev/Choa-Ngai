/* หลังบ้าน › ตั้งวิธีเข้าครั้งแรก — shown in place of the back office to a team member who has no way in of their own yet, or whose
   ways another admin cleared (server/lib/staff-setup.js, KickRent spec 3.13): signed in with an emailed code, they type the setup
   code an admin told them, then add a passkey or the authenticator app here, and the back office opens. Nothing changes page. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { toast } from '@gecko-ui-kit/overlays';
import { api } from '../../remote.js';
import { addPasskey, busySay, turnOnTwoFactor } from '../../login.js';
import { icon } from '../../ui.js';

const SAY = {
  SETUP_CODE_SHAPE: 'รหัสตั้งค่ามี 12 ตัว ดูให้ครบแล้วลองอีกครั้ง',
  SETUP_CODE_EXPIRED: 'รหัสนี้หมดอายุแล้ว (ใช้ได้ 24 ชั่วโมง) ขอรหัสใหม่จาก admin',
  SETUP_CODE_LOCKED: 'ใส่ผิดครบ 5 ครั้ง รหัสนี้ใช้ไม่ได้แล้ว ขอรหัสใหม่จาก admin',
  SETUP_CODE_NONE: 'ไม่มีรหัสที่ใช้ได้ของบัญชีนี้ ขอรหัสใหม่จาก admin',
  EMAIL_SIGN_IN_REQUIRED: 'ต้องเข้าสู่ระบบด้วยรหัสทางอีเมลก่อน แล้วใส่รหัสตั้งค่า',
};
const say = (e) => (e?.code === 'SETUP_CODE_WRONG' ? `รหัสไม่ถูกต้อง ใส่ได้อีก ${e.body?.left ?? ''} ครั้ง` : SAY[e?.code] || busySay(e) || 'ทำไม่สำเร็จ ลองอีกครั้ง');

const emailFirst = () => `<h2 class="cn-h3">เข้าด้วยรหัสทางอีเมลก่อน</h2>
  <p class="cn-muted">บัญชีนี้ยังไม่ได้ตั้งวิธีเข้าหลังบ้าน passkey, Google และ LINE ที่มีอยู่ใช้แทนไม่ได้ ออกจากระบบ แล้วเข้าใหม่ด้วยรหัสทางอีเมล</p>
  ${C.btn('ออกจากระบบ', { variant: 'primary', block: true, attrs: 'data-out' })}`;
const codeForm = () => `<h2 class="cn-h3">ใส่รหัสตั้งค่า</h2>
  <p class="cn-muted">ขอรหัส 12 ตัวจาก admin ทางโทรศัพท์หรือต่อหน้า เราไม่ส่งรหัสนี้ทางอีเมล</p>
  <form class="cn-form" data-code novalidate>
    ${C.field('รหัสตั้งค่า', C.input({ placeholder: 'XXXX-XXXX-XXXX', a: 'name="code" required autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="20"' }))}
    <p class="cn-setup__bad" data-bad role="alert" hidden></p>
    ${C.btn('ใช้รหัสนี้', { variant: 'primary', block: true, type: 'submit', icon: 'check' })}
  </form>
  <p class="cn-busy cn-busy--info">${icon('info')}<span>เมื่อรหัสถูก passkey และแอปยืนยันเดิมของบัญชีนี้จะถูกลบ และออกจากระบบทุกเครื่อง แล้วตั้งใหม่ได้ทันทีในหน้านี้</span></p>
  ${C.btn('ออกจากระบบ', { variant: 'ghost', size: 'sm', attrs: 'data-out' })}`;
const pick = () => `<h2 class="cn-h3">เลือกวิธีเข้าหลังบ้าน</h2>
  <p class="cn-muted">รหัสถูกต้อง วิธีเข้าเดิมถูกลบแล้ว ตั้งวิธีใหม่ภายใน 30 นาที ครั้งต่อไปใช้วิธีนี้เข้า</p>
  ${window.PublicKeyCredential ? `<div class="cn-setup__way"><b>${icon('key')} passkey <small>แนะนำ</small></b><span>ลายนิ้วมือ ใบหน้า หรือรหัสปลดล็อกเครื่อง ไม่ต้องรอรหัส</span>${C.btn('เพิ่ม passkey', { variant: 'primary', block: true, icon: 'key', attrs: 'data-key' })}</div>` : ''}
  <div class="cn-setup__way"><b>${icon('lock')} แอปยืนยัน</b><span>เข้าด้วยรหัสทางอีเมล แล้วใส่เลขจากแอป เช่น Google Authenticator</span>${C.btn('ตั้งแอปยืนยัน', { block: true, icon: 'lock', attrs: 'data-app' })}</div>`;

/** method: how this session was signed in, from the back office's answer */
export function mountSetup(el, { method, signOut }) {
  const draw = (html) => { el.innerHTML = html; el.querySelector('[data-out]')?.addEventListener('click', signOut); };
  const done = () => { toast('ตั้งวิธีเข้าแล้ว กำลังเปิดหลังบ้าน', { icon: 'check' }); setTimeout(() => location.reload(), 600); };
  const ways = () => {
    draw(pick());
    for (const [sel, add] of [['[data-key]', addPasskey], ['[data-app]', turnOnTwoFactor]]) {
      el.querySelector(sel)?.addEventListener('click', async (e) => { const b = e.currentTarget; b.disabled = true; if (await add()) done(); else b.disabled = false; });
    }
  };
  const ask = () => {
    if (!['email', 'totp', 'backup_code'].includes(method)) { draw(emailFirst()); return; }
    draw(codeForm());
    const form = el.querySelector('[data-code]'), input = form.elements.code, bad = el.querySelector('[data-bad]');
    input.addEventListener('input', () => { bad.hidden = true; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = form.querySelector('[type=submit]'); if (b.disabled) return; b.disabled = true;
      try { await api('/auth/staff-setup/code', { method: 'POST', body: { code: input.value } }); ways(); }
      catch (err) { b.disabled = false; if (err?.code === 'reauth_cancelled') return; bad.textContent = say(err); bad.hidden = false; M.shake(input); input.select(); }
    });
    input.focus();
  };
  api('/auth/staff-setup/status').then((r) => (r.open ? ways() : ask()), ask);
}

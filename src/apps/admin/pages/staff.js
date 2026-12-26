/* หลังบ้าน › ทีมงาน — who may open the back office, and as what (core.platform_staff; the API is server/admin/staff.js).
   A card per person; "รายละเอียดและประวัติ" opens them in a window over the page (a sheet on phones): role, note, and
   that person's history. Below the list, the team's latest changes. Everyone on the team sees it; only admins add,
   change and remove people, always with a reason (it goes into the change history), never themselves. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, when, day, problem, askReason, who } from '../lib.js';
import { BRAND, esc, icon } from '../../../ui.js';

const ROLES = {
  support: { tone: 'plain', desc: 'ดูแลร้าน การจอง รีวิว คำถาม และเนื้อหา' },
  admin: { tone: 'accent', desc: 'ทุกอย่าง รวมถึงระงับร้าน ตั้งค่ากลาง และจัดการทีมงาน' },
};
const say = (e) => ({
  no_account: `ไม่พบบัญชีที่ใช้อีเมลนี้ ให้คนนั้นเข้าสู่ระบบเว็บ ${BRAND} ด้วยอีเมลนี้ก่อน แล้วเพิ่มอีกครั้ง`,
  already_staff: 'บัญชีนี้อยู่ในทีมแล้ว', self: 'แก้สิทธิ์ของตัวเองไม่ได้ ให้ admin คนอื่นทำให้',
  last_admin: 'ต้องมี admin อย่างน้อย 1 คนเสมอ', changed: 'มีคนแก้คนนี้ไปก่อนแล้ว โหลดหน้าใหม่แล้วลองอีกครั้ง', unchanged: 'ไม่มีอะไรเปลี่ยน',
}[e?.code] || problem(e));

let data = { staff: [], history: [], me: null }, tab = 'on', reload = () => {};
const admin = () => who.role === 'admin';

const roleTag = (r) => C.tag(r, ROLES[r]?.tone || 'plain');
const person = (s) => `<span class="cn-staff__who"><i class="cn-staff__ava" aria-hidden="true">${esc([...(s.displayName || s.email || '?')][0])}</i>
  <span><b>${esc(s.displayName || '—')}${s.userId === data.me ? ' <small class="cn-muted">(คุณ)</small>' : ''}</b><small>${esc(s.email || s.phone || '')}</small></span></span>`;
const stats = (s) => `<div class="cn-adm__stats">
    ${s.archivedAt ? `<span>${icon('close')} เอาออกเมื่อ <b>${when(s.archivedAt)}</b></span>` : `<span>${icon('key')} ${s.passkeys ? `passkey ${s.passkeys} อัน` : 'ยังไม่มี passkey'}</span>
    <span>${icon('lock')} ยืนยัน 2 ขั้นตอน <b>${s.twoFactor ? 'เปิดอยู่' : 'ยังไม่เปิด'}</b></span>
    <span>${icon('clock')} เข้าสู่ระบบล่าสุด <b>${s.lastSignIn ? when(s.lastSignIn) : 'ยังไม่เคย'}</b></span>`}
    <span>${icon('plus')} เพิ่มเมื่อ ${day(s.createdAt)} · ${s.addedBy ? `โดย ${esc(s.addedBy)}` : 'ตอนตั้งระบบ'}</span>
    ${s.note ? `<span>${icon('edit')} ${esc(s.note)}</span>` : ''}</div>
  ${!s.archivedAt && !s.passkeys && !s.twoFactor ? `<small class="cn-staff__warn">ขึ้นระบบจริงแล้วเข้าหลังบ้านได้ด้วย passkey, Google (อีเมลเดียวกับบัญชีนี้) หรือรหัสทางอีเมลคู่กับแอป Authenticator: ถ้าไม่ใช้ Google ให้เข้าสู่ระบบเว็บ ${BRAND} ด้วยรหัสทางอีเมล แล้วเพิ่ม passkey หรือเปิดยืนยัน 2 ขั้นตอนที่หน้าความปลอดภัย</small>` : ''}`;

/* one line of the history, as people read it */
const line = (a) => {
  const by = esc(a.actor || 'ระบบ'), them = esc(a.target || 'ทีมงาน'), b = a.before || {}, n = a.after || {};
  if (a.action === 'staff.add') return `${by} เพิ่ม ${them} ${b.removed ? 'กลับเข้าทีม ' : ''}เป็น ${esc(n.role)}`;
  if (a.action === 'staff.remove') return `${by} เอา ${them} ออกจากทีม`;
  if (a.action === 'staff.passkey_add') return `${them} เพิ่ม passkey (ตอนนี้มี ${Number(n.passkeys) || 0} อัน)`;
  if (a.action === 'staff.passkey_remove') return `${them} ลบ passkey (เหลือ ${Number(n.passkeys) || 0} อัน)`;
  if (a.action === 'staff.two_factor_on') return `${them} เปิดยืนยัน 2 ขั้นตอน (แอป Authenticator)`;
  if (a.action === 'staff.two_factor_off') return `${them} ปิดยืนยัน 2 ขั้นตอน`;
  const role = b.role !== n.role ? `เปลี่ยน ${them} จาก ${esc(b.role)} เป็น ${esc(n.role)}` : '';
  const note = (b.note ?? null) !== (n.note ?? null) ? (role ? 'และแก้หมายเหตุ' : `แก้หมายเหตุของ ${them}`) : '';
  return `${by} ${[role, note].filter(Boolean).join(' ')}`;
};
const logHTML = (rows, empty) => (rows.length
  ? `<ul class="cn-staff__log">${rows.map((a) => `<li><span>${line(a)}</span><small>${when(a.createdAt)}${a.reason ? ` · ${esc(a.reason)}` : ''}</small></li>`).join('')}</ul>`
  : `<p class="cn-muted">${empty}</p>`);

const cardHTML = (s) => {
  const mine = s.userId === data.me, can = admin() && !mine;
  return `<li class="gk-card cn-adm__item ${s.archivedAt ? 'is-hidden' : ''}" data-id="${esc(s.userId)}">
  <div class="cn-adm__row">${person(s)}${s.archivedAt ? C.tag('เอาออกแล้ว', 'plain') : roleTag(s.role)}</div>
  ${stats(s)}
  <div class="cn-staff__acts">${C.btn('รายละเอียดและประวัติ', { size: 'sm', variant: 'ghost', icon: 'down', attrs: 'data-detail' })}
    <span>${s.archivedAt ? (admin() ? C.btn('เพิ่มกลับเข้าทีม', { size: 'sm', icon: 'plus', attrs: 'data-readd' }) : '')
      : can ? C.btn('เอาออกจากทีม', { size: 'sm', variant: 'danger', attrs: 'data-remove' }) : mine ? '<small class="cn-muted">แก้สิทธิ์ของตัวเองไม่ได้</small>' : ''}</span></div>
</li>`;
};

/* the person in a window: role and note (admins, not themselves), and their history */
const detail = (s, anchor) => {
  const can = admin() && s.userId !== data.me && !s.archivedAt;
  const mine = data.history.filter((a) => a.userId === s.userId);
  let roles = null;
  modal({
    anchor,
    title: `${s.displayName || s.email}${s.userId === data.me ? ' (คุณ)' : ''}`,
    sub: `${s.email || s.phone || ''} · ${s.archivedAt ? 'เอาออกแล้ว' : s.role}`,
    body: C.raw(`<div class="cn-staff__detail">${stats(s)}
      <div><h4>บทบาท</h4>${can ? '<div data-roles></div>' : `<p>${roleTag(s.role)} <small class="cn-muted">${ROLES[s.role]?.desc || ''}</small></p>`}</div>
      <div><h4>หมายเหตุ</h4>${can ? `<input class="gk-input" name="note" maxlength="200" value="${esc(s.note || '')}" placeholder="เช่น ดูแลร้านภาคใต้ รับเรื่องลูกค้ากะเช้า">` : `<p>${esc(s.note || '—')}</p>`}</div>
      ${can ? '<label class="gk-field"><span>เหตุผลที่เปลี่ยน (บันทึกในประวัติ · ถ้าเปลี่ยนบทบาท คนนี้ได้อีเมลพร้อมเหตุผลนี้)</span><textarea class="gk-input" name="why" rows="2" maxlength="300" placeholder="เช่น ย้ายไปดูแลการระงับร้าน"></textarea></label>' : ''}
      <div><h4>ประวัติสิทธิ์ของคนนี้</h4>${logHTML(mine, 'ยังไม่มีประวัติในหลังบ้าน (เพิ่มด้วย SQL ตอนตั้งระบบ)')}</div></div>`),
    foot: C.raw(can ? `${C.btn('เอาออกจากทีม', { variant: 'danger', attrs: 'data-remove' })}${C.btn('บันทึก', { variant: 'primary', icon: 'check', attrs: 'data-save' })}` : C.btn('ปิด', { attrs: 'data-close' })),
    onMount: (box, close) => {
      if (!can) return;
      roles = C.radioCards(box.querySelector('[data-roles]'), { label: 'บทบาท', hideLabel: true, layout: 'grid', min: 160, value: s.role,
        options: Object.entries(ROLES).map(([value, r]) => ({ value, title: value, desc: r.desc })) });
      const noteBox = box.querySelector('[name="note"]'), why = box.querySelector('[name="why"]');
      why.addEventListener('input', () => why.setCustomValidity(''));
      box.querySelector('[data-save]').addEventListener('click', async (e) => {
        const role = roles?.value || s.role, note = noteBox.value.trim();
        if (role === s.role && note === (s.note || '')) { toast(say({ code: 'unchanged' })); return; }
        if (why.value.trim().length < 5) { why.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); why.reportValidity(); return; }
        const btn = e.currentTarget; btn.disabled = true;   // kept: the event lets go of it once something is awaited (รล-16)
        try {
          await adm(`/staff/${s.userId}`, { method: 'PUT', body: { role, note, reason: why.value.trim(), rowVersion: s.rowVersion } });
          close(); toast('บันทึกแล้ว'); reload();
        } catch (err) { btn.disabled = false; toast(say(err), { warn: true }); }
      });
      box.querySelector('[data-remove]').addEventListener('click', () => { close(); remove(s); });
    },
  });
};

const remove = async (s) => {
  const why = await askReason({ title: `เอา ${s.displayName || s.email} ออกจากทีม`, ok: 'เอาออกจากทีม', danger: true, placeholder: 'เช่น ลาออก ย้ายไปทีมอื่น',
    label: 'เหตุผล (บันทึกในประวัติ และส่งให้คนนั้นทางอีเมล)',
    body: C.raw(`<p class="cn-muted">หลุดจากหลังบ้านทันที บัญชี ${BRAND} ของคนนี้ยังใช้ได้ตามปกติ และเพิ่มกลับเข้าทีมได้ภายหลัง</p>`) });
  if (!why) return;
  try { await adm(`/staff/${s.userId}`, { method: 'DELETE', body: { reason: why, rowVersion: s.rowVersion } }); toast('เอาออกจากทีมแล้ว'); reload(); }
  catch (err) { toast(say(err), { warn: true }); }
};

/* add someone (or bring a removed person back): an account that already exists, by its email */
const add = (anchor, back = null) => {
  let roles = null;
  modal({
    anchor,
    title: back ? `เพิ่ม ${back.displayName || back.email} กลับเข้าทีม` : 'เพิ่มทีมงาน',
    sub: `ต้องเป็นบัญชี ${BRAND} ที่มีอยู่แล้ว เข้าหลังบ้านได้ด้วย passkey, Google หรือรหัสทางอีเมลคู่กับแอป`,
    body: C.raw(`<form class="cn-staff__form" novalidate>
      ${C.field('อีเมลของบัญชี', `<input class="gk-input" name="email" type="email" maxlength="254" required value="${esc(back?.email || '')}" ${back ? 'readonly' : ''} placeholder="name@example.com">`, `อีเมลที่คนนั้นใช้เข้าสู่ระบบ ${BRAND}`)}
      <div><span class="cn-staff__lbl">บทบาท</span><div data-roles></div></div>
      ${C.field('หมายเหตุ (ไม่บังคับ)', `<input class="gk-input" name="note" maxlength="200" value="${esc(back?.note || '')}" placeholder="เช่น ฝ่ายดูแลลูกค้า กะเช้า">`)}
      <label class="gk-field"><span>เหตุผล (บันทึกในประวัติ และส่งให้คนนั้นทางอีเมล)</span><textarea class="gk-input" name="why" rows="2" maxlength="300" placeholder="เช่น พนักงานใหม่ ฝ่ายดูแลลูกค้า"></textarea></label>
    </form>`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn(back ? 'เพิ่มกลับเข้าทีม' : 'เพิ่มเข้าทีม', { variant: 'primary', icon: 'plus', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      roles = C.radioCards(box.querySelector('[data-roles]'), { label: 'บทบาท', hideLabel: true, layout: 'grid', min: 160, value: back?.role || 'support',
        options: Object.entries(ROLES).map(([value, r]) => ({ value, title: value, desc: r.desc })) });
      const f = box.querySelector('form'), email = f.elements.email, why = f.elements.why;
      [email, why].forEach((x) => x.addEventListener('input', () => x.setCustomValidity('')));
      f.addEventListener('submit', (e) => e.preventDefault());
      box.querySelector('[data-ok]').addEventListener('click', async (e) => {
        if (!email.checkValidity()) { email.setCustomValidity('ใส่อีเมลให้ถูกต้อง'); email.reportValidity(); return; }
        if (why.value.trim().length < 5) { why.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); why.reportValidity(); return; }
        const btn = e.currentTarget; btn.disabled = true;   // kept: the event lets go of it once something is awaited (รล-16)
        try {
          await adm('/staff', { method: 'POST', body: { email: email.value.trim(), role: roles?.value || 'support', note: f.elements.note.value.trim(), reason: why.value.trim() } });
          close(); toast(back ? 'เพิ่มกลับเข้าทีมแล้ว' : 'เพิ่มเข้าทีมแล้ว'); tab = 'on'; reload();
        } catch (err) { btn.disabled = false; toast(say(err), { warn: true }); }
      });
      (back ? why : email).focus();
    },
  });
};

const RULES = `<p class="cn-busy cn-busy--info">${icon('info')}<span>ทุกการเปลี่ยนต้องใส่เหตุผลและอยู่ในประวัติการแก้ไข · แก้สิทธิ์ของตัวเองไม่ได้ · ต้องมี admin อย่างน้อย 1 คนเสมอ · เอาออกแล้วหลุดจากหลังบ้านทันที แต่บัญชี ${BRAND} ยังใช้ได้</span></p>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ทีมงาน',
    sub: 'คนที่เข้าหลังบ้านได้ · admin: ทุกอย่าง รวมถึงระงับร้านและจัดการทีมงาน · support: ดูแลร้าน การจอง รีวิว และคำถาม',
    actions: admin() ? C.btn('เพิ่มทีมงาน', { variant: 'primary', icon: 'plus', attrs: 'data-add' }) : '' }),
  headMount: (el) => el.querySelector('[data-add]')?.addEventListener('click', (e) => add(e.currentTarget)),
  body: () => `${admin() ? '' : `<p class="cn-busy cn-busy--info">${icon('lock')}<span>ดูได้อย่างเดียว เฉพาะทีมงานระดับ admin เพิ่ม เปลี่ยน หรือเอาคนออกได้</span></p>`}
    <div data-tabs></div><ul class="cn-adm__list" data-list><li class="cn-loading">กำลังโหลด…</li></ul>
    <section class="gk-card cn-adm__item" data-log hidden></section>${RULES}`,
  mount(el) {
    const tabs = el.querySelector('[data-tabs]'), list = el.querySelector('[data-list]'), log = el.querySelector('[data-log]');
    const drawList = () => {
      const rows = data.staff.filter((s) => (tab === 'gone') === !!s.archivedAt);
      list.innerHTML = rows.map(cardHTML).join('') || `<li>${C.empty('people', 'ยังไม่มีใครในรายการนี้')}</li>`;
    };
    const draw = () => {
      const on = data.staff.filter((s) => !s.archivedAt).length, gone = data.staff.length - on;
      if (!gone) tab = 'on';
      tabs.innerHTML = gone ? C.seg('staff-tab', [['on', `ทำงานอยู่ ${on}`], ['gone', `เอาออกแล้ว ${gone}`]], tab, { size: 'sm' }) : '';
      C.bindSeg(tabs, (k, v) => { tab = v; drawList(); });
      drawList();
      log.hidden = !data.history.length;
      log.innerHTML = `<div class="cn-adm__row"><b>เปลี่ยนแปลงล่าสุดของทีม</b>${data.history.length > 5 ? C.btn(`ดูทั้งหมด ${data.history.length}`, { size: 'sm', variant: 'ghost', attrs: 'data-all' }) : ''}</div>
        ${logHTML(data.history.slice(0, 5), '')}`;
    };
    reload = async () => {
      try { data = await adm('/staff'); draw(); }
      catch (e) { list.innerHTML = `<li><p class="cn-busy">${icon('info')}<span>${esc(problem(e))}</span></p></li>`; }
    };
    list.addEventListener('click', (e) => {
      const b = e.target.closest('button'), li = b?.closest('[data-id]');
      const s = li && data.staff.find((x) => x.userId === li.dataset.id);
      if (!s) return;
      if (b.matches('[data-detail]')) detail(s, b);
      else if (b.matches('[data-remove]')) remove(s);
      else if (b.matches('[data-readd]')) add(b, s);
    });
    log.addEventListener('click', (e) => {
      const b = e.target.closest('[data-all]');
      if (b) modal({ anchor: b, title: 'ประวัติของทีมงานทั้งหมด', sub: `${data.history.length} รายการล่าสุด`, body: C.raw(logHTML(data.history, '')), foot: C.raw(C.btn('ปิด', { attrs: 'data-close' })) });
    });
    reload();
    return () => { reload = () => {}; };
  },
};

/* จัดการร้าน › พนักงาน (0030): who works for the shop, invitations by email, and roles.
   Left: the team and the invitations not answered yet. Right: inviting someone, and what each role can do.
   The owner invites managers and staff, changes roles and takes anyone off the team (but an owner); a manager invites
   and takes off staff only; staff see the list only. Every change happens in place (no page change), and the API checks
   the same rules again. Works on the API and in the demo (store.team / inviteMember / ...). */
import * as C from '@gecko-ui-kit/components';
import { confirm, toast } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { icon, esc, dDMY, segField } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { quiet } from '../../../remote.js';
import { errorText } from '../../../error-words.js';

const ROLE = { owner: T('เจ้าของ'), manager: T('ผู้จัดการ'), staff: T('พนักงาน') };
const SAY = {
  owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้านจัดการพนักงานได้'), owner_only_role: T('เฉพาะเจ้าของร้านแต่งตั้งหรือเปลี่ยนผู้จัดการได้'),
  forbidden: T('คุณไม่มีสิทธิ์ทำรายการนี้'), already_member: T('อีเมลนี้อยู่ในทีมของร้านแล้ว'), team_full: T('ทีมเต็มแล้ว (สูงสุด 30 คนรวมคำเชิญ)'),
  invite_just_sent: T('เพิ่งส่งคำเชิญไป รอสักครู่แล้วค่อยส่งอีกครั้ง'), not_yourself: T('เปลี่ยนบทบาทหรือเอาตัวเองออกไม่ได้'),
  unknown_member: T('ไม่พบพนักงานคนนี้ อาจถูกเอาออกไปแล้ว'), unknown_invite: T('คำเชิญนี้ถูกตอบรับหรือยกเลิกไปแล้ว'), invalid: T('อีเมลไม่ถูกต้อง'),
};
const failed = (err) => quiet(err) || toast(SAY[err?.code] || errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const daysLeft = (iso) => Math.max(0, Math.ceil((new Date(iso) - Date.now()) / 864e5));

/* may the signed-in role change this member (or invitation)? the owner: anyone but an owner; a manager: staff */
const mayManage = (mine, role) => (mine === 'owner' ? role !== 'owner' : mine === 'manager' && role === 'staff');

const memberRow = (m, mine) => {
  const edit = !m.me && mayManage(mine, m.role);
  const roleCtl = !m.me && mine === 'owner' && m.role !== 'owner'
    ? C.select([['manager', ROLE.manager], ['staff', ROLE.staff]], m.role, `data-role="${esc(m.id)}" aria-label="${esc(T('บทบาทของ {name}', { name: m.name }))}"`)
    : C.tag(ROLE[m.role], m.role === 'owner' ? 'accent' : 'plain');
  return `<li class="cn-team__row">
    ${C.av({ name: m.name || m.email }, 'sm')}
    <div class="cn-team__who"><b>${esc(m.name || m.email)}${m.me ? ` <small class="cn-muted">${T('(คุณ)')}</small>` : ''}</b>
      <small>${esc(m.email || '')}${m.since ? ` · ${T('ตั้งแต่ {d}', { d: dDMY(m.since) })}` : ''}</small></div>
    <div class="cn-team__acts">${roleCtl}${edit ? C.iconBtn('trash', T('เอา {name} ออกจากทีม', { name: m.name || m.email }), { size: 'sm', attrs: `data-remove="${esc(m.id)}"` }) : ''}</div>
  </li>`;
};

const inviteRow = (i, mine) => {
  const edit = mayManage(mine, i.role);
  return `<li class="cn-team__row is-pending">
    <span class="cn-team__mail" aria-hidden="true">${icon('mail')}</span>
    <div class="cn-team__who"><b>${esc(i.email)}</b>
      <small>${ROLE[i.role]} · ${i.expired ? `<span class="cn-warn-text">${T('หมดอายุแล้ว')}</span>` : T('หมดอายุใน {n} วัน', { n: daysLeft(i.expiresAt) })}</small></div>
    <div class="cn-team__acts">${edit ? `${C.btn(T('ส่งอีกครั้ง'), { size: 'sm', variant: 'ghost', attrs: `data-resend="${esc(i.id)}"` })}${C.btn(T('ยกเลิก'), { size: 'sm', variant: 'ghost', attrs: `data-revoke="${esc(i.id)}"` })}` : ''}</div>
  </li>`;
};

const rolesCard = () => C.card({ title: T('แต่ละบทบาททำอะไรได้'), body: `<dl class="cn-team__roles">
  <div><dt>${C.tag(ROLE.staff, 'plain')}</dt><dd>${T('การจอง รับ–คืนรถ ตรวจ PIN ตอบข้อความ รีวิว และคำถามของลูกค้า')}</dd></div>
  <div><dt>${C.tag(ROLE.manager, 'plain')}</dt><dd>${T('ทุกอย่างของพนักงาน และราคา ข้อมูลร้าน เงื่อนไขการยกเลิก โปรโมต เชิญหรือเอาพนักงานออก')}</dd></div>
  <div><dt>${C.tag(ROLE.owner, 'accent')}</dt><dd>${T('ทุกอย่าง และแต่งตั้งหรือเปลี่ยนผู้จัดการ')}</dd></div></dl>` });

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('พนักงาน'), sub: T('เชิญคนในร้านมาช่วยดูแลการจอง ข้อความ และรถ แต่ละคนเข้าสู่ระบบด้วยบัญชีของตัวเอง') }),
  body: () => `<div class="cn-team" data-team><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`,
  mount(el) {
    const box = el.querySelector('[data-team]');
    let gone = false, team = null, role = 'staff';

    const draw = () => {
      const mine = team.role, can = mine === 'owner' || mine === 'manager';
      const list = `<section class="gk-card cn-team__list" data-rise>
          ${C.chead(T('ทีมของร้าน · {n} คน', { n: team.members.length }))}
          <ul class="cn-team__rows">${team.members.map((m) => memberRow(m, mine)).join('')}</ul>
          ${team.invites.length ? `<h3 class="cn-team__sub">${T('รอตอบรับ · {n}', { n: team.invites.length })}</h3>
            <ul class="cn-team__rows">${team.invites.map((i) => inviteRow(i, mine)).join('')}</ul>` : ''}
        </section>`;
      const invite = can ? `<section class="gk-card cn-team__invite" data-rise>
          ${C.chead(T('เชิญพนักงาน'))}
          <form data-invite novalidate>
            ${C.field(T('อีเมล'), C.input({ type: 'email', placeholder: 'name@gmail.com', a: 'name="email" autocomplete="off" required' }), '<span data-err class="cn-err" aria-live="polite"></span>')}
            ${mine === 'owner' ? segField(T('บทบาท'), C.seg('role', [['staff', ROLE.staff], ['manager', ROLE.manager]], role, { size: 'sm' })) : `<p class="cn-small cn-muted">${T('ผู้จัดการเชิญได้เฉพาะพนักงาน')}</p>`}
            ${C.btn(T('ส่งคำเชิญ'), { variant: 'primary', block: true, icon: 'mail', type: 'submit' })}
          </form>
          <p class="cn-small cn-muted">${T('เราส่งอีเมลเชิญให้ ผู้รับเข้าสู่ระบบด้วยอีเมลนี้แล้วกด "รับคำเชิญ" ในเว็บสำหรับร้าน คำเชิญเปิด 7 วัน')}</p>
        </section>` : `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('เจ้าของหรือผู้จัดการร้านเป็นคนเชิญและจัดการพนักงาน')}</span></p>`;
      box.innerHTML = `<div class="cn-pgrid">${list}<div class="cn-team__side">${invite}${rolesCard()}</div></div>`;
      C.bindSeg(box, (name, value) => { if (name === 'role') role = value; });
    };

    const apply = async (work, ok) => {
      try { team = await work(); if (!gone) { draw(); if (ok) toast(ok, { icon: 'check' }); } return true; }
      catch (err) {
        failed(err);
        /* someone else changed the team meanwhile: show it as it is now */
        if (['unknown_member', 'unknown_invite', 'already_member'].includes(err?.code)) store.team().then((t) => { if (!gone) { team = t; draw(); } }).catch(() => {});
        return false;
      }
    };

    box.addEventListener('submit', async (e) => {
      if (!e.target.matches('[data-invite]')) return;
      e.preventDefault();
      const f = e.target, email = f.email.value.trim().toLowerCase(), err = f.querySelector('[data-err]');
      if (!EMAIL.test(email)) { err.textContent = T('ใส่อีเมลให้ถูกต้อง'); f.email.focus(); return; }
      const b = f.querySelector('[type=submit]'); b.disabled = true;
      const want = team.role === 'owner' ? role : 'staff';
      if (!(await apply(() => store.inviteMember({ email, role: want }), T('ส่งคำเชิญถึง {email} แล้ว', { email })))) b.disabled = false;
    });
    box.addEventListener('input', (e) => { if (e.target.name === 'email') { const err = box.querySelector('[data-err]'); if (err) err.textContent = ''; } });

    box.addEventListener('change', (e) => {
      const id = e.target.dataset?.role; if (!id) return;
      const m = team.members.find((x) => x.id === id), to = e.target.value;
      apply(() => store.setMemberRole(id, to), T('{name} เป็น{role}แล้ว', { name: m?.name || m?.email || '', role: ROLE[to] }))
        .then((ok) => { if (!ok) e.target.value = m.role; });
    });

    box.addEventListener('click', async (e) => {
      const rm = e.target.closest('[data-remove]'), rv = e.target.closest('[data-revoke]'), rs = e.target.closest('[data-resend]');
      if (rm) {
        const m = team.members.find((x) => x.id === rm.dataset.remove);
        if (!(await confirm({ title: T('เอา {name} ออกจากทีม?', { name: m.name || m.email }), body: T('เข้าเว็บสำหรับร้านไม่ได้อีก ประวัติงานที่ทำไว้ยังอยู่ เชิญกลับมาใหม่ได้ภายหลัง'),
          ok: T('เอาออก'), cancel: T('ไม่เอาออก'), danger: true, anchor: rm }))) return;
        apply(() => store.removeMember(m.id), T('เอา {name} ออกจากทีมแล้ว', { name: m.name || m.email }));
      } else if (rv) {
        const i = team.invites.find((x) => x.id === rv.dataset.revoke);
        if (!(await confirm({ title: T('ยกเลิกคำเชิญ {email}?', { email: i.email }), body: T('ลิงก์ในอีเมลเชิญจะใช้ไม่ได้ เชิญใหม่ได้ภายหลัง'), ok: T('ยกเลิกคำเชิญ'), cancel: T('ไม่ยกเลิก'), danger: true, anchor: rv }))) return;
        apply(() => store.revokeInvite(i.id), T('ยกเลิกคำเชิญแล้ว'));
      } else if (rs) {
        const i = team.invites.find((x) => x.id === rs.dataset.resend);
        rs.disabled = true;
        if (!(await apply(() => store.inviteMember({ email: i.email, role: i.role }), T('ส่งคำเชิญถึง {email} อีกครั้งแล้ว', { email: i.email })))) rs.disabled = false;
      }
    });

    store.team().then((t) => { if (!gone) { team = t; draw(); } })
      .catch(() => { if (!gone) box.innerHTML = `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    return () => { gone = true; };
  },
};

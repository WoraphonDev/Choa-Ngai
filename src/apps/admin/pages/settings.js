/* หลังบ้าน › ค่าตั้งค่ากลาง — the platform's settings (sys.settings, 0016_settings.sql): commission, insurance prices,
   how long a rental can be reviewed... Every team member sees them; admins change a value with a reason (it goes into
   the change history). The customer and shop API picks a change up within a minute (server/lib/settings.js). */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, askReason, when, problem, who } from '../lib.js';
import { esc, icon } from '../../../ui.js';
import { thb } from '../../../currency.js';
import { wouldText } from './badges.js';

/* in this order on the page; a text left empty means "not set": the sites show nothing for it (0061) */
const GROUPS = { company: 'บริษัทและติดต่อ', site: 'เว็บไซต์และข้อกำหนด', commission: 'ค่าคอมมิชชัน', pricing: 'ราคา', money: 'เงินเข้าและเงินออก', ads: 'โฆษณาของร้าน',
  booking: 'การจองและ PMS', new_shop: 'ค่าเริ่มต้นร้านใหม่', notify: 'อีเมลเตือน', review: 'รีวิว', backoffice: 'เกณฑ์หลังบ้าน', badge: 'ป้ายร้านแนะนำ', seo: 'การค้นหา (SEO)', legal: 'ข้อกฎหมาย' };

/* text settings that are one of a few: value → its name */
const ONE_OF = { 'badge.stage': { launch: 'ช่วงเปิดตัว', later: 'ภายหลัง' } };
/* the badge's criteria (0102): how many shops would fail is shown before the change is saved */
const badgeRule = (key) => /^badge\./.test(key) && !['badge.on', 'badge.new_shop_days'].includes(key);

/* money in and out (0123): two switches anyone on the team may turn off, and three limits that count a day later when raised. Together, whatever their group is */
const SWITCH = { 'money.collect_on': ['หยุดรับเงิน', 'ไม่สร้างหน้าจ่ายเงินใหม่ การจองใหม่จ่ายค่าจองไม่ได้จนกว่าจะเปิด การจองที่ยืนยันแล้วไม่เปลี่ยน'], 'money.send_on': ['หยุดเงินออก', 'การคืนทุกรายการหยุดรอ รวมที่อนุมัติแล้ว รายการที่ส่งไปแล้วหยุดไม่ได้'] };
const isMoney = (key) => key.startsWith('money.'), slow = (key) => ['money.refund_day_cap', 'money.refund_days', 'money.late_minutes'].includes(key);
const groupOf = (s) => (isMoney(s.key) ? 'money' : s.groupCode);

/* a value as people read it, and as the edit box takes it: percent as 12 (%), money in baht */
const shown = (s, v) => s.valueType === 'percent' ? `${+(v * 100).toFixed(2)}%`
  : s.valueType === 'money' ? thb(v / 100)
  : s.valueType === 'boolean' ? (v ? 'เปิด' : 'ปิด')
  : ONE_OF[s.key] ? esc(ONE_OF[s.key][v] || v)
  : s.valueType === 'text' && v === '' ? '<small class="cn-muted">ยังไม่ได้ตั้ง</small>'
  : `${typeof v === 'number' ? v.toLocaleString('th-TH') : esc(v)}${s.unitTh ? ` ${esc(s.unitTh)}` : ''}`;
const toBox = (s, v) => s.valueType === 'percent' ? +(v * 100).toFixed(4) : s.valueType === 'money' ? v / 100 : v;
const fromBox = (s, x) => s.valueType === 'percent' ? Math.round(Number(x) * 100) / 10000
  : s.valueType === 'money' ? Math.round(Number(x) * 100)
  : s.valueType === 'integer' ? Number(x) : s.valueType === 'number' ? Number(x) : x;
const unitOf = (s) => (s.valueType === 'percent' ? '%' : s.valueType === 'money' ? 'บาท' : s.unitTh || '');
const rangeOf = (s) => {
  if (s.minValue == null && s.maxValue == null) return '';
  const f = (v) => (s.valueType === 'percent' ? `${+(v * 100).toFixed(2)}%` : s.valueType === 'money' ? thb(v / 100) : v.toLocaleString('th-TH'));
  return `รับค่า ${s.minValue != null ? f(s.minValue) : '…'} ถึง ${s.maxValue != null ? f(s.maxValue) : '…'}`;
};

const FORMAT = { two_decimals: 'ใส่เปอร์เซ็นต์ ทศนิยมไม่เกิน 2 ตำแหน่ง', email: 'ใส่อีเมลให้ถูกรูปแบบ เช่น help@example.com', account_no: 'ใส่เลขบัญชี 10–15 หลัก มีขีดคั่นได้', phone: 'ใส่เบอร์โทรเป็นตัวเลข เช่น 02 123 4567', time: 'ใส่เวลาแบบ 08:00', date: 'ใส่วันที่แบบ 2026-12-31' };
const PAIR = { '<': 'ต้องก่อน', '>': 'ต้องหลัง', '<=': 'ต้องไม่มากกว่า', '>=': 'ต้องไม่น้อยกว่า' };
const say = (e) => (e?.code === 'invalid' && FORMAT[e.body?.issues?.[0]?.message]) || (e?.code === 'pair' && `${PAIR[e.body?.op] || 'ต้องสอดคล้องกับ'} "${e.body?.otherName}"`)
  || ({ changed: 'มีคนแก้ค่านี้ไปก่อนแล้ว โหลดหน้าใหม่แล้วลองอีกครั้ง', out_of_range: 'ค่าอยู่นอกช่วงที่รับ', unchanged: 'ค่าเดิม ไม่มีอะไรเปลี่ยน' }[e?.code] || problem(e));

const itemHTML = (s, admin) => `<li class="gk-card cn-adm__item" data-key="${esc(s.key)}">
  <div class="cn-adm__row"><span><b>${esc(s.nameTh)}</b><br><small class="cn-muted">${esc(s.descriptionTh || '')}</small></span>
    <span class="cn-set__val">${shown(s, s.value)}</span></div>
  ${s.next ? `<div class="cn-warnbox cn-set__next">${icon('clock')}<span>จะเปลี่ยนเป็น <b>${shown(s, s.next.value)}</b> ตั้งแต่ ${when(s.next.at)}${s.next.by ? ` · ตั้งโดย ${esc(s.next.by)}` : ''}</span>${admin ? C.btn('ยกเลิกค่าที่รอ', { size: 'sm', attrs: 'data-drop' }) : ''}</div>` : ''}
  <div class="cn-prev__acts"><small class="cn-muted">${[!isMoney(s.key) && `<code>${esc(s.key)}</code>`, JSON.stringify(s.value) !== JSON.stringify(s.defaultValue) && `ค่าเริ่มต้น ${shown(s, s.defaultValue)}`, s.updatedBy && `แก้ล่าสุดโดย ${esc(s.updatedBy)} ${when(s.updatedAt)}`].filter(Boolean).join(' · ')}</small>
    ${SWITCH[s.key] && s.value ? C.btn(SWITCH[s.key][0], { size: 'sm', variant: 'danger', attrs: 'data-stop' }) : ''}${admin && !(SWITCH[s.key] && s.value) ? C.btn(SWITCH[s.key] ? 'เปิดอีกครั้ง' : 'แก้ไข', { size: 'sm', icon: 'edit', attrs: 'data-edit' }) : ''}</div>
</li>`;

const edit = (s) => new Promise((resolve) => {
  let saved = null;
  const box = s.valueType === 'boolean' ? C.select([['true', 'เปิด'], ['false', 'ปิด']], String(s.value), 'name="v"')
    : ONE_OF[s.key] ? C.select(Object.entries(ONE_OF[s.key]), s.value, 'name="v"')
    : s.valueType === 'text' ? `<input class="gk-input" name="v" maxlength="500" value="${esc(s.value)}" placeholder="ว่าง = ยังไม่ได้ตั้ง (เว็บไม่แสดง)">`
    : `<span class="cn-set__box"><input class="gk-input" name="v" type="number" inputmode="decimal" required step="${['integer'].includes(s.valueType) ? 1 : 'any'}" value="${toBox(s, s.value)}">${unitOf(s) ? `<span>${esc(unitOf(s))}</span>` : ''}</span>`;
  modal({
    title: s.nameTh,
    body: C.raw(`<form class="cn-set__form" novalidate>
      <p class="cn-muted">${esc(s.descriptionTh || '')}</p>
      ${C.field('ค่าใหม่', box, [rangeOf(s), `ตอนนี้ ${shown(s, s.value)} · ค่าเริ่มต้น ${shown(s, s.defaultValue)}`].filter(Boolean).join(' · '))}
      <label class="gk-field"><span>เหตุผล (บันทึกในประวัติการแก้ไข)</span><textarea class="gk-input" name="why" rows="2" maxlength="300" placeholder="เช่น ปรับตามสัญญาใหม่กับร้าน ตามที่ประชุมเมื่อ…"></textarea></label>
      <p class="cn-busy cn-busy--info">${icon('info')}<span>${slow(s.key) ? 'เพิ่มค่านี้มีผลหลัง 24 ชั่วโมง ระหว่างนั้น admin คนไหนก็ยกเลิกได้ · ลดมีผลทันที · admin ทุกคนได้อีเมล' : isMoney(s.key) ? 'มีผลทันที · admin ทุกคนได้อีเมล' : 'มีผลกับเว็บลูกค้าและเว็บร้านภายใน 1 นาที'}</span></p>
      <div data-would hidden></div>
    </form>`),
    foot: C.raw(`${C.btn('คืนค่าเริ่มต้น', { variant: 'ghost', attrs: 'data-reset' })}${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('บันทึก', { variant: 'primary', attrs: 'data-ok' })}`),
    onMount: (el, close) => {
      const v = el.querySelector('[name="v"]'), why = el.querySelector('[name="why"]');
      el.querySelector('[data-reset]').addEventListener('click', () => { v.value = s.valueType === 'boolean' || s.valueType === 'text' ? String(s.defaultValue) : toBox(s, s.defaultValue); v.focus(); });
      el.querySelector('[data-ok]').addEventListener('click', async (e) => {
        const btn = e.currentTarget, raw = v.value.trim();
        if (!['text', 'boolean'].includes(s.valueType) && (raw === '' || !Number.isFinite(Number(raw)))) { v.setCustomValidity('ใส่ตัวเลข'); v.reportValidity(); return; }
        const num = ['text', 'boolean'].includes(s.valueType) ? null : fromBox(s, raw);   // the server refuses these too: said beside the box, before it is sent
        if (s.valueType === 'integer' && !Number.isInteger(num)) { v.setCustomValidity('ใส่เลขจำนวนเต็ม'); v.reportValidity(); return; }
        if (num != null && ((s.minValue != null && num < s.minValue) || (s.maxValue != null && num > s.maxValue))) { v.setCustomValidity(rangeOf(s)); v.reportValidity(); return; }
        if (why.value.trim().length < 5) { why.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); why.reportValidity(); return; }
        const value = s.valueType === 'boolean' ? raw === 'true' : fromBox(s, raw);
        btn.disabled = true;
        const would = el.querySelector('[data-would]'), asked = JSON.stringify(value);
        if (badgeRule(s.key) && would.dataset.for !== asked) {   // first press: what it would do; the second saves it
          try {
            const { shops } = await adm('/badges/preview', { method: 'POST', body: { changes: { [s.key]: value } } });
            would.innerHTML = wouldText(shops); would.dataset.for = asked; would.hidden = false;
            btn.querySelector('span').textContent = 'ยืนยันบันทึก';
          } catch (err) { toast(say(err), { warn: true }); }
          btn.disabled = false; return;
        }
        try {
          saved = (await adm(`/settings/${s.key}`, { method: 'PUT', body: { value, reason: why.value.trim(), rowVersion: s.rowVersion } })).setting;
          close();
        } catch (err) { btn.disabled = false; toast(say(err), { warn: true }); }
      });
      [v, why].forEach((x) => x.addEventListener('input', () => x.setCustomValidity('')));
      v.focus();
    },
    onClose: () => resolve(saved),
  });
});

export default {
  head: () => ({ eyebrow: 'ข้อมูลกลาง', title: 'ค่าตั้งค่ากลาง', sub: 'ค่าที่ใช้ทั้งระบบ แก้แล้วมีผลภายใน 1 นาทีโดยไม่ต้อง deploy · ทุกการแก้ต้องมีเหตุผลและอยู่ในประวัติการแก้ไข' }),
  body: () => `${who.role === 'admin' ? '' : `<p class="cn-busy cn-busy--info">${icon('lock')}<span>ดูได้อย่างเดียว เฉพาะทีมงานระดับ admin แก้ค่าได้ · ยกเว้นปุ่มหยุดรับเงินและหยุดเงินออก กดได้ทุกคน</span></p>`}
    <div data-groups><p class="cn-loading">กำลังโหลด…</p></div>`,
  async mount(el) {
    const wrap = el.querySelector('[data-groups]'), admin = who.role === 'admin';
    let rows = [];
    const draw = () => {
      const groups = [...new Set(rows.map(groupOf))].sort((a, b) => (Object.keys(GROUPS).indexOf(a) + 1 || 99) - (Object.keys(GROUPS).indexOf(b) + 1 || 99));
      wrap.innerHTML = groups.map((g) => `<section class="cn-set__group"><h2 class="cn-h3">${esc(GROUPS[g] || g)}</h2>
        <ul class="cn-adm__list">${rows.filter((s) => groupOf(s) === g).map((s) => itemHTML(s, admin)).join('')}</ul></section>`).join('')
        || C.empty('info', 'ยังไม่มีค่าตั้งค่า', 'รัน migration 0016_settings ก่อน');
    };
    const load = async () => { rows = (await adm('/settings')).settings; draw(); };
    try { await load(); } catch (e) { wrap.innerHTML = C.empty('info', 'โหลดไม่ได้', problem(e)); return; }
    wrap.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-edit], [data-stop], [data-drop]'); if (!b || b.disabled) return;
      const s = rows.find((x) => x.key === b.closest('[data-key]').dataset.key);
      if (!b.matches('[data-edit]')) {
        const stop = b.matches('[data-stop]'), reason = await askReason(stop ? { title: SWITCH[s.key][0], body: SWITCH[s.key][1], ok: SWITCH[s.key][0], danger: true, placeholder: 'เช่น พบรายการผิดปกติ รอตรวจ' }
          : { title: 'ยกเลิกค่าที่รอ', body: C.raw(`<p>${esc(s.nameTh)} ยังเป็น <b>${shown(s, s.value)}</b> ต่อไป ค่า ${shown(s, s.next.value)} ที่รออยู่จะไม่มีผล</p>`), ok: 'ยกเลิกค่าที่รอ', placeholder: 'เช่น ยังไม่ได้ตกลงกันในทีม' }); if (!reason) return;
        b.disabled = true;
        try { if (stop) await adm(`/settings/${s.key}`, { method: 'PUT', body: { value: false, reason, rowVersion: s.rowVersion } }); else await adm(`/settings/${s.key}/drop-next`, { method: 'POST', body: { reason } }); toast(stop ? 'หยุดแล้ว' : 'ยกเลิกค่าที่รอแล้ว', { icon: 'check' }); }
        catch (err) { toast(say(err), { warn: true }); }
        b.disabled = false; await load(); return;
      }
      if (await edit(s)) { toast('บันทึกแล้ว', { icon: 'check' }); await load(); }
    });
  },
};

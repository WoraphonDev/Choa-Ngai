/* หลังบ้าน › ก่อนเปิดใช้จริง (docs/SYSTEM-CHECK.md "ก่อนเปิดใช้จริง", แบบ B in output/design/go-live/): what is still
   missing before the site opens to everyone. Every item is read from the data (GET /go-live, server/admin/go-live.js),
   nothing is ticked by hand: fix the thing and the item turns green. A row opens a drawer right there (never another
   page); the company's details and the lawyer's check are edited in it (PUT /settings, one reason for all, admins only).
   Grouped: ต้องทำก่อนเปิด (counted, the number on the menu) · ควรทำ · รอเฟสถัดไป (not counted). */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast } from '@gecko-ui-kit/overlays';
import { adm, problem, who, note } from '../lib.js';
import { BRAND, esc, icon, dDMY, LOCALE } from '../../../ui.js';
import { linkTo } from '../../shell.js';
import { choiceName } from '../../../data/choices.js';

const n = (x) => Number(x || 0).toLocaleString('th-TH');
/* CE years like the rest of the site (LOCALE th-TH-u-ca-gregory, docs/SYSTEM-CHECK.md ข้อ 7) */
const day = (d) => dDMY(d);
const when = (d) => `${dDMY(d)} ${new Date(d).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}`;
const filled = (d) => d.company.filter((s) => String(s.value ?? '').trim() !== '').length;
const cityGaps = (d) => d.guides.cities.filter((c) => !c.published);

/* each item: its group, its tone (bad / warn = not yet, good = done, later = a later phase) and the words on its row */
const ITEMS = [
  { id: 'company', need: true, icon: 'store', title: 'ข้อมูลบริษัท',
    state: (d) => {
      const f = filled(d), all = d.company.length;
      return { tone: f === all ? 'good' : 'bad', tag: f === all ? 'ครบแล้ว' : 'ยังไม่ครบ',
        sub: `กรอกแล้ว ${f} จาก ${all} ช่อง · ใช้ในหน้านโยบาย ข้อกำหนด และท้ายอีเมลถึงลูกค้า` };
    } },
  { id: 'legal', need: true, icon: 'book', title: 'ทนายตรวจนโยบายและข้อกำหนด',
    state: (d) => {
      const ok = d.legal.reviewed?.value === true, on = d.legal.updatedOn?.value;
      return { tone: ok ? 'good' : 'bad', tag: ok ? 'ตรวจแล้ว' : 'ยังไม่ตรวจ',
        sub: `${ok ? 'ตรวจแล้ว ป้าย "ร่าง" ไม่แสดง' : 'ยังไม่ได้ตรวจ · ทั้งสองหน้ายังขึ้นป้าย "ร่าง"'}${on ? ` · แก้ล่าสุด ${day(on)}` : ''}` };
    } },
  { id: 'mail', need: true, icon: 'mail', title: 'อีเมลถึงลูกค้าและร้าน',
    state: ({ mail: m }) => {
      const trouble = m.failed + m.stuck, never = !m.lastSentAt;
      const sub = never && !m.sent && !trouble ? 'ยังไม่เคยส่งอีเมลสำเร็จ ตรวจว่าตั้งค่าผู้ส่งอีเมลแล้ว'
        : `${m.days} วันล่าสุด ส่งแล้ว ${n(m.sent)} · ส่งไม่สำเร็จ ${n(m.failed)} · ค้างรอส่ง ${n(m.stuck)}`;
      if (trouble) return { tone: m.sent ? 'warn' : 'bad', tag: 'มีที่ส่งไม่ได้', sub };
      if (never) return { tone: 'warn', tag: 'ยังไม่เคยส่ง', sub };
      return { tone: 'good', tag: 'ส่งได้ปกติ', sub: m.sent ? sub : `ส่งสำเร็จล่าสุด ${when(m.lastSentAt)}` };
    } },
  { id: 'accounts', need: true, icon: 'people', title: 'บัญชีทดลอง',
    state: ({ accounts: a }) => (a.count
      ? { tone: 'warn', tag: `${n(a.count)} บัญชี`, sub: `ยังมี ${n(a.count)} บัญชีที่ใช้อีเมลทดลอง (example.com) ควรปิดก่อนเปิดให้คนทั่วไป` }
      : { tone: 'good', tag: 'ไม่มีแล้ว', sub: 'ไม่มีบัญชีที่ใช้อีเมลทดลอง' }) },
  { id: 'shopText', need: true, icon: 'alert', title: 'ข้อความร้านที่มีช่องทางติดต่อ',
    state: ({ shopText: s }) => (s.shops ? { tone: 'bad', tag: `${n(s.shops)} ร้าน`, sub: `ยังมี ${n(s.shops)} ร้านที่ชื่อหรือข้อความมีเบอร์ LINE อีเมล หรือลิงก์ ให้ร้านแก้ก่อนเปิด` }
      : { tone: 'good', tag: 'ไม่มีค้าง', sub: 'ไม่มีร้านที่ต้องแก้ชื่อหรือข้อความ' }) },
  { id: 'faq', icon: 'help', title: 'คำถามที่พบบ่อย',
    state: ({ faq: f }) => (!f.published ? { tone: 'warn', tag: 'ยังไม่มี', sub: 'ยังไม่มีคำถามที่เผยแพร่ หน้าช่วยเหลือจะว่าง' }
      : f.missingLang ? { tone: 'warn', tag: `ขาดคำแปล ${n(f.missingLang)}`, sub: `เผยแพร่ ${n(f.published)} คำถาม · ${n(f.missingLang)} คำถามยังไม่มีภาษาอังกฤษหรือจีน` }
      : { tone: 'good', tag: 'เรียบร้อย', sub: `เผยแพร่ ${n(f.published)} คำถาม ครบ 3 ภาษา` }) },
  { id: 'guides', icon: 'pin', title: 'คู่มือจุดหมาย',
    state: (d) => {
      const gaps = cityGaps(d).length, all = d.guides.cities.length;
      return gaps ? { tone: 'warn', tag: `ขาด ${n(gaps)} จุดหมาย`, sub: `${n(gaps)} จาก ${n(all)} จุดหมายยังไม่มีเนื้อหาที่เผยแพร่ หน้าจุดหมายแสดงเฉพาะตัวเลขและร้าน` }
        : { tone: 'good', tag: 'ครบทุกจุดหมาย', sub: `ทั้ง ${n(all)} จุดหมายมีเนื้อหาที่เผยแพร่แล้ว` };
    } },
  { id: 'trips', icon: 'image', title: 'รูปทริปและกิจกรรม',
    state: ({ trips: t }) => (t.withoutPhotos
      ? { tone: 'warn', tag: `${n(t.withoutPhotos)} ทริป`, sub: `${n(t.withoutPhotos)} จาก ${n(t.published)} ทริปยังไม่มีรูปจากร้าน แสดงภาพประกอบตามประเภทแทน` }
      : { tone: 'good', tag: 'มีรูปครบ', sub: t.published ? `ทั้ง ${n(t.published)} ทริปมีรูปจากร้าน` : 'ยังไม่มีทริปที่เผยแพร่' }) },
  { id: 'pay', later: true, icon: 'wallet', title: 'รับเงินออนไลน์',
    state: () => ({ tone: 'later', tag: 'เฟสถัดไป', sub: 'รองานการเงิน (docs/FINANCE-PLAN.md) · ตอนนี้ลูกค้าจ่ายที่ร้าน' }) },
  { id: 'sms', later: true, icon: 'phone', title: 'รหัสเข้าสู่ระบบทาง SMS',
    state: () => ({ tone: 'later', tag: 'เฟสถัดไป', sub: 'ยังไม่ได้เลือกผู้ให้บริการ · ตอนนี้เข้าด้วยอีเมล Google LINE หรือ passkey' }) },
];
const TAG = { bad: 'bad', warn: 'warn', good: 'good', later: 'plain' };

/** how many of the items needed before opening are not done yet: the number on the menu */
export const leftOf = (d) => ITEMS.filter((i) => i.need && i.state(d).tone !== 'good').length;
export const goLive = { left: 0 };
export const countGoLive = (app) => adm('/go-live').then((d) => { goLive.left = leftOf(d); app?.refreshCounts?.(); }).catch(() => {});

const rowHTML = (i, d) => {
  const s = i.state(d);
  return `<li><button type="button" class="cn-gl__row ${i.later ? 'is-later' : ''}" data-item="${i.id}">
    <span class="cn-gl__ico cn-gl__ico--${s.tone}">${icon(s.tone === 'good' ? 'check' : i.icon)}</span>
    <span class="cn-gl__txt"><b>${i.title}</b><small>${esc(s.sub)}</small></span>
    <span class="cn-gl__end">${C.tag(s.tag, TAG[s.tone], s.tone !== 'later')}${icon('chevR')}</span></button></li>`;
};
const group = (label, items, d) => (items.length ? `<p class="cn-gl__grp">${label}</p><ul class="cn-gl__list">${items.map((i) => rowHTML(i, d)).join('')}</ul>` : '');

const pageHTML = (d) => {
  const need = ITEMS.filter((i) => i.need), done = need.filter((i) => i.state(d).tone === 'good').length, left = need.length - done;
  return `<section class="gk-card cn-gl">
    <div class="cn-gl__sum">${C.ring(done / need.length, 56, 6, `${done}/${need.length}`)}
      <div><b>${left ? `พร้อม ${done} จาก ${need.length} ข้อที่ต้องทำ` : 'ข้อที่ต้องทำครบแล้ว'}</b>
      <small>${left ? `อีก ${left} ข้อก่อนเปิดให้ลูกค้าและร้านใช้จริง` : 'พร้อมเปิดใช้จริง ข้อที่ควรทำยังทำต่อได้'}</small></div></div>
    ${group('ต้องทำก่อนเปิด', need, d)}
    ${group('ควรทำ', ITEMS.filter((i) => !i.need && !i.later), d)}
    ${group('รอเฟสถัดไป · ไม่นับ', ITEMS.filter((i) => i.later), d)}
  </section>`;
};

/* ---------- what each drawer holds ---------- */
const readOnly = () => (who.role === 'admin' ? '' : note('ดูได้อย่างเดียว เฉพาะทีมงานระดับ admin แก้ได้', 'info'));
const reasonBox = (ph) => C.field('เหตุผลที่แก้', `<input class="gk-input" name="why" maxlength="300" placeholder="${ph}">`, 'บันทึกในประวัติการแก้ไข');
const where = (text) => `<p class="cn-gl__where">${icon('info')}<span>${text}</span></p>`;
const link = (href, label, out = false) => `<a class="gk-btn gk-btn--sm" href="${href}"${out ? ' target="_blank" rel="noopener"' : ''}>${label} ${icon(out ? 'external' : 'arrowR')}</a>`;
const stat = (label, value, tone = '') => `<div class="cn-gl__stat ${tone ? `is-${tone}` : ''}"><small>${label}</small><b>${value}</b></div>`;

const COMPANY = {
  'company.name': { ph: `บริษัท ${BRAND} จำกัด` },
  'company.reg_no': { ph: '13 หลัก', inputmode: 'numeric' },
  'company.phone': { ph: '02 xxx xxxx', type: 'tel', check: [/^[+\d][\d\s-]{5,19}$/, 'ใส่เบอร์โทร ตัวเลข เว้นวรรค หรือขีด'] },
  'company.address': { ph: 'เลขที่ ถนน แขวง เขต จังหวัด รหัสไปรษณีย์', area: true },
  'company.email': { ph: 'hello@…', type: 'email', check: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'ใส่อีเมลให้ถูกรูปแบบ'] },
  'company.dpo_email': { ph: 'dpo@…', type: 'email', check: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'ใส่อีเมลให้ถูกรูปแบบ'] },
};
const fieldOf = (s, admin) => {
  const f = COMPANY[s.key] || {}, dis = admin ? '' : ' disabled';
  const box = f.area ? `<textarea class="gk-input" name="${s.key}" rows="2" maxlength="500" placeholder="${f.ph}"${dis}>${esc(s.value)}</textarea>`
    : `<input class="gk-input" name="${s.key}" maxlength="500" value="${esc(s.value)}" placeholder="${f.ph || ''}"${f.type ? ` type="${f.type}"` : ''}${f.inputmode ? ` inputmode="${f.inputmode}"` : ''}${dis}>`;
  return C.field(esc(s.nameTh), box);
};

const BODY = {
  company: (d) => {
    const admin = who.role === 'admin', by = Object.fromEntries(d.company.map((s) => [s.key, s]));
    const f = (k) => (by[k] ? fieldOf(by[k], admin) : '');
    return `${readOnly()}<form class="cn-gl__form" novalidate>
      ${f('company.name')}<div class="cn-gl__two">${f('company.reg_no')}${f('company.phone')}</div>${f('company.address')}
      <div class="cn-gl__two">${f('company.email')}${f('company.dpo_email')}</div>
      ${admin ? reasonBox('เช่น ใส่ข้อมูลบริษัทก่อนเปิดใช้จริง') : ''}
      ${where('ค่าเดียวกับหลังบ้าน › ค่าตั้งค่ากลาง › บริษัทและติดต่อ มีผลกับเว็บลูกค้าภายใน 1 นาที')}</form>`;
  },
  legal: (d) => {
    const admin = who.role === 'admin', r = d.legal.reviewed, u = d.legal.updatedOn, dis = admin ? '' : ' disabled';
    return `${readOnly()}<form class="cn-gl__form" novalidate>
      <p class="cn-muted">เมื่อทนายตรวจทั้งสองหน้าแล้ว เปิดสวิตช์นี้ ป้ายเหลือง "ร่าง" จะหายจากหน้านโยบายและข้อกำหนด</p>
      <div class="cn-gl__links">${link(linkTo('customer', 'legal/privacy'), 'อ่านนโยบายความเป็นส่วนตัว', true)}${link(linkTo('customer', 'legal/terms'), 'อ่านข้อกำหนดการใช้งาน', true)}</div>
      ${r ? `<label class="cn-gl__switch">${C.sw(r.value === true, esc(r.nameTh), `data-sw name="legal.reviewed"${dis}`)}<span>${esc(r.nameTh)}</span></label>` : ''}
      ${u ? C.field(esc(u.nameTh), `<input class="gk-input" type="date" name="legal.updated_on" value="${esc(u.value)}"${dis}>`, 'แสดงเป็น "ปรับปรุงล่าสุด" บนทั้งสองหน้า') : ''}
      ${admin ? reasonBox('เช่น ทนายตรวจเสร็จตามหนังสือลงวันที่…') : ''}
      ${where('ค่าเดียวกับหลังบ้าน › ค่าตั้งค่ากลาง › นโยบายและข้อกำหนด')}</form>`;
  },
  mail: ({ mail: m }) => `<div class="cn-gl__stats">${stat('ส่งแล้ว', n(m.sent), m.sent ? 'good' : '')}${stat('ส่งไม่สำเร็จ', n(m.failed), m.failed ? 'bad' : '')}
      ${stat(`ค้างเกิน ${m.stuckMinutes} นาที`, n(m.stuck), m.stuck ? 'warn' : '')}${stat('กำลังส่ง', n(m.queued))}</div>
    <p class="cn-muted">นับเฉพาะ ${m.days} วันล่าสุด · ส่งสำเร็จล่าสุด ${m.lastSentAt ? when(m.lastSentAt) : 'ยังไม่เคย'}</p>
    ${m.errors.length ? `<h3 class="cn-gl__h">สาเหตุที่ส่งไม่ได้บ่อยที่สุด</h3><ul class="cn-gl__errs">${m.errors.map((e) => `<li><code>${esc(e.error)}</code><b>${n(e.n)}</b></li>`).join('')}</ul>` : ''}
    ${where('ผู้ส่งอีเมลตั้งในไฟล์ตั้งค่าของเซิร์ฟเวอร์ (RESEND_API_KEY และ MAIL_FROM) หลังบ้านมองไม่เห็นค่านี้ จึงดูจากผลการส่งจริงแทน ระบบลองส่งใหม่เองสูงสุด 8 ครั้ง')}`,
  accounts: ({ accounts: a }) => (a.count ? `<p class="cn-muted">บัญชีเหล่านี้ใช้อีเมลที่ไม่มีคนจริง มาจากข้อมูลตัวอย่างหรือการทดสอบ ปิดก่อนเปิดให้คนทั่วไปเข้าใช้</p>
    <ul class="cn-gl__people">${a.rows.map((u) => `<li><b>${esc(u.displayName)}</b><small>${esc(u.email)} · สร้าง ${day(u.createdAt)}</small></li>`).join('')}</ul>
    ${a.count > a.rows.length ? `<p class="cn-muted">แสดง ${n(a.rows.length)} จาก ${n(a.count)} บัญชี</p>` : ''}
    <div class="cn-gl__links">${link('#/customers', 'เปิดหน้าลูกค้า')}${link('#/staff', 'เปิดหน้าทีมงาน')}</div>`
    : C.empty('check', 'ไม่มีบัญชีทดลองแล้ว', 'ไม่พบบัญชีที่ใช้อีเมล example.com หรือ .test')),
  shopText: ({ shopText: s }) => (s.shops ? `<p class="cn-muted">ลูกค้าไม่เห็นช่องทางติดต่อเหล่านี้ เว็บซ่อนให้แล้ว แต่ชื่อหรือข้อความของร้านจะอ่านไม่ครบ แจ้งเจ้าของร้านให้แก้ แล้วข้อนี้จะเป็นสีเขียวเอง</p>
    <div class="cn-gl__stats">${stat('ร้านที่ต้องแก้', n(s.shops), 'bad')}</div>
    <div class="cn-gl__links">${link('#/shop-text', 'เปิดรายชื่อร้านที่ต้องแก้')}</div>` : C.empty('check', 'ไม่มีร้านที่ต้องแก้แล้ว')),
  faq: ({ faq: f }) => `<div class="cn-gl__stats">${stat('เผยแพร่', n(f.published), f.published ? 'good' : '')}${stat('ขาดคำแปล', n(f.missingLang), f.missingLang ? 'warn' : '')}${stat('ยังไม่เผยแพร่', n(f.drafts))}</div>
    <p class="cn-muted">คำถามที่เผยแพร่ควรมีครบ ไทย อังกฤษ และจีน เพราะหน้าช่วยเหลือแสดงตามภาษาที่ลูกค้าเลือก</p>
    <div class="cn-gl__links">${link('#/faqs', 'เปิดหน้าคำถามที่พบบ่อย')}</div>`,
  guides: (d) => `<p class="cn-muted">เนื้อหาที่ทีมงานเขียนให้แต่ละจุดหมาย (หัวข้อ ไทย อังกฤษ จีน) แสดงใต้รายชื่อร้านในหน้าจุดหมาย</p>
    <ul class="cn-gl__people">${d.guides.cities.map((c) => `<li class="cn-gl__city"><b>${esc(c.nameTh)}</b>${c.published ? C.tag(`${n(c.published)} หัวข้อ`, 'good', true) : C.tag('ยังไม่มี', 'warn', true)}</li>`).join('')}</ul>
    <div class="cn-gl__links">${link('#/area-guides', 'เปิดหน้าคู่มือจุดหมาย')}</div>`,
  trips: ({ trips: t }) => (t.withoutPhotos ? `<p class="cn-muted">ทริปเหล่านี้แสดงภาพประกอบตามประเภทไปก่อน รูปจริงจากร้านช่วยให้ลูกค้าตัดสินใจง่ายขึ้น ร้านอัปโหลดได้ในเว็บร้าน › ทริปและกิจกรรม</p>
    <ul class="cn-gl__people">${t.rows.map((x) => `<li><b>${esc(x.titleTh)}</b><small>${esc(x.shop)} · ${esc(choiceName('tour_category', x.category))}</small></li>`).join('')}</ul>
    <div class="cn-gl__links">${link('#/tours', 'เปิดหน้าทริปและกิจกรรม')}</div>`
    : C.empty('check', 'ทุกทริปมีรูปจากร้านแล้ว')),
  pay: () => `<p>ตอนนี้ลูกค้าจองแล้วจ่ายที่ร้านตอนรับรถ การรับเงินออนไลน์ (QR พร้อมเพย์ก่อน) และการโอนเงินให้ร้านรองานการเงิน ตามแผนใน docs/FINANCE-PLAN.md</p>
    ${where('ข้อนี้ไม่นับในตัวเลข "ต้องทำก่อนเปิด" เปิดใช้จริงได้โดยยังไม่มีการรับเงินออนไลน์')}`,
  sms: () => `<p>ลูกค้าและร้านเข้าสู่ระบบด้วยรหัสทางอีเมล Google LINE หรือ passkey ได้แล้ว รหัสทาง SMS รอเลือกผู้ให้บริการในเฟสถัดไป</p>
    ${where('ข้อนี้ไม่นับในตัวเลข "ต้องทำก่อนเปิด"')}`,
};
const EDITS = { company: true, legal: true };
const SUB = { company: 'แสดงในหน้านโยบายความเป็นส่วนตัว ข้อกำหนดการใช้งาน และท้ายอีเมลถึงลูกค้า', legal: 'ป้าย "ร่าง" บนสองหน้านี้หายเมื่อทนายตรวจแล้ว',
  mail: 'รหัสเข้าสู่ระบบ การจอง การยกเลิก และข่าวถึงร้าน ส่งทางอีเมลทั้งหมด', accounts: 'บัญชีที่ใช้อีเมลทดลอง', shopText: 'ชื่อและข้อความจากก่อนมีตัวตรวจ ต้องไม่มีร้านค้างก่อนเปิด', faq: 'หน้าช่วยเหลือของเว็บลูกค้า',
  guides: 'เนื้อหาในหน้าจุดหมายแต่ละเมือง', trips: 'ทริปที่เผยแพร่แล้วแต่ยังไม่มีรูปจากร้าน', pay: 'รอเฟสถัดไป', sms: 'รอเฟสถัดไป' };

/* the changes a drawer's form makes, as PUT /settings wants them (only the values that differ) */
const changesOf = (box, d) => {
  const rows = [...d.company, d.legal.reviewed, d.legal.updatedOn].filter(Boolean), out = [];
  for (const s of rows) {
    const el = box.querySelector(`[name="${s.key}"]`); if (!el) continue;
    const value = s.valueType === 'boolean' ? el.getAttribute('aria-checked') === 'true' || el.classList.contains('is-on') : el.value.trim();
    if (JSON.stringify(value) !== JSON.stringify(s.value)) out.push({ key: s.key, value, rowVersion: s.rowVersion, el });
  }
  return out;
};

const openItem = (item, d, reload) => {
  const admin = who.role === 'admin', edits = EDITS[item.id] && admin;
  drawer({
    title: item.title,
    sub: SUB[item.id],
    body: C.raw(`<div class="cn-gl__drawer">${BODY[item.id](d)}</div>`),
    foot: edits ? C.raw(`${C.btn('ยกเลิก', { variant: 'ghost', attrs: 'data-close' })}${C.btn('บันทึก', { variant: 'primary', icon: 'check', attrs: 'data-ok' })}`) : undefined,
    onMount: (box, close) => {
      C.bindSwitches(box);
      box.querySelector('[data-close]')?.addEventListener('click', () => close());
      box.querySelectorAll('.gk-input').forEach((x) => x.addEventListener('input', () => x.setCustomValidity('')));
      box.querySelector('[data-ok]')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget, why = box.querySelector('[name="why"]'), changes = changesOf(box, d);
        for (const ch of changes) {
          const rule = COMPANY[ch.key]?.check;
          if (rule && ch.value !== '' && !rule[0].test(ch.value)) { ch.el.setCustomValidity(rule[1]); ch.el.reportValidity(); return; }
        }
        if (!changes.length) { toast('ยังไม่ได้แก้อะไร', { icon: 'info' }); return; }
        if (why.value.trim().length < 5) { why.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); why.reportValidity(); return; }
        btn.disabled = true;
        try {
          await adm('/settings', { method: 'PUT', body: { reason: why.value.trim(), changes: changes.map(({ key, value, rowVersion }) => ({ key, value, rowVersion })) } });
          close(); toast('บันทึกแล้ว', { icon: 'check' }); reload();
        } catch (err) {
          btn.disabled = false;
          toast(err?.code === 'changed' ? 'มีคนแก้ค่านี้ก่อน ปิดแล้วเปิดใหม่เพื่อดูค่าล่าสุด' : problem(err), { warn: true });
        }
      });
    },
  });
};

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ก่อนเปิดใช้จริง', sub: 'สิ่งที่ต้องมีก่อนเปิดให้ลูกค้าและร้านใช้จริง ทุกข้ออ่านจากข้อมูลในระบบ แก้แล้วสถานะเปลี่ยนเอง' }),
  body: () => '<div data-golive><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el, _s, app) {
    const wrap = el.querySelector('[data-golive]');
    let data = null;
    const load = async () => {
      try { data = await adm('/go-live'); } catch (e) { wrap.innerHTML = C.empty('info', 'โหลดไม่ได้', problem(e)); return; }
      wrap.innerHTML = pageHTML(data);
      goLive.left = leftOf(data); app?.refreshCounts?.();
    };
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-item]'); if (!b || !data) return;
      openItem(ITEMS.find((i) => i.id === b.dataset.item), data, load);
    });
    load();
  },
};

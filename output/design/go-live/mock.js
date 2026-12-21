/* Mockup · เช็กก่อนเปิดใช้จริง (docs/SYSTEM-CHECK.md "ก่อนเปิดใช้จริง"): what is still missing before the site opens for real,
   each item read from data the back office already has, never typed in by hand. A row opens a drawer in place.
   ?o=A|B|C, &phone for 375 px.
   A: a card at the top of หลังบ้าน › ภาพรวม, above the tiles (it folds to one line once everything needed is done).
   B: its own page under หลังบ้าน (sidebar), the overview unchanged.
   C: a short strip on the overview, one chip per item.
   The numbers are the dev database's before the clean-up (outbox) and today's (settings, trips, accounts). */
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '/src/styles.css';
import * as C from '@gecko-ui-kit/components';

const q = new URLSearchParams(location.search), o = q.get('o') || 'A', phone = q.has('phone');
const ic = (n) => C.icon(n);

/* the items: tone bad = needed, warn = should, good = done, later = a later phase (not counted) */
const ITEMS = [
  { id: 'company', need: true, tone: 'bad', icon: 'store', title: 'ข้อมูลบริษัท', sub: 'กรอกแล้ว 0 จาก 6 ช่อง · ใช้ในหน้านโยบาย ข้อกำหนด และอีเมลถึงลูกค้า', tag: ['ยังไม่ครบ', 'bad'] },
  { id: 'legal', need: true, tone: 'bad', icon: 'book', title: 'ทนายตรวจนโยบายและข้อกำหนด', sub: 'ยังไม่ได้ตรวจ · ทั้งสองหน้ายังขึ้นป้าย "ร่าง" · แก้ล่าสุด 13 ธ.ค. 2026', tag: ['ยังไม่ตรวจ', 'bad'] },
  { id: 'mail', need: true, tone: 'warn', icon: 'mail', title: 'อีเมลถึงลูกค้าและร้าน', sub: '7 วันล่าสุด ส่งแล้ว 15,510 · ส่งไม่สำเร็จ 622 · รอส่ง 1,750', tag: ['มีที่ส่งไม่ได้', 'warn'] },
  { id: 'accounts', need: true, tone: 'warn', icon: 'people', title: 'บัญชีทดลอง', sub: 'ยังมี 13 บัญชีที่ใช้อีเมล @example.com ควรปิดก่อนเปิดให้คนทั่วไป', tag: ['13 บัญชี', 'warn'] },
  { id: 'faq', need: false, tone: 'good', icon: 'help', title: 'คำถามที่พบบ่อย', sub: 'เผยแพร่ 13 คำถาม ครบ 3 ภาษา', tag: ['เรียบร้อย', 'good'] },
  { id: 'guides', need: false, tone: 'warn', icon: 'pin', title: 'คู่มือจุดหมาย', sub: 'ยังไม่มีเนื้อหาที่เผยแพร่ หน้าเช่ารถของแต่ละจุดหมายแสดงเฉพาะตัวเลขและร้าน', tag: ['0 หัวข้อ', 'warn'] },
  { id: 'trips', need: false, tone: 'warn', icon: 'image', title: 'รูปทริปและกิจกรรม', sub: '10 จาก 10 ทริปยังไม่มีรูปจากร้าน แสดงภาพประกอบตามประเภทแทน', tag: ['10 ทริป', 'warn'] },
  { id: 'pay', later: true, tone: 'later', icon: 'wallet', title: 'รับเงินออนไลน์', sub: 'รองานการเงิน (docs/FINANCE-PLAN.md) · ตอนนี้ลูกค้าจ่ายที่ร้าน', tag: ['เฟสถัดไป', 'plain'] },
  { id: 'sms', later: true, tone: 'later', icon: 'phone', title: 'รหัสเข้าสู่ระบบทาง SMS', sub: 'ยังไม่ได้เลือกผู้ให้บริการ · ตอนนี้ใช้อีเมล Google LINE และ passkey', tag: ['เฟสถัดไป', 'plain'] },
];
const NEED = ITEMS.filter((i) => i.need), DONE = NEED.filter((i) => i.tone === 'good').length;
const ICO = { bad: 'alert', warn: 'info', good: 'check', later: 'clock' };

const row = (i, on) => `<li class="gl__row ${on ? 'is-on' : ''} ${i.later ? 'gl__later' : ''}">
  <span class="gl__ico gl__ico--${i.tone}">${ic(i.icon)}</span>
  <span><b>${i.title}</b><small>${i.sub}</small></span>
  <span class="gl__right">${C.tag(i.tag[0], i.tag[1], i.tone !== 'later')}${ic('chevR')}</span></li>`;

const summary = () => `<div class="gl__sum">${C.ring(DONE / NEED.length, 54, 6, `${DONE}/${NEED.length}`)}
  <div class="gl__meter"><b>พร้อม ${DONE} จาก ${NEED.length} ข้อที่ต้องทำ</b><small>อีก ${NEED.length - DONE} ข้อก่อนเปิดให้ลูกค้าใช้จริง</small></div></div>`;

const list = (picked = 'company', groups = true) => {
  const g = (label, items) => `${groups ? `<p class="gl__grp">${label}</p>` : ''}<ul class="gl__list">${items.map((i) => row(i, i.id === picked)).join('')}</ul>`;
  return g('ต้องทำก่อนเปิด', NEED) + g('ควรทำ', ITEMS.filter((i) => !i.need && !i.later)) + g('รอเฟสถัดไป · ไม่นับ', ITEMS.filter((i) => i.later));
};

/* the drawer a click opens: the company's six settings, edited right here (sys.settings company.*, the change asks why) */
const drawer = () => `<aside class="mk-drawer">
  <div class="mk-drawer__head"><div><h3>ข้อมูลบริษัท</h3><p class="mut">แสดงในหน้านโยบายความเป็นส่วนตัว ข้อกำหนดการใช้งาน และท้ายอีเมลถึงลูกค้า</p></div>${C.iconBtn('close', 'ปิด')}</div>
  <div class="mk-fields">
    ${C.field('ชื่อบริษัท', C.input({ placeholder: 'บริษัท เช่าง่าย จำกัด' }))}
    <div class="mk-2">${C.field('เลขทะเบียนนิติบุคคล', C.input({ placeholder: '13 หลัก' }))}${C.field('โทรศัพท์', C.input({ placeholder: '02 xxx xxxx' }))}</div>
    ${C.field('ที่อยู่', '<textarea class="gk-input" rows="2" placeholder="เลขที่ ถนน แขวง เขต จังหวัด รหัสไปรษณีย์"></textarea>')}
    <div class="mk-2">${C.field('อีเมลติดต่อ', C.input({ placeholder: 'hello@…' }))}${C.field('อีเมลผู้ดูแลข้อมูลส่วนบุคคล', C.input({ placeholder: 'dpo@…' }))}</div>
    ${C.field('เหตุผลที่แก้', C.input({ placeholder: 'เช่น ใส่ข้อมูลบริษัทก่อนเปิดใช้จริง' }), 'บันทึกในประวัติการแก้ไข')}
    <p class="mk-where">${ic('info')} ค่าเดียวกับหลังบ้าน › ค่าตั้งค่ากลาง › บริษัทและติดต่อ</p>
  </div>
  <div class="mk-drawer__foot">${C.btn('ยกเลิก', { variant: 'ghost' })}${C.btn('บันทึก', { variant: 'primary', icon: 'check' })}</div>
</aside>`;

const tiles = () => `<div class="mk-tiles">${[['ร้านที่สมัครใหม่', 1, 'รอทีมโทรกลับ'], ['ร้านใหม่รอเปิด', 0, 'ร้านตั้งค่าเสร็จ'], ['คำขอแก้ข้อมูลร้าน', 0, 'ชื่อ ที่อยู่ ตำแหน่ง'], ['การจองใน 7 วัน', 2, 'ยกเลิก 0 · รับรถวันนี้ 0']]
  .map(([l, v, s]) => `<div class="gk-card mk-tile"><small>${l}</small><b>${v}</b><small>${s}</small></div>`).join('')}</div>`;
const pageHead = (title, sub) => `<div><p class="mk-eyebrow">หลังบ้าน</p><h2 class="mk-h1">${title}</h2><p class="mut">${sub}</p></div>`;

const OPT = {
  A: { tag: 'แบบ A · การ์ดบนหน้าภาพรวม', title: 'การ์ด "ก่อนเปิดใช้จริง" อยู่บนสุดของภาพรวมหลังบ้าน',
    sub: 'ทีมงานเห็นทุกครั้งที่เข้าหลังบ้าน แบ่งเป็นต้องทำ ควรทำ และรอเฟสถัดไป กดแถวไหนก็เปิดหน้าต่างด้านขวาให้แก้ตรงนั้นเลย เมื่อข้อที่ต้องทำครบ การ์ดหดเหลือบรรทัดเดียว',
    page: () => `${pageHead('ภาพรวม', 'สิ่งที่รอทีมงานวันนี้ กดตัวเลขเพื่อดูรายการ')}
      <section class="gk-card gl"><div class="gl__head"><h3>ก่อนเปิดใช้จริง</h3>${summary()}</div>${list()}</section>
      <div class="mk-dim">${tiles()}</div>` },
  B: { tag: 'แบบ B · หน้าของตัวเอง', title: 'หน้า "ก่อนเปิดใช้จริง" ในเมนูหลังบ้าน',
    sub: 'แยกเป็นหน้าเฉพาะ อธิบายแต่ละข้อได้ยาวกว่า หน้าภาพรวมไม่เปลี่ยน ต้องกดเข้าเมนูเองจึงจะเห็น ตัวเลขในเมนูบอกว่ายังเหลือกี่ข้อ',
    page: () => `<div class="mk-side">${phone ? '' : `<nav class="gk-card mk-nav"><small>หลังบ้าน</small><span>${ic('home')} ภาพรวม</span><span class="is-on">${ic('flag')} ก่อนเปิดใช้จริง ${C.badge(4)}</span><span>${ic('mail')} ร้านที่สมัคร</span><span>${ic('store')} ร้านเช่า</span><span>${ic('calendar')} การจองทุกร้าน</span><small>ดูแลเนื้อหา</small><span>${ic('star')} รีวิว</span><span>${ic('help')} คำถามที่พบบ่อย</span></nav>`}
      <div style="display:grid;gap:16px">${pageHead('ก่อนเปิดใช้จริง', 'สิ่งที่ต้องมีก่อนเปิดให้ลูกค้าและร้านใช้จริง ทุกข้ออ่านจากข้อมูลในระบบ แก้แล้วสถานะเปลี่ยนเอง')}
      <section class="gk-card gl"><div class="gl__head">${summary()}</div>${list()}</section></div></div>` },
  C: { tag: 'แบบ C · แถบสั้นบนภาพรวม', title: 'แถบเดียวบนภาพรวม ปุ่มละข้อ',
    sub: 'กินที่น้อยที่สุด เห็นสีของแต่ละข้อทันที กดปุ่มเปิดหน้าต่างด้านขวาแบบเดียวกัน ข้อที่รอเฟสถัดไปไม่แสดงในแถบ แต่ดูได้ในหน้าต่าง',
    page: () => `${pageHead('ภาพรวม', 'สิ่งที่รอทีมงานวันนี้ กดตัวเลขเพื่อดูรายการ')}
      <section class="gk-card gc">${C.ring(DONE / NEED.length, 46, 5, `${DONE}/${NEED.length}`)}<span class="gc__txt"><b>ก่อนเปิดใช้จริง</b><small class="mut">อีก ${NEED.length - DONE} ข้อที่ต้องทำ</small></span>
        <span class="gc__chips">${ITEMS.filter((i) => !i.later).map((i) => `<span class="gc__chip gc__chip--${i.tone} ${i.id === 'company' ? 'is-on' : ''}">${ic(ICO[i.tone])}${i.title}</span>`).join('')}</span></section>
      <div class="mk-dim">${tiles()}</div>` },
};

const opt = OPT[o];
document.getElementById('mk').className = `mk${phone ? ' mk--phone' : ''}`;
document.getElementById('mk').innerHTML = `<span class="mk__tag">${opt.tag}</span><h1 class="mk__title">${opt.title}</h1><p class="mut">${opt.sub}</p>
  <div class="mk-split"><div style="display:grid;gap:16px;min-width:0">${opt.page()}</div>${drawer()}</div>`;

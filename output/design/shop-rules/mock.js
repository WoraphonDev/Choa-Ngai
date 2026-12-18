/* Mockup · ช่องใหม่ฝั่งร้าน (เฟส 4, docs/DATA-SOURCE-AUDIT.md ข้อ 2.4): แพ็กเกจไม่คืนเงิน · กฎร้าน (น้ำมัน ระยะทาง อายุ
   วิธีรับเงิน ภาษา) · คำตอบสำเร็จรูป · ค่าคืนช้าและค่าน้ำมันตอนรับคืน. ?o=A|B|C, &phone for 375 px. Data: one real-looking shop. */
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '/src/styles.css';
import * as C from '@gecko-ui-kit/components';

const q = new URLSearchParams(location.search), o = q.get('o') || 'A', phone = q.has('phone');
const ic = (n) => C.icon(n);
const input = (v, w = '', attrs = '') => `<input class="gk-input" value="${v}" ${w ? `style="width:${w}"` : ''} ${attrs}>`;

/* ---------- the shop ---------- */
const SHOP = { name: 'นิมมาน วีลส์', city: 'เชียงใหม่', open: '08:00', close: '20:00', deposit: 1000 };
const CLICK = { model: 'Honda Click 125i', perDay: 250, days: 3 };

const side = (on) => `<nav class="side"><div class="brand">เช่าง่าย สำหรับร้าน<br><span class="xs">${SHOP.name}</span></div>
  <h6>ร้านเช่ารถ</h6>${[['home', 'ภาพรวม'], ['book', 'การจอง'], ['chat', 'ข้อความ'], ['star', 'รีวิว'], ['help', 'คำถาม'], ['calendar', 'ปฏิทินรถ'], ['moto', 'รุ่นรถและราคา'],
    ['image', 'ข้อมูลร้าน'], ...(o === 'B' || o === 'C' ? [['list', 'กฎและแพ็กเกจของร้าน']] : []), ['file', o === 'A' ? 'แพ็กเกจและการยกเลิก' : 'เงื่อนไขการยกเลิก'], ['people', 'พนักงาน'], ['bell', 'การแจ้งเตือน']]
    .map(([i, t]) => `<a class="${t === on ? 'on' : ''}">${ic(i)} ${t}</a>`).join('')}</nav>`;
const head = (eyebrow, title, sub) => `<div><div class="mk__eyebrow">${eyebrow}</div><div class="mk__title">${title}</div><p class="mut">${sub}</p></div>`;

/* ---------- 1. packages ---------- */
const pkgs = () => `<div class="gk-card card0">
  <div class="pkg"><span class="ic">${ic('calendar')}</span><div><b>ยืดหยุ่น</b> <span class="xs">· จ่ายที่ร้าน</span><p class="xs">ยกเลิกฟรีถึง 24 ชม. ก่อนรับรถ (ตั้งในเงื่อนไขการยกเลิก)</p></div>${C.sw(true, 'เปิดขาย')}
    <div class="ex"><span class="xs">ชื่อที่ลูกค้าเห็น</span>${input('ยืดหยุ่น', '220px')}</div></div>
  <div class="pkg"><span class="ic">${ic('lock')}</span><div><b>ยืดหยุ่น + ประกันเต็มรูปแบบ</b> <span class="xs">· จ่ายที่ร้าน</span><p class="xs">บวกค่าประกัน ฿80/วัน สำหรับรถต่ำกว่า 300 cc (ค่าตั้งค่ากลาง)</p></div>${C.sw(true, 'เปิดขาย')}
    <div class="ex"><span class="xs">ชื่อที่ลูกค้าเห็น</span>${input('ยืดหยุ่น + ประกันเต็มรูปแบบ', '220px')}</div></div>
  <div class="pkg"><span class="ic">${ic('tag')}</span><div><b>ราคาพิเศษ ไม่คืนเงิน</b> <span class="xs">· จ่ายตอนจอง</span><p class="xs">ลูกค้าจ่ายออนไลน์ตอนจอง ยกเลิกแล้วไม่คืนเงิน</p></div>${C.sw(true, 'เปิดขาย')}
    <div class="ex"><span class="xs">ลดจากราคาปกติ</span><span class="inl">${input('10', '72px', 'type="number"')} %</span><span class="xs">(5–30%)</span>
      <span class="price xs">ตัวอย่าง ${CLICK.model} ${CLICK.days} วัน <s>฿750</s> → <b>฿675</b></span></div>
    <div class="ex"><span class="xs">${ic('info')} ขายได้เมื่อเว็บรับชำระเงินออนไลน์อยู่ (ตอนนี้: เปิด) · ถ้าปิด แพ็กเกจนี้จะซ่อนเอง</span></div></div>
</div>`;

/* ---------- 2. shop rules ---------- */
const FUEL = [['full', 'รับเต็ม คืนเต็ม'], ['same', 'รับเท่าไร คืนเท่านั้น'], ['none', 'ไม่ต้องเติมคืน']];
const sec = (icn, title, sub, body) => `<div class="sec"><div class="sec__h"><span class="ic">${ic(icn)}</span><div><h3>${title}</h3>${sub ? `<p class="xs">${sub}</p>` : ''}</div></div>${body}</div>`;
const row = (label, body) => `<div class="row"><span>${label}</span><div>${body}</div></div>`;
const fuelBody = () => `${row('น้ำมัน', C.seg('fuel', FUEL, 'full', { size: 'sm' }))}
  ${row('คืนขาด คิดค่าน้ำมัน', `<span class="inl">฿ ${input('40', '80px', 'type="number"')} ต่อขีด <span class="xs">(เกจ 5 ขีด · ใส่ให้อัตโนมัติตอนรับคืน)</span></span>`)}`;
const distBody = () => `${row('ระยะทาง', C.seg('km', [['free', 'ไม่จำกัด'], ['cap', 'จำกัดต่อวัน']], 'free', { size: 'sm' }))}
  ${row('พื้นที่ใช้รถ', C.chips([['prov', 'ในจังหวัด'], ['out', 'ออกต่างจังหวัดได้ (แจ้งร้านก่อน)']], ['prov', 'out'], { name: 'area', multi: true }))}`;
const ageBody = () => `${row('อายุขั้นต่ำ', `<span class="inl">รถต่ำกว่า 300 cc ${input('18', '70px', 'type="number"')} ปี · 300 cc ขึ้นไป ${input('21', '70px', 'type="number"')} ปี</span>`)}
  ${row('ใบขับขี่', '<span class="xs">ใบขับขี่รถจักรยานยนต์ ไทยหรือสากล (ตามกฎหมาย ร้านแก้ไม่ได้)</span>')}`;
const lateBody = () => `${row('คืนรถช้า', `<span class="inl">ผ่อนผัน ${input('60', '70px', 'type="number"')} นาที · หลังจากนั้น ฿ ${input('50', '80px', 'type="number"')} ต่อชั่วโมง</span>`)}
  ${row('', `<span class="inl">เกิน ${input('4', '64px', 'type="number"')} ชั่วโมง คิดเป็น 1 วันตามราคารถ</span>`)}`;
const payBody = () => `${row('รับเงินที่ร้าน', C.chips([['cash', 'เงินสด'], ['qr', 'โอน / พร้อมเพย์'], ['card', 'บัตรเครดิต/เดบิต'], ['wallet', 'Alipay / WeChat Pay']], ['cash', 'qr', 'card'], { name: 'pay', multi: true }))}
  ${row('ภาษาที่พูดได้', C.chips([['th', 'ไทย'], ['en', 'English'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['ru', 'Русский']], ['th', 'en', 'zh'], { name: 'lang', multi: true }))}`;
const rulesForm = () => `${sec('droplet', 'น้ำมัน', 'ลูกค้าเห็นในหน้าร้านและใบยืนยันการจอง', fuelBody())}
  ${sec('pin', 'ระยะทางและพื้นที่', '', distBody())}
  ${sec('user', 'ผู้เช่า', '', ageBody())}
  ${sec('clock', 'การคืนรถช้า', 'ใช้คำนวณค่าคืนช้าให้อัตโนมัติตอนรับคืน', lateBody())}
  ${sec('wallet', 'การชำระเงินและภาษา', '', payBody())}`;

/* what travellers read on the shop page (shop.js "ก่อนเช่า"), drawn from the values above */
const preview = () => `<div class="gk-card sec"><div class="bar"><h3>ลูกค้าเห็นแบบนี้</h3>${C.tag('หน้าร้าน', 'plain', false)}</div><div class="rules">
  ${[['wallet', 'เงินมัดจำ', `฿${SHOP.deposit.toLocaleString()} ต่อคัน คืนเต็มจำนวนเมื่อคืนรถในสภาพเดิม`], ['droplet', 'น้ำมัน', 'รับรถน้ำมันเต็มถัง คืนเต็มถัง · ขาดคิดขีดละ ฿40'],
    ['pin', 'พื้นที่ใช้รถ', 'ไม่จำกัดระยะทาง ออกต่างจังหวัดได้ แจ้งร้านก่อน'], ['user', 'อายุผู้ขับขี่', '18 ปีขึ้นไป · รถ 300 cc ขึ้นไป 21 ปีขึ้นไป'],
    ['clock', 'คืนรถช้า', 'ผ่อนผัน 1 ชม. จากนั้น ฿50/ชม. เกิน 4 ชม. คิด 1 วัน'], ['tag', 'ชำระเงินที่ร้าน', 'เงินสด โอน/พร้อมเพย์ บัตรเครดิต/เดบิต'], ['chat', 'พนักงานพูด', 'ไทย English 中文']]
    .map(([i, t, v]) => `<div class="rule">${ic(i)}<div><b>${t}</b><span class="mut">${v}</span></div></div>`).join('')}</div></div>`;
const pkgPreview = () => `<div class="gk-card sec"><div class="bar"><h3>ตอนเลือกแพ็กเกจ</h3>${C.tag('หน้าจอง', 'plain', false)}</div>
  ${[['ยืดหยุ่น', '฿750', 'จ่ายที่ร้าน · ยกเลิกฟรีถึง 24 ชม.'], ['ยืดหยุ่น + ประกันเต็มรูปแบบ', '฿990', 'จ่ายที่ร้าน · รวมประกัน'], ['ราคาพิเศษ ไม่คืนเงิน', '฿675', 'จ่ายตอนจอง · ถูกกว่า 10%']]
    .map(([t, p, s], i) => `<div class="li${i === 2 ? ' on' : ''}" style="border-radius:10px"><span><b>${t}</b><br><span class="xs">${s}</span></span><b>${p}</b></div>`).join('')}</div>`;

/* ---------- 3. quick replies (msg.quick_replies) ---------- */
const REPLIES = [['เวลาเปิด', 'ร้านเปิด <span class="ph">{เวลาเปิด}</span>–<span class="ph">{เวลาปิด}</span> น. ทุกวันครับ'], ['มัดจำ', 'มัดจำ <span class="ph">{มัดจำ}</span> ต่อคัน คืนเต็มจำนวนตอนคืนรถครับ'],
  ['ส่งรถถึงที่พัก', 'ส่งรถถึงที่พักในตัวเมือง ค่าบริการ <span class="ph">{ค่าส่งรถ}</span> แจ้งชื่อที่พักและเวลาได้เลยครับ'], ['เอกสาร', 'ใช้พาสปอร์ตตัวจริงและใบขับขี่มอเตอร์ไซค์ครับ ร้านไม่ยึดพาสปอร์ต'],
  ['ที่ตั้งร้าน', 'ร้านอยู่ซอยนิมมานเหมินท์ 9 ใกล้ One Nimman ครับ <span class="ph">{ลิงก์แผนที่}</span>'], ['English: see you', 'Sure, no problem. See you at the shop!']];
const replyList = (n = REPLIES.length) => `<div class="gk-card card0">${REPLIES.slice(0, n).map(([t, b]) => `<div class="qr"><span class="grip">⋮⋮</span><div><b>${t}</b><small>${b}</small></div>${C.btn('', { size: 'sm', icon: 'edit', variant: 'ghost' })}</div>`).join('')}</div>`;
const replyDrawer = () => `<div class="gk-card drawer sec"><div class="bar"><h3>คำตอบสำเร็จรูป</h3>${C.btn('', { size: 'sm', icon: 'close', variant: 'ghost' })}</div>
  <p class="xs">กดใช้ได้จากกล่องข้อความ ค่าในป้ายสีส้มดึงจากข้อมูลร้านเสมอ แก้ราคาที่เดียวแล้วคำตอบเปลี่ยนตาม</p>
  ${replyList()}
  <div class="form">${C.field('หัวข้อ', input('ส่งรถถึงที่พัก'))}${C.field('ข้อความ', '<textarea class="gk-input">ส่งรถถึงที่พักในตัวเมือง ค่าบริการ {ค่าส่งรถ} แจ้งชื่อที่พักและเวลาได้เลยครับ</textarea>')}
    <div class="inl"><span class="xs">แทรก:</span>${['{เวลาเปิด}', '{เวลาปิด}', '{มัดจำ}', '{ค่าส่งรถ}', '{ลิงก์แผนที่}'].map((p) => `<span class="ph">${p}</span>`).join(' ')}</div>
    <div class="acts">${C.btn('ลบ', { size: 'sm', variant: 'ghost' })}${C.btn('บันทึก', { size: 'sm', variant: 'primary' })}</div></div></div>`;
const inbox = () => `<div class="gk-card card0 chat"><aside>${[['Emma W.', 'Can I get the bike delivered to my hotel?', true], ['คุณต้น', 'ขอบคุณครับ', false], ['李明', '请问需要护照吗？', false]]
  .map(([n, m, on]) => `<div class="li${on ? ' on' : ''}"><span><b>${n}</b><br><span class="xs">${m}</span></span></div>`).join('')}</aside>
  <main><div class="sec" style="padding:12px 16px"><b>Emma W.</b><span class="xs">จอง 8367.766.596 · Click 125i · 21–24 ธ.ค.</span></div>
    <div class="sec" style="align-content:end"><div class="bub">Hi! Can I get the bike delivered to my hotel in Nimman?</div><div class="bub me">ส่งรถถึงที่พักในตัวเมือง ค่าบริการ ฿100 แจ้งชื่อที่พักและเวลาได้เลยครับ</div></div>
    <div class="sec" style="padding:12px 16px"><div class="inl">${REPLIES.slice(0, 5).map(([t]) => C.tag(t, 'plain', false)).join('')}${C.btn('จัดการ', { size: 'sm', variant: 'ghost', icon: 'sliders' })}</div>
      <div class="inl" style="margin-top:8px">${input('', '100%', 'placeholder="พิมพ์ข้อความ"')}${C.btn('ส่ง', { size: 'sm', variant: 'primary', icon: 'send' })}</div></div></main></div>`;

/* ---------- 4. the return, priced from the rules ---------- */
const handover = () => `<div class="gk-card sec"><div class="bar"><h3>รับรถคืน · 8367.766.596</h3>${C.tag('คืนช้า 3 ชม.', 'warn')}</div>
  <div class="hand">${C.field('ค่าน้ำมัน (บาท)', input('80'), '<span class="auto">ขาด 2 ขีด × ฿40 · คิดให้อัตโนมัติ แก้ได้</span>')}
    ${C.field('ค่าคืนช้า (บาท)', input('100'), '<span class="auto">3 ชม. − ผ่อนผัน 1 ชม. = 2 × ฿50</span>')}
    ${C.field('ค่าเสียหาย (บาท)', input('0'))}${C.field('คืนมัดจำ (บาท)', input('820'), '<span class="xs">มัดจำ ฿1,000 · เงินสด</span>')}</div></div>`;

/* ================= A · into the pages the shop already has ================= */
const A = () => `<div class="screen"><span class="mk__tag">1 · เงื่อนไขการยกเลิก → เปลี่ยนชื่อเป็น "แพ็กเกจและการยกเลิก"</span>
    ${head('ร้านเช่ารถ', 'แพ็กเกจและการยกเลิก', 'แพ็กเกจที่ลูกค้าเลือกตอนจอง และยกเลิกฟรีได้ถึงเมื่อไร มีผลกับการจองใหม่ทันที')}
    <div class="gk-card sec"><h3>ยกเลิกฟรีได้ถึง</h3>${C.seg('pol', [['24', '24 ชม. ก่อนรับรถ'], ['48', '48 ชม.'], ['72', '3 วัน'], ['own', 'กำหนดเอง']], '24', { size: 'sm' })}<p class="xs">(ส่วนนี้มีอยู่แล้ว)</p></div>
    <h3>แพ็กเกจ</h3>${pkgs()}</div>
  <div class="screen"><span class="mk__tag">2 · ข้อมูลร้าน → เพิ่มการ์ด "กฎของร้าน" ต่อจากเวลาเปิดปิดและมัดจำ</span>
    <div class="gk-card card0">${sec('home', 'ข้อมูลติดต่อ เวลาเปิดปิด มัดจำ', '(มีอยู่แล้ว)', '')}${rulesForm()}<div class="sec"><div class="acts">${C.btn('บันทึก', { variant: 'primary' })}</div></div></div></div>
  <div class="screen"><span class="mk__tag">3 · ข้อความ → แถบคำตอบสำเร็จรูปเหนือช่องพิมพ์ ปุ่ม "จัดการ" เปิดลิ้นชัก</span>
    <div class="withdrawer">${inbox()}${replyDrawer()}</div></div>
  <div class="screen"><span class="mk__tag">4 · รับรถคืน → ค่าน้ำมันและค่าคืนช้าคิดจากกฎร้านให้เลย</span>${handover()}</div>`;

/* ================= B · one new page with a live preview ================= */
const B = () => `${head('ร้านเช่ารถ', 'กฎและแพ็กเกจของร้าน', 'ทุกอย่างที่ลูกค้าต้องรู้ก่อนเช่าในหน้าเดียว ด้านขวาคือสิ่งที่ลูกค้าเห็นจริง เปลี่ยนตามที่แก้ทันที')}
  <div class="withpv"><div style="display:grid;gap:16px">
      <h3>แพ็กเกจ</h3>${pkgs()}
      <h3>กฎของร้าน</h3><div class="gk-card card0">${rulesForm()}</div>
      <div class="acts">${C.btn('ยกเลิก')}${C.btn('บันทึกทั้งหมด', { variant: 'primary' })}</div></div>
    <div class="sticky">${preview()}${pkgPreview()}</div></div>
  <span class="mk__tag">คำตอบสำเร็จรูปอยู่ในหน้าข้อความ (ปุ่ม "จัดการ" เปิดลิ้นชัก) · รับรถคืนคิดค่าน้ำมันและค่าคืนช้าให้เหมือนแบบ A</span>`;

/* ================= C · a card per topic, edited in a drawer ================= */
const TILES = [['tag', 'แพ็กเกจ', 'ยืดหยุ่น · ยืดหยุ่น + ประกัน · ไม่คืนเงิน ลด 10%', true], ['droplet', 'น้ำมัน', 'รับเต็ม คืนเต็ม · ขาดคิดขีดละ ฿40', true],
  ['pin', 'ระยะทางและพื้นที่', 'ไม่จำกัด · ออกต่างจังหวัดได้ แจ้งก่อน', true], ['user', 'ผู้เช่า', '18 ปี · 300 cc ขึ้นไป 21 ปี', true],
  ['clock', 'การคืนรถช้า', '', false], ['wallet', 'รับเงินที่ร้าน', 'เงินสด · โอน/พร้อมเพย์ · บัตร', true], ['chat', 'ภาษาที่พูดได้', 'ไทย · English · 中文', true],
  ['send', 'คำตอบสำเร็จรูป', '6 คำตอบ · ตอบอัตโนมัตินอกเวลาเปิด', true]];
const C_ = () => `${head('ร้านเช่ารถ', 'กฎและแพ็กเกจของร้าน', 'กดการ์ดเพื่อแก้ แต่ละเรื่องบันทึกแยกกัน ลูกค้าเห็นในหน้าร้านและใบยืนยันการจอง')}
  <div class="gk-card sec"><div class="bar"><b>ตั้งแล้ว 7 จาก 8 เรื่อง</b><span class="xs">เรื่องที่ยังไม่ตั้งจะไม่แสดงในหน้าร้าน</span></div>${C.meter(7 / 8, 'good')}</div>
  <div class="${phone ? '' : 'withdrawer'}"><div class="tiles">${TILES.map(([i, t, v, ok]) => `<div class="gk-card tile${ok ? '' : ' miss'}${t === 'การคืนรถช้า' ? ' on' : ''}" style="${t === 'การคืนรถช้า' ? 'outline:2px solid var(--gk-accent)' : ''}">
      <div class="top"><span class="sec__h"><span class="ic">${ic(i)}</span><b>${t}</b></span>${ok ? C.tag('ตั้งแล้ว', 'good') : C.tag('ยังไม่ตั้ง', 'warn')}</div>
      <span class="${ok ? 'val' : 'xs'}">${ok ? v : 'ตั้งค่าคืนช้าต่อชั่วโมง เพื่อให้คิดตอนรับคืนอัตโนมัติ'}</span>
      <span>${C.btn(ok ? 'แก้ไข' : 'ตั้งค่า', { size: 'sm', icon: ok ? 'edit' : 'plus', variant: ok ? '' : 'primary' })}</span></div>`).join('')}</div>
    ${phone ? '' : `<div class="gk-card drawer card0"><div class="sec"><div class="bar"><h3>การคืนรถช้า</h3>${C.btn('', { size: 'sm', icon: 'close', variant: 'ghost' })}</div><p class="xs">ใช้คำนวณค่าคืนช้าให้อัตโนมัติตอนรับรถคืน แก้ตัวเลขตอนรับคืนได้เสมอ</p></div>
      <div class="sec">${lateBody()}<div class="preview"><span class="xs">ตัวอย่าง: คืนช้า 3 ชม.</span><span>3 − ผ่อนผัน 1 = 2 ชม. × ฿50 = <b>฿100</b></span></div></div>
      <div class="sec"><div class="acts">${C.btn('ยกเลิก', { size: 'sm' })}${C.btn('บันทึก', { size: 'sm', variant: 'primary' })}</div></div></div>`}</div>`;

const NAME = { A: 'A · ใส่ในหน้าที่ร้านมีอยู่แล้ว', B: 'B · หน้าใหม่หน้าเดียว + ตัวอย่างที่ลูกค้าเห็น', C: 'C · การ์ดทีละเรื่อง แก้ในลิ้นชัก' };
const PAGE = { A: 'แพ็กเกจและการยกเลิก', B: 'กฎและแพ็กเกจของร้าน', C: 'กฎและแพ็กเกจของร้าน' };
const body = { A, B, C: C_ }[o]();
document.getElementById('root').innerHTML = phone
  ? `<div class="phone"><div class="mk"><span class="mk__tag">Mockup ${NAME[o]} · มือถือ</span>${o === 'B' ? `${head('ร้านเช่ารถ', 'กฎและแพ็กเกจของร้าน', 'ตัวอย่างที่ลูกค้าเห็นอยู่ท้ายหน้า')}<h3>แพ็กเกจ</h3>${pkgs()}<h3>กฎของร้าน</h3><div class="gk-card card0">${rulesForm()}</div>${preview()}` : body}</div></div>`
  : `<div class="shell">${side(PAGE[o])}<div class="mk"><span class="mk__tag">Mockup ${NAME[o]}</span>${body}</div></div>`;
const root = document.getElementById('root'); C.bindAll?.(root); C.animateBits?.(root);

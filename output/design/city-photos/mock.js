/* Mockup · the cover photo of a destination, edited in หลังบ้าน › รายการตัวเลือก › จุดหมาย (src/apps/admin/pages/catalog.js).
   Today the page says "รูปของจุดหมายและรุ่นรถยังแก้ในหน้านี้ไม่ได้": the cover is the first row of catalog.city_photos, seeded
   from Wikimedia Commons, and the site's destination cards read it (GET /api/cities → photo).
   ?o=A|B|C, &phone for 375 px.
   A: the photo is one more field at the top of the edit row. The list stays as it is.
   B: a small photo in each row of the list; in the edit row the photo sits beside the fields.
   C: a small photo in each row; pressing it opens the photo on its own, apart from the form.
   The rows are the eight real destinations (db/seed/reference.sql) with the demo's shop counts. The card's price and the
   "uploaded" photo in the states strip stand in for real ones. */
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '/src/styles.css';
import * as C from '@gecko-ui-kit/components';

const q = new URLSearchParams(location.search), o = q.get('o') || 'A', phone = q.has('phone');
const ic = (n) => C.icon(n), esc = C.esc;

const CITIES = [
  ['cnx', 'chiang-mai', 'เชียงใหม่', 'Chiang Mai', '清迈', 'ประตูท่าแพ', 'Tha Phae Gate', 18.7877, 98.9933, false, 0, 3, 'Jakub Hałun · CC BY-SA 4.0'],
  ['pai', 'pai', 'ปาย', 'Pai', '拜县', 'ถนนคนเดินปาย', 'Pai Walking Street', 19.359, 98.4403, false, 1, 2, 'Sgroey · CC BY-SA 4.0'],
  ['hkt', 'phuket', 'ภูเก็ต', 'Phuket', '普吉岛', 'หาดป่าตอง', 'Patong Beach', 7.896, 98.296, true, 2, 3, 'Arnaud-Victor Monteux · CC BY-SA 4.0'],
  ['kbi', 'krabi', 'กระบี่', 'Krabi', '甲米', 'หาดอ่าวนาง', 'Ao Nang Beach', 8.032, 98.824, false, 3, 1, 'Krzysztof Golik · CC BY-SA 4.0'],
  ['usm', 'koh-samui', 'เกาะสมุย', 'Koh Samui', '苏梅岛', 'หาดเฉวง', 'Chaweng Beach', 9.532, 100.061, true, 4, 2, 'Damian Moore · CC BY-SA 2.0'],
  ['kto', 'koh-tao', 'เกาะเต่า', 'Koh Tao', '涛岛', 'ท่าเรือแม่หาด', 'Mae Haad Pier', 10.086, 99.825, true, 5, 2, 'Whatsinaname · Public domain'],
  ['bkk', 'bangkok', 'กรุงเทพฯ', 'Bangkok', '曼谷', 'อนุสาวรีย์ชัยฯ', 'Victory Monument', 13.765, 100.538, false, 6, 2, 'Gkm563 · CC0'],
  ['pty', 'pattaya', 'พัทยา', 'Pattaya', '芭提雅', 'หาดพัทยา', 'Pattaya Beach', 12.936, 100.883, false, 7, 1, 'Vyacheslav Argenberg · CC BY 4.0'],
].map(([code, slug, nameTh, nameEn, nameZh, centreNameTh, centreNameEn, lat, lng, isIsland, sortOrder, used, credit]) =>
  ({ code, slug, nameTh, nameEn, nameZh, centreNameTh, centreNameEn, lat, lng, isIsland, sortOrder, used, credit, photo: `/photos/places/${code}-1.jpg` }));
const OPEN = CITIES[0];   // the row being edited in the picture

const OPT = {
  A: { tag: 'แบบ A · ช่องรูปในฟอร์มแก้ไข', title: 'กดแก้ไข แล้วรูปปกเป็นช่องแรกของฟอร์ม',
    sub: 'ตารางจุดหมายเหมือนเดิมทุกคอลัมน์ · กด แก้ไข ที่แถว ฟอร์มเปิดใต้แถวเหมือนวันนี้ โดยมีช่อง “รูปปก” อยู่บนสุดพร้อมตัวอย่างว่ารูปถูกตัดอย่างไรในการ์ดหน้าแรก · เปลี่ยนน้อยที่สุด แต่ต้องกดแก้ไขทีละแถวจึงจะเห็นว่าจุดหมายไหนใช้รูปอะไร' },
  B: { tag: 'แบบ B · รูปย่อในตาราง + ช่องรูปข้างฟอร์ม', title: 'เห็นรูปของทุกจุดหมายในตาราง แก้รูปในฟอร์มเดียวกับข้อมูล',
    sub: 'ทุกแถวมีรูปย่อหน้าชื่อ จุดหมายที่ยังไม่มีรูปเห็นได้ทันที · กด แก้ไข ฟอร์มเปิดใต้แถว รูปปกอยู่ซ้าย ช่องข้อมูลอยู่ขวา · แก้รูปกับข้อมูลได้ในที่เดียว' },
  C: { tag: 'แบบ C · กดที่รูปย่อเพื่อเปลี่ยนรูป', title: 'รูปแยกจากฟอร์มข้อมูล กดที่รูปย่อเพื่อเปลี่ยนรูปอย่างเดียว',
    sub: 'ทุกแถวมีรูปย่อหน้าชื่อเหมือนแบบ B · กดที่รูปย่อ แถวรูปเปิดใต้แถวนั้น มีแค่รูปกับตัวอย่างการตัด ไม่ต้องผ่านฟอร์มข้อมูล · ปุ่ม แก้ไข ยังเปิดฟอร์มข้อมูลแบบเดิม (ไม่มีช่องรูป) · เร็วสุดเมื่อจะเปลี่ยนแค่รูป แต่มีสองที่ให้กด' },
}[o];

/* ---------- the new part ---------- */
const HINT = 'แนวนอน JPG PNG หรือ WebP · อย่างน้อย 1200 × 800 px · ไม่เกิน 5 MB';
const HELP = 'ใช้รูปที่ทีมงานถ่ายเองหรือมีสิทธิ์ใช้ · ระบบย่อและลบข้อมูลตำแหน่งในไฟล์ให้ · รูปขึ้นหน้าเว็บทันทีที่อัปโหลดเสร็จ';
/* state: seed (the photo the site started with) | own (the team's upload) | none (a new destination) */
const pic = (c, state = 'seed', { src = c.photo, help = true } = {}) => `
  <div class="mk-pic">
    <div class="mk-pic__img ${state === 'none' ? '' : 'has'}">${state === 'none' ? `${ic('image')}<small>ลากไฟล์มาวาง หรือกดเลือกรูป</small>` : `<img src="${src}" alt="">`}</div>
    <div class="mk-pic__side">
      <div class="mk-pic__now">${state === 'seed' ? `${C.tag('รูปเริ่มต้น', '')}<small class="cn-muted">ภาพ: ${esc(c.credit)}</small>`
        : state === 'own' ? `${C.tag('รูปที่ทีมงานอัปโหลด', 'good')}<small class="cn-muted">Wanida S. · 21 ธ.ค. 2026 · 1600 × 1067 px</small>`
        : `${C.tag('ยังไม่มีรูป', 'warn')}<small class="cn-muted">หน้าเว็บใช้ภาพวาดแทน</small>`}</div>
      <small class="cn-muted">${HINT}</small>
      <div class="mk-pic__btns">${C.btn(state === 'none' ? 'เลือกรูป' : 'เปลี่ยนรูป', { size: 'sm', icon: 'image' })}${state === 'own' ? C.btn('กลับไปใช้รูปเริ่มต้น', { size: 'sm', variant: 'ghost' }) : ''}</div>
      ${help ? `<small class="mk-pic__help">${ic('info')}<span>${HELP}</span></small>` : ''}
    </div>
  </div>`;
const card = (c, lg) => `<div class="cn-dest ${lg ? 'cn-dest--lg' : ''}"><img src="${c.photo}" alt=""><span class="cn-dest__text"><b>${esc(c.nameTh)}</b><small>${c.used} ร้าน · เริ่มต้น ฿200/วัน</small></span></div>`;
const crops = (c) => `<div class="gk-field"><span>ตัวอย่างการตัดรูปในหน้าเว็บ</span><div class="mk-crops">
    <figure>${card(c, true)}<figcaption>หน้าแรก การ์ดใหญ่ 2:1</figcaption></figure>
    <figure>${card(c, false)}<figcaption>หน้าแรกและคู่มือจุดหมาย 4:3</figcaption></figure>
    <figure><div class="mk-sq"><img src="${c.photo}" alt=""></div><figcaption>รูปย่อ 1:1</figcaption></figure></div></div>`;

/* ---------- the page as it is today ---------- */
const NAV = [['สถานที่และรถ', [['จุดหมาย', 8, true], ['ประเภทรถ', 7], ['รุ่นรถ', 18], ['บริการของร้าน', 12]]],
  ['การจองและทริป', [['เหตุผลยกเลิกการจอง', 7], ['เอกสารที่ตรวจตอนส่งมอบรถ', 5], ['หมวดทริป', 5]]],
  ['ร้านและใบสมัคร', [['เหตุผลไม่อนุมัติใบสมัคร', 7], ['เหตุผลปิดร้าน', 5], ['ช่องทางติดต่อร้าน', 5], ['ธนาคาร', 15]]],
  ['ลูกค้าและเรื่องร้องเรียน', [['ประเภทเรื่องร้องเรียน', 7], ['ผลสรุปเรื่องร้องเรียน', 5]]],
  ['เนื้อหาและโฆษณา', [['หมวดคำถามที่พบบ่อย', 4], ['หมวดข้อเสนอของผู้สนับสนุน', 4]]]];
const field = (label, v, { ro = false, hint = '' } = {}) => C.field(label, `<input class="gk-input" value="${esc(v)}"${ro ? ' readonly' : ''}>`, hint);
const FIXED = 'ตั้งตอนสร้าง เปลี่ยนไม่ได้ (โค้ดหรือ URL อ้างอยู่)';
const fields = (c) => `
  ${field('รหัส (a–z 2–10 ตัว)', c.code, { ro: true, hint: FIXED })}${field('ส่วนของ URL เช่น chiang-mai', c.slug, { ro: true, hint: FIXED })}
  ${field('ชื่อภาษาไทย', c.nameTh)}${field('ชื่อภาษาอังกฤษ', c.nameEn)}${field('ชื่อภาษาจีน (ไม่บังคับ)', c.nameZh)}
  ${field('จุดอ้างอิงระยะทาง (ไทย) เช่น ประตูท่าแพ', c.centreNameTh)}${field('จุดอ้างอิงระยะทาง (อังกฤษ)', c.centreNameEn)}
  ${field('ละติจูด (5–21)', c.lat)}${field('ลองจิจูด (97–106)', c.lng)}
  ${C.field('เป็นเกาะ (ใช้คำว่า "บน" แทน "ใน")', C.select([['true', 'ใช่'], ['false', 'ไม่ใช่']], String(c.isIsland)))}${field('ลำดับการแสดง', c.sortOrder)}
  <label class="gk-field cn-cat__why"><span>เหตุผลที่แก้ (บันทึกในประวัติการแก้ไข)</span><input class="gk-input" placeholder="เช่น ลูกค้าถามบ่อย ปรับคำให้เข้าใจง่าย"></label>
  <div class="cn-cat__wide cn-cat__acts">${C.btn('ยกเลิก', { size: 'sm' })}${C.btn('บันทึก', { size: 'sm', variant: 'primary' })}</div>`;
const picBox = (c) => `<div class="mk-box"><div class="mk-box__h">${ic('image')}<span>รูปปกของจุดหมาย</span><span class="mk-new">ใหม่</span></div><div class="mk-box__two">${pic(c)}${crops(c)}</div></div>`;

const editRow = (c) => `<tr class="cn-lists__edit"><td colspan="6">${
  o === 'A' ? `<form class="cn-cat__form"><div class="cn-cat__wide">${picBox(c)}</div>${fields(c)}</form>`
  : o === 'B' ? `<div class="mk-split">${picBox(c)}<form class="cn-cat__form">${fields(c)}</form></div>`
  : `<div class="mk-photo-row"><div class="mk-box"><div class="mk-box__h">${ic('image')}<span>รูปปกของ${esc(c.nameTh)}</span><span class="mk-new">ใหม่</span></div>${pic(c)}</div>
      <div class="mk-box">${crops(c)}</div><div class="mk-photo-row__foot">${C.btn('ปิด', { size: 'sm' })}</div></div>`}</td></tr>`;

const thumb = (c) => (o === 'C'
  ? `<button type="button" class="mk-th ${c === OPEN ? 'is-on' : ''}" title="เปลี่ยนรูปปก"><img src="${c.photo}" alt=""><span class="mk-th__pen">${ic('edit')}</span></button>`
  : `<span class="mk-th"><img src="${c.photo}" alt=""></span>`);
const nameCell = (c) => { const t = `<b>${esc(c.nameTh)}</b><br><small class="cn-muted">${esc(c.nameEn)} · ${esc(c.nameZh)}</small>`; return o === 'A' ? t : `<div class="mk-name">${thumb(c)}<div>${t}</div></div>`; };
const row = (c) => `<tr><td class="cn-lists__name">${nameCell(c)}</td>
  <td data-l="รหัส / URL"><code>${c.code}</code><br><small class="cn-muted">/rent/${c.slug}</small></td>
  <td data-l="จุดอ้างอิงระยะทาง">${esc(c.centreNameTh)}<br><small class="cn-muted">${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}${c.isIsland ? ' · เกาะ' : ''}</small></td>
  <td class="cn-num" data-l="ร้านที่ใช้">${c.used}</td><td>${C.tag('ใช้งาน', 'good')}</td>
  <td><div class="cn-cat__acts">${C.btn('แก้ไข', { size: 'sm', icon: 'edit' })}${C.btn('ปิดใช้งาน', { size: 'sm', variant: 'ghost', attrs: 'disabled' })}</div></td></tr>${c === OPEN ? editRow(c) : ''}`;

const page = `<div class="cn-lists-wrap"><div class="gk-card cn-lists">
  <aside class="cn-lists__side"><div class="cn-lists__find"><input class="gk-input" type="search" placeholder="ค้นรายการหรือตัวเลือก เช่น กสิกร"></div><nav>
    ${NAV.map(([g, items]) => `<h3 class="cn-lists__group">${g}</h3>${items.map(([l, n, on]) => `<button type="button" class="cn-lists__item"${on ? ' aria-current="true"' : ''}><span>${l}</span><small>${n}</small></button>`).join('')}`).join('')}</nav></aside>
  <div class="cn-lists__pick">${C.select(NAV.flatMap(([, items]) => items.map(([l]) => [l, l])), 'จุดหมาย')}</div>
  <section class="cn-lists__main">
    <header class="cn-lists__head"><div><h2 class="cn-h3">จุดหมาย</h2><p class="cn-muted">ใช้ที่ ค้นหา หน้าเมือง และหน้าสมัครร้าน</p></div>${C.btn('เพิ่มจุดหมาย', { variant: 'primary', size: 'sm', icon: 'plus' })}</header>
    <div class="gk-table-wrap"><table class="gk-table cn-cat__table"><thead><tr><th>ชื่อ</th><th>รหัส / URL</th><th>จุดอ้างอิงระยะทาง</th><th class="cn-num">ร้านที่ใช้</th><th>สถานะ</th><th></th></tr></thead>
      <tbody>${CITIES.map(row).join('')}</tbody></table></div>
  </section></div></div>`;

/* the field's three states, the same in every option */
const NEW = { nameTh: 'หัวหิน', credit: '', photo: '' };
const states = `<p class="mk-h">${ic('layers')} ช่องรูปมี 3 สถานะ (เหมือนกันทุกแบบ)</p>
  <div class="mk-states">
    <div class="mk-box"><h4>1 · รูปเริ่มต้น (8 จุดหมายวันนี้)</h4>${pic(OPEN, 'seed', { help: false })}</div>
    <div class="mk-box"><h4>2 · หลังทีมงานอัปโหลดรูปเอง</h4>${pic(OPEN, 'own', { src: '/photos/places/cnx-2.jpg', help: false })}</div>
    <div class="mk-box"><h4>3 · จุดหมายใหม่ที่ยังไม่มีรูป</h4>${pic(NEW, 'none', { help: false })}</div>
  </div>`;

document.getElementById('app').innerHTML = `<main class="mk ${phone ? 'phone' : ''}">
  <span class="mk__tag">${OPT.tag}</span>
  <h1 class="mk__title">${OPT.title}</h1>
  <p class="mut">${OPT.sub}</p>
  <p class="mk-h">${ic('layers')} หลังบ้าน › ข้อมูลกลาง › รายการตัวเลือก › จุดหมาย · กำลัง${o === 'C' ? 'เปลี่ยนรูป' : 'แก้ไข'}เชียงใหม่</p>
  ${page}
  ${states}
</main>`;

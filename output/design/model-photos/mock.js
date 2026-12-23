/* Mockup · the photos of a bike model, edited in หลังบ้าน › รายการตัวเลือก › รุ่นรถ (src/apps/admin/pages/catalog.js).
   Today the page says "รูปของรุ่นรถยังแก้ในหน้านี้ไม่ได้": a model's photos are the rows of catalog.bike_model_photos,
   seeded from Wikimedia Commons (two each, MT-03 has one), and the site still reads them from the files it ships with.
   The list keeps what the destinations got (แบบ B in output/design/city-photos): a small photo in each row, and the
   photos beside the fields in the edit row. What is open here is how several photos of one model are shown and changed.
   ?o=1|2|3, &phone for 375 px.
   1: one photo large with the others in a strip under it; the buttons work on the photo that is picked.
   2: every photo is a tile with its own buttons, two across, beside the fields.
   3: the tiles in their own full-width row above the fields.
   The rows are the 18 real models with their real photos and how many shop lines use each (the local database).
   The "uploaded" photo in the states strip stands in for a real one. */
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '/src/styles.css';
import * as C from '@gecko-ui-kit/components';

const q = new URLSearchParams(location.search), o = q.get('o') || '1', phone = q.has('phone');
const ic = (n) => C.icon(n), esc = C.esc;
const MAX = 4;

const GEAR = { auto: 'ออโต้', semi: 'กึ่งออโต้', manual: 'เกียร์ธรรมดา' };
const TYPES = ['สกู๊ตเตอร์', 'บิ๊กสกู๊ตเตอร์', 'รถครอบครัว', 'คลาสสิก', 'เนคเก็ต', 'สปอร์ต', 'แอดเวนเจอร์'];
/* code, name, type, cc, gear, tank, seats, big bike licence, shop lines, photos [width × height, credit] */
const MODELS = [
  ['scoopy', 'Honda Scoopy i', 'สกู๊ตเตอร์', 110, 'auto', 4.2, 2, false, 8, [['960 × 960', 'MoCars · CC0'], ['960 × 945', 'オーバードライブ83 · CC BY-SA 4.0']]],
  ['zoomerx', 'Honda Zoomer-X', 'สกู๊ตเตอร์', 110, 'auto', 4.5, 2, false, 2, [['960 × 720', 'CNS Images · CC0'], ['960 × 720', 'Supportasiaster · CC BY-SA 3.0']]],
  ['click125', 'Honda Click 125i', 'สกู๊ตเตอร์', 125, 'auto', 5.5, 2, false, 10, [['960 × 901', 'オーバードライブ83 · CC BY-SA 4.0'], ['960 × 966', 'オーバードライブ83 · CC BY-SA 4.0']]],
  ['filano', 'Yamaha Grand Filano', 'สกู๊ตเตอร์', 125, 'auto', 4.4, 2, false, 5, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 960', 'Chanokchon · CC BY-SA 4.0']]],
  ['click160', 'Honda Click 160', 'สกู๊ตเตอร์', 160, 'auto', 5.5, 2, false, 5, [['960 × 837', 'Chanokchon · CC BY-SA 4.0'], ['960 × 949', 'Chanokchon · CC BY-SA 4.0']]],
  ['nmax155', 'Yamaha NMAX 155', 'บิ๊กสกู๊ตเตอร์', 155, 'auto', 7.1, 2, false, 6, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 948', 'オーバードライブ83 · CC BY-SA 4.0']]],
  ['adv160', 'Honda ADV 160', 'บิ๊กสกู๊ตเตอร์', 160, 'auto', 8.1, 2, false, 6, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 540', 'Firzafp · CC BY-SA 4.0']]],
  ['pcx160', 'Honda PCX 160', 'บิ๊กสกู๊ตเตอร์', 160, 'auto', 8.1, 2, false, 10, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 724', 'Dinkun Chen · CC BY-SA 4.0']]],
  ['xmax300', 'Yamaha XMAX 300', 'บิ๊กสกู๊ตเตอร์', 300, 'auto', 13, 2, false, 4, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 960', 'Chanokchon · CC BY-SA 4.0']]],
  ['forza350', 'Honda Forza 350', 'บิ๊กสกู๊ตเตอร์', 350, 'auto', 11.7, 2, false, 4, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 960', 'Chanokchon · CC BY-SA 4.0']]],
  ['supercub', 'Honda Super Cub', 'รถครอบครัว', 110, 'semi', 4, 2, false, 1, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 960', 'Chanokchon · CC BY-SA 4.0']]],
  ['wave110', 'Honda Wave 110i', 'รถครอบครัว', 110, 'semi', 4, 2, false, 2, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 720', 'BlackFly · CC BY-SA 4.0']]],
  ['vespa', 'Vespa Sprint 150', 'คลาสสิก', 150, 'auto', 8, 2, false, 3, [['960 × 720', 'redfox (pixnio) · CC0'], ['960 × 731', 'MotorideSA · CC BY-SA 4.0']]],
  ['xsr155', 'Yamaha XSR 155', 'คลาสสิก', 155, 'manual', 10, 2, false, 3, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 540', 'Firzafp · CC BY 4.0']]],
  ['mt03', 'Yamaha MT-03', 'เนคเก็ต', 321, 'manual', 14, 2, false, 2, [['960 × 640', 'PekePON · CC BY-SA 4.0']]],
  ['ninja400', 'Kawasaki Ninja 400', 'สปอร์ต', 399, 'manual', 14, 2, false, 1, [['960 × 674', 'Rikita · CC BY-SA 4.0'], ['960 × 720', 'Kidfly182 · CC BY-SA 4.0']]],
  ['crf300l', 'Honda CRF300L', 'แอดเวนเจอร์', 286, 'manual', 7.8, 2, false, 2, [['960 × 960', 'Chanokchon · CC BY-SA 4.0'], ['960 × 720', 'Chanokchon · CC BY-SA 4.0']]],
  ['cb500x', 'Honda CB500X', 'แอดเวนเจอร์', 471, 'manual', 17.7, 2, true, 2, [['960 × 680', 'Wikisympathisant · CC BY-SA 4.0'], ['960 × 720', 'Blacktav · CC BY-SA 4.0']]],
].map(([code, name, type, cc, gear, tank, seats, big, used, shots]) =>
  ({ code, name, type, cc, gear, tank, seats, big, used, photos: shots.map(([size, credit], i) => ({ src: `/photos/models/${code}-${i + 1}.jpg`, size, credit, state: 'seed' })) }));
const OPEN = MODELS[0];   // the row being edited in the picture: Honda Scoopy i
OPEN.descriptionTh = 'เบา คล่อง เหมาะกับมือใหม่และขี่ในเมือง';

const OPT = {
  1: { tag: 'แบบ 1 · รูปใหญ่ + แถบรูปย่อ', title: 'เหมือนช่องรูปของจุดหมาย เพิ่มแถบรูปย่อให้เลือกรูป',
    sub: 'กด แก้ไข ฟอร์มเปิดใต้แถว รูปอยู่ซ้าย ช่องข้อมูลอยู่ขวาเหมือนจุดหมาย · เห็นรูปที่เลือกขนาดใหญ่ พร้อมตัวอย่างว่าหน้าเว็บตัดรูปอย่างไร · กดรูปย่อเพื่อเลือกรูป แล้วปุ่ม เปลี่ยนรูปนี้ / ลบรูปนี้ ทำกับรูปที่เลือก · ช่อง + ไว้เพิ่มรูป · ตรวจคุณภาพรูปได้ง่ายสุด แต่ต้องเลือกรูปก่อนจึงจะกดเปลี่ยนหรือลบ' },
  2: { tag: 'แบบ 2 · ทุกรูปเป็นช่อง มีปุ่มของตัวเอง', title: 'เห็นทุกรูปของรุ่นพร้อมกัน แต่ละรูปมีปุ่มเปลี่ยนและลบ',
    sub: 'กด แก้ไข ฟอร์มเปิดใต้แถว รูปอยู่ซ้าย ช่องข้อมูลอยู่ขวาเหมือนจุดหมาย · รูปเรียงเป็นช่อง 2 คอลัมน์ ใต้แต่ละรูปมีปุ่ม เปลี่ยน และ ลบ ของรูปนั้น ช่องสุดท้ายไว้เพิ่มรูป · กดน้อยสุด ไม่ต้องเลือกรูปก่อน แต่รูปเล็กกว่าและไม่มีตัวอย่างการตัดรูป' },
  3: { tag: 'แบบ 3 · แถวรูปเต็มความกว้างเหนือฟอร์ม', title: 'รูปทั้ง 4 ช่องเรียงแถวเดียวอยู่เหนือช่องข้อมูล',
    sub: 'กด แก้ไข ฟอร์มเปิดใต้แถว แถวรูปอยู่บนสุดเต็มความกว้าง 4 ช่องเรียงกัน แต่ละรูปมีปุ่มของตัวเอง ช่องที่ว่างกดเพื่อเพิ่มรูป · ช่องข้อมูลอยู่ใต้รูปเต็มความกว้างเหมือนวันนี้ · รูปใหญ่และเห็นครบ มีตัวอย่างการตัดรูป แต่ต่างจากหน้าจุดหมาย (รูปอยู่ข้างฟอร์ม) และต้องเลื่อนลงไปหาช่องข้อมูล' },
}[o];

/* ---------- the new part ---------- */
const HINT = 'แนวนอนหรือจัตุรัส JPG PNG หรือ WebP · อย่างน้อย 960 × 720 px · ไม่เกิน 5 MB';
const HELP = `ใส่ได้ ${MAX} รูปต่อรุ่น · ใช้รูปที่ทีมงานถ่ายเองหรือมีสิทธิ์ใช้ · ระบบย่อและลบข้อมูลตำแหน่งในไฟล์ให้ · รูปขึ้นหน้าเว็บทันทีที่อัปโหลดเสร็จ`;
const UP = { src: '/photos/models/pcx160-2.jpg', size: '1600 × 1207', credit: '', state: 'own' };   // stands in for a photo the team uploaded
const head = (m, isNew = true) => `<h4 class="cn-cph__h">${ic('image')}<span>รูปของรุ่นรถ</span><small class="mk-count">${m.photos.length} จาก ${MAX} รูป</small>${isNew ? '<span class="mk-new">ใหม่</span>' : ''}</h4>`;
const stateTag = (p) => (p.state === 'own' ? C.tag('รูปที่ทีมงานอัปโหลด', 'good') : C.tag('รูปเริ่มต้น', ''));
const stateLine = (p) => (p.state === 'own' ? `Wanida S. · 21 ธ.ค. 2026 · ${p.size} px` : `ภาพ: ${p.credit} · ${p.size} px`);
const crops = (p) => `<div class="gk-field"><span>ตัวอย่างการตัดรูปในหน้าเว็บ</span><div class="mk-crops">
    <figure><div class="mk-crop"><img src="${p.src}" alt=""></div><figcaption>ผลการค้นหา 1:1</figcaption></figure>
    <figure><div class="mk-crop mk-crop--43"><img src="${p.src}" alt=""></div><figcaption>หน้าร้านและรายการจอง 4:3</figcaption></figure></div></div>`;

/* 1: the picked photo large, the strip under it. at: which photo is picked; reset: the starting photos can come back */
const box1 = (m, { at = 0, help = true, crop = true, reset = false, isNew = true } = {}) => {
  const p = m.photos[at], n = m.photos.length;
  return `${head(m, isNew)}<div class="cn-cph__two"><div class="cn-cph__pic">
      <div><div class="cn-cph__img${p ? ' has' : ''}">${p ? `<img src="${p.src}" alt="">` : `${ic('image')}<small>ลากไฟล์มาวาง หรือกดเลือกรูป</small>`}</div>
        <div class="mk-strip">${m.photos.map((x, i) => `<button type="button" class="mk-st${i === at ? ' is-on' : ''}" title="รูปที่ ${i + 1}"><img src="${x.src}" alt=""></button>`).join('')}
          ${n < MAX ? `<button type="button" class="mk-st mk-st--add" title="เพิ่มรูป">${ic('plus')}</button>` : ''}</div></div>
      <div class="cn-cph__side"><div class="cn-cph__now">${p ? `<span class="mk-which">รูปที่ ${at + 1} จาก ${n}</span>${stateTag(p)}<small class="cn-muted">${esc(stateLine(p))}</small>`
          : `${C.tag('ยังไม่มีรูป', 'warn')}<small class="cn-muted">หน้าเว็บใช้ภาพวาดแทน</small>`}</div>
        <small class="cn-muted">${HINT}</small>
        <div class="cn-cph__btns">${p ? `${C.btn('เปลี่ยนรูปนี้', { size: 'sm', icon: 'image' })}${C.btn('ลบรูปนี้', { size: 'sm', variant: 'ghost' })}` : C.btn('เลือกรูป', { size: 'sm', icon: 'image' })}
          ${reset ? C.btn('กลับไปใช้รูปเริ่มต้น', { size: 'sm', variant: 'ghost' }) : ''}</div>
        ${help ? `<small class="cn-cph__help">${ic('info')}<span>${HELP}</span></small>` : ''}</div></div>
    ${p && crop ? crops(p) : ''}</div>`;
};
/* 2 and 3: a tile for each photo, then the empty places */
const tile = (p, i) => `<figure class="mk-tile"><div class="mk-tile__img"><img src="${p.src}" alt=""><i class="mk-n">${i + 1}</i></div>
    <figcaption>${stateTag(p)}<small title="${esc(stateLine(p))}">${esc(p.state === 'own' ? 'Wanida S. · 21 ธ.ค. 2026' : p.credit)}</small></figcaption>
    <div class="mk-tile__btns">${C.btn('เปลี่ยน', { size: 'sm' })}${C.btn('ลบ', { size: 'sm', variant: 'ghost' })}</div></figure>`;
const add = (left) => `<button type="button" class="mk-add">${ic('plus')}<b>เพิ่มรูป</b><span>ใส่ได้อีก ${left} รูป</span></button>`;
const tiles = (m, every = false) => { const n = m.photos.length; return `<div class="mk-tiles">${m.photos.map(tile).join('')}${n < MAX ? add(MAX - n) : ''}${every ? Array.from({ length: Math.max(0, MAX - n - 1) }, () => '<span></span>').join('') : ''}</div>`; };
const box2 = (m) => `${head(m)}${tiles(m)}<small class="cn-muted">${HINT}</small><small class="cn-cph__help">${ic('info')}<span>${HELP}</span></small>`;
const box3 = (m) => `${head(m)}${tiles(m, true)}<div class="mk-wide__foot"><div class="cn-cph__side"><small class="cn-muted">${HINT}</small><small class="cn-cph__help">${ic('info')}<span>${HELP}</span></small></div>${crops(m.photos[0])}</div>`;

/* ---------- the page as it is today ---------- */
const NAV = [['สถานที่และรถ', [['จุดหมาย', 8], ['ประเภทรถ', 7], ['รุ่นรถ', 18, true], ['บริการของร้าน', 12]]],
  ['การจองและทริป', [['เหตุผลยกเลิกการจอง', 7], ['เอกสารที่ตรวจตอนส่งมอบรถ', 5], ['หมวดทริป', 5]]],
  ['ร้านและใบสมัคร', [['เหตุผลไม่อนุมัติใบสมัคร', 7], ['เหตุผลปิดร้าน', 5], ['ช่องทางติดต่อร้าน', 5], ['ธนาคาร', 15]]],
  ['ลูกค้าและเรื่องร้องเรียน', [['ประเภทเรื่องร้องเรียน', 7], ['ผลสรุปเรื่องร้องเรียน', 5]]],
  ['เนื้อหาและโฆษณา', [['หมวดคำถามที่พบบ่อย', 4], ['หมวดข้อเสนอของผู้สนับสนุน', 4]]]];
const field = (label, v, { ro = false, hint = '' } = {}) => C.field(label, `<input class="gk-input" value="${esc(v ?? '')}"${ro ? ' readonly' : ''}>`, hint);
const area = (label, v) => C.field(label, `<textarea class="gk-input" rows="2">${esc(v ?? '')}</textarea>`);
const fields = (m) => `
  ${field('รหัส เช่น click125', m.code, { ro: true, hint: 'ตั้งตอนสร้าง เปลี่ยนไม่ได้ (โค้ดหรือ URL อ้างอยู่)' })}${field('ชื่อรุ่น เช่น Honda Click 125i', m.name)}
  ${C.field('ประเภทรถ', C.select(TYPES.map((t) => [t, t]), m.type))}${field('ขนาดเครื่องยนต์ (cc) · เกิน 400cc ต้องใช้ใบขับขี่บิ๊กไบค์', m.cc)}
  ${C.field('ระบบเกียร์', C.select(Object.entries(GEAR), m.gear))}${field('ความจุถังน้ำมัน (ลิตร ไม่บังคับ)', m.tank)}${field('จำนวนที่นั่ง', m.seats)}
  ${area('คำอธิบาย (ไทย)', m.descriptionTh)}${area('คำอธิบาย (อังกฤษ)', m.descriptionEn)}
  <label class="gk-field cn-cat__why"><span>เหตุผลที่แก้ (บันทึกในประวัติการแก้ไข)</span><input class="gk-input" placeholder="เช่น ลูกค้าถามบ่อย ปรับคำให้เข้าใจง่าย"></label>
  <div class="cn-cat__wide cn-cat__acts">${C.btn('ยกเลิก', { size: 'sm' })}${C.btn('บันทึก', { size: 'sm', variant: 'primary' })}</div>`;

const editRow = (m) => `<tr class="cn-lists__edit"><td colspan="6">${
  o === '3' ? `<form class="cn-cat__form mk-wide"><div class="cn-cat__wide"><div class="cn-cph">${box3(m)}</div></div>${fields(m)}</form>`
  : `<div class="cn-cph__split"><div class="cn-cph">${o === '2' ? box2(m) : box1(m)}</div><form class="cn-cat__form">${fields(m)}</form></div>`}</td></tr>`;

const thumb = (m) => `<span class="cn-cph__th"><img src="${m.photos[0].src}" alt=""><i class="mk-n" title="${m.photos.length} รูป">${m.photos.length}</i></span>`;
const row = (m) => `<tr data-id="${m.code}"><td class="cn-lists__name"><div class="cn-cph__name">${thumb(m)}<div><b>${esc(m.name)}</b><br><small class="cn-muted"><code>${m.code}</code> · ${esc(m.type)}</small></div></div></td>
  <td data-l="เครื่อง">${m.cc} cc · ${GEAR[m.gear]}${m.big ? `<br>${C.tag('ใบขับขี่บิ๊กไบค์', 'warn')}` : ''}</td>
  <td data-l="ถัง · ที่นั่ง">${m.tank} ลิตร · ${m.seats} ที่นั่ง</td>
  <td class="cn-num" data-l="รายการรถของร้านที่ใช้">${m.used}</td><td>${C.tag('ใช้งาน', 'good')}</td>
  <td><div class="cn-cat__acts">${C.btn('แก้ไข', { size: 'sm', icon: 'edit' })}${C.btn('ปิดใช้งาน', { size: 'sm', variant: 'ghost', attrs: 'disabled' })}</div></td></tr>${m === OPEN ? editRow(m) : ''}`;

const page = `<div class="cn-lists-wrap"><div class="gk-card cn-lists">
  <aside class="cn-lists__side"><div class="cn-lists__find"><input class="gk-input" type="search" placeholder="ค้นรายการหรือตัวเลือก เช่น กสิกร"></div><nav>
    ${NAV.map(([g, items]) => `<h3 class="cn-lists__group">${g}</h3>${items.map(([l, n, on]) => `<button type="button" class="cn-lists__item"${on ? ' aria-current="true"' : ''}><span>${l}</span><small>${n}</small></button>`).join('')}`).join('')}</nav></aside>
  <div class="cn-lists__pick">${C.select(NAV.flatMap(([, items]) => items.map(([l]) => [l, l])), 'รุ่นรถ')}</div>
  <section class="cn-lists__main">
    <header class="cn-lists__head"><div><h2 class="cn-h3">รุ่นรถ</h2><p class="cn-muted">ใช้ที่ รายการรถของร้าน และหน้าร้าน</p></div>${C.btn('เพิ่มรุ่นรถ', { variant: 'primary', size: 'sm', icon: 'plus' })}</header>
    <div class="gk-table-wrap"><table class="gk-table cn-cat__table"><thead><tr><th>รุ่น</th><th>เครื่อง</th><th>ถัง · ที่นั่ง</th><th class="cn-num">รายการรถของร้านที่ใช้</th><th>สถานะ</th><th></th></tr></thead>
      <tbody>${(phone ? MODELS.slice(0, 4) : MODELS).map(row).join('')}</tbody></table></div>
    ${phone ? `<p class="cn-muted cn-lists__hint">… อีก ${MODELS.length - 4} รุ่น (ดูครบทั้ง ${MODELS.length} รุ่นในภาพจอใหญ่)</p>` : ''}
  </section></div></div>`;

/* the states of the photos, the same in every option (drawn as แบบ 1) */
const st = (title, m, opts) => `<div><h4>${title}</h4><div class="cn-cph" style="margin-top:8px">${box1(m, { help: false, crop: false, isNew: false, ...opts })}</div></div>`;
const states = `<p class="mk-h">${ic('layers')} สถานะของรูป (เหมือนกันทุกแบบ วาดด้วยแบบ 1)</p>
  <div class="mk-states">
    ${st('1 · รูปเริ่มต้น (17 รุ่นมี 2 รูป · MT-03 มี 1 รูป)', OPEN)}
    ${st('2 · หลังทีมงานเพิ่มรูปเอง', { photos: [...OPEN.photos, UP] }, { at: 2 })}
    ${st('3 · ลบรูปเริ่มต้นไปแล้ว เอากลับมาได้', { photos: [UP] }, { reset: true })}
    ${st('4 · รุ่นใหม่ที่ยังไม่มีรูป', { photos: [] })}
  </div>`;
const site = `<p class="mk-h">${ic('info')} หลังทำเสร็จ หน้าเว็บจะใช้รูปชุดนี้ (เหมือนกันทุกแบบ)</p>
  <div class="mk-site">
    <div><b>ผลการค้นหาและรายการจอง</b><small>ใช้ 1 รูปของรุ่น ร้านที่มีรุ่นเดียวกันเริ่มจากรูปคนละใบเหมือนวันนี้</small></div>
    <div><b>หน้าร้าน</b><small>เลื่อนดูได้ทุกรูปของรุ่น (สูงสุด ${MAX} รูป)</small></div>
    <div><b>รุ่นที่ไม่มีรูปเลย</b><small>หน้าเว็บใช้ภาพวาดแทนเหมือนวันนี้ · รูปที่ทีมงานอัปโหลดไม่ขึ้นหน้าเครดิตภาพ</small></div>
  </div>`;

document.getElementById('app').innerHTML = `<main class="mk ${phone ? 'phone' : ''}">
  <span class="mk__tag">${OPT.tag}</span>
  <h1 class="mk__title">${OPT.title}</h1>
  <p class="mut">${OPT.sub}</p>
  <p class="mk-h">${ic('layers')} หลังบ้าน › ข้อมูลกลาง › รายการตัวเลือก › รุ่นรถ · กำลังแก้ไข Honda Scoopy i · ทุกแถวมีรูปย่อและจำนวนรูปเหมือนกันทั้ง 3 แบบ</p>
  ${page}
  ${phone ? `<p class="mut">สถานะของรูปและการใช้รูปในหน้าเว็บ ดูในภาพจอใหญ่</p>` : `${states}${site}`}
</main>`;

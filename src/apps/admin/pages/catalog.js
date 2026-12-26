/* หลังบ้าน › รายการตัวเลือก (mockup B in output/design/master-lists): every list shops, travellers and the team pick
   from, in two panes — the lists on the left, the chosen one on the right, edited in its row (nothing opens over it).
   Two kinds of list:
   - the catalog tables (cities, bike types, bike models, shop facilities): a row shops still use cannot be archived;
   - the choices (catalog.choices, 0062): reasons, banks, complaint kinds… dragged into order; a row the code reads
     (isSystem) cannot be archived, and a row in use can (old records keep its name).
   Admins change them with a reason (the change history); a code (and a city's slug, which URLs carry) stays as created.
   A destination's cover photo (0076, แบบ B in output/design/city-photos): a small one in each row, and in the edit row a
   photo box beside the fields. A file goes up as soon as it is picked, apart from the form's บันทึก.
   A bike model's photos (0077, แบบ 1 in output/design/model-photos): the same box with up to four photos: the picked one
   large, the others in a strip under it, and the buttons work on the picked one. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, problem, who } from '../lib.js';
import { esc, icon } from '../../../ui.js';

const GEAR = [['auto', 'ออโต้'], ['semi', 'กึ่งออโต้'], ['manual', 'เกียร์ธรรมดา']];
const when = (d) => (d ? new Date(d).toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/* ---------- a destination's cover photo ---------- */
const PHOTO_MB = 5;
const PHOTO_HINT = `แนวนอน JPG PNG หรือ WebP · อย่างน้อย 1200 × 800 px · ไม่เกิน ${PHOTO_MB} MB`;
const PHOTO_HELP = 'ใช้รูปที่ทีมงานถ่ายเองหรือมีสิทธิ์ใช้ · ระบบย่อและลบข้อมูลตำแหน่งในไฟล์ให้ · รูปขึ้นหน้าเว็บทันทีที่อัปโหลดเสร็จ';
const PHOTO_SAY = { not_an_image: 'ไฟล์นี้ไม่ใช่รูป ใช้ JPG PNG หรือ WebP', image_too_small: 'รูปเล็กเกินไป ต้องอย่างน้อย 1200 × 800 px', not_landscape: 'รูปปกต้องเป็นแนวนอน',
  file_too_large: `ไฟล์ใหญ่เกินไป (ไม่เกิน ${PHOTO_MB} MB)`, no_file: 'ไม่พบไฟล์รูป ลองเลือกใหม่', no_storage: 'ยังไม่ได้ตั้งที่เก็บไฟล์ของเซิร์ฟเวอร์', unchanged: 'รูปนี้เป็นรูปปกอยู่แล้ว' };
const thumb = (r) => `<span class="cn-cph__th${r.photo ? '' : ' is-none'}" data-thumb${r.photo ? '' : ' title="ยังไม่มีรูปปก"'}>${r.photo ? `<img src="${esc(r.photo.url)}" alt="" loading="lazy">` : icon('image')}</span>`;
/* the box in the edit row: the photo, where it came from, and how the site's cards cut it */
const photoBox = (r) => {
  const p = r.photo;
  const now = !p ? `${C.tag('ยังไม่มีรูป', 'warn')}<small class="cn-muted">หน้าเว็บใช้ภาพวาดแทน</small>`
    : p.own ? `${C.tag('รูปที่ทีมงานอัปโหลด', 'good')}<small class="cn-muted">${esc([p.by, when(p.at), `${p.width} × ${p.height} px`].filter(Boolean).join(' · '))}</small>`
    : `${C.tag('รูปเริ่มต้น', '')}${p.credit ? `<small class="cn-muted">ภาพ: ${esc(p.credit)}</small>` : ''}`;
  const crop = (lg, cap) => `<figure><div class="cn-cph__crop${lg ? ' cn-cph__crop--lg' : ''}"><img src="${esc(p.url)}" alt=""><b>${esc(r.nameTh)}</b></div><figcaption>${cap}</figcaption></figure>`;
  return `<h4 class="cn-cph__h">${icon('image')}<span>รูปปกของจุดหมาย</span></h4>
    <div class="cn-cph__two"><div class="cn-cph__pic">
      <div class="cn-cph__img${p ? ' has' : ''}" data-drop>${p ? `<img src="${esc(p.url)}" alt="รูปปกของ${esc(r.nameTh)}">` : `${icon('image')}<small>ลากไฟล์มาวาง หรือกดเลือกรูป</small>`}</div>
      <div class="cn-cph__side"><div class="cn-cph__now">${now}</div><small class="cn-muted">${PHOTO_HINT}</small>
        <div class="cn-cph__btns">${C.btn(p ? 'เปลี่ยนรูป' : 'เลือกรูป', { size: 'sm', icon: 'image', attrs: 'data-pick' })}${p?.own ? C.btn(p.canReset ? 'กลับไปใช้รูปเริ่มต้น' : 'ลบรูป', { size: 'sm', variant: 'ghost', attrs: 'data-unpic' }) : ''}</div>
        <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-file>
        <small class="cn-cph__help">${icon('info')}<span>${PHOTO_HELP}</span></small></div></div>
    ${p ? `<div class="gk-field"><span>ตัวอย่างการตัดรูปในหน้าเว็บ</span><div class="cn-cph__crops">${crop(true, 'หน้าแรก การ์ดใหญ่ 2:1')}${crop(false, 'หน้าแรกและคู่มือจุดหมาย 4:3')}</div></div>` : ''}</div>`;
};

/* ---------- a bike model's photos ---------- */
const MODEL_HINT = `แนวนอนหรือจัตุรัส JPG PNG หรือ WebP · อย่างน้อย 960 × 720 px · ไม่เกิน ${PHOTO_MB} MB`;
const MODEL_SAY = { ...PHOTO_SAY, image_too_small: 'รูปเล็กเกินไป ต้องอย่างน้อย 960 × 720 px', portrait: 'รูปรุ่นรถต้องเป็นแนวนอนหรือจัตุรัส', too_many: 'รุ่นนี้มีรูปครบแล้ว เปลี่ยนหรือลบรูปเดิมก่อน',
  unchanged: 'รุ่นนี้มีรูปนี้อยู่แล้ว', changed: 'มีคนเปลี่ยนหรือลบรูปนี้ไปก่อนแล้ว แสดงรูปชุดล่าสุดให้แล้ว', not_found: 'มีคนเปลี่ยนหรือลบรูปนี้ไปก่อนแล้ว แสดงรูปชุดล่าสุดให้แล้ว' };
const modelThumb = (r) => { const n = r.photos?.length || 0;
  return `<span class="cn-cph__th${n ? '' : ' is-none'}" data-thumb title="${n ? `${n} รูป` : 'ยังไม่มีรูป'}">${n ? `<img src="${esc(r.photos[0].url)}" alt="" loading="lazy"><i class="cn-cph__n">${n}</i>` : icon('image')}</span>`; };
/* the box in the edit row. at: the photo that is picked (the large one, and the one the buttons work on) */
const modelBox = (r, at) => {
  const ps = r.photos || [], n = ps.length, max = r.maxPhotos || 4, p = ps[at], size = p ? `${p.width} × ${p.height} px` : '';
  const now = !p ? `${C.tag('ยังไม่มีรูป', 'warn')}<small class="cn-muted">หน้าเว็บใช้ภาพวาดแทน</small>`
    : `<b>รูปที่ ${at + 1} จาก ${n}</b>${p.own ? C.tag('รูปที่ทีมงานอัปโหลด', 'good') : C.tag('รูปเริ่มต้น', '')}<small class="cn-muted">${esc((p.own ? [p.by, when(p.at), size] : [p.credit && `ภาพ: ${p.credit}`, size]).filter(Boolean).join(' · '))}</small>`;
  const cut = (wide, cap) => `<figure><div class="cn-cph__cut${wide ? ' cn-cph__cut--43' : ''}"><img src="${esc(p.url)}" alt=""></div><figcaption>${cap}</figcaption></figure>`;
  return `<h4 class="cn-cph__h">${icon('image')}<span>รูปของรุ่นรถ</span><small class="cn-cph__count">${n} จาก ${max} รูป</small></h4>
    <div class="cn-cph__two"><div class="cn-cph__pic">
      <div class="cn-cph__stage"><div class="cn-cph__img${p ? ' has is-still' : ''}" data-drop${p ? '' : ' data-add'}>${p ? `<img src="${esc(p.url)}" alt="รูปที่ ${at + 1} ของ${esc(r.name)}">` : `${icon('image')}<small>ลากไฟล์มาวาง หรือกดเลือกรูป</small>`}</div>
        ${n ? `<div class="cn-cph__strip">${ps.map((x, i) => `<button type="button" class="cn-cph__st" data-at="${i}" aria-pressed="${i === at}" aria-label="รูปที่ ${i + 1}" title="รูปที่ ${i + 1}"><img src="${esc(x.url)}" alt="" loading="lazy"></button>`).join('')}
          ${n < max ? `<button type="button" class="cn-cph__st cn-cph__st--add" data-add aria-label="เพิ่มรูป" title="เพิ่มรูป">${icon('plus')}</button>` : ''}</div>` : ''}</div>
      <div class="cn-cph__side"><div class="cn-cph__now">${now}</div><small class="cn-muted">${MODEL_HINT}</small>
        <div class="cn-cph__btns">${p ? `${C.btn('เปลี่ยนรูปนี้', { size: 'sm', icon: 'image', attrs: 'data-swap' })}${C.btn('ลบรูปนี้', { size: 'sm', variant: 'ghost', attrs: 'data-unpic' })}` : C.btn('เลือกรูป', { size: 'sm', icon: 'image', attrs: 'data-add' })}
          ${r.canResetPhotos ? C.btn('กลับไปใช้รูปเริ่มต้น', { size: 'sm', variant: 'ghost', attrs: 'data-reset' }) : ''}</div>
        <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-file>
        <small class="cn-cph__help">${icon('info')}<span>ใส่ได้ ${max} รูปต่อรุ่น · ${PHOTO_HELP}</span></small></div></div>
    ${p ? `<div class="gk-field"><span>ตัวอย่างการตัดรูปในหน้าเว็บ</span><div class="cn-cph__cuts">${cut(false, 'ผลการค้นหา 1:1')}${cut(true, 'หน้าร้านและรายการจอง 4:3')}</div></div>` : ''}</div>`;
};

/* each kind: its columns in the list, and its form. f: [name, label, kind (text|num|bool|select|area), options] */
const KINDS = {
  cities: {
    label: 'จุดหมาย', one: 'จุดหมาย', usedBy: 'ร้าน',
    cols: [['ชื่อ', (r) => `<div class="cn-cph__name">${thumb(r)}<div><b>${esc(r.nameTh)}</b><br><small class="cn-muted">${esc(r.nameEn)}${r.nameZh ? ` · ${esc(r.nameZh)}` : ''}</small></div></div>`],
      ['รหัส / URL', (r) => `<code>${esc(r.code)}</code><br><small class="cn-muted">/rent/${esc(r.slug)}</small>`],
      ['จุดอ้างอิงระยะทาง', (r) => `${esc(r.centreNameTh)}<br><small class="cn-muted">${Number(r.lat).toFixed(4)}, ${Number(r.lng).toFixed(4)}${r.isIsland ? ' · เกาะ' : ''}</small>`]],
    form: [['code', 'รหัส (a–z 2–10 ตัว)', 'text', { fixed: true, pattern: '[a-z]{2,10}' }], ['slug', 'ส่วนของ URL เช่น chiang-mai', 'text', { fixed: true, pattern: '[a-z0-9]+(-[a-z0-9]+)*' }],
      ['nameTh', 'ชื่อภาษาไทย', 'text'], ['nameEn', 'ชื่อภาษาอังกฤษ', 'text'], ['nameZh', 'ชื่อภาษาจีน (ไม่บังคับ)', 'text', { optional: true }],
      ['centreNameTh', 'จุดอ้างอิงระยะทาง (ไทย) เช่น ประตูท่าแพ', 'text'], ['centreNameEn', 'จุดอ้างอิงระยะทาง (อังกฤษ)', 'text'],
      ['lat', 'ละติจูด (5–21)', 'num', { step: 'any' }], ['lng', 'ลองจิจูด (97–106)', 'num', { step: 'any' }],
      ['isIsland', 'เป็นเกาะ (ใช้คำว่า "บน" แทน "ใน")', 'bool'], ['sortOrder', 'ลำดับการแสดง', 'num', { step: 1 }]],
  },
  'bike-types': {
    label: 'ประเภทรถ', one: 'ประเภทรถ', usedBy: 'รุ่น',
    cols: [['ชื่อ', (r) => `<b>${esc(r.nameTh)}</b><br><small class="cn-muted">${esc(r.nameEn)}</small>`], ['รหัส', (r) => `<code>${esc(r.code)}</code>`],
      ['ไอคอน · ลำดับ', (r) => `${r.icon ? esc(r.icon) : '—'} · ${r.sortOrder}`]],
    form: [['code', 'รหัส เช่น scooter', 'text', { fixed: true, pattern: '[a-z][a-z0-9_]{1,19}' }], ['nameTh', 'ชื่อภาษาไทย', 'text'], ['nameEn', 'ชื่อภาษาอังกฤษ', 'text'],
      ['icon', 'ไอคอน (ชื่อใน Gecko UI Kit ไม่บังคับ)', 'text', { optional: true }], ['sortOrder', 'ลำดับการแสดง', 'num', { step: 1 }]],
  },
  'bike-models': {
    label: 'รุ่นรถ', one: 'รุ่นรถ', usedBy: 'รายการรถของร้าน',
    cols: [['รุ่น', (r) => `<div class="cn-cph__name">${modelThumb(r)}<div><b>${esc(r.name)}</b><br><small class="cn-muted"><code>${esc(r.code)}</code> · ${esc(r.typeName)}</small></div></div>`],
      ['เครื่อง', (r) => `${r.engineCc} cc · ${r.powerKw != null ? `${Number(r.powerKw)} กิโลวัตต์ · ` : ''}${esc((GEAR.find(([g]) => g === r.gear) || [, r.gear])[1])}${r.needsBigBikeLicence ? `<br>${C.tag('ใบขับขี่บิ๊กไบค์', 'warn')}` : ''}`],
      ['ถัง · ที่นั่ง', (r) => `${r.tankLitres != null ? `${r.tankLitres} ลิตร` : '—'} · ${r.seats} ที่นั่ง`]],
    form: [['code', 'รหัส เช่น click125', 'text', { fixed: true, pattern: '[a-z0-9][a-z0-9_]{1,29}' }], ['name', 'ชื่อรุ่น เช่น Honda Click 125i', 'text'],
      ['bikeTypeId', 'ประเภทรถ', 'select'], ['engineCc', 'ขนาดเครื่องยนต์ (cc)', 'num', { step: 1 }],
      ['powerKw', 'กำลังเครื่อง (กิโลวัตต์ ไม่บังคับ)', 'num', { step: 0.01, optional: true, hint: 'ต้องใช้ใบขับขี่บิ๊กไบค์เมื่อ 400 cc ขึ้นไป หรือ 35 กิโลวัตต์ขึ้นไป ระบบคิดให้เองจากสองช่องนี้ · ดูเลขจากเว็บผู้ผลิต ไม่ทราบให้เว้นว่าง · 1 แรงม้า (PS) = 0.7355 กิโลวัตต์' }],
      ['gear', 'ระบบเกียร์', 'select', { options: GEAR }], ['tankLitres', 'ความจุถังน้ำมัน (ลิตร ไม่บังคับ)', 'num', { step: 0.1, optional: true }],
      ['seats', 'จำนวนที่นั่ง', 'num', { step: 1 }], ['descriptionTh', 'คำอธิบาย (ไทย)', 'area', { optional: true }], ['descriptionEn', 'คำอธิบาย (อังกฤษ)', 'area', { optional: true }]],
  },
  facilities: {
    label: 'บริการของร้าน', one: 'บริการ', usedBy: 'ร้าน',
    cols: [['ชื่อ', (r) => `<b>${esc(r.nameTh)}</b><br><small class="cn-muted">${esc(r.nameEn)}</small>`], ['รหัส', (r) => `<code>${esc(r.code)}</code>`],
      ['ตัวกรองยอดนิยม', (r) => (r.isPopularFilter ? C.tag('แสดง', 'good') : '<span class="cn-muted">—</span>')]],
    form: [['code', 'รหัส เช่น delivery', 'text', { fixed: true, pattern: '[a-z][a-z0-9_]{1,29}' }], ['nameTh', 'ชื่อภาษาไทย', 'text'], ['nameEn', 'ชื่อภาษาอังกฤษ', 'text'],
      ['icon', 'ไอคอน (ไม่บังคับ)', 'text', { optional: true }], ['isPopularFilter', 'แสดงใน "ตัวกรองยอดนิยม"', 'bool']],
  },
};
const DEFAULTS = { sortOrder: 0, seats: 2, gear: 'auto', isIsland: false, isPopularFilter: false };
const say = (e) => ({ changed: 'มีคนแก้รายการนี้ไปก่อนแล้ว โหลดใหม่แล้วลองอีกครั้ง', in_use: `ยังมี${e?.body?.used ?? ''} รายการที่ใช้อยู่ ปิดใช้งานไม่ได้`,
  conflict: 'รหัสหรือ URL นี้มีแล้ว', code_taken: 'รหัสนี้มีในรายการแล้ว', system: 'ระบบใช้ตัวเลือกนี้ ปิดใช้งานไม่ได้',
  last_one: 'ต้องเหลือตัวเลือกที่ใช้งานอย่างน้อย 1 ตัว', fixed_list: 'รายการนี้เพิ่มตัวเลือกไม่ได้ แก้ได้แค่ชื่อ', unchanged: 'ค่าเดิม ไม่มีอะไรเปลี่ยน' }[e?.code] || problem(e));

/* the choice lists (catalog.choices, 0062): where each shows, and what its rows carry beyond their names.
   preview: how the name reads where people meet it (an email line), as the admin types */
const AUD = { guest: 'ลูกค้า', shop: 'ร้าน', team: 'ทีมงาน' };
const LISTS = {
  cancel_reason: { label: 'เหตุผลยกเลิกการจอง', one: 'เหตุผล', group: 'booking', where: 'หน้ายกเลิกการจองในหลังบ้าน · อยู่ในอีเมลยกเลิกถึงลูกค้าและร้าน',
    audiences: 'ฝ่ายที่ขอยกเลิกด้วยเหตุผลนี้ได้', preview: (n) => `การจอง 1903.757.952 ถูกยกเลิก · ${n}` },
  handover_doc: { label: 'เอกสารที่ตรวจตอนส่งมอบรถ', one: 'เอกสาร', group: 'booking', where: 'หน้าส่งมอบรถของร้าน · สรุปการส่งมอบในอีเมลลูกค้า' },
  tour_category: { label: 'หมวดทริป', one: 'หมวด', group: 'booking', where: 'ทริปและกิจกรรมของร้าน · ตัวกรองในหน้ากิจกรรม' },
  reject_reason: { label: 'เหตุผลไม่อนุมัติใบสมัคร', one: 'เหตุผล', group: 'shop', where: 'ผลตรวจใบสมัคร · อีเมลผู้สมัคร และหน้าสมัครร้าน',
    detail: 'สิ่งที่ผู้สมัครต้องทำ', preview: (n, d) => (d ? `${n}: ${d}` : n) },
  close_reason: { label: 'เหตุผลปิดร้าน', one: 'เหตุผล', group: 'shop', where: 'ปิดร้านถาวรในหน้าร้าน · อีเมลถึงเจ้าของร้าน', preview: (n) => `ร้านของคุณปิดแล้ว · ${n}` },
  contact_channel: { label: 'ช่องทางติดต่อร้าน', one: 'ช่องทาง', group: 'shop', where: 'บันทึกการติดต่อในหน้าร้าน' },
  bank: { label: 'ธนาคาร', one: 'ธนาคาร', group: 'shop', where: 'ข้อมูลธุรกิจและบัญชีรับเงินของร้าน' },
  faq_group: { label: 'หมวดคำถามที่พบบ่อย', one: 'หมวด', group: 'content', where: 'หน้าช่วยเหลือ · หลังบ้าน › คำถามที่พบบ่อย' },
  sponsor_category: { label: 'หมวดข้อเสนอของผู้สนับสนุน', one: 'หมวด', group: 'content', where: 'หน้าสิทธิพิเศษ (ปุ่มกรอง) · หลังบ้าน › ผู้สนับสนุน' },
  case_kind: { label: 'ประเภทเรื่องร้องเรียน', one: 'ประเภท', group: 'customer', where: 'เปิดเรื่องร้องเรียน · รายการเรื่องร้องเรียน' },
  case_outcome: { label: 'ผลสรุปเรื่องร้องเรียน', one: 'ผลสรุป', group: 'customer', where: 'ปิดเรื่องร้องเรียน · อีเมลถึงลูกค้าและร้าน', detail: 'ผลกับเงิน' },
};
const WHERE = { cities: 'ค้นหา หน้าเมือง และหน้าสมัครร้าน', 'bike-types': 'ตัวกรองค้นหา', 'bike-models': 'รายการรถของร้าน และหน้าร้าน', facilities: 'หน้าร้าน และตัวกรองค้นหา' };
const GROUPS = [['place', 'สถานที่และรถ', Object.keys(KINDS)], ['booking', 'การจองและทริป'], ['shop', 'ร้านและใบสมัคร'], ['customer', 'ลูกค้าและเรื่องร้องเรียน'], ['content', 'เนื้อหาและโฆษณา']]
  .map(([g, t, ids]) => [g, t, ids || Object.keys(LISTS).filter((k) => LISTS[k].group === g)]);
const labelOf = (id) => KINDS[id]?.label || LISTS[id]?.label || id;
const ALL = GROUPS.flatMap(([, , ids]) => ids);

const control = ([name, , kind, o = {}], v, types) => {
  const req = o.optional ? '' : ' required', ro = o.fixed && v != null ? ' readonly' : '';
  if (kind === 'bool') return C.select([['true', 'ใช่'], ['false', 'ไม่ใช่']], String(!!v), `name="${name}"`);
  if (kind === 'select') return C.select(o.options || types.map((t) => [t.id, t.nameTh]), v ?? '', `name="${name}"${req}`);
  if (kind === 'area') return `<textarea class="gk-input" name="${name}" rows="2" maxlength="${o.max ?? 500}"${req}>${esc(v ?? '')}</textarea>`;
  if (kind === 'num') return `<input class="gk-input" name="${name}" type="number" inputmode="decimal" step="${o.step ?? 'any'}" value="${v ?? ''}"${req}>`;
  return `<input class="gk-input" name="${name}" value="${esc(v ?? '')}"${o.pattern ? ` pattern="${o.pattern}"` : ''}${o.max ? ` maxlength="${o.max}"` : ''}${req}${ro}>`;
};
/* the fields of a choice row: names always, the second line and who-may-pick where the list has them */
const choiceForm = (l, row) => [
  ...(row ? [] : [['code', 'รหัส (a–z 0–9 _ ตั้งแล้วเปลี่ยนไม่ได้) เช่น visa', 'text', { fixed: true, pattern: '[a-z][a-z0-9_]{1,29}' }]]),
  ['nameTh', 'ชื่อภาษาไทย', 'text', { max: 120 }], ['nameEn', 'ชื่อภาษาอังกฤษ', 'text', { max: 120 }],
  ['nameZh', 'ชื่อภาษาจีน (ไม่บังคับ ว่าง = ใช้ภาษาอังกฤษ)', 'text', { optional: true, max: 120 }],
  ...(l.detail ? [['detailTh', `${l.detail} (ไทย)`, 'area', { optional: true, max: 300 }], ['detailEn', `${l.detail} (อังกฤษ)`, 'area', { optional: true, max: 300 }]] : []),
];

/* one edit row under the row it edits (or on top for a new one): nothing opens over the page */
const editRow = (span, id, l, k, row, types) => {
  const fields = l ? choiceForm(l, row) : k.form;
  const aud = l?.audiences ? `<div class="gk-field cn-cat__wide"><span>${esc(l.audiences)}</span>${C.chips(Object.entries(AUD), row?.audiences || Object.keys(AUD), { name: 'audiences', multi: true })}</div>` : '';
  const photo = id === 'cities' || id === 'bike-models';   // the photos beside the fields; a new row gets them once it is saved
  return `<tr class="cn-lists__edit" data-edit-row="${esc(row?.id || '')}"><td colspan="${span}">${photo && row ? `<div class="cn-cph__split"><div class="cn-cph" data-photo>${id === 'cities' ? photoBox(row) : modelBox(row, 0)}</div>` : ''}<form class="cn-cat__form" novalidate>
    ${photo && !row ? `<p class="cn-busy cn-busy--info cn-cat__wide">${icon('image')}<span>${id === 'cities' ? 'เพิ่มจุดหมายก่อน แล้วกด แก้ไข เพื่อใส่รูปปก' : 'เพิ่มรุ่นรถก่อน แล้วกด แก้ไข เพื่อใส่รูป'}</span></p>` : ''}
    ${fields.map((f) => C.field(f[1], control(f, row ? row[f[0]] : DEFAULTS[f[0]], types), f[3]?.fixed && row ? 'ตั้งตอนสร้าง เปลี่ยนไม่ได้ (โค้ดหรือ URL อ้างอยู่)' : f[3]?.hint || '')).join('')}
    ${aud}${l?.preview ? `<div class="cn-lists__preview cn-cat__wide"><small>ตัวอย่างที่คนเห็น</small><span data-preview></span></div>` : ''}
    <label class="gk-field cn-cat__why"><span>เหตุผลที่${row ? 'แก้' : 'เพิ่ม'} (บันทึกในประวัติการแก้ไข)</span><input class="gk-input" name="why" maxlength="300" required placeholder="เช่น ลูกค้าถามบ่อย ปรับคำให้เข้าใจง่าย"></label>
    <div class="cn-cat__wide cn-cat__acts">${C.btn('ยกเลิก', { size: 'sm', attrs: 'data-cancel' })}${C.btn(row ? 'บันทึก' : `เพิ่ม${l?.one || k.one}`, { size: 'sm', variant: 'primary', attrs: 'data-save' })}</div>
  </form>${photo && row ? '</div>' : ''}</td></tr>`;
};

const askWhy = (title, body) => new Promise((resolve) => {
  let v = null;
  modal({
    title, body: C.html`${body}<label class="gk-field"><span>เหตุผล (บันทึกในประวัติการแก้ไข)</span><textarea class="gk-input" rows="2" maxlength="300"></textarea></label>`,
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('ยืนยัน', { variant: 'primary', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const ta = box.querySelector('textarea'); ta.focus();
      ta.addEventListener('input', () => ta.setCustomValidity(''));
      box.querySelector('[data-ok]').addEventListener('click', () => {
        if (ta.value.trim().length < 5) { ta.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); ta.reportValidity(); return; }
        v = ta.value.trim(); close();
      });
    },
    onClose: () => resolve(v),
  });
});

export default {
  head: () => ({ eyebrow: 'ข้อมูลกลาง', title: 'รายการตัวเลือก', sub: 'ทุกรายการที่ร้าน ลูกค้า และทีมงานเลือกจาก แก้ได้ที่นี่โดยไม่ต้องรอแก้โค้ด · ทุกการแก้ใส่เหตุผลและเก็บในประวัติ ไม่ลบจริง' }),
  body: (s, app, route) => {
    const cur = ALL.includes(route?.query?.get('kind')) ? route.query.get('kind') : 'cities';
    return `${who.role === 'admin' ? '' : `<p class="cn-busy cn-busy--info">${icon('lock')}<span>ดูได้อย่างเดียว เฉพาะทีมงานระดับ admin แก้ได้</span></p>`}
      <div class="cn-lists-wrap"><div class="gk-card cn-lists" data-lists data-cur="${cur}">
        <aside class="cn-lists__side"><div class="cn-lists__find"><input class="gk-input" type="search" placeholder="ค้นรายการหรือตัวเลือก เช่น กสิกร" data-find aria-label="ค้นรายการ"></div><nav data-nav></nav></aside>
        <div class="cn-lists__pick">${C.select(GROUPS.flatMap(([, , ids]) => ids.map((id) => [id, labelOf(id)])), cur, 'data-pick aria-label="รายการ"')}</div>
        <section class="cn-lists__main" data-main><p class="cn-loading">กำลังโหลด…</p></section>
      </div></div>
      <p class="cn-muted cn-cat__foot">${icon('info')} รูปปกของจุดหมายและรูปของรุ่นรถเปลี่ยนได้ในปุ่ม แก้ไข · รูปเริ่มต้นมาจาก Wikimedia Commons</p>`;
  },
  async mount(el) {
    const box = el.querySelector('[data-lists]'), main = el.querySelector('[data-main]'), nav = el.querySelector('[data-nav]'), admin = who.role === 'admin';
    let cur = box.dataset.cur, rows = [], types = [], lists = {}, fixed = [], counts = {}, find = '';
    const isList = () => !!LISTS[cur];

    const drawNav = () => {
      const q = find.trim().toLowerCase();
      const hit = (id) => !q || labelOf(id).toLowerCase().includes(q) || (lists[id] || []).some((r) => `${r.nameTh} ${r.nameEn} ${r.code}`.toLowerCase().includes(q));
      nav.innerHTML = GROUPS.map(([, t, ids]) => { const shown = ids.filter(hit); return shown.length ? `<h3 class="cn-lists__group">${t}</h3>
        ${shown.map((id) => `<button type="button" class="cn-lists__item" data-go="${id}"${id === cur ? ' aria-current="true"' : ''}><span>${esc(labelOf(id))}</span><small>${counts[id] ?? ''}</small></button>`).join('')}` : ''; }).join('')
        || '<p class="cn-muted cn-lists__none">ไม่พบรายการ</p>';
    };
    const loadCounts = async () => {
      const [ch, ...kinds] = await Promise.all([adm('/choices'), ...Object.keys(KINDS).map((k) => adm(`/catalog/${k}`).then((r) => r.rows))]);
      lists = ch.lists; fixed = ch.fixed || [];
      for (const [k, l] of Object.entries(lists)) counts[k] = l.filter((r) => !r.archivedAt).length;
      Object.keys(KINDS).forEach((k, i) => { counts[k] = kinds[i].filter((r) => !r.archivedAt).length; });
    };

    const drawList = () => {
      const l = LISTS[cur], rs = lists[cur] || [], last = rs.filter((r) => r.updatedAt).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
      const can = admin && !fixed.includes(cur), span = l.audiences ? 6 : 5;
      main.innerHTML = `<header class="cn-lists__head"><div><h2 class="cn-h3">${esc(l.label)}</h2><p class="cn-muted">ใช้ที่ ${esc(l.where)}${last ? ` · แก้ล่าสุด ${esc(last.updatedBy || '')} ${when(last.updatedAt)}` : ''}</p></div>
          ${can ? C.btn(`เพิ่ม${l.one}`, { variant: 'primary', size: 'sm', icon: 'plus', attrs: 'data-add' }) : ''}</header>
        ${fixed.includes(cur) ? `<p class="cn-busy cn-busy--info">${icon('info')}<span>ผลสรุปแต่ละแบบผูกกับการคืนเงินในระบบ จึงเพิ่มหรือปิดไม่ได้ แก้ได้แค่ชื่อและคำอธิบาย</span></p>` : ''}
        <div class="gk-table-wrap"><table class="gk-table cn-cat__table"><thead><tr><th class="cn-lists__gripcol"></th><th>ชื่อที่แสดง</th>${l.audiences ? '<th>ใครเลือกได้</th>' : ''}
          <th class="cn-num">ใช้แล้ว</th><th>สถานะ</th><th></th></tr></thead><tbody data-rows data-span="${span}">
          ${rs.map((r) => { const live = !r.archivedAt, drag = admin && live && r.code !== 'other' && !fixed.includes(cur);
            return `<tr data-id="${esc(r.id)}" class="${live ? '' : 'is-off'}"${drag ? ' draggable="true"' : ''}><td class="cn-lists__grip">${drag ? '⋮⋮' : ''}</td>
            <td class="cn-lists__name"><b>${esc(r.nameTh)}</b><small class="cn-lists__sub">${esc(r.nameEn)} · <code>${esc(r.code)}</code></small>${r.detailTh ? `<small class="cn-lists__sub">${esc(r.detailTh)}</small>` : ''}</td>
            ${l.audiences ? `<td><span class="cn-lists__aud">${(r.audiences || Object.keys(AUD)).map((a) => C.tag(AUD[a], '', false)).join('')}</span></td>` : ''}
            <td class="cn-num" data-l="ใช้แล้ว">${r.used.toLocaleString('th-TH')}</td><td>${live ? C.tag('ใช้งาน', 'good') : C.tag('ปิดใช้งาน', '')}</td>
            <td><div class="cn-cat__acts">${r.isSystem ? `<span class="cn-lists__lock" title="ระบบอ่านรหัสนี้ ปิดใช้งานไม่ได้">${icon('lock')} ระบบใช้</span>` : ''}
              ${admin ? `${live ? C.btn('แก้ไข', { size: 'sm', icon: 'edit', attrs: 'data-edit' }) : ''}${r.isSystem || fixed.includes(cur) ? ''
                : live ? C.btn('ปิดใช้งาน', { size: 'sm', variant: 'ghost', attrs: 'data-archive' }) : C.btn('เปิดใช้อีกครั้ง', { size: 'sm', attrs: 'data-restore' })}` : ''}</div></td></tr>`; }).join('')}
        </tbody></table></div>
        ${admin && !fixed.includes(cur) ? '<p class="cn-muted cn-lists__hint">ลากแถวเพื่อเรียงลำดับที่คนเห็น · “เหตุผลอื่น” อยู่ท้ายเสมอ · ตัวเลือกที่ใช้แล้วปิดได้ ข้อมูลเก่ายังแสดงชื่อเดิม</p>' : ''}`;
    };
    const drawKind = () => {
      const k = KINDS[cur];
      main.innerHTML = `<header class="cn-lists__head"><div><h2 class="cn-h3">${esc(k.label)}</h2><p class="cn-muted">ใช้ที่ ${esc(WHERE[cur])}</p></div>
          ${admin ? C.btn(`เพิ่ม${k.one}`, { variant: 'primary', size: 'sm', icon: 'plus', attrs: 'data-add' }) : ''}</header>
        ${rows.length ? `<div class="gk-table-wrap"><table class="gk-table cn-cat__table cn-cat__table--${cur}"><thead><tr>${k.cols.map(([h]) => `<th>${h}</th>`).join('')}
          <th class="cn-num cn-cat__used">${esc(k.usedBy)}ที่ใช้</th><th>สถานะ</th>${admin ? '<th></th>' : ''}</tr></thead><tbody data-rows data-span="${k.cols.length + 2 + (admin ? 1 : 0)}">
        ${rows.map((r) => `<tr data-id="${esc(r.id)}" class="${r.archivedAt ? 'is-off' : ''}">${k.cols.map(([h, f], i) => `<td${i ? ` data-l="${h}"` : ' class="cn-lists__name"'}>${f(r)}</td>`).join('')}
          <td class="cn-num" data-l="${esc(k.usedBy)}ที่ใช้">${r.used.toLocaleString('th-TH')}</td><td>${r.archivedAt ? C.tag('ปิดใช้งาน', '') : C.tag('ใช้งาน', 'good')}</td>
          ${admin ? `<td><div class="cn-cat__acts">${r.archivedAt ? C.btn('เปิดใช้อีกครั้ง', { size: 'sm', attrs: 'data-restore' })
            : `${C.btn('แก้ไข', { size: 'sm', icon: 'edit', attrs: 'data-edit' })}${C.btn('ปิดใช้งาน', { size: 'sm', variant: 'ghost', attrs: `data-archive${r.used ? ` disabled title="ยังมี${esc(k.usedBy)}ใช้อยู่ ${r.used} รายการ"` : ''}` })}`}</div></td>` : ''}</tr>`).join('')}
        </tbody></table></div>` : C.empty('info', `ยังไม่มี${k.label}`, '')}`;
    };
    const load = async ({ counts: again = false } = {}) => {
      main.innerHTML = '<p class="cn-loading">กำลังโหลด…</p>';
      try {
        if (again || !Object.keys(lists).length) await loadCounts();
        if (!isList()) [rows, types] = await Promise.all([adm(`/catalog/${cur}`).then((r) => r.rows), cur === 'bike-models' ? adm('/catalog/bike-types').then((r) => r.rows.filter((t) => !t.archivedAt)) : []]);
      } catch (e) { main.innerHTML = C.empty('info', 'โหลดไม่ได้', esc(problem(e))); return; }
      drawNav();
      (isList() ? drawList : drawKind)();
    };
    const go = (id) => {
      if (!ALL.includes(id) || id === cur) return;
      cur = id; history.replaceState(null, '', `#/catalog?kind=${id}`);
      const pick = el.querySelector('[data-pick]'); if (pick) pick.value = id;
      load();
    };
    nav.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });
    el.querySelector('[data-pick]')?.addEventListener('change', (e) => go(e.target.value));
    el.querySelector('[data-find]')?.addEventListener('input', (e) => { find = e.target.value; drawNav(); });

    /* ---------- edit in place: one edit row at a time ---------- */
    const closeEdit = () => main.querySelector('.cn-lists__edit')?.remove();
    const openEdit = (row) => {
      closeEdit();
      const body = main.querySelector('[data-rows]');
      const l = LISTS[cur], k = KINDS[cur];
      if (!body) {   // an empty catalog list: draw the table first
        main.insertAdjacentHTML('beforeend', `<div class="gk-table-wrap"><table class="gk-table cn-cat__table"><tbody data-rows data-span="4"></tbody></table></div>`);
      }
      const tb = main.querySelector('[data-rows]'), html = editRow(tb.dataset.span, cur, l, k, row, types);
      const at = row ? tb.querySelector(`tr[data-id="${row.id}"]`) : null;
      if (at) at.insertAdjacentHTML('afterend', html); else tb.insertAdjacentHTML('afterbegin', html);
      const tr = tb.querySelector('.cn-lists__edit'), form = tr.querySelector('form');
      C.bindChips(tr);
      const pv = tr.querySelector('[data-preview]');
      const paint = () => { if (pv) pv.textContent = l.preview(form.elements.nameTh.value.trim() || '…', form.elements.detailTh?.value.trim()); };
      paint();
      form.addEventListener('input', (e) => { e.target.setCustomValidity?.(''); paint(); });
      (form.querySelector('input:not([readonly])') || form.elements.why).focus({ preventScroll: true });
      tr.querySelector('[data-cancel]').addEventListener('click', closeEdit);
      /* the cover photo: a file goes up as soon as it is picked or dropped. The destination's own row does not change,
         so what is typed in the fields stays and บันทึก still works */
      const pb = tr.querySelector('[data-photo]');
      /* a model's photos: one is picked (at); a new file is one more photo, or takes the picked one's place */
      if (pb && cur === 'bike-models') {
        let at = 0, swap = null;   // swap: the photo a picked file replaces (null: one more photo)
        const base = `/catalog/bike-models/${row.id}/photos`;
        const draw = ({ focus = false } = {}) => {
          at = Math.max(0, Math.min(at, row.photos.length - 1));
          pb.innerHTML = modelBox(row, at);
          const th = tb.querySelector(`tr[data-id="${row.id}"] [data-thumb]`); if (th) th.outerHTML = modelThumb(row);
          if (focus) pb.querySelector('[data-at][aria-pressed="true"]')?.focus({ preventScroll: true });
        };
        const take = (out) => { row.photos = out.row.photos; row.canResetPhotos = out.row.canResetPhotos; row.maxPhotos = out.row.maxPhotos; };
        /* while a request is on its way nothing in the box can be pressed again (draw() brings the buttons back) */
        const hold = (btn) => { pb.querySelectorAll('button').forEach((b) => { b.disabled = true; }); btn?.setAttribute('aria-busy', 'true'); pb.querySelector('[data-drop]')?.classList.add('is-busy'); };
        /* someone else changed this model's photos first: the box shows what is there now, and the words say why */
        const fail = async (err) => {
          if (['changed', 'not_found', 'too_many'].includes(err?.code)) {
            try { const now = (await adm('/catalog/bike-models')).rows.find((x) => x.id === row.id); if (now) take({ row: now }); } catch { /* the box keeps what it had */ }
          }
          draw(); toast(MODEL_SAY[err?.code] || say(err), { warn: true });
        };
        const send = async (file, replace) => {
          if (!file) return;
          if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast(MODEL_SAY.not_an_image, { warn: true }); return; }
          if (file.size > PHOTO_MB * 1024 * 1024) { toast(MODEL_SAY.file_too_large, { warn: true }); return; }
          if (!replace && row.photos.length >= (row.maxPhotos || 4)) { toast(MODEL_SAY.too_many, { warn: true }); return; }
          hold(pb.querySelector(replace ? '[data-swap]' : '.gk-btn[data-add], .cn-cph__st--add'));
          const fd = new FormData(); fd.append('file', file);
          if (replace) fd.append('replace', replace.id);
          if (form.elements.why.value.trim().length >= 5) fd.append('reason', form.elements.why.value.trim());
          try {
            take(await adm(base, { method: 'POST', body: fd }));
            if (!replace) at = row.photos.length - 1;   // the new photo is the one to look at
            draw(); toast(replace ? 'เปลี่ยนรูปแล้ว' : 'เพิ่มรูปแล้ว', { icon: 'check' });
          } catch (err) { await fail(err); }
        };
        const pick = (replace) => { swap = replace; const f = pb.querySelector('[data-file]'); if (f) { f.value = ''; f.click(); } };
        pb.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-at], [data-add], [data-swap], [data-unpic], [data-reset]');
          if (!b || b.disabled || pb.querySelector('.is-busy')) return;
          if (b.matches('[data-at]')) { at = Number(b.dataset.at); draw({ focus: true }); return; }
          if (b.matches('[data-add]')) { pick(null); return; }
          const p = row.photos[at];
          if (b.matches('[data-swap]')) { if (p) pick(p); return; }
          try {
            if (b.matches('[data-unpic]')) {
              if (!p) return;
              const last = row.photos.length === 1;
              const why = await askWhy(`ลบรูปที่ ${at + 1} ของ ${row.name}?`, C.raw(`<p>${p.own ? 'ไฟล์ที่อัปโหลดถูกลบ เอากลับมาไม่ได้' : 'รูปเริ่มต้นเอากลับมาได้ด้วยปุ่ม กลับไปใช้รูปเริ่มต้น'}${last ? ' · รุ่นนี้จะไม่มีรูป หน้าเว็บใช้ภาพวาดแทน' : ''}</p>`));
              if (!why) return;
              hold(pb.querySelector('[data-unpic]'));
              take(await adm(`${base}/${p.id}?reason=${encodeURIComponent(why)}`, { method: 'DELETE' }));
              draw(); toast('ลบรูปแล้ว', { icon: 'check' });
            } else {
              const own = row.photos.filter((x) => x.own).length;
              const why = await askWhy(`กลับไปใช้รูปเริ่มต้นของ ${row.name}?`, C.raw(`<p>รูปเริ่มต้นที่ลบไปกลับมา${own ? ` · รูปที่ทีมงานอัปโหลด ${own} รูปถูกลบ เอากลับมาไม่ได้` : ''}</p>`));
              if (!why) return;
              hold(pb.querySelector('[data-reset]'));
              take(await adm(`${base}?reason=${encodeURIComponent(why)}`, { method: 'DELETE' }));
              at = 0; draw(); toast('กลับไปใช้รูปเริ่มต้นแล้ว', { icon: 'check' });
            }
          } catch (err) { await fail(err); }
        });
        pb.addEventListener('change', (e) => { if (!e.target.matches('[data-file]')) return; const replace = swap; swap = null; send(e.target.files?.[0], replace); });
        /* a file dropped on the large photo is one more photo: it never takes another one's place */
        pb.addEventListener('dragover', (e) => { const d = e.target.closest('[data-drop]'); if (d) { e.preventDefault(); d.classList.add('is-over'); } });
        pb.addEventListener('dragleave', (e) => e.target.closest('[data-drop]')?.classList.remove('is-over'));
        pb.addEventListener('drop', (e) => { const d = e.target.closest('[data-drop]'); if (!d) return; e.preventDefault(); d.classList.remove('is-over'); if (!d.classList.contains('is-busy')) send(e.dataTransfer?.files?.[0], null); });
      } else if (pb) {
        const drawPhoto = () => { pb.innerHTML = photoBox(row); const th = tb.querySelector(`tr[data-id="${row.id}"] [data-thumb]`); if (th) th.outerHTML = thumb(row); };
        const send = async (file) => {
          if (!file) return;
          if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast(PHOTO_SAY.not_an_image, { warn: true }); return; }
          if (file.size > PHOTO_MB * 1024 * 1024) { toast(PHOTO_SAY.file_too_large, { warn: true }); return; }
          pb.querySelectorAll('button').forEach((b) => { b.disabled = true; });
          pb.querySelector('[data-pick]')?.setAttribute('aria-busy', 'true');
          pb.querySelector('[data-drop]')?.classList.add('is-busy');
          const fd = new FormData(); fd.append('file', file);
          if (form.elements.why.value.trim().length >= 5) fd.append('reason', form.elements.why.value.trim());
          try {
            row.photo = (await adm(`/catalog/cities/${row.id}/photo`, { method: 'POST', body: fd })).row.photo;
            drawPhoto(); toast('เปลี่ยนรูปปกแล้ว', { icon: 'check' });
          } catch (err) { drawPhoto(); toast(PHOTO_SAY[err?.code] || say(err), { warn: true }); }
        };
        pb.addEventListener('click', async (e) => {
          if (e.target.closest('[data-pick], [data-drop]')) { if (!pb.querySelector('[data-pick]')?.disabled) pb.querySelector('[data-file]')?.click(); return; }
          if (!e.target.closest('[data-unpic]')) return;
          const back = row.photo?.canReset;
          const why = await askWhy(back ? `กลับไปใช้รูปเริ่มต้นของ${row.nameTh}?` : `ลบรูปปกของ${row.nameTh}?`,
            C.raw(`<p>${back ? 'หน้าเว็บกลับไปใช้รูปเริ่มต้น' : 'หน้าเว็บจะใช้ภาพวาดแทน'} ไฟล์ที่อัปโหลดถูกลบ เอากลับมาไม่ได้</p>`));
          if (!why) return;
          pb.querySelectorAll('button').forEach((b) => { b.disabled = true; });   // not pressed twice while the request is on its way
          pb.querySelector('[data-unpic]')?.setAttribute('aria-busy', 'true');
          try {
            row.photo = (await adm(`/catalog/cities/${row.id}/photo?reason=${encodeURIComponent(why)}`, { method: 'DELETE' })).row.photo;
            drawPhoto(); toast(back ? 'กลับไปใช้รูปเริ่มต้นแล้ว' : 'ลบรูปปกแล้ว', { icon: 'check' });
          } catch (err) { drawPhoto(); toast(PHOTO_SAY[err?.code] || say(err), { warn: true }); }
        });
        pb.addEventListener('change', (e) => { if (e.target.matches('[data-file]')) send(e.target.files?.[0]); });
        pb.addEventListener('dragover', (e) => { const d = e.target.closest('[data-drop]'); if (d) { e.preventDefault(); d.classList.add('is-over'); } });
        pb.addEventListener('dragleave', (e) => e.target.closest('[data-drop]')?.classList.remove('is-over'));
        pb.addEventListener('drop', (e) => { const d = e.target.closest('[data-drop]'); if (!d) return; e.preventDefault(); d.classList.remove('is-over'); send(e.dataTransfer?.files?.[0]); });
      }
      tr.querySelector('[data-save]').addEventListener('click', async (e) => {
        const btn = e.currentTarget, why = form.elements.why;
        if (why.value.trim().length < 5) why.setCustomValidity('อย่างน้อย 5 ตัวอักษร');
        if (!form.reportValidity()) return;
        const fields = l ? choiceForm(l, row) : k.form, out = { reason: why.value.trim() };
        for (const [name, , kindOf, o = {}] of fields) {
          if (row && o.fixed) continue;
          const v = form.elements[name].value.trim();
          out[name] = kindOf === 'bool' ? v === 'true' : kindOf === 'num' ? (v === '' ? null : Number(v)) : (v === '' && o.optional ? null : v);
        }
        if (l?.audiences) {
          out.audiences = [...tr.querySelectorAll('[data-chips="audiences"] [aria-pressed="true"]')].map((x) => x.dataset.v);
          if (!out.audiences.length) { toast('เลือกอย่างน้อย 1 ฝ่าย', { warn: true }); return; }
        }
        btn.disabled = true;
        try {
          const base = l ? `/choices/${cur}` : `/catalog/${cur}`;
          if (row) await adm(`${base}/${row.id}`, { method: 'PUT', body: { ...out, rowVersion: row.rowVersion } });
          else await adm(base, { method: 'POST', body: out });
          toast(row ? 'บันทึกแล้ว' : 'เพิ่มแล้ว', { icon: 'check' });
          load({ counts: true });
        } catch (err) {
          btn.disabled = false;
          const bad = err?.body?.issues?.[0]?.path;   // the field the API refused
          if (bad && form.elements[bad]) { form.elements[bad].setCustomValidity('ค่านี้ไม่ถูกต้อง'); form.elements[bad].reportValidity(); }
          else toast(say(err), { warn: true });
        }
      });
    };
    main.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b || b.disabled || b.closest('.cn-lists__edit')) return;
      if (b.matches('[data-add]')) {
        if (cur === 'bike-models' && !types.length) types = (await adm('/catalog/bike-types')).rows.filter((t) => !t.archivedAt);
        openEdit(null); return;
      }
      const all = isList() ? lists[cur] : rows;
      const row = all.find((r) => r.id === b.closest('[data-id]')?.dataset.id); if (!row) return;
      if (b.matches('[data-edit]')) { openEdit(row); return; }
      const name = row.nameTh || row.name, off = b.matches('[data-archive]');
      try {
        const why = await askWhy(off ? `ปิดใช้งาน ${name}?` : `เปิดใช้ ${name} อีกครั้ง?`,
          C.raw(`<p>${isList() ? (off ? 'เลือกใหม่ไม่ได้อีก ข้อมูลเก่าที่ใช้ตัวเลือกนี้ยังแสดงชื่อเดิม เปิดกลับได้' : 'กลับมาให้เลือกได้ ต่อท้ายรายการ')
            : (off ? 'ร้านและลูกค้าจะไม่เห็นรายการนี้อีก ข้อมูลยังเก็บไว้ เปิดกลับได้' : 'ร้านจะเลือกใช้รายการนี้ได้อีกครั้ง')}</p>`));
        if (!why) return;
        await adm(`${isList() ? `/choices/${cur}` : `/catalog/${cur}`}/${row.id}/archived`, { method: 'PUT', body: { archived: off, reason: why } });
        toast(off ? 'ปิดใช้งานแล้ว' : 'เปิดใช้อีกครั้งแล้ว', { icon: 'check' }); load({ counts: true });
      } catch (err) { toast(say(err), { warn: true }); }
    });

    /* ---------- drag a choice into its place (mouse and pen; the order saves on drop) ---------- */
    let dragged = null;
    main.addEventListener('dragstart', (e) => {
      const tr = e.target.closest?.('tr[draggable]'); if (!tr) return;
      closeEdit(); dragged = tr; tr.classList.add('is-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', tr.dataset.id);
    });
    main.addEventListener('dragover', (e) => {
      const over = e.target.closest?.('tr[draggable]'); if (!dragged || !over || over === dragged) return;
      e.preventDefault();
      const r = over.getBoundingClientRect();
      over.parentNode.insertBefore(dragged, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    main.addEventListener('dragend', async () => {
      if (!dragged) return;
      dragged.classList.remove('is-dragging'); dragged = null;
      const ids = [...main.querySelectorAll('tr[draggable]')].map((tr) => tr.dataset.id);
      const was = (lists[cur] || []).filter((r) => !r.archivedAt && r.code !== 'other').map((r) => r.id);
      if (ids.join() === was.join()) return;
      try { await adm(`/choices/${cur}/order`, { method: 'PUT', body: { ids } }); toast('เรียงลำดับแล้ว', { icon: 'check' }); load({ counts: true }); }
      catch (err) { toast(say(err), { warn: true }); load({ counts: true }); }
    });
    load();
  },
};

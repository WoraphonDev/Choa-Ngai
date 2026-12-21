/* Mockup · หน้าแรกของเว็บลูกค้าตอนยังไม่มีร้าน (วันเปิดระบบจริง): the real home page (src/apps/customer/pages/home.js) drawn with
   no shops, then changed per option. ?o=A|B|C&lang=th, &phone for 375 px.
   Today: "0 คันพร้อมให้เช่า / 0 เมืองท่องเที่ยว" and three headings with nothing under them.
   A: hide what is empty: no tiles, every destination (opens its guide), no bike types or top shops.
   B: say it has just opened: tiles with what the catalogue has, a card for travellers and shops, every destination.
   C: guide first: tiles and destination cards from the destination guides (districts, airports, piers), how booking works,
      the bike types with their models.
   Every number comes from the base data (db/seed/reference.sql): 8 destinations, 16 districts, 19 airports/piers/stations, 7 types. */
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '/src/styles.css';
import * as C from '@gecko-ui-kit/components';
import { store } from '/src/store.js';
import home from '/src/apps/customer/pages/home.js';
import { CITIES, TYPES, MODELS, placePhoto, modelPhoto } from '/src/data/catalog.js';

const q = new URLSearchParams(location.search), o = q.get('o') || 'A', phone = q.has('phone');
store.shops = () => []; store.recent = () => []; store.viewed = () => [];

/* from catalog.districts and catalog.places (db/seed/reference.sql) */
const GUIDE = { cnx: [3, 'สนามบิน สถานีขนส่ง สถานีรถไฟ'], pai: [2, 'สนามบิน สถานีขนส่ง'], hkt: [3, 'สนามบิน ท่าเรือ'], kbi: [1, 'สนามบิน สถานีขนส่ง ท่าเรือ'],
  usm: [2, 'สนามบิน ท่าเรือ'], kto: [2, 'ท่าเรือ'], bkk: [2, 'สนามบิน 2 แห่ง สถานีขนส่ง'], pty: [1, 'สนามบิน สถานีขนส่ง ท่าเรือ'] };

const OPTS = {
  A: ['ซ่อนส่วนที่ว่าง', 'เปลี่ยนน้อยที่สุด: ไม่มีตัวเลข 0 บนภาพหัว · จุดหมายแสดงครบ 8 ที่ กดแล้วเปิดคู่มือจุดหมาย · ส่วนประเภทรถและร้านคะแนนสูงซ่อนจนกว่าจะมีร้าน'],
  B: ['บอกว่าเพิ่งเปิด', 'ภาพหัวแสดงสิ่งที่ระบบมีจริง (8 จุดหมาย · 7 ประเภทรถ) · การ์ดใต้ช่องค้นหาบอกนักเดินทางว่าร้านกำลังเข้าร่วม และชวนร้านลงทะเบียน · จุดหมายครบ 8 ที่'],
  C: ['คู่มือก่อน', 'ใช้ข้อมูลคู่มือจุดหมายที่มีแล้ว (ย่าน สนามบิน ท่าเรือ) แทนจำนวนร้าน · เพิ่ม "จองกับเช่าง่ายอย่างไร" 3 ขั้น · ประเภทรถแสดงรุ่นที่มีในระบบ ยังกดไม่ได้จนมีร้าน'],
};

const sec = (title, lead, body) => `<section class="cn-sec"><div class="cn-sechead"><h2 class="cn-h2">${title}</h2>${lead ? `<p class="cn-lead">${lead}</p>` : ''}</div>${body}</section>`;
const dests = (line) => `<div class="cn-dests">${CITIES.map((c, i) => `
  <a class="cn-dest ${i < 2 ? 'cn-dest--lg' : ''}" href="#/area/${c.id}"><img src="${placePhoto(c.id, 0)}" alt="" loading="lazy">
    <span class="cn-dest__text"><b>${c.name}</b><small>${line(c)}</small><em>${c.blurb}</em></span></a>`).join('')}</div>`;
const stats = (list) => `<div class="cn-hero__stats">${list.map(([n, t]) => `<div><b>${n}</b><small>${t}</small></div>`).join('')}</div>`;

function build() {
  const box = document.createElement('div');
  box.innerHTML = home.body();
  const sections = [...box.querySelectorAll('.cn-sec')];
  const byTitle = (t) => sections.find((s) => s.querySelector('h2')?.textContent.includes(t));
  const [popular, types, top] = [byTitle('จุดหมายยอดนิยม'), byTitle('เลือกตามประเภทรถ'), byTitle('ร้านที่นักเดินทางให้คะแนนสูงสุด')];
  const tiles = box.querySelector('.cn-hero__stats');
  const after = (el, html) => el.insertAdjacentHTML('afterend', html);

  if (o === 'A') {
    tiles.remove();
    popular.outerHTML = sec('จุดหมาย', 'อ่านคู่มือ ย่าน และการเดินทางของแต่ละที่', dests(() => 'ร้านกำลังทยอยเข้าร่วม'));
    types.remove(); top.remove();
  }
  if (o === 'B') {
    tiles.outerHTML = stats([[CITIES.length, 'จุดหมาย'], [TYPES.length, 'ประเภทรถ']]);
    after(box.querySelector('.cn-usprow'), `<section class="cn-sec">${C.card({ body: `<div class="nl">
      <span class="nl__ico">${C.icon('sparkle')}</span>
      <div><h3>เช่าง่ายเพิ่งเปิดให้บริการ</h3><p>ร้านเช่าในแต่ละจุดหมายกำลังทยอยเข้าร่วม ราคาและรถว่างจะขึ้นที่นี่ทันทีที่ร้านแรกเปิดรับจอง</p></div>
      <div class="nl__btns"><a class="gk-btn gk-btn--primary" href="/partner/#/join">${C.icon('store')} ลงทะเบียนร้านเช่า</a><a class="gk-btn gk-btn--ghost" href="#/area">ดูคู่มือจุดหมาย</a></div>
    </div>` })}</section>`);
    popular.outerHTML = sec('จุดหมาย', 'ร้านในแต่ละที่กำลังทยอยเข้าร่วม', dests(() => 'ร้านกำลังทยอยเข้าร่วม'));
    types.remove(); top.remove();
  }
  if (o === 'C') {
    tiles.outerHTML = stats([[CITIES.length, 'จุดหมาย'], [16, 'ย่านในคู่มือ'], [19, 'สนามบิน ท่าเรือ สถานี']]);
    popular.outerHTML = sec('คู่มือจุดหมาย', 'ย่านที่น่าพัก และวิธีเดินทางจากสนามบินหรือท่าเรือ', dests((c) => `${GUIDE[c.id][0]} ย่าน · ${GUIDE[c.id][1]}`));
    types.innerHTML = `<div class="cn-sechead"><h2 class="cn-h2">เลือกตามประเภทรถ</h2><p class="cn-lead">รุ่นที่ร้านเลือกลงได้ ราคาและรถว่างขึ้นเมื่อร้านเปิดรับจอง</p></div>
      <div class="cn-types">${TYPES.map(([id, label]) => { const ms = Object.values(MODELS).filter((m) => m.type === id); return ms.length ? `<div class="cn-type cn-type--info">
        <img src="${modelPhoto(ms[0])}" alt="" loading="lazy"><b>${label}</b><small>${ms.slice(0, 2).map((m) => m.name).join(' · ')}</small></div>` : ''; }).join('')}</div>`;
    top.outerHTML = sec('จองกับเช่าง่ายอย่างไร', '', `<div class="hw">${[
      ['ค้นหาและเปรียบเทียบ', 'เลือกจุดหมายและวัน ดูรถว่าง ราคารวม และเงื่อนไขของแต่ละร้านในหน้าเดียว'],
      ['จองแล้วยืนยันทันที', 'ระบบยืนยันจากจำนวนรถว่างของร้าน ได้อีเมลยืนยันพร้อมรายละเอียดการรับรถ'],
      ['รับรถ จ่ายที่ร้าน', 'แสดงการจองที่ร้าน ตรวจสภาพรถด้วยกัน แล้วชำระค่าเช่าและมัดจำที่ร้าน'],
    ].map(([t, d], i) => C.card({ body: `<div class="hw__step"><span class="hw__n">${i + 1}</span><b>${t}</b><p>${d}</p></div>` })).join('')}</div>`);
  }
  return box.innerHTML;
}

const [name, note] = OPTS[o];
document.querySelector('#mk').innerHTML = `<div class="mk ${phone ? 'mk--phone' : ''}">
  <span class="mk__tag">แบบ ${o} · ${name}</span>
  <h1 class="mk__title">หน้าแรกตอนยังไม่มีร้าน</h1>
  <p class="mk__note">${note}</p>
  <div class="mk__page" id="page">${build()}</div></div>`;
const page = document.querySelector('#page');
home.mount(page, null, { go: () => {} });
/* the headline's destination turns in the app (gk-rot, started by the shell); here it shows the first one */
const rot = page.querySelector('.cn-hero__city'); if (rot) rot.textContent = rot.dataset.words.split('|')[0];

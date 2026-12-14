/* The foot of every page of the customer site: the brand with what the site is and how to reach the team, then the
   links in four groups (travellers · destinations · help · shops), then the legal line from the shell (footLegal).
   A phone gets the groups as the kit's accordion, opened in place. Drawn again when what it shows changes (the number of
   shops arrives from the API after the first page, signing in swaps "find my booking" for "my bookings"). */
import * as C from '@gecko-ui-kit/components';
import { CITIES, cityOf } from '../../data/catalog.js';
import { PLACES } from '../../data/places.js';
import { THIRD_PARTY_SPONSORS } from '../../config.js';
import { store } from '../../store.js';
import { icon, BRAND } from '../../ui.js';
import { T } from '../../i18n.js';
import { linkTo, footLegal } from '../shell.js';

const href = (to) => (to.startsWith('/') ? to : `#/${to}`);
const list = (items) => `<ul class="cn-foot__links">${items.map(([to, label]) => `<li><a href="${href(to)}">${label}</a></li>`).join('')}</ul>`;

/* the help page opens the question the link names (help.js: ?q=<group>-<question>) */
const groups = (signedIn) => [
  [T('นักเดินทาง'), [['search', T('ค้นหารถเช่า')], signedIn ? ['trips/upcoming', T('การจองของฉัน')] : ['find', T('หาการจองของฉัน')], ['area', T('คู่มือจุดหมาย')],
    ...(THIRD_PARTY_SPONSORS ? [['sponsors', T('สิทธิพิเศษ')]] : []), ...(signedIn ? [] : [['signup', T('สมัครสมาชิก')]])]],
  [T('จุดหมายยอดนิยม'), PLACES.map((p) => [`area/${p.id}`, T('เช่ามอเตอร์ไซค์{city}', { city: cityOf(p.city).name })])],
  [T('ช่วยเหลือ'), [['help', T('คำถามที่พบบ่อย')], ['help?q=1-1', T('ยกเลิกและเปลี่ยนวัน')], ['help?q=2-0', T('เอกสารที่ใช้รับรถ')], ['help?q=2-1', T('ร้านที่ไม่ยึดพาสปอร์ต')], ['help?q=2-2', T('รถมีปัญหาระหว่างทาง')]]],
  [T('สำหรับร้านเช่า'), [[linkTo('partner', 'join'), T('ลงทะเบียนร้านเช่า')], [linkTo('partner'), T('จัดการร้าน')], ['help?q=3-1', T('คำถามของร้านเช่า')]]],
];

const html = (signedIn, picks) => {
  const g = groups(signedIn);
  return `<div class="cn-foot__in">
    <div class="cn-foot__top">
      <div class="cn-foot__about">
        <a class="gk-brand cn-foot__brand" href="#/home" aria-label="${BRAND}"><span class="gk-mark">${icon('moto')}</span><span class="gk-brand__text"><b>${BRAND}</b><small>${T('จองรถเช่า')}</small></span></a>
        <p>${T('เปรียบเทียบราคาจาก {shops} ร้านที่ผ่านการตรวจสอบใน {cities} จุดหมาย ยืนยันทันที ไม่มีค่าธรรมเนียมการจอง', { shops: store.shops().length, cities: CITIES.length })}</p>
        <div class="cn-foot__contact"><b>${T('ทีมงานตอบทุกวัน 08:00–22:00 น.')}</b><small>${T('ภาษาไทยและอังกฤษ')}</small>
          <ul><li>${icon('chat')}<span>${T('แชตในแอป')}</span></li><li>${icon('mail')}<a href="mailto:help@choungang.example">help@choungang.example</a></li><li>${icon('phone')}<a href="tel:020000000">02 000 0000</a></li></ul></div>
      </div>
      <div class="cn-foot__cols">${g.map(([title, items]) => `<nav class="cn-foot__col" aria-label="${title}"><h2>${title}</h2>${list(items)}</nav>`).join('')}</div>
      <div class="cn-foot__acc" data-foot-acc></div>
    </div>
    ${footLegal('customer', picks)}
  </div>`;
};

/** Draws the footer into el and keeps it current. picks: the language and currency buttons (main.js). */
export function customerFooter(el, app, { signedIn, picks }) {
  let last = '', acc = null;
  const draw = () => {
    const h = html(signedIn, picks());
    if (h === last) return;
    last = h; acc?.destroy?.(); el.innerHTML = h;
    acc = C.accordion(el.querySelector('[data-foot-acc]'), { look: 'lines', multiple: true, level: 2,
      items: groups(signedIn).map(([title, items], i) => ({ id: `f${i}`, title, body: list(items) })) });
  };
  draw();
  store.on(draw);
  app.on('route', draw);
}

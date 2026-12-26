/* The foot of every page of the customer site: the brand with what the site is and how to reach the team, then the
   links in four groups (travellers · destinations · help · shops), then the legal line from the shell (footLegal).
   A phone gets the groups as the kit's accordion, opened in place. Drawn again when what it shows changes (the number of
   shops arrives from the API after the first page, signing in swaps "find my booking" for "my bookings"). */
import * as C from '@gecko-ui-kit/components';
import { cityOf } from '../../data/catalog.js';
import { PLACES } from '../../data/places.js';
import { THIRD_PARTY_SPONSORS } from '../../config.js';
import { config } from '../../remote.js';
import { store } from '../../store.js';
import { icon, esc, BRAND, contactItems, supportHours } from '../../ui.js';
import { T, LANG } from '../../i18n.js';
import { linkTo, footLegal } from '../shell.js';

const href = (to) => (/^(\/|https?:)/.test(to) ? to : `#/${to}`);   // another app (linkTo): a full address once VITE_SITE_URL is set
/* an item is [where, label, the full name for a screen reader when the label is a short one] */
const list = (items) => `<ul class="cn-foot__links">${items.map(([to, label, full]) => `<li><a href="${href(to)}"${full ? ` aria-label="${full}"` : ''}>${label}</a></li>`).join('')}</ul>`;

/* the help page opens the question the link names (help.js: ?q=<group>-<question>) */
const asked = ([to]) => !config.help || !to.startsWith('help?q=') || config.help.codes.includes(to.slice(7));   // only questions that are published
const groups = (signedIn) => [
  [T('นักเดินทาง'), [['search', T('ค้นหารถเช่า')], signedIn ? ['trips/upcoming', T('การจองของฉัน')] : ['find', T('หาการจองของฉัน')], ['area', T('คู่มือจุดหมาย')],
    ...(THIRD_PARTY_SPONSORS ? [['sponsors', T('สิทธิพิเศษ')]] : []), ...(signedIn ? [] : [['signup', T('สมัครสมาชิก')]])]],
  [T('จุดหมายยอดนิยม'), PLACES.map((p) => { const city = esc(cityOf(p.city).name); return [`area/${p.id}`, city, T('เช่ามอเตอร์ไซค์{city}', { city })]; })],
  ...(config.help?.codes.length === 0 ? [] : [[T('ช่วยเหลือ'), [[LANG === 'en' && config.help && !config.help.en ? 'help' : `/${LANG}/help`, T('คำถามที่พบบ่อย')], ['help?q=cancel_free', T('ยกเลิกและเปลี่ยนวัน')], ['help?q=documents', T('เอกสารที่ใช้รับรถ')], ['help?q=passport', T('ร้านที่ไม่ยึดพาสปอร์ต')], ['help?q=breakdown', T('รถมีปัญหาระหว่างทาง')]].filter(asked)]]),
  [T('สำหรับร้านเช่า'), [[linkTo('partner', 'join'), T('ลงทะเบียนร้านเช่า')], [linkTo('partner'), T('จัดการร้าน')], ['help?q=shop_fee', T('คำถามของร้านเช่า')]].filter(asked)],
];

const html = (signedIn, picks) => {
  const g = groups(signedIn);
  return `<div class="cn-foot__in">
    <div class="cn-foot__top">
      <div class="cn-foot__about">
        <a class="gk-brand cn-foot__brand" href="#/home" aria-label="${BRAND}"><span class="gk-mark">${icon('moto')}</span><span class="gk-brand__text"><b>${BRAND}</b><small>${T('จองรถเช่า')}</small></span></a>
        <p>${store.shops().length ? T('เปรียบเทียบราคาจาก {shops} ร้านที่ผ่านการตรวจสอบใน {cities} จุดหมาย ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง', { shops: store.shops().length, cities: new Set(store.shops().map((x) => x.city)).size }) : T('เปรียบเทียบราคาเช่ามอเตอร์ไซค์จากร้านที่ผ่านการตรวจสอบ ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง')}</p>
        <div class="cn-foot__contact"><b>${supportHours() || T('ติดต่อทีมงาน')}</b><small>${T('ภาษาไทยและอังกฤษ')}</small>
          <ul>${contactItems()}</ul></div>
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
  /* the help page's own address, for search engines and a new tab; a plain click stays in the app */
  el.addEventListener('click', (e) => {
    const a = e.target.closest('a[href$="/help"]');
    if (!a || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); app.go('help');
  });
  draw();
  store.on(draw);
  app.on('route', draw);
}

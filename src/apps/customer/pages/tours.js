/* ทริปและกิจกรรม — #/tours/<city> (every trip at a destination) and #/tours/<city>/<trip> (the same, with that trip's
   panel open): where the emails and other sites link to. On the site itself trips open in place from the guide, the
   shop page and the bike booking (../tours-ui.js), so nothing there leads here. */
import * as C from '@gecko-ui-kit/components';
import { PLACES } from '../../../data/places.js';
import { icon, esc } from '../../../ui.js';
import { T, pickName } from '../../../i18n.js';
import { tourOf } from '../../../tours.js';
import { mountTourList, openTour } from '../tours-ui.js';

const placeOf = (route) => { const x = route?.params?.city; return PLACES.find((p) => p.city === x || p.id === x) || null; };

export default {
  head: (sub, app, route) => {
    const p = placeOf(route);
    return { eyebrow: T('ทริปและกิจกรรม'), title: p ? T('ทริปและกิจกรรมที่{place}', { place: pickName(p.name.th, p.name.en) }) : T('ทริปและกิจกรรม'),
      sub: T('จองก่อน จ่ายที่ผู้จัดในวันเดินทาง ยกเลิกฟรีตามเวลาที่ผู้จัดกำหนด') };
  },
  body: (sub, app, route) => {
    const p = placeOf(route);
    if (!p) return C.empty('search', T('ไม่พบจุดหมายนี้'), '', `<a class="gk-btn gk-btn--primary" href="#/area">${T('ดูจุดหมายทั้งหมด')}</a>`);
    return `<a class="cn-back" href="#/area/${p.id}">${icon('chevL')}${esc(T('คู่มือ{place}', { place: pickName(p.name.th, p.name.en) }))}</a>
      <section class="cn-tours" id="cn-tourspage"><p class="cn-loading">${T('กำลังโหลดทริป…')}</p></section>`;
  },
  mount(el, sub, app, route) {
    const p = placeOf(route), box = el.querySelector('#cn-tourspage'); if (!p || !box) return;
    const off = mountTourList(box, { city: p.city, title: T('ทริปทั้งหมด'), sub: '' });
    const slug = route.params.slug;
    if (slug) tourOf(p.city, slug).then((t) => { if (t && box.isConnected) openTour(t); }).catch(() => {});
    setTimeout(() => { if (box.querySelector('.cn-loading')) box.innerHTML = C.empty('calendar', T('ยังไม่มีทริปที่นี่'), T('ร้านในพื้นที่กำลังเพิ่มทริป กลับมาดูใหม่เร็วๆ นี้')); }, 4000);
    return off;
  },
};

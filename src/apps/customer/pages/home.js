/* หน้าแรก — the big search box, where to go, what to ride, and the shops travellers rate highest. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { bikePhoto, scenePhoto } from '../../../data/art.js';
import { CITIES, TYPES, MODELS, cityOf, shopCover, placePhoto, modelPhoto, iso, addDays } from '../../../data/catalog.js';
import { store } from '../../../store.js';
import { baht, icon, esc, searchBox, searchQuery, scoreBox, rangeText, daysText, facList } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { sponsorBar } from '../sponsor-bar.js';

const shopsIn = (city) => store.shops().filter((s) => s.city === city);
const fromPrice = (shops) => Math.min(...shops.flatMap((s) => s.fleet.map((l) => l.price)));
/* a shop as a card (top-rated, recently viewed) */
const shopCard = (s) => `
        <a class="cn-top" href="#/search/${s.id}">
          <img src="${shopCover(s)}" alt="" loading="lazy">
          <div class="cn-top__body"><b>${esc(s.name)}</b><small>${icon('pin')}${esc(s.area)}, ${cityOf(s.city).name}</small>
            <div class="cn-top__foot">${scoreBox(s.score, s.reviews, { side: 'left', size: 'sm' })}<span class="cn-top__price"><small>${T('เริ่มต้น')}</small><b>${baht(fromPrice([s]))}</b><small>${T('/วัน')}</small></span></div>
          </div>
        </a>`;

/* a type is pictured by its most common model */
const typePhoto = (type) => { const m = Object.values(MODELS).filter((x) => x.type === type)[0]; return m ? modelPhoto(m) : bikePhoto({ type, color: TYPE_COLOR[type], scene: 'city', hue: 1 }, 1); };
const TYPE_COLOR = { scooter: '#e23b3b', maxi: '#3b4a63', cub: '#2e7bd6', classic: '#f08a8a', naked: '#3c5bd8', sport: '#56b947', adventure: '#d23a2f' };

export default {
  head: () => ({
    eyebrow: T('จองรถมอเตอร์ไซค์เช่า'),
    title: T('หารถคันต่อไปของทริปคุณ'),
    sub: T('เปรียบเทียบราคาจาก <b>{shops} ร้าน</b>ที่ผ่านการตรวจสอบใน <b>{cities} จุดหมาย</b> ยืนยันทันที ไม่มีค่าธรรมเนียมการจอง', { shops: store.shops().length, cities: CITIES.length }),
  }),

  body: () => {
    const shops = store.shops();
    const top = [...shops].sort((a, b) => b.score - a.score).slice(0, 4);
    const recent = store.recent();
    const seen = store.viewed().map((id) => store.shop(id)).filter(Boolean).slice(0, 4);
    return `<div class="cn-hp">
    <section class="cn-hero" data-rise>
      <span class="cn-hero__art" aria-hidden="true"><img src="/scooter-sunset.webp" alt=""></span>
      <div class="cn-hero__top">
        <div class="cn-hero__text">
          <span class="cn-hero__eyebrow">${icon('sparkle')}${T('ขี่เที่ยวแบบคนท้องถิ่น')}</span>
          <h2>${T('เช่ามอเตอร์ไซค์ที่')} <span class="gk-rot gk-rot--pill cn-hero__city" data-words="${CITIES.map((c) => C.esc(c.name)).join('|')}">${C.esc(CITIES[0].name)}</span><br>${T('ง่ายเหมือนจองที่พัก')}</h2>
          <p>${T('เปรียบเทียบราคาจาก {shops} ร้านที่ผ่านการตรวจสอบใน {cities} จุดหมาย ยืนยันทันที ไม่มีค่าธรรมเนียมการจอง', { shops: shops.length, cities: CITIES.length })}</p>
        </div>
        <div class="cn-hero__stats">
          <div><b>${C.num(shops.reduce((n, x) => n + x.fleet.reduce((m, l) => m + l.units, 0), 0))}</b><small>${T('คันพร้อมให้เช่า')}</small></div>
          <div><b>${C.num(CITIES.length)}</b><small>${T('เมืองท่องเที่ยว')}</small></div>
          <div><b>${(shops.reduce((n, x) => n + x.score, 0) / (shops.length || 1)).toFixed(1)}<i>/10</i></b><small>${T('คะแนนรีวิวเฉลี่ย')}</small></div>
        </div>
      </div>
      <div id="cn-search"></div>
    </section>
    <div class="cn-usprow" data-rise>
      <ul class="cn-usp">
        <li>${icon('check')}${T('ยกเลิกฟรีกับร้านส่วนใหญ่')}</li>
        <li>${icon('check')}${T('จ่ายที่ร้านตอนรับรถได้')}</li>
        <li>${icon('check')}${T('ราคาที่เห็นคือราคาที่จ่าย')}</li>
      </ul>
      <div data-spbar></div>
    </div>

    ${recent.length ? `<section class="cn-sec" data-rise><div class="cn-sechead"><h2 class="cn-h2">${T('ค้นหาต่อจากครั้งก่อน')}</h2></div>
      <div class="cn-recent">${recent.map((r, i) => `<a class="cn-recent__item" href="#/search?${searchQuery(r)}" data-recent="${i}">${icon('clock')}<span><b>${cityOf(r.city)?.name ?? T('ทุกจุดหมาย')}</b><small>${rangeText(r)} · ${daysText(store.days(r))}</small></span></a>`).join('')}</div></section>` : ''}

    ${seen.length ? `<section class="cn-sec" data-rise><div class="cn-sechead cn-sechead--row"><h2 class="cn-h2">${T('ร้านที่คุณเคยดู')}</h2><button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-forget>${T('ล้างรายการ')}</button></div>
      <div class="cn-tops">${seen.map(shopCard).join('')}</div></section>` : ''}

    <section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('ข้อเสนอ')}</h2><p class="cn-lead">${T('ส่วนลดที่ใช้ได้กับทุกร้าน คิดให้อัตโนมัติตอนค้นหา')}</p></div>
      <div class="cn-offers">
        <a class="cn-offer" href="#/search" data-days="7">
          <span class="cn-offer__text"><small>${T('ดีลรายสัปดาห์')}</small><b>${T('เช่า 7 วันขึ้นไป ลด 10%')}</b><span>${T('เช่า 28 วันขึ้นไปลด 25% ไม่ต้องใส่โค้ด')}</span><span class="gk-btn gk-btn--primary gk-btn--sm">${T('ค้นหา 1 สัปดาห์')}</span></span>
          <img src="${placePhoto('pai', 0) ?? scenePhoto('hills', { type: 'adventure', color: '#d23a2f', hue: 1 })}" alt="" loading="lazy">
        </a>
        ${store.payments() ? `<a class="cn-offer" href="#/search" data-days="3">
          <span class="cn-offer__text"><small>${T('จองก่อน ถูกกว่า')}</small><b>${T('ราคาพิเศษ ถูกกว่าอีก 10%')}</b><span>${T('เลือกแพ็กเกจชำระตอนจองแบบไม่คืนเงิน ในหน้าร้าน')}</span><span class="gk-btn gk-btn--primary gk-btn--sm">${T('ดูรถที่ว่าง')}</span></span>
          <img src="${placePhoto('hkt', 1) ?? scenePhoto('beach', { type: 'maxi', color: '#3b4a63', hue: 2 })}" alt="" loading="lazy">
        </a>` : ''}
      </div>
    </section>

    <section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('จุดหมายยอดนิยม')}</h2><p class="cn-lead">${T('ที่ที่นักเดินทางเช่ามอเตอร์ไซค์กันมากที่สุด')}</p></div>
      <div class="cn-dests">${CITIES.map((c, i) => { const list = shopsIn(c.id); return `
        <a class="cn-dest ${i < 2 ? 'cn-dest--lg' : ''}" href="#/search" data-city="${c.id}">
          <img src="${placePhoto(c.id, 0) ?? scenePhoto(c.scene, { type: i % 3 === 2 ? 'maxi' : 'scooter', color: ['#e23b3b', '#f2b84b', '#3b6fd9', '#0b6e6a'][i % 4], hue: i })}" alt="" loading="lazy">
          <span class="cn-dest__text"><b>${c.name}</b><small>${T(list.length === 1 ? '{n} ร้าน · เริ่มต้น {price}/วัน·1' : '{n} ร้าน · เริ่มต้น {price}/วัน', { n: list.length, price: baht(fromPrice(list)) })}</small></span>
        </a>`; }).join('')}</div>
    </section>

    <section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('เลือกตามประเภทรถ')}</h2><p class="cn-lead">${T('ตั้งแต่สกู๊ตเตอร์ขี่ในเมืองถึงรถทัวร์ริ่งทางไกล')}</p></div>
      <div class="cn-types">${TYPES.map(([id, label]) => {
        const lines = shops.flatMap((s) => s.fleet.filter((l) => MODELS[l.model].type === id));
        return lines.length ? `<a class="cn-type" href="#/search" data-type="${id}">
          <img src="${typePhoto(id)}" alt="" loading="lazy">
          <b>${label}</b><small>${T('{n} คัน · เริ่มต้น {price}/วัน', { n: lines.reduce((n, l) => n + l.units, 0), price: baht(Math.min(...lines.map((l) => l.price))) })}</small></a>` : '';
      }).join('')}</div>
    </section>

    <section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('ร้านที่นักเดินทางให้คะแนนสูงสุด')}</h2><p class="cn-lead">${T('คะแนนจากผู้ที่เช่าและคืนรถแล้วเท่านั้น')}</p></div>
      <div class="cn-tops">${top.map(shopCard).join('')}</div>
    </section>

    <section class="cn-sec cn-why" data-rise>
      ${[['lock', T('ร้านผ่านการตรวจสอบ'), T('ตรวจทะเบียนพาณิชย์ สภาพรถ และประกัน พ.ร.บ. ทุกร้านก่อนขึ้นระบบ')],
        ['tag', T('ไม่มีค่าใช้จ่ายแอบแฝง'), T('ราคารวมหมวกกันน็อกและภาษีแล้ว เงินมัดจำแจ้งชัดก่อนจอง')],
        ['refresh', T('เปลี่ยนแผนได้'), T('ยกเลิกฟรีก่อนรับรถ 24–48 ชม. กับแพ็กเกจยืดหยุ่น หรือเลื่อนวันได้เอง')],
        ['phone', T('ช่วยเหลือระหว่างทริป'), T('ทีมงานและร้านพร้อมช่วยเมื่อรถมีปัญหา พูดไทยและอังกฤษ')]]
        .map(([ic, t, d]) => `<div class="cn-why__item"><span>${icon(ic)}</span><b>${t}</b><p>${d}</p></div>`).join('')}
    </section></div>`;
  },

  mount(el, sub, app) {
    const go = (patch) => { store.setSearch(patch); app.go(`search?${searchQuery()}`); };
    const box = searchBox(el.querySelector('#cn-search'), { onSearch: (s) => go(s) });
    el.querySelectorAll('[data-city]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); go({ city: a.dataset.city }); }));
    el.querySelectorAll('[data-type]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); store.setSearch({ city: '' }); app.go(`search?${searchQuery()}&type=${a.dataset.type}`); }));
    el.querySelectorAll('[data-days]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); const from = store.search().from; go({ city: '', to: iso(addDays(from, +a.dataset.days)) }); }));
    el.querySelector('[data-forget]')?.addEventListener('click', (e) => { store.forgetViewed(); e.currentTarget.closest('.cn-sec').remove(); });
    el.querySelectorAll('[data-recent]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); go(store.recent()[+a.dataset.recent]); }));
    /* the city in the headline rolls through the destinations (the kit's word rotator, like Khee Pai's) */
    const rot = M.rotator(el.querySelector('.cn-hero__city'), { every: 2.4, effect: 'roll' });
    /* the sponsor bar, in the free space beside the three ticks under the search box */
    const bar = sponsorBar(el.querySelector('[data-spbar]'));
    return () => { box.destroy(); rot?.destroy(); bar(); };
  },
};

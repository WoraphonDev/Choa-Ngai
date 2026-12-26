/* หน้าแรก — the big search box, where to go, what to ride, and the shops travellers rate highest. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { scenePhoto } from '../../../data/art.js';
import { CITIES, KINDS, kindsOf, MODELS, cityOf, shopCover, placePhoto, modelPhoto, modelShot, iso, addDays } from '../../../data/catalog.js';
import { store } from '../../../store.js';
import { baht, icon, esc, searchBox, searchQuery, scoreBox, rangeText, daysText, BRAND } from '../../../ui.js';
import { PLACES } from '../../../data/places.js';
import { linkTo } from '../../shell.js';
import { T, LANG, chosen } from '../../../i18n.js';
import { inDays } from '../../../pay-words.js';
import { homeHead } from '../../../seo-titles.js';
import { forOneDay, lowest } from '../../../page-words.js';
import { sponsorBar } from '../sponsor-bar.js';

const shopsIn = (city) => store.shops().filter((s) => s.city === city);
const fromPrice = (shops) => lowest(shops.flatMap((s) => s.fleet));   // one day, booking fee included
const priceTag = (s) => (fromPrice([s]) != null ? `<span class="cn-top__price"><small>${T('เริ่มต้น')}</small><b>${baht(fromPrice([s]))}</b><small class="cn-1day">${forOneDay()}</small></span>` : '');
/* what the shops really offer, for the offers and the promises below (never a number typed into the page) */
const avgScore = (shops) => { const rated = shops.filter((s) => s.reviews > 0), n = rated.reduce((a, s) => a + s.reviews, 0); return n ? rated.reduce((a, s) => a + s.score * s.reviews, 0) / n : null; };   // weighted by reviews
const bestDeal = (shops, maxDays) => Math.max(0, ...shops.flatMap((s) => (s.deals || []).filter((d) => d.minDays <= maxDays).map((d) => d.pct)));
const nonrefBest = (shops) => Math.max(0, ...shops.filter((s) => s.plans.includes('nonref')).flatMap((s) => s.fleet.map((l) => l.planPct?.nonref ?? s.nonrefPct ?? 0)));
const cancelRange = (shops) => { const h = [...new Set(shops.map((s) => s.cancelHours).filter((x) => x != null))].sort((a, b) => a - b); return h.length ? (h.length === 1 ? `${h[0]}` : `${h[0]}–${h.at(-1)}`) : null; };
/* a shop as a card (top-rated, recently viewed) */
const shopCard = (s) => `
        <a class="cn-top" href="#/search/${s.id}">
          <img src="${shopCover(s)}" alt="" loading="lazy">
          <div class="cn-top__body"><b>${esc(s.name)}</b><small>${icon('pin')}${esc(s.area)}, ${esc(cityOf(s.city).name)}</small>
            <div class="cn-top__foot">${scoreBox(s.score, s.reviews, { side: 'left', size: 'sm' })}${priceTag(s)}</div>
          </div>
        </a>`;

/* a group is pictured by the model that KINDS names, else by one in it that has a photo; with no photo at all, by its first model's drawing */
const kindPhoto = (kind, like) => { const of = Object.values(MODELS).filter((m) => kindsOf(m).includes(kind)); return modelPhoto(of.find((m) => m.id === like && modelShot(m)) || of.find((m) => modelShot(m)) || of[0]); };

/* the title and h1 the server sent for this address (server/seo.js): /th, /en and /zh in their language, / in both. The h1
   is for search engines and screen readers only (styles.css: .cn-hp), what people see is the banner */
const words = () => homeHead(location.pathname.match(/^\/(th|en|zh)\/?$/)?.[1] ?? (chosen() ? LANG : null));   // at /, a visitor who chose a language reads that one

export default {
  meta: () => ({ title: words().title }),
  head: () => ({
    eyebrow: T('จองรถมอเตอร์ไซค์เช่า'),
    title: words().h1,
    sub: !store.shops().length ? T('เปรียบเทียบราคาเช่ามอเตอร์ไซค์จากร้านที่ผ่านการตรวจสอบ ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง') : T('เปรียบเทียบราคาจาก <b>{shops} ร้าน</b>ที่ผ่านการตรวจสอบใน <b>{cities} จุดหมาย</b> ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง', { shops: store.shops().length, cities: new Set(store.shops().map((x) => x.city)).size }),
  }),

  body: () => {
    const shops = store.shops();
    const top = shops.filter((s) => s.reviews > 0).sort((a, b) => b.score - a.score).slice(0, 4);
    const avg = avgScore(shops), week = bestDeal(shops, 7), month = bestDeal(shops, 28), nonref = nonrefBest(shops), cancel = cancelRange(shops);
    const dests = CITIES.filter((c) => shopsIn(c.id).length);   // a destination with no shop yet is not offered
    /* no shop takes bookings yet (launch day): what the site has instead of zeros, a word for travellers and shops, every
       destination's guide; the bike types and top shops come back with the first shop (output/design/home-no-shops, B) */
    const opening = !shops.length;
    const recent = store.recent();
    const seen = store.viewed().map((id) => store.shop(id)).filter(Boolean).slice(0, 4);
    return `<div class="cn-hp">
    <section class="cn-hero" data-rise>
      <span class="cn-hero__art" aria-hidden="true"><img src="/scooter-sunset.webp" alt=""></span>
      <div class="cn-hero__top">
        <div class="cn-hero__text">
          <span class="cn-hero__eyebrow">${icon('sparkle')}${T('ขี่เที่ยวแบบคนท้องถิ่น')}</span>
          <h2>${T('เช่ามอเตอร์ไซค์ที่')} <span class="gk-rot gk-rot--pill cn-hero__city" data-words="${(dests.length ? dests : CITIES).map((c) => C.esc(c.name)).join('|')}">${C.esc((dests[0] ?? CITIES[0])?.name || '')}</span><br>${T('ง่ายเหมือนจองที่พัก')}</h2>
          <p>${shops.length ? T('เปรียบเทียบราคาจาก {shops} ร้านที่ผ่านการตรวจสอบใน {cities} จุดหมาย เห็นราคารวมก่อนจอง', { shops: shops.length, cities: dests.length }) : T('เปรียบเทียบราคาเช่ามอเตอร์ไซค์จากร้านที่ผ่านการตรวจสอบ เห็นราคารวมก่อนจอง')}</p>
        </div>
        <div class="cn-hero__stats">${opening ? `
          <div><b>${C.num(CITIES.length)}</b><small>${T('จุดหมาย·n')}</small></div>
          <div><b>${C.num(KINDS.filter(([id]) => Object.values(MODELS).some((m) => kindsOf(m).includes(id))).length)}</b><small>${T('ประเภทรถ·n')}</small></div>` : `
          <div><b>${C.num(shops.reduce((n, x) => n + x.fleet.reduce((m, l) => m + l.units, 0), 0))}</b><small>${T('คันพร้อมให้เช่า')}</small></div>
          <div><b>${C.num(dests.length)}</b><small>${T('เมืองท่องเที่ยว')}</small></div>
          ${avg != null ? `<div><b>${avg.toFixed(1)}<i>/10</i></b><small>${T('คะแนนรีวิวเฉลี่ย')}</small></div>` : ''}`}
        </div>
      </div>
      <div id="cn-search"></div>
    </section>
    <div class="cn-usprow" data-rise>
      <ul class="cn-usp">
        <li>${icon('check')}${T('ยกเลิกฟรีกับร้านส่วนใหญ่')}</li>
        <li>${icon('check')}${T('จ่ายค่าเช่าที่ร้านตอนรับรถ')}</li>
        <li>${icon('check')}${T('ราคาที่เห็นคือราคาที่จ่าย')}</li>
      </ul>
      <div data-spbar></div>
    </div>
    ${opening ? `<section class="cn-sec" data-rise>${C.card({ body: `<div class="cn-opening">
      <span class="cn-opening__ico">${icon('sparkle')}</span>
      <div><h2>${T('{brand} เพิ่งเปิดให้บริการ', { brand: BRAND })}</h2><p>${T('ร้านเช่าในแต่ละจุดหมายกำลังทยอยเข้าร่วม ราคาและรถว่างจะขึ้นที่นี่ทันทีที่ร้านแรกเปิดรับจอง')}</p></div>
      <div class="cn-opening__btns"><a class="gk-btn gk-btn--primary" href="${linkTo('partner', 'join')}">${icon('store')}${T('ลงทะเบียนร้านเช่า')}</a><a class="gk-btn gk-btn--ghost" href="#/area">${T('ดูคู่มือจุดหมาย')}</a></div>
    </div>` })}</section>` : ''}

    ${recent.length ? `<section class="cn-sec" data-rise><div class="cn-sechead"><h2 class="cn-h2">${T('ค้นหาต่อจากครั้งก่อน')}</h2></div>
      <div class="cn-recent">${recent.map((r, i) => `<a class="cn-recent__item" href="#/search?${searchQuery(r)}" data-recent="${i}">${icon('clock')}<span><b>${esc(cityOf(r.city)?.name) || T('ทุกจุดหมาย')}</b><small>${rangeText(r)} · ${daysText(store.days(r))}</small></span></a>`).join('')}</div></section>` : ''}

    ${seen.length ? `<section class="cn-sec" data-rise><div class="cn-sechead cn-sechead--row"><h2 class="cn-h2">${T('ร้านที่คุณเคยดู')}</h2><button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-forget>${T('ล้างรายการ')}</button></div>
      <div class="cn-tops">${seen.map(shopCard).join('')}</div></section>` : ''}

    ${week || (store.payments() && nonref) ? `<section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('ข้อเสนอ')}</h2><p class="cn-lead">${T('ส่วนลดที่ร้านตั้งไว้ คิดให้อัตโนมัติตอนค้นหา')}</p></div>
      <div class="cn-offers">
        ${week ? `<a class="cn-offer" href="#/search" data-days="7">
          <span class="cn-offer__text"><small>${T('ดีลรายสัปดาห์')}</small><b>${T('เช่า 7 วันขึ้นไป ลดสูงสุด {pct}%', { pct: esc(week) })}</b><span>${month > week ? T('เช่า 28 วันขึ้นไปลดสูงสุด {pct}% ไม่ต้องใส่โค้ด', { pct: esc(month) }) : T('ไม่ต้องใส่โค้ด')}</span><span class="gk-btn gk-btn--primary gk-btn--sm">${T('ค้นหา 1 สัปดาห์')}</span></span>
          <img src="${placePhoto(dests[1]?.id || dests[0]?.id, 0) ?? scenePhoto('hills', { type: 'adventure', color: '#d23a2f', hue: 1 })}" alt="" loading="lazy">
        </a>` : ''}
        ${store.payments() && nonref ? `<a class="cn-offer" href="#/search" data-days="3">
          <span class="cn-offer__text"><small>${T('จองก่อน ถูกกว่า')}</small><b>${T('ราคาพิเศษ ถูกกว่าสูงสุด {pct}%', { pct: Math.round(nonref) })}</b><span>${T('เลือกแพ็กเกจชำระตอนจองแบบไม่คืนเงิน ในหน้าร้าน')}</span><span class="gk-btn gk-btn--primary gk-btn--sm">${T('ดูรถที่ว่าง')}</span></span>
          <img src="${placePhoto(dests[2]?.id || dests[0]?.id, 1) ?? scenePhoto('beach', { type: 'maxi', color: '#3b4a63', hue: 2 })}" alt="" loading="lazy">
        </a>` : ''}
      </div>
    </section>` : ''}

    ${opening ? `<section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('จุดหมาย·n')}</h2><p class="cn-lead">${T('ร้านในแต่ละที่กำลังทยอยเข้าร่วม')}</p></div>
      <div class="cn-dests">${CITIES.map((c, i) => `
        <a class="cn-dest ${i < 2 ? 'cn-dest--lg' : ''}" href="#/area/${PLACES.find((p) => p.city === c.id)?.id ?? ''}">
          <img src="${placePhoto(c.id, 0) ?? scenePhoto(c.scene, { type: i % 3 === 2 ? 'maxi' : 'scooter', color: ['#e23b3b', '#f2b84b', '#3b6fd9', '#0b6e6a'][i % 4], hue: i })}" alt="" loading="lazy">
          <span class="cn-dest__text"><b>${esc(c.name)}</b><small>${T('ร้านกำลังทยอยเข้าร่วม')}</small><em>${esc(c.blurb)}</em></span>
        </a>`).join('')}</div>
    </section>` : `<section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('จุดหมายยอดนิยม')}</h2><p class="cn-lead">${T('ที่ที่นักเดินทางเช่ามอเตอร์ไซค์กันมากที่สุด')}</p></div>
      <div class="cn-dests">${dests.map((c, i) => { const list = shopsIn(c.id); return `
        <a class="cn-dest ${i < 2 ? 'cn-dest--lg' : ''}" href="#/search" data-city="${c.id}">
          <img src="${placePhoto(c.id, 0) ?? scenePhoto(c.scene, { type: i % 3 === 2 ? 'maxi' : 'scooter', color: ['#e23b3b', '#f2b84b', '#3b6fd9', '#0b6e6a'][i % 4], hue: i })}" alt="" loading="lazy">
          <span class="cn-dest__text"><b>${esc(c.name)}</b><small>${T(list.length === 1 ? '{n} ร้าน·1' : '{n} ร้าน', { n: list.length })}${fromPrice(list) == null ? '' : ` · ${T('เริ่มต้น {price}', { price: baht(fromPrice(list)) })}</small><small class="cn-1day">${forOneDay()}`}</small></span>
        </a>`; }).join('')}</div>
    </section>`}

    ${opening ? '' : `<section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('เลือกตามประเภทรถ')}</h2><p class="cn-lead">${T('ตั้งแต่สกู๊ตเตอร์ขี่ในเมืองถึงรถทัวร์ริ่งทางไกล')}</p></div>
      <div class="cn-types">${KINDS.map(([id, label, , like]) => {
        const lines = shops.flatMap((s) => s.fleet.filter((l) => MODELS[l.model] && kindsOf(MODELS[l.model]).includes(id)));
        return lines.length ? `<a class="cn-type" href="#/search" data-type="${id}">
          <img src="${kindPhoto(id, like)}" alt="" loading="lazy">
          <b>${esc(label)}</b><small>${T('{n} คัน', { n: lines.reduce((n, l) => n + l.units, 0) })}${lowest(lines) == null ? '' : ` · ${T('เริ่มต้น {price}', { price: baht(lowest(lines)) })}</small><small class="cn-1day">${forOneDay()}`}</small></a>` : '';
      }).join('')}</div>
    </section>

    <section class="cn-sec" data-rise>
      <div class="cn-sechead"><h2 class="cn-h2">${T('ร้านที่นักเดินทางให้คะแนนสูงสุด')}</h2><p class="cn-lead">${T('คะแนนจากผู้ที่เช่าและคืนรถแล้วเท่านั้น')}</p></div>
      <div class="cn-tops">${top.map(shopCard).join('')}</div>
    </section>`}

    <section class="cn-sec cn-why" data-rise>
      ${[['lock', T('ร้านผ่านการตรวจสอบ'), T('ตรวจทะเบียนพาณิชย์ สภาพรถ และประกัน พ.ร.บ. ทุกร้านก่อนขึ้นระบบ')],
        ['tag', T('ไม่มีค่าใช้จ่ายแอบแฝง'), T('ราคารวมค่าจองและหมวกกันน็อกแล้ว เงินมัดจำแจ้งชัดก่อนจอง')],
        ['refresh', T('เปลี่ยนแผนได้'), cancel ? T(store.manyPlans() ? 'ยกเลิกฟรีก่อนรับรถ {hours} ชม. กับแพ็กเกจยืดหยุ่น หรือเลื่อนวันได้เอง' : 'ยกเลิกฟรีก่อนรับรถ {hours} ชม. หรือเลื่อนวันได้เอง', { hours: esc(cancel) }) : T('เลื่อนวันได้เองในหน้าการจองของฉัน')],   // the notice the shops really ask
        ['phone', T('ช่วยเหลือระหว่างทริป'), T('ทีมงานและร้านพร้อมช่วยเมื่อรถมีปัญหา พูดไทยและอังกฤษ')]]
        .map(([ic, t, d]) => `<div class="cn-why__item"><span>${icon(ic)}</span><b>${t}</b><p>${inDays(d)}</p></div>`).join('')}
    </section></div>`;
  },

  mount(el, sub, app) {
    const go = (patch) => { store.setSearch(patch); app.go(`search?${searchQuery()}`); };
    const box = searchBox(el.querySelector('#cn-search'), { onSearch: (s) => go(s) });
    el.querySelectorAll('[data-city]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); go({ city: a.dataset.city }); }));
    /* a second kind pressed while this page is still on its way out takes the first one's place in the browser's history, so one Back is
       enough; the place is new to the search page, which then filters by it */
    let left = false;
    el.querySelectorAll('[data-type]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault(); store.setSearch({ city: '' });
      if (left) history.replaceState({ ...history.state, cnTyped: null }, '');
      app.go(`search?${searchQuery()}&type=${a.dataset.type}`, { replace: left }); left = true;
    }));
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

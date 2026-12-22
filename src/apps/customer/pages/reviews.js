/* รีวิวของฉัน — like the big booking sites' "Reviews" page: rentals waiting for a review first (write it here),
   then the reviews already written, each with the shop's reply when there is one. Built from the traveller's own
   bookings (each carries its review), so it needs no endpoint of its own. */
import * as C from '@gecko-ui-kit/components';
import { MODELS, cityOf, shopCover } from '../../../data/catalog.js';
import { store, reviewOpen, reviewDaysLeft } from '../../../store.js';
import { loginGate, needsLogin } from '../../../login.js';
import { icon, esc, dShort, daysText } from '../../../ui.js';
import { review } from './trip.js';
import { T } from '../../../i18n.js';
import { REVIEW_DAYS as OPEN_DAYS } from '../../../config.js';

/* a review can be written for OPEN_DAYS after the return (the API refuses later) */
const bikes = (b) => b.lines.map((l) => `${l.qty} × ${esc(MODELS[l.model]?.name ?? l.model)}`).join(', ');

export const reviewsToWrite = () => store.bookings().filter(reviewOpen).sort((a, b) => reviewDaysLeft(a) - reviewDaysLeft(b));   // the closest to closing first

const head = (b, shop) => `<a class="cn-myr__shop" href="#/search/${shop.id}"><img src="${shopCover(shop)}" alt="" loading="lazy">
  <span><b>${esc(shop.name)}</b><small>${esc(shop.area)}, ${esc(cityOf(shop.city).name)} · ${dShort(b.from)} – ${dShort(b.to)} · ${daysText(b.days)}</small><small>${bikes(b)}</small></span></a>`;

const todoCard = (b) => { const shop = store.shop(b.shopId); const left = Math.min(OPEN_DAYS, reviewDaysLeft(b));
  return `<article class="gk-card cn-myr cn-myr--todo" data-ref="${esc(b.id)}">${head(b, shop)}
    <div class="cn-myr__act"><small>${T('เขียนได้อีก {n} วัน', { n: left })}</small>${C.btn(T('เขียนรีวิว'), { variant: 'primary', icon: 'star', attrs: 'data-write' })}</div></article>`; };

const doneCard = (b) => { const shop = store.shop(b.shopId), r = b.review;
  return `<article class="gk-card cn-myr" data-ref="${esc(b.id)}">${head(b, shop)}
    <div class="cn-myr__body">
      <div class="cn-myrev"><span class="cn-score__n">${r.score.toFixed(1)}</span><div><p>${r.text ? esc(r.text) : `<i class="cn-muted">${T('ไม่มีข้อความ')}</i>`}</p>
        <small class="cn-muted">${r.at ? T('รีวิวเมื่อ {date}', { date: dShort(r.at) }) : ''}${r.hidden ? ` · ${T('ไม่แสดงต่อสาธารณะ')}` : ''}</small></div></div>
      ${r.hidden ? `<p class="cn-myr__note">${icon('info')}<span>${T('ทีมงานซ่อนรีวิวนี้เพราะขัดกับแนวทางการรีวิว ร้านและนักเดินทางคนอื่นจะไม่เห็น')}</span></p>` : ''}
      ${r.reply ? `<div class="cn-rev__reply"><b>${T('คำตอบจาก {shop}', { shop: esc(shop.name) })}</b><p>${esc(r.reply)}</p></div>` : ''}
    </div>
    <a class="cn-myr__link" href="#/trips/${esc(b.id)}">${T('ดูการจอง')}${icon('chevR')}</a></article>`; };

export default {
  head: () => ({ title: T('รีวิวของฉัน'), sub: T('รีวิวช่วยให้นักเดินทางคนอื่นเลือกร้านได้ง่ายขึ้น และร้านจะได้รู้ว่าควรปรับอะไร') }),
  body: () => {
    if (needsLogin()) return loginGate(T('รีวิวของคุณ'));
    const todo = reviewsToWrite();
    const done = store.bookings().filter((b) => b.review).sort((a, b) => String(b.review.at || b.to).localeCompare(String(a.review.at || a.to)));
    if (!todo.length && !done.length) return C.empty('star', T('ยังไม่มีรีวิว'), T('หลังคืนรถ คุณจะรีวิวร้านได้ที่นี่ภายใน {n} วัน', { n: OPEN_DAYS }), `<a class="gk-btn gk-btn--primary" href="#/search">${T('ค้นหารถเช่า')}</a>`);
    return `<div class="cn-myrs">
      ${todo.length ? `<section class="cn-sec"><div class="cn-sechead"><h2 class="cn-h3">${T('รอรีวิว')} <span class="gk-badge">${todo.length}</span></h2></div>${todo.map(todoCard).join('')}</section>` : ''}
      ${done.length ? `<section class="cn-sec"><div class="cn-sechead"><h2 class="cn-h3">${T('รีวิวที่เขียนแล้ว')}</h2></div>${done.map(doneCard).join('')}</section>` : ''}
    </div>`;
  },
  mount(el, sub, app) {
    el.querySelectorAll('[data-write]').forEach((btn) => btn.addEventListener('click', () => {
      const b = store.bookings().find((x) => x.id === btn.closest('[data-ref]').dataset.ref);
      if (b) review(b, store.shop(b.shopId), btn, () => app.refresh({ swap: true }));
    }));
  },
};

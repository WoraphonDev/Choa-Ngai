/* ร้านที่บันทึก — shops kept for later, with today's starting price. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { cityOf, shopCover } from '../../../data/catalog.js';
import { store } from '../../../store.js';
import { loginGate, needsLogin } from '../../../login.js';
import { baht, icon, esc, scoreBox, facList } from '../../../ui.js';
import { nativeAd, adCell } from '../../../ads.js';
import { cheapest, forOneDay } from '../../../page-words.js';
import { T } from '../../../i18n.js';

export default {
  head: () => ({ title: T('ร้านที่บันทึก'), sub: T('ร้านที่คุณกดหัวใจไว้ กลับมาดูราคาและรถว่างได้ทุกเมื่อ') }),
  body: () => {
    if (needsLogin()) return loginGate(T('ร้านที่คุณบันทึกไว้'));
    const list = store.saved().map((id) => store.shop(id)).filter(Boolean);
    if (!list.length) return C.empty('heart', T('ยังไม่มีร้านที่บันทึก'), T('กดรูปหัวใจที่ร้านที่สนใจ เพื่อเก็บไว้เปรียบเทียบ'), T('<a class="gk-btn gk-btn--primary" href="#/home">ค้นหารถเช่า</a>'));
    return `<div class="cn-tops">${list.map((s) => `
      <article class="gk-card cn-top" data-shop="${s.id}">
        <a href="#/search/${s.id}" tabindex="-1" aria-hidden="true"><img src="${shopCover(s)}" alt="" loading="lazy"></a>
        <div class="cn-top__save">${C.likeBtn({ kind: 'heart', pressed: true, iconOnly: true, size: 'sm', label: T('เอา {name} ออกจากร้านที่บันทึก', { name: s.name }) })}</div>
        <div class="cn-top__body"><a href="#/search/${s.id}"><b>${esc(s.name)}</b></a><small>${icon('pin')}${esc(s.area)}, ${esc(cityOf(s.city).name)}</small>
          <div class="cn-facs">${facList(s.facilities, 2)}</div>
          <div class="cn-top__foot">${scoreBox(s.score, s.reviews, { side: 'left', size: 'sm' })}${cheapest(s) == null ? '' : `<span class="cn-top__price"><small>${T('เริ่มต้น')}</small><b>${baht(cheapest(s))}</b><small class="cn-1day">${forOneDay()}</small></span>`}</div>
          <a class="gk-btn gk-btn--primary gk-btn--block" href="#/search/${s.id}"><span>${T('ดูรถที่ว่าง')}</span>${icon('chevR')}</a>
        </div>
      </article>`).join('')}${adCell('saved')}</div>`;
  },
  mount(el, sub, app) {
    const ad = nativeAd(el.querySelector('[data-ad]'), 'saved');
    el.querySelectorAll('.gk-lk').forEach((b) => C.likeButton(b, { onChange: (on) => {
      const id = b.closest('[data-shop]').dataset.shop;
      store.setSaved(id, on);
      if (!on) { toast(T('เอาออกจากร้านที่บันทึกแล้ว'), { undo: () => { store.setSaved(id, true); app.refresh(); } }); setTimeout(() => app.refresh(), 350); }
    } }));
    return () => ad?.destroy?.();
  },
};

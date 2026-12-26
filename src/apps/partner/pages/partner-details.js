/* ข้อมูลร้าน — an open shop's details (0015). Phone, email, hours, deposit and "about" change at once. The name, area,
   address and place on the map go to the team first: the team checks them in the back office (a shop must not become
   another shop under its reviews). Photos are managed here too (partner-photos.js). */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api } from '../../../remote.js';
import { icon, esc, LOCALE } from '../../../ui.js';
import { T, LANG } from '../../../i18n.js';
import { PAY } from '../../../pay-words.js';
import { placeOf, field, inp, NAME_EN_HINT, watchNameEn } from './partner-setup.js';
import { photosHTML, photos } from './partner-photos.js';
import { hoursHTML, mountHours, weekLine } from './partner-hours.js';
import { servicesHTML, mountServices } from './partner-services.js';
import { errorText } from '../../../error-words.js';
import { linkTo } from '../../shell.js';
import { CONTACT_FIELDS } from '../../../data/shop-contact.js';
import { thaiDate } from '../../../thai-time.js';

/** the city in the page's language: "Address (Chiang Mai)" on the English page, not "(เชียงใหม่)" (QA L33) */
const cityOf = (s) => (LANG === 'th' ? s.cityName : s.cityNameEn || s.cityName);

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner${path}`, { ...opts, shop: shopId() });
const baht = (satang) => Math.round((Number(satang) || 0) / 100);
const when = (d) => thaiDate(d, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const SAY = { latin: T('ชื่อภาษาอังกฤษใช้ตัวอักษรอังกฤษ ตัวเลข และ - & . , ( ) เท่านั้น'), close_before_open: T('เวลาปิดต้องหลังเวลาเปิด'), no_change: T('ยังไม่ได้แก้อะไร'),
  change_pending: T('มีคำขอที่รอทีมงานอยู่แล้ว'), owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้าน'), shop_pending: T('ร้านยังไม่เปิด แก้ได้ที่หน้าตั้งค่าร้าน') };
const problem = (e) => SAY[e.code] || SAY[e.body?.issues?.[0]?.message] || (e.body?.issues ? T('ข้อมูลบางช่องไม่ถูกต้อง') : errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'));
const LABEL = { nameTh: T('ชื่อร้าน (ไทย)'), nameEn: T('ชื่อร้าน (อังกฤษ)'), areaName: T('ย่าน'), address: T('ที่อยู่'), lat: T('ตำแหน่งบนแผนที่') };

const BAD_LINK = { line: T('ใส่ไอดี LINE เช่น @myshop หรือลิงก์ line.me'), facebook: T('ใส่ลิงก์หน้าร้านใน facebook.com'), instagram: T('ใส่ลิงก์หน้าร้านใน instagram.com'), tiktok: T('ใส่ลิงก์หน้าร้านใน tiktok.com') };

const nowHTML = (s) => `<form class="gk-card cn-setup__card" data-now novalidate>
  <h2 class="cn-h3">${T('ติดต่อและมัดจำ')}</h2>
  <p class="cn-muted">${T('แก้แล้วใช้ทันที ลูกค้าเห็นเบอร์ อีเมล LINE และโซเชียลเมื่อการจองยืนยันแล้ว')}</p>
  <div class="cn-form__2">
    ${field(T('เบอร์โทรร้าน'), inp('phone', s.phone, 'type="tel" required minlength="6" maxlength="30"'))}
    ${field(T('อีเมลร้าน (ไม่บังคับ)'), inp('email', s.email, 'type="email" maxlength="254"'), T('อีเมลการจอง ทริป และภาษีรถส่งไปที่อีเมลนี้ด้วย'))}
  </div>
  <div class="cn-form__2">
    ${field(T('LINE (ไม่บังคับ)'), inp('line', s.line || '', `maxlength="300" autocomplete="off" placeholder="@myshop"`), T('ไอดี หรือลิงก์ line.me'))}
    ${field(T('Facebook (ไม่บังคับ)'), inp('facebook', s.facebook || '', `maxlength="300" autocomplete="off" placeholder="facebook.com/myshop"`))}
    ${field(T('Instagram (ไม่บังคับ)'), inp('instagram', s.instagram || '', `maxlength="300" autocomplete="off" placeholder="instagram.com/myshop"`))}
    ${field(T('TikTok (ไม่บังคับ)'), inp('tiktok', s.tiktok || '', `maxlength="300" autocomplete="off" placeholder="tiktok.com/@myshop"`))}
  </div>
  <div class="cn-form__2">
    ${field(T('มัดจำต่อคัน (บาท)'), inp('deposit', baht(s.depositPerBike), 'type="number" min="0" max="50000" step="100" required inputmode="numeric"'), T('ใช้กับการจองใหม่ การจองเดิมไม่เปลี่ยน'))}
    <p class="cn-muted cn-details__mailnote">${icon('bell')}<span>${T('ภาษาของอีเมล และเรื่องที่แต่ละคนจะได้อีเมล ตั้งได้ที่')} <a href="#/notify">${T('การแจ้งเตือน')}</a></span></p>
  </div>
  <div class="cn-form__2">
    ${field(T('เกี่ยวกับร้าน (ไทย, ไม่บังคับ)'), `<textarea class="gk-input" name="descriptionTh" rows="3" maxlength="2000">${esc(s.descriptionTh || '')}</textarea>`)}
    ${field('About the shop (English, optional)', `<textarea class="gk-input" name="descriptionEn" rows="3" maxlength="2000">${esc(s.descriptionEn || '')}</textarea>`)}
  </div>
  <div class="cn-prev__acts">${C.btn(T('บันทึก'), { variant: 'primary', icon: 'check', type: 'submit' })}</div>
</form>`;

const shown = (k, v) => (k === 'lat' ? `${(+v.lat).toFixed(5)}, ${(+v.lng).toFixed(5)}` : v[k]);
const askedHTML = (s, ch) => `<section class="gk-card cn-setup__card" data-asked>
  <h2 class="cn-h3">${T('ชื่อ ที่อยู่ และตำแหน่ง')}</h2>
  <p class="cn-busy cn-busy--info">${icon('clock')}<span><b>${T('รอทีมงานตรวจ')}</b> ${T('ส่งเมื่อ {time} · ระหว่างนี้หน้าร้านยังแสดงข้อมูลเดิม ทีมงานจะแจ้งผลทางอีเมล', { time: when(ch.createdAt) })}</span></p>
  <dl class="cn-kv">${Object.keys(ch.changes).filter((k) => k !== 'lng').map((k) => `<dt>${LABEL[k] || k}</dt>
    <dd><s class="cn-muted">${esc(shown(k, s) ?? '—')}</s> → <b>${esc(shown(k, ch.changes))}</b></dd>`).join('')}</dl>
  <div class="cn-prev__acts">${C.btn(T('ยกเลิกคำขอ'), { icon: 'close', attrs: 'data-withdraw' })}</div>
</section>`;

const askHTML = (s, last) => `<form class="gk-card cn-setup__card" data-ask novalidate>
  <h2 class="cn-h3">${T('ชื่อ ที่อยู่ และตำแหน่ง')}</h2>
  <p class="cn-muted">${T('แก้แล้วทีมงานตรวจก่อนขึ้นหน้าร้าน (ภายใน 1 วันทำการ) เพื่อไม่ให้ร้านกลายเป็นร้านอื่นทั้งที่รีวิวยังเป็นของร้านเดิม · ลิงก์ร้าน {link} ไม่เปลี่ยน', { link: `/shop/${esc(s.slug)}` })}</p>
  ${last?.status === 'rejected' ? `<p class="cn-busy">${icon('info')}<span><b>${T('คำขอล่าสุดยังไม่ผ่าน')}</b> ${esc(last.staffNote || '')}</span></p>` : ''}
  <div class="cn-form__2">
    ${field(T('ชื่อร้าน (ไทย)'), inp('nameTh', s.nameTh, 'required minlength="2" maxlength="150"'))}
    ${field(T('ชื่อร้าน (อังกฤษ)'), inp('nameEn', s.nameEn, 'required maxlength="150" pattern="[A-Za-z0-9][A-Za-z0-9 \'&amp;.,\\(\\)\\-]{1,149}"'), NAME_EN_HINT)}
    ${field(T('ย่าน'), inp('areaName', s.areaName, 'required minlength="2" maxlength="100"'))}
  </div>
  ${field(T('ที่อยู่ ({city})', { city: esc(cityOf(s)) }), inp('address', s.address, `minlength="5" maxlength="500" placeholder="${T('บ้านเลขที่ ถนน ซอย ตำบล')}"`))}
  ${field(T('ตำแหน่งบนแผนที่'), inp('place', `${(+s.lat).toFixed(6)}, ${(+s.lng).toFixed(6)}`, `required placeholder="${T('วางลิงก์ Google Maps หรือ 18.7990, 98.9670')}"`), T('ย้ายร้าน: วางพิกัดหรือลิงก์ Google Maps ของที่ใหม่'))}
  <p class="cn-muted cn-setup__found" data-found></p>
  <div class="cn-prev__acts">${C.btn(T('ส่งให้ทีมตรวจ'), { variant: 'primary', icon: 'send', type: 'submit' })}</div>
</form>`;

const sideHTML = (s, ch) => `<section class="gk-card cn-details__preview">
    <figure class="cn-details__cover" data-cover></figure>
    <div class="cn-details__pv">
      <small class="cn-muted">${T('ลูกค้าเห็นแบบนี้')}</small>
      <b class="cn-details__name">${esc(s.nameTh || '')}</b>
      <span class="cn-muted">${esc([s.areaName, cityOf(s)].filter(Boolean).join(' · '))}</span>
      <dl class="cn-details__facts">
        <dt>${T('เปิด·time')}</dt><dd data-pv="hours"></dd>
        <dt>${T('มัดจำ')}</dt><dd data-pv="deposit"></dd>
      </dl>
      <div class="cn-details__svc"><small class="cn-muted">${T('บริการของร้าน')}</small><div data-pv="services"></div></div>
      <a class="gk-btn" href="${esc(linkTo('customer', `search/${encodeURIComponent(s.slug || '')}`))}" target="_blank" rel="noopener">${icon('external')}<span>${T('เปิดหน้าร้าน')}</span></a>
    </div>
  </section>
  ${ch ? `<section class="gk-card cn-details__ask">
    <div class="cn-details__askhead"><b>${T('คำขอแก้ชื่อและที่อยู่')}</b>${C.tag(T('รอทีมงานตรวจ'), 'warn')}</div>
    <p class="cn-muted">${T('ส่งเมื่อ {time} · ระหว่างนี้หน้าร้านยังแสดงข้อมูลเดิม', { time: when(ch.createdAt) })}</p>
  </section>` : ''}`;

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('ข้อมูลร้าน'), sub: T('รูป ข้อมูลติดต่อ บริการ เวลาเปิดปิดรายวัน ส่วนเสริม และที่ตั้งร้านที่ลูกค้าเห็นในหน้าร้าน') }),
  body: () => (store.remote
    ? `<div class="cn-details" data-details><div class="cn-details__grid">
        <div class="cn-setup cn-details__main">${photosHTML()}<div class="cn-details__forms" data-rest><p class="cn-loading">${T('กำลังโหลด…')}</p></div>${servicesHTML()}${hoursHTML()}</div>
        <aside class="cn-details__side" data-side></aside>
      </div></div>`
    : C.empty('store', T('ใช้ได้เมื่อต่อกับเซิร์ฟเวอร์'), T('หน้านี้แก้ข้อมูลร้านจริงในฐานข้อมูล'))),
  mount(el) {
    const box = el.querySelector('[data-details]'); if (!box) return;
    photos(box, call);
    const rest = box.querySelector('[data-rest]'), side = box.querySelector('[data-side]');
    /* the preview's cover is the first photo in the photo list, and follows it when photos are added, moved or removed */
    const cover = () => {
      const fig = side.querySelector('[data-cover]'); if (!fig) return;
      const img = box.querySelector('[data-photos] [data-photo] img');
      fig.innerHTML = img ? `<img src="${esc(img.getAttribute('src'))}" alt="">` : `<span>${icon('image')}${T('ยังไม่มีรูปปก')}</span>`;
    };
    const seen = new MutationObserver(cover);
    seen.observe(box.querySelector('[data-photos] [data-grid]'), { childList: true, subtree: true });
    const preview = () => {
      const now = rest.querySelector('[data-now]'); if (!now) return;
      side.querySelector('[data-pv=deposit]').textContent = Number(now.elements.deposit?.value) ? T('฿{n} ต่อคัน', { n: Number(now.elements.deposit.value).toLocaleString(LOCALE) }) : PAY[LANG].noneShop;
    };
    let hoursText = '';
    const paintHours = () => { const dd = side.querySelector('[data-pv=hours]'); if (dd) dd.textContent = hoursText; };
    box.addEventListener('cn-hours', (e) => { hoursText = weekLine(e.detail.week); paintHours(); });
    mountHours(box, call);
    let svcHTML = '';
    const paintSvc = () => { const el = side.querySelector('[data-pv=services]'); if (el) el.innerHTML = svcHTML; };
    mountServices(box, call, (html) => { svcHTML = html; paintSvc(); });
    const load = async () => {
      const d = await call('/details');
      rest.innerHTML = nowHTML(d.shop) + (d.change ? askedHTML(d.shop, d.change) : askHTML(d.shop, d.lastChange));
      side.innerHTML = sideHTML(d.shop, d.change);
      cover(); preview(); paintHours(); paintSvc();
      rest.querySelector('[data-now]').addEventListener('input', preview);
      bind(d);
    };
    const bind = (d) => {
      const now = rest.querySelector('[data-now]');
      now.addEventListener('input', (e) => e.target.setCustomValidity?.(''));
      now.addEventListener('submit', async (e) => {
        e.preventDefault();
        for (const [k, read] of Object.entries(CONTACT_FIELDS)) now.elements[k].setCustomValidity(read(now.elements[k].value) === null ? BAD_LINK[k] : '');
        if (!now.reportValidity()) return;
        const v = Object.fromEntries(new FormData(now)), b = now.querySelector('[type=submit]'); b.disabled = true;
        try {
          const { shop } = await call('/details', { method: 'PUT', body: { phone: v.phone.trim(), email: v.email.trim(), line: v.line, facebook: v.facebook, instagram: v.instagram, tiktok: v.tiktok,
            depositPerBike: Math.round(Number(v.deposit) * 100), descriptionTh: v.descriptionTh.trim(), descriptionEn: v.descriptionEn.trim(), establishedYear: d.shop.establishedYear ?? null } });
          for (const k of Object.keys(CONTACT_FIELDS)) now.elements[k].value = shop[k] || '';   // as it is kept: the page's address alone
          toast(T('บันทึกแล้ว ขึ้นที่หน้าร้านแล้ว'), { icon: 'check' });
        } catch (err) { toast(problem(err), { warn: true }); }
        b.disabled = false;
      });
      rest.querySelector('[data-withdraw]')?.addEventListener('click', async () => {
        if (!(await confirm({ title: T('ยกเลิกคำขอนี้?'), body: T('หน้าร้านจะใช้ข้อมูลเดิมต่อไป'), ok: T('ยกเลิกคำขอ') }))) return;
        try { await call('/details/change', { method: 'DELETE' }); toast(T('ยกเลิกคำขอแล้ว'), { icon: 'check' }); await load(); } catch (err) { toast(problem(err), { warn: true }); }
      });
      const ask = rest.querySelector('[data-ask]'); if (!ask) return;
      const found = ask.querySelector('[data-found]');
      const showPlace = () => {
        const p = placeOf(ask.place.value);
        ask.place.setCustomValidity(ask.place.value && !p ? T('อ่านพิกัดไม่ได้ ลองวางตัวเลขพิกัด เช่น 18.7990, 98.9670') : '');
        found.innerHTML = p ? `${icon('pin')} <a href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">${T('ดูจุดนี้ใน Google Maps')}</a>` : '';
      };
      ask.place.addEventListener('input', showPlace); showPlace();
      watchNameEn(ask);
      ask.addEventListener('submit', async (e) => {
        e.preventDefault(); showPlace(); if (!ask.reportValidity()) return;
        const v = Object.fromEntries(new FormData(ask)), p = placeOf(v.place), s = d.shop, body = {};
        for (const k of ['nameTh', 'nameEn', 'areaName', 'address']) if (v[k].trim() !== (s[k] || '')) body[k] = v[k].trim();
        if (Math.abs(p.lat - s.lat) > 1e-6 || Math.abs(p.lng - s.lng) > 1e-6) Object.assign(body, p);
        if (!Object.keys(body).length) return toast(SAY.no_change, { warn: true });
        if (!(await confirm({ title: T('ส่งให้ทีมตรวจ?'), body: T('แก้ {fields} · หน้าร้านแสดงข้อมูลเดิมจนกว่าทีมงานจะอนุมัติ', { fields: Object.keys(body).filter((k) => k !== 'lng').map((k) => LABEL[k]).join(', ') }), ok: T('ส่งให้ทีมตรวจ') }))) return;
        try { await call('/details/change', { method: 'POST', body }); toast(T('ส่งให้ทีมตรวจแล้ว'), { icon: 'check' }); await load(); } catch (err) { toast(problem(err), { warn: true }); }
      });
    };
    load().catch(() => { rest.innerHTML = `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    return () => seen.disconnect();
  },
};
